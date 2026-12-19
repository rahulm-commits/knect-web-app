import React, { useMemo, useRef, useState } from 'react';
import {
  Check,
  Film,
  MessageCircle,
  Radio,
  Search,
  UserPlus,
  X,
  Zap,
} from 'lucide-react';
import { formatCompactLastSeen, resolveLastSeenMs } from '../lib/presence';
import { PresenceBadge } from './PresenceStatus';
import { LiveRoomInfo, PublicProfile } from '../types';

function dedupeProfiles(profiles: PublicProfile[], excludeUid?: string): PublicProfile[] {
  const map = new Map<string, PublicProfile>();
  for (const p of profiles) {
    if (!p?.uid || p.uid === excludeUid) continue;
    if (!map.has(p.uid)) map.set(p.uid, p);
  }
  return Array.from(map.values());
}

function filterRooms(liveRooms: LiveRoomInfo[], q: string): LiveRoomInfo[] {
  if (!q) return liveRooms;
  return liveRooms.filter((r) => {
    if (r.title.toLowerCase().includes(q)) return true;
    return r.participants.some(
      (p) =>
        p.displayName.toLowerCase().includes(q) || p.username.toLowerCase().includes(q)
    );
  });
}

function filterProfiles(profiles: PublicProfile[], q: string): PublicProfile[] {
  if (!q) return profiles;
  return profiles.filter(
    (p) =>
      p.displayName.toLowerCase().includes(q) ||
      p.username.toLowerCase().includes(q) ||
      p.location.toLowerCase().includes(q)
  );
}

interface SectionSearchBarProps {
  profiles: PublicProfile[];
  liveRooms: LiveRoomInfo[];
  currentUid?: string;
  onlineUids?: string[];
  lastSeenByUid?: Record<string, number>;
  friendUids?: Set<string>;
  onAddFriend: (p: PublicProfile) => Promise<void>;
  onJoinRoom: (room: LiveRoomInfo) => void;
  onViewProfile?: (p: PublicProfile) => void;
  onOpenChat?: (p: PublicProfile) => Promise<void>;
  onOpenFullSearch: () => void;
}

export const SectionSearchBar: React.FC<SectionSearchBarProps> = ({
  profiles,
  liveRooms,
  currentUid,
  onlineUids = [],
  lastSeenByUid,
  friendUids,
  onAddFriend,
  onJoinRoom,
  onViewProfile,
  onOpenChat,
  onOpenFullSearch,
}) => {
  const [queryText, setQueryText] = useState('');
  const [focused, setFocused] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const uniqueProfiles = useMemo(
    () => dedupeProfiles(profiles, currentUid),
    [profiles, currentUid]
  );
  const q = queryText.trim().toLowerCase();
  const matchingRooms = useMemo(() => filterRooms(liveRooms, q), [liveRooms, q]);
  const matchingProfiles = useMemo(() => filterProfiles(uniqueProfiles, q), [uniqueProfiles, q]);

  const showDropdown = focused && (q.length > 0 || matchingRooms.length > 0);

  return (
    <div
      ref={containerRef}
      onBlur={(e) => {
        if (!containerRef.current?.contains(e.relatedTarget as Node | null)) {
          setFocused(false);
        }
      }}
      className="px-4 lg:px-8 pt-2.5 pb-1 max-w-6xl w-full mx-auto relative z-20"
    >
      <div className="relative flex items-center gap-2 bg-[#141720] border border-white/[0.08] focus-within:border-violet-500/70 rounded-2xl px-3.5 h-11 transition-colors">
        <Search className="w-4 h-4 text-zinc-400 shrink-0" />
        <input
          type="text"
          value={queryText}
          onFocus={() => setFocused(true)}
          onChange={(e) => {
            setQueryText(e.target.value);
            setFocused(true);
          }}
          placeholder="Search person's name or live..."
          aria-label="Search person's name or live room"
          className="flex-1 min-w-0 bg-transparent text-xs sm:text-sm text-white placeholder:text-zinc-500 focus:outline-none"
        />
        {queryText ? (
          <button
            type="button"
            onClick={() => setQueryText('')}
            aria-label="Clear search"
            className="w-7 h-7 rounded-full bg-white/10 hover:bg-white/20 text-zinc-300 flex items-center justify-center cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenFullSearch}
            className="px-2.5 py-1 rounded-full bg-[#1E2230] hover:bg-[#272C3E] text-[11px] font-semibold text-zinc-300 cursor-pointer shrink-0"
          >
            Browse
          </button>
        )}
      </div>

      {showDropdown && (
        <div className="absolute left-4 right-4 lg:left-8 lg:right-8 top-14 bg-[#141722]/98 backdrop-blur-xl border border-white/15 rounded-2xl shadow-2xl max-h-[60dvh] overflow-y-auto p-3 space-y-3 z-40">
          {matchingRooms.length > 0 && (
            <div className="space-y-1.5">
              <p className="px-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                Live Rooms ({matchingRooms.length})
              </p>
              {matchingRooms.slice(0, 5).map((room) => (
                <button
                  key={room.id}
                  type="button"
                  onClick={() => {
                    setFocused(false);
                    setQueryText('');
                    onJoinRoom(room);
                  }}
                  className="w-full p-2.5 rounded-xl bg-[#1B1F2D] hover:bg-[#24293B] flex items-center justify-between gap-3 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Radio className="w-4 h-4 text-rose-400 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-white truncate">{room.title}</p>
                      <p className="text-[11px] text-zinc-400 truncate">
                        {room.participantCount} in room ·{' '}
                        {room.participants.find((p) => p.uid === room.hostUid)?.displayName ||
                          'Host'}
                      </p>
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-full bg-white text-zinc-950 text-[11px] font-semibold shrink-0">
                    Join Live
                  </span>
                </button>
              ))}
            </div>
          )}

          {q.length > 0 && (
            <div className="space-y-1.5">
              <p className="px-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                People ({matchingProfiles.length})
              </p>
              {matchingProfiles.length === 0 ? (
                <p className="text-xs text-zinc-500 py-3 text-center">
                  No people matching &ldquo;{queryText.trim()}&rdquo;.
                </p>
              ) : (
                matchingProfiles.slice(0, 8).map((p) => {
                  const isFriend = Boolean(friendUids?.has(p.uid));
                  const isOnline = onlineUids.includes(p.uid);
                  const lastSeenLabel = !isOnline
                    ? formatCompactLastSeen(resolveLastSeenMs(p.uid, lastSeenByUid, p))
                    : null;
                  return (
                    <div
                      key={p.uid}
                      className="p-2 rounded-xl bg-[#191C27] flex items-center justify-between gap-2.5"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setFocused(false);
                          setQueryText('');
                          onViewProfile?.(p);
                        }}
                        className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <div className="w-10 h-10 rounded-full overflow-hidden bg-[#242836] shrink-0">
                          <img
                            src={p.photoUrl}
                            alt={p.displayName}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <p className="text-xs font-bold text-white truncate">
                              {p.displayName}, {p.age}
                            </p>
                            {p.videoUrl && <Film className="w-3 h-3 text-violet-300 shrink-0" />}
                          </div>
                          <div className="flex items-center gap-1 text-[11px] text-zinc-400 truncate">
                            <span className="truncate">
                              @{p.username}
                              {p.location ? ` · ${p.location}` : ''}
                            </span>
                            <span>·</span>
                            <PresenceBadge online={isOnline} lastSeenLabel={lastSeenLabel} />
                          </div>
                        </div>
                      </button>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {onOpenChat && !p.isStarter && (
                          <button
                            type="button"
                            onClick={() => {
                              setFocused(false);
                              setQueryText('');
                              void onOpenChat(p);
                            }}
                            aria-label={`Message ${p.displayName}`}
                            className="w-8 h-8 rounded-full bg-[#242838] hover:bg-[#2F3448] text-white flex items-center justify-center cursor-pointer"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {isFriend ? (
                          <span className="h-8 px-2.5 rounded-full bg-emerald-500/15 text-emerald-300 text-[11px] font-semibold flex items-center gap-1">
                            <Check className="w-3 h-3" />
                            Friend
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void onAddFriend(p)}
                            className="h-8 px-2.5 rounded-full bg-white hover:bg-zinc-200 text-zinc-950 font-semibold text-[11px] flex items-center gap-1 cursor-pointer"
                          >
                            <UserPlus className="w-3 h-3" />
                            <span>Add</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              setFocused(false);
              onOpenFullSearch();
            }}
            className="w-full py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] text-xs font-semibold text-violet-200 text-center cursor-pointer"
          >
            Open full search view
          </button>
        </div>
      )}
    </div>
  );
};

interface SearchModalProps {
  profiles: PublicProfile[];
  liveRooms: LiveRoomInfo[];
  currentUid?: string;
  onlineUids?: string[];
  lastSeenByUid?: Record<string, number>;
  friendUids?: Set<string>;
  onClose: () => void;
  onAddFriend: (p: PublicProfile) => Promise<void>;
  onJoinRoom: (room: LiveRoomInfo) => void;
  onViewProfile?: (p: PublicProfile) => void;
  onOpenChat?: (p: PublicProfile) => Promise<void>;
}

export const SearchModal: React.FC<SearchModalProps> = ({
  profiles,
  liveRooms,
  currentUid,
  onlineUids = [],
  lastSeenByUid,
  friendUids,
  onClose,
  onAddFriend,
  onJoinRoom,
  onViewProfile,
  onOpenChat,
}) => {
  const [queryText, setQueryText] = useState('');
  const uniqueProfiles = useMemo(
    () => dedupeProfiles(profiles, currentUid),
    [profiles, currentUid]
  );
  const q = queryText.trim().toLowerCase();

  const matchingProfiles = useMemo(() => filterProfiles(uniqueProfiles, q), [uniqueProfiles, q]);
  const matchingRooms = useMemo(() => filterRooms(liveRooms, q), [liveRooms, q]);

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="max-w-lg w-full max-h-[85vh] flex flex-col bg-[#13151C] border border-white/10 rounded-3xl overflow-hidden">
        <div className="p-4 border-b border-white/[0.08] flex items-center gap-3">
          <Search className="w-5 h-5 text-zinc-400 shrink-0" />
          <input
            type="text"
            autoFocus
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder="Search people, @usernames, or live rooms..."
            className="flex-1 bg-transparent text-sm text-white placeholder:text-zinc-500 focus:outline-none"
          />
          {queryText && (
            <button
              type="button"
              onClick={() => setQueryText('')}
              aria-label="Clear search"
              className="w-8 h-8 rounded-full bg-[#1C1F2A] text-zinc-300 flex items-center justify-center cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            className="min-w-[40px] min-h-[40px] rounded-full bg-[#1C1F2A] text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-5">
          {matchingRooms.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-zinc-400">
                Live Rooms ({matchingRooms.length})
              </p>
              {matchingRooms.map((room) => (
                <button
                  key={room.id}
                  type="button"
                  onClick={() => {
                    onJoinRoom(room);
                    onClose();
                  }}
                  className="w-full p-3 rounded-2xl bg-[#1A1D26] hover:bg-[#232734] flex items-center justify-between gap-3 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Radio className="w-5 h-5 text-rose-400 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-white truncate">{room.title}</p>
                      <p className="text-xs text-zinc-400 truncate">
                        {room.participantCount} in room · Host:{' '}
                        {room.participants.find((p) => p.uid === room.hostUid)?.displayName ||
                          'Host'}
                      </p>
                    </div>
                  </div>
                  <span className="px-3 py-1 rounded-full bg-white text-zinc-950 text-xs font-semibold shrink-0">
                    Join
                  </span>
                </button>
              ))}
            </div>
          )}

          <div className="space-y-2">
            <p className="text-xs font-semibold text-zinc-400">
              People ({matchingProfiles.length})
            </p>
            {matchingProfiles.length === 0 ? (
              <p className="text-sm text-zinc-500 py-4 text-center">No matching people found.</p>
            ) : (
              matchingProfiles.slice(0, 20).map((p) => {
                const isFriend = Boolean(friendUids?.has(p.uid));
                const isOnline = onlineUids.includes(p.uid);
                const lastSeenLabel = !isOnline
                  ? formatCompactLastSeen(resolveLastSeenMs(p.uid, lastSeenByUid, p))
                  : null;
                return (
                  <div
                    key={p.uid}
                    className="p-2.5 rounded-2xl bg-[#181B24] flex items-center justify-between gap-3"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (onViewProfile) {
                          onClose();
                          onViewProfile(p);
                        }
                      }}
                      className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <div className="w-11 h-11 rounded-full overflow-hidden bg-[#232734] shrink-0">
                        <img
                          src={p.photoUrl}
                          alt={p.displayName}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <p className="text-sm font-bold text-white truncate">
                            {p.displayName}, {p.age}
                          </p>
                          {p.videoUrl && <Film className="w-3.5 h-3.5 text-violet-300 shrink-0" />}
                        </div>
                        <div className="flex items-center gap-1 text-xs text-zinc-400 truncate">
                          <span className="truncate">
                            @{p.username}
                            {p.location ? ` · ${p.location}` : ''}
                          </span>
                          <span>·</span>
                          <PresenceBadge
                            online={isOnline}
                            lastSeenLabel={lastSeenLabel}
                            textSizeClass="text-xs"
                          />
                        </div>
                      </div>
                    </button>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {onOpenChat && !p.isStarter && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            void onOpenChat(p);
                          }}
                          aria-label={`Message ${p.displayName}`}
                          className="min-h-[38px] w-9 rounded-full bg-[#242838] hover:bg-[#2F3448] text-white flex items-center justify-center cursor-pointer"
                        >
                          <MessageCircle className="w-4 h-4" />
                        </button>
                      )}
                      {isFriend ? (
                        <span className="min-h-[38px] px-3 rounded-full bg-emerald-500/15 text-emerald-300 font-semibold text-xs flex items-center gap-1">
                          <Check className="w-3.5 h-3.5" />
                          <span>Friend</span>
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void onAddFriend(p)}
                          className="min-h-[38px] px-3.5 rounded-full bg-white hover:bg-zinc-200 text-zinc-950 font-semibold text-xs flex items-center gap-1.5 cursor-pointer shrink-0"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                          <span>Add</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

interface CoinsModalProps {
  coins: number;
  isBoosted: boolean;
  onBoostProfile: () => Promise<void>;
  onClose: () => void;
}

export const CoinsModal: React.FC<CoinsModalProps> = ({
  coins,
  isBoosted,
  onBoostProfile,
  onClose,
}) => {
  const [working, setWorking] = useState(false);

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="max-w-sm w-full bg-[#13151C] border border-white/10 rounded-3xl p-6 space-y-5">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-xl font-bold text-white">Knect Coins &amp; Boost</h3>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] rounded-full bg-[#1C1F2A] text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 rounded-2xl bg-[#191C26] flex items-center justify-between">
          <div>
            <p className="text-xs text-zinc-400">Available balance</p>
            <p className="font-mono-tabular text-3xl font-bold text-white mt-1">{coins}</p>
          </div>
          <div className="w-12 h-12 rounded-full bg-amber-400 text-zinc-950 font-display font-extrabold text-xl flex items-center justify-center">
            k
          </div>
        </div>

        <p className="text-sm text-zinc-400 leading-relaxed">
          Spend 1 coin to activate HyperSurge and boost your profile card to the top of Discover and Live.
        </p>

        <button
          type="button"
          disabled={working}
          onClick={async () => {
            setWorking(true);
            try {
              await onBoostProfile();
              onClose();
            } finally {
              setWorking(false);
            }
          }}
          className="w-full min-h-[48px] rounded-full bg-gradient-to-r from-[#7239F5] to-[#5B4DF6] text-white font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer"
        >
          <Zap className="w-4 h-4" />
          <span>{isBoosted ? 'HyperSurge Active' : 'Activate Boost (1 coin)'}</span>
        </button>
      </div>
    </div>
  );
};
