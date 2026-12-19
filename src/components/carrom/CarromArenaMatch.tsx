import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Bot,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Crosshair,
  Eye,
  Flag,
  HelpCircle,
  History,
  MessageSquare,
  Play,
  RotateCcw,
  Send,
  Settings,
  ShieldBan,
  Smile,
  Trophy,
  User as UserIcon,
  UserPlus,
  Volume2,
  VolumeX,
  Vibrate,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  CARROM_BASELINE_MAX_X,
  CARROM_BASELINE_MIN_X,
  CARROM_BOARD_SIZE,
  findNearestFreeStrikerX,
  getSeatBaseline,
} from '../../lib/carromPhysics';
import { getCarromRulesCopy } from '../../lib/carromCosmetics';
import {
  playCarromFoulFx,
  playCarromTurnFx,
  playWinFx,
  triggerHaptic,
} from '../../lib/gameAudio';
import type {
  CarromArenaPlayer,
  CarromMatchState,
  CarromRuleset,
  CarromVaultDoc,
  FloatingReaction,
  PlatoGameState,
  PublicProfile,
} from '../../types';
import { CarromBoard, type CarromReplayInput } from '../games/CarromBoard';

interface CarromArenaMatchProps {
  match: CarromMatchState;
  currentUser: PublicProfile;
  carromVault: CarromVaultDoc | null;
  friendsProfiles: PublicProfile[];
  friendUids: Set<string>;
  onlineUids: string[];
  connected: boolean;
  pingMs: number | null;
  floatingReactions: FloatingReaction[];
  lastMatchReward: { matchId: string; coinsEarned: number; xpEarned: number } | null;
  onShoot: (shot: { strikerX: number; vx: number; vy: number }) => void;
  onSendChat: (text: string) => void;
  onSendReaction: (emoji: string) => void;
  onToggleReady: (ready?: boolean) => void;
  onAddBot: () => void;
  onStartLobby: () => void;
  onInviteFriend: (friendUid: string, opts: { ruleset: CarromRuleset; maxPlayers: 2 | 4 }) => void;
  onRematch: () => void;
  onForfeit: () => void;
  onLeave: () => void;
  onSendFriendRequest: (target: PublicProfile) => Promise<void>;
  onReportPlayer: (targetUid: string, reason: string) => Promise<void>;
  onToggleBlockPlayer: (targetUid: string) => Promise<void>;
  onToggleSound: () => Promise<void>;
  onToggleVibration: () => Promise<void>;
}

const REACTION_EMOJIS = ['🔥', '👏', '😎', '😱', '🎯', '👑', '😅', '🤝'];

function CoinBadge({ color }: { color: 'white' | 'black' | 'queen' | 'unassigned' }) {
  if (color === 'unassigned') {
    return (
      <span
        className="w-4 h-4 rounded-full border border-dashed border-white/45 bg-white/10 shrink-0"
        title="Open break"
      />
    );
  }
  const style =
    color === 'white'
      ? 'bg-gradient-to-br from-[#FFFDF8] to-[#CFBFAA] border-[#B2A18A]'
      : color === 'black'
        ? 'bg-gradient-to-br from-[#3C404A] to-[#0D0E12] border-[#5B606E]'
        : 'bg-gradient-to-br from-[#FF6B65] to-[#A61717] border-[#FF9B95]';
  return (
    <span
      className={`inline-flex items-center justify-center w-4 h-4 rounded-full border ${style} shadow-sm shrink-0`}
    >
      <span className="w-2 h-2 rounded-full border border-white/25" />
    </span>
  );
}

export const CarromArenaMatch: React.FC<CarromArenaMatchProps> = ({
  match,
  currentUser,
  carromVault,
  friendsProfiles,
  friendUids,
  onlineUids,
  connected,
  pingMs,
  floatingReactions,
  lastMatchReward,
  onShoot,
  onSendChat,
  onSendReaction,
  onToggleReady,
  onAddBot,
  onStartLobby,
  onInviteFriend,
  onRematch,
  onForfeit,
  onLeave,
  onSendFriendRequest,
  onReportPlayer,
  onToggleBlockPlayer,
  onToggleSound,
  onToggleVibration,
}) => {
  const mySeat = match.players.findIndex((p) => p.uid === currentUser.uid);
  const isSpectator = mySeat < 0;
  const viewerSeat = mySeat >= 0 ? mySeat : 0;
  const totalPlayers = match.maxPlayers;
  const viewerRot = getSeatBaseline(viewerSeat, totalPlayers).viewRot;
  const sliderInverted = viewerRot === 90 || viewerRot === 180;
  const isMyTurn = match.status === 'playing' && mySeat === match.turnIndex;

  const [strikerX, setStrikerX] = useState<number>(match.strikerX || 500);
  const [powerPct, setPowerPct] = useState<number>(72);
  const [aimLocked, setAimLocked] = useState(false);
  const [shootNonce, setShootNonce] = useState(0);
  const [cancelNonce, setCancelNonce] = useState(0);
  const [isAnimating, setIsAnimating] = useState(false);
  const [replayRequest, setReplayRequest] = useState<CarromReplayInput | null>(null);

  const [secondsLeft, setSecondsLeft] = useState<number>(match.turnDurationSec || 0);
  const [callout, setCallout] = useState<{ text: string; kind: CarromMatchState['lastNoticeKind'] } | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  // Bottom drawer / modal states
  const [chatOpen, setChatOpen] = useState(false);
  const [seenChatCount, setSeenChatCount] = useState(match.chat.length);
  const [chatDraft, setChatDraft] = useState('');
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [inspectedPlayer, setInspectedPlayer] = useState<CarromArenaPlayer | null>(null);
  const [reportText, setReportText] = useState('');
  const [reportSent, setReportSent] = useState(false);
  const [friendReqSent, setFriendReqSent] = useState<Record<string, boolean>>({});
  const [resultsDismissed, setResultsDismissed] = useState(false);

  const onlineSet = new Set(onlineUids);
  const blockedSet = new Set(carromVault?.blockedUids || []);

  // Turn countdown timer tick
  useEffect(() => {
    if (match.status !== 'playing' || !match.turnDeadlineAt) {
      setSecondsLeft(0);
      return;
    }
    const update = () => {
      const rem = Math.max(0, Math.ceil((match.turnDeadlineAt! - Date.now()) / 1000));
      setSecondsLeft(rem);
    };
    update();
    const id = window.setInterval(update, 400);
    return () => window.clearInterval(id);
  }, [match.status, match.turnDeadlineAt]);

  // Turn audio & foul notifications
  useEffect(() => {
    if (isMyTurn) {
      playCarromTurnFx();
      triggerHaptic(14);
    }
  }, [isMyTurn, match.turnIndex]);

  useEffect(() => {
    if (match.status === 'finished') {
      setResultsDismissed(false);
      if (mySeat >= 0 && match.winnerTeam === match.players[mySeat]?.team) {
        playWinFx();
      }
    }
  }, [match.status, match.winnerTeam, mySeat]);

  useEffect(() => {
    if (!match.lastEvent) return;
    if (match.lastNoticeKind === 'foul') {
      playCarromFoulFx();
    }
    if (match.lastNoticeKind !== 'normal') {
      setCallout({ text: match.lastEvent, kind: match.lastNoticeKind });
      const t = window.setTimeout(() => setCallout(null), 2600);
      return () => window.clearTimeout(t);
    }
  }, [match.lastEvent, match.lastNoticeKind, match.lastShot?.seq]);

  useEffect(() => {
    if (chatOpen) setSeenChatCount(match.chat.length);
  }, [chatOpen, match.chat.length]);

  const unreadChatCount = chatOpen ? 0 : Math.max(0, match.chat.length - seenChatCount);

  // Convert CarromMatchState to PlatoGameState shape for shared CarromBoard renderer
  const boardGameAdapter: PlatoGameState = useMemo(
    () => ({
      gameId: 'carroms',
      roomId: match.matchId,
      hostUid: match.hostUid,
      status: match.status,
      minPlayers: 2,
      maxPlayers: match.maxPlayers,
      players: match.players.map((p) => ({
        uid: p.uid,
        displayName: p.displayName,
        photoUrl: p.photoUrl,
        isBot: p.isBot,
        seat: p.seat,
      })),
      turnIndex: match.turnIndex,
      winnerUid: match.winnerUid,
      winnerName: match.winnerName,
      lastEvent: match.lastEvent,
      data: {
        coins: match.coins,
        preShotCoins: match.preShotCoins,
        lastShot: match.lastShot,
        queenOwner: match.queenOwner,
        queenPendingSeat: match.queenPendingSeat,
        pocketedCounts: match.pocketedCounts,
        strikerX: match.strikerX,
      },
    }),
    [match]
  );

  const activePlayer = match.players[match.turnIndex];
  const viewerPlayer = match.players[viewerSeat];
  const activeBoardTheme = viewerPlayer?.boardId || 'classic_birch';
  const activeStrikerSkin = activePlayer?.strikerId || viewerPlayer?.strikerId || 'ivory_star';

  const bottomTeamIdx = (viewerSeat % 2) as 0 | 1;
  const topTeamIdx = (bottomTeamIdx === 0 ? 1 : 0) as 0 | 1;

  const teamColorFor = (teamIdx: 0 | 1): 'white' | 'black' | 'unassigned' => {
    if (!match.assignedColors) return 'unassigned';
    return match.assignedColors[teamIdx];
  };

  const getTeamPlayers = (teamIdx: 0 | 1) =>
    match.players.filter((p) => p.team === teamIdx);

  const topPlayers = getTeamPlayers(topTeamIdx);
  const bottomPlayers = getTeamPlayers(bottomTeamIdx);
  const topPrimary = topPlayers[0];
  const bottomPrimary = bottomPlayers.find((p) => p.uid === currentUser.uid) || bottomPlayers[0];

  const sliderValue = sliderInverted ? CARROM_BOARD_SIZE - strikerX : strikerX;
  const nudgeStriker = (deltaView: number) => {
    if (!isMyTurn || isAnimating) return;
    const nextView = Math.max(
      CARROM_BASELINE_MIN_X,
      Math.min(CARROM_BASELINE_MAX_X, sliderValue + deltaView)
    );
    const canonical = sliderInverted ? CARROM_BOARD_SIZE - nextView : nextView;
    setStrikerX(findNearestFreeStrikerX(match.coins, canonical, match.turnIndex, totalPlayers));
  };

  const triggerReplay = (rec: CarromMatchState['shotHistory'][number]) => {
    setHistoryOpen(false);
    setReplayRequest({
      nonce: Date.now() + Math.random(),
      seat: rec.seat,
      strikerX: rec.strikerX,
      vx: rec.vx,
      vy: rec.vy,
      preShotCoins: rec.preShotCoins,
    });
  };

  // ==========================================
  // LOBBY SCREEN (Private / Friends / Doubles Room)
  // ==========================================
  if (match.status === 'lobby') {
    const isHost = match.hostUid === currentUser.uid;
    const myPlayer = match.players.find((p) => p.uid === currentUser.uid);
    const allHumansReady = match.players
      .filter((p) => !p.isBot && p.uid !== match.hostUid)
      .every((p) => p.ready);

    return (
      <div
        className="min-h-[calc(100dvh-7.5rem)] w-full flex flex-col items-center justify-center px-4 py-6"
        style={{
          background:
            'radial-gradient(circle at 50% 30%, #094F5A 0%, #04222A 60%, #021116 100%)',
        }}
      >
        <div className="w-full max-w-md rounded-3xl bg-[#071D24]/95 border border-white/12 p-5 space-y-5 shadow-2xl">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={onLeave}
              className="min-h-[40px] px-3 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Leave</span>
            </button>
            <div className="text-right">
              <p className="text-[11px] uppercase tracking-wider text-teal-200/75 font-bold">
                {match.maxPlayers === 4 ? 'Doubles 2v2' : '1v1 Private Table'} · {match.ruleset}
              </p>
              <div className="flex items-center justify-end gap-2 mt-0.5">
                <span className="font-mono-tabular text-lg font-extrabold text-amber-300">
                  {match.code}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(match.code).catch(() => {});
                    setCopiedCode(true);
                    setTimeout(() => setCopiedCode(false), 1800);
                  }}
                  aria-label="Copy room code"
                  className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                >
                  {copiedCode ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>
          </div>

          {/* Seated Players */}
          <div className="space-y-2">
            <p className="text-xs font-bold text-teal-100/80">
              Seated Players ({match.players.length}/{match.maxPlayers})
            </p>
            <div className="space-y-2">
              {Array.from({ length: match.maxPlayers }).map((_, seatIdx) => {
                const p = match.players[seatIdx];
                const teamLabel = seatIdx % 2 === 0 ? 'Team A' : 'Team B';
                return (
                  <div
                    key={seatIdx}
                    className="rounded-2xl bg-black/35 border border-white/10 p-3 flex items-center justify-between gap-2"
                  >
                    {p ? (
                      <>
                        <div className="flex items-center gap-2.5 min-w-0">
                          <img
                            src={p.photoUrl}
                            alt={p.displayName}
                            referrerPolicy="no-referrer"
                            className="w-9 h-9 rounded-full object-cover shrink-0"
                          />
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-white truncate">
                              {p.displayName}
                              {p.uid === currentUser.uid ? ' (You)' : ''}
                            </p>
                            <p className="text-[11px] text-teal-200/70">
                              Seat {seatIdx + 1} · {teamLabel}
                            </p>
                          </div>
                        </div>
                        <span
                          className={`text-[11px] font-bold px-2.5 py-1 rounded-lg ${
                            p.ready
                              ? 'bg-emerald-400/20 text-emerald-300'
                              : 'bg-white/10 text-zinc-300'
                          }`}
                        >
                          {p.ready ? 'Ready' : 'Waiting'}
                        </span>
                      </>
                    ) : (
                      <div className="flex items-center justify-between w-full">
                        <span className="text-xs text-zinc-400">
                          Seat {seatIdx + 1} · {teamLabel} (Open)
                        </span>
                        {isHost && (
                          <button
                            type="button"
                            onClick={onAddBot}
                            className="min-h-[32px] px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-semibold text-white flex items-center gap-1 cursor-pointer"
                          >
                            <Bot className="w-3.5 h-3.5" />
                            <span>Add Bot</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Invite Online Friends */}
          {friendsProfiles.filter((f) => onlineSet.has(f.uid) && !blockedSet.has(f.uid)).length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs font-bold text-teal-100/80">Invite Online Friends</p>
              <div className="flex gap-2 overflow-x-auto pb-1">
                {friendsProfiles
                  .filter((f) => onlineSet.has(f.uid) && !blockedSet.has(f.uid) && !match.players.some((p) => p.uid === f.uid))
                  .map((f) => (
                    <button
                      key={f.uid}
                      type="button"
                      onClick={() => onInviteFriend(f.uid, { ruleset: match.ruleset, maxPlayers: match.maxPlayers })}
                      className="min-h-[36px] px-3 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold text-white flex items-center gap-1.5 shrink-0 cursor-pointer"
                    >
                      <img src={f.photoUrl} alt={f.displayName} className="w-5 h-5 rounded-full object-cover" />
                      <span>+{f.displayName}</span>
                    </button>
                  ))}
              </div>
            </div>
          )}

          {/* Lobby Controls */}
          <div className="flex gap-2">
            {myPlayer && !isHost && (
              <button
                type="button"
                onClick={() => onToggleReady()}
                className={`flex-1 min-h-[46px] rounded-2xl font-bold text-sm cursor-pointer ${
                  myPlayer.ready
                    ? 'bg-white/12 text-white'
                    : 'bg-emerald-400 text-zinc-950'
                }`}
              >
                {myPlayer.ready ? 'Cancel Ready' : 'Ready Up'}
              </button>
            )}
            {isHost && (
              <button
                type="button"
                disabled={!allHumansReady}
                onClick={onStartLobby}
                className="flex-1 min-h-[46px] rounded-2xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-45 text-zinc-950 font-extrabold text-sm cursor-pointer"
              >
                {match.players.length < match.maxPlayers
                  ? `Start Match (Fill Bots)`
                  : 'Start Match'}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ==========================================
  // ACTIVE PORTRAIT GAMEPLAY SCREEN
  // ==========================================
  const pingLabel = !connected
    ? 'Reconnecting'
    : pingMs === null
      ? 'Connected'
      : pingMs < 110
        ? `${pingMs}ms`
        : `${pingMs}ms Fair`;

  return (
    <div
      className="min-h-[calc(100dvh-7.5rem)] w-full flex flex-col items-center justify-between px-2.5 sm:px-4 py-2 gap-2 relative overflow-hidden"
      style={{
        background:
          'radial-gradient(circle at 50% 42%, #0A5E69 0%, #04252E 58%, #021218 100%)',
      }}
    >
      {/* TOP SECTION: Navigation, Opponent Card, Timer, Network Indicator */}
      <div className="w-full max-w-[460px] flex items-center justify-between gap-2 pt-0.5">
        <button
          type="button"
          onClick={() => {
            if (match.status === 'playing' && !isSpectator) {
              setSettingsOpen(true);
            } else {
              onLeave();
            }
          }}
          aria-label="Back or Match Menu"
          className="w-10 h-10 rounded-full bg-black/35 hover:bg-black/50 border border-white/15 text-white flex items-center justify-center shrink-0 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
        </button>

        {/* Opponent HUD Card (Clickable for Player Profile Card) */}
        <button
          type="button"
          onClick={() => {
            if (topPrimary) {
              setReportSent(false);
              setReportText('');
              setInspectedPlayer(topPrimary);
            }
          }}
          className={`flex-1 min-w-0 px-3 py-1.5 rounded-2xl flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
            match.status === 'playing' && match.turnIndex % 2 === topTeamIdx
              ? 'bg-white/12 border border-amber-300/60'
              : 'bg-black/35 border border-white/10'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <div className="relative shrink-0">
              {topPrimary?.photoUrl ? (
                <img
                  src={topPrimary.photoUrl}
                  alt={topPrimary.displayName}
                  referrerPolicy="no-referrer"
                  className="w-9 h-9 rounded-full object-cover border border-white/25"
                />
              ) : (
                <div className="w-9 h-9 rounded-full bg-zinc-800 flex items-center justify-center">
                  <UserIcon className="w-4 h-4 text-zinc-300" />
                </div>
              )}
              <span
                className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-[#04242D] ${
                  topPrimary?.online ? 'bg-emerald-400' : 'bg-rose-400'
                }`}
              />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-white truncate">
                {topPlayers.map((p) => p.displayName).join(' & ') || 'Opponent'}
              </p>
              <p className="text-[10px] text-teal-100/75 truncate">
                {!topPrimary?.online
                  ? 'Reconnecting...'
                  : match.queenPendingSeat !== null && match.queenPendingSeat % 2 === topTeamIdx
                    ? 'Covering Queen!'
                    : match.dueCoins[topTeamIdx] > 0
                      ? `Due coin: ${match.dueCoins[topTeamIdx]}`
                      : topPrimary.isBot
                        ? `${match.difficulty} AI`
                        : 'Online'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 font-mono-tabular">
            <span className="text-sm font-extrabold text-white">
              {match.pocketedCounts[topTeamIdx] ?? 0}/9
            </span>
            <CoinBadge color={teamColorFor(topTeamIdx)} />
            {match.queenOwner === topTeamIdx && <CoinBadge color="queen" />}
          </div>
        </button>

        {/* Timer & Ping Indicator */}
        <div className="flex flex-col items-end gap-0.5 shrink-0 font-mono-tabular">
          <div
            className={`px-2 py-0.5 rounded-lg text-[10px] font-bold flex items-center gap-1 ${
              connected
                ? 'bg-black/40 text-emerald-300 border border-white/10'
                : 'bg-rose-500/25 text-rose-200 border border-rose-400/40'
            }`}
          >
            {connected ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
            <span>{pingLabel}</span>
          </div>
          {match.status === 'playing' && match.turnDurationSec > 0 ? (
            <span
              className={`text-xs font-extrabold ${
                secondsLeft <= 7 ? 'text-rose-300 animate-pulse' : 'text-amber-200'
              }`}
            >
              {secondsLeft}s
            </span>
          ) : isSpectator ? (
            <span className="text-[10px] text-sky-200 flex items-center gap-1">
              <Eye className="w-3 h-3" /> Watching
            </span>
          ) : (
            <span className="text-[10px] text-teal-200/70 capitalize">{match.ruleset}</span>
          )}
        </div>
      </div>

      {/* Turn Countdown Thin Progress Bar */}
      {match.status === 'playing' && match.turnDurationSec > 0 && (
        <div className="w-full max-w-[460px] h-1 rounded-full bg-black/40 overflow-hidden">
          <div
            className={`h-full transition-all duration-300 ${
              isMyTurn ? 'bg-emerald-400' : 'bg-amber-400'
            }`}
            style={{
              width: `${Math.max(0, Math.min(100, (secondsLeft / match.turnDurationSec) * 100))}%`,
            }}
          />
        </div>
      )}

      {/* CENTRE SECTION: Dominant Square Board + Floating Reactions + Rule Notifications */}
      <div className="w-full flex-1 flex items-center justify-center relative min-h-0">
        {callout && (
          <div
            className={`pointer-events-none absolute top-2 left-1/2 -translate-x-1/2 z-20 px-3.5 py-1.5 rounded-full text-[11px] font-bold shadow-xl whitespace-nowrap max-w-[92%] truncate border ${
              callout.kind === 'foul'
                ? 'bg-rose-950/95 border-rose-400/60 text-rose-100'
                : callout.kind === 'queen'
                  ? 'bg-amber-950/95 border-amber-300/70 text-amber-100'
                  : 'bg-[#041D24]/95 border-emerald-400/50 text-emerald-100'
            }`}
          >
            {callout.text}
          </div>
        )}

        {/* Floating Emoji Reactions */}
        <div className="pointer-events-none absolute inset-x-0 bottom-4 z-30 flex justify-center gap-3 overflow-hidden">
          {floatingReactions.map((r) => (
            <div
              key={r.id}
              className="px-3 py-1 rounded-full bg-black/75 border border-white/15 text-sm font-bold text-white shadow-lg animate-bounce flex items-center gap-1.5"
            >
              <span className="text-lg">{r.emoji}</span>
              <span className="text-[11px] text-zinc-200">{r.displayName}</span>
            </div>
          ))}
        </div>

        <CarromBoard
          game={boardGameAdapter}
          currentUid={currentUser.uid}
          onAction={(act) => {
            if (act.kind === 'shoot') {
              onShoot({
                strikerX: Number(act.strikerX),
                vx: Number(act.vx),
                vy: Number(act.vy),
              });
            }
          }}
          boardThemeId={activeBoardTheme}
          strikerSkinId={activeStrikerSkin}
          assignedColors={match.assignedColors}
          hideChrome={true}
          externalStrikerX={strikerX}
          onExternalStrikerXChange={setStrikerX}
          externalPowerPct={powerPct}
          onAimLockedChange={setAimLocked}
          shootTriggerNonce={shootNonce}
          cancelAimNonce={cancelNonce}
          replayRequest={replayRequest}
          onAnimatingChange={setIsAnimating}
        />
      </div>

      {/* BOTTOM SECTION: Player HUD, Striker Slider, Power Slider, Strike Button, Action Bar */}
      <div className="w-full max-w-[460px] space-y-1.5 pb-0.5">
        {/* Striker Baseline Positioning Slider */}
        <div className="px-2 py-1 rounded-2xl bg-black/40 border border-white/10 flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => nudgeStriker(-22)}
            disabled={!isMyTurn || isAnimating}
            aria-label="Nudge striker left"
            className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/18 disabled:opacity-35 text-white flex items-center justify-center shrink-0 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <div className="flex-1 flex flex-col gap-0.5 min-w-0">
            <div className="flex items-center justify-between text-[10px] font-semibold px-0.5">
              <span className="text-teal-100/90 truncate">
                {isSpectator
                  ? `Spectating · ${activePlayer?.displayName || ''}'s turn`
                  : isAnimating
                    ? 'Shot in play...'
                    : isMyTurn
                      ? aimLocked
                        ? 'Aim locked · Adjust power & tap Strike'
                        : 'Slide striker · Pull back or tap board to aim'
                      : `Waiting for ${activePlayer?.displayName || 'opponent'}...`}
              </span>
            </div>
            <input
              type="range"
              min={CARROM_BASELINE_MIN_X}
              max={CARROM_BASELINE_MAX_X}
              step={2}
              disabled={!isMyTurn || isAnimating}
              value={sliderValue}
              onChange={(e) => {
                const val = Number(e.target.value);
                const canonical = sliderInverted ? CARROM_BOARD_SIZE - val : val;
                setStrikerX(canonical);
              }}
              aria-label="Position striker along baseline"
              className="w-full accent-amber-400 cursor-pointer disabled:opacity-45"
            />
          </div>

          <button
            type="button"
            onClick={() => nudgeStriker(22)}
            disabled={!isMyTurn || isAnimating}
            aria-label="Nudge striker right"
            className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/18 disabled:opacity-35 text-white flex items-center justify-center shrink-0 cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        {/* Shooting Power Slider + Main Strike Button + Cancel Reposition */}
        <div className="px-2.5 py-1.5 rounded-2xl bg-black/40 border border-white/10 flex items-center gap-2">
          <div className="flex-1 min-w-0 flex flex-col gap-0.5">
            <div className="flex items-center justify-between text-[10px] font-semibold">
              <span className="text-teal-100/80">Shot Power</span>
              <span className="font-mono-tabular text-amber-300 font-bold">{powerPct}%</span>
            </div>
            <input
              type="range"
              min={12}
              max={100}
              step={1}
              disabled={!isMyTurn || isAnimating}
              value={powerPct}
              onChange={(e) => setPowerPct(Number(e.target.value))}
              aria-label="Adjust shooting power"
              className="w-full accent-emerald-400 cursor-pointer disabled:opacity-45"
            />
          </div>

          {aimLocked && isMyTurn && !isAnimating && (
            <button
              type="button"
              onClick={() => setCancelNonce((n) => n + 1)}
              aria-label="Cancel aim and reposition"
              className="min-h-[42px] px-3 rounded-xl bg-white/12 hover:bg-white/20 text-xs font-semibold text-white cursor-pointer whitespace-nowrap shrink-0"
            >
              Cancel
            </button>
          )}

          <button
            type="button"
            disabled={!isMyTurn || isAnimating}
            onClick={() => setShootNonce((n) => n + 1)}
            className="min-h-[44px] px-4 rounded-xl bg-gradient-to-r from-emerald-400 to-amber-300 hover:brightness-105 disabled:opacity-40 text-zinc-950 font-extrabold text-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 shadow-md"
          >
            <Crosshair className="w-4 h-4" />
            <span>Strike</span>
          </button>
        </div>

        {/* Player Profile Row + Action Bar (Chat, Emoji, Replay, Help, Settings) */}
        <div className="flex items-center justify-between gap-2">
          {/* Player Identity & Coin Counters */}
          <div
            className={`flex-1 min-w-0 px-2.5 py-1.5 rounded-2xl flex items-center justify-between gap-2 ${
              isMyTurn
                ? 'bg-white/12 border border-emerald-400/55'
                : 'bg-black/35 border border-white/10'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <div className="relative shrink-0">
                <img
                  src={bottomPrimary?.photoUrl || currentUser.photoUrl}
                  alt={bottomPrimary?.displayName || currentUser.displayName}
                  referrerPolicy="no-referrer"
                  className="w-8 h-8 rounded-full object-cover border border-white/25"
                />
                <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 border-2 border-[#04242D]" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold text-white truncate">
                  {bottomPlayers.map((p) => p.displayName).join(' & ') || currentUser.displayName}
                </p>
                <p className="text-[10px] text-teal-100/75 truncate">
                  {match.queenPendingSeat !== null && match.queenPendingSeat % 2 === bottomTeamIdx
                    ? 'Cover Queen now!'
                    : match.dueCoins[bottomTeamIdx] > 0
                      ? `Due coin: ${match.dueCoins[bottomTeamIdx]}`
                      : teamColorFor(bottomTeamIdx) === 'unassigned'
                        ? 'Open break'
                        : `${teamColorFor(bottomTeamIdx).toUpperCase()} team`}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0 font-mono-tabular">
              <span className="text-sm font-extrabold text-white">
                {match.pocketedCounts[bottomTeamIdx] ?? 0}/9
              </span>
              <CoinBadge color={teamColorFor(bottomTeamIdx)} />
              {match.queenOwner === bottomTeamIdx && <CoinBadge color="queen" />}
            </div>
          </div>

          {/* Compact Utility Buttons */}
          <div className="flex items-center gap-1 shrink-0 relative">
            <button
              type="button"
              onClick={() => {
                setEmojiOpen(false);
                setChatOpen((v) => !v);
              }}
              aria-label="Open match chat"
              className="relative w-10 h-10 rounded-xl bg-black/40 hover:bg-black/55 border border-white/12 text-white flex items-center justify-center cursor-pointer"
            >
              <MessageSquare className="w-4 h-4" />
              {unreadChatCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-amber-400 text-zinc-950 text-[10px] font-bold flex items-center justify-center">
                  {unreadChatCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setChatOpen(false);
                setEmojiOpen((v) => !v);
              }}
              aria-label="Send emoji reaction"
              className="w-10 h-10 rounded-xl bg-black/40 hover:bg-black/55 border border-white/12 text-white flex items-center justify-center cursor-pointer"
            >
              <Smile className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setHistoryOpen(true)}
              aria-label="Shot history and replay"
              className="w-10 h-10 rounded-xl bg-black/40 hover:bg-black/55 border border-white/12 text-white flex items-center justify-center cursor-pointer"
            >
              <History className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              aria-label="Help and rules"
              className="w-10 h-10 rounded-xl bg-black/40 hover:bg-black/55 border border-white/12 text-white flex items-center justify-center cursor-pointer"
            >
              <HelpCircle className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Game settings"
              className="w-10 h-10 rounded-xl bg-black/40 hover:bg-black/55 border border-white/12 text-white flex items-center justify-center cursor-pointer"
            >
              <Settings className="w-4 h-4" />
            </button>

            {/* Quick Emoji Reaction Popover */}
            {emojiOpen && (
              <div className="absolute bottom-12 right-0 z-30 rounded-2xl bg-[#071D24]/98 border border-white/15 p-2 shadow-2xl grid grid-cols-4 gap-1.5">
                {REACTION_EMOJIS.map((em) => (
                  <button
                    key={em}
                    type="button"
                    onClick={() => {
                      onSendReaction(em);
                      setEmojiOpen(false);
                    }}
                    className="w-10 h-10 rounded-xl hover:bg-white/15 text-xl flex items-center justify-center cursor-pointer"
                  >
                    {em}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* CHAT MODAL / DRAWER */}
      {chatOpen && (
        <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-end sm:items-center justify-center p-3">
          <div className="w-full max-w-md rounded-3xl bg-[#0B171D] border border-white/15 p-4 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-bold text-white">Table Chat</h3>
              <button
                type="button"
                onClick={() => setChatOpen(false)}
                className="w-8 h-8 rounded-full bg-white/10 text-zinc-300 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="h-56 overflow-y-auto space-y-2 pr-1">
              {match.chat.length === 0 ? (
                <p className="text-xs text-zinc-500 text-center py-8">Say hello to your opponent!</p>
              ) : (
                match.chat.map((m) => (
                  <div
                    key={m.id}
                    className={`p-2.5 rounded-2xl text-xs ${
                      m.uid === currentUser.uid
                        ? 'bg-emerald-500/20 border border-emerald-400/30 ml-8 text-white'
                        : 'bg-white/8 border border-white/8 mr-8 text-zinc-100'
                    }`}
                  >
                    <p className="text-[10px] font-bold text-teal-200/80">{m.displayName}</p>
                    <p className="mt-0.5 break-words">{m.text}</p>
                  </div>
                ))
              )}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!chatDraft.trim()) return;
                onSendChat(chatDraft);
                setChatDraft('');
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                value={chatDraft}
                onChange={(e) => setChatDraft(e.target.value)}
                maxLength={240}
                placeholder="Type a message..."
                className="flex-1 min-h-[42px] px-3 rounded-xl bg-black/45 border border-white/15 text-xs text-white focus:outline-none focus:border-emerald-400"
              />
              <button
                type="submit"
                className="min-h-[42px] px-4 rounded-xl bg-emerald-400 text-zinc-950 font-bold text-xs flex items-center gap-1 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            </form>
          </div>
        </div>
      )}

      {/* SHOT HISTORY & REPLAY MODAL */}
      {historyOpen && (
        <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-end sm:items-center justify-center p-3">
          <div className="w-full max-w-md rounded-3xl bg-[#0B171D] border border-white/15 p-4 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-bold text-white flex items-center gap-2">
                <History className="w-4 h-4 text-amber-300" />
                <span>Shot History & Replay</span>
              </h3>
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                className="w-8 h-8 rounded-full bg-white/10 text-zinc-300 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
              {match.shotHistory.length === 0 ? (
                <p className="text-xs text-zinc-500 text-center py-6">No shots played yet.</p>
              ) : (
                [...match.shotHistory].reverse().map((rec) => (
                  <div
                    key={rec.seq}
                    className="rounded-2xl bg-black/35 border border-white/10 p-2.5 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-white truncate">
                        #{rec.seq} · {rec.displayName}
                      </p>
                      <p className="text-[11px] text-zinc-400 truncate">{rec.summary}</p>
                    </div>
                    <button
                      type="button"
                      disabled={isAnimating}
                      onClick={() => triggerReplay(rec)}
                      className="min-h-[34px] px-3 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-40 text-zinc-950 font-bold text-xs flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      <Play className="w-3 h-3" />
                      <span>Replay</span>
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* HELP / RULES MODAL */}
      {helpOpen && (
        <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-3xl bg-[#0B171D] border border-white/15 p-5 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-white">Carrom Rules & Controls</h3>
              <button
                type="button"
                onClick={() => setHelpOpen(false)}
                className="w-8 h-8 rounded-full bg-white/10 text-zinc-300 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-1.5 text-xs text-teal-50/90">
              {getCarromRulesCopy(match.ruleset, match.maxPlayers).map((line, i) => (
                <p key={i} className={i === 0 ? 'font-bold text-amber-300' : ''}>
                  {line}
                </p>
              ))}
              <p className="pt-2 text-zinc-300 border-t border-white/10">
                Controls: Slide the striker on the baseline, then either pull back & release directly OR tap any target on the board, dial Power %, and press Strike.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* SETTINGS & LEAVE MODAL */}
      {settingsOpen && (
        <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-3xl bg-[#0B171D] border border-white/15 p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-white">Match Settings</h3>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="w-8 h-8 rounded-full bg-white/10 text-zinc-300 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => void onToggleSound()}
                className="w-full min-h-[44px] px-4 rounded-2xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white flex items-center justify-between cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  {carromVault?.soundEnabled !== false ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                  <span>Sound Effects</span>
                </span>
                <span className="text-emerald-300">
                  {carromVault?.soundEnabled !== false ? 'On' : 'Off'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => void onToggleVibration()}
                className="w-full min-h-[44px] px-4 rounded-2xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white flex items-center justify-between cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Vibrate className="w-4 h-4" />
                  <span>Vibration Feedback</span>
                </span>
                <span className="text-emerald-300">
                  {carromVault?.vibrationEnabled !== false ? 'On' : 'Off'}
                </span>
              </button>

              {!isSpectator && match.status === 'playing' ? (
                <button
                  type="button"
                  onClick={() => {
                    setSettingsOpen(false);
                    onForfeit();
                  }}
                  className="w-full min-h-[44px] px-4 rounded-2xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-xs font-bold text-rose-200 flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Flag className="w-4 h-4" />
                  <span>Resign & Exit Match</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onLeave}
                  className="w-full min-h-[44px] px-4 rounded-2xl bg-white/15 text-xs font-bold text-white cursor-pointer"
                >
                  Leave Table
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* PLAYER PROFILE CARD MODAL (Friend Request, Report, Block) */}
      {inspectedPlayer && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-3xl bg-[#0B171D] border border-white/15 p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3 min-w-0">
                <img
                  src={inspectedPlayer.photoUrl}
                  alt={inspectedPlayer.displayName}
                  referrerPolicy="no-referrer"
                  className="w-12 h-12 rounded-full object-cover border border-white/25"
                />
                <div className="min-w-0">
                  <p className="font-display text-sm font-bold text-white truncate">
                    {inspectedPlayer.displayName}
                  </p>
                  <p className="text-xs text-zinc-400 font-mono-tabular">
                    @{inspectedPlayer.username} · {inspectedPlayer.mmr} MMR
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInspectedPlayer(null)}
                className="w-8 h-8 rounded-full bg-white/10 text-zinc-300 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!inspectedPlayer.isBot && inspectedPlayer.uid !== currentUser.uid && (
              <div className="space-y-3">
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={friendUids.has(inspectedPlayer.uid) || friendReqSent[inspectedPlayer.uid]}
                    onClick={async () => {
                      await onSendFriendRequest({
                        uid: inspectedPlayer.uid,
                        displayName: inspectedPlayer.displayName,
                        username: inspectedPlayer.username,
                        age: 21,
                        location: '',
                        bio: '',
                        socialHandle: '',
                        socialPlatform: 'none',
                        photoUrl: inspectedPlayer.photoUrl,
                        photos: [inspectedPlayer.photoUrl],
                        interests: [],
                        isDiscoverable: true,
                        isBoosted: false,
                      });
                      setFriendReqSent((prev) => ({ ...prev, [inspectedPlayer.uid]: true }));
                    }}
                    className="flex-1 min-h-[40px] rounded-xl bg-emerald-400 disabled:bg-white/10 disabled:text-zinc-400 text-zinc-950 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>
                      {friendUids.has(inspectedPlayer.uid)
                        ? 'Friends'
                        : friendReqSent[inspectedPlayer.uid]
                          ? 'Request Sent'
                          : 'Add Friend'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void onToggleBlockPlayer(inspectedPlayer.uid)}
                    className={`min-h-[40px] px-3.5 rounded-xl font-semibold text-xs flex items-center gap-1.5 cursor-pointer ${
                      blockedSet.has(inspectedPlayer.uid)
                        ? 'bg-rose-500 text-white'
                        : 'bg-white/10 text-rose-200'
                    }`}
                  >
                    <ShieldBan className="w-3.5 h-3.5" />
                    <span>{blockedSet.has(inspectedPlayer.uid) ? 'Blocked' : 'Block'}</span>
                  </button>
                </div>

                {/* Report form */}
                <div className="pt-2 border-t border-white/10 space-y-2">
                  <p className="text-[11px] font-semibold text-zinc-300">Report Player</p>
                  {reportSent ? (
                    <p className="text-xs text-emerald-300">Report submitted. Thank you for keeping Carrom fair.</p>
                  ) : (
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={reportText}
                        onChange={(e) => setReportText(e.target.value)}
                        placeholder="Reason (e.g. stalling, chat)"
                        maxLength={200}
                        className="flex-1 min-h-[38px] px-3 rounded-xl bg-black/45 border border-white/15 text-xs text-white"
                      />
                      <button
                        type="button"
                        disabled={reportText.trim().length < 2}
                        onClick={async () => {
                          await onReportPlayer(inspectedPlayer.uid, reportText);
                          setReportSent(true);
                        }}
                        className="min-h-[38px] px-3 rounded-xl bg-rose-500/80 disabled:opacity-40 text-white font-bold text-xs cursor-pointer"
                      >
                        Report
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MATCH RESULTS & REMATCH MODAL */}
      {match.status === 'finished' && !resultsDismissed && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-3xl bg-[#0B171D] border border-amber-300/35 p-6 text-center space-y-4 shadow-2xl">
            <div className="w-14 h-14 rounded-full bg-amber-400/20 border border-amber-300/50 flex items-center justify-center mx-auto">
              <Trophy className="w-7 h-7 text-amber-300" />
            </div>

            <div className="space-y-1">
              <p className="text-xs uppercase tracking-wider font-bold text-emerald-300">
                {mySeat >= 0 && match.winnerTeam === match.players[mySeat]?.team
                  ? 'Victory!'
                  : isSpectator
                    ? 'Match Complete'
                    : 'Match Over'}
              </p>
              <h2 className="font-display text-xl font-extrabold text-white">
                {match.winnerName} Won!
              </h2>
              <p className="text-xs text-zinc-300">{match.lastEvent}</p>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs font-mono-tabular">
              <div className="rounded-2xl bg-black/40 border border-white/10 p-2.5">
                <p className="text-zinc-400 text-[10px]">Final Score</p>
                <p className="text-sm font-bold text-white">
                  {match.pocketedCounts[0]} – {match.pocketedCounts[1]}
                </p>
              </div>
              <div className="rounded-2xl bg-black/40 border border-white/10 p-2.5">
                <p className="text-zinc-400 text-[10px]">Earned</p>
                <p className="text-sm font-bold text-amber-300">
                  {lastMatchReward?.matchId === match.matchId
                    ? `+${lastMatchReward.coinsEarned} Coins · +${lastMatchReward.xpEarned} XP`
                    : 'Recorded'}
                </p>
              </div>
            </div>

            <div className="space-y-2 pt-1">
              {!isSpectator && (
                <button
                  type="button"
                  onClick={onRematch}
                  disabled={match.rematchVotes.includes(currentUser.uid)}
                  className="w-full min-h-[44px] rounded-2xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-60 text-zinc-950 font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>
                    {match.rematchVotes.includes(currentUser.uid)
                      ? `Waiting for Opponent (${match.rematchVotes.length}/${match.players.filter((p) => !p.isBot).length})`
                      : 'Rematch'}
                  </span>
                </button>
              )}

              <div className="flex gap-2">
                {match.shotHistory.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setResultsDismissed(true);
                      triggerReplay(match.shotHistory[match.shotHistory.length - 1]);
                    }}
                    className="flex-1 min-h-[40px] rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white cursor-pointer"
                  >
                    Replay Last Shot
                  </button>
                )}
                <button
                  type="button"
                  onClick={onLeave}
                  className="flex-1 min-h-[40px] rounded-xl bg-white/15 hover:bg-white/25 text-xs font-bold text-white cursor-pointer"
                >
                  Back to Hub
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
