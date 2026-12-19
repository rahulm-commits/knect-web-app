import React, { useEffect, useState } from 'react';
import { ChevronsRight, KeyRound, MessageCircle, Plus, UserCheck, UserPlus, Users, X } from 'lucide-react';
import { formatCompactLastSeen, resolveLastSeenMs } from '../lib/presence';
import { PresenceBadge } from './PresenceStatus';
import { FriendshipRecord, PublicProfile } from '../types';

interface FriendsViewProps {
  currentUser: PublicProfile;
  incomingRequests: FriendshipRecord[];
  sentRequests: FriendshipRecord[];
  acceptedFriends: FriendshipRecord[];
  discoverableUsers: PublicProfile[];
  allKnownProfiles: Map<string, PublicProfile>;
  onlineUids: string[];
  lastSeenByUid?: Record<string, number>;
  onAcceptRequest: (friendship: FriendshipRecord) => Promise<void>;
  onDeclineRequest: (friendship: FriendshipRecord) => Promise<void>;
  onSendFriendRequest: (target: PublicProfile) => Promise<void>;
  onOpenChat: (friend: PublicProfile) => Promise<void>;
  onRemoveFriend: (friendship: FriendshipRecord) => Promise<void>;
  messageAccessPendingCount?: number;
  sharedMessageGrantsCount?: number;
  onOpenMessageAccess?: () => void;
}

export const FriendsView: React.FC<FriendsViewProps> = ({
  currentUser,
  incomingRequests,
  sentRequests,
  acceptedFriends,
  discoverableUsers,
  allKnownProfiles,
  onlineUids,
  lastSeenByUid,
  onAcceptRequest,
  onDeclineRequest,
  onSendFriendRequest,
  onOpenChat,
  onRemoveFriend,
  messageAccessPendingCount = 0,
  sharedMessageGrantsCount = 0,
  onOpenMessageAccess,
}) => {
  const [fastAddOpen, setFastAddOpen] = useState(false);
  const [addingUid, setAddingUid] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 30000);
    return () => clearInterval(timer);
  }, []);

  const connectedUids = new Set<string>([
    currentUser.uid,
    ...incomingRequests.flatMap((f) => f.participants),
    ...sentRequests.flatMap((f) => f.participants),
    ...acceptedFriends.flatMap((f) => f.participants),
  ]);

  const fastAddCandidates = discoverableUsers.filter((u) => !connectedUids.has(u.uid));

  const handleQuickAdd = async (target: PublicProfile) => {
    setAddingUid(target.uid);
    try {
      await onSendFriendRequest(target);
    } finally {
      setAddingUid(null);
    }
  };

  return (
    <div className="flex-1 px-4 lg:px-8 py-4 pb-24 lg:pb-10 max-w-4xl w-full mx-auto space-y-6">
      {/* Quick Actions Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => setFastAddOpen(true)}
          className="w-full rounded-3xl bg-[#1A1C24] hover:bg-[#21242E] border border-white/[0.08] p-4 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-[#272B36] flex items-center justify-center shrink-0">
              <UserPlus className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base font-bold text-white">Fast Add</h2>
              <p className="text-xs text-zinc-400 truncate">
                {fastAddCandidates.length > 0
                  ? `${fastAddCandidates.length} people ready to add`
                  : 'Quickly connect with people nearby'}
              </p>
            </div>
          </div>
          <ChevronsRight className="w-5 h-5 text-zinc-400 shrink-0" />
        </button>

        {onOpenMessageAccess && (
          <button
            type="button"
            onClick={onOpenMessageAccess}
            className="w-full rounded-3xl bg-[#1A1C24] hover:bg-[#21242E] border border-white/[0.08] p-4 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-11 h-11 rounded-2xl bg-violet-600/20 border border-violet-400/30 flex items-center justify-center shrink-0">
                <KeyRound className="w-5 h-5 text-violet-300" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="font-display text-base font-bold text-white truncate">
                    Message Access
                  </h2>
                  {(messageAccessPendingCount > 0 || sharedMessageGrantsCount > 0) && (
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold leading-none shrink-0 ${
                        messageAccessPendingCount > 0
                          ? 'bg-amber-400 text-zinc-950'
                          : 'bg-emerald-500/25 text-emerald-300'
                      }`}
                    >
                      {messageAccessPendingCount > 0
                        ? `${messageAccessPendingCount} new`
                        : `${sharedMessageGrantsCount} shared`}
                    </span>
                  )}
                </div>
                <p className="text-xs text-zinc-400 truncate">
                  Share or ask for read-only message view
                </p>
              </div>
            </div>
            <ChevronsRight className="w-5 h-5 text-zinc-400 shrink-0" />
          </button>
        )}
      </div>

      {/* Recent Incoming Friend Requests */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-lg font-bold text-white">Recent</h3>
          <span className="font-mono-tabular text-xs text-zinc-400">
            {incomingRequests.length} pending
          </span>
        </div>

        {incomingRequests.length === 0 ? (
          <div className="bg-[#13151C] border border-white/[0.07] rounded-3xl p-6 text-center text-sm text-zinc-400">
            No pending friend requests right now.
          </div>
        ) : (
          <div className="space-y-2.5">
            {incomingRequests.map((req) => {
              const requester = allKnownProfiles.get(req.requesterId);
              return (
                <div
                  key={req.id}
                  className="bg-[#13151C] border border-white/[0.06] rounded-2xl p-3 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="w-13 h-13 rounded-full overflow-hidden bg-[#1D202A] shrink-0">
                      {requester?.photoUrl && (
                        <img
                          src={requester.photoUrl}
                          alt={requester.displayName}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-white truncate">
                        {requester?.displayName || 'New Member'}
                      </p>
                      <div className="flex items-center gap-1.5 text-xs text-zinc-400 truncate">
                        <span className="truncate">@{requester?.username || 'member'}</span>
                        {requester && (
                          <>
                            <span>·</span>
                            <PresenceBadge
                              online={onlineUids.includes(requester.uid)}
                              lastSeenLabel={
                                !onlineUids.includes(requester.uid)
                                  ? formatCompactLastSeen(
                                      resolveLastSeenMs(requester.uid, lastSeenByUid, requester),
                                      nowMs
                                    )
                                  : null
                              }
                              textSizeClass="text-xs"
                            />
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void onAcceptRequest(req)}
                      className="min-h-[40px] px-5 rounded-full bg-white hover:bg-zinc-200 text-zinc-950 font-semibold text-sm cursor-pointer whitespace-nowrap"
                    >
                      Accept
                    </button>
                    <button
                      type="button"
                      onClick={() => void onDeclineRequest(req)}
                      aria-label="Decline request"
                      className="min-w-[40px] min-h-[40px] rounded-full text-zinc-400 hover:text-white hover:bg-[#1E212B] flex items-center justify-center cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Sent Requests */}
      {sentRequests.length > 0 && (
        <section className="space-y-3">
          <h3 className="font-display text-lg font-bold text-white">Sent requests</h3>
          <div className="space-y-2">
            {sentRequests.map((req) => {
              const target = allKnownProfiles.get(req.recipientId);
              return (
                <div
                  key={req.id}
                  className="bg-[#13151C] border border-white/[0.06] rounded-2xl p-3 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-11 h-11 rounded-full overflow-hidden bg-[#1D202A] shrink-0">
                      {target?.photoUrl && (
                        <img
                          src={target.photoUrl}
                          alt={target.displayName}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-white truncate">
                        {target?.displayName || 'User'}
                      </p>
                      <p className="text-xs text-zinc-400">Waiting for acceptance</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void onDeclineRequest(req)}
                    className="min-h-[38px] px-4 rounded-full bg-[#1C1F2B] text-xs font-semibold text-zinc-300 hover:text-white cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Accepted Friends */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-lg font-bold text-white">Your Friends</h3>
          <span className="font-mono-tabular text-xs text-zinc-400">
            {acceptedFriends.length} added
          </span>
        </div>

        {acceptedFriends.length === 0 ? (
          <div className="bg-[#13151C] border border-white/[0.07] rounded-3xl p-8 text-center space-y-2">
            <Users className="w-7 h-7 text-zinc-400 mx-auto" />
            <p className="text-sm text-zinc-300">
              Your added friends will appear here once requests are accepted.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {acceptedFriends.map((friendship) => {
              const otherUid =
                friendship.participants.find((id) => id !== currentUser.uid) || '';
              const friend = allKnownProfiles.get(otherUid);
              if (!friend) return null;
              const isOnline = onlineUids.includes(friend.uid);
              const lastSeenLabel = !isOnline
                ? formatCompactLastSeen(
                    resolveLastSeenMs(friend.uid, lastSeenByUid, friend),
                    nowMs
                  )
                : null;

              return (
                <div
                  key={friendship.id}
                  className="bg-[#13151C] border border-white/[0.07] rounded-2xl p-3.5 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-12 h-12 rounded-full overflow-hidden bg-[#1D202A] shrink-0">
                      <img
                        src={friend.photoUrl}
                        alt={friend.displayName}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-white truncate">
                        {friend.displayName}
                      </p>
                      <div className="flex items-center gap-1.5 text-xs text-zinc-400 truncate">
                        <span className="truncate">@{friend.username}</span>
                        <span>·</span>
                        <PresenceBadge
                          online={isOnline}
                          lastSeenLabel={lastSeenLabel}
                          textSizeClass="text-xs"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void onOpenChat(friend)}
                      aria-label={`Message ${friend.displayName}`}
                      className="min-h-[40px] px-3.5 rounded-full bg-white hover:bg-zinc-200 text-zinc-950 font-semibold text-xs flex items-center gap-1.5 cursor-pointer"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>Chat</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void onRemoveFriend(friendship)}
                      aria-label={`Remove ${friend.displayName}`}
                      className="min-w-[40px] min-h-[40px] rounded-full text-zinc-500 hover:text-rose-400 hover:bg-[#1C1F2B] flex items-center justify-center cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Fast Add Modal */}
      {fastAddOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-md w-full max-h-[85vh] flex flex-col bg-[#13151C] border border-white/10 rounded-3xl overflow-hidden">
            <div className="p-5 border-b border-white/[0.08] flex items-center justify-between">
              <div>
                <h3 className="font-display text-xl font-bold text-white">Fast Add</h3>
                <p className="text-xs text-zinc-400">
                  Send friend requests to active people
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFastAddOpen(false)}
                className="min-w-[44px] min-h-[44px] rounded-full bg-[#1C1F2A] text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
              {fastAddCandidates.length === 0 ? (
                <div className="py-10 text-center space-y-2">
                  <UserCheck className="w-7 h-7 text-emerald-400 mx-auto" />
                  <p className="text-sm text-zinc-300">
                    You&apos;ve already connected with everyone currently discoverable.
                  </p>
                </div>
              ) : (
                fastAddCandidates.map((candidate) => {
                  const candidateOnline = onlineUids.includes(candidate.uid);
                  const candidateLastSeen = !candidateOnline
                    ? formatCompactLastSeen(
                        resolveLastSeenMs(candidate.uid, lastSeenByUid, candidate),
                        nowMs
                      )
                    : null;
                  return (
                  <div
                    key={candidate.uid}
                    className="p-3 rounded-2xl bg-[#191C26] flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-12 h-12 rounded-full overflow-hidden bg-[#242836] shrink-0">
                        <img
                          src={candidate.photoUrl}
                          alt={candidate.displayName}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-white truncate">
                          {candidate.displayName}, {candidate.age}
                        </p>
                        <div className="flex items-center gap-1.5 text-xs text-zinc-400 truncate">
                          <span className="truncate">
                            @{candidate.username}
                            {candidate.location ? ` · ${candidate.location}` : ''}
                          </span>
                          <span>·</span>
                          <PresenceBadge
                            online={candidateOnline}
                            lastSeenLabel={candidateLastSeen}
                            textSizeClass="text-xs"
                          />
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={addingUid === candidate.uid}
                      onClick={() => void handleQuickAdd(candidate)}
                      className="min-h-[40px] px-4 rounded-full bg-white hover:bg-zinc-200 text-zinc-950 font-semibold text-xs flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{addingUid === candidate.uid ? 'Sending' : 'Add'}</span>
                    </button>
                  </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
