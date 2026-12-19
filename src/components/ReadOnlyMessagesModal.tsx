import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCheck,
  Eye,
  Forward,
  Lock,
  MessageCircle,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  Search,
  ShieldAlert,
  Video,
  Volume2,
  X,
} from 'lucide-react';
import { collection, doc, getDoc, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { renderTextWithLinks } from '../lib/linkify';
import { formatCompactLastSeen, getTimestampMs, resolveLastSeenMs } from '../lib/presence';
import { playStickerSound, stopStickerSound } from '../lib/stickers';
import {
  ConversationRecord,
  MessageAccessGrantRecord,
  MessageRecord,
  PublicProfile,
} from '../types';
import { PresenceBadge } from './PresenceStatus';
import {
  formatVoiceClock,
  isAudioMediaUrl,
  VoiceMessagePlayer,
} from './VoiceMessagePlayer';

interface ReadOnlyMessagesModalProps {
  currentUser: PublicProfile;
  grant: MessageAccessGrantRecord;
  ownerProfile: PublicProfile | null;
  allKnownProfiles: Map<string, PublicProfile>;
  onlineUids: string[];
  lastSeenByUid?: Record<string, number>;
  onClose: () => void;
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
  return '';
}

function formatConvoAge(ts: unknown): string {
  if (!ts || typeof ts !== 'object') return '';
  const maybeSeconds = (ts as { seconds?: number }).seconds;
  if (!maybeSeconds) return '';
  const diffMin = Math.max(0, Math.floor((Date.now() - maybeSeconds * 1000) / 60000));
  if (diffMin < 1) return 'Now';
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  return `${Math.floor(diffHr / 24)}d`;
}

export const ReadOnlyMessagesModal: React.FC<ReadOnlyMessagesModalProps> = ({
  grant,
  ownerProfile,
  allKnownProfiles,
  onlineUids,
  lastSeenByUid,
  onClose,
}) => {
  const ownerUid = grant.ownerUid;
  const ownerName = ownerProfile?.displayName || 'Account';

  const [conversations, setConversations] = useState<ConversationRecord[]>([]);
  const [selectedConvoId, setSelectedConvoId] = useState<string | null>(null);
  const [messages, setMessages] = useState<MessageRecord[]>([]);
  const [searchText, setSearchText] = useState('');
  const [loadingConvos, setLoadingConvos] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [accessLostError, setAccessLostError] = useState<string | null>(null);
  const [extraProfiles, setExtraProfiles] = useState<Record<string, PublicProfile>>({});
  const fetchedPeersRef = useRef<Set<string>>(new Set());
  const [playingSoundMsgId, setPlayingSoundMsgId] = useState<string | null>(null);
  const [lightboxImageUrl, setLightboxImageUrl] = useState<string | null>(null);
  const [reactionInspectorMsg, setReactionInspectorMsg] = useState<MessageRecord | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    return () => {
      stopStickerSound();
    };
  }, []);

  // Subscribe to owner's conversations in read-only mode
  useEffect(() => {
    if (grant.status !== 'granted') {
      setAccessLostError(`Access to ${ownerName}'s messages has been revoked.`);
      setConversations([]);
      setLoadingConvos(false);
      return;
    }

    setLoadingConvos(true);
    setAccessLostError(null);
    const q = query(
      collection(db, 'conversations'),
      where('participants', 'array-contains-any', [ownerUid])
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<ConversationRecord, 'id'>),
          }))
          .sort((a, b) => {
            const aSec = (a.updatedAt as { seconds?: number } | null)?.seconds ?? 0;
            const bSec = (b.updatedAt as { seconds?: number } | null)?.seconds ?? 0;
            return bSec - aSec;
          });
        setConversations(list);
        setLoadingConvos(false);
      },
      () => {
        setAccessLostError(`Unable to view ${ownerName}'s messages (access may have been revoked).`);
        setLoadingConvos(false);
      }
    );

    return () => unsub();
  }, [ownerUid, ownerName, grant.status]);

  // Hydrate peer profiles from owner's conversations
  useEffect(() => {
    const needed = new Set<string>();
    for (const c of conversations) {
      for (const uid of c.participants) {
        if (
          uid &&
          !allKnownProfiles.has(uid) &&
          !extraProfiles[uid] &&
          !fetchedPeersRef.current.has(uid)
        ) {
          needed.add(uid);
        }
      }
    }
    if (needed.size === 0) return;
    needed.forEach((uid) => fetchedPeersRef.current.add(uid));

    let cancelled = false;
    void Promise.all(
      Array.from(needed)
        .slice(0, 30)
        .map(async (uid) => {
          try {
            const snap = await getDoc(doc(db, 'publicProfiles', uid));
            if (snap.exists() && !cancelled) {
              setExtraProfiles((prev) => ({
                ...prev,
                [uid]: snap.data() as PublicProfile,
              }));
            }
          } catch {
            fetchedPeersRef.current.delete(uid);
          }
        })
    );

    return () => {
      cancelled = true;
    };
  }, [conversations, allKnownProfiles, extraProfiles]);

  const resolveProfile = (uid: string): PublicProfile | null => {
    return allKnownProfiles.get(uid) || extraProfiles[uid] || null;
  };

  const visibleConversations = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return conversations.filter((c) => {
      if ((c.hiddenForUids || []).includes(ownerUid)) return false;
      if (!q) return true;
      const otherUid = c.participants.find((id) => id !== ownerUid) || '';
      const other = resolveProfile(otherUid);
      return (
        (other?.displayName || '').toLowerCase().includes(q) ||
        (other?.username || '').toLowerCase().includes(q) ||
        (c.lastMessage || '').toLowerCase().includes(q)
      );
    });
  }, [conversations, ownerUid, searchText, allKnownProfiles, extraProfiles]);

  const selectedConvo =
    visibleConversations.find((c) => c.id === selectedConvoId) || null;

  const peerUid = selectedConvo?.participants.find((id) => id !== ownerUid) || null;
  const peerProfile = peerUid ? resolveProfile(peerUid) : null;

  // Subscribe to messages for the selected conversation (strictly read-only, zero mutations)
  useEffect(() => {
    setMessages([]);
    stopStickerSound();
    setPlayingSoundMsgId(null);
    setReactionInspectorMsg(null);
    setLightboxImageUrl(null);

    if (!selectedConvo || grant.status !== 'granted') {
      setLoadingMessages(false);
      return;
    }

    setLoadingMessages(true);
    const unsub = onSnapshot(
      collection(db, 'conversations', selectedConvo.id, 'messages'),
      (snap) => {
        const list = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<MessageRecord, 'id'>),
          }))
          .sort((a, b) => {
            const aMs =
              typeof a.clientSentAt === 'number' && Number.isFinite(a.clientSentAt)
                ? a.clientSentAt
                : (getTimestampMs(a.createdAt) ?? Number.MAX_SAFE_INTEGER);
            const bMs =
              typeof b.clientSentAt === 'number' && Number.isFinite(b.clientSentAt)
                ? b.clientSentAt
                : (getTimestampMs(b.createdAt) ?? Number.MAX_SAFE_INTEGER);
            return aMs - bMs;
          });
        setMessages(list);
        setLoadingMessages(false);
      },
      () => {
        setAccessLostError(`Access to ${ownerName}'s messages was revoked.`);
        setLoadingMessages(false);
      }
    );

    return () => unsub();
  }, [selectedConvo?.id, grant.status, ownerName]);

  const visibleMessages = useMemo(() => {
    const clearedMs = selectedConvo?.clearedAtByUid?.[ownerUid]
      ? getTimestampMs(selectedConvo.clearedAtByUid[ownerUid])
      : null;

    return messages.filter((msg) => {
      if ((msg.hiddenForUids || []).includes(ownerUid)) return false;
      if (clearedMs) {
        const createdMs = getTimestampMs(msg.createdAt);
        if (createdMs && createdMs <= clearedMs) return false;
      }
      return true;
    });
  }, [messages, selectedConvo, ownerUid]);

  return (
    <div className="fixed inset-0 z-50 bg-[#0B0C10] text-zinc-100 flex flex-col overflow-hidden">
      {/* Top Banner */}
      <header className="h-14 px-3 sm:px-5 border-b border-emerald-400/20 bg-[#121620] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => {
              if (selectedConvo) {
                setSelectedConvoId(null);
              } else {
                onClose();
              }
            }}
            aria-label={selectedConvo ? 'Back to shared conversations' : 'Exit read-only view'}
            className="w-9 h-9 rounded-full bg-[#1C2130] hover:bg-[#252B3E] text-white flex items-center justify-center cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>

          {ownerProfile?.photoUrl && (
            <img
              src={ownerProfile.photoUrl}
              alt={ownerName}
              referrerPolicy="no-referrer"
              className="w-8 h-8 rounded-full object-cover shrink-0 border border-emerald-400/40"
            />
          )}

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <p className="text-sm font-bold text-white truncate">
                {ownerName}&apos;s Messages
              </p>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/35 text-emerald-200 text-[10px] font-bold shrink-0">
                <Eye className="w-3 h-3" />
                <span>Read-Only</span>
              </span>
            </div>
            <p className="text-[11px] text-zinc-400 truncate">
              Viewing with permission · Replies &amp; changes disabled
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="min-h-[34px] px-3.5 rounded-full bg-[#1E2332] hover:bg-[#282E42] text-zinc-100 text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
        >
          <X className="w-3.5 h-3.5" />
          <span>Done</span>
        </button>
      </header>

      {accessLostError ? (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-rose-500/15 border border-rose-400/30 text-rose-300 flex items-center justify-center">
            <ShieldAlert className="w-7 h-7" />
          </div>
          <div className="space-y-1 max-w-sm">
            <h3 className="font-display text-lg font-bold text-white">Access Unavailable</h3>
            <p className="text-xs text-zinc-400">{accessLostError}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2.5 rounded-full bg-white text-zinc-950 text-xs font-bold cursor-pointer"
          >
            Back to Messages
          </button>
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row max-w-6xl w-full mx-auto overflow-hidden">
          {/* Left: Owner's Conversations List */}
          <div
            className={`lg:w-[360px] lg:shrink-0 lg:border-r lg:border-white/[0.06] overflow-y-auto px-4 py-4 space-y-4 ${
              selectedConvo ? 'hidden lg:block' : 'block flex-1 min-h-0'
            }`}
          >
            <div className="relative">
              <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder={`Search ${ownerName}'s chats...`}
                className="w-full h-10 pl-10 pr-4 rounded-full bg-[#161923] border border-white/10 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-violet-400"
              />
            </div>

            {loadingConvos ? (
              <div className="py-12 text-center text-xs text-zinc-400">
                Loading conversations...
              </div>
            ) : visibleConversations.length === 0 ? (
              <div className="rounded-3xl bg-[#14161E] border border-white/[0.07] p-6 text-center space-y-2">
                <MessageCircle className="w-7 h-7 text-zinc-400 mx-auto" />
                <p className="text-sm font-semibold text-white">No conversations found</p>
                <p className="text-xs text-zinc-400">
                  {ownerName} doesn&apos;t have any visible conversations yet.
                </p>
              </div>
            ) : (
              <div className="space-y-1.5">
                {visibleConversations.map((convo) => {
                  const otherUid =
                    convo.participants.find((id) => id !== ownerUid) || '';
                  const other = resolveProfile(otherUid);
                  const isSelected = selectedConvo?.id === convo.id;
                  const isLastByOwner = convo.lastSenderId === ownerUid;
                  const convoClearedMs = convo.clearedAtByUid?.[ownerUid]
                    ? getTimestampMs(convo.clearedAtByUid[ownerUid])
                    : null;
                  const convoUpdatedMs = getTimestampMs(convo.updatedAt);
                  const hasAfterClear =
                    !convoClearedMs || !convoUpdatedMs || convoUpdatedMs > convoClearedMs;
                  const isOtherOnline = onlineUids.includes(otherUid);
                  const otherLastSeen = !isOtherOnline
                    ? formatCompactLastSeen(
                        resolveLastSeenMs(otherUid, lastSeenByUid, other),
                        nowMs
                      )
                    : null;

                  return (
                    <button
                      key={convo.id}
                      type="button"
                      onClick={() => setSelectedConvoId(convo.id)}
                      className={`w-full min-h-[64px] p-2.5 rounded-2xl flex items-center gap-3 text-left cursor-pointer transition-colors ${
                        isSelected ? 'bg-[#1D2130]' : 'hover:bg-[#151823]'
                      }`}
                    >
                      <div className="w-12 h-12 rounded-full overflow-hidden bg-[#1D202A] shrink-0">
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
                          <span className="text-sm font-bold text-white truncate">
                            {other?.displayName || 'Friend'}
                          </span>
                          <PresenceBadge
                            online={isOtherOnline}
                            lastSeenLabel={otherLastSeen}
                          />
                        </div>
                        <div className="flex items-center gap-1 text-xs text-zinc-400 truncate mt-0.5">
                          {isLastByOwner &&
                            hasAfterClear &&
                            (convo.lastMessageSeenAt ? (
                              <CheckCheck className="w-3.5 h-3.5 text-[#25D366] shrink-0" />
                            ) : convo.lastMessageDeliveredAt ? (
                              <CheckCheck className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                            ) : (
                              <Check className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                            ))}
                          <span className="truncate">
                            {hasAfterClear
                              ? `${convo.lastMessage} · ${formatConvoAge(convo.updatedAt)}`
                              : 'Cleared chat'}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right: Read-Only Message Thread */}
          <div
            className={`flex-1 min-h-0 flex flex-col bg-[#0E1016] overflow-hidden ${
              selectedConvo ? 'flex' : 'hidden lg:flex'
            }`}
          >
            {!selectedConvo ? (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
                <div className="w-14 h-14 rounded-2xl bg-[#181B24] flex items-center justify-center">
                  <Eye className="w-6 h-6 text-emerald-400" />
                </div>
                <h3 className="font-display text-xl font-bold text-white">
                  Select a chat to view
                </h3>
                <p className="text-sm text-zinc-400 max-w-sm">
                  Open any of {ownerName}&apos;s conversations on the left to read messages, view photos, and play audio clips in read-only mode.
                </p>
              </div>
            ) : (
              <>
                {/* Thread Header */}
                <div className="h-14 px-3 sm:px-4 border-b border-white/[0.06] flex items-center justify-between gap-2 bg-[#12141C] shrink-0">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => setSelectedConvoId(null)}
                      aria-label="Back to conversations"
                      className="lg:hidden w-9 h-9 rounded-full bg-[#1B1E28] hover:bg-[#242836] text-white flex items-center justify-center cursor-pointer shrink-0"
                    >
                      <ArrowLeft className="w-4 h-4" />
                    </button>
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
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-white truncate">
                        {peerProfile?.displayName || 'Friend'}
                      </p>
                      <p className="text-[11px] text-zinc-400 truncate">
                        Chat with {ownerName}
                      </p>
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-full bg-[#1A1E2B] border border-white/10 text-[10px] font-semibold text-zinc-300 flex items-center gap-1 shrink-0">
                    <Lock className="w-3 h-3 text-emerald-400" />
                    <span>View Only</span>
                  </span>
                </div>

                {/* Messages Scroll Area */}
                <div className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-4 py-4 space-y-2">
                  {loadingMessages ? (
                    <div className="py-12 text-center text-xs text-zinc-400">
                      Loading messages...
                    </div>
                  ) : visibleMessages.length === 0 ? (
                    <div className="py-12 text-center text-xs text-zinc-400">
                      No messages in this conversation.
                    </div>
                  ) : (
                    visibleMessages.map((msg) => {
                      const isOwnerSent = msg.senderId === ownerUid;
                      const isDeleted = Boolean(msg.deletedForEveryone);
                      const parsedCall = !isDeleted ? parseCallEvent(msg.callEvent) : null;
                      const alignRight = parsedCall
                        ? (parsedCall.callerUid || msg.senderId) === ownerUid
                        : isOwnerSent;
                      const hasText = Boolean(msg.text && msg.text.trim().length > 0);
                      const isAudio = Boolean(msg.mediaUrl && isAudioMediaUrl(msg.mediaUrl));
                      const isStickerMsg = Boolean(msg.isSticker && !isDeleted && msg.mediaUrl);
                      const reactionEntries =
                        !isDeleted && !parsedCall && msg.reactions
                          ? (Object.entries(msg.reactions) as Array<[string, string]>).filter(
                              ([uid, emo]) =>
                                Boolean(uid) && typeof emo === 'string' && emo.trim().length > 0
                            )
                          : [];

                      return (
                        <div
                          key={msg.id}
                          className={`flex flex-col ${
                            alignRight ? 'items-end' : 'items-start'
                          } ${reactionEntries.length > 0 ? 'mb-1.5' : ''}`}
                        >
                          {parsedCall ? (
                            <div
                              className={`min-w-[216px] max-w-[82%] rounded-2xl px-3.5 py-2.5 border flex items-center gap-2.5 ${
                                parsedCall.outcome === 'completed'
                                  ? 'bg-[#15211D] border-emerald-500/30 text-white'
                                  : 'bg-[#20161B] border-rose-500/30 text-white'
                              }`}
                            >
                              <div
                                className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                                  parsedCall.outcome === 'completed'
                                    ? 'bg-emerald-500/20 text-emerald-300'
                                    : 'bg-rose-500/20 text-rose-300'
                                }`}
                              >
                                {parsedCall.outcome !== 'completed' ? (
                                  <PhoneMissed className="w-4 h-4" />
                                ) : parsedCall.mode === 'video' ? (
                                  <Video className="w-4 h-4" />
                                ) : alignRight ? (
                                  <PhoneOutgoing className="w-4 h-4" />
                                ) : (
                                  <PhoneIncoming className="w-4 h-4" />
                                )}
                              </div>
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-white truncate">
                                  {parsedCall.outcome === 'completed'
                                    ? `${alignRight ? 'Outgoing' : 'Incoming'} ${parsedCall.mode} call`
                                    : `${parsedCall.mode === 'video' ? 'Video' : 'Voice'} call (${parsedCall.outcome})`}
                                </p>
                                <p className="text-[11px] text-zinc-300">
                                  {parsedCall.outcome === 'completed'
                                    ? formatVoiceClock(parsedCall.durationSec)
                                    : 'Call log'}
                                  {formatMessageClock(msg.createdAt, msg.clientSentAt)
                                    ? ` · ${formatMessageClock(msg.createdAt, msg.clientSentAt)}`
                                    : ''}
                                </p>
                              </div>
                            </div>
                          ) : isStickerMsg ? (
                            <div className="max-w-[82%] space-y-1">
                              {msg.isForwarded && (
                                <div className="flex items-center gap-1 text-[10px] italic text-zinc-400">
                                  <Forward className="w-3 h-3" />
                                  <span>Forwarded</span>
                                </div>
                              )}
                              <div className="relative inline-block">
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (msg.stickerAudioUrl) {
                                      if (playingSoundMsgId === msg.id) {
                                        stopStickerSound();
                                        setPlayingSoundMsgId(null);
                                      } else {
                                        setPlayingSoundMsgId(msg.id);
                                        void playStickerSound(msg.stickerAudioUrl, () => {
                                          setPlayingSoundMsgId((cur) =>
                                            cur === msg.id ? null : cur
                                          );
                                        });
                                      }
                                    } else {
                                      setLightboxImageUrl(msg.mediaUrl);
                                    }
                                  }}
                                  className="block rounded-2xl p-1 cursor-pointer"
                                >
                                  <img
                                    src={msg.mediaUrl}
                                    alt={msg.stickerName || 'Sticker'}
                                    referrerPolicy="no-referrer"
                                    className="w-36 h-36 object-contain"
                                  />
                                </button>
                                {msg.stickerAudioUrl && (
                                  <span className="absolute top-1 right-1 w-7 h-7 rounded-full bg-black/75 border border-emerald-400/40 text-emerald-300 flex items-center justify-center pointer-events-none">
                                    <Volume2 className="w-3.5 h-3.5" />
                                  </span>
                                )}
                                <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded-full bg-black/70 text-[10px] text-white">
                                  {formatMessageClock(msg.createdAt, msg.clientSentAt)}
                                </span>
                              </div>
                            </div>
                          ) : (
                            <div
                              className={`max-w-[82%] rounded-[18px] px-3 py-1.5 space-y-1 ${
                                isDeleted
                                  ? 'bg-[#161923] border border-white/10 text-zinc-400 italic'
                                  : isOwnerSent
                                    ? 'bg-gradient-to-br from-violet-600 to-indigo-600 text-white rounded-br-[5px]'
                                    : 'bg-[#191C26] border border-white/[0.06] text-zinc-100 rounded-bl-[5px]'
                              }`}
                            >
                              {!isDeleted && msg.isForwarded && (
                                <div className="flex items-center gap-1 text-[10px] font-semibold italic text-white/75">
                                  <Forward className="w-3 h-3" />
                                  <span>Forwarded</span>
                                </div>
                              )}
                              {!isDeleted && msg.replyPreview && (
                                <div className="px-2 py-0.5 rounded-lg border-l-2 border-white/50 bg-black/25 text-[11px] text-zinc-200 line-clamp-2">
                                  {msg.replyPreview}
                                </div>
                              )}

                              {isDeleted ? (
                                <p className="text-xs">This message was deleted</p>
                              ) : (
                                <>
                                  {msg.mediaUrl &&
                                    (isAudio ? (
                                      <VoiceMessagePlayer
                                        src={msg.mediaUrl}
                                        isMine={isOwnerSent}
                                      />
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => setLightboxImageUrl(msg.mediaUrl)}
                                        className="block cursor-zoom-in rounded-xl overflow-hidden"
                                        title="Tap to open full photo"
                                      >
                                        <img
                                          src={msg.mediaUrl}
                                          alt="Shared media"
                                          referrerPolicy="no-referrer"
                                          className="rounded-xl max-h-64 object-cover"
                                        />
                                      </button>
                                    ))}

                                  {hasText && (
                                    <div className="text-[13.5px] leading-[1.35] break-words after:content-[''] after:block after:clear-both">
                                      <span className="whitespace-pre-wrap">
                                        {renderTextWithLinks(
                                          msg.text,
                                          isOwnerSent
                                            ? 'underline underline-offset-2 text-sky-200 hover:text-white break-all'
                                            : 'underline underline-offset-2 text-sky-400 hover:text-sky-300 break-all'
                                        )}
                                      </span>
                                      <span className="float-right ml-2.5 mt-[3px] text-[10px] leading-none text-white/75">
                                        {msg.editedAt ? 'Edited · ' : ''}
                                        {formatMessageClock(msg.createdAt, msg.clientSentAt)}
                                      </span>
                                    </div>
                                  )}

                                  {!hasText && (
                                    <div className="text-[10px] text-right text-white/75">
                                      {formatMessageClock(msg.createdAt, msg.clientSentAt)}
                                    </div>
                                  )}
                                </>
                              )}
                            </div>
                          )}

                          {reactionEntries.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setReactionInspectorMsg(msg)}
                              className={`-mt-2 z-[2] ${
                                alignRight ? 'mr-2' : 'ml-2'
                              } inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#1C2130] border border-white/15 shadow-md text-[12px] leading-none cursor-pointer`}
                            >
                              {reactionEntries.map(([uid, emo]) => (
                                <span key={`${uid}_${emo}`}>{emo}</span>
                              ))}
                            </button>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Read-Only Footer */}
                <div className="px-4 py-3 border-t border-white/[0.06] bg-[#12141C] flex items-center justify-center gap-2 text-xs text-zinc-400 shrink-0">
                  <Lock className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span className="truncate">
                    Read-only mode — viewing {ownerName}&apos;s messages only
                  </span>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Photo Lightbox */}
      {lightboxImageUrl && (
        <div
          onClick={() => setLightboxImageUrl(null)}
          className="fixed inset-0 z-[60] bg-black/92 backdrop-blur-md flex items-center justify-center p-4"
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
            alt="Full size attachment"
            referrerPolicy="no-referrer"
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-[88dvh] rounded-2xl object-contain shadow-2xl"
          />
        </div>
      )}

      {/* Read-Only Reaction Inspector */}
      {reactionInspectorMsg && (
        <div
          onClick={() => setReactionInspectorMsg(null)}
          className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-sm bg-[#141720] border border-white/12 rounded-t-3xl sm:rounded-3xl p-4 space-y-3 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-white">Reactions</h3>
              <button
                type="button"
                onClick={() => setReactionInspectorMsg(null)}
                className="w-8 h-8 rounded-full bg-[#1F2331] text-zinc-300 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-1.5">
              {(Object.entries(reactionInspectorMsg.reactions || {}) as Array<[string, string]>).map(
                ([uid, emo]) => {
                  const p = resolveProfile(uid);
                  const displayName =
                    uid === ownerUid ? ownerName : p?.displayName || 'Friend';
                  return (
                    <div
                      key={uid}
                      className="px-3 py-2 rounded-2xl bg-[#1A1E2A] flex items-center justify-between gap-3"
                    >
                      <span className="text-sm font-semibold text-white truncate">
                        {displayName}
                      </span>
                      <span className="text-xl leading-none">{emo}</span>
                    </div>
                  );
                }
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
