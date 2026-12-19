import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUp,
  Bookmark,
  BookmarkCheck,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronUp,
  Clock,
  Copy,
  Flag,
  Forward,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  Lock,
  Mic,
  MoreHorizontal,
  MoreVertical,
  Pause,
  Pencil,
  Phone,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  Play,
  Plus,
  RefreshCw,
  Reply,
  Send,
  SmilePlus,
  Sparkles,
  Star,
  Sticker,
  Trash2,
  Video,
  Volume2,
  X,
  Zap,
} from 'lucide-react';
import {
  addDoc,
  arrayUnion,
  collection,
  deleteDoc,
  deleteField,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  compressImageFileToDataUrl,
  db,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import { notifyRecipientMessagePush } from '../lib/callNotification';
import {
  ConversationRecord,
  MessageAccessGrantRecord,
  MessageRecord,
  PublicProfile,
  ReactionRecord,
  RoomChatMessage,
  StickerRecord,
} from '../types';
import { formatCompactLastSeen, getTimestampMs, resolveLastSeenMs } from '../lib/presence';
import { PresenceBadge, PresenceDot } from './PresenceStatus';
import {
  describeStickerSound,
  loadRecentStickerIds,
  MAX_STICKER_AUDIO_CHARS,
  MAX_STICKER_IMAGE_CHARS,
  playStickerSound,
  saveRecentStickerId,
  stopStickerSound,
} from '../lib/stickers';
import { FullProfileModal } from './FullProfileModal';
import {
  SendStickerInput,
  StickerDrawer,
  ToggleFavoriteInput,
} from './stickers/StickerDrawer';
import { StickerSavePayload, StickerStudioModal } from './stickers/StickerStudioModal';
import { StickerImportModal } from './stickers/StickerImportModal';
import { renderTextWithLinks } from '../lib/linkify';
import {
  formatVoiceClock,
  isAudioMediaUrl,
  VoiceMessagePlayer,
  WAVEFORM_BAR_COUNT,
} from './VoiceMessagePlayer';
import { acquireHdAudioStream, pickHdAudioRecorderMimeType } from '../lib/audioQuality';
import {
  enqueueOfflineMessage,
  getLocalClientSentAt,
  isNavigatorOffline,
  markOutboxItemCommittedIfPresent,
  OutboxMessageItem,
  removeOfflineMessage,
  retryOfflineMessage,
  summarizeOutboxItem,
  useOfflineOutbox,
} from '../lib/offlineOutbox';

interface LocalMessageRecord extends MessageRecord {
  hasPendingWrites?: boolean;
}

const MAX_VOICE_SECONDS = 42;
const MAX_MEDIA_DATAURL_CHARS = 340000;
const CANCEL_DRAG_THRESHOLD_PX = -72;
const LOCK_DRAG_THRESHOLD_PX = -48;
const MESSAGE_ACTION_WINDOW_MS = 60 * 60 * 1000;
const SWIPE_REPLY_THRESHOLD_PX = 48;
const QUICK_MESSAGE_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
const MORE_MESSAGE_REACTIONS = [
  '🔥',
  '🎉',
  '👏',
  '😍',
  '🥳',
  '💯',
  '🤩',
  '😭',
  '🤯',
  '🤝',
  '👀',
  '💀',
  '🫶',
  '🙌',
  '🤗',
  '✨',
  '😈',
  '🫡',
];

function pickAudioMimeType(): string {
  return pickHdAudioRecorderMimeType() || '';
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to encode audio recording'));
      }
    };
    reader.onerror = () => reject(reader.error || new Error('Audio read error'));
    reader.readAsDataURL(blob);
  });
}

function downsampleLevels(samples: number[], count = WAVEFORM_BAR_COUNT): number[] {
  if (samples.length === 0) {
    return Array.from({ length: count }, (_, idx) => 0.25 + ((idx * 7) % 5) * 0.12);
  }
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const start = Math.floor((i / count) * samples.length);
    const end = Math.max(start + 1, Math.floor(((i + 1) / count) * samples.length));
    let sum = 0;
    for (let j = start; j < end && j < samples.length; j++) {
      sum += samples[j];
    }
    const avg = sum / Math.max(1, end - start);
    out.push(Math.min(1, Math.max(0.16, avg)));
  }
  return out;
}

interface ChatViewProps {
  currentUser: PublicProfile;
  conversations: ConversationRecord[];
  friendsProfiles: PublicProfile[];
  allKnownProfiles: Map<string, PublicProfile>;
  onlineUids: string[];
  lastSeenByUid?: Record<string, number>;
  typingByConvo?: Record<string, string>;
  inChatByConvo?: Record<string, string>;
  deliveredByConvo?: Record<string, number>;
  pendingReactions: ReactionRecord[];
  selectedConversationId: string | null;
  unreadConversationIds?: Set<string>;
  onSelectConversation: (id: string | null) => void;
  onTypingChange?: (toUid: string, conversationId: string, isTyping: boolean) => void;
  onGoToReactions: () => void;
  onBoostProfile: () => Promise<void>;
  onStartDirectCall: (peer: PublicProfile, mode: 'video' | 'audio') => void;
  onOpenConversationWith: (peer: PublicProfile) => Promise<void>;
  onEnsureConversation?: (otherUid: string, initialMsg?: string) => Promise<string | null>;
  activeCall?: {
    callId: string;
    peerUid: string;
    mode: 'video' | 'audio';
    status: 'ringing' | 'active';
    messages: RoomChatMessage[];
    error?: string | null;
  } | null;
  onSendActiveCallChat?: (text: string) => void;
  onMarkActiveCallChatSeen?: () => void;
  onKeepActiveCallChat?: (msg: RoomChatMessage) => Promise<void> | void;
  onReportConversation?: (
    targetUid: string,
    conversationId: string,
    summary: string,
    reason: string
  ) => Promise<void>;
  messageAccessPendingCount?: number;
  sharedMessageGrantsCount?: number;
  onOpenMessageAccess?: () => void;
  getMessageAccessGrant?: (ownerUid: string) => MessageAccessGrantRecord | null;
  onAskMessageAccess?: (peer: PublicProfile) => Promise<void> | void;
  onOpenSharedMessages?: (grant: MessageAccessGrantRecord) => void;
}

function getMessageServerMs(msg: MessageRecord): number | null {
  const ts = msg.createdAt;
  if (!ts || typeof ts !== 'object') return null;
  const typed = ts as { toMillis?: () => number; seconds?: number };
  if (typeof typed.toMillis === 'function') return typed.toMillis();
  if (typeof typed.seconds === 'number') return typed.seconds * 1000;
  return null;
}

function getMessageSentMs(msg: MessageRecord, ownerUid?: string): number | null {
  if (typeof msg.clientSentAt === 'number' && Number.isFinite(msg.clientSentAt)) {
    return msg.clientSentAt;
  }
  if (ownerUid) {
    const localSentAt = getLocalClientSentAt(ownerUid, msg.id);
    if (localSentAt !== null) return localSentAt;
  }
  return getMessageServerMs(msg);
}

function formatMessageClock(ts: unknown, clientSentAt?: number): string {
  if (typeof clientSentAt === 'number' && Number.isFinite(clientSentAt)) {
    return new Date(clientSentAt).toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit',
    });
  }
  if (ts && typeof ts === 'object') {
    const typed = ts as { toMillis?: () => number; seconds?: number };
    const ms =
      typeof typed.toMillis === 'function'
        ? typed.toMillis()
        : typeof typed.seconds === 'number'
          ? typed.seconds * 1000
          : null;
    if (ms) {
      return new Date(ms).toLocaleTimeString([], {
        hour: 'numeric',
        minute: '2-digit',
      });
    }
  }
  return new Date().toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
}

function isWithinOneHourWindow(msg: MessageRecord): boolean {
  const createdMs = getMessageServerMs(msg);
  if (createdMs === null) return true;
  return Date.now() - createdMs < MESSAGE_ACTION_WINDOW_MS;
}

interface ParsedCallEvent {
  mode: 'video' | 'audio';
  outcome: 'completed' | 'declined' | 'missed' | 'canceled';
  durationSec: number;
  callerUid: string;
}

function parseCallEvent(raw?: string): ParsedCallEvent | null {
  if (!raw || typeof raw !== 'string') return null;
  const parts = raw.split('|');
  if (parts.length < 3) return null;
  const mode = parts[0] === 'video' ? 'video' : 'audio';
  const outcomeRaw = parts[1];
  const outcome: ParsedCallEvent['outcome'] =
    outcomeRaw === 'completed' ||
    outcomeRaw === 'declined' ||
    outcomeRaw === 'missed' ||
    outcomeRaw === 'canceled'
      ? outcomeRaw
      : 'canceled';
  const durationSec = Math.max(0, Number.parseInt(parts[2] || '0', 10) || 0);
  const callerUid = parts[3] || '';
  return { mode, outcome, durationSec, callerUid };
}

function summarizeMessage(msg: MessageRecord): string {
  if (msg.deletedForEveryone) return 'This message was deleted';
  if (msg.callEvent) {
    const parsed = parseCallEvent(msg.callEvent);
    if (parsed) {
      const kind = parsed.mode === 'video' ? 'Video call' : 'Voice call';
      if (parsed.outcome === 'completed') return `${kind} · ${formatVoiceClock(parsed.durationSec)}`;
      if (parsed.outcome === 'declined') return `Declined ${kind.toLowerCase()}`;
      if (parsed.outcome === 'missed') return `Missed ${kind.toLowerCase()}`;
      return `Canceled ${kind.toLowerCase()}`;
    }
  }
  if (msg.isSticker) {
    const base = msg.stickerAudioUrl ? '🔊 Sticker' : 'Sticker';
    return msg.stickerName ? `${base}: ${msg.stickerName}` : base;
  }
  if (msg.text) return msg.text;
  if (isAudioMediaUrl(msg.mediaUrl)) return 'Voice message';
  if (msg.mediaUrl) return 'Photo';
  return 'Message';
}

async function acquireCleanVoiceStream(): Promise<MediaStream> {
  return acquireHdAudioStream({ dspNoiseSuppression: true, channelCount: 1 });
}

export const ChatView: React.FC<ChatViewProps> = ({
  currentUser,
  conversations,
  friendsProfiles,
  allKnownProfiles,
  onlineUids,
  lastSeenByUid,
  typingByConvo,
  inChatByConvo,
  deliveredByConvo,
  pendingReactions,
  selectedConversationId,
  unreadConversationIds,
  onSelectConversation,
  onTypingChange,
  onGoToReactions,
  onBoostProfile,
  onStartDirectCall,
  onOpenConversationWith,
  onEnsureConversation,
  activeCall,
  onSendActiveCallChat,
  onMarkActiveCallChatSeen,
  onKeepActiveCallChat,
  onReportConversation,
  messageAccessPendingCount = 0,
  sharedMessageGrantsCount = 0,
  onOpenMessageAccess,
  getMessageAccessGrant,
  onAskMessageAccess,
  onOpenSharedMessages,
}) => {
  const [messages, setMessages] = useState<LocalMessageRecord[]>([]);
  const outboxItems = useOfflineOutbox(currentUser.uid);
  const [outboxActionItem, setOutboxActionItem] = useState<OutboxMessageItem | null>(null);
  const [text, setText] = useState('');
  const [tempCallSendMode, setTempCallSendMode] = useState(false);
  const [keepingTempIds, setKeepingTempIds] = useState<Record<string, boolean>>({});
  const [tempActionMsg, setTempActionMsg] = useState<RoomChatMessage | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [boosting, setBoosting] = useState(false);
  const [reportMenuOpen, setReportMenuOpen] = useState(false);
  const [reportSent, setReportSent] = useState(false);
  const [voiceState, setVoiceState] = useState<'idle' | 'holding' | 'locked' | 'preview'>('idle');
  const [voiceSeconds, setVoiceSeconds] = useState(0);
  const [liveWaveBars, setLiveWaveBars] = useState<number[]>(() =>
    Array.from({ length: 24 }, () => 0.18)
  );
  const [dragCancelOffset, setDragCancelOffset] = useState(0);
  const [dragLockProgress, setDragLockProgress] = useState(0);
  const [willCancelOnRelease, setWillCancelOnRelease] = useState(false);
  const [willLockOnMove, setWillLockOnMove] = useState(false);

  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedPreviewUrl, setRecordedPreviewUrl] = useState<string | null>(null);
  const [recordedPeaks, setRecordedPeaks] = useState<number[]>(() =>
    Array.from({ length: WAVEFORM_BAR_COUNT }, () => 0.3)
  );
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewProgress, setPreviewProgress] = useState(0);
  const [peerProfileOpen, setPeerProfileOpen] = useState(false);
  const [threadMenuOpen, setThreadMenuOpen] = useState(false);
  const [confirmDeleteConvo, setConfirmDeleteConvo] = useState<ConversationRecord | null>(null);
  const [convoActionMenu, setConvoActionMenu] = useState<ConversationRecord | null>(null);
  const [deletingConvo, setDeletingConvo] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 30000);
    return () => clearInterval(timer);
  }, []);

  // Message Long-press, Edit, Delete, Reply, Reactions & Forward state
  const [actionMessage, setActionMessage] = useState<MessageRecord | null>(null);
  const [showMoreActionEmojis, setShowMoreActionEmojis] = useState(false);
  const [reactionInspectorMsg, setReactionInspectorMsg] = useState<MessageRecord | null>(null);
  const [confirmDeleteMessage, setConfirmDeleteMessage] = useState<{
    msg: MessageRecord;
    mode: 'me' | 'everyone';
  } | null>(null);
  const [deletingMessage, setDeletingMessage] = useState(false);
  const [editingMessage, setEditingMessage] = useState<MessageRecord | null>(null);
  const [replyingTo, setReplyingTo] = useState<MessageRecord | null>(null);
  const [forwardingMessage, setForwardingMessage] = useState<MessageRecord | null>(null);
  const [forwardingToUid, setForwardingToUid] = useState<string | null>(null);
  const [swipeOffsets, setSwipeOffsets] = useState<Record<string, number>>({});
  const [lightboxImageUrl, setLightboxImageUrl] = useState<string | null>(null);

  useEffect(() => {
    setShowMoreActionEmojis(false);
  }, [actionMessage?.id]);

  useEffect(() => {
    if (!lightboxImageUrl) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxImageUrl(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxImageUrl]);
  const [pendingPhoto, setPendingPhoto] = useState<{
    previewUrl: string;
    dataUrl: string | null;
    compressing: boolean;
    sending: boolean;
    fileName: string;
    error: string | null;
  } | null>(null);
  const pendingPhotoPreviewUrlRef = useRef<string | null>(null);

  // Custom, Imported & Sound Stickers state
  const [stickerDrawerOpen, setStickerDrawerOpen] = useState(false);
  const [stickerStudioTarget, setStickerStudioTarget] = useState<
    Partial<StickerRecord> | null | undefined
  >(undefined);
  const [stickerImportOpen, setStickerImportOpen] = useState(false);
  const [userStickers, setUserStickers] = useState<StickerRecord[]>([]);
  const [recentStickerIds, setRecentStickerIds] = useState<string[]>(() =>
    loadRecentStickerIds(currentUser.uid)
  );
  const [playingSoundMsgId, setPlayingSoundMsgId] = useState<string | null>(null);
  const [stickerSheetMsg, setStickerSheetMsg] = useState<MessageRecord | null>(null);

  const messagesScrollRef = useRef<HTMLDivElement | null>(null);
  const loadedConvoIdRef = useRef<string | null>(null);
  const initialScrollConvoIdRef = useRef<string | null>(null);
  const prevVisibleCountRef = useRef<number>(0);
  const prevLastMsgIdRef = useRef<string | null>(null);
  const prevTempCallCountRef = useRef<number>(0);
  const autoTempCallIdRef = useRef<string | null>(null);
  const optimisticCreatedMsRef = useRef<Map<string, number>>(new Map());
  const onMarkActiveCallChatSeenRef = useRef(onMarkActiveCallChatSeen);
  onMarkActiveCallChatSeenRef.current = onMarkActiveCallChatSeen;
  const initialPinUntilRef = useRef<number>(0);
  const forceScrollBottomUntilRef = useRef<number>(0);
  const textInputRef = useRef<HTMLInputElement | null>(null);
  const seenStickerSoundIdsRef = useRef<Set<string>>(new Set());
  const stickerSoundHydratedConvoRef = useRef<string | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const convoLongPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const convoLongPressStartRef = useRef<{ x: number; y: number } | null>(null);
  const convoSuppressClickRef = useRef(false);
  const swipeGestureRef = useRef<{
    msg: MessageRecord;
    pointerId: number;
    startX: number;
    startY: number;
    horizontal: boolean;
    vibrated: boolean;
  } | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recorderStreamRef = useRef<MediaStream | null>(null);
  const recordAudioCtxRef = useRef<AudioContext | null>(null);
  const waveRafRef = useRef<number | null>(null);
  const capturedLevelsRef = useRef<number[]>([]);
  const voiceChunksRef = useRef<Blob[]>([]);
  const voiceTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const voiceActionRef = useRef<'preview' | 'send' | 'discard'>('preview');
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const voiceStateRef = useRef(voiceState);
  voiceStateRef.current = voiceState;
  const micGestureRef = useRef<{
    active: boolean;
    pointerId: number | null;
    startX: number;
    startY: number;
    startedAt: number;
    cancelled: boolean;
    locked: boolean;
    releasedEarly: boolean;
  }>({
    active: false,
    pointerId: null,
    startX: 0,
    startY: 0,
    startedAt: 0,
    cancelled: false,
    locked: false,
    releasedEarly: false,
  });

  const visibleConversations = conversations.filter(
    (c) => !(c.hiddenForUids || []).includes(currentUser.uid)
  );
  const selectedConvo =
    visibleConversations.find((c) => c.id === selectedConversationId) || null;
  const peerUid = selectedConvo
    ? selectedConvo.participants.find((id) => id !== currentUser.uid) || ''
    : '';
  const peerProfile = peerUid ? allKnownProfiles.get(peerUid) || null : null;
  const isPeerOnline = Boolean(peerUid && onlineUids.includes(peerUid));
  const peerConvoActivityMs =
    selectedConvo && selectedConvo.lastSenderId === peerUid
      ? getTimestampMs(selectedConvo.updatedAt)
      : null;
  const peerLastSeenMs = resolveLastSeenMs(
    peerUid,
    lastSeenByUid,
    peerProfile,
    peerConvoActivityMs
  );
  const peerLastSeenLabel = !isPeerOnline ? formatCompactLastSeen(peerLastSeenMs, nowMs) : null;
  const isPeerTyping = Boolean(
    selectedConvo && peerUid && typingByConvo?.[selectedConvo.id] === peerUid
  );
  const isPeerInChat = Boolean(
    selectedConvo && peerUid && inChatByConvo?.[selectedConvo.id] === peerUid
  );
  const isOnCallWithPeer = Boolean(activeCall && peerUid && activeCall.peerUid === peerUid);
  const activeCallMessages = isOnCallWithPeer && activeCall ? activeCall.messages : [];

  useEffect(() => {
    if (!isOnCallWithPeer || !activeCall?.callId) {
      autoTempCallIdRef.current = null;
      setTempCallSendMode(false);
      setTempActionMsg(null);
      setKeepingTempIds({});
      prevTempCallCountRef.current = 0;
      return;
    }
    if (autoTempCallIdRef.current !== activeCall.callId) {
      autoTempCallIdRef.current = activeCall.callId;
      setTempCallSendMode(true);
      setStickerDrawerOpen(false);
    }
  }, [isOnCallWithPeer, activeCall?.callId]);

  useEffect(() => {
    if (tempCallSendMode) {
      setStickerDrawerOpen(false);
    }
  }, [tempCallSendMode]);

  useEffect(() => {
    if (!selectedConvo || !isOnCallWithPeer) return;
    const markSeenIfVisible = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      const hasUnseenTemp = activeCallMessages.some(
        (m) => m.uid !== currentUser.uid && m.uid !== 'moderator' && !m.seenAt
      );
      if (hasUnseenTemp) {
        onMarkActiveCallChatSeenRef.current?.();
      }
    };
    markSeenIfVisible();
    window.addEventListener('focus', markSeenIfVisible);
    document.addEventListener('visibilitychange', markSeenIfVisible);
    return () => {
      window.removeEventListener('focus', markSeenIfVisible);
      document.removeEventListener('visibilitychange', markSeenIfVisible);
    };
  }, [selectedConvo?.id, isOnCallWithPeer, activeCallMessages, currentUser.uid]);

  const markingReceiptsRef = useRef<Set<string>>(new Set());
  const lastTypingSentAtRef = useRef<number>(0);
  const typingActiveRef = useRef<{ convoId: string; peerUid: string } | null>(null);
  const typingIdleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stopTypingSignal = () => {
    if (typingIdleTimerRef.current) {
      clearTimeout(typingIdleTimerRef.current);
      typingIdleTimerRef.current = null;
    }
    if (typingActiveRef.current) {
      const { convoId, peerUid: targetUid } = typingActiveRef.current;
      typingActiveRef.current = null;
      lastTypingSentAtRef.current = 0;
      onTypingChange?.(targetUid, convoId, false);
    }
  };

  useEffect(() => {
    loadedConvoIdRef.current = null;
    initialScrollConvoIdRef.current = null;
    prevVisibleCountRef.current = 0;
    prevLastMsgIdRef.current = null;
    initialPinUntilRef.current = 0;
    forceScrollBottomUntilRef.current = 0;
    setMessages([]);

    if (pendingPhotoPreviewUrlRef.current) {
      URL.revokeObjectURL(pendingPhotoPreviewUrlRef.current);
      pendingPhotoPreviewUrlRef.current = null;
    }
    setPendingPhoto(null);

    if (!selectedConvo) {
      return;
    }

    const activeConvoId = selectedConvo.id;
    const msgPath = `conversations/${activeConvoId}/messages`;
    const q = query(
      collection(db, 'conversations', activeConvoId, 'messages'),
      where('participants', 'array-contains', currentUser.uid)
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const list: LocalMessageRecord[] = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<MessageRecord, 'id'>),
            hasPendingWrites: d.metadata.hasPendingWrites,
          }))
          .sort((a, b) => {
            const aMs = getMessageSentMs(a, currentUser.uid) ?? Number.MAX_SAFE_INTEGER;
            const bMs = getMessageSentMs(b, currentUser.uid) ?? Number.MAX_SAFE_INTEGER;
            return aMs - bMs;
          });
        loadedConvoIdRef.current = activeConvoId;
        setMessages(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, msgPath)
    );

    return () => unsub();
  }, [selectedConvo?.id, currentUser.uid]);

  useEffect(() => {
    for (const m of messages) {
      if (!m.hasPendingWrites && getMessageServerMs(m) !== null) {
        markOutboxItemCommittedIfPresent(currentUser.uid, m.id);
      }
    }
  }, [messages, currentUser.uid]);

  // Subscribe to user's custom, imported & favorite stickers
  useEffect(() => {
    setRecentStickerIds(loadRecentStickerIds(currentUser.uid));
    const q = query(
      collection(db, 'userStickers'),
      where('ownerUid', '==', currentUser.uid),
      limit(250)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const rows: StickerRecord[] = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<StickerRecord, 'id'>),
          }))
          .sort((a, b) => {
            const bSec = (b.updatedAt as { seconds?: number } | null)?.seconds ?? 0;
            const aSec = (a.updatedAt as { seconds?: number } | null)?.seconds ?? 0;
            return bSec - aSec;
          });
        setUserStickers(rows);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'userStickers')
    );
    return () => unsub();
  }, [currentUser.uid]);

  // Auto-play newly arrived incoming sound stickers without blasting old chat history
  useEffect(() => {
    if (!selectedConvo) {
      stickerSoundHydratedConvoRef.current = null;
      seenStickerSoundIdsRef.current.clear();
      return;
    }
    if (stickerSoundHydratedConvoRef.current !== selectedConvo.id) {
      if (messages.length > 0) {
        stickerSoundHydratedConvoRef.current = selectedConvo.id;
        seenStickerSoundIdsRef.current = new Set(messages.map((m) => m.id));
      }
      return;
    }

    for (const msg of messages) {
      if (seenStickerSoundIdsRef.current.has(msg.id)) continue;
      seenStickerSoundIdsRef.current.add(msg.id);
      if (
        msg.senderId !== currentUser.uid &&
        !msg.deletedForEveryone &&
        msg.isSticker &&
        msg.stickerAudioUrl
      ) {
        setPlayingSoundMsgId(msg.id);
        void playStickerSound(msg.stickerAudioUrl, () => {
          setPlayingSoundMsgId((cur) => (cur === msg.id ? null : cur));
        });
      }
    }
  }, [selectedConvo?.id, messages, currentUser.uid]);

  // Mark incoming messages as delivered (always) and seen (when tab is visible & focused)
  useEffect(() => {
    if (!selectedConvo) return;

    const markReceipts = async () => {
      const isVisible =
        typeof document === 'undefined' || document.visibilityState === 'visible';
      const toUpdate = messages.filter((m) => {
        if (m.senderId === currentUser.uid) return false;
        const needsDelivered = !m.deliveredAt;
        const needsSeen = isVisible && !m.seenAt;
        if (!needsDelivered && !needsSeen) return false;
        const key = `${m.id}_${needsSeen ? 's' : 'd'}`;
        return !markingReceiptsRef.current.has(key);
      });

      if (toUpdate.length > 0) {
        const batch = writeBatch(db);
        const addedKeys: string[] = [];
        for (const m of toUpdate.slice(0, 400)) {
          const needsDelivered = !m.deliveredAt;
          const needsSeen = isVisible && !m.seenAt;
          const key = `${m.id}_${needsSeen ? 's' : 'd'}`;
          markingReceiptsRef.current.add(key);
          addedKeys.push(key);
          const patch: Record<string, unknown> = {};
          if (needsDelivered) patch.deliveredAt = serverTimestamp();
          if (needsSeen) patch.seenAt = serverTimestamp();
          batch.update(
            doc(db, 'conversations', selectedConvo.id, 'messages', m.id),
            patch
          );
        }
        try {
          await batch.commit();
        } catch {
          for (const k of addedKeys) {
            markingReceiptsRef.current.delete(k);
          }
        }
      }

      if (
        selectedConvo.lastSenderId &&
        selectedConvo.lastSenderId !== currentUser.uid &&
        (!selectedConvo.lastMessageDeliveredAt ||
          (isVisible && !selectedConvo.lastMessageSeenAt))
      ) {
        const convoPatch: Record<string, unknown> = {};
        if (!selectedConvo.lastMessageDeliveredAt) {
          convoPatch.lastMessageDeliveredAt = serverTimestamp();
        }
        if (isVisible && !selectedConvo.lastMessageSeenAt) {
          convoPatch.lastMessageSeenAt = serverTimestamp();
        }
        if (Object.keys(convoPatch).length > 0) {
          const convoKey = `convo_${selectedConvo.id}_${
            getTimestampMs(selectedConvo.updatedAt) ?? 0
          }_${isVisible ? 's' : 'd'}`;
          if (!markingReceiptsRef.current.has(convoKey)) {
            markingReceiptsRef.current.add(convoKey);
            void updateDoc(doc(db, 'conversations', selectedConvo.id), convoPatch).catch(
              () => {
                markingReceiptsRef.current.delete(convoKey);
              }
            );
          }
        }
      }
    };

    void markReceipts();

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void markReceipts();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onVisibility);
    };
  }, [
    selectedConvo?.id,
    selectedConvo?.lastSenderId,
    selectedConvo?.lastMessageDeliveredAt,
    selectedConvo?.lastMessageSeenAt,
    selectedConvo?.updatedAt,
    messages,
    currentUser.uid,
  ]);

  useEffect(() => {
    if (!isPeerTyping) return;
    const el = messagesScrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceFromBottom < 140) {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    }
  }, [isPeerTyping]);

  const stopLiveWaveformMeter = () => {
    if (waveRafRef.current !== null) {
      cancelAnimationFrame(waveRafRef.current);
      waveRafRef.current = null;
    }
    if (recordAudioCtxRef.current) {
      const ctx = recordAudioCtxRef.current;
      recordAudioCtxRef.current = null;
      if (ctx.state !== 'closed') {
        void ctx.close().catch(() => {});
      }
    }
  };

  const resetGestureUi = () => {
    micGestureRef.current.active = false;
    micGestureRef.current.pointerId = null;
    setDragCancelOffset(0);
    setDragLockProgress(0);
    setWillCancelOnRelease(false);
    setWillLockOnMove(false);
  };

  const cleanupVoiceSession = () => {
    if (voiceTimerRef.current) {
      clearInterval(voiceTimerRef.current);
      voiceTimerRef.current = null;
    }
    stopLiveWaveformMeter();
    resetGestureUi();
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      voiceActionRef.current = 'discard';
      try {
        recorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    recorderRef.current = null;
    recorderStreamRef.current?.getTracks().forEach((t) => t.stop());
    recorderStreamRef.current = null;
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
    }
    if (recordedPreviewUrl) {
      URL.revokeObjectURL(recordedPreviewUrl);
    }
    capturedLevelsRef.current = [];
    setRecordedPreviewUrl(null);
    setRecordedBlob(null);
    setPreviewPlaying(false);
    setPreviewProgress(0);
    setVoiceSeconds(0);
    setLiveWaveBars(Array.from({ length: 24 }, () => 0.18));
    setVoiceState('idle');
  };

  useEffect(() => {
    stopTypingSignal();
    setPeerProfileOpen(false);
    setThreadMenuOpen(false);
    setReportMenuOpen(false);
    setActionMessage(null);
    setOutboxActionItem(null);
    setShowMoreActionEmojis(false);
    setReactionInspectorMsg(null);
    setEditingMessage(null);
    setReplyingTo(null);
    setForwardingMessage(null);
    setStickerDrawerOpen(false);
    setStickerSheetMsg(null);
    stopStickerSound();
    setPlayingSoundMsgId(null);
    setSwipeOffsets({});
    cleanupVoiceSession();
  }, [selectedConvo?.id]);

  useEffect(() => {
    return () => {
      stopTypingSignal();
      stopStickerSound();
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
      if (convoLongPressTimerRef.current) clearTimeout(convoLongPressTimerRef.current);
      if (voiceTimerRef.current) clearInterval(voiceTimerRef.current);
      stopLiveWaveformMeter();
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        try {
          recorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      recorderStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const clearConvoLongPress = () => {
    if (convoLongPressTimerRef.current) {
      clearTimeout(convoLongPressTimerRef.current);
      convoLongPressTimerRef.current = null;
    }
    convoLongPressStartRef.current = null;
  };

  const handleConvoPointerDown = (
    e: React.PointerEvent<HTMLButtonElement>,
    convo: ConversationRecord
  ) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    clearConvoLongPress();
    convoSuppressClickRef.current = false;
    convoLongPressStartRef.current = { x: e.clientX, y: e.clientY };
    convoLongPressTimerRef.current = setTimeout(() => {
      convoLongPressTimerRef.current = null;
      convoLongPressStartRef.current = null;
      convoSuppressClickRef.current = true;
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate(15);
        } catch {
          // ignore
        }
      }
      setConvoActionMenu(convo);
    }, 450);
  };

  const handleConvoPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const start = convoLongPressStartRef.current;
    if (!start) return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) {
      clearConvoLongPress();
    }
  };

  const flashStatus = (msg: string) => {
    setStatusNotice(msg);
    setTimeout(() => {
      setStatusNotice((cur) => (cur === msg ? null : cur));
    }, 2400);
  };

  const myClearedAtMs = selectedConvo?.clearedAtByUid?.[currentUser.uid]
    ? getTimestampMs(selectedConvo.clearedAtByUid[currentUser.uid])
    : null;

  const visibleMessages: LocalMessageRecord[] = messages.filter((m) => {
    if ((m.hiddenForUids || []).includes(currentUser.uid)) return false;
    if (myClearedAtMs) {
      const msgMs = getMessageServerMs(m);
      if (msgMs && msgMs <= myClearedAtMs) return false;
    }
    return true;
  });

  const messagesById = new Map<string, LocalMessageRecord>();
  for (const m of visibleMessages) {
    messagesById.set(m.id, m);
  }

  const convoOutboxItems = selectedConvo
    ? outboxItems.filter((oi) => oi.conversationId === selectedConvo.id)
    : [];
  const outboxById = new Map<string, OutboxMessageItem>();
  for (const oi of convoOutboxItems) {
    outboxById.set(oi.id, oi);
  }

  // While the call is active, any kept temporary message remains strictly in-place inside
  // the temporary timeline so it stays between surrounding temporary messages; once the call
  // cuts, the Firestore record stays in visibleMessages permanently.
  const suppressedKeptIds = new Set<string>();
  if (isOnCallWithPeer) {
    for (const tm of activeCallMessages) {
      if (tm.keptPermanent && tm.keptMessageId) {
        suppressedKeptIds.add(tm.keptMessageId);
      }
    }
  }

  let maxKnownSortMs = 0;
  for (const m of visibleMessages) {
    const ms = getMessageSentMs(m, currentUser.uid);
    if (ms !== null && ms > maxKnownSortMs) maxKnownSortMs = ms;
  }
  for (const tm of activeCallMessages) {
    if (tm.createdAt > maxKnownSortMs) maxKnownSortMs = tm.createdAt;
  }
  for (const oi of convoOutboxItems) {
    if (oi.clientSentAt > maxKnownSortMs) maxKnownSortMs = oi.clientSentAt;
  }

  type ChatTimelineItem =
    | { kind: 'saved'; key: string; sortMs: number; seq: number; msg: LocalMessageRecord }
    | { kind: 'temp'; key: string; sortMs: number; seq: number; tm: RoomChatMessage }
    | { kind: 'outbox'; key: string; sortMs: number; seq: number; item: OutboxMessageItem };

  const timelineItems: ChatTimelineItem[] = [];
  const renderedOutboxAsSaved = new Set<string>();

  visibleMessages.forEach((msg, idx) => {
    if (suppressedKeptIds.has(msg.id)) return;
    const outboxMatch = outboxById.get(msg.id);
    if (outboxMatch) {
      const serverConfirmed =
        !msg.hasPendingWrites &&
        getMessageServerMs(msg) !== null &&
        outboxMatch.status !== 'failed_offline';
      if (!serverConfirmed) {
        return;
      }
      renderedOutboxAsSaved.add(msg.id);
    }

    const sentMs = getMessageSentMs(msg, currentUser.uid);
    let sortMs: number;
    if (sentMs !== null) {
      sortMs = sentMs;
      optimisticCreatedMsRef.current.delete(msg.id);
    } else {
      const existingFallback = optimisticCreatedMsRef.current.get(msg.id);
      if (existingFallback !== undefined) {
        sortMs = existingFallback;
      } else {
        sortMs = Math.max(Date.now(), maxKnownSortMs + 1);
        maxKnownSortMs = sortMs;
        optimisticCreatedMsRef.current.set(msg.id, sortMs);
      }
    }
    timelineItems.push({
      kind: 'saved',
      key: msg.id,
      sortMs,
      seq: idx,
      msg,
    });
  });

  convoOutboxItems.forEach((oi) => {
    if (renderedOutboxAsSaved.has(oi.id)) return;
    timelineItems.push({
      kind: 'outbox',
      key: oi.id,
      sortMs: oi.clientSentAt,
      seq: visibleMessages.length + 10000 + oi.seq,
      item: oi,
    });
  });

  if (isOnCallWithPeer) {
    activeCallMessages.forEach((tm, idx) => {
      timelineItems.push({
        kind: 'temp',
        key: `call_temp_${tm.id}`,
        sortMs: tm.createdAt || Date.now(),
        seq: visibleMessages.length + idx,
        tm,
      });
    });
  }

  timelineItems.sort((a, b) => a.sortMs - b.sortMs || a.seq - b.seq);

  const handleKeepTempMessage = async (tm: RoomChatMessage) => {
    if (!onKeepActiveCallChat || tm.keptPermanent || keepingTempIds[tm.id]) return;
    setKeepingTempIds((prev) => ({ ...prev, [tm.id]: true }));
    setSendError(null);
    try {
      await onKeepActiveCallChat(tm);
      flashStatus('Message kept permanently in chat');
    } catch (err) {
      console.error('Failed to keep temporary message', err);
      setSendError('Could not save that message permanently. Please try again.');
    } finally {
      setKeepingTempIds((prev) => {
        const next = { ...prev };
        delete next[tm.id];
        return next;
      });
    }
  };

  const scrollMessagesToBottom = (smooth = false) => {
    const snap = () => {
      const el = messagesScrollRef.current;
      if (!el) return;
      if (smooth) {
        el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      } else {
        el.scrollTop = el.scrollHeight;
      }
    };
    snap();
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(snap);
    }
  };

  useLayoutEffect(() => {
    if (!selectedConvo?.id || loadedConvoIdRef.current !== selectedConvo.id) return;
    const el = messagesScrollRef.current;
    if (!el) return;

    const lastItem =
      timelineItems.length > 0 ? timelineItems[timelineItems.length - 1] : null;
    const lastKey = lastItem?.key ?? null;

    if (initialScrollConvoIdRef.current !== selectedConvo.id) {
      initialScrollConvoIdRef.current = selectedConvo.id;
      prevVisibleCountRef.current = timelineItems.length;
      prevLastMsgIdRef.current = lastKey;
      prevTempCallCountRef.current = activeCallMessages.length;
      initialPinUntilRef.current = Date.now() + 450;
      el.scrollTop = el.scrollHeight;
      return;
    }

    const appended =
      timelineItems.length > prevVisibleCountRef.current ||
      (lastKey !== null && lastKey !== prevLastMsgIdRef.current);

    prevVisibleCountRef.current = timelineItems.length;
    prevLastMsgIdRef.current = lastKey;
    prevTempCallCountRef.current = activeCallMessages.length;

    if (appended && lastItem) {
      const isMine =
        lastItem.kind === 'outbox'
          ? true
          : lastItem.kind === 'temp'
            ? lastItem.tm.uid === currentUser.uid
            : lastItem.msg.senderId === currentUser.uid;
      const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
      const forceScroll = Date.now() < forceScrollBottomUntilRef.current;
      if (isMine || forceScroll) {
        scrollMessagesToBottom(false);
      } else if (distanceFromBottom < 260) {
        el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      }
    }
  }, [selectedConvo?.id, timelineItems.length, timelineItems[timelineItems.length - 1]?.key, currentUser.uid, activeCallMessages.length]);

  const sendMessage = async (payloadText: string, mediaUrl = '', customLastMessage?: string) => {
    if (!selectedConvo) return;
    const cleanText = payloadText.trim().slice(0, 1000);
    if (!cleanText && !mediaUrl) return;
    if (mediaUrl.length > MAX_MEDIA_DATAURL_CHARS) {
      setSendError('Attachment is too large. Please keep voice clips under 42 seconds.');
      return;
    }

    if (editingMessage) {
      if (!cleanText) return;
      if (!isWithinOneHourWindow(editingMessage)) {
        setSendError('Messages can only be edited within 1 hour of sending.');
        setEditingMessage(null);
        return;
      }
      setSending(true);
      setSendError(null);
      try {
        await updateDoc(
          doc(db, 'conversations', selectedConvo.id, 'messages', editingMessage.id),
          {
            text: cleanText,
            editedAt: serverTimestamp(),
          }
        );
        const latestVisible = messages[messages.length - 1];
        if (
          latestVisible?.id === editingMessage.id &&
          selectedConvo.lastSenderId === currentUser.uid
        ) {
          await updateDoc(doc(db, 'conversations', selectedConvo.id), {
            lastMessage: cleanText.slice(0, 480),
            lastSenderId: currentUser.uid,
            updatedAt: serverTimestamp(),
            lastMessageDeliveredAt: deleteField(),
            lastMessageSeenAt: deleteField(),
          });
        }
        setEditingMessage(null);
        setText('');
        stopTypingSignal();
        flashStatus('Message edited');
      } catch (err) {
        console.error('Failed to edit message', err);
        setSendError('Could not edit message (only available within 1 hour).');
      } finally {
        setSending(false);
      }
      return;
    }

    stopTypingSignal();
    forceScrollBottomUntilRef.current = Date.now() + 2600;
    setSendError(null);
    const replyPreview = replyingTo ? summarizeMessage(replyingTo).slice(0, 180) : '';
    const targetPeerUid = selectedConvo.participants.find((id) => id !== currentUser.uid) || '';

    enqueueOfflineMessage({
      ownerUid: currentUser.uid,
      conversationId: selectedConvo.id,
      participants: selectedConvo.participants,
      peerUid: targetPeerUid,
      text: cleanText,
      mediaUrl,
      ...(customLastMessage ? { customLastMessage } : {}),
      ...(replyPreview ? { replyPreview } : {}),
      senderName: currentUser.displayName,
      senderPhoto: currentUser.photoUrl,
    });

    setText('');
    setReplyingTo(null);
    scrollMessagesToBottom(false);
  };

  const handleSendSticker = async (sticker: SendStickerInput) => {
    if (!selectedConvo) return;
    if (!sticker.imageUrl || sticker.imageUrl.length > MAX_STICKER_IMAGE_CHARS) {
      setSendError('Sticker image is too large.');
      return;
    }
    if (sticker.audioUrl && sticker.audioUrl.length > MAX_STICKER_AUDIO_CHARS) {
      setSendError('Sticker sound clip is too large.');
      return;
    }

    stopTypingSignal();
    forceScrollBottomUntilRef.current = Date.now() + 2600;
    setSendError(null);
    const nextRecent = saveRecentStickerId(currentUser.uid, sticker.id);
    setRecentStickerIds(nextRecent);

    const ownedSticker = userStickers.find(
      (s) => s.id === sticker.id || s.imageUrl === sticker.imageUrl
    );
    if (ownedSticker && !isNavigatorOffline()) {
      void updateDoc(doc(db, 'userStickers', ownedSticker.id), {
        lastUsedMs: Math.floor(Date.now()),
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }

    const replyPreview = replyingTo ? summarizeMessage(replyingTo).slice(0, 180) : '';
    const cleanStickerName = (sticker.name || 'Sticker').trim().slice(0, 60) || 'Sticker';
    const targetPeerUid = selectedConvo.participants.find((id) => id !== currentUser.uid) || '';

    enqueueOfflineMessage({
      ownerUid: currentUser.uid,
      conversationId: selectedConvo.id,
      participants: selectedConvo.participants,
      peerUid: targetPeerUid,
      text: '',
      mediaUrl: sticker.imageUrl,
      isSticker: true,
      stickerName: cleanStickerName,
      ...(sticker.audioUrl ? { stickerAudioUrl: sticker.audioUrl } : {}),
      ...(replyPreview ? { replyPreview } : {}),
      senderName: currentUser.displayName,
      senderPhoto: currentUser.photoUrl,
    });

    setReplyingTo(null);
    scrollMessagesToBottom(false);
  };

  const handleSaveStudioSticker = async (payload: StickerSavePayload, andSend: boolean) => {
    const cleanName = payload.name.trim().slice(0, 60) || 'Custom Sticker';
    const cleanPack = payload.packName.trim().slice(0, 48) || 'My Stickers';
    const cleanTags = payload.tags
      .map((t) => String(t).trim().slice(0, 24))
      .filter(Boolean)
      .slice(0, 8);
    const cleanAudio = (payload.audioUrl || '').slice(0, MAX_STICKER_AUDIO_CHARS);

    let savedId = payload.id || '';
    const existingOwned = payload.id
      ? userStickers.find((s) => s.id === payload.id && s.ownerUid === currentUser.uid)
      : undefined;

    if (existingOwned) {
      await updateDoc(doc(db, 'userStickers', existingOwned.id), {
        name: cleanName,
        packName: cleanPack,
        imageUrl: payload.imageUrl,
        audioUrl: cleanAudio,
        tags: cleanTags,
        lastUsedMs: Math.floor(Date.now()),
        updatedAt: serverTimestamp(),
      });
      savedId = existingOwned.id;
      flashStatus('Sticker updated');
    } else {
      const ref = await addDoc(collection(db, 'userStickers'), {
        ownerUid: currentUser.uid,
        name: cleanName,
        packName: cleanPack,
        imageUrl: payload.imageUrl,
        audioUrl: cleanAudio,
        isFavorite: true,
        lastUsedMs: Math.floor(Date.now()),
        source: 'created',
        tags: cleanTags,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      savedId = ref.id;
      flashStatus('Saved to My Stickers');
    }

    setStickerStudioTarget(undefined);
    if (andSend && selectedConvo) {
      if (cleanAudio) {
        void playStickerSound(cleanAudio);
      }
      await handleSendSticker({
        id: savedId || `custom_${Date.now()}`,
        name: cleanName,
        imageUrl: payload.imageUrl,
        audioUrl: cleanAudio,
      });
      setStickerDrawerOpen(false);
    }
  };

  const handleImportStickers = async (
    packName: string,
    items: Array<{ name: string; imageUrl: string; audioUrl: string }>
  ) => {
    const cleanPack = packName.trim().slice(0, 48) || 'WhatsApp Pack';
    const batch = writeBatch(db);
    let count = 0;
    for (const item of items.slice(0, 30)) {
      if (!item.imageUrl || item.imageUrl.length > 220000) continue;
      const ref = doc(collection(db, 'userStickers'));
      batch.set(ref, {
        ownerUid: currentUser.uid,
        name: item.name.trim().slice(0, 60) || 'Imported Sticker',
        packName: cleanPack,
        imageUrl: item.imageUrl,
        audioUrl: (item.audioUrl || '').slice(0, 220000),
        isFavorite: false,
        source: 'imported',
        tags: ['imported'],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      count += 1;
    }
    if (count > 0) {
      await batch.commit();
      flashStatus(`Imported ${count} sticker${count === 1 ? '' : 's'} to ${cleanPack}`);
    }
    setStickerImportOpen(false);
  };

  const handleToggleFavoriteSticker = async (sticker: ToggleFavoriteInput) => {
    try {
      const existing = userStickers.find(
        (s) => (sticker.id && s.id === sticker.id) || s.imageUrl === sticker.imageUrl
      );
      if (existing) {
        const nextFav = !existing.isFavorite;
        await updateDoc(doc(db, 'userStickers', existing.id), {
          isFavorite: nextFav,
          updatedAt: serverTimestamp(),
        });
        flashStatus(nextFav ? 'Added to Favorites' : 'Removed from Favorites');
      } else {
        await addDoc(collection(db, 'userStickers'), {
          ownerUid: currentUser.uid,
          name: (sticker.name || 'Sticker').trim().slice(0, 60) || 'Sticker',
          packName: (sticker.packName || 'Saved Favorites').trim().slice(0, 48) || 'Saved Favorites',
          imageUrl: sticker.imageUrl,
          audioUrl: (sticker.audioUrl || '').slice(0, 220000),
          isFavorite: true,
          source: 'saved',
          tags: (sticker.tags || []).map((t) => String(t).trim().slice(0, 24)).filter(Boolean).slice(0, 8),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        flashStatus('Added to Favorites');
      }
    } catch (err) {
      setSendError('Could not update sticker favorite.');
      handleFirestoreError(err, OperationType.WRITE, 'userStickers');
    }
  };

  const handleDeleteCustomSticker = async (sticker: StickerRecord) => {
    try {
      await deleteDoc(doc(db, 'userStickers', sticker.id));
      flashStatus('Sticker deleted');
    } catch (err) {
      setSendError('Could not delete sticker.');
      handleFirestoreError(err, OperationType.DELETE, `userStickers/${sticker.id}`);
    }
  };

  const handleDeleteForMe = async (msg: MessageRecord) => {
    if (!selectedConvo) return;
    setActionMessage(null);
    try {
      await updateDoc(doc(db, 'conversations', selectedConvo.id, 'messages', msg.id), {
        hiddenForUids: arrayUnion(currentUser.uid),
      });
      flashStatus('Deleted for you');
    } catch (err) {
      setSendError('Could not delete message for you.');
      handleFirestoreError(
        err,
        OperationType.UPDATE,
        `conversations/${selectedConvo.id}/messages/${msg.id}`
      );
    }
  };

  const toggleMessageReaction = async (msg: MessageRecord, emoji: string) => {
    if (!selectedConvo || msg.deletedForEveryone) return;
    const cleanEmoji = emoji.trim().slice(0, 16);
    if (!cleanEmoji) return;
    const existing = msg.reactions?.[currentUser.uid];
    const nextValue = existing === cleanEmoji ? deleteField() : cleanEmoji;
    try {
      await updateDoc(doc(db, 'conversations', selectedConvo.id, 'messages', msg.id), {
        [`reactions.${currentUser.uid}`]: nextValue,
      });
    } catch (err) {
      setSendError('Could not update message reaction.');
      handleFirestoreError(
        err,
        OperationType.UPDATE,
        `conversations/${selectedConvo.id}/messages/${msg.id}`
      );
    }
  };

  const handleDeleteForEveryone = async (msg: MessageRecord) => {
    if (!selectedConvo) return;
    if (msg.senderId !== currentUser.uid || !isWithinOneHourWindow(msg)) {
      setSendError('Delete for everyone is only available within 1 hour of sending.');
      setActionMessage(null);
      return;
    }
    setActionMessage(null);
    try {
      await updateDoc(doc(db, 'conversations', selectedConvo.id, 'messages', msg.id), {
        text: '',
        mediaUrl: '',
        ...(msg.stickerAudioUrl ? { stickerAudioUrl: '' } : {}),
        archivedText: msg.text || '',
        archivedMediaUrl: msg.mediaUrl || '',
        deletedByUid: currentUser.uid,
        deletedForEveryone: true,
        deletedAt: serverTimestamp(),
      });
      const latestMsg = messages[messages.length - 1];
      if (latestMsg?.id === msg.id && selectedConvo.lastSenderId === currentUser.uid) {
        await updateDoc(doc(db, 'conversations', selectedConvo.id), {
          lastMessage: 'This message was deleted',
          lastSenderId: currentUser.uid,
          updatedAt: serverTimestamp(),
          lastMessageDeliveredAt: deleteField(),
          lastMessageSeenAt: deleteField(),
        });
      }
      flashStatus('Deleted for everyone');
    } catch (err) {
      setSendError('Could not delete message for everyone.');
      handleFirestoreError(
        err,
        OperationType.UPDATE,
        `conversations/${selectedConvo.id}/messages/${msg.id}`
      );
    }
  };

  const handleDeleteConversation = async (convo: ConversationRecord) => {
    if (deletingConvo) return;
    setDeletingConvo(true);
    setSendError(null);
    try {
      await updateDoc(doc(db, 'conversations', convo.id), {
        hiddenForUids: arrayUnion(currentUser.uid),
        [`clearedAtByUid.${currentUser.uid}`]: serverTimestamp(),
      });
      setConfirmDeleteConvo(null);
      setThreadMenuOpen(false);
      setReportMenuOpen(false);
      if (selectedConversationId === convo.id) {
        onSelectConversation(null);
      }
      flashStatus('Conversation deleted');
    } catch (err) {
      setSendError('Could not delete conversation.');
      handleFirestoreError(err, OperationType.UPDATE, `conversations/${convo.id}`);
    } finally {
      setDeletingConvo(false);
    }
  };

  const handleForwardToUser = async (target: PublicProfile) => {
    if (!forwardingMessage || forwardingToUid) return;
    if (forwardingMessage.deletedForEveryone) {
      setForwardingMessage(null);
      return;
    }
    const existingConvo = conversations.find((c) => c.participants.includes(target.uid));
    const fwdText = forwardingMessage.text || '';
    const fwdMedia = forwardingMessage.mediaUrl || '';
    const isFwdSticker = Boolean(forwardingMessage.isSticker && fwdMedia);
    const lastLabel = isFwdSticker
      ? forwardingMessage.stickerAudioUrl
        ? '🔊 Sticker'
        : 'Sticker'
      : fwdText || (isAudioMediaUrl(fwdMedia) ? 'Forwarded voice message' : 'Forwarded a photo');

    if (existingConvo) {
      enqueueOfflineMessage({
        ownerUid: currentUser.uid,
        conversationId: existingConvo.id,
        participants: existingConvo.participants,
        peerUid: target.uid,
        text: fwdText,
        mediaUrl: fwdMedia,
        customLastMessage: lastLabel,
        ...(isFwdSticker
          ? {
              isSticker: true,
              stickerName: (forwardingMessage.stickerName || 'Sticker').slice(0, 60),
              ...(forwardingMessage.stickerAudioUrl
                ? { stickerAudioUrl: forwardingMessage.stickerAudioUrl }
                : {}),
            }
          : {}),
        isForwarded: true,
        senderName: currentUser.displayName,
        senderPhoto: currentUser.photoUrl,
      });
      setForwardingMessage(null);
      flashStatus(
        isNavigatorOffline()
          ? `Queued forward to ${target.displayName}`
          : `Forwarded to ${target.displayName}`
      );
      return;
    }

    if (isNavigatorOffline()) {
      setSendError('Connect to network once to start a new thread with this user.');
      return;
    }

    setForwardingToUid(target.uid);
    setSendError(null);
    try {
      const targetConvId = onEnsureConversation
        ? await onEnsureConversation(target.uid, 'Forwarded a message')
        : null;

      if (!targetConvId) {
        setSendError('Unable to open target conversation.');
        return;
      }

      const fwdParticipants = [currentUser.uid, target.uid].sort();
      const forwardSentAt = Date.now();

      await addDoc(collection(db, 'conversations', targetConvId, 'messages'), {
        conversationId: targetConvId,
        participants: fwdParticipants,
        senderId: currentUser.uid,
        text: fwdText,
        mediaUrl: fwdMedia,
        clientSentAt: forwardSentAt,
        ...(isFwdSticker
          ? {
              isSticker: true,
              stickerName: (forwardingMessage.stickerName || 'Sticker').slice(0, 60),
              ...(forwardingMessage.stickerAudioUrl
                ? { stickerAudioUrl: forwardingMessage.stickerAudioUrl }
                : {}),
            }
          : {}),
        isForwarded: true,
        createdAt: serverTimestamp(),
      });

      await updateDoc(doc(db, 'conversations', targetConvId), {
        lastMessage: lastLabel.slice(0, 480),
        lastSenderId: currentUser.uid,
        updatedAt: serverTimestamp(),
        hiddenForUids: [],
        lastMessageDeliveredAt: deleteField(),
        lastMessageSeenAt: deleteField(),
      });

      void notifyRecipientMessagePush({
        getIdToken: async () => (auth.currentUser ? await auth.currentUser.getIdToken() : null),
        toUid: target.uid,
        conversationId: targetConvId,
        previewText: lastLabel,
        senderName: currentUser.displayName,
        senderPhoto: currentUser.photoUrl,
      });

      setForwardingMessage(null);
      flashStatus(`Forwarded to ${target.displayName}`);
    } catch (err) {
      setSendError('Could not forward message.');
      handleFirestoreError(err, OperationType.WRITE, 'conversations/forward');
    } finally {
      setForwardingToUid(null);
    }
  };

  const clearLongPressTimer = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleBubblePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    msg: MessageRecord
  ) => {
    if ((e.target as HTMLElement | null)?.closest('a, button, audio')) return;
    clearLongPressTimer();
    swipeGestureRef.current = {
      msg,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      horizontal: false,
      vibrated: false,
    };

    longPressTimerRef.current = setTimeout(() => {
      longPressTimerRef.current = null;
      swipeGestureRef.current = null;
      setSwipeOffsets({});
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(15);
      }
      setActionMessage(msg);
    }, 420);
  };

  const handleBubblePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = swipeGestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;

    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    if (Math.hypot(dx, dy) > 8) {
      clearLongPressTimer();
    }

    if (!g.horizontal) {
      if (dx > 12 && dx > Math.abs(dy) * 1.25 && !g.msg.deletedForEveryone) {
        g.horizontal = true;
      } else if (Math.abs(dy) > 14) {
        swipeGestureRef.current = null;
        return;
      }
    }

    if (g.horizontal) {
      const clamped = Math.max(0, Math.min(68, dx));
      setSwipeOffsets((prev) => ({ ...prev, [g.msg.id]: clamped }));
      if (clamped >= SWIPE_REPLY_THRESHOLD_PX && !g.vibrated) {
        g.vibrated = true;
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          navigator.vibrate(12);
        }
      }
    }
  };

  const handleBubblePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    clearLongPressTimer();
    const g = swipeGestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;
    const offset = swipeOffsets[g.msg.id] || 0;
    swipeGestureRef.current = null;
    setSwipeOffsets((prev) => {
      if (!(g.msg.id in prev)) return prev;
      const next = { ...prev };
      delete next[g.msg.id];
      return next;
    });

    if (g.horizontal && offset >= SWIPE_REPLY_THRESHOLD_PX && !g.msg.deletedForEveryone) {
      setEditingMessage(null);
      setReplyingTo(g.msg);
      setTimeout(() => textInputRef.current?.focus(), 20);
    }
  };

  const clearPendingPhoto = () => {
    if (pendingPhotoPreviewUrlRef.current) {
      URL.revokeObjectURL(pendingPhotoPreviewUrlRef.current);
      pendingPhotoPreviewUrlRef.current = null;
    }
    setPendingPhoto(null);
  };

  useEffect(() => {
    return () => {
      if (pendingPhotoPreviewUrlRef.current) {
        URL.revokeObjectURL(pendingPhotoPreviewUrlRef.current);
        pendingPhotoPreviewUrlRef.current = null;
      }
    };
  }, []);

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (pendingPhotoPreviewUrlRef.current) {
      URL.revokeObjectURL(pendingPhotoPreviewUrlRef.current);
      pendingPhotoPreviewUrlRef.current = null;
    }

    const previewUrl = URL.createObjectURL(file);
    pendingPhotoPreviewUrlRef.current = previewUrl;
    setEditingMessage(null);
    setStickerDrawerOpen(false);
    setSendError(null);
    setPendingPhoto({
      previewUrl,
      dataUrl: null,
      compressing: true,
      sending: false,
      fileName: file.name,
      error: null,
    });

    try {
      const compressed = await compressImageFileToDataUrl(file);
      if (pendingPhotoPreviewUrlRef.current !== previewUrl) return;
      if (compressed.length > MAX_MEDIA_DATAURL_CHARS) {
        setPendingPhoto((prev) =>
          prev && prev.previewUrl === previewUrl
            ? {
                ...prev,
                compressing: false,
                error: 'Photo is too large to send. Please choose a smaller image.',
              }
            : prev
        );
        return;
      }
      setPendingPhoto((prev) =>
        prev && prev.previewUrl === previewUrl
          ? { ...prev, dataUrl: compressed, compressing: false, error: null }
          : prev
      );
      setTimeout(() => textInputRef.current?.focus(), 20);
    } catch {
      if (pendingPhotoPreviewUrlRef.current !== previewUrl) return;
      setPendingPhoto((prev) =>
        prev && prev.previewUrl === previewUrl
          ? {
              ...prev,
              compressing: false,
              error: 'Could not read that image. Please try another file.',
            }
          : prev
      );
    }
  };

  const handleSendPendingPhoto = async () => {
    if (!pendingPhoto || pendingPhoto.compressing || pendingPhoto.sending || !pendingPhoto.dataUrl) {
      return;
    }
    const targetPreviewUrl = pendingPhoto.previewUrl;
    const mediaToSend = pendingPhoto.dataUrl;
    const caption = text.trim();
    forceScrollBottomUntilRef.current = Date.now() + 3000;
    setPendingPhoto((prev) =>
      prev && prev.previewUrl === targetPreviewUrl ? { ...prev, sending: true, error: null } : prev
    );
    await sendMessage(caption, mediaToSend, caption || 'Sent a photo');
    if (pendingPhotoPreviewUrlRef.current === targetPreviewUrl) {
      clearPendingPhoto();
    }
    forceScrollBottomUntilRef.current = Date.now() + 2000;
    scrollMessagesToBottom(false);
  };

  const sendAudioBlob = async (blob: Blob) => {
    try {
      const dataUrl = await blobToDataUrl(blob);
      if (dataUrl.length > MAX_MEDIA_DATAURL_CHARS) {
        setSendError('Voice message is too large. Please record a shorter clip.');
        return;
      }
      await sendMessage('', dataUrl, 'Voice message');
    } catch {
      setSendError('Could not encode voice message. Please try again.');
    }
  };

  const startLiveWaveformMeter = (stream: MediaStream) => {
    stopLiveWaveformMeter();
    const Ctx =
      typeof window !== 'undefined'
        ? window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        : undefined;
    if (!Ctx) return;

    try {
      const ctx = new Ctx();
      recordAudioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.65;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      let lastTick = 0;

      const tick = (ts: number) => {
        if (!recordAudioCtxRef.current) return;
        if (ts - lastTick >= 55) {
          lastTick = ts;
          analyser.getByteTimeDomainData(data);
          let peak = 0;
          for (let i = 0; i < data.length; i++) {
            const dev = Math.abs(data[i] - 128) / 128;
            if (dev > peak) peak = dev;
          }
          const level = Math.min(1, Math.max(0.14, Math.pow(peak * 2.4, 0.72)));
          capturedLevelsRef.current.push(level);
          setLiveWaveBars((prev) => [...prev.slice(1), level]);
        }
        waveRafRef.current = requestAnimationFrame(tick);
      };
      waveRafRef.current = requestAnimationFrame(tick);
    } catch {
      // ignore if Web Audio analyser unavailable
    }
  };

  const startVoiceRecording = async (initialMode: 'holding' | 'locked') => {
    if (sending || voiceStateRef.current === 'holding' || voiceStateRef.current === 'locked') {
      return;
    }
    setSendError(null);
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      setSendError('Audio recording is not supported in this browser.');
      resetGestureUi();
      return;
    }

    try {
      const stream = await acquireCleanVoiceStream();
      if (micGestureRef.current.cancelled) {
        stream.getTracks().forEach((t) => t.stop());
        resetGestureUi();
        return;
      }

      recorderStreamRef.current = stream;
      const mimeType = pickAudioMimeType();
      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(stream, {
          ...(mimeType ? { mimeType } : {}),
          audioBitsPerSecond: 112000,
        });
      } catch {
        recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      }

      voiceChunksRef.current = [];
      capturedLevelsRef.current = [];
      voiceActionRef.current = 'preview';
      let recordedBytes = 0;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          voiceChunksRef.current.push(ev.data);
          recordedBytes += ev.data.size;
          // Auto-finish cleanly before exceeding Firestore mediaUrl data URL limit (~340k base64 chars)
          if (recordedBytes >= 242_000 && recorder.state === 'recording') {
            voiceActionRef.current = 'preview';
            recorder.stop();
          }
        }
      };

      recorder.onstop = () => {
        if (voiceTimerRef.current) {
          clearInterval(voiceTimerRef.current);
          voiceTimerRef.current = null;
        }
        stopLiveWaveformMeter();
        resetGestureUi();
        stream.getTracks().forEach((t) => t.stop());
        if (recorderStreamRef.current === stream) {
          recorderStreamRef.current = null;
        }
        recorderRef.current = null;

        const action = voiceActionRef.current;
        const chunks = voiceChunksRef.current;
        const levels = capturedLevelsRef.current;
        voiceChunksRef.current = [];
        capturedLevelsRef.current = [];

        if (action === 'discard' || chunks.length === 0) {
          setRecordedBlob(null);
          setVoiceSeconds(0);
          setLiveWaveBars(Array.from({ length: 24 }, () => 0.18));
          setVoiceState('idle');
          return;
        }

        const outType = recorder.mimeType || mimeType || 'audio/webm';
        const blob = new Blob(chunks, { type: outType });

        if (action === 'send') {
          setVoiceSeconds(0);
          setLiveWaveBars(Array.from({ length: 24 }, () => 0.18));
          setVoiceState('idle');
          void sendAudioBlob(blob);
          return;
        }

        if (recordedPreviewUrl) {
          URL.revokeObjectURL(recordedPreviewUrl);
        }
        const url = URL.createObjectURL(blob);
        setRecordedBlob(blob);
        setRecordedPreviewUrl(url);
        setRecordedPeaks(downsampleLevels(levels, WAVEFORM_BAR_COUNT));
        setPreviewProgress(0);
        setVoiceState('preview');
      };

      recorderRef.current = recorder;
      recorder.start(200);
      startLiveWaveformMeter(stream);
      setVoiceSeconds(0);
      setLiveWaveBars(Array.from({ length: 24 }, () => 0.18));

      const effectiveMode =
        micGestureRef.current.locked || micGestureRef.current.releasedEarly
          ? 'locked'
          : initialMode;
      setVoiceState(effectiveMode);

      const startedAt = Date.now();
      voiceTimerRef.current = setInterval(() => {
        const elapsed = Math.floor((Date.now() - startedAt) / 1000);
        setVoiceSeconds(elapsed);
        if (elapsed >= MAX_VOICE_SECONDS && recorder.state === 'recording') {
          voiceActionRef.current = 'preview';
          recorder.stop();
        }
      }, 200);
    } catch {
      resetGestureUi();
      setVoiceState('idle');
      setSendError('Microphone permission was blocked. Allow mic access to send voice messages.');
    }
  };

  const stopVoiceRecording = (nextAction: 'preview' | 'send' | 'discard') => {
    voiceActionRef.current = nextAction;
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    } else if (nextAction === 'discard') {
      cleanupVoiceSession();
    }
  };

  const handleMicPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (sending || voiceState !== 'idle') return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture unsupported
    }

    micGestureRef.current = {
      active: true,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startedAt: Date.now(),
      cancelled: false,
      locked: false,
      releasedEarly: false,
    };
    setDragCancelOffset(0);
    setDragLockProgress(0);
    setWillCancelOnRelease(false);
    setWillLockOnMove(false);
    void startVoiceRecording('holding');
  };

  const handleMicPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const g = micGestureRef.current;
    if (!g.active || g.pointerId !== e.pointerId || g.locked || g.cancelled) return;

    const dx = Math.min(0, e.clientX - g.startX);
    const dy = Math.min(0, e.clientY - g.startY);

    setDragCancelOffset(dx);
    const cancelReady = dx <= CANCEL_DRAG_THRESHOLD_PX;
    setWillCancelOnRelease(cancelReady);

    const lockRatio = Math.min(1, Math.max(0, Math.abs(dy) / Math.abs(LOCK_DRAG_THRESHOLD_PX)));
    setDragLockProgress(lockRatio);

    if (dy <= LOCK_DRAG_THRESHOLD_PX && !cancelReady) {
      g.locked = true;
      g.active = false;
      setWillLockOnMove(true);
      setDragCancelOffset(0);
      setDragLockProgress(1);
      setVoiceState('locked');
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(18);
      }
    }
  };

  const handleMicPointerEnd = (
    e: React.PointerEvent<HTMLButtonElement>,
    forceCancel = false
  ) => {
    const g = micGestureRef.current;
    if (!g.active || g.pointerId !== e.pointerId) return;

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }

    const dx = Math.min(0, e.clientX - g.startX);
    const elapsedMs = Date.now() - g.startedAt;
    g.active = false;

    if (g.locked) {
      resetGestureUi();
      return;
    }

    if (forceCancel || dx <= CANCEL_DRAG_THRESHOLD_PX) {
      g.cancelled = true;
      resetGestureUi();
      if (recorderRef.current) {
        stopVoiceRecording('discard');
      } else {
        cleanupVoiceSession();
      }
      return;
    }

    // Quick tap (< 380ms) switches cleanly into hands-free locked mode for convenience
    if (!recorderRef.current || elapsedMs < 380) {
      g.locked = true;
      g.releasedEarly = true;
      resetGestureUi();
      if (recorderRef.current) {
        setVoiceState('locked');
      }
      return;
    }

    // Held >= 380ms and released without cancel/lock -> send immediately (Instagram/Snapchat style)
    resetGestureUi();
    stopVoiceRecording('send');
  };

  const handleSendRecordedPreview = async () => {
    if (!recordedBlob || sending) return;
    const blob = recordedBlob;
    cleanupVoiceSession();
    await sendAudioBlob(blob);
  };

  const handleBoost = async () => {
    setBoosting(true);
    try {
      await onBoostProfile();
    } finally {
      setBoosting(false);
    }
  };

  const formatTimestamp = (ts: unknown) => {
    if (!ts || typeof ts !== 'object') return 'Now';
    const maybeSeconds = (ts as { seconds?: number }).seconds;
    if (!maybeSeconds) return 'Now';
    const diffMin = Math.max(0, Math.floor((Date.now() - maybeSeconds * 1000) / 60000));
    if (diffMin < 1) return 'Now';
    if (diffMin < 60) return `${diffMin}m`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h`;
    return `${Math.floor(diffHr / 24)}d`;
  };

  return (
    <div
      className={`flex-1 min-h-0 flex flex-col lg:flex-row max-w-6xl w-full mx-auto overflow-hidden ${
        selectedConvo ? 'pb-0' : 'pb-16 lg:pb-0'
      }`}
    >
      {/* Conversations & New Friends Column */}
      <div
        className={`lg:w-[390px] lg:shrink-0 lg:border-r lg:border-white/[0.06] overflow-y-auto px-4 py-4 space-y-6 ${
          selectedConvo ? 'hidden lg:block' : 'block flex-1 min-h-0'
        }`}
      >
        {/* New Friends Strip */}
        <div className="space-y-3">
          <h2 className="font-display text-lg font-bold text-white">New friends</h2>
          <div className="flex items-stretch gap-3 overflow-x-auto no-scrollbar pb-1">
            <button
              type="button"
              onClick={onGoToReactions}
              className="w-28 shrink-0 flex flex-col items-center gap-1.5 cursor-pointer group"
            >
              <div className="relative w-28 h-36 rounded-2xl overflow-hidden bg-[#1B1E28] border border-white/10">
                <img
                  src={pendingReactions[0]?.fromPhoto || currentUser.photoUrl}
                  alt="Reactions preview"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover blur-lg scale-110 brightness-75"
                />
                <div className="absolute inset-0 flex items-center justify-center">
                  <span className="px-3 py-1 rounded-full bg-black/55 border border-amber-300/60 text-amber-300 font-mono-tabular text-xs font-bold">
                    {pendingReactions.length > 99 ? '99+' : pendingReactions.length}
                  </span>
                </div>
              </div>
              <span className="text-xs font-semibold text-white">Reactions</span>
            </button>

            {friendsProfiles.map((friend) => {
              const isFriendOnline = onlineUids.includes(friend.uid);
              const friendLastSeen = !isFriendOnline
                ? formatCompactLastSeen(
                    resolveLastSeenMs(friend.uid, lastSeenByUid, friend),
                    nowMs
                  )
                : null;
              return (
                <button
                  key={friend.uid}
                  type="button"
                  onClick={() => void onOpenConversationWith(friend)}
                  className="w-28 shrink-0 flex flex-col items-center gap-1.5 cursor-pointer group"
                >
                  <div className="w-28 h-36 rounded-2xl overflow-hidden bg-[#1B1E28] border border-white/10">
                    <img
                      src={friend.photoUrl}
                      alt={friend.displayName}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                    />
                  </div>
                  <div className="w-full flex items-center justify-center gap-1.5 min-w-0">
                    <PresenceDot
                      online={isFriendOnline}
                      title={
                        isFriendOnline
                          ? 'Online'
                          : friendLastSeen
                            ? `Last seen ${friendLastSeen}`
                            : 'Offline'
                      }
                    />
                    <span className="text-xs font-semibold text-white truncate">
                      {friend.displayName}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* HyperSurge / Profile Boost Banner */}
        <button
          type="button"
          onClick={() => void handleBoost()}
          disabled={boosting}
          className="w-full rounded-3xl bg-gradient-to-r from-[#7239F5] to-[#5B4DF6] p-4 flex items-center justify-between gap-4 text-left hover:brightness-110 transition cursor-pointer"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-12 h-12 rounded-2xl bg-black/25 flex items-center justify-center shrink-0">
              <Zap className="w-6 h-6 text-white" />
            </div>
            <div className="min-w-0">
              <p className="font-display text-base font-bold text-white truncate">
                {currentUser.isBoosted ? 'HyperSurge Active' : 'Launch a HyperSurge'}
              </p>
              <p className="text-xs text-white/85">
                {currentUser.isBoosted
                  ? 'Your profile is prioritized in Discover & Live'
                  : 'Boost your profile visibility to meet more people'}
              </p>
            </div>
          </div>
          <Sparkles className="w-5 h-5 text-white shrink-0" />
        </button>

        {/* Conversations List */}
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-lg font-bold text-white">Conversations</h2>
            {onOpenMessageAccess && (
              <button
                type="button"
                onClick={onOpenMessageAccess}
                className="min-h-[34px] px-3 rounded-full bg-[#171A24] hover:bg-[#1F2433] border border-white/10 text-xs font-semibold text-zinc-100 flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
              >
                <KeyRound className="w-3.5 h-3.5 text-violet-300" />
                <span>Message Access</span>
                {(messageAccessPendingCount > 0 || sharedMessageGrantsCount > 0) && (
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold leading-none ${
                      messageAccessPendingCount > 0
                        ? 'bg-amber-400 text-zinc-950'
                        : 'bg-emerald-500/25 text-emerald-300'
                    }`}
                  >
                    {messageAccessPendingCount > 0
                      ? messageAccessPendingCount
                      : sharedMessageGrantsCount}
                  </span>
                )}
              </button>
            )}
          </div>
          {visibleConversations.length === 0 ? (
            <div className="bg-[#14161D] border border-white/[0.08] rounded-3xl p-6 text-center space-y-2">
              <p className="text-sm font-semibold text-white">No conversations yet</p>
              <p className="text-xs text-zinc-400">
                Add someone in Discover or accept a Friend Request to start texting and calling.
              </p>
            </div>
          ) : (
            <div className="space-y-1.5">
              {visibleConversations.map((convo) => {
                const otherUid = convo.participants.find((id) => id !== currentUser.uid) || '';
                const other = allKnownProfiles.get(otherUid);
                const isOnline = onlineUids.includes(otherUid);
                const convoActivityMs =
                  convo.lastSenderId === otherUid ? getTimestampMs(convo.updatedAt) : null;
                const otherLastSeen = !isOnline
                  ? formatCompactLastSeen(
                      resolveLastSeenMs(otherUid, lastSeenByUid, other, convoActivityMs),
                      nowMs
                    )
                  : null;
                const isSelected = selectedConvo?.id === convo.id;
                const isUnread = Boolean(unreadConversationIds?.has(convo.id));
                const convoTyping = Boolean(otherUid && typingByConvo?.[convo.id] === otherUid);
                const convoInChat = Boolean(otherUid && inChatByConvo?.[convo.id] === otherUid);
                const isOnCallWithThisUser = Boolean(
                  activeCall && otherUid && activeCall.peerUid === otherUid
                );
                const lastTempCallMsg =
                  isOnCallWithThisUser && activeCall && activeCall.messages.length > 0
                    ? activeCall.messages[activeCall.messages.length - 1]
                    : null;
                const convoOutbox = outboxItems.filter((oi) => oi.conversationId === convo.id);
                const latestConvoOutbox =
                  convoOutbox.length > 0 ? convoOutbox[convoOutbox.length - 1] : null;
                const convoOutboxFailed = convoOutbox.some((oi) => oi.status === 'failed_offline');
                const isLastMine = convo.lastSenderId === currentUser.uid;
                const myConvoClearedMs = convo.clearedAtByUid?.[currentUser.uid]
                  ? getTimestampMs(convo.clearedAtByUid[currentUser.uid])
                  : null;
                const convoUpdatedMs = getTimestampMs(convo.updatedAt);
                const hasMessagesAfterClear =
                  !myConvoClearedMs || !convoUpdatedMs || convoUpdatedMs > myConvoClearedMs;

                return (
                  <button
                    key={convo.id}
                    type="button"
                    onPointerDown={(e) => handleConvoPointerDown(e, convo)}
                    onPointerMove={handleConvoPointerMove}
                    onPointerUp={clearConvoLongPress}
                    onPointerCancel={clearConvoLongPress}
                    onPointerLeave={clearConvoLongPress}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      clearConvoLongPress();
                      setConvoActionMenu(convo);
                    }}
                    onClick={() => {
                      if (convoSuppressClickRef.current) {
                        convoSuppressClickRef.current = false;
                        return;
                      }
                      onSelectConversation(convo.id);
                    }}
                    className={`w-full min-h-[68px] p-2.5 rounded-2xl flex items-center gap-3.5 text-left cursor-pointer select-none transition-colors ${
                      isSelected ? 'bg-[#1D202C]' : 'hover:bg-[#151720]'
                    }`}
                  >
                    <div className="w-14 h-14 rounded-full overflow-hidden bg-[#1D202A] shrink-0">
                      {other?.photoUrl && (
                        <img
                          src={other.photoUrl}
                          alt={other.displayName}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-sm font-bold text-white truncate">
                            {other?.displayName || 'Friend'}
                          </span>
                          {isOnCallWithThisUser && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/35 text-emerald-300 text-[10px] font-bold shrink-0">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                              <span>On call</span>
                            </span>
                          )}
                          {convo.lastMessage === 'Connected on Knect' && (
                            <span className="px-2 py-0.5 rounded-full bg-[#F4CE59] text-zinc-950 text-[10px] font-extrabold tracking-wide shrink-0">
                              ADDED YOU
                            </span>
                          )}
                        </div>
                        <PresenceBadge online={isOnline} lastSeenLabel={otherLastSeen} />
                      </div>
                      {convoTyping ? (
                        <p className="text-xs text-emerald-400 font-semibold truncate mt-0.5">
                          typing...
                        </p>
                      ) : latestConvoOutbox ? (
                        <div className="flex items-center gap-1.5 text-xs truncate mt-0.5 text-zinc-300">
                          {convoOutboxFailed ? (
                            <span
                              className="w-3.5 h-3.5 rounded-full bg-rose-500 text-white inline-flex items-center justify-center shrink-0"
                              aria-label="Message not sent"
                            >
                              <X className="w-2.5 h-2.5 stroke-[3]" />
                            </span>
                          ) : (
                            <Clock className="w-3.5 h-3.5 text-zinc-400 shrink-0" aria-label="Sending" />
                          )}
                          <span className="truncate">
                            {convoOutboxFailed ? 'Message not sent · ' : ''}
                            {summarizeOutboxItem(latestConvoOutbox)} ·{' '}
                            {formatMessageClock(null, latestConvoOutbox.clientSentAt)}
                          </span>
                        </div>
                      ) : lastTempCallMsg ? (
                        <p className="text-xs text-violet-300 font-medium truncate mt-0.5 flex items-center gap-1">
                          <Clock className="w-3 h-3 shrink-0" />
                          <span className="truncate">
                            Temp: {lastTempCallMsg.text}
                          </span>
                        </p>
                      ) : convoInChat ? (
                        <p className="text-xs text-[#25D366] font-semibold truncate mt-0.5">
                          In chat
                        </p>
                      ) : (
                        <div
                          className={`flex items-center gap-1 text-xs truncate mt-0.5 ${
                            isUnread ? 'text-white font-semibold' : 'text-zinc-400'
                          }`}
                        >
                          {isLastMine &&
                            hasMessagesAfterClear &&
                            (() => {
                              const convoUpdatedMs = getTimestampMs(convo.updatedAt);
                              const wmMs = deliveredByConvo?.[convo.id] ?? 0;
                              const isConvoDelivered =
                                Boolean(convo.lastMessageDeliveredAt) ||
                                (convoUpdatedMs !== null && wmMs >= convoUpdatedMs - 2000);
                              if (convo.lastMessageSeenAt) {
                                return (
                                  <CheckCheck
                                    className="w-3.5 h-3.5 text-[#25D366] shrink-0"
                                    aria-label="Seen"
                                  />
                                );
                              }
                              if (isConvoDelivered) {
                                return (
                                  <CheckCheck
                                    className="w-3.5 h-3.5 text-zinc-400 shrink-0"
                                    aria-label="Delivered"
                                  />
                                );
                              }
                              return (
                                <Check
                                  className="w-3.5 h-3.5 text-zinc-400 shrink-0"
                                  aria-label="Sent"
                                />
                              );
                            })()}
                          <span className="truncate">
                            {hasMessagesAfterClear
                              ? `${convo.lastMessage} · ${formatTimestamp(convo.updatedAt)}`
                              : 'Say hi!'}
                          </span>
                        </div>
                      )}
                    </div>
                    {isUnread && (
                      <span
                        aria-label="Unread message"
                        className="w-2.5 h-2.5 rounded-full bg-amber-300 shrink-0"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Active Chat Thread */}
      <div
        className={`flex-1 min-h-0 flex flex-col bg-[#0E1016] overflow-hidden ${
          selectedConvo ? 'flex' : 'hidden lg:flex'
        }`}
      >
        {!selectedConvo ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
            <div className="w-14 h-14 rounded-2xl bg-[#181B24] flex items-center justify-center">
              <Send className="w-6 h-6 text-violet-400" />
            </div>
            <h3 className="font-display text-xl font-bold text-white">Select a conversation</h3>
            <p className="text-sm text-zinc-400 max-w-sm">
              Choose a friend on the left to send real-time texts, share photos, or start a voice or video call.
            </p>
          </div>
        ) : (
          <>
            {/* Thread Header (always pinned at top) */}
            <div className="h-14 px-3 sm:px-4 border-b border-white/[0.06] flex items-center justify-between gap-2 bg-[#12141C] shrink-0">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => onSelectConversation(null)}
                  aria-label="Back to conversations"
                  className="lg:hidden w-9 h-9 rounded-full bg-[#1B1E28] hover:bg-[#242836] text-white flex items-center justify-center cursor-pointer shrink-0"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (peerProfile) setPeerProfileOpen(true);
                  }}
                  className="flex items-center gap-2.5 min-w-0 flex-1 text-left rounded-2xl py-1 pr-1.5 hover:bg-white/[0.04] transition-colors cursor-pointer"
                >
                  <div className="w-9 h-9 rounded-full overflow-hidden bg-[#1D202A] shrink-0">
                    {peerProfile?.photoUrl && (
                      <img
                        src={peerProfile.photoUrl}
                        alt={peerProfile.displayName}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px] font-bold text-white leading-tight truncate">
                      {peerProfile?.displayName || 'Friend'}
                    </p>
                    {isPeerTyping ? (
                      <p className="text-[11px] text-[#25D366] font-semibold leading-tight truncate">
                        typing...
                      </p>
                    ) : isPeerInChat ? (
                      <p className="text-[11px] text-[#25D366] font-semibold leading-tight inline-flex items-center gap-1 truncate max-w-full">
                        <span className="w-2 h-2 rounded-full bg-[#25D366] shrink-0" />
                        <span>In chat</span>
                      </p>
                    ) : (
                      <PresenceBadge
                        online={isPeerOnline}
                        lastSeenLabel={peerLastSeenLabel}
                        className="max-w-full truncate"
                      />
                    )}
                  </div>
                </button>
              </div>

              <div className="flex items-center gap-1.5 shrink-0 ml-auto relative">
                {peerProfile && !peerProfile.isStarter && (
                  <>
                    <button
                      type="button"
                      onClick={() => onStartDirectCall(peerProfile, 'audio')}
                      aria-label="Start audio call"
                      title="Audio call"
                      className="w-8 h-8 rounded-full bg-[#1C1F2B] hover:bg-[#272B3A] text-white flex items-center justify-center cursor-pointer transition-colors"
                    >
                      <Phone className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onStartDirectCall(peerProfile, 'video')}
                      aria-label="Start video call"
                      title="Video call"
                      className="w-8 h-8 rounded-full bg-violet-600 hover:bg-violet-500 text-white flex items-center justify-center cursor-pointer transition-colors"
                    >
                      <Video className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setReportMenuOpen(false);
                    setReportSent(false);
                    setThreadMenuOpen((v) => !v);
                  }}
                  aria-label="Conversation options"
                  title="Conversation options"
                  className="w-8 h-8 rounded-full bg-[#1C1F2B] hover:bg-[#272B3A] text-zinc-300 hover:text-white flex items-center justify-center cursor-pointer transition-colors"
                >
                  <MoreVertical className="w-3.5 h-3.5" />
                </button>

                {threadMenuOpen && (
                  <div className="absolute right-0 top-11 z-30 w-56 rounded-2xl bg-[#161923] border border-white/15 p-1.5 shadow-2xl space-y-1">
                    {onReportConversation && peerUid && (
                      <button
                        type="button"
                        onClick={() => {
                          setThreadMenuOpen(false);
                          setReportSent(false);
                          setReportMenuOpen(true);
                        }}
                        className="w-full px-3 py-2 rounded-xl hover:bg-white/[0.06] text-left text-xs font-medium text-zinc-200 flex items-center gap-2.5 cursor-pointer"
                      >
                        <Flag className="w-3.5 h-3.5 text-amber-300" />
                        <span>Report user</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setThreadMenuOpen(false);
                        setConfirmDeleteConvo(selectedConvo);
                      }}
                      className="w-full px-3 py-2 rounded-xl hover:bg-rose-500/15 text-left text-xs font-semibold text-rose-300 flex items-center gap-2.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete conversation</span>
                    </button>
                  </div>
                )}

                {reportMenuOpen && onReportConversation && peerUid && (
                  <div className="absolute right-0 top-11 z-30 w-64 rounded-2xl bg-[#161923] border border-white/15 p-3 shadow-2xl space-y-1.5">
                    <div className="flex items-center justify-between px-1 pb-1">
                      <p className="text-xs font-bold text-white">
                        Report {peerProfile?.displayName || 'User'}
                      </p>
                      <button
                        type="button"
                        onClick={() => setReportMenuOpen(false)}
                        className="text-zinc-400 hover:text-white cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {reportSent ? (
                      <p className="text-xs text-emerald-300 px-1 py-2">
                        Report sent to moderation team.
                      </p>
                    ) : (
                      [
                        'Harassment or abusive messages',
                        'Spam, scam, or impersonation',
                        'Inappropriate photos or content',
                      ].map((reason) => (
                        <button
                          key={reason}
                          type="button"
                          onClick={() => {
                            void onReportConversation(
                              peerUid,
                              selectedConvo.id,
                              `DM with ${peerProfile?.displayName || peerUid}: "${(selectedConvo.lastMessage || '').slice(0, 120)}"`,
                              reason
                            ).then(() => {
                              setReportSent(true);
                              setTimeout(() => setReportMenuOpen(false), 1200);
                            });
                          }}
                          className="w-full px-2.5 py-2 rounded-xl bg-[#1F2331] hover:bg-rose-500/20 text-left text-xs text-zinc-200 cursor-pointer"
                        >
                          {reason}
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Top Call-Mode Status Banner (pinned directly under Thread Header when on call) */}
            {isOnCallWithPeer && onSendActiveCallChat && (
              <div
                className={`px-3 sm:px-4 py-1.5 border-b flex items-center justify-between gap-2 shrink-0 transition-colors ${
                  tempCallSendMode
                    ? 'bg-violet-500/12 border-violet-400/25'
                    : 'bg-[#151822] border-white/[0.06]'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  {tempCallSendMode ? (
                    <Clock className="w-3.5 h-3.5 text-violet-300 shrink-0" />
                  ) : (
                    <Check className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                  )}
                  <div className="min-w-0 flex items-center gap-1.5">
                    <span
                      className={`text-[11px] font-bold shrink-0 ${
                        tempCallSendMode ? 'text-violet-200' : 'text-zinc-100'
                      }`}
                    >
                      {tempCallSendMode ? 'Temporary mode' : 'Normal mode'}
                    </span>
                    <span className="text-[11px] text-zinc-400 truncate">
                      {tempCallSendMode
                        ? '· Auto-deletes when call ends'
                        : '· Saved permanently in chat'}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1 p-0.5 rounded-full bg-[#0E1017] border border-white/10 shrink-0">
                  <button
                    type="button"
                    onClick={() => setTempCallSendMode(false)}
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold cursor-pointer transition-colors ${
                      !tempCallSendMode
                        ? 'bg-[#25293A] text-white'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    Normal
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTempCallSendMode(true);
                      setTimeout(() => textInputRef.current?.focus(), 20);
                    }}
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                      tempCallSendMode
                        ? 'bg-violet-600 text-white'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    <Clock className="w-3 h-3" />
                    <span>Temp</span>
                  </button>
                </div>
              </div>
            )}

            {/* Messages Scroll Area */}
            <div
              ref={messagesScrollRef}
              className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 sm:px-4 py-3 space-y-1.5 select-none"
            >
              {timelineItems.map((item) => {
                if (item.kind === 'temp') {
                  const tm = item.tm;
                  const isMineTemp = tm.uid === currentUser.uid;
                  const isModTemp = tm.uid === 'moderator';
                  const isKept = Boolean(tm.keptPermanent);
                  const isKeeping = Boolean(keepingTempIds[tm.id]);
                  const linkedKeptMsg =
                    isKept && tm.keptMessageId ? messagesById.get(tm.keptMessageId) : undefined;
                  const isTempSeen = Boolean(
                    tm.seenAt ||
                      (isKept && tm.keptByUid === currentUser.uid && linkedKeptMsg?.seenAt)
                  );
                  const isTempDelivered = Boolean(
                    tm.deliveredAt ||
                      (isKept && tm.keptByUid === currentUser.uid && linkedKeptMsg?.deliveredAt)
                  );

                  return (
                    <div
                      key={item.key}
                      onContextMenu={(e) => {
                        if (isModTemp) return;
                        e.preventDefault();
                        setTempActionMsg(tm);
                      }}
                      className={`relative flex items-center group ${
                        isModTemp
                          ? 'justify-center'
                          : isMineTemp
                            ? 'justify-end'
                            : 'justify-start'
                      }`}
                    >
                      <div
                        className={`flex items-center gap-1.5 max-w-[82%] ${
                          isMineTemp ? 'flex-row-reverse' : 'flex-row'
                        }`}
                      >
                        <div
                          onClick={() => {
                            if (!isModTemp) setTempActionMsg(tm);
                          }}
                          title={
                            isKept
                              ? 'Kept permanently in chat'
                              : 'Temporary call message — tap to keep permanently or copy'
                          }
                          className={`rounded-[18px] px-3 py-1.5 select-text border transition-colors ${
                            isModTemp
                              ? 'bg-amber-500/15 border-dashed border-amber-400/40 text-amber-100 text-center'
                              : isKept
                                ? isMineTemp
                                  ? 'bg-gradient-to-br from-violet-600/90 to-indigo-600/90 border-emerald-400/55 text-white rounded-br-[5px] shadow-sm cursor-pointer'
                                  : 'bg-[#191C26] border-emerald-400/45 text-zinc-100 rounded-bl-[5px] cursor-pointer'
                                : isMineTemp
                                  ? 'bg-violet-600/25 border-dashed border-violet-400/50 text-white rounded-br-[5px] cursor-pointer hover:border-violet-300/75'
                                  : 'bg-[#171C28]/90 border-dashed border-emerald-400/35 text-zinc-100 rounded-bl-[5px] cursor-pointer hover:border-emerald-300/60'
                          }`}
                        >
                          {!isMineTemp && !isModTemp && (
                            <p className="text-[10px] font-bold text-emerald-300 mb-0.5">
                              {tm.displayName}
                            </p>
                          )}
                          <div className="text-[13.5px] leading-[1.35] break-words after:content-[''] after:block after:clear-both">
                            <span className="whitespace-pre-wrap">
                              {renderTextWithLinks(
                                tm.text,
                                isMineTemp
                                  ? 'underline underline-offset-2 text-sky-200 hover:text-white break-all'
                                  : 'underline underline-offset-2 text-sky-400 hover:text-sky-300 break-all'
                              )}
                            </span>
                            <span
                              className={`float-right ml-2.5 mt-[3px] inline-flex items-center gap-1 text-[10px] leading-none whitespace-nowrap select-none ${
                                isMineTemp ? 'text-white/80' : 'text-zinc-400'
                              }`}
                            >
                              {isKept ? (
                                <BookmarkCheck
                                  className="w-2.5 h-2.5 text-emerald-300 shrink-0"
                                  aria-label="Kept permanently"
                                />
                              ) : (
                                <Clock
                                  className="w-2.5 h-2.5 shrink-0"
                                  aria-label="Temporary message"
                                />
                              )}
                              <span className="font-mono-tabular">
                                {new Date(tm.createdAt).toLocaleTimeString([], {
                                  hour: 'numeric',
                                  minute: '2-digit',
                                })}
                              </span>
                              {isMineTemp &&
                                !isModTemp &&
                                (isTempSeen ? (
                                  <CheckCheck
                                    className="w-3.5 h-3.5 text-[#4ADE80] shrink-0"
                                    aria-label="Seen"
                                  />
                                ) : isTempDelivered ? (
                                  <CheckCheck
                                    className="w-3.5 h-3.5 text-white/80 shrink-0"
                                    aria-label="Delivered"
                                  />
                                ) : (
                                  <Check
                                    className="w-3.5 h-3.5 text-white/75 shrink-0"
                                    aria-label="Sent"
                                  />
                                ))}
                            </span>
                          </div>
                        </div>

                        {!isModTemp && (
                          <div className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 flex items-center gap-1 shrink-0 transition-opacity">
                            {!isKept && onKeepActiveCallChat && (
                              <button
                                type="button"
                                disabled={isKeeping}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleKeepTempMessage(tm);
                                }}
                                aria-label="Keep message permanently"
                                title="Keep permanently in chat"
                                className="w-7 h-7 rounded-full bg-[#1C1F2B] hover:bg-emerald-500/25 text-zinc-300 hover:text-emerald-300 flex items-center justify-center cursor-pointer disabled:opacity-50"
                              >
                                {isKeeping ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Bookmark className="w-3.5 h-3.5" />
                                )}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setTempActionMsg(tm);
                              }}
                              aria-label="Temporary message options"
                              className="w-7 h-7 rounded-full bg-[#1C1F2B] text-zinc-300 hover:text-white flex items-center justify-center cursor-pointer"
                            >
                              <MoreHorizontal className="w-4 h-4" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                }

                if (item.kind === 'outbox') {
                  const oi = item.item;
                  const isFailed = oi.status === 'failed_offline';
                  const hasOutboxText = Boolean(oi.text && oi.text.trim().length > 0);
                  const isOutboxAudio = Boolean(oi.mediaUrl && isAudioMediaUrl(oi.mediaUrl));
                  const isOutboxSticker = Boolean(oi.isSticker && oi.mediaUrl);
                  const isOutboxImageOnly = Boolean(
                    oi.mediaUrl && !isOutboxAudio && !hasOutboxText && !isOutboxSticker
                  );
                  const isPlayingOutboxSound = playingSoundMsgId === oi.id;
                  const outboxClock = formatMessageClock(null, oi.clientSentAt);

                  const outboxStatusMeta = (
                    <>
                      <span className="font-mono-tabular">{outboxClock}</span>
                      {isFailed ? (
                        <span className="inline-flex items-center gap-1 text-rose-200 font-semibold">
                          <span
                            className="w-3.5 h-3.5 rounded-full bg-rose-500 text-white inline-flex items-center justify-center shrink-0"
                            aria-label="Message not sent"
                          >
                            <X className="w-2.5 h-2.5 stroke-[3]" />
                          </span>
                          <span>Message not sent</span>
                        </span>
                      ) : (
                        <Clock className="w-3 h-3 text-white/75 shrink-0" aria-label="Sending" />
                      )}
                    </>
                  );

                  return (
                    <div
                      key={item.key}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setOutboxActionItem(oi);
                      }}
                      className="relative flex items-center group justify-end"
                    >
                      <div className="flex items-center gap-1.5 max-w-[82%] flex-row-reverse">
                        <div className="relative flex flex-col min-w-0">
                          {isOutboxSticker ? (
                            <div className="space-y-1">
                              {oi.isForwarded && (
                                <div className="flex items-center gap-1 text-[10px] font-semibold italic text-zinc-400 px-1">
                                  <Forward className="w-3 h-3" />
                                  <span>Forwarded</span>
                                </div>
                              )}
                              {oi.replyPreview && (
                                <div className="px-2.5 py-1 rounded-xl bg-[#191C26]/90 border-l-2 border-violet-400 text-[11px] leading-snug text-zinc-300 line-clamp-2 max-w-[180px]">
                                  {oi.replyPreview}
                                </div>
                              )}
                              <div className="relative inline-block">
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (oi.stickerAudioUrl) {
                                      if (isPlayingOutboxSound) {
                                        stopStickerSound();
                                        setPlayingSoundMsgId(null);
                                      } else {
                                        setPlayingSoundMsgId(oi.id);
                                        void playStickerSound(oi.stickerAudioUrl, () => {
                                          setPlayingSoundMsgId((cur) =>
                                            cur === oi.id ? null : cur
                                          );
                                        });
                                      }
                                    } else {
                                      setOutboxActionItem(oi);
                                    }
                                  }}
                                  title={oi.stickerName || 'Sticker'}
                                  className="block rounded-2xl p-1 cursor-pointer opacity-85"
                                >
                                  <img
                                    src={oi.mediaUrl}
                                    alt={oi.stickerName || 'Sticker'}
                                    referrerPolicy="no-referrer"
                                    className="w-36 h-36 sm:w-40 sm:h-40 object-contain drop-shadow-[0_6px_16px_rgba(0,0,0,0.45)]"
                                  />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setOutboxActionItem(oi)}
                                  className="mt-0.5 ml-auto px-2 py-0.5 rounded-full bg-black/75 border border-rose-400/35 inline-flex items-center gap-1 text-[10px] leading-none text-white whitespace-nowrap select-none cursor-pointer"
                                >
                                  {outboxStatusMeta}
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div
                              onClick={() => {
                                if (isFailed) setOutboxActionItem(oi);
                              }}
                              title={
                                isFailed
                                  ? 'Message not sent — tap to retry or delete'
                                  : 'Sending message...'
                              }
                              className={`rounded-[18px] select-text transition-colors ${
                                isOutboxImageOnly && !oi.isForwarded && !oi.replyPreview
                                  ? 'p-1'
                                  : 'px-3 py-1.5 space-y-1'
                              } ${
                                isFailed
                                  ? 'bg-gradient-to-br from-violet-600/80 to-indigo-600/80 border border-rose-400/45 text-white rounded-br-[5px] cursor-pointer'
                                  : 'bg-gradient-to-br from-violet-600/90 to-indigo-600/90 text-white rounded-br-[5px]'
                              }`}
                            >
                              {oi.isForwarded && (
                                <div className="flex items-center gap-1 text-[10px] font-semibold italic text-white/75">
                                  <Forward className="w-3 h-3" />
                                  <span>Forwarded</span>
                                </div>
                              )}
                              {oi.replyPreview && (
                                <div className="px-2 py-0.5 rounded-lg border-l-2 bg-black/20 border-white/60 text-white/90 text-[11px] leading-snug line-clamp-2">
                                  {oi.replyPreview}
                                </div>
                              )}
                              {oi.mediaUrl &&
                                (isOutboxAudio ? (
                                  <VoiceMessagePlayer src={oi.mediaUrl} isMine />
                                ) : (
                                  <div className="relative">
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setLightboxImageUrl(oi.mediaUrl || null);
                                      }}
                                      title="Tap to open full photo"
                                      aria-label="Open full photo"
                                      className="block cursor-pointer group/img focus:outline-none"
                                    >
                                      <img
                                        src={oi.mediaUrl}
                                        alt="Pending media"
                                        referrerPolicy="no-referrer"
                                        draggable={false}
                                        className="rounded-xl max-h-64 object-cover opacity-85 transition-opacity group-hover/img:opacity-95"
                                      />
                                    </button>
                                    {isOutboxImageOnly && (
                                      <span className="mt-1 px-2 py-0.5 rounded-full bg-black/75 backdrop-blur-sm inline-flex items-center gap-1 text-[10px] leading-none text-white whitespace-nowrap select-none">
                                        {outboxStatusMeta}
                                      </span>
                                    )}
                                  </div>
                                ))}
                              {hasOutboxText && (
                                <div className="text-[13.5px] leading-[1.35] break-words after:content-[''] after:block after:clear-both">
                                  <span className="whitespace-pre-wrap">
                                    {renderTextWithLinks(
                                      oi.text,
                                      'underline underline-offset-2 text-sky-200 hover:text-white break-all'
                                    )}
                                  </span>
                                  <span className="float-right ml-2.5 mt-[3px] inline-flex items-center gap-1 text-[10px] leading-none whitespace-nowrap select-none text-white/85">
                                    {outboxStatusMeta}
                                  </span>
                                </div>
                              )}
                              {isOutboxAudio && !hasOutboxText && (
                                <div className="flex items-center justify-end gap-1 -mt-0.5 text-[10px] leading-none whitespace-nowrap select-none text-white/85">
                                  {outboxStatusMeta}
                                </div>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 flex items-center gap-1 shrink-0 transition-opacity">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOutboxActionItem(oi);
                            }}
                            aria-label="Unsent message options"
                            className="w-7 h-7 rounded-full bg-[#1C1F2B] text-zinc-300 hover:text-white flex items-center justify-center cursor-pointer"
                          >
                            <MoreHorizontal className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                }

                const msg = item.msg;
                const isMine = msg.senderId === currentUser.uid;
                const dragX = swipeOffsets[msg.id] || 0;
                const isDeleted = Boolean(msg.deletedForEveryone);
                const parsedCall = !isDeleted ? parseCallEvent(msg.callEvent) : null;
                const iWasCaller = parsedCall
                  ? (parsedCall.callerUid || msg.senderId) === currentUser.uid
                  : isMine;
                const alignRight = parsedCall ? iWasCaller : isMine;
                const swipeProgress = Math.min(1, dragX / SWIPE_REPLY_THRESHOLD_PX);
                const reactionEntries =
                  !isDeleted && !parsedCall && msg.reactions
                    ? (Object.entries(msg.reactions) as Array<[string, string]>).filter(
                        ([uid, emo]) =>
                          Boolean(uid) && typeof emo === 'string' && emo.trim().length > 0
                      )
                    : [];
                const groupedReactions: Array<{
                  emoji: string;
                  count: number;
                  hasMine: boolean;
                }> = [];
                if (reactionEntries.length > 0) {
                  const byEmoji = new Map<string, { count: number; hasMine: boolean }>();
                  for (const [uid, emo] of reactionEntries) {
                    const cur = byEmoji.get(emo) || { count: 0, hasMine: false };
                    cur.count += 1;
                    if (uid === currentUser.uid) cur.hasMine = true;
                    byEmoji.set(emo, cur);
                  }
                  for (const [emoji, info] of byEmoji.entries()) {
                    groupedReactions.push({ emoji, count: info.count, hasMine: info.hasMine });
                  }
                }

                return (
                  <div
                    key={msg.id}
                    onPointerDown={(e) => handleBubblePointerDown(e, msg)}
                    onPointerMove={handleBubblePointerMove}
                    onPointerUp={handleBubblePointerEnd}
                    onPointerCancel={handleBubblePointerEnd}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      clearLongPressTimer();
                      setActionMessage(msg);
                    }}
                    className={`relative flex items-center group touch-pan-y ${
                      alignRight ? 'justify-end' : 'justify-start'
                    } ${groupedReactions.length > 0 ? 'mb-2' : ''}`}
                  >
                    {dragX > 4 && (
                      <div
                        style={{
                          opacity: swipeProgress,
                          transform: `scale(${0.7 + swipeProgress * 0.3})`,
                        }}
                        className="absolute left-1 z-10 w-8 h-8 rounded-full bg-violet-600 text-white flex items-center justify-center shadow-lg pointer-events-none"
                      >
                        <Reply className="w-4 h-4" />
                      </div>
                    )}

                    <div
                      style={
                        dragX > 0
                          ? { transform: `translateX(${dragX}px)` }
                          : undefined
                      }
                      className={`flex items-center gap-1.5 max-w-[82%] transition-transform ${
                        dragX > 0 ? 'duration-0' : 'duration-150'
                      } ${alignRight ? 'flex-row-reverse' : 'flex-row'}`}
                    >
                      <div className="relative flex flex-col min-w-0">
                      {parsedCall ? (
                        (() => {
                          const isCompleted = parsedCall.outcome === 'completed';
                          const titleText = isCompleted
                            ? `${iWasCaller ? 'Outgoing' : 'Incoming'} ${
                                parsedCall.mode === 'video' ? 'video' : 'voice'
                              } call`
                            : parsedCall.outcome === 'missed'
                              ? `${iWasCaller ? 'No answer' : 'Missed'} ${
                                  parsedCall.mode === 'video' ? 'video' : 'voice'
                                } call`
                              : parsedCall.outcome === 'declined'
                                ? `${parsedCall.mode === 'video' ? 'Video' : 'Voice'} call declined`
                                : `${iWasCaller ? 'Canceled' : 'Missed'} ${
                                    parsedCall.mode === 'video' ? 'video' : 'voice'
                                  } call`;
                          const subtitleText = isCompleted
                            ? formatVoiceClock(parsedCall.durationSec)
                            : 'Tap to call back';
                          const CallDirectionIcon = !isCompleted
                            ? PhoneMissed
                            : iWasCaller
                              ? PhoneOutgoing
                              : PhoneIncoming;

                          return (
                            <div
                              onClick={() => {
                                if (peerProfile && !peerProfile.isStarter) {
                                  onStartDirectCall(peerProfile, parsedCall.mode);
                                }
                              }}
                              className={`min-w-[228px] rounded-2xl px-3.5 py-2.5 border flex items-center justify-between gap-3 select-none ${
                                peerProfile && !peerProfile.isStarter
                                  ? 'cursor-pointer hover:brightness-110 transition'
                                  : ''
                              } ${
                                isCompleted
                                  ? 'bg-[#15211D] border-emerald-500/30 text-white'
                                  : 'bg-[#20161B] border-rose-500/30 text-white'
                              }`}
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <div
                                  className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
                                    isCompleted
                                      ? 'bg-emerald-500/20 text-emerald-300'
                                      : 'bg-rose-500/20 text-rose-300'
                                  }`}
                                >
                                  {parsedCall.mode === 'video' && isCompleted ? (
                                    <Video className="w-4 h-4" />
                                  ) : (
                                    <CallDirectionIcon className="w-4 h-4" />
                                  )}
                                </div>
                                <div className="min-w-0">
                                  <p className="text-xs font-bold text-white truncate">
                                    {titleText}
                                  </p>
                                  <p
                                    className={`text-[11px] truncate ${
                                      isCompleted ? 'text-emerald-200/80' : 'text-rose-200/80'
                                    }`}
                                  >
                                    {subtitleText} · {formatMessageClock(msg.createdAt, msg.clientSentAt ?? getLocalClientSentAt(currentUser.uid, msg.id) ?? undefined)}
                                  </p>
                                </div>
                              </div>
                              {peerProfile && !peerProfile.isStarter && (
                                <span
                                  className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                                    isCompleted
                                      ? 'bg-emerald-500/20 text-emerald-300'
                                      : 'bg-white/10 text-zinc-200'
                                  }`}
                                >
                                  {parsedCall.mode === 'video' ? (
                                    <Video className="w-3.5 h-3.5" />
                                  ) : (
                                    <Phone className="w-3.5 h-3.5" />
                                  )}
                                </span>
                              )}
                            </div>
                          );
                        })()
                      ) : (
                        (() => {
                          const hasText = Boolean(msg.text && msg.text.trim().length > 0);
                          const isAudio = Boolean(msg.mediaUrl && isAudioMediaUrl(msg.mediaUrl));
                          const isStickerMsg = Boolean(msg.isSticker && !isDeleted && msg.mediaUrl);
                          const isImageOnly = Boolean(msg.mediaUrl && !isAudio && !hasText && !isStickerMsg);
                          const resolvedClientSentAt =
                            msg.clientSentAt ?? getLocalClientSentAt(currentUser.uid, msg.id) ?? undefined;
                          const statusMeta = (
                            <>
                              {Boolean(msg.editedAt) && <span>Edited</span>}
                              <span className="font-mono-tabular">
                                {formatMessageClock(msg.createdAt, resolvedClientSentAt)}
                              </span>
                              {isMine &&
                                (() => {
                                  const msgServerMs = getMessageServerMs(msg);
                                  const wmMs = selectedConvo
                                    ? (deliveredByConvo?.[selectedConvo.id] ?? 0)
                                    : 0;
                                  const isMsgDelivered =
                                    Boolean(msg.deliveredAt) ||
                                    (msgServerMs !== null && wmMs >= msgServerMs - 2000);
                                  if (msg.seenAt) {
                                    return (
                                      <CheckCheck
                                        className="w-3.5 h-3.5 text-[#4ADE80] shrink-0"
                                        aria-label="Seen"
                                      />
                                    );
                                  }
                                  if (isMsgDelivered) {
                                    return (
                                      <CheckCheck
                                        className="w-3.5 h-3.5 text-white/80 shrink-0"
                                        aria-label="Delivered"
                                      />
                                    );
                                  }
                                  return (
                                    <Check
                                      className="w-3.5 h-3.5 text-white/75 shrink-0"
                                      aria-label="Sent"
                                    />
                                  );
                                })()}
                            </>
                          );

                          if (isStickerMsg) {
                            const isPlayingThisSound = playingSoundMsgId === msg.id;
                            return (
                              <div className="space-y-1">
                                {msg.isForwarded && (
                                  <div className="flex items-center gap-1 text-[10px] font-semibold italic text-zinc-400 px-1">
                                    <Forward className="w-3 h-3" />
                                    <span>Forwarded</span>
                                  </div>
                                )}
                                {msg.replyPreview && (
                                  <div className="px-2.5 py-1 rounded-xl bg-[#191C26]/90 border-l-2 border-violet-400 text-[11px] leading-snug text-zinc-300 line-clamp-2 max-w-[180px]">
                                    {msg.replyPreview}
                                  </div>
                                )}
                                <div className="relative inline-block group/sticker">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (msg.stickerAudioUrl) {
                                        if (isPlayingThisSound) {
                                          stopStickerSound();
                                          setPlayingSoundMsgId(null);
                                        } else {
                                          setPlayingSoundMsgId(msg.id);
                                          void playStickerSound(msg.stickerAudioUrl, () => {
                                            setPlayingSoundMsgId((cur) => (cur === msg.id ? null : cur));
                                          });
                                        }
                                      }
                                      setStickerSheetMsg(msg);
                                    }}
                                    title={msg.stickerName || 'Sticker'}
                                    className="block rounded-2xl p-1 cursor-pointer active:scale-95 transition-transform"
                                  >
                                    <img
                                      src={msg.mediaUrl}
                                      alt={msg.stickerName || 'Sticker'}
                                      referrerPolicy="no-referrer"
                                      onLoad={() => {
                                        const el = messagesScrollRef.current;
                                        if (!el) return;
                                        const nearBottom =
                                          el.scrollHeight - el.scrollTop - el.clientHeight < 360;
                                        if (
                                          Date.now() < initialPinUntilRef.current ||
                                          Date.now() < forceScrollBottomUntilRef.current ||
                                          isMine ||
                                          nearBottom
                                        ) {
                                          el.scrollTop = el.scrollHeight;
                                        }
                                      }}
                                      className="w-36 h-36 sm:w-40 sm:h-40 object-contain drop-shadow-[0_6px_16px_rgba(0,0,0,0.45)]"
                                    />
                                  </button>

                                  {msg.stickerAudioUrl && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        if (isPlayingThisSound) {
                                          stopStickerSound();
                                          setPlayingSoundMsgId(null);
                                        } else {
                                          setPlayingSoundMsgId(msg.id);
                                          void playStickerSound(msg.stickerAudioUrl, () => {
                                            setPlayingSoundMsgId((cur) => (cur === msg.id ? null : cur));
                                          });
                                        }
                                      }}
                                      aria-label={isPlayingThisSound ? 'Stop sticker sound' : 'Play sticker sound'}
                                      className={`absolute top-1 right-1 w-7 h-7 rounded-full flex items-center justify-center shadow-lg cursor-pointer transition-transform ${
                                        isPlayingThisSound
                                          ? 'bg-emerald-400 text-black scale-110'
                                          : 'bg-black/75 hover:bg-emerald-500 text-emerald-300 hover:text-white border border-emerald-400/40'
                                      }`}
                                    >
                                      <Volume2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}

                                  <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded-full bg-black/70 backdrop-blur-sm inline-flex items-center gap-1 text-[10px] leading-none text-white whitespace-nowrap select-none">
                                    {statusMeta}
                                  </span>
                                </div>
                              </div>
                            );
                          }

                          return (
                            <div
                              className={`rounded-[18px] select-text ${
                                isImageOnly && !msg.isForwarded && !msg.replyPreview
                                  ? 'p-1'
                                  : 'px-3 py-1.5 space-y-1'
                              } ${
                                isDeleted
                                  ? 'bg-[#161923] border border-white/10 text-zinc-400 italic px-3 py-1.5'
                                  : isMine
                                    ? 'bg-gradient-to-br from-violet-600 to-indigo-600 text-white rounded-br-[5px] shadow-sm'
                                    : 'bg-[#191C26] border border-white/[0.06] text-zinc-100 rounded-bl-[5px]'
                              }`}
                            >
                              {!isDeleted && msg.isForwarded && (
                                <div
                                  className={`flex items-center gap-1 text-[10px] font-semibold italic ${
                                    isMine ? 'text-white/75' : 'text-zinc-400'
                                  }`}
                                >
                                  <Forward className="w-3 h-3" />
                                  <span>Forwarded</span>
                                </div>
                              )}

                              {!isDeleted && msg.replyPreview && (
                                <div
                                  className={`px-2 py-0.5 rounded-lg border-l-2 text-[11px] leading-snug line-clamp-2 ${
                                    isMine
                                      ? 'bg-black/20 border-white/60 text-white/90'
                                      : 'bg-black/30 border-violet-400 text-zinc-300'
                                  }`}
                                >
                                  {msg.replyPreview}
                                </div>
                              )}

                              {isDeleted ? (
                                <p className="text-xs leading-snug">This message was deleted</p>
                              ) : (
                                <>
                                  {msg.mediaUrl &&
                                    (isAudio ? (
                                      <VoiceMessagePlayer src={msg.mediaUrl} isMine={isMine} />
                                    ) : (
                                      <div className="relative">
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            clearLongPressTimer();
                                            setLightboxImageUrl(msg.mediaUrl || null);
                                          }}
                                          title="Tap to open full photo"
                                          aria-label="Open full photo"
                                          className="block cursor-pointer group/img focus:outline-none"
                                        >
                                          <img
                                            src={msg.mediaUrl}
                                            alt="Shared media"
                                            referrerPolicy="no-referrer"
                                            draggable={false}
                                            onLoad={() => {
                                              const el = messagesScrollRef.current;
                                              if (!el) return;
                                              const nearBottom =
                                                el.scrollHeight - el.scrollTop - el.clientHeight < 420;
                                              if (
                                                Date.now() < initialPinUntilRef.current ||
                                                Date.now() < forceScrollBottomUntilRef.current ||
                                                isMine ||
                                                nearBottom
                                              ) {
                                                el.scrollTop = el.scrollHeight;
                                              }
                                            }}
                                            className="rounded-xl max-h-64 object-cover transition-opacity group-hover/img:opacity-95"
                                          />
                                        </button>
                                        {isImageOnly && (
                                          <span className="pointer-events-none absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded-full bg-black/65 backdrop-blur-sm inline-flex items-center gap-1 text-[10px] leading-none text-white whitespace-nowrap select-none">
                                            {statusMeta}
                                          </span>
                                        )}
                                      </div>
                                    ))}

                                  {hasText && (
                                    <div className="text-[13.5px] leading-[1.35] break-words after:content-[''] after:block after:clear-both">
                                      <span className="whitespace-pre-wrap">
                                        {renderTextWithLinks(
                                          msg.text,
                                          isMine
                                            ? 'underline underline-offset-2 text-sky-200 hover:text-white break-all'
                                            : 'underline underline-offset-2 text-sky-400 hover:text-sky-300 break-all'
                                        )}
                                      </span>
                                      <span
                                        className={`float-right ml-2.5 mt-[3px] inline-flex items-center gap-1 text-[10px] leading-none whitespace-nowrap select-none ${
                                          isMine ? 'text-white/75' : 'text-zinc-400'
                                        }`}
                                      >
                                        {statusMeta}
                                      </span>
                                    </div>
                                  )}

                                  {isAudio && !hasText && (
                                    <div
                                      className={`flex items-center justify-end gap-1 -mt-0.5 text-[10px] leading-none whitespace-nowrap select-none ${
                                        isMine ? 'text-white/75' : 'text-zinc-400'
                                      }`}
                                    >
                                      {statusMeta}
                                    </div>
                                  )}
                                </>
                              )}
                            </div>
                          );
                        })()
                      )}

                        {groupedReactions.length > 0 && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setReactionInspectorMsg(msg);
                            }}
                            aria-label="View message reactions"
                            className={`-mt-2.5 z-[2] ${
                              alignRight ? 'self-end mr-2' : 'self-start ml-2'
                            } inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#1C2130] border shadow-md text-[12px] leading-none cursor-pointer transition-transform hover:scale-105 active:scale-95 ${
                              groupedReactions.some((g) => g.hasMine)
                                ? 'border-violet-400/60 ring-1 ring-violet-500/25'
                                : 'border-white/15'
                            }`}
                          >
                            {groupedReactions.map((g) => (
                              <span key={g.emoji} className="inline-flex items-center gap-0.5">
                                <span>{g.emoji}</span>
                                {g.count > 1 && (
                                  <span className="text-[10px] font-bold text-zinc-200">
                                    {g.count}
                                  </span>
                                )}
                              </span>
                            ))}
                          </button>
                        )}
                      </div>

                      <div className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 flex items-center gap-1 shrink-0 transition-opacity">
                        {!isDeleted && !parsedCall && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setActionMessage(msg);
                            }}
                            aria-label="React to message"
                            className="w-7 h-7 rounded-full bg-[#1C1F2B] text-zinc-300 hover:text-white flex items-center justify-center cursor-pointer"
                          >
                            <SmilePlus className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setActionMessage(msg);
                          }}
                          aria-label="Message options"
                          className="w-7 h-7 rounded-full bg-[#1C1F2B] text-zinc-300 hover:text-white flex items-center justify-center cursor-pointer"
                        >
                          <MoreHorizontal className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}

              {isPeerTyping && (
                <div className="flex items-center justify-start pt-0.5">
                  <div className="px-3.5 py-2.5 rounded-2xl rounded-bl-md bg-[#1A1D27] border border-white/[0.06] flex items-center gap-2">
                    <span className="flex items-center gap-1">
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-[#25D366] animate-bounce"
                        style={{ animationDelay: '0ms' }}
                      />
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-[#25D366] animate-bounce"
                        style={{ animationDelay: '150ms' }}
                      />
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-[#25D366] animate-bounce"
                        style={{ animationDelay: '300ms' }}
                      />
                    </span>
                    <span className="text-[11px] font-medium text-emerald-300">typing...</span>
                  </div>
                </div>
              )}
            </div>

            {statusNotice && (
              <div className="px-4 py-1.5 text-xs text-emerald-300 bg-[#12141C] flex items-center gap-1.5">
                <Check className="w-3.5 h-3.5" />
                <span>{statusNotice}</span>
              </div>
            )}

            {sendError && (
              <p className="px-4 py-1.5 text-xs text-rose-400 bg-[#12141C]">{sendError}</p>
            )}

            {/* Reply or Edit Banner above Composer */}
            {(editingMessage || replyingTo) && (
              <div className="px-3.5 py-2 border-t border-white/[0.06] bg-[#151822] flex items-center justify-between gap-3 shrink-0">
                <div className="min-w-0 flex items-center gap-2">
                  <div className="w-1 h-8 rounded-full bg-violet-400 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold text-violet-300">
                      {editingMessage
                        ? 'Editing message'
                        : replyingTo?.senderId === currentUser.uid
                          ? 'Replying to yourself'
                          : `Replying to ${peerProfile?.displayName || 'Friend'}`}
                    </p>
                    <p className="text-xs text-zinc-300 truncate">
                      {editingMessage
                        ? editingMessage.text
                        : replyingTo
                          ? summarizeMessage(replyingTo)
                          : ''}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {replyingTo && !editingMessage && (
                    <button
                      type="button"
                      onClick={() => {
                        const msg = replyingTo;
                        setReplyingTo(null);
                        setForwardingMessage(msg);
                      }}
                      title="Forward instead"
                      className="h-7 px-2.5 rounded-full bg-[#212536] hover:bg-[#2B3045] text-zinc-200 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <Forward className="w-3 h-3" />
                      <span>Forward</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (editingMessage) {
                        setEditingMessage(null);
                        setText('');
                      }
                      setReplyingTo(null);
                    }}
                    aria-label="Cancel reply or edit"
                    className="w-7 h-7 rounded-full bg-[#212536] text-zinc-300 hover:text-white flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Photo Upload Preview Card above Composer */}
            {pendingPhoto && (
              <div className="px-3.5 py-3 border-t border-white/[0.08] bg-[#141722] shrink-0 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <ImageIcon className="w-4 h-4 text-violet-300 shrink-0" />
                    <span className="text-xs font-semibold text-white truncate">
                      {pendingPhoto.sending
                        ? 'Uploading picture...'
                        : pendingPhoto.compressing
                          ? 'Preparing picture preview...'
                          : 'Picture preview'}
                    </span>
                    <span className="text-[11px] text-zinc-400 truncate hidden sm:inline">
                      {pendingPhoto.fileName}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={pendingPhoto.sending}
                    onClick={clearPendingPhoto}
                    aria-label="Cancel photo upload"
                    className="w-7 h-7 rounded-full bg-[#212536] hover:bg-[#2B3045] text-zinc-300 hover:text-white flex items-center justify-center cursor-pointer disabled:opacity-40"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="relative rounded-2xl overflow-hidden bg-black/55 border border-white/10 flex items-center justify-center max-h-56">
                  <img
                    src={pendingPhoto.dataUrl || pendingPhoto.previewUrl}
                    alt="Selected picture preview"
                    className="max-h-56 w-auto max-w-full object-contain"
                  />
                  {(pendingPhoto.compressing || pendingPhoto.sending) && (
                    <div className="absolute inset-0 bg-black/50 backdrop-blur-[2px] flex flex-col items-center justify-center gap-1.5 text-white">
                      <Loader2 className="w-6 h-6 animate-spin text-violet-300" />
                      <span className="text-xs font-semibold">
                        {pendingPhoto.sending ? 'Uploading...' : 'Preparing preview...'}
                      </span>
                    </div>
                  )}
                </div>

                {pendingPhoto.error && (
                  <p className="text-xs text-rose-400">{pendingPhoto.error}</p>
                )}
              </div>
            )}

            {/* WhatsApp-style Sticker Drawer */}
            {stickerDrawerOpen && voiceState === 'idle' && !editingMessage && !pendingPhoto && (
              <StickerDrawer
                currentUserUid={currentUser.uid}
                userStickers={userStickers}
                recentIds={recentStickerIds}
                onSendSticker={handleSendSticker}
                onToggleFavorite={handleToggleFavoriteSticker}
                onDeleteCustomSticker={handleDeleteCustomSticker}
                onOpenStudio={(target) => setStickerStudioTarget(target ?? null)}
                onOpenImport={() => setStickerImportOpen(true)}
                onClose={() => setStickerDrawerOpen(false)}
              />
            )}

            {/* Composer */}
            <div className="relative border-t border-white/[0.06] bg-[#12141C] shrink-0">
              {isOnCallWithPeer && activeCall?.error && (
                <p className="px-3.5 py-1 text-[11px] text-rose-300 bg-rose-500/10 border-b border-rose-500/20">
                  {activeCall.error}
                </p>
              )}
              {/* Slide-up Lock pill shown while holding Mic */}
              {voiceState === 'holding' && (
                <div
                  style={{
                    transform: `translateY(${Math.round(-dragLockProgress * 12)}px)`,
                  }}
                  className={`pointer-events-none z-20 absolute right-3 bottom-full mb-3 flex flex-col items-center gap-1 px-2.5 py-2.5 rounded-full border shadow-xl transition-colors ${
                    willLockOnMove || dragLockProgress > 0.75
                      ? 'bg-violet-600 border-violet-300 text-white'
                      : 'bg-[#1D202C]/95 border-white/15 text-zinc-200'
                  }`}
                >
                  <Lock className="w-4 h-4" />
                  <ChevronUp className="w-3.5 h-3.5 opacity-80" />
                </div>
              )}

              {voiceState === 'locked' ? (
                <div className="p-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => stopVoiceRecording('discard')}
                    aria-label="Cancel voice recording"
                    className="min-w-[44px] min-h-[44px] rounded-full bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 flex items-center justify-center cursor-pointer shrink-0 transition-colors"
                  >
                    <Trash2 className="w-5 h-5" />
                  </button>

                  <div className="flex-1 min-w-0 min-h-[44px] px-3.5 rounded-full bg-[#1B1E2B] border border-violet-500/40 flex items-center gap-2.5">
                    <span className="relative flex h-2.5 w-2.5 shrink-0">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-500 opacity-75" />
                      <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-rose-500" />
                    </span>
                    <span
                      className={`font-mono-tabular text-xs font-bold shrink-0 ${
                        voiceSeconds >= 36 ? 'text-amber-300' : 'text-white'
                      }`}
                    >
                      {formatVoiceClock(voiceSeconds)}
                    </span>
                    <div className="flex-1 min-w-0 h-6 flex items-center gap-[2.5px] overflow-hidden">
                      {liveWaveBars.map((level, idx) => (
                        <span
                          key={idx}
                          style={{ height: `${Math.round(level * 100)}%` }}
                          className="flex-1 min-w-[2px] rounded-full bg-violet-400 transition-[height] duration-75"
                        />
                      ))}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => stopVoiceRecording('preview')}
                    aria-label="Pause and preview recording"
                    title="Pause and preview"
                    className="min-w-[44px] min-h-[44px] rounded-full bg-[#1C1F2A] hover:bg-[#272B3A] text-zinc-100 flex items-center justify-center cursor-pointer shrink-0 transition-colors"
                  >
                    <Pause className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    disabled={sending}
                    onClick={() => stopVoiceRecording('send')}
                    aria-label="Send voice message"
                    className="min-w-[44px] min-h-[44px] rounded-full bg-violet-600 hover:bg-violet-500 text-white flex items-center justify-center disabled:opacity-40 cursor-pointer shrink-0 shadow-lg shadow-violet-600/25 transition-colors"
                  >
                    <ArrowUp className="w-5 h-5" />
                  </button>
                </div>
              ) : voiceState === 'preview' && recordedPreviewUrl ? (
                <div className="p-3 flex items-center gap-2">
                  <audio
                    ref={previewAudioRef}
                    src={recordedPreviewUrl}
                    onTimeUpdate={(e) => {
                      const el = e.currentTarget;
                      const dur =
                        Number.isFinite(el.duration) && el.duration > 0
                          ? el.duration
                          : Math.max(1, voiceSeconds);
                      setPreviewProgress(Math.min(1, el.currentTime / dur));
                    }}
                    onEnded={() => {
                      setPreviewPlaying(false);
                      setPreviewProgress(0);
                    }}
                  />
                  <button
                    type="button"
                    onClick={cleanupVoiceSession}
                    aria-label="Discard voice recording"
                    className="min-w-[44px] min-h-[44px] rounded-full bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 flex items-center justify-center cursor-pointer shrink-0 transition-colors"
                  >
                    <Trash2 className="w-5 h-5" />
                  </button>

                  <div className="flex-1 min-w-0 min-h-[44px] px-2.5 rounded-full bg-[#1B1E2B] border border-violet-500/40 flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        const el = previewAudioRef.current;
                        if (!el) return;
                        if (previewPlaying) {
                          el.pause();
                          setPreviewPlaying(false);
                        } else {
                          el.play()
                            .then(() => setPreviewPlaying(true))
                            .catch(() => setPreviewPlaying(false));
                        }
                      }}
                      aria-label={previewPlaying ? 'Pause voice preview' : 'Play voice preview'}
                      className="w-8 h-8 rounded-full bg-white text-violet-700 hover:bg-zinc-100 flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      {previewPlaying ? (
                        <Pause className="w-4 h-4 fill-current" />
                      ) : (
                        <Play className="w-4 h-4 ml-0.5 fill-current" />
                      )}
                    </button>

                    <div
                      onClick={(e) => {
                        const el = previewAudioRef.current;
                        if (!el) return;
                        const rect = e.currentTarget.getBoundingClientRect();
                        const frac = Math.min(
                          1,
                          Math.max(0, (e.clientX - rect.left) / Math.max(1, rect.width))
                        );
                        const dur =
                          Number.isFinite(el.duration) && el.duration > 0
                            ? el.duration
                            : Math.max(1, voiceSeconds);
                        el.currentTime = frac * dur;
                        setPreviewProgress(frac);
                      }}
                      className="flex-1 min-w-0 h-6 flex items-center gap-[2.5px] cursor-pointer"
                    >
                      {recordedPeaks.map((amp, idx) => {
                        const active = (idx + 0.5) / recordedPeaks.length <= previewProgress;
                        return (
                          <span
                            key={idx}
                            style={{ height: `${Math.round(amp * 100)}%` }}
                            className={`flex-1 min-w-[2px] rounded-full transition-colors ${
                              active ? 'bg-white' : 'bg-white/30'
                            }`}
                          />
                        );
                      })}
                    </div>

                    <span className="font-mono-tabular text-xs font-semibold text-zinc-200 pr-1.5 shrink-0">
                      {formatVoiceClock(voiceSeconds)}
                    </span>
                  </div>

                  <button
                    type="button"
                    disabled={sending}
                    onClick={() => void handleSendRecordedPreview()}
                    aria-label="Send voice message"
                    className="min-w-[44px] min-h-[44px] rounded-full bg-violet-600 hover:bg-violet-500 text-white flex items-center justify-center disabled:opacity-40 cursor-pointer shrink-0 shadow-lg shadow-violet-600/25 transition-colors"
                  >
                    <ArrowUp className="w-5 h-5" />
                  </button>
                </div>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (pendingPhoto) {
                      void handleSendPendingPhoto();
                    } else if (
                      !editingMessage &&
                      isOnCallWithPeer &&
                      tempCallSendMode &&
                      onSendActiveCallChat
                    ) {
                      const clean = text.trim().slice(0, 400);
                      if (!clean) return;
                      stopTypingSignal();
                      forceScrollBottomUntilRef.current = Date.now() + 2000;
                      onSendActiveCallChat(clean);
                      setText('');
                      scrollMessagesToBottom(false);
                    } else {
                      void sendMessage(text);
                    }
                  }}
                  className="p-3 flex items-center gap-2"
                >
                  {voiceState === 'holding' ? (
                    <div
                      className={`flex-1 min-w-0 min-h-[44px] px-3.5 rounded-full border flex items-center justify-between gap-2.5 transition-colors ${
                        willCancelOnRelease
                          ? 'bg-rose-500/15 border-rose-500/50'
                          : 'bg-[#1B1E2B] border-violet-500/45'
                      }`}
                    >
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="relative flex h-2.5 w-2.5">
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-500 opacity-75" />
                          <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-rose-500" />
                        </span>
                        <span className="font-mono-tabular text-xs font-bold text-white">
                          {formatVoiceClock(voiceSeconds)}
                        </span>
                      </div>

                      <div className="flex-1 min-w-0 h-6 flex items-center gap-[2px] overflow-hidden opacity-85">
                        {liveWaveBars.slice(-16).map((level, idx) => (
                          <span
                            key={idx}
                            style={{ height: `${Math.round(level * 100)}%` }}
                            className={`flex-1 min-w-[2px] rounded-full transition-[height] duration-75 ${
                              willCancelOnRelease ? 'bg-rose-400' : 'bg-violet-400'
                            }`}
                          />
                        ))}
                      </div>

                      <div
                        style={{
                          transform: `translateX(${Math.max(-36, Math.round(dragCancelOffset * 0.35))}px)`,
                        }}
                        className={`flex items-center gap-1 text-xs font-medium shrink-0 ${
                          willCancelOnRelease ? 'text-rose-300' : 'text-zinc-400'
                        }`}
                      >
                        {willCancelOnRelease ? (
                          <>
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Release to cancel</span>
                          </>
                        ) : (
                          <>
                            <ChevronLeft className="w-3.5 h-3.5" />
                            <span>Slide to cancel</span>
                          </>
                        )}
                      </div>
                    </div>
                  ) : (
                    <>
                      {!editingMessage && !(isOnCallWithPeer && tempCallSendMode) && (
                        <>
                          <button
                            type="button"
                            onClick={() => setStickerDrawerOpen((open) => !open)}
                            aria-label="Open stickers"
                            title="Stickers, Create & Import"
                            className={`min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center cursor-pointer shrink-0 transition-colors ${
                              stickerDrawerOpen
                                ? 'bg-violet-600 text-white'
                                : 'bg-[#1C1F2A] hover:bg-[#262A38] text-zinc-200'
                            }`}
                          >
                            <Sticker className="w-5 h-5" />
                          </button>

                          <label
                            aria-label="Send photo"
                            className="min-w-[44px] min-h-[44px] rounded-full bg-[#1C1F2A] hover:bg-[#262A38] text-zinc-200 flex items-center justify-center cursor-pointer shrink-0 transition-colors"
                          >
                            <ImageIcon className="w-5 h-5" />
                            <input
                              type="file"
                              accept="image/*"
                              onChange={handlePhotoUpload}
                              className="hidden"
                            />
                          </label>
                        </>
                      )}

                      <input
                        ref={textInputRef}
                        type="text"
                        maxLength={!editingMessage && isOnCallWithPeer && tempCallSendMode ? 400 : 1000}
                        value={text}
                        onChange={(e) => {
                          const nextVal = e.target.value;
                          setText(nextVal);
                          if (
                            !selectedConvo ||
                            !peerUid ||
                            editingMessage ||
                            (isOnCallWithPeer && tempCallSendMode)
                          ) {
                            return;
                          }
                          if (nextVal.trim().length > 0) {
                            const now = Date.now();
                            if (
                              typingActiveRef.current?.convoId !== selectedConvo.id ||
                              now - lastTypingSentAtRef.current > 1500
                            ) {
                              lastTypingSentAtRef.current = now;
                              typingActiveRef.current = {
                                convoId: selectedConvo.id,
                                peerUid,
                              };
                              onTypingChange?.(peerUid, selectedConvo.id, true);
                            }
                            if (typingIdleTimerRef.current) {
                              clearTimeout(typingIdleTimerRef.current);
                            }
                            typingIdleTimerRef.current = setTimeout(() => {
                              stopTypingSignal();
                            }, 2200);
                          } else {
                            stopTypingSignal();
                          }
                        }}
                        onBlur={() => stopTypingSignal()}
                        placeholder={
                          pendingPhoto
                            ? 'Add a caption (optional)...'
                            : editingMessage
                              ? 'Edit message...'
                              : isOnCallWithPeer && tempCallSendMode
                                ? 'Temp message (clears when call ends)...'
                                : 'Message...'
                        }
                        className={`flex-1 min-w-0 min-h-[44px] px-4 rounded-full border text-sm text-white placeholder:text-zinc-400 focus:outline-none ${
                          !pendingPhoto && !editingMessage && isOnCallWithPeer && tempCallSendMode
                            ? 'bg-violet-950/25 border-violet-400/55 focus:border-violet-400'
                            : 'bg-[#1A1D26] border-white/10 focus:border-violet-500'
                        }`}
                      />
                    </>
                  )}

                  {pendingPhoto ||
                  editingMessage ||
                  (isOnCallWithPeer && tempCallSendMode) ||
                  (text.trim().length > 0 && voiceState === 'idle') ? (
                    <button
                      type="submit"
                      disabled={
                        pendingPhoto
                          ? pendingPhoto.compressing ||
                            pendingPhoto.sending ||
                            Boolean(pendingPhoto.error) ||
                            !pendingPhoto.dataUrl
                          : sending || !text.trim()
                      }
                      aria-label={
                        pendingPhoto
                          ? 'Send picture'
                          : editingMessage
                            ? 'Save edited message'
                            : isOnCallWithPeer && tempCallSendMode
                              ? 'Send temporary call message'
                              : 'Send message'
                      }
                      className={`min-w-[44px] min-h-[44px] rounded-full text-white flex items-center justify-center disabled:opacity-40 cursor-pointer shrink-0 transition-colors ${
                        !pendingPhoto && !editingMessage && isOnCallWithPeer && tempCallSendMode
                          ? 'bg-emerald-600 hover:bg-emerald-500'
                          : 'bg-violet-600 hover:bg-violet-500'
                      }`}
                    >
                      {pendingPhoto?.sending || pendingPhoto?.compressing ? (
                        <Loader2 className="w-5 h-5 animate-spin" />
                      ) : editingMessage ? (
                        <Check className="w-5 h-5" />
                      ) : !pendingPhoto && isOnCallWithPeer && tempCallSendMode ? (
                        <Send className="w-4 h-4" />
                      ) : (
                        <ArrowUp className="w-5 h-5" />
                      )}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={sending}
                      onPointerDown={handleMicPointerDown}
                      onPointerMove={handleMicPointerMove}
                      onPointerUp={(e) => handleMicPointerEnd(e, false)}
                      onPointerCancel={(e) => handleMicPointerEnd(e, true)}
                      onContextMenu={(e) => e.preventDefault()}
                      aria-label="Hold to record voice message, tap to lock"
                      title="Hold to send · Tap to lock hands-free"
                      className={`min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center disabled:opacity-40 cursor-pointer shrink-0 touch-none select-none transition-transform ${
                        voiceState === 'holding'
                          ? willCancelOnRelease
                            ? 'bg-rose-500 text-white scale-110 shadow-lg shadow-rose-500/35'
                            : 'bg-violet-600 text-white scale-[1.15] shadow-lg shadow-violet-500/40'
                          : 'bg-[#1C1F2A] hover:bg-[#262A38] text-zinc-100 active:scale-95'
                      }`}
                    >
                      <Mic className="w-5 h-5" />
                    </button>
                  )}
                </form>
              )}
            </div>
          </>
        )}
      </div>

      {/* Temporary Call Message Action Sheet */}
      {tempActionMsg && (
        <div
          onClick={() => setTempActionMsg(null)}
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-sm bg-[#141720] border border-white/12 rounded-t-3xl sm:rounded-3xl p-4 space-y-3 shadow-2xl"
          >
            <div className="px-3 py-2.5 rounded-2xl bg-[#1B1F2C] border border-white/[0.06] flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-zinc-400 inline-flex items-center gap-1">
                  {tempActionMsg.keptPermanent ? (
                    <BookmarkCheck className="w-3 h-3 text-emerald-300" />
                  ) : (
                    <Clock className="w-3 h-3 text-violet-300" />
                  )}
                  <span>
                    {tempActionMsg.uid === currentUser.uid
                      ? 'Your message'
                      : tempActionMsg.displayName || peerProfile?.displayName || 'Call message'}
                  </span>
                </p>
                <p className="text-sm text-white truncate mt-0.5">{tempActionMsg.text}</p>
              </div>
              <button
                type="button"
                onClick={() => setTempActionMsg(null)}
                aria-label="Close message actions"
                className="w-7 h-7 rounded-full bg-white/5 hover:bg-white/10 text-zinc-400 hover:text-white flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="space-y-1.5">
              {tempActionMsg.keptPermanent ? (
                <div className="w-full min-h-[44px] px-3.5 rounded-2xl bg-emerald-500/15 border border-emerald-400/30 text-emerald-200 text-sm font-semibold flex items-center gap-3">
                  <BookmarkCheck className="w-4 h-4 shrink-0" />
                  <span>Saved permanently in chat</span>
                </div>
              ) : (
                onKeepActiveCallChat && (
                  <button
                    type="button"
                    disabled={Boolean(keepingTempIds[tempActionMsg.id])}
                    onClick={() => {
                      const target = tempActionMsg;
                      setTempActionMsg(null);
                      void handleKeepTempMessage(target);
                    }}
                    className="w-full min-h-[44px] px-3.5 rounded-2xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/30 text-emerald-200 text-sm font-semibold flex items-center gap-3 cursor-pointer disabled:opacity-50"
                  >
                    <Bookmark className="w-4 h-4 shrink-0" />
                    <span>Keep in chat permanently</span>
                  </button>
                )
              )}

              <button
                type="button"
                onClick={() => {
                  const raw = tempActionMsg.text;
                  setTempActionMsg(null);
                  if (typeof navigator !== 'undefined' && navigator.clipboard) {
                    void navigator.clipboard.writeText(raw).then(() => flashStatus('Copied text'));
                  }
                }}
                className="w-full min-h-[44px] px-3.5 rounded-2xl bg-[#1A1E2A] hover:bg-[#232838] text-white text-sm font-medium flex items-center gap-3 cursor-pointer"
              >
                <Copy className="w-4 h-4 text-zinc-300" />
                <span>Copy</span>
              </button>

              {onSendActiveCallChat && !tempCallSendMode && (
                <button
                  type="button"
                  onClick={() => {
                    setTempActionMsg(null);
                    setTempCallSendMode(true);
                    setTimeout(() => textInputRef.current?.focus(), 20);
                  }}
                  className="w-full min-h-[44px] px-3.5 rounded-2xl bg-[#1A1E2A] hover:bg-[#232838] text-white text-sm font-medium flex items-center gap-3 cursor-pointer"
                >
                  <Clock className="w-4 h-4 text-violet-300" />
                  <span>Switch to temporary mode</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Unsent Offline Outbox Message Action Sheet */}
      {outboxActionItem && (
        <div
          onClick={() => setOutboxActionItem(null)}
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-sm bg-[#141720] border border-white/12 rounded-t-3xl sm:rounded-3xl p-4 space-y-3 shadow-2xl"
          >
            <div className="px-3 py-2.5 rounded-2xl bg-[#1B1F2C] border border-rose-500/25 flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-rose-300 inline-flex items-center gap-1.5">
                  <span className="w-3.5 h-3.5 rounded-full bg-rose-500 text-white inline-flex items-center justify-center shrink-0">
                    <X className="w-2.5 h-2.5 stroke-[3]" />
                  </span>
                  <span>
                    Message not sent · {formatMessageClock(null, outboxActionItem.clientSentAt)}
                  </span>
                </p>
                <p className="text-sm text-white truncate mt-0.5">
                  {summarizeOutboxItem(outboxActionItem)}
                </p>
                <p className="text-[11px] text-zinc-400 mt-1">
                  Will send automatically in order once your network reconnects.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOutboxActionItem(null)}
                aria-label="Close unsent message actions"
                className="w-7 h-7 rounded-full bg-white/5 hover:bg-white/10 text-zinc-400 hover:text-white flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="space-y-1.5">
              <button
                type="button"
                onClick={() => {
                  const target = outboxActionItem;
                  setOutboxActionItem(null);
                  if (isNavigatorOffline()) {
                    flashStatus('Waiting for network to resend');
                  } else {
                    retryOfflineMessage(currentUser.uid, target.id);
                  }
                }}
                className="w-full min-h-[44px] px-3.5 rounded-2xl bg-violet-600/20 hover:bg-violet-600/30 border border-violet-400/35 text-violet-100 text-sm font-semibold flex items-center gap-3 cursor-pointer"
              >
                <RefreshCw className="w-4 h-4 text-violet-300" />
                <span>Try sending again</span>
              </button>

              {outboxActionItem.text && (
                <button
                  type="button"
                  onClick={() => {
                    const txt = outboxActionItem.text;
                    setOutboxActionItem(null);
                    void navigator.clipboard?.writeText(txt).then(() => {
                      flashStatus('Copied text');
                    });
                  }}
                  className="w-full min-h-[44px] px-3.5 rounded-2xl bg-[#1A1E2A] hover:bg-[#232838] text-white text-sm font-medium flex items-center gap-3 cursor-pointer"
                >
                  <Copy className="w-4 h-4 text-zinc-300" />
                  <span>Copy text</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  const targetId = outboxActionItem.id;
                  setOutboxActionItem(null);
                  removeOfflineMessage(currentUser.uid, targetId);
                  flashStatus('Unsent message removed');
                }}
                className="w-full min-h-[44px] px-3.5 rounded-2xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 text-sm font-semibold flex items-center gap-3 cursor-pointer"
              >
                <Trash2 className="w-4 h-4 text-rose-300" />
                <span>Delete unsent message</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Long-Press Message Action Sheet */}
      {actionMessage && (
        <div
          onClick={() => setActionMessage(null)}
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-sm bg-[#141720] border border-white/12 rounded-t-3xl sm:rounded-3xl p-4 space-y-3 shadow-2xl"
          >
            {!actionMessage.deletedForEveryone && !parseCallEvent(actionMessage.callEvent) && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-1 px-2 py-1.5 rounded-full bg-[#1B1F2C] border border-white/10">
                  {QUICK_MESSAGE_REACTIONS.map((emoji) => {
                    const isSelected = actionMessage.reactions?.[currentUser.uid] === emoji;
                    return (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => {
                          const target = actionMessage;
                          setActionMessage(null);
                          void toggleMessageReaction(target, emoji);
                        }}
                        aria-label={`React with ${emoji}`}
                        className={`w-9 h-9 rounded-full text-xl flex items-center justify-center cursor-pointer transition-transform hover:scale-115 active:scale-95 ${
                          isSelected
                            ? 'bg-violet-500/30 ring-1 ring-violet-400 scale-105'
                            : 'hover:bg-white/10'
                        }`}
                      >
                        {emoji}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => setShowMoreActionEmojis((prev) => !prev)}
                    aria-label="More reaction emojis"
                    className={`w-9 h-9 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
                      showMoreActionEmojis
                        ? 'bg-violet-600 text-white'
                        : 'bg-white/10 hover:bg-white/20 text-zinc-200'
                    }`}
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>

                {showMoreActionEmojis && (
                  <div className="grid grid-cols-6 gap-1.5 p-2 rounded-2xl bg-[#1A1E2A] border border-white/[0.08]">
                    {MORE_MESSAGE_REACTIONS.map((emoji) => {
                      const isSelected = actionMessage.reactions?.[currentUser.uid] === emoji;
                      return (
                        <button
                          key={emoji}
                          type="button"
                          onClick={() => {
                            const target = actionMessage;
                            setActionMessage(null);
                            void toggleMessageReaction(target, emoji);
                          }}
                          aria-label={`React with ${emoji}`}
                          className={`h-9 rounded-xl text-xl flex items-center justify-center cursor-pointer transition-transform hover:scale-110 active:scale-95 ${
                            isSelected
                              ? 'bg-violet-500/30 ring-1 ring-violet-400'
                              : 'hover:bg-white/10'
                          }`}
                        >
                          {emoji}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <div className="px-3 py-2.5 rounded-2xl bg-[#1B1F2C] border border-white/[0.06]">
              <p className="text-[11px] font-semibold text-zinc-400">
                {actionMessage.senderId === currentUser.uid
                  ? 'Your message'
                  : peerProfile?.displayName || 'Message'}
              </p>
              <p className="text-sm text-white truncate mt-0.5">
                {summarizeMessage(actionMessage)}
              </p>
            </div>

            <div className="space-y-1.5">
              {!actionMessage.deletedForEveryone && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const target = actionMessage;
                      setActionMessage(null);
                      setEditingMessage(null);
                      setReplyingTo(target);
                      setTimeout(() => textInputRef.current?.focus(), 20);
                    }}
                    className="w-full min-h-[44px] px-3.5 rounded-2xl bg-[#1A1E2A] hover:bg-[#232838] text-white text-sm font-medium flex items-center gap-3 cursor-pointer"
                  >
                    <Reply className="w-4 h-4 text-violet-300" />
                    <span>Reply</span>
                  </button>

                  {!actionMessage.callEvent && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = actionMessage;
                        setActionMessage(null);
                        setForwardingMessage(target);
                      }}
                      className="w-full min-h-[44px] px-3.5 rounded-2xl bg-[#1A1E2A] hover:bg-[#232838] text-white text-sm font-medium flex items-center gap-3 cursor-pointer"
                    >
                      <Forward className="w-4 h-4 text-emerald-300" />
                      <span>Forward</span>
                    </button>
                  )}

                  {actionMessage.text && !actionMessage.callEvent && (
                    <button
                      type="button"
                      onClick={() => {
                        const txt = actionMessage.text;
                        setActionMessage(null);
                        void navigator.clipboard?.writeText(txt).then(() => {
                          flashStatus('Copied text');
                        });
                      }}
                      className="w-full min-h-[44px] px-3.5 rounded-2xl bg-[#1A1E2A] hover:bg-[#232838] text-white text-sm font-medium flex items-center gap-3 cursor-pointer"
                    >
                      <Copy className="w-4 h-4 text-zinc-300" />
                      <span>Copy text</span>
                    </button>
                  )}

                  {actionMessage.senderId === currentUser.uid &&
                    !actionMessage.mediaUrl &&
                    !actionMessage.callEvent &&
                    isWithinOneHourWindow(actionMessage) && (
                      <button
                        type="button"
                        onClick={() => {
                          const target = actionMessage;
                          setActionMessage(null);
                          setReplyingTo(null);
                          setEditingMessage(target);
                          setText(target.text);
                          setTimeout(() => textInputRef.current?.focus(), 20);
                        }}
                        className="w-full min-h-[44px] px-3.5 rounded-2xl bg-[#1A1E2A] hover:bg-[#232838] text-white text-sm font-medium flex items-center justify-between gap-3 cursor-pointer"
                      >
                        <span className="flex items-center gap-3">
                          <Pencil className="w-4 h-4 text-amber-300" />
                          <span>Edit</span>
                        </span>
                        <span className="text-[11px] text-zinc-400">Within 1h</span>
                      </button>
                    )}

                  {actionMessage.senderId === currentUser.uid &&
                    isWithinOneHourWindow(actionMessage) && (
                      <button
                        type="button"
                        onClick={() => {
                          const target = actionMessage;
                          setActionMessage(null);
                          setConfirmDeleteMessage({ msg: target, mode: 'everyone' });
                        }}
                        className="w-full min-h-[44px] px-3.5 rounded-2xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 text-sm font-semibold flex items-center justify-between gap-3 cursor-pointer"
                      >
                        <span className="flex items-center gap-3">
                          <Trash2 className="w-4 h-4" />
                          <span>Delete for everyone</span>
                        </span>
                        <span className="text-[11px] text-rose-300/80">Within 1h</span>
                      </button>
                    )}
                </>
              )}

              <button
                type="button"
                onClick={() => {
                  const target = actionMessage;
                  setActionMessage(null);
                  setConfirmDeleteMessage({ msg: target, mode: 'me' });
                }}
                className="w-full min-h-[44px] px-3.5 rounded-2xl bg-[#1A1E2A] hover:bg-rose-500/15 text-rose-200 text-sm font-medium flex items-center gap-3 cursor-pointer"
              >
                <Trash2 className="w-4 h-4 text-rose-300" />
                <span>Delete for me</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reaction Inspector Sheet */}
      {reactionInspectorMsg &&
        (() => {
          const liveMsg =
            messages.find((m) => m.id === reactionInspectorMsg.id) || reactionInspectorMsg;
          const entries = (Object.entries(liveMsg.reactions || {}) as Array<[string, string]>).filter(
            ([uid, emo]) => Boolean(uid) && typeof emo === 'string' && emo.trim().length > 0
          );
          return (
            <div
              onClick={() => setReactionInspectorMsg(null)}
              className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="w-full sm:max-w-sm bg-[#141720] border border-white/12 rounded-t-3xl sm:rounded-3xl p-4 space-y-3 shadow-2xl"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="font-display text-base font-bold text-white">
                      Reactions ({entries.length})
                    </h3>
                    <p className="text-xs text-zinc-400 truncate max-w-[240px]">
                      {summarizeMessage(liveMsg)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setReactionInspectorMsg(null)}
                    aria-label="Close reactions"
                    className="w-8 h-8 rounded-full bg-[#1F2331] text-zinc-300 hover:text-white flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="space-y-1.5 max-h-56 overflow-y-auto">
                  {entries.length === 0 ? (
                    <p className="text-xs text-zinc-400 text-center py-4">
                      No reactions yet. Pick one below!
                    </p>
                  ) : (
                    entries.map(([uid, emo]) => {
                      const isMe = uid === currentUser.uid;
                      const profile = isMe
                        ? currentUser
                        : peerProfile || allKnownProfiles.get(uid) || null;
                      const name = isMe ? 'You' : profile?.displayName || 'Friend';
                      return (
                        <button
                          key={uid}
                          type="button"
                          disabled={!isMe}
                          onClick={() => {
                            if (!isMe) return;
                            void toggleMessageReaction(liveMsg, emo);
                            setReactionInspectorMsg(null);
                          }}
                          className={`w-full px-3 py-2 rounded-2xl bg-[#1A1E2A] flex items-center justify-between gap-3 text-left ${
                            isMe
                              ? 'hover:bg-[#232838] cursor-pointer'
                              : 'cursor-default opacity-90'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            {profile?.photoUrl ? (
                              <img
                                src={profile.photoUrl}
                                alt={name}
                                className="w-8 h-8 rounded-full object-cover shrink-0"
                              />
                            ) : (
                              <div className="w-8 h-8 rounded-full bg-violet-600/30 text-violet-200 text-xs font-bold flex items-center justify-center shrink-0">
                                {name.slice(0, 1).toUpperCase()}
                              </div>
                            )}
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-white truncate">{name}</p>
                              {isMe && (
                                <p className="text-[11px] text-zinc-400">Tap to remove</p>
                              )}
                            </div>
                          </div>
                          <span className="text-xl leading-none shrink-0">{emo}</span>
                        </button>
                      );
                    })
                  )}
                </div>

                {!liveMsg.deletedForEveryone && !parseCallEvent(liveMsg.callEvent) && (
                  <div className="flex items-center justify-between gap-1 px-2 py-1.5 rounded-full bg-[#1B1F2C] border border-white/10">
                    {QUICK_MESSAGE_REACTIONS.map((emoji) => {
                      const isSelected = liveMsg.reactions?.[currentUser.uid] === emoji;
                      return (
                        <button
                          key={emoji}
                          type="button"
                          onClick={() => {
                            void toggleMessageReaction(liveMsg, emoji);
                            setReactionInspectorMsg(null);
                          }}
                          aria-label={`React with ${emoji}`}
                          className={`w-9 h-9 rounded-full text-xl flex items-center justify-center cursor-pointer transition-transform hover:scale-115 active:scale-95 ${
                            isSelected
                              ? 'bg-violet-500/30 ring-1 ring-violet-400 scale-105'
                              : 'hover:bg-white/10'
                          }`}
                        >
                          {emoji}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          );
        })()}

      {/* Forward Message Picker Modal */}
      {forwardingMessage && (
        <div
          onClick={() => setForwardingMessage(null)}
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md bg-[#141720] border border-white/12 rounded-t-3xl sm:rounded-3xl p-5 space-y-4 max-h-[80dvh] flex flex-col shadow-2xl"
          >
            <div className="flex items-center justify-between shrink-0">
              <div>
                <h3 className="font-display text-lg font-bold text-white">Forward Message</h3>
                <p className="text-xs text-zinc-400 truncate max-w-[260px]">
                  {summarizeMessage(forwardingMessage)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setForwardingMessage(null)}
                aria-label="Close forward picker"
                className="w-9 h-9 rounded-full bg-[#1F2331] text-zinc-300 hover:text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto space-y-2 pr-0.5">
              {(() => {
                const seen = new Set<string>();
                const targets: PublicProfile[] = [];
                for (const f of friendsProfiles) {
                  if (!seen.has(f.uid) && f.uid !== currentUser.uid) {
                    seen.add(f.uid);
                    targets.push(f);
                  }
                }
                for (const c of conversations) {
                  const otherUid = c.participants.find((id) => id !== currentUser.uid);
                  if (!otherUid || seen.has(otherUid)) continue;
                  const p = allKnownProfiles.get(otherUid);
                  if (p) {
                    seen.add(otherUid);
                    targets.push(p);
                  }
                }
                if (targets.length === 0) {
                  return (
                    <p className="text-xs text-zinc-400 text-center py-8">
                      Add friends or start a conversation first to forward messages.
                    </p>
                  );
                }
                return targets.map((friend) => (
                  <button
                    key={friend.uid}
                    type="button"
                    disabled={forwardingToUid !== null}
                    onClick={() => void handleForwardToUser(friend)}
                    className="w-full p-2.5 rounded-2xl bg-[#1A1E2A] hover:bg-[#232838] flex items-center justify-between gap-3 cursor-pointer disabled:opacity-50"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <img
                        src={friend.photoUrl}
                        alt={friend.displayName}
                        referrerPolicy="no-referrer"
                        className="w-10 h-10 rounded-full object-cover shrink-0"
                      />
                      <div className="min-w-0 text-left">
                        <p className="text-sm font-bold text-white truncate">
                          {friend.displayName}
                        </p>
                        <p className="text-xs text-zinc-400 truncate">@{friend.username}</p>
                      </div>
                    </div>
                    <span className="px-3 py-1.5 rounded-full bg-violet-600 text-white text-xs font-semibold flex items-center gap-1 shrink-0">
                      <Forward className="w-3.5 h-3.5" />
                      <span>{forwardingToUid === friend.uid ? 'Sending...' : 'Send'}</span>
                    </span>
                  </button>
                ));
              })()}
            </div>
          </div>
        </div>
      )}

      {/* Delete Message Confirmation Modal */}
      {confirmDeleteMessage && (
        <div
          onClick={() => {
            if (!deletingMessage) setConfirmDeleteMessage(null);
          }}
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-sm bg-[#141720] border border-white/12 rounded-t-3xl sm:rounded-3xl p-5 space-y-4 shadow-2xl"
          >
            <div className="space-y-1.5">
              <h3 className="font-display text-lg font-bold text-white">
                {confirmDeleteMessage.mode === 'everyone'
                  ? 'Delete for everyone?'
                  : 'Delete message for you?'}
              </h3>
              <p className="text-xs text-zinc-400 leading-relaxed">
                {confirmDeleteMessage.mode === 'everyone'
                  ? 'This message will be deleted for everyone in this conversation.'
                  : 'This message will be removed from your view only.'}
              </p>
              <div className="px-3 py-2 rounded-xl bg-[#1B1F2C] border border-white/[0.06] text-xs text-zinc-200 truncate">
                {summarizeMessage(confirmDeleteMessage.msg)}
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deletingMessage}
                onClick={() => setConfirmDeleteMessage(null)}
                className="min-h-[40px] px-4 rounded-xl bg-[#1E222E] hover:bg-[#272C3B] text-zinc-200 text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingMessage}
                onClick={async () => {
                  const target = confirmDeleteMessage;
                  setDeletingMessage(true);
                  try {
                    if (target.mode === 'everyone') {
                      await handleDeleteForEveryone(target.msg);
                    } else {
                      await handleDeleteForMe(target.msg);
                    }
                    setConfirmDeleteMessage(null);
                  } finally {
                    setDeletingMessage(false);
                  }
                }}
                className="min-h-[40px] px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {deletingMessage
                  ? 'Deleting...'
                  : confirmDeleteMessage.mode === 'everyone'
                    ? 'Delete for everyone'
                    : 'Delete for me'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Conversation Long-Press Action Sheet */}
      {convoActionMenu && (
        <div
          onClick={() => setConvoActionMenu(null)}
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-xs bg-[#141720] border border-white/12 rounded-t-3xl sm:rounded-3xl p-4 space-y-2 shadow-2xl"
          >
            {(() => {
              const targetUid =
                convoActionMenu.participants.find((id) => id !== currentUser.uid) || '';
              const targetProfile = allKnownProfiles.get(targetUid);
              return (
                <div className="flex items-center gap-3 px-2 py-1.5 border-b border-white/[0.08]">
                  <div className="w-10 h-10 rounded-full overflow-hidden bg-[#1D202A] shrink-0">
                    {targetProfile?.photoUrl && (
                      <img
                        src={targetProfile.photoUrl}
                        alt={targetProfile.displayName}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-white truncate">
                      {targetProfile?.displayName || 'Friend'}
                    </p>
                    <p className="text-[11px] text-zinc-400 truncate">
                      {convoActionMenu.lastMessage || 'Conversation'}
                    </p>
                  </div>
                </div>
              );
            })()}

            <button
              type="button"
              onClick={() => {
                const target = convoActionMenu;
                setConvoActionMenu(null);
                setConfirmDeleteConvo(target);
              }}
              className="w-full min-h-[44px] px-3.5 rounded-2xl bg-rose-500/12 hover:bg-rose-500/20 text-rose-300 text-sm font-semibold flex items-center gap-3 cursor-pointer"
            >
              <Trash2 className="w-4 h-4 shrink-0" />
              <span>Delete conversation</span>
            </button>

            <button
              type="button"
              onClick={() => setConvoActionMenu(null)}
              className="w-full min-h-[44px] px-3.5 rounded-2xl bg-[#1E222E] hover:bg-[#272C3B] text-zinc-200 text-sm font-semibold cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Delete Conversation Confirmation Modal */}
      {confirmDeleteConvo && (
        <div
          onClick={() => {
            if (!deletingConvo) setConfirmDeleteConvo(null);
          }}
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-sm bg-[#141720] border border-white/12 rounded-t-3xl sm:rounded-3xl p-5 space-y-4 shadow-2xl"
          >
            <div className="space-y-1.5">
              <h3 className="font-display text-lg font-bold text-white">Delete conversation?</h3>
              <p className="text-xs text-zinc-400 leading-relaxed">
                This will remove the chat thread with{' '}
                <span className="font-semibold text-zinc-200">
                  {allKnownProfiles.get(
                    confirmDeleteConvo.participants.find((id) => id !== currentUser.uid) || ''
                  )?.displayName || 'this friend'}
                </span>{' '}
                from your inbox.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deletingConvo}
                onClick={() => setConfirmDeleteConvo(null)}
                className="h-9 px-4 rounded-xl bg-[#1E222E] hover:bg-[#272C3B] text-zinc-200 text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingConvo}
                onClick={() => void handleDeleteConversation(confirmDeleteConvo)}
                className="h-9 px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {deletingConvo ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Full Profile View Modal */}
      {peerProfileOpen && peerProfile && (
        <FullProfileModal
          profile={peerProfile}
          isOnline={isPeerOnline}
          lastSeenMs={peerLastSeenMs}
          messageAccessGrant={getMessageAccessGrant?.(peerProfile.uid) || null}
          onAskMessageAccess={onAskMessageAccess}
          onOpenSharedMessages={onOpenSharedMessages}
          onClose={() => setPeerProfileOpen(false)}
          onStartDirectCall={onStartDirectCall}
          onReportProfile={
            onReportConversation && selectedConvo && peerUid
              ? (reason) =>
                  onReportConversation(
                    peerUid,
                    selectedConvo.id,
                    `Profile report from DM with ${peerProfile.displayName}`,
                    reason
                  )
              : undefined
          }
        />
      )}

      {/* WhatsApp Sticker Tap Quick Sheet */}
      {stickerSheetMsg && !stickerSheetMsg.deletedForEveryone && (
        <div
          onClick={() => setStickerSheetMsg(null)}
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-sm bg-[#141720] border border-white/12 rounded-t-3xl sm:rounded-3xl p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center gap-3.5">
              <div className="w-16 h-16 rounded-2xl bg-white/[0.04] border border-white/10 p-1.5 flex items-center justify-center shrink-0">
                <img
                  src={stickerSheetMsg.mediaUrl}
                  alt={stickerSheetMsg.stickerName || 'Sticker'}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain"
                />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-white truncate">
                  {stickerSheetMsg.stickerName || 'Sticker'}
                </p>
                <p className="text-xs text-zinc-400">
                  {describeStickerSound(stickerSheetMsg.stickerAudioUrl)
                    ? `Sound: ${describeStickerSound(stickerSheetMsg.stickerAudioUrl)}`
                    : 'Silent sticker'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStickerSheetMsg(null)}
                aria-label="Close sticker details"
                className="w-8 h-8 rounded-full bg-[#1E2230] text-zinc-300 hover:text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {(() => {
              const matchedFav = userStickers.find(
                (s) => s.imageUrl === stickerSheetMsg.mediaUrl
              );
              const isFav = Boolean(matchedFav?.isFavorite);
              return (
                <div className="space-y-2">
                  {stickerSheetMsg.stickerAudioUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        setPlayingSoundMsgId(stickerSheetMsg.id);
                        void playStickerSound(stickerSheetMsg.stickerAudioUrl, () => {
                          setPlayingSoundMsgId((cur) =>
                            cur === stickerSheetMsg.id ? null : cur
                          );
                        });
                      }}
                      className="w-full min-h-[44px] px-3.5 rounded-2xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 text-sm font-semibold flex items-center gap-3 cursor-pointer"
                    >
                      <Volume2 className="w-4 h-4" />
                      <span>Play Sticker Sound</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      const target = stickerSheetMsg;
                      setStickerSheetMsg(null);
                      void handleToggleFavoriteSticker({
                        id: matchedFav?.id,
                        name: target.stickerName || 'Sticker',
                        packName: matchedFav?.packName || 'Saved Favorites',
                        imageUrl: target.mediaUrl,
                        audioUrl: target.stickerAudioUrl || '',
                      });
                    }}
                    className="w-full min-h-[44px] px-3.5 rounded-2xl bg-[#1A1E2A] hover:bg-[#232838] text-white text-sm font-medium flex items-center gap-3 cursor-pointer"
                  >
                    <Star
                      className={`w-4 h-4 ${
                        isFav ? 'text-amber-400 fill-current' : 'text-amber-300'
                      }`}
                    />
                    <span>{isFav ? 'Remove from Favorites' : 'Add to Favorites'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const target = stickerSheetMsg;
                      setStickerSheetMsg(null);
                      setStickerStudioTarget({
                        ...(matchedFav || {}),
                        name: target.stickerName || 'Custom Sticker',
                        packName: matchedFav?.packName || 'My Stickers',
                        imageUrl: target.mediaUrl,
                        audioUrl: target.stickerAudioUrl || '',
                      });
                    }}
                    className="w-full min-h-[44px] px-3.5 rounded-2xl bg-[#1A1E2A] hover:bg-[#232838] text-white text-sm font-medium flex items-center gap-3 cursor-pointer"
                  >
                    <Pencil className="w-4 h-4 text-violet-300" />
                    <span>Edit / Remix in Studio</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const target = stickerSheetMsg;
                      setStickerSheetMsg(null);
                      setActionMessage(target);
                    }}
                    className="w-full min-h-[44px] px-3.5 rounded-2xl bg-[#1A1E2A] hover:bg-[#232838] text-zinc-300 text-sm font-medium flex items-center gap-3 cursor-pointer"
                  >
                    <MoreHorizontal className="w-4 h-4 text-zinc-400" />
                    <span>Reply, Forward & Delete Options</span>
                  </button>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Custom Sticker Creation & Remix Studio */}
      {stickerStudioTarget !== undefined && (
        <StickerStudioModal
          initialSticker={stickerStudioTarget}
          canSendToChat={Boolean(selectedConvo)}
          onSave={handleSaveStudioSticker}
          onClose={() => setStickerStudioTarget(undefined)}
        />
      )}

      {/* WhatsApp .wastickers / Image Sticker Pack Importer */}
      {stickerImportOpen && (
        <StickerImportModal
          onImportStickers={handleImportStickers}
          onClose={() => setStickerImportOpen(false)}
        />
      )}

      {/* Full-Screen Photo Lightbox */}
      {lightboxImageUrl && (
        <div
          onClick={() => setLightboxImageUrl(null)}
          className="fixed inset-0 z-[70] bg-black/92 backdrop-blur-md flex items-center justify-center p-4"
        >
          <button
            type="button"
            onClick={() => setLightboxImageUrl(null)}
            aria-label="Close photo"
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={lightboxImageUrl}
            alt="Full size photo"
            referrerPolicy="no-referrer"
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-[88dvh] rounded-2xl object-contain shadow-2xl"
          />
        </div>
      )}
    </div>
  );
};
