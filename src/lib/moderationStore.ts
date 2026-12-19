import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { User } from 'firebase/auth';
import { isBootstrapAdminEmail } from './adminConfig';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import {
  AdminOverviewPayload,
  AdminRoleDoc,
  ConversationRecord,
  MessageRecord,
  ModerationBanDoc,
  ModerationLogDoc,
  ModerationReportCategory,
  ModerationReportDoc,
  ModerationReportStatus,
  PublicProfile,
  ReactionRecord,
} from '../types';

export interface CarromReportListItem {
  id: string;
  reporterUid: string;
  targetUid: string;
  matchId: string;
  reason: string;
  createdAt?: unknown;
}

export async function checkUserIsAdmin(user: User | null): Promise<boolean> {
  if (!user || !user.emailVerified) return false;
  if (isBootstrapAdminEmail(user.email)) return true;
  try {
    const snap = await getDoc(doc(db, 'admins', user.uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export function subscribeUserBanStatus(
  uid: string,
  onChange: (ban: ModerationBanDoc | null) => void
): () => void {
  return onSnapshot(
    doc(db, 'moderationBans', uid),
    (snap) => {
      if (!snap.exists()) {
        onChange(null);
        return;
      }
      const data = snap.data() as ModerationBanDoc;
      onChange(data.status === 'banned' ? data : null);
    },
    (err) => handleFirestoreError(err, OperationType.GET, `moderationBans/${uid}`)
  );
}

export async function submitModerationReport(opts: {
  reporterUid: string;
  targetUid: string;
  category: ModerationReportCategory;
  contextId: string;
  contextSummary: string;
  reason: string;
}): Promise<void> {
  const safeTargetUid =
    opts.targetUid && opts.targetUid !== opts.reporterUid
      ? opts.targetUid.slice(0, 128)
      : 'reported_content';
  const cleanReason = opts.reason.trim().slice(0, 300);
  if (cleanReason.length < 2) return;

  try {
    await addDoc(collection(db, 'moderationReports'), {
      reporterUid: opts.reporterUid,
      targetUid: safeTargetUid,
      category: opts.category,
      contextId: opts.contextId.slice(0, 260),
      contextSummary: opts.contextSummary.slice(0, 300),
      reason: cleanReason,
      status: 'open',
      reviewedByUid: '',
      resolutionNote: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'moderationReports');
  }
}

export async function fetchAdminReports(): Promise<{
  moderationReports: ModerationReportDoc[];
  carromReports: CarromReportListItem[];
}> {
  try {
    const [modSnap, carromSnap] = await Promise.all([
      getDocs(
        query(collection(db, 'moderationReports'), orderBy('createdAt', 'desc'), limit(80))
      ),
      getDocs(
        query(collection(db, 'carromReports'), orderBy('createdAt', 'desc'), limit(80))
      ),
    ]);

    const moderationReports: ModerationReportDoc[] = modSnap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<ModerationReportDoc, 'id'>),
    }));
    const carromReports: CarromReportListItem[] = carromSnap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<CarromReportListItem, 'id'>),
    }));

    return { moderationReports, carromReports };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'moderationReports');
  }
}

export async function updateModerationReportStatus(
  reportId: string,
  status: ModerationReportStatus,
  reviewedByUid: string,
  resolutionNote: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'moderationReports', reportId), {
      status,
      reviewedByUid,
      resolutionNote: resolutionNote.trim().slice(0, 300),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `moderationReports/${reportId}`);
  }
}

function extractMillis(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'number' && Number.isFinite(ts)) {
    return ts < 1e12 ? ts * 1000 : ts;
  }
  if (typeof ts === 'object') {
    const obj = ts as { toMillis?: () => number; seconds?: number };
    if (typeof obj.toMillis === 'function') {
      const ms = obj.toMillis();
      return Number.isFinite(ms) ? ms : 0;
    }
    if (typeof obj.seconds === 'number' && Number.isFinite(obj.seconds)) {
      return obj.seconds * 1000;
    }
  }
  return 0;
}

function sortConversationsDesc(list: ConversationRecord[]): ConversationRecord[] {
  return [...list].sort((a, b) => extractMillis(b.updatedAt) - extractMillis(a.updatedAt));
}

function sortMessagesAsc(list: MessageRecord[]): MessageRecord[] {
  return [...list].sort((a, b) => {
    const aMs = extractMillis(a.createdAt) || Number.MAX_SAFE_INTEGER;
    const bMs = extractMillis(b.createdAt) || Number.MAX_SAFE_INTEGER;
    return aMs - bMs;
  });
}

export async function fetchAllConversations(): Promise<ConversationRecord[]> {
  try {
    const snap = await getDocs(query(collection(db, 'conversations'), limit(150)));
    return sortConversationsDesc(
      snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<ConversationRecord, 'id'>),
      }))
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'conversations');
  }
}

export function subscribeAllConversations(
  onUpdate: (conversations: ConversationRecord[]) => void,
  onError?: (err: unknown) => void
): () => void {
  return onSnapshot(
    query(collection(db, 'conversations'), limit(150)),
    (snap) => {
      const list = sortConversationsDesc(
        snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ConversationRecord, 'id'>),
        }))
      );
      onUpdate(list);
    },
    (err) => {
      onError?.(err);
    }
  );
}

export async function fetchConversationMessages(
  conversationId: string
): Promise<MessageRecord[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'conversations', conversationId, 'messages'),
        orderBy('createdAt', 'desc'),
        limit(300)
      )
    );
    return sortMessagesAsc(
      snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<MessageRecord, 'id'>),
      }))
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `conversations/${conversationId}/messages`);
  }
}

export function subscribeConversationMessages(
  conversationId: string,
  onUpdate: (messages: MessageRecord[]) => void,
  onError?: (err: unknown) => void
): () => void {
  return onSnapshot(
    query(
      collection(db, 'conversations', conversationId, 'messages'),
      orderBy('createdAt', 'desc'),
      limit(300)
    ),
    (snap) => {
      const list = sortMessagesAsc(
        snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<MessageRecord, 'id'>),
        }))
      );
      onUpdate(list);
    },
    (err) => {
      onError?.(err);
    }
  );
}

export interface ArchivedDeletedMessageEntry {
  conversation: ConversationRecord;
  message: MessageRecord;
  reasons: string[];
}

export async function fetchDeletedMessagesArchive(
  conversations: ConversationRecord[]
): Promise<ArchivedDeletedMessageEntry[]> {
  const targets = conversations.slice(0, 60);
  const results = await Promise.allSettled(
    targets.map(async (convo) => {
      const msgs = await fetchConversationMessages(convo.id);
      const clearedEntries = Object.entries(convo.clearedAtByUid || {})
        .map(([uid, ts]) => ({ uid, ms: extractMillis(ts) }))
        .filter((e) => e.ms > 0);
      const hiddenConvoUids = convo.hiddenForUids || [];

      const matched: ArchivedDeletedMessageEntry[] = [];
      for (const msg of msgs) {
        const reasons: string[] = [];
        if (msg.deletedByAdmin) {
          reasons.push('Removed by Moderator');
        } else if (msg.deletedForEveryone) {
          reasons.push('Deleted for everyone');
        }
        if (msg.hiddenForUids && msg.hiddenForUids.length > 0) {
          reasons.push(`Deleted for me (${msg.hiddenForUids.length})`);
        }
        const msgMs = extractMillis(msg.createdAt);
        const clearedBy = clearedEntries
          .filter((e) => msgMs > 0 && msgMs <= e.ms)
          .map((e) => e.uid);
        if (clearedBy.length > 0 || hiddenConvoUids.length > 0) {
          if (clearedBy.length > 0) {
            reasons.push('Cleared via deleted conversation');
          }
        }
        if (reasons.length > 0) {
          matched.push({ conversation: convo, message: msg, reasons });
        }
      }
      return matched;
    })
  );

  const combined: ArchivedDeletedMessageEntry[] = [];
  for (const r of results) {
    if (r.status === 'fulfilled') {
      combined.push(...r.value);
    }
  }
  return combined.sort((a, b) => {
    const aMs = extractMillis(a.message.deletedAt) || extractMillis(a.message.createdAt);
    const bMs = extractMillis(b.message.deletedAt) || extractMillis(b.message.createdAt);
    return bMs - aMs;
  });
}

export async function deleteDirectMessage(
  msg: MessageRecord,
  adminUid: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'conversations', msg.conversationId, 'messages', msg.id), {
      text: '',
      mediaUrl: '',
      archivedText: msg.archivedText ?? msg.text ?? '',
      archivedMediaUrl: msg.archivedMediaUrl ?? msg.mediaUrl ?? '',
      deletedForEveryone: true,
      deletedByAdmin: true,
      deletedByUid: adminUid,
      deletedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(
      err,
      OperationType.UPDATE,
      `conversations/${msg.conversationId}/messages/${msg.id}`
    );
  }
}

export async function fetchRecentReactions(): Promise<ReactionRecord[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'reactions'), orderBy('createdAt', 'desc'), limit(80))
    );
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<ReactionRecord, 'id'>),
    }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'reactions');
  }
}

export async function deleteReaction(reactionId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'reactions', reactionId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `reactions/${reactionId}`);
  }
}

export async function fetchAllPublicProfiles(): Promise<PublicProfile[]> {
  try {
    const snap = await getDocs(query(collection(db, 'publicProfiles'), limit(120)));
    return snap.docs.map((d) => d.data() as PublicProfile);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'publicProfiles');
  }
}

export async function fetchModerationBans(): Promise<ModerationBanDoc[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'moderationBans'), orderBy('updatedAt', 'desc'), limit(100))
    );
    return snap.docs.map((d) => d.data() as ModerationBanDoc);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'moderationBans');
  }
}

export async function setModerationBan(opts: {
  targetUid: string;
  displayName: string;
  status: 'banned' | 'active';
  reason: string;
  adminUid: string;
  adminEmail: string;
}): Promise<void> {
  const ref = doc(db, 'moderationBans', opts.targetUid);
  const cleanReason = (opts.reason.trim() || 'Policy violation').slice(0, 300);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        status: opts.status,
        reason: cleanReason,
        bannedByUid: opts.adminUid,
        bannedByEmail: opts.adminEmail.slice(0, 254),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        uid: opts.targetUid,
        displayName: (opts.displayName || 'User').slice(0, 60),
        reason: cleanReason,
        status: opts.status,
        bannedByUid: opts.adminUid,
        bannedByEmail: opts.adminEmail.slice(0, 254),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `moderationBans/${opts.targetUid}`);
  }
}

export async function fetchAdminsList(): Promise<AdminRoleDoc[]> {
  try {
    const snap = await getDocs(query(collection(db, 'admins'), limit(50)));
    return snap.docs.map((d) => d.data() as AdminRoleDoc);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'admins');
  }
}

export async function grantAdminRole(opts: {
  targetUid: string;
  email: string;
  displayName: string;
  grantedByUid: string;
}): Promise<void> {
  try {
    await setDoc(doc(db, 'admins', opts.targetUid), {
      uid: opts.targetUid,
      email: opts.email.trim().slice(0, 254),
      displayName: (opts.displayName || 'Moderator').slice(0, 60),
      grantedByUid: opts.grantedByUid,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `admins/${opts.targetUid}`);
  }
}

export async function revokeAdminRole(targetUid: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'admins', targetUid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `admins/${targetUid}`);
  }
}

export async function fetchModerationLogs(): Promise<ModerationLogDoc[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'moderationLogs'), orderBy('createdAt', 'desc'), limit(100))
    );
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<ModerationLogDoc, 'id'>),
    }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'moderationLogs');
  }
}

export async function appendModerationLog(opts: {
  adminUid: string;
  adminEmail: string;
  action: string;
  targetType: ModerationLogDoc['targetType'];
  targetId: string;
  details: string;
}): Promise<void> {
  try {
    await addDoc(collection(db, 'moderationLogs'), {
      adminUid: opts.adminUid,
      adminEmail: (opts.adminEmail || 'admin').slice(0, 254),
      action: opts.action.slice(0, 64),
      targetType: opts.targetType,
      targetId: opts.targetId.slice(0, 260),
      details: opts.details.slice(0, 400),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'moderationLogs');
  }
}

async function getBearerHeader(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Not signed in');
  }
  const token = await user.getIdToken();
  return `Bearer ${token}`;
}

export async function fetchAdminOverviewApi(): Promise<AdminOverviewPayload> {
  const authHeader = await getBearerHeader();
  const res = await fetch('/api/admin/overview', {
    headers: { Authorization: authHeader },
  });
  const data = (await res.json().catch(() => ({}))) as AdminOverviewPayload & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Failed to load admin overview (${res.status})`);
  }
  return data;
}

export async function postAdminActionApi(
  payload: Record<string, unknown>
): Promise<{ ok: boolean; overview: AdminOverviewPayload }> {
  const authHeader = await getBearerHeader();
  const res = await fetch('/api/admin/action', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: authHeader,
    },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    overview?: AdminOverviewPayload;
    error?: string;
  };
  if (!res.ok || !data.overview) {
    throw new Error(data.error || `Action failed (${res.status})`);
  }
  return { ok: Boolean(data.ok), overview: data.overview };
}
