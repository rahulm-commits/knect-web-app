import React, { useEffect, useState } from 'react';
import {
  Award,
  Bot,
  Check,
  Coins,
  Crown,
  Eye,
  Flame,
  Gift,
  History,
  KeyRound,
  Lock,
  Palette,
  Play,
  RefreshCw,
  ShieldBan,
  Sparkles,
  Swords,
  Trophy,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  Vibrate,
} from 'lucide-react';
import {
  CARROM_ACHIEVEMENTS,
  CARROM_BOARD_THEMES,
  CARROM_STRIKER_SKINS,
  DAILY_REWARD_AMOUNTS,
  getCarromLevelFromXp,
} from '../../lib/carromCosmetics';
import {
  fetchCarromLeaderboard,
  fetchCarromMatchHistory,
} from '../../lib/carromStore';
import type {
  CarromDifficulty,
  CarromMatchHistoryDoc,
  CarromMode,
  CarromProfileDoc,
  CarromRuleset,
  CarromTableSummary,
  CarromVaultDoc,
  PublicProfile,
} from '../../types';

interface CarromHubProps {
  currentUser: PublicProfile;
  carromProfile: CarromProfileDoc | null;
  carromVault: CarromVaultDoc | null;
  friendsProfiles: PublicProfile[];
  allKnownProfiles: Map<string, PublicProfile>;
  onlineUids: string[];
  connected: boolean;
  tables: CarromTableSummary[];
  queueState: { queued: boolean; ruleset?: CarromRuleset; maxPlayers?: 2 | 4 };
  onStartPractice: (opts: { difficulty: CarromDifficulty; ruleset: CarromRuleset; maxPlayers: 2 | 4 }) => void;
  onJoinQuickMatch: (opts: { ruleset: CarromRuleset; maxPlayers: 2 | 4 }) => void;
  onLeaveQueue: () => void;
  onFillQueueWithBot: () => void;
  onCreateRoom: (opts: { mode: CarromMode; ruleset: CarromRuleset; maxPlayers: 2 | 4 }) => void;
  onJoinByCode: (code: string) => void;
  onSpectateMatch: (matchId: string) => void;
  onJoinMatch: (matchId: string) => void;
  onInviteFriend: (friendUid: string, opts: { ruleset: CarromRuleset; maxPlayers: 2 | 4 }) => void;
  onRefreshTables: () => void;
  onClaimDaily: () => Promise<void>;
  onBuyOrEquip: (kind: 'striker' | 'board', itemId: string) => Promise<void>;
  onToggleSound: () => Promise<void>;
  onToggleVibration: () => Promise<void>;
  onUnblockUser: (targetUid: string) => Promise<void>;
}

type HubSection = 'play' | 'tables' | 'armory' | 'rankings' | 'profile';

function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const CarromHub: React.FC<CarromHubProps> = ({
  currentUser,
  carromProfile,
  carromVault,
  friendsProfiles,
  allKnownProfiles,
  onlineUids,
  connected,
  tables,
  queueState,
  onStartPractice,
  onJoinQuickMatch,
  onLeaveQueue,
  onFillQueueWithBot,
  onCreateRoom,
  onJoinByCode,
  onSpectateMatch,
  onJoinMatch,
  onInviteFriend,
  onRefreshTables,
  onClaimDaily,
  onBuyOrEquip,
  onToggleSound,
  onToggleVibration,
  onUnblockUser,
}) => {
  const [section, setSection] = useState<HubSection>('play');
  const [ruleset, setRuleset] = useState<CarromRuleset>('official');
  const [practiceDifficulty, setPracticeDifficulty] = useState<CarromDifficulty>('medium');
  const [practicePlayers, setPracticePlayers] = useState<2 | 4>(2);
  const [joinCode, setJoinCode] = useState('');
  const [invitedFriendUid, setInvitedFriendUid] = useState<string | null>(null);
  const [leaderboard, setLeaderboard] = useState<CarromProfileDoc[]>([]);
  const [history, setHistory] = useState<CarromMatchHistoryDoc[]>([]);
  const [loadingBoard, setLoadingBoard] = useState(false);
  const [armoryError, setArmoryError] = useState<string | null>(null);
  const [claimingDaily, setClaimingDaily] = useState(false);

  const onlineSet = new Set(onlineUids);
  const blockedSet = new Set(carromVault?.blockedUids || []);
  const xpInfo = getCarromLevelFromXp(carromProfile?.xp ?? 0);
  const dailyAvailable = Boolean(
    carromVault && carromVault.lastDailyClaimDate !== todayKey()
  );
  const nextDailyReward =
    DAILY_REWARD_AMOUNTS[(carromVault?.dailyStreak ?? 0) % DAILY_REWARD_AMOUNTS.length];

  useEffect(() => {
    if (section === 'rankings') {
      setLoadingBoard(true);
      fetchCarromLeaderboard(25)
        .then(setLeaderboard)
        .catch(() => {})
        .finally(() => setLoadingBoard(false));
    } else if (section === 'profile') {
      fetchCarromMatchHistory(currentUser.uid)
        .then(setHistory)
        .catch(() => {});
    } else if (section === 'tables') {
      onRefreshTables();
    }
  }, [section, currentUser.uid, onRefreshTables]);

  const handleCosmeticAction = async (kind: 'striker' | 'board', id: string) => {
    setArmoryError(null);
    try {
      await onBuyOrEquip(kind, id);
    } catch (err) {
      setArmoryError(err instanceof Error ? err.message : 'Unable to equip item');
    }
  };

  return (
    <div className="w-full max-w-4xl mx-auto px-3 sm:px-5 py-4 space-y-4">
      {/* Compact Player Summary Strip */}
      <div
        className="rounded-3xl p-4 border border-teal-400/20 relative overflow-hidden"
        style={{
          background:
            'radial-gradient(circle at 85% 20%, rgba(16,185,129,0.22), rgba(7,35,44,0.96) 62%, #07131A 100%)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={currentUser.photoUrl}
              alt={currentUser.displayName}
              referrerPolicy="no-referrer"
              className="w-12 h-12 rounded-full object-cover border-2 border-amber-300/60 shrink-0"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="font-display text-lg font-extrabold text-white truncate">
                  Carrom Arena
                </h1>
                <span className="font-mono-tabular text-xs font-bold text-amber-300 whitespace-nowrap">
                  Lv.{xpInfo.level}
                </span>
              </div>
              <p className="text-xs text-teal-100/75 font-mono-tabular truncate">
                {carromProfile?.elo ?? 1000} MMR · {carromProfile?.wins ?? 0}W / {carromProfile?.losses ?? 0}L · Streak {carromProfile?.winStreak ?? 0}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="px-3 py-1.5 rounded-2xl bg-black/40 border border-amber-400/30 flex items-center gap-1.5 font-mono-tabular">
              <Coins className="w-4 h-4 text-amber-300" />
              <span className="text-sm font-bold text-amber-100">
                {carromVault?.virtualCoins ?? 250}
              </span>
            </div>
            {dailyAvailable && (
              <button
                type="button"
                disabled={claimingDaily}
                onClick={async () => {
                  setClaimingDaily(true);
                  try {
                    await onClaimDaily();
                  } finally {
                    setClaimingDaily(false);
                  }
                }}
                className="min-h-[40px] px-3.5 rounded-2xl bg-amber-400 hover:bg-amber-300 text-zinc-950 font-bold text-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Gift className="w-4 h-4" />
                <span>Claim +{nextDailyReward}</span>
              </button>
            )}
          </div>
        </div>

        {/* XP Bar */}
        <div className="mt-3 space-y-1">
          <div className="flex items-center justify-between text-[11px] text-teal-100/70 font-mono-tabular">
            <span>XP {xpInfo.currentLevelXp} / {xpInfo.nextLevelXp}</span>
            <span>{connected ? 'Realtime Server Connected' : 'Reconnecting...'}</span>
          </div>
          <div className="h-1.5 rounded-full bg-black/45 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-amber-300 transition-all"
              style={{ width: `${xpInfo.progressPct}%` }}
            />
          </div>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {(
          [
            { id: 'play', label: 'Play', icon: Play },
            { id: 'tables', label: `Live Tables (${tables.length})`, icon: Eye },
            { id: 'armory', label: 'Boards & Strikers', icon: Palette },
            { id: 'rankings', label: 'Rankings', icon: Trophy },
            { id: 'profile', label: 'Stats & Badges', icon: Award },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = section === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSection(tab.id)}
              className={`min-h-[42px] px-3.5 rounded-2xl text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-white text-zinc-950'
                  : 'bg-[#151822] text-zinc-300 hover:bg-[#1E2230]'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* PLAY SECTION */}
      {section === 'play' && (
        <div className="space-y-4">
          {/* Ruleset Selector */}
          <div className="rounded-2xl bg-[#13161F] border border-white/10 p-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-bold text-white">Match Ruleset</p>
              <p className="text-[11px] text-zinc-400">
                {ruleset === 'official'
                  ? 'Official ICF: Auto-assign colors, Queen cover, strict last-coin-before-Queen foul.'
                  : 'Casual: Auto-assign colors, flexible 9th coin win without Queen penalty.'}
              </p>
            </div>
            <div className="flex items-center gap-1.5 bg-black/40 p-1 rounded-xl shrink-0">
              {(['official', 'casual'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRuleset(r)}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold capitalize cursor-pointer whitespace-nowrap ${
                    ruleset === r ? 'bg-emerald-400 text-zinc-950' : 'text-zinc-300 hover:text-white'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>

          {/* Active Matchmaking Banner */}
          {queueState.queued && (
            <div className="rounded-2xl bg-emerald-500/15 border border-emerald-400/40 p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="w-3 h-3 rounded-full bg-emerald-400 animate-ping" />
                <div>
                  <p className="text-sm font-bold text-white">
                    Searching {queueState.maxPlayers === 4 ? 'Doubles (2v2)' : '1v1 Quick Match'} ({queueState.ruleset})...
                  </p>
                  <p className="text-xs text-emerald-100/80">
                    Matching by skill ({carromProfile?.elo ?? 1000} MMR) and availability
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={onFillQueueWithBot}
                  className="min-h-[40px] px-3.5 rounded-xl bg-amber-400 text-zinc-950 font-bold text-xs cursor-pointer whitespace-nowrap"
                >
                  Play vs Bot Now
                </button>
                <button
                  type="button"
                  onClick={onLeaveQueue}
                  className="min-h-[40px] px-3.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-semibold text-xs cursor-pointer whitespace-nowrap"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {/* Primary Modes Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {/* A. Quick Match 1v1 */}
            <div className="rounded-3xl bg-[#13161F] border border-white/10 p-4 flex flex-col justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-emerald-300 text-xs font-bold">
                  <Swords className="w-4 h-4" />
                  <span>QUICK MATCH · 1V1</span>
                </div>
                <h2 className="font-display text-base font-bold text-white">
                  Ranked 1v1 Matchmaking
                </h2>
                <p className="text-xs text-zinc-400">
                  Auto-matches you with an online player near your MMR. 28s shot clock.
                </p>
              </div>
              <button
                type="button"
                disabled={queueState.queued}
                onClick={() => onJoinQuickMatch({ ruleset, maxPlayers: 2 })}
                className="w-full min-h-[44px] rounded-2xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 text-zinc-950 font-bold text-sm cursor-pointer whitespace-nowrap"
              >
                Find 1v1 Opponent
              </button>
            </div>

            {/* E. Doubles Mode 2v2 */}
            <div className="rounded-3xl bg-[#13161F] border border-white/10 p-4 flex flex-col justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-amber-300 text-xs font-bold">
                  <Users className="w-4 h-4" />
                  <span>DOUBLES MODE · 2V2</span>
                </div>
                <h2 className="font-display text-base font-bold text-white">
                  Four-Player Team Carrom
                </h2>
                <p className="text-xs text-zinc-400">
                  Opposite seats team up with alternating clockwise turns. Queue or host a 4-seat table.
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={queueState.queued}
                  onClick={() => onJoinQuickMatch({ ruleset, maxPlayers: 4 })}
                  className="flex-1 min-h-[44px] rounded-2xl bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-zinc-950 font-bold text-xs cursor-pointer whitespace-nowrap"
                >
                  Quick 2v2
                </button>
                <button
                  type="button"
                  onClick={() => onCreateRoom({ mode: 'doubles', ruleset, maxPlayers: 4 })}
                  className="flex-1 min-h-[44px] rounded-2xl bg-white/10 hover:bg-white/15 text-white font-semibold text-xs cursor-pointer whitespace-nowrap"
                >
                  Host 2v2 Room
                </button>
              </div>
            </div>

            {/* B. Private Room */}
            <div className="rounded-3xl bg-[#13161F] border border-white/10 p-4 flex flex-col justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-sky-300 text-xs font-bold">
                  <KeyRound className="w-4 h-4" />
                  <span>PRIVATE ROOM</span>
                </div>
                <h2 className="font-display text-base font-bold text-white">
                  Create or Join by Code
                </h2>
                <p className="text-xs text-zinc-400">
                  Share a 6-character table code with friends, ready up, and start together.
                </p>
              </div>
              <div className="space-y-2">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                    placeholder="Enter 6-char code"
                    maxLength={8}
                    className="flex-1 min-h-[44px] px-3 rounded-xl bg-black/45 border border-white/15 text-sm font-mono-tabular uppercase text-white placeholder:text-zinc-500 focus:outline-none focus:border-sky-400"
                  />
                  <button
                    type="button"
                    disabled={joinCode.trim().length < 4}
                    onClick={() => onJoinByCode(joinCode)}
                    className="min-h-[44px] px-4 rounded-xl bg-sky-400 hover:bg-sky-300 disabled:opacity-40 text-zinc-950 font-bold text-xs cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Join
                  </button>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => onCreateRoom({ mode: 'private', ruleset, maxPlayers: 2 })}
                    className="flex-1 min-h-[40px] rounded-xl bg-white/10 hover:bg-white/15 text-white font-semibold text-xs cursor-pointer whitespace-nowrap"
                  >
                    Create 1v1 Room
                  </button>
                  <button
                    type="button"
                    onClick={() => onCreateRoom({ mode: 'private', ruleset, maxPlayers: 4 })}
                    className="flex-1 min-h-[40px] rounded-xl bg-white/10 hover:bg-white/15 text-white font-semibold text-xs cursor-pointer whitespace-nowrap"
                  >
                    Create 2v2 Room
                  </button>
                </div>
              </div>
            </div>

            {/* D. Practice vs AI */}
            <div className="rounded-3xl bg-[#13161F] border border-white/10 p-4 flex flex-col justify-between gap-3">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-rose-300 text-xs font-bold">
                  <Bot className="w-4 h-4" />
                  <span>PRACTICE MODE · NO TIMER</span>
                </div>
                <h2 className="font-display text-base font-bold text-white">
                  Train vs Smart AI
                </h2>
                <div className="flex items-center gap-1.5 pt-1">
                  {(['easy', 'medium', 'hard'] as const).map((diff) => (
                    <button
                      key={diff}
                      type="button"
                      onClick={() => setPracticeDifficulty(diff)}
                      className={`flex-1 min-h-[34px] rounded-xl text-xs font-semibold capitalize cursor-pointer ${
                        practiceDifficulty === diff
                          ? 'bg-rose-400 text-zinc-950'
                          : 'bg-black/40 text-zinc-300 hover:text-white'
                      }`}
                    >
                      {diff}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setPracticePlayers((p) => (p === 2 ? 4 : 2))}
                    className="min-h-[34px] px-3 rounded-xl bg-white/10 text-xs font-semibold text-white cursor-pointer whitespace-nowrap"
                  >
                    {practicePlayers}P
                  </button>
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  onStartPractice({
                    difficulty: practiceDifficulty,
                    ruleset,
                    maxPlayers: practicePlayers,
                  })
                }
                className="w-full min-h-[44px] rounded-2xl bg-white hover:bg-zinc-200 text-zinc-950 font-bold text-sm cursor-pointer whitespace-nowrap"
              >
                Start Practice ({practiceDifficulty})
              </button>
            </div>
          </div>

          {/* C. Play with Friends */}
          <div className="rounded-3xl bg-[#13161F] border border-white/10 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-bold text-white flex items-center gap-2">
                  <UserPlus className="w-4 h-4 text-emerald-300" />
                  <span>Play with Friends</span>
                </h3>
                <p className="text-xs text-zinc-400">
                  Invite online friends directly to a private Carrom table.
                </p>
              </div>
              <span className="text-xs font-mono-tabular text-zinc-400">
                {friendsProfiles.filter((f) => onlineSet.has(f.uid) && !blockedSet.has(f.uid)).length} online
              </span>
            </div>

            {friendsProfiles.length === 0 ? (
              <p className="text-xs text-zinc-500 py-2">
                Add friends in Discover or Friends to challenge them directly here.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {friendsProfiles
                  .filter((f) => !blockedSet.has(f.uid))
                  .slice(0, 8)
                  .map((friend) => {
                    const isOnline = onlineSet.has(friend.uid);
                    const justInvited = invitedFriendUid === friend.uid;
                    return (
                      <div
                        key={friend.uid}
                        className="flex items-center justify-between gap-2 p-2.5 rounded-2xl bg-black/35 border border-white/8"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="relative shrink-0">
                            <img
                              src={friend.photoUrl}
                              alt={friend.displayName}
                              referrerPolicy="no-referrer"
                              className="w-9 h-9 rounded-full object-cover"
                            />
                            <span
                              className={`absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full border-2 border-[#13161F] ${
                                isOnline ? 'bg-emerald-400' : 'bg-zinc-600'
                              }`}
                            />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-white truncate">
                              {friend.displayName}
                            </p>
                            <p className="text-[11px] text-zinc-400 truncate">
                              {isOnline ? 'Online now' : 'Offline'}
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={!isOnline}
                          onClick={() => {
                            onInviteFriend(friend.uid, { ruleset, maxPlayers: 2 });
                            setInvitedFriendUid(friend.uid);
                            setTimeout(() => setInvitedFriendUid(null), 3000);
                          }}
                          className="min-h-[36px] px-3 rounded-xl bg-emerald-400/90 hover:bg-emerald-300 disabled:bg-white/10 disabled:text-zinc-500 text-zinc-950 font-bold text-xs cursor-pointer whitespace-nowrap shrink-0"
                        >
                          {justInvited ? 'Invited!' : 'Challenge'}
                        </button>
                      </div>
                    );
                  })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* LIVE TABLES & SPECTATOR SECTION */}
      {section === 'tables' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs text-zinc-400">
              Watch active Carrom boards live or join open public lobbies.
            </p>
            <button
              type="button"
              onClick={onRefreshTables}
              className="min-h-[36px] px-3 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh</span>
            </button>
          </div>

          {tables.length === 0 ? (
            <div className="rounded-3xl bg-[#13161F] border border-white/10 p-8 text-center space-y-2">
              <Eye className="w-8 h-8 text-zinc-500 mx-auto" />
              <p className="text-sm font-bold text-white">No public Carrom matches live right now</p>
              <p className="text-xs text-zinc-400">
                Start a Quick Match or Host a 2v2 room from the Play tab.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {tables.map((t) => (
                <div
                  key={t.matchId}
                  className="rounded-2xl bg-[#13161F] border border-white/10 p-4 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-white truncate">
                        {t.hostName}'s Table
                      </span>
                      <span className="font-mono-tabular text-[11px] text-amber-300">
                        #{t.code}
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-400 capitalize">
                      {t.ruleset} · {t.maxPlayers === 4 ? '2v2' : '1v1'} · {t.playerCount}/{t.maxPlayers} seated · {t.spectatorCount} watching
                    </p>
                  </div>
                  {t.status === 'lobby' && t.playerCount < t.maxPlayers ? (
                    <button
                      type="button"
                      onClick={() => onJoinMatch(t.matchId)}
                      className="min-h-[38px] px-3.5 rounded-xl bg-emerald-400 text-zinc-950 font-bold text-xs cursor-pointer shrink-0"
                    >
                      Join Seat
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onSpectateMatch(t.matchId)}
                      className="min-h-[38px] px-3.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-semibold text-xs flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Watch</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ARMORY: BOARDS & STRIKERS (COSMETIC ONLY) */}
      {section === 'armory' && (
        <div className="space-y-4">
          <div className="rounded-2xl bg-[#13161F] border border-white/10 p-3 flex items-center justify-between gap-2 text-xs text-zinc-300">
            <span>Cosmetic items customize look & feel only — zero gameplay stat advantage.</span>
            <span className="font-mono-tabular font-bold text-amber-300 shrink-0">
              {carromVault?.virtualCoins ?? 0} Coins
            </span>
          </div>

          {armoryError && (
            <div className="rounded-xl bg-rose-500/15 border border-rose-400/40 px-3 py-2 text-xs text-rose-200">
              {armoryError}
            </div>
          )}

          {/* Strikers */}
          <div className="space-y-2">
            <h3 className="font-display text-sm font-bold text-white flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-amber-300" />
              <span>Striker Designs</span>
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {CARROM_STRIKER_SKINS.map((skin) => {
                const owned = carromVault?.unlockedStrikers.includes(skin.id) ?? skin.price === 0;
                const equipped = (carromProfile?.equippedStriker || 'ivory_star') === skin.id;
                return (
                  <div
                    key={skin.id}
                    className={`rounded-2xl p-3.5 border flex items-center justify-between gap-3 ${
                      equipped
                        ? 'bg-emerald-500/12 border-emerald-400/60'
                        : 'bg-[#13161F] border-white/10'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className="w-10 h-10 rounded-full border-2 shrink-0 flex items-center justify-center shadow-inner"
                        style={{
                          background: `radial-gradient(circle at 32% 30%, ${skin.gradStart}, ${skin.gradMid} 60%, ${skin.gradEdge})`,
                          borderColor: skin.rimStroke,
                        }}
                      >
                        <span
                          className="w-3 h-3 rounded-full"
                          style={{ backgroundColor: skin.emblemFill }}
                        />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-white truncate">{skin.name}</p>
                        <p className="text-[11px] text-zinc-400 truncate">{skin.subtitle}</p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => void handleCosmeticAction('striker', skin.id)}
                      className={`min-h-[36px] px-3 rounded-xl text-xs font-bold cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1 ${
                        equipped
                          ? 'bg-emerald-400 text-zinc-950'
                          : owned
                            ? 'bg-white/12 hover:bg-white/20 text-white'
                            : 'bg-amber-400 hover:bg-amber-300 text-zinc-950'
                      }`}
                    >
                      {equipped ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>Equipped</span>
                        </>
                      ) : owned ? (
                        <span>Equip</span>
                      ) : (
                        <>
                          <Lock className="w-3 h-3" />
                          <span>{skin.price}</span>
                        </>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Board Themes */}
          <div className="space-y-2">
            <h3 className="font-display text-sm font-bold text-white flex items-center gap-1.5">
              <Palette className="w-4 h-4 text-sky-300" />
              <span>Board Themes</span>
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {CARROM_BOARD_THEMES.map((theme) => {
                const owned = carromVault?.unlockedBoards.includes(theme.id) ?? theme.price === 0;
                const equipped = (carromProfile?.equippedBoard || 'classic_birch') === theme.id;
                return (
                  <div
                    key={theme.id}
                    className={`rounded-2xl p-3.5 border flex items-center justify-between gap-3 ${
                      equipped
                        ? 'bg-emerald-500/12 border-emerald-400/60'
                        : 'bg-[#13161F] border-white/10'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className="w-11 h-11 rounded-xl border-4 shrink-0 flex items-center justify-center"
                        style={{
                          backgroundColor: theme.bedMid,
                          borderColor: theme.frameMid,
                        }}
                      >
                        <span
                          className="w-3.5 h-3.5 rounded-full border"
                          style={{
                            backgroundColor: theme.compassPrimary,
                            borderColor: theme.lineStroke,
                          }}
                        />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-white truncate">{theme.name}</p>
                        <p className="text-[11px] text-zinc-400 truncate">{theme.subtitle}</p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => void handleCosmeticAction('board', theme.id)}
                      className={`min-h-[36px] px-3 rounded-xl text-xs font-bold cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1 ${
                        equipped
                          ? 'bg-emerald-400 text-zinc-950'
                          : owned
                            ? 'bg-white/12 hover:bg-white/20 text-white'
                            : 'bg-amber-400 hover:bg-amber-300 text-zinc-950'
                      }`}
                    >
                      {equipped ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>Equipped</span>
                        </>
                      ) : owned ? (
                        <span>Equip</span>
                      ) : (
                        <>
                          <Lock className="w-3 h-3" />
                          <span>{theme.price}</span>
                        </>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* RANKINGS LEADERBOARD */}
      {section === 'rankings' && (
        <div className="rounded-3xl bg-[#13161F] border border-white/10 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-bold text-white flex items-center gap-2">
              <Crown className="w-4 h-4 text-amber-300" />
              <span>Global Carrom Rankings</span>
            </h3>
            <span className="text-xs text-zinc-400">Sorted by MMR</span>
          </div>

          {loadingBoard ? (
            <p className="text-xs text-zinc-400 py-4 text-center">Loading leaderboard...</p>
          ) : leaderboard.length === 0 ? (
            <p className="text-xs text-zinc-400 py-4 text-center">
              Play your first match to climb the rankings!
            </p>
          ) : (
            <div className="space-y-2">
              {leaderboard.map((row, idx) => (
                <div
                  key={row.uid}
                  className={`flex items-center justify-between gap-3 p-2.5 rounded-2xl border ${
                    row.uid === currentUser.uid
                      ? 'bg-emerald-500/12 border-emerald-400/45'
                      : 'bg-black/30 border-white/8'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-6 text-center font-mono-tabular text-xs font-extrabold text-amber-300 shrink-0">
                      #{idx + 1}
                    </span>
                    <img
                      src={row.photoUrl}
                      alt={row.displayName}
                      referrerPolicy="no-referrer"
                      className="w-8 h-8 rounded-full object-cover shrink-0"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-white truncate">
                        {row.displayName}
                        {row.uid === currentUser.uid ? ' (You)' : ''}
                      </p>
                      <p className="text-[11px] text-zinc-400 font-mono-tabular">
                        Lv.{row.level} · {row.wins}W / {row.losses}L · {row.queensCovered} Queens
                      </p>
                    </div>
                  </div>
                  <span className="font-mono-tabular text-sm font-extrabold text-emerald-300 shrink-0">
                    {row.elo}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* STATS, ACHIEVEMENTS, HISTORY, SETTINGS & BLOCKS */}
      {section === 'profile' && (
        <div className="space-y-4">
          {/* Audio & Haptic Controls */}
          <div className="rounded-3xl bg-[#13161F] border border-white/10 p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-sm font-bold text-white">Sound & Feedback</h3>
              <p className="text-xs text-zinc-400">Saved automatically to your account</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void onToggleSound()}
                className={`min-h-[40px] px-3.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                  carromVault?.soundEnabled !== false
                    ? 'bg-emerald-400 text-zinc-950'
                    : 'bg-white/10 text-zinc-300'
                }`}
              >
                {carromVault?.soundEnabled !== false ? (
                  <Volume2 className="w-4 h-4" />
                ) : (
                  <VolumeX className="w-4 h-4" />
                )}
                <span>Sound {carromVault?.soundEnabled !== false ? 'On' : 'Off'}</span>
              </button>
              <button
                type="button"
                onClick={() => void onToggleVibration()}
                className={`min-h-[40px] px-3.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                  carromVault?.vibrationEnabled !== false
                    ? 'bg-emerald-400 text-zinc-950'
                    : 'bg-white/10 text-zinc-300'
                }`}
              >
                <Vibrate className="w-4 h-4" />
                <span>Haptics {carromVault?.vibrationEnabled !== false ? 'On' : 'Off'}</span>
              </button>
            </div>
          </div>

          {/* Match Stats */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono-tabular">
            {[
              { label: 'Matches', value: carromProfile?.matchesPlayed ?? 0 },
              {
                label: 'Win Rate',
                value: carromProfile?.matchesPlayed
                  ? `${Math.round((carromProfile.wins / carromProfile.matchesPlayed) * 100)}%`
                  : '0%',
              },
              { label: 'Coins Sunk', value: carromProfile?.coinsPocketed ?? 0 },
              { label: 'Best Streak', value: carromProfile?.bestStreak ?? 0, icon: Flame },
            ].map((stat) => (
              <div
                key={stat.label}
                className="rounded-2xl bg-[#13161F] border border-white/10 p-3"
              >
                <p className="text-[11px] text-zinc-400">{stat.label}</p>
                <p className="text-lg font-extrabold text-white mt-0.5">{stat.value}</p>
              </div>
            ))}
          </div>

          {/* Achievement Badges */}
          <div className="rounded-3xl bg-[#13161F] border border-white/10 p-4 space-y-3">
            <h3 className="font-display text-sm font-bold text-white">Achievement Badges</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {CARROM_ACHIEVEMENTS.map((b) => {
                const earned = carromProfile?.badges.includes(b.id) ?? false;
                return (
                  <div
                    key={b.id}
                    className={`rounded-2xl p-3 border flex items-center gap-3 ${
                      earned
                        ? 'bg-amber-400/12 border-amber-400/40'
                        : 'bg-black/30 border-white/8 opacity-55'
                    }`}
                  >
                    <span className="text-xl shrink-0">{b.icon}</span>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-white truncate">{b.name}</p>
                      <p className="text-[11px] text-zinc-400 truncate">{b.description}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Match History */}
          <div className="rounded-3xl bg-[#13161F] border border-white/10 p-4 space-y-3">
            <h3 className="font-display text-sm font-bold text-white flex items-center gap-2">
              <History className="w-4 h-4 text-teal-300" />
              <span>Recent Match History</span>
            </h3>
            {history.length === 0 ? (
              <p className="text-xs text-zinc-500">No recorded matches yet.</p>
            ) : (
              <div className="space-y-2">
                {history.map((h) => {
                  const won = h.winnerUid === currentUser.uid;
                  return (
                    <div
                      key={h.matchId}
                      className="rounded-2xl bg-black/35 border border-white/8 p-3 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-white truncate">
                          {won ? 'Victory' : 'Completed'} · {h.mode.replace('_', ' ')} ({h.ruleset})
                        </p>
                        <p className="text-[11px] text-zinc-400 truncate">{h.summary}</p>
                      </div>
                      <span className="font-mono-tabular text-[11px] text-zinc-300 shrink-0">
                        {h.shotsCount} shots
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Blocked Players */}
          {carromVault && carromVault.blockedUids.length > 0 && (
            <div className="rounded-3xl bg-[#13161F] border border-white/10 p-4 space-y-2">
              <h3 className="font-display text-sm font-bold text-white flex items-center gap-2">
                <ShieldBan className="w-4 h-4 text-rose-300" />
                <span>Blocked Players</span>
              </h3>
              <div className="space-y-1.5">
                {carromVault.blockedUids.map((bUid) => {
                  const prof = allKnownProfiles.get(bUid);
                  return (
                    <div
                      key={bUid}
                      className="flex items-center justify-between gap-2 p-2 rounded-xl bg-black/30"
                    >
                      <span className="text-xs text-zinc-200 truncate">
                        {prof?.displayName || bUid}
                      </span>
                      <button
                        type="button"
                        onClick={() => void onUnblockUser(bUid)}
                        className="min-h-[32px] px-3 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold text-white cursor-pointer"
                      >
                        Unblock
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
