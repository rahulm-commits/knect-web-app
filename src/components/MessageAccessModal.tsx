import React, { useMemo, useState } from 'react';
import {
  Check,
  Clock,
  Eye,
  KeyRound,
  Lock,
  Search,
  Send,
  ShieldCheck,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import {
  declineMessageAccess,
  grantMessageAccess,
  requestMessageAccess,
  revokeMessageAccess,
} from '../lib/messageAccess';
import { PresenceDot } from './PresenceStatus';
import { MessageAccessGrantRecord, PublicProfile } from '../types';

export type MessageAccessTab = 'shared' | 'manage' | 'ask';

interface MessageAccessModalProps {
  currentUser: PublicProfile;
  friendsProfiles: PublicProfile[];
  allKnownProfiles: Map<string, PublicProfile>;
  grantsReceived: MessageAccessGrantRecord[];
  grantsSent: MessageAccessGrantRecord[];
  onlineUids: string[];
  initialTab?: MessageAccessTab;
  onOpenSharedMessages: (grant: MessageAccessGrantRecord) => void;
  onClose: () => void;
}

function formatGrantDate(ts: unknown): string {
  if (!ts || typeof ts !== 'object') return '';
  const typed = ts as { toMillis?: () => number; seconds?: number };
  const ms =
    typeof typed.toMillis === 'function'
      ? typed.toMillis()
      : typeof typed.seconds === 'number'
        ? typed.seconds * 1000
        : null;
  if (!ms) return '';
  return new Date(ms).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export const MessageAccessModal: React.FC<MessageAccessModalProps> = ({
  currentUser,
  friendsProfiles,
  allKnownProfiles,
  grantsReceived,
  grantsSent,
  onlineUids,
  initialTab,
  onOpenSharedMessages,
  onClose,
}) => {
  const incomingPending = useMemo(
    () => grantsReceived.filter((g) => g.status === 'pending'),
    [grantsReceived]
  );
  const grantedToOthers = useMemo(
    () => grantsReceived.filter((g) => g.status === 'granted'),
    [grantsReceived]
  );
  const pastReceived = useMemo(
    () =>
      grantsReceived.filter((g) => g.status === 'revoked' || g.status === 'declined'),
    [grantsReceived]
  );

  const sharedWithMe = useMemo(
    () => grantsSent.filter((g) => g.status === 'granted'),
    [grantsSent]
  );
  const myRequests = useMemo(
    () => grantsSent.filter((g) => g.status !== 'granted'),
    [grantsSent]
  );

  const defaultTab: MessageAccessTab =
    initialTab ||
    (incomingPending.length > 0
      ? 'manage'
      : sharedWithMe.length > 0
        ? 'shared'
        : 'ask');

  const [tab, setTab] = useState<MessageAccessTab>(defaultTab);
  const [searchQuery, setSearchQuery] = useState('');
  const [noteDraftByUid, setNoteDraftByUid] = useState<Record<string, string>>({});
  const [askingUid, setAskingUid] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const flashNotice = (msg: string) => {
    setStatusMsg(msg);
    setTimeout(() => {
      setStatusMsg((cur) => (cur === msg ? null : cur));
    }, 3000);
  };

  const sentByOwnerUid = useMemo(() => {
    const map = new Map<string, MessageAccessGrantRecord>();
    for (const g of grantsSent) {
      map.set(g.ownerUid, g);
    }
    return map;
  }, [grantsSent]);

  const receivedByViewerUid = useMemo(() => {
    const map = new Map<string, MessageAccessGrantRecord>();
    for (const g of grantsReceived) {
      map.set(g.viewerUid, g);
    }
    return map;
  }, [grantsReceived]);

  const directGrantCandidates = useMemo(() => {
    return friendsProfiles.filter((f) => {
      if (f.uid === currentUser.uid || f.isStarter) return false;
      const existing = receivedByViewerUid.get(f.uid);
      return !existing || existing.status !== 'granted';
    });
  }, [friendsProfiles, currentUser.uid, receivedByViewerUid]);

  const askCandidates = useMemo(() => {
    const friendSet = new Set(friendsProfiles.map((f) => f.uid));
    const list: PublicProfile[] = [];
    const seen = new Set<string>([currentUser.uid]);
    for (const f of friendsProfiles) {
      if (!f.isStarter && !seen.has(f.uid)) {
        seen.add(f.uid);
        list.push(f);
      }
    }
    for (const p of allKnownProfiles.values()) {
      if (!p.isStarter && !seen.has(p.uid)) {
        seen.add(p.uid);
        list.push(p);
      }
    }
    const q = searchQuery.trim().toLowerCase();
    const filtered = q
      ? list.filter(
          (p) =>
            p.displayName.toLowerCase().includes(q) ||
            p.username.toLowerCase().includes(q)
        )
      : list;
    return filtered.sort((a, b) => {
      const aFriend = friendSet.has(a.uid) ? 0 : 1;
      const bFriend = friendSet.has(b.uid) ? 0 : 1;
      if (aFriend !== bFriend) return aFriend - bFriend;
      return a.displayName.localeCompare(b.displayName);
    });
  }, [friendsProfiles, allKnownProfiles, currentUser.uid, searchQuery]);

  const runAction = async (key: string, fn: () => Promise<void>, successText: string) => {
    if (busyKey) return;
    setBusyKey(key);
    setErrorMsg(null);
    try {
      await fn();
      flashNotice(successText);
    } catch {
      setErrorMsg('Could not update message access. Please try again.');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-lg max-h-[88dvh] bg-[#13151C] border border-white/12 rounded-t-3xl sm:rounded-3xl flex flex-col overflow-hidden shadow-2xl"
      >
        {/* Modal Header */}
        <div className="px-5 pt-5 pb-4 border-b border-white/[0.08] space-y-3 shrink-0">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 rounded-2xl bg-violet-600/20 border border-violet-400/35 text-violet-300 flex items-center justify-center shrink-0">
                <KeyRound className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h2 className="font-display text-lg font-bold text-white leading-tight">
                  Message Access
                </h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Read-only access with permission · Revoke anytime
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close message access"
              className="w-9 h-9 rounded-full bg-[#1C1F2B] hover:bg-[#262A3A] text-zinc-300 hover:text-white flex items-center justify-center cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="px-3 py-2 rounded-2xl bg-[#181B25] border border-white/[0.06] flex items-center gap-2 text-[11px] text-zinc-300">
            <Lock className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span>
              Approved viewers can open and view messages only — replying, reacting, editing, or deleting is blocked.
            </span>
          </div>

          {/* Tabs */}
          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-2xl bg-[#191C26] border border-white/[0.06]">
            <button
              type="button"
              onClick={() => setTab('shared')}
              className={`min-h-[38px] px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                tab === 'shared'
                  ? 'bg-white text-zinc-950'
                  : 'text-zinc-300 hover:text-white'
              }`}
            >
              <Eye className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Shared</span>
              {sharedWithMe.length > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold leading-none ${
                    tab === 'shared'
                      ? 'bg-zinc-900 text-white'
                      : 'bg-emerald-500/25 text-emerald-300'
                  }`}
                >
                  {sharedWithMe.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setTab('manage')}
              className={`min-h-[38px] px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                tab === 'manage'
                  ? 'bg-white text-zinc-950'
                  : 'text-zinc-300 hover:text-white'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Manage</span>
              {(incomingPending.length > 0 || grantedToOthers.length > 0) && (
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold leading-none ${
                    incomingPending.length > 0
                      ? 'bg-amber-400 text-zinc-950'
                      : tab === 'manage'
                        ? 'bg-zinc-900 text-white'
                        : 'bg-white/15 text-zinc-200'
                  }`}
                >
                  {incomingPending.length > 0 ? incomingPending.length : grantedToOthers.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setTab('ask')}
              className={`min-h-[38px] px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                tab === 'ask'
                  ? 'bg-white text-zinc-950'
                  : 'text-zinc-300 hover:text-white'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Ask Access</span>
            </button>
          </div>
        </div>

        {(statusMsg || errorMsg) && (
          <div className="px-5 pt-3 shrink-0">
            {statusMsg && (
              <div className="px-3 py-2 rounded-xl bg-emerald-500/15 border border-emerald-400/30 text-xs text-emerald-200 flex items-center gap-1.5">
                <Check className="w-3.5 h-3.5 shrink-0" />
                <span>{statusMsg}</span>
              </div>
            )}
            {errorMsg && (
              <div className="px-3 py-2 rounded-xl bg-rose-500/15 border border-rose-400/30 text-xs text-rose-200">
                {errorMsg}
              </div>
            )}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-5">
          {tab === 'shared' && (
            <>
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-400">
                    Accounts You Can View
                  </h3>
                  <span className="text-[11px] font-mono-tabular text-zinc-400">
                    {sharedWithMe.length} active
                  </span>
                </div>

                {sharedWithMe.length === 0 ? (
                  <div className="rounded-2xl bg-[#181B25] border border-white/[0.07] p-6 text-center space-y-2.5">
                    <Eye className="w-7 h-7 text-zinc-400 mx-auto" />
                    <p className="text-sm font-semibold text-white">
                      No shared message access yet
                    </p>
                    <p className="text-xs text-zinc-400 max-w-xs mx-auto">
                      Ask someone close to you for read-only permission to view their messages.
                    </p>
                    <button
                      type="button"
                      onClick={() => setTab('ask')}
                      className="mt-1 px-4 py-2 rounded-full bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold cursor-pointer"
                    >
                      Ask Someone for Access
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {sharedWithMe.map((grant) => {
                      const owner = allKnownProfiles.get(grant.ownerUid);
                      const isOnline = onlineUids.includes(grant.ownerUid);
                      const grantedDate = formatGrantDate(grant.grantedAt || grant.updatedAt);
                      return (
                        <div
                          key={grant.id}
                          className="p-3.5 rounded-2xl bg-[#181B25] border border-emerald-400/20 space-y-3"
                        >
                          <div className="flex items-center justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-11 h-11 rounded-full overflow-hidden bg-[#242838] shrink-0">
                                {owner?.photoUrl && (
                                  <img
                                    src={owner.photoUrl}
                                    alt={owner.displayName}
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-cover"
                                  />
                                )}
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <p className="text-sm font-bold text-white truncate">
                                    {owner?.displayName || 'Friend'}
                                  </p>
                                  <PresenceDot online={isOnline} />
                                </div>
                                <p className="text-xs text-emerald-300 flex items-center gap-1">
                                  <Eye className="w-3 h-3 shrink-0" />
                                  <span>
                                    Read-only access{grantedDate ? ` · Since ${grantedDate}` : ''}
                                  </span>
                                </p>
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => onOpenSharedMessages(grant)}
                              className="flex-1 min-h-[40px] px-4 rounded-full bg-white hover:bg-zinc-200 text-zinc-950 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Open Messages</span>
                            </button>
                            <button
                              type="button"
                              disabled={busyKey === `leave_${grant.id}`}
                              onClick={() =>
                                void runAction(
                                  `leave_${grant.id}`,
                                  () =>
                                    revokeMessageAccess(
                                      grant.ownerUid,
                                      grant.viewerUid,
                                      grant.status
                                    ),
                                  'Left shared message access'
                                )
                              }
                              className="min-h-[40px] px-3.5 rounded-full bg-[#232736] hover:bg-rose-500/20 text-zinc-300 hover:text-rose-200 text-xs font-semibold cursor-pointer disabled:opacity-50"
                            >
                              Leave
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {myRequests.length > 0 && (
                <div className="space-y-2.5">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-400">
                    Your Requests
                  </h3>
                  <div className="space-y-2">
                    {myRequests.map((req) => {
                      const owner = allKnownProfiles.get(req.ownerUid);
                      return (
                        <div
                          key={req.id}
                          className="p-3 rounded-2xl bg-[#181B25] border border-white/[0.06] flex items-center justify-between gap-3"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-10 h-10 rounded-full overflow-hidden bg-[#242838] shrink-0">
                              {owner?.photoUrl && (
                                <img
                                  src={owner.photoUrl}
                                  alt={owner.displayName}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover"
                                />
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-white truncate">
                                {owner?.displayName || 'User'}
                              </p>
                              <p className="text-[11px] text-zinc-400 flex items-center gap-1">
                                <Clock className="w-3 h-3 shrink-0" />
                                <span>
                                  {req.status === 'pending'
                                    ? 'Waiting for approval'
                                    : req.status === 'declined'
                                      ? 'Request declined'
                                      : 'Access revoked'}
                                </span>
                              </p>
                            </div>
                          </div>

                          {req.status === 'pending' ? (
                            <button
                              type="button"
                              disabled={busyKey === `cancel_${req.id}`}
                              onClick={() =>
                                void runAction(
                                  `cancel_${req.id}`,
                                  () =>
                                    revokeMessageAccess(req.ownerUid, req.viewerUid, req.status),
                                  'Request canceled'
                                )
                              }
                              className="min-h-[34px] px-3 rounded-full bg-[#232736] hover:bg-[#2D3244] text-zinc-300 text-xs font-semibold cursor-pointer shrink-0 disabled:opacity-50"
                            >
                              Cancel
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={busyKey === `reask_${req.id}`}
                              onClick={() =>
                                void runAction(
                                  `reask_${req.id}`,
                                  () =>
                                    requestMessageAccess(
                                      req.ownerUid,
                                      currentUser.uid,
                                      req,
                                      req.note || ''
                                    ),
                                  'Access request sent again'
                                )
                              }
                              className="min-h-[34px] px-3 rounded-full bg-violet-600/25 hover:bg-violet-600/40 text-violet-200 text-xs font-semibold cursor-pointer shrink-0 disabled:opacity-50"
                            >
                              Ask Again
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}

          {tab === 'manage' && (
            <>
              {/* Incoming Pending Requests */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-400">
                    Requests to View Your Messages
                  </h3>
                  <span className="text-[11px] font-mono-tabular text-zinc-400">
                    {incomingPending.length} pending
                  </span>
                </div>

                {incomingPending.length === 0 ? (
                  <div className="rounded-2xl bg-[#181B25] border border-white/[0.06] p-4 text-xs text-zinc-400 text-center">
                    No pending requests to view your messages.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {incomingPending.map((req) => {
                      const viewer = allKnownProfiles.get(req.viewerUid);
                      return (
                        <div
                          key={req.id}
                          className="p-3.5 rounded-2xl bg-[#181B25] border border-amber-400/25 space-y-3"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-11 h-11 rounded-full overflow-hidden bg-[#242838] shrink-0">
                              {viewer?.photoUrl && (
                                <img
                                  src={viewer.photoUrl}
                                  alt={viewer.displayName}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover"
                                />
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-bold text-white truncate">
                                {viewer?.displayName || 'Friend'}
                              </p>
                              <p className="text-xs text-zinc-400 truncate">
                                @{viewer?.username || 'member'} · Asking for read-only view
                              </p>
                              {req.note && (
                                <p className="text-xs text-zinc-200 mt-1 px-2.5 py-1.5 rounded-xl bg-black/25 border border-white/[0.05]">
                                  &ldquo;{req.note}&rdquo;
                                </p>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={busyKey === `grant_${req.id}`}
                              onClick={() =>
                                void runAction(
                                  `grant_${req.id}`,
                                  () =>
                                    grantMessageAccess(currentUser.uid, req.viewerUid, req),
                                  `Granted read-only access to ${viewer?.displayName || 'user'}`
                                )
                              }
                              className="flex-1 min-h-[38px] px-4 rounded-full bg-white hover:bg-zinc-200 text-zinc-950 text-xs font-bold cursor-pointer disabled:opacity-50"
                            >
                              Grant Read-Only Access
                            </button>
                            <button
                              type="button"
                              disabled={busyKey === `decline_${req.id}`}
                              onClick={() =>
                                void runAction(
                                  `decline_${req.id}`,
                                  () => declineMessageAccess(currentUser.uid, req.viewerUid),
                                  'Request declined'
                                )
                              }
                              className="min-h-[38px] px-4 rounded-full bg-[#232736] hover:bg-[#2E3346] text-zinc-300 text-xs font-semibold cursor-pointer disabled:opacity-50"
                            >
                              Decline
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Active Viewers (Revoke Anytime) */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-400">
                    Currently Have Access to Yours
                  </h3>
                  <span className="text-[11px] font-mono-tabular text-zinc-400">
                    {grantedToOthers.length} active
                  </span>
                </div>

                {grantedToOthers.length === 0 ? (
                  <div className="rounded-2xl bg-[#181B25] border border-white/[0.06] p-4 text-xs text-zinc-400 text-center">
                    Nobody currently has access to view your messages.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {grantedToOthers.map((grant) => {
                      const viewer = allKnownProfiles.get(grant.viewerUid);
                      const grantedDate = formatGrantDate(grant.grantedAt || grant.updatedAt);
                      return (
                        <div
                          key={grant.id}
                          className="p-3 rounded-2xl bg-[#181B25] border border-emerald-400/20 flex items-center justify-between gap-3"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-10 h-10 rounded-full overflow-hidden bg-[#242838] shrink-0">
                              {viewer?.photoUrl && (
                                <img
                                  src={viewer.photoUrl}
                                  alt={viewer.displayName}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover"
                                />
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-bold text-white truncate">
                                {viewer?.displayName || 'Friend'}
                              </p>
                              <p className="text-[11px] text-emerald-300 truncate">
                                Can view read-only{grantedDate ? ` · Since ${grantedDate}` : ''}
                              </p>
                            </div>
                          </div>

                          <button
                            type="button"
                            disabled={busyKey === `revoke_${grant.id}`}
                            onClick={() =>
                              void runAction(
                                `revoke_${grant.id}`,
                                () =>
                                  revokeMessageAccess(
                                    currentUser.uid,
                                    grant.viewerUid,
                                    grant.status
                                  ),
                                `Revoked access from ${viewer?.displayName || 'user'}`
                              )
                            }
                            className="min-h-[36px] px-3.5 rounded-full bg-rose-500/15 hover:bg-rose-500/30 border border-rose-400/35 text-rose-200 text-xs font-bold cursor-pointer shrink-0 disabled:opacity-50"
                          >
                            Revoke
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Grant Directly to a Friend */}
              {directGrantCandidates.length > 0 && (
                <div className="space-y-2.5">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-400">
                    Grant a Trusted Friend Directly
                  </h3>
                  <div className="space-y-1.5">
                    {directGrantCandidates.map((friend) => {
                      const existing = receivedByViewerUid.get(friend.uid) || null;
                      return (
                        <div
                          key={friend.uid}
                          className="p-2.5 rounded-2xl bg-[#181B25] border border-white/[0.06] flex items-center justify-between gap-3"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-9 h-9 rounded-full overflow-hidden bg-[#242838] shrink-0">
                              <img
                                src={friend.photoUrl}
                                alt={friend.displayName}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-white truncate">
                                {friend.displayName}
                              </p>
                              <p className="text-[11px] text-zinc-400 truncate">
                                @{friend.username}
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={busyKey === `direct_${friend.uid}`}
                            onClick={() =>
                              void runAction(
                                `direct_${friend.uid}`,
                                () =>
                                  grantMessageAccess(currentUser.uid, friend.uid, existing),
                                `Granted read-only access to ${friend.displayName}`
                              )
                            }
                            className="min-h-[34px] px-3.5 rounded-full bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold cursor-pointer shrink-0 disabled:opacity-50"
                          >
                            Grant View
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {pastReceived.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                    Past Revoked / Declined
                  </h3>
                  <div className="space-y-1.5">
                    {pastReceived.map((item) => {
                      const viewer = allKnownProfiles.get(item.viewerUid);
                      return (
                        <div
                          key={item.id}
                          className="px-3 py-2 rounded-2xl bg-[#161922] border border-white/[0.04] flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-zinc-200 truncate">
                              {viewer?.displayName || 'User'}
                            </p>
                            <p className="text-[11px] text-zinc-500 capitalize">{item.status}</p>
                          </div>
                          <button
                            type="button"
                            disabled={busyKey === `regrant_${item.id}`}
                            onClick={() =>
                              void runAction(
                                `regrant_${item.id}`,
                                () =>
                                  grantMessageAccess(currentUser.uid, item.viewerUid, item),
                                `Granted read-only access to ${viewer?.displayName || 'user'}`
                              )
                            }
                            className="px-3 py-1.5 rounded-full bg-[#222634] hover:bg-violet-600/30 text-zinc-200 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                          >
                            Grant Again
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}

          {tab === 'ask' && (
            <div className="space-y-3">
              <div className="relative">
                <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search friends or people by name..."
                  className="w-full h-10 pl-10 pr-4 rounded-full bg-[#1B1E28] border border-white/10 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-violet-400"
                />
              </div>

              {askCandidates.length === 0 ? (
                <div className="rounded-2xl bg-[#181B25] border border-white/[0.06] p-6 text-center text-xs text-zinc-400">
                  No matching people found.
                </div>
              ) : (
                <div className="space-y-2">
                  {askCandidates.map((person) => {
                    const existing = sentByOwnerUid.get(person.uid) || null;
                    const isGranted = existing?.status === 'granted';
                    const isPending = existing?.status === 'pending';
                    const isAskingThis = askingUid === person.uid;
                    const noteValue = noteDraftByUid[person.uid] || '';

                    return (
                      <div
                        key={person.uid}
                        className="p-3 rounded-2xl bg-[#181B25] border border-white/[0.06] space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-10 h-10 rounded-full overflow-hidden bg-[#242838] shrink-0">
                              <img
                                src={person.photoUrl}
                                alt={person.displayName}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <p className="text-sm font-bold text-white truncate">
                                  {person.displayName}
                                </p>
                                <PresenceDot online={onlineUids.includes(person.uid)} />
                              </div>
                              <p className="text-[11px] text-zinc-400 truncate">
                                @{person.username}
                              </p>
                            </div>
                          </div>

                          {isGranted ? (
                            <button
                              type="button"
                              onClick={() => onOpenSharedMessages(existing)}
                              className="min-h-[34px] px-3.5 rounded-full bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/35 text-emerald-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Open</span>
                            </button>
                          ) : isPending ? (
                            <span className="px-3 py-1.5 rounded-full bg-amber-400/15 border border-amber-400/30 text-amber-200 text-[11px] font-semibold shrink-0">
                              Pending
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                setAskingUid((cur) => (cur === person.uid ? null : person.uid))
                              }
                              className="min-h-[34px] px-3.5 rounded-full bg-white hover:bg-zinc-200 text-zinc-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
                            >
                              <UserCheck className="w-3.5 h-3.5" />
                              <span>Ask Access</span>
                            </button>
                          )}
                        </div>

                        {isAskingThis && !isGranted && !isPending && (
                          <div className="flex items-center gap-2 pt-1">
                            <input
                              type="text"
                              maxLength={160}
                              value={noteValue}
                              onChange={(e) =>
                                setNoteDraftByUid((prev) => ({
                                  ...prev,
                                  [person.uid]: e.target.value,
                                }))
                              }
                              placeholder="Optional short note (e.g. Hey, can I view?)"
                              className="flex-1 min-w-0 h-9 px-3 rounded-full bg-[#12141C] border border-white/10 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-violet-400"
                            />
                            <button
                              type="button"
                              disabled={busyKey === `ask_${person.uid}`}
                              onClick={() =>
                                void runAction(
                                  `ask_${person.uid}`,
                                  async () => {
                                    await requestMessageAccess(
                                      person.uid,
                                      currentUser.uid,
                                      existing,
                                      noteValue
                                    );
                                    setAskingUid(null);
                                  },
                                  `Access request sent to ${person.displayName}`
                                )
                              }
                              className="h-9 px-3.5 rounded-full bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer shrink-0 disabled:opacity-50"
                            >
                              <Send className="w-3 h-3" />
                              <span>Send</span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
