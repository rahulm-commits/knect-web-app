import { useEffect, useState } from 'react';
import {
  deleteField,
  doc,
  getDocFromServer,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { auth, db } from './firebase';
import { notifyRecipientMessagePush } from './callNotification';
import { isAudioMediaUrl } from '../components/VoiceMessagePlayer';

export type OutboxMessageStatus = 'queued' | 'sending' | 'failed_offline';

export interface OutboxMessageItem {
  id: string;
  ownerUid: string;
  conversationId: string;
  participants: string[];
  peerUid: string;
  text: string;
  mediaUrl: string;
  customLastMessage?: string;
  replyPreview?: string;
  isSticker?: boolean;
  stickerName?: string;
  stickerAudioUrl?: string;
  isForwarded?: boolean;
  clientSentAt: number;
  seq: number;
  status: OutboxMessageStatus;
  senderName: string;
  senderPhoto: string;
  lastError?: string;
}

export interface EnqueueOfflineMessageInput {
  ownerUid: string;
  conversationId: string;
  participants: string[];
  peerUid: string;
  text: string;
  mediaUrl?: string;
  customLastMessage?: string;
  replyPreview?: string;
  isSticker?: boolean;
  stickerName?: string;
  stickerAudioUrl?: string;
  isForwarded?: boolean;
  senderName: string;
  senderPhoto: string;
}

const STORAGE_KEY_PREFIX = 'knect_offline_outbox_v1_';
const SEQ_KEY_PREFIX = 'knect_offline_outbox_seq_v1_';
const SENT_TIME_MAP_PREFIX = 'knect_sent_time_map_v1_';
const STALL_VISUAL_MS = 1800;
const WRITE_TIMEOUT_MS = 8500;

const memoryQueues = new Map<string, OutboxMessageItem[]>();
const sentTimeMapsByUser = new Map<string, Record<string, number>>();
const listenersByUser = new Map<string, Set<() => void>>();
const activeFlushByUser = new Map<string, Promise<void>>();
const inFlightSetDocs = new Map<string, Promise<void>>();

function readSentTimeMap(uid: string): Record<string, number> {
  if (!uid) return {};
  const cached = sentTimeMapsByUser.get(uid);
  if (cached) return cached;
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(`${SENT_TIME_MAP_PREFIX}${uid}`);
    const parsed = raw ? JSON.parse(raw) : {};
    const clean: Record<string, number> = {};
    if (parsed && typeof parsed === 'object') {
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'number' && Number.isFinite(v)) {
          clean[k] = v;
        }
      }
    }
    sentTimeMapsByUser.set(uid, clean);
    return clean;
  } catch {
    return {};
  }
}

export function recordLocalClientSentAt(uid: string, messageId: string, clientSentAt: number): void {
  if (!uid || !messageId || !Number.isFinite(clientSentAt)) return;
  const current = { ...readSentTimeMap(uid), [messageId]: clientSentAt };
  const keys = Object.keys(current);
  if (keys.length > 500) {
    keys
      .sort((a, b) => current[a] - current[b])
      .slice(0, keys.length - 500)
      .forEach((oldKey) => {
        delete current[oldKey];
      });
  }
  sentTimeMapsByUser.set(uid, current);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(`${SENT_TIME_MAP_PREFIX}${uid}`, JSON.stringify(current));
    } catch {
      // ignore storage quota errors
    }
  }
}

export function getLocalClientSentAt(uid: string, messageId: string): number | null {
  if (!uid || !messageId) return null;
  const map = readSentTimeMap(uid);
  const val = map[messageId];
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

export function isNavigatorOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function getStorageKey(uid: string): string {
  return `${STORAGE_KEY_PREFIX}${uid}`;
}

function getSeqKey(uid: string): string {
  return `${SEQ_KEY_PREFIX}${uid}`;
}

function sortFifo(items: OutboxMessageItem[]): OutboxMessageItem[] {
  return [...items].sort((a, b) => a.clientSentAt - b.clientSentAt || a.seq - b.seq);
}

function readPersistedQueue(uid: string): OutboxMessageItem[] {
  if (!uid || typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(getStorageKey(uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: OutboxMessageItem[] = parsed
      .filter(
        (item): item is OutboxMessageItem =>
          Boolean(
            item &&
              typeof item === 'object' &&
              typeof item.id === 'string' &&
              typeof item.conversationId === 'string' &&
              typeof item.clientSentAt === 'number' &&
              Number.isFinite(item.clientSentAt) &&
              Array.isArray(item.participants) &&
              item.participants.length === 2
          )
      )
      .map((item) => ({
        ...item,
        // On fresh load/reload, any previously 'sending' item needs clean retry state
        status: isNavigatorOffline()
          ? 'failed_offline'
          : item.status === 'sending'
            ? 'queued'
            : item.status || 'failed_offline',
      }));
    return sortFifo(valid);
  } catch {
    return [];
  }
}

function persistQueue(uid: string, items: OutboxMessageItem[]): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    if (items.length === 0) {
      window.localStorage.removeItem(getStorageKey(uid));
    } else {
      window.localStorage.setItem(getStorageKey(uid), JSON.stringify(items));
    }
  } catch {
    // Keep in-memory queue intact even if localStorage quota is full
  }
}

function nextSequence(uid: string, existing: OutboxMessageItem[]): number {
  const maxExisting = existing.reduce((max, item) => Math.max(max, item.seq || 0), 0);
  let storedSeq = 0;
  if (typeof window !== 'undefined') {
    try {
      storedSeq = Number.parseInt(window.localStorage.getItem(getSeqKey(uid)) || '0', 10) || 0;
    } catch {
      storedSeq = 0;
    }
  }
  const next = Math.max(maxExisting, storedSeq) + 1;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(getSeqKey(uid), String(next));
    } catch {
      // ignore
    }
  }
  return next;
}

function getQueue(uid: string): OutboxMessageItem[] {
  if (!uid) return [];
  if (!memoryQueues.has(uid)) {
    memoryQueues.set(uid, readPersistedQueue(uid));
  }
  return memoryQueues.get(uid)!;
}

function setQueue(uid: string, nextItems: OutboxMessageItem[]): void {
  const sorted = sortFifo(nextItems);
  memoryQueues.set(uid, sorted);
  persistQueue(uid, sorted);
  const subs = listenersByUser.get(uid);
  if (subs) {
    subs.forEach((cb) => cb());
  }
}

function patchQueueItem(
  uid: string,
  itemId: string,
  patch: Partial<OutboxMessageItem>
): void {
  const cur = getQueue(uid);
  let changed = false;
  const next = cur.map((item) => {
    if (item.id !== itemId) return item;
    changed = true;
    return { ...item, ...patch };
  });
  if (changed) {
    setQueue(uid, next);
  }
}

export function getOfflineOutboxSnapshot(uid: string): OutboxMessageItem[] {
  return getQueue(uid);
}

export function subscribeOfflineOutbox(uid: string, listener: () => void): () => void {
  if (!uid) return () => {};
  let set = listenersByUser.get(uid);
  if (!set) {
    set = new Set();
    listenersByUser.set(uid, set);
  }
  set.add(listener);
  return () => {
    set?.delete(listener);
    if (set && set.size === 0) {
      listenersByUser.delete(uid);
    }
  };
}

export function useOfflineOutbox(uid: string): OutboxMessageItem[] {
  const [items, setItems] = useState<OutboxMessageItem[]>(() => getQueue(uid));

  useEffect(() => {
    setItems(getQueue(uid));
    if (!uid) return;
    return subscribeOfflineOutbox(uid, () => {
      setItems(getQueue(uid));
    });
  }, [uid]);

  return items;
}

export function summarizeOutboxItem(item: OutboxMessageItem): string {
  if (item.customLastMessage) return item.customLastMessage.slice(0, 480);
  if (item.isSticker) return item.stickerAudioUrl ? '🔊 Sticker' : 'Sticker';
  if (item.text) return item.text.slice(0, 480);
  if (isAudioMediaUrl(item.mediaUrl)) return 'Voice message';
  if (item.mediaUrl) return 'Photo';
  return 'Message';
}

function isTransientNetworkError(err: unknown): boolean {
  if (isNavigatorOffline()) return true;
  const code =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const msg =
    err instanceof Error
      ? err.message
      : err && typeof err === 'object' && 'message' in err
        ? String((err as { message?: unknown }).message || '')
        : String(err || '');

  const normalized = `${code} ${msg}`.toLowerCase();
  if (
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    code === 'aborted' ||
    code === 'cancelled' ||
    code === 'resource-exhausted' ||
    normalized.includes('offline') ||
    normalized.includes('network') ||
    normalized.includes('timeout') ||
    normalized.includes('timed out') ||
    normalized.includes('failed to fetch') ||
    normalized.includes('client is offline') ||
    normalized.includes('unavailable') ||
    normalized.includes('transport errored')
  ) {
    return true;
  }
  return false;
}

class WriteWaitTimeoutError extends Error {
  constructor() {
    super('Network timeout while sending message');
    this.name = 'WriteWaitTimeoutError';
  }
}

function buildMessageCreatePayload(
  item: OutboxMessageItem,
  includeClientSentAt = true
): Record<string, unknown> {
  return {
    conversationId: item.conversationId,
    participants: item.participants,
    senderId: item.ownerUid,
    text: item.text,
    mediaUrl: item.mediaUrl,
    ...(includeClientSentAt ? { clientSentAt: item.clientSentAt } : {}),
    ...(item.replyPreview ? { replyPreview: item.replyPreview } : {}),
    ...(item.isForwarded ? { isForwarded: true } : {}),
    ...(item.isSticker
      ? {
          isSticker: true,
          stickerName: (item.stickerName || 'Sticker').slice(0, 60),
          ...(item.stickerAudioUrl ? { stickerAudioUrl: item.stickerAudioUrl } : {}),
        }
      : {}),
    createdAt: serverTimestamp(),
  };
}

async function finalizeConversationAfterSend(item: OutboxMessageItem): Promise<void> {
  const lastLabel = summarizeOutboxItem(item);
  try {
    await updateDoc(doc(db, 'conversations', item.conversationId), {
      lastMessage: lastLabel,
      lastSenderId: item.ownerUid,
      updatedAt: serverTimestamp(),
      hiddenForUids: [],
      lastMessageDeliveredAt: deleteField(),
      lastMessageSeenAt: deleteField(),
    });
  } catch {
    // Conversation preview update will be superseded by any newer messages or retries
  }

  if (item.peerUid) {
    const pushPreview = item.isSticker
      ? item.stickerAudioUrl
        ? `🔊 ${item.stickerName || 'Sticker'}`
        : `Sticker: ${item.stickerName || 'Sticker'}`
      : lastLabel;
    void notifyRecipientMessagePush({
      getIdToken: async () => (auth.currentUser ? await auth.currentUser.getIdToken() : null),
      toUid: item.peerUid,
      conversationId: item.conversationId,
      previewText: pushPreview,
      senderName: item.senderName,
      senderPhoto: item.senderPhoto,
    });
  }
}

async function sendSingleOutboxItem(item: OutboxMessageItem): Promise<void> {
  const msgDocRef = doc(db, 'conversations', item.conversationId, 'messages', item.id);
  const payload = buildMessageCreatePayload(item, true);

  const markCommitted = async () => {
    await finalizeConversationAfterSend(item);
    const current = getQueue(item.ownerUid);
    if (current.some((x) => x.id === item.id)) {
      setQueue(
        item.ownerUid,
        current.filter((x) => x.id !== item.id)
      );
    }
  };

  let writePromise = inFlightSetDocs.get(item.id);
  if (!writePromise) {
    writePromise = setDoc(msgDocRef, payload)
      .then(async () => {
        inFlightSetDocs.delete(item.id);
        await markCommitted();
      })
      .catch(async (err) => {
        inFlightSetDocs.delete(item.id);
        const code =
          err && typeof err === 'object' && 'code' in err
            ? String((err as { code?: unknown }).code || '')
            : '';
        // If an earlier in-flight write actually committed on server, setDoc throws permission-denied on allow create.
        // If the doc doesn't exist yet and rules haven't been redeployed with clientSentAt, fall back to local timestamp preservation.
        if (code === 'permission-denied' || code === 'already-exists') {
          let existsOnServer = false;
          try {
            const snap = await getDocFromServer(msgDocRef);
            existsOnServer = snap.exists();
          } catch {
            // Fall through if offline or check failed
          }
          if (existsOnServer) {
            await markCommitted();
            return;
          }
          if (code === 'permission-denied') {
            recordLocalClientSentAt(item.ownerUid, item.id, item.clientSentAt);
            await setDoc(msgDocRef, buildMessageCreatePayload(item, false));
            await markCommitted();
            return;
          }
        }
        throw err;
      });
    inFlightSetDocs.set(item.id, writePromise);
  }

  let visualTimer: ReturnType<typeof setTimeout> | null = null;
  let hardTimer: ReturnType<typeof setTimeout> | null = null;

  const abortPromise = new Promise<never>((_, reject) => {
    const onOffline = () => {
      reject(new WriteWaitTimeoutError());
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('offline', onOffline, { once: true });
    }
    visualTimer = setTimeout(() => {
      patchQueueItem(item.ownerUid, item.id, { status: 'failed_offline' });
    }, STALL_VISUAL_MS);
    hardTimer = setTimeout(() => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('offline', onOffline);
      }
      reject(new WriteWaitTimeoutError());
    }, WRITE_TIMEOUT_MS);

    void writePromise.finally(() => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('offline', onOffline);
      }
    });
  });

  try {
    await Promise.race([writePromise, abortPromise]);
  } finally {
    if (visualTimer) clearTimeout(visualTimer);
    if (hardTimer) clearTimeout(hardTimer);
  }
}

export function markOutboxOffline(uid: string): void {
  if (!uid) return;
  const cur = getQueue(uid);
  if (cur.length === 0) return;
  let changed = false;
  const next = cur.map((item) => {
    if (item.status === 'failed_offline') return item;
    changed = true;
    return { ...item, status: 'failed_offline' as const };
  });
  if (changed) {
    setQueue(uid, next);
  }
}

export function flushOfflineOutbox(uid: string): Promise<void> {
  if (!uid) return Promise.resolve();
  const existingFlush = activeFlushByUser.get(uid);
  if (existingFlush) return existingFlush;

  const run = (async () => {
    try {
      while (true) {
        if (!auth.currentUser || auth.currentUser.uid !== uid) break;
        const queue = getQueue(uid);
        if (queue.length === 0) break;

        if (isNavigatorOffline()) {
          markOutboxOffline(uid);
          break;
        }

        const head = queue[0];
        if (!head) break;

        // If an unrecoverable error occurred earlier and wasn't retried explicitly, stop FIFO behind it
        if (head.lastError && head.status === 'failed_offline') {
          break;
        }

        patchQueueItem(uid, head.id, { status: 'sending', lastError: undefined });

        try {
          await sendSingleOutboxItem(head);
          // Ensure removed even if cleanup completed inside writePromise
          const after = getQueue(uid);
          if (after.some((x) => x.id === head.id)) {
            setQueue(
              uid,
              after.filter((x) => x.id !== head.id)
            );
          }
        } catch (err) {
          if (err instanceof WriteWaitTimeoutError || isTransientNetworkError(err)) {
            // Keep exact position at head of FIFO queue and show "Message not sent"
            markOutboxOffline(uid);
            break;
          }
          const reason =
            err instanceof Error && err.message
              ? err.message.slice(0, 160)
              : 'Could not deliver message';
          patchQueueItem(uid, head.id, {
            status: 'failed_offline',
            lastError: reason,
          });
          break;
        }
      }
    } finally {
      activeFlushByUser.delete(uid);
    }
  })();

  activeFlushByUser.set(uid, run);
  return run;
}

export function enqueueOfflineMessage(input: EnqueueOfflineMessageInput): OutboxMessageItem {
  const existing = getQueue(input.ownerUid);
  const clientSentAt = Date.now();
  const seq = nextSequence(input.ownerUid, existing);
  const rand = Math.random().toString(36).slice(2, 8);
  const id = `msg_${clientSentAt}_${seq}_${rand}`.slice(0, 120);

  const aheadFailed = existing.some((item) => item.status === 'failed_offline');
  const offline = isNavigatorOffline();

  const item: OutboxMessageItem = {
    id,
    ownerUid: input.ownerUid,
    conversationId: input.conversationId,
    participants: [...input.participants],
    peerUid: input.peerUid,
    text: input.text,
    mediaUrl: input.mediaUrl || '',
    ...(input.customLastMessage ? { customLastMessage: input.customLastMessage } : {}),
    ...(input.replyPreview ? { replyPreview: input.replyPreview } : {}),
    ...(input.isSticker ? { isSticker: true } : {}),
    ...(input.stickerName ? { stickerName: input.stickerName } : {}),
    ...(input.stickerAudioUrl ? { stickerAudioUrl: input.stickerAudioUrl } : {}),
    ...(input.isForwarded ? { isForwarded: true } : {}),
    clientSentAt,
    seq,
    status: offline || aheadFailed ? 'failed_offline' : 'queued',
    senderName: input.senderName,
    senderPhoto: input.senderPhoto,
  };

  setQueue(input.ownerUid, [...existing, item]);

  if (!offline) {
    void flushOfflineOutbox(input.ownerUid);
  }

  return item;
}

export function retryOfflineMessage(uid: string, itemId?: string): void {
  if (!uid) return;
  const cur = getQueue(uid);
  if (cur.length === 0) return;

  const next = cur.map((item) => {
    if (itemId && item.id !== itemId) return item;
    return {
      ...item,
      lastError: undefined,
      status: isNavigatorOffline() ? ('failed_offline' as const) : ('queued' as const),
    };
  });
  setQueue(uid, next);
  if (!isNavigatorOffline()) {
    void flushOfflineOutbox(uid);
  }
}

export function removeOfflineMessage(uid: string, itemId: string): void {
  if (!uid) return;
  const cur = getQueue(uid);
  if (!cur.some((i) => i.id === itemId)) return;
  setQueue(
    uid,
    cur.filter((i) => i.id !== itemId)
  );
}

export function markOutboxItemCommittedIfPresent(uid: string, itemId: string): void {
  if (!uid) return;
  const cur = getQueue(uid);
  const target = cur.find((i) => i.id === itemId);
  if (!target) return;
  if (!inFlightSetDocs.has(itemId)) {
    setQueue(
      uid,
      cur.filter((i) => i.id !== itemId)
    );
  }
}

export function useOfflineOutboxAutoSync(
  uid: string | null | undefined,
  socketConnected?: boolean
): void {
  useEffect(() => {
    if (!uid) return;

    const tryFlush = () => {
      if (isNavigatorOffline()) {
        markOutboxOffline(uid);
        return;
      }
      if (getQueue(uid).length > 0) {
        void flushOfflineOutbox(uid);
      }
    };

    const onOnline = () => {
      retryOfflineMessage(uid);
    };
    const onOffline = () => {
      markOutboxOffline(uid);
    };
    const onVisibility = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        tryFlush();
      }
    };

    tryFlush();
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('focus', tryFlush);
    document.addEventListener('visibilitychange', onVisibility);

    const timer = setInterval(() => {
      const q = getQueue(uid);
      if (q.length > 0 && !isNavigatorOffline()) {
        // Clear transient wait state on auto-probe so stuck items can retry seamlessly
        const head = q[0];
        if (head && !head.lastError) {
          void flushOfflineOutbox(uid);
        }
      } else if (q.length > 0 && isNavigatorOffline()) {
        markOutboxOffline(uid);
      }
    }, 4500);

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('focus', tryFlush);
      document.removeEventListener('visibilitychange', onVisibility);
      clearInterval(timer);
    };
  }, [uid]);

  useEffect(() => {
    if (!uid || !socketConnected) return;
    if (!isNavigatorOffline() && getQueue(uid).length > 0) {
      retryOfflineMessage(uid);
    }
  }, [uid, socketConnected]);
}
