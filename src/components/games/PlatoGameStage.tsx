import React, { useEffect, useState } from 'react';
import {
  Bot,
  Check,
  Gamepad2,
  MessageCircle,
  Play,
  RotateCcw,
  Trophy,
  UserMinus,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { PlatoGameId, PlatoGameState, RoomParticipant } from '../../types';
import { playWinFx, setGameAudioMuted } from '../../lib/gameAudio';
import { getPlatoGameMeta, PLATO_GAMES_CATALOG } from './catalog';
import {
  CheckersBoard,
  ChessBoard,
  Connect4Board,
  LudoBoard,
  ReversiBoard,
} from './PlatoBoardsCore';
import { CarromBoard } from './CarromBoard';
import {
  BankrollBoard,
  DotsBoard,
  OchoBoard,
  SeaBattleBoard,
  WordGuessBoard,
} from './PlatoBoardsExtra';

interface PlatoGamePickerModalProps {
  open: boolean;
  activeGameId?: PlatoGameId | null;
  isHost?: boolean;
  currentUid?: string;
  roomParticipants?: RoomParticipant[];
  onSelectGame: (gameId: PlatoGameId, selectedPlayerUids?: string[], maxPlayers?: number) => void;
  onClose: () => void;
}

export const PlatoGamePickerModal: React.FC<PlatoGamePickerModalProps> = ({
  open,
  activeGameId,
  isHost = false,
  currentUid,
  roomParticipants = [],
  onSelectGame,
  onClose,
}) => {
  const [selectedUids, setSelectedUids] = useState<string[]>([]);
  const [pendingSizeGame, setPendingSizeGame] = useState<'carroms' | 'ocho' | null>(null);

  useEffect(() => {
    if (open) {
      setSelectedUids(currentUid ? [currentUid] : []);
      setPendingSizeGame(null);
    }
  }, [open, currentUid]);

  if (!open) return null;

  const otherParticipants = roomParticipants.filter((p) => p.uid !== currentUid);

  const togglePlayer = (uid: string) => {
    setSelectedUids((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
    );
  };

  const launchGame = (gameId: PlatoGameId, maxPlayers?: number) => {
    onSelectGame(
      gameId,
      isHost && selectedUids.length > 0 ? selectedUids : undefined,
      maxPlayers
    );
    setPendingSizeGame(null);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-xl bg-[#131620] border border-white/12 rounded-t-3xl sm:rounded-3xl p-5 space-y-4 max-h-[86dvh] flex flex-col shadow-2xl">
        <div className="flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-2xl bg-violet-600/25 text-violet-300 flex items-center justify-center">
              <Gamepad2 className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-display text-lg font-bold text-white">
                {pendingSizeGame === 'carroms'
                  ? 'Carroms · Select Players'
                  : pendingSizeGame === 'ocho'
                    ? 'Ocho · Select Players'
                    : 'Plato Games'}
              </h3>
              <p className="text-xs text-zinc-400">
                {pendingSizeGame
                  ? 'Choose how many players for this match'
                  : isHost && otherParticipants.length > 0
                    ? 'Select live players below or let anyone tap Join'
                    : 'Pick a game — live viewers can tap Join or play vs Bot'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close games menu"
            className="min-w-[40px] min-h-[40px] rounded-full bg-[#1E2230] text-zinc-300 hover:text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {isHost && otherParticipants.length > 0 && (
          <div className="p-3 rounded-2xl bg-[#181C28] border border-white/10 space-y-2 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-violet-300" />
                <span>Select Players in Live ({selectedUids.length} selected)</span>
              </span>
              <span className="text-[11px] text-zinc-400">Optional</span>
            </div>
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
              {roomParticipants.map((p) => {
                const picked = selectedUids.includes(p.uid);
                return (
                  <button
                    key={p.uid}
                    type="button"
                    onClick={() => togglePlayer(p.uid)}
                    className={`h-8 pl-1 pr-2.5 rounded-full border text-xs font-semibold flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer ${
                      picked
                        ? 'bg-white text-zinc-950 border-white'
                        : 'bg-[#121520] text-zinc-300 border-white/10 hover:border-white/25'
                    }`}
                  >
                    <img
                      src={p.photoUrl}
                      alt={p.displayName}
                      referrerPolicy="no-referrer"
                      className="w-6 h-6 rounded-full object-cover shrink-0"
                    />
                    <span className="max-w-[84px] truncate">
                      {p.uid === currentUid ? 'You' : p.displayName}
                    </span>
                    {picked && <Check className="w-3.5 h-3.5 shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {pendingSizeGame ? (
          <div className="space-y-4 py-2">
            {pendingSizeGame === 'carroms' ? (
              <div className="grid grid-cols-2 gap-3">
                {([2, 4] as const).map((seats) => (
                  <button
                    key={seats}
                    type="button"
                    onClick={() => launchGame('carroms', seats)}
                    className="p-4 rounded-2xl bg-gradient-to-br from-teal-500/20 to-amber-500/15 bg-[#181C28] border border-white/15 hover:border-white/40 text-left space-y-1 transition-colors cursor-pointer"
                  >
                    <p className="font-display text-lg font-bold text-white">{seats} Players</p>
                    <p className="text-xs text-zinc-300">
                      {seats === 2 ? '1v1 Classic Carroms' : '2v2 Doubles Teams'}
                    </p>
                  </button>
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-4 gap-2.5">
                {[2, 3, 4, 5, 6, 7, 8].map((seats) => (
                  <button
                    key={seats}
                    type="button"
                    onClick={() => launchGame('ocho', seats)}
                    className="min-h-[56px] rounded-2xl bg-gradient-to-br from-violet-500/20 to-pink-500/15 bg-[#181C28] border border-white/15 hover:border-white/40 text-white font-display font-bold text-base flex flex-col items-center justify-center transition-colors cursor-pointer"
                  >
                    <span>{seats}</span>
                    <span className="text-[10px] font-normal text-zinc-300">Players</span>
                  </button>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={() => setPendingSizeGame(null)}
              className="w-full min-h-[42px] rounded-full bg-[#1E2230] hover:bg-[#272C3E] text-zinc-200 text-xs font-semibold cursor-pointer"
            >
              Back to all games
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5 overflow-y-auto pr-1 pb-2">
            {PLATO_GAMES_CATALOG.map((g) => {
              const isActive = g.id === activeGameId;
              return (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => {
                    if (g.id === 'carroms' || g.id === 'ocho') {
                      setPendingSizeGame(g.id);
                      return;
                    }
                    launchGame(g.id);
                  }}
                  className={`text-left p-3.5 rounded-2xl border transition-colors cursor-pointer flex flex-col gap-1.5 ${
                    isActive
                      ? 'bg-white text-zinc-950 border-white'
                      : `bg-gradient-to-br ${g.accentBg} bg-[#181C28] border-white/10 hover:border-white/25 text-white`
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xl">{g.badgeIcon}</span>
                    <span
                      className={`text-[10px] font-semibold ${
                        isActive ? 'text-zinc-600' : 'text-zinc-400'
                      }`}
                    >
                      {g.playersLabel}
                    </span>
                  </div>
                  <p className="font-display text-sm font-bold leading-tight">{g.name}</p>
                  <p
                    className={`text-[11px] leading-snug line-clamp-2 ${
                      isActive ? 'text-zinc-700' : 'text-zinc-300'
                    }`}
                  >
                    {g.tagline}
                  </p>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

interface PlatoGameStageProps {
  game: PlatoGameState;
  currentUid: string;
  isHost: boolean;
  roomParticipants: RoomParticipant[];
  isStandalone?: boolean;
  tableCode?: string;
  chatUnreadCount?: number;
  onOpenChat?: () => void;
  onOpenInvite?: () => void;
  onJoinSeat: () => void;
  onAssignPlayer: (targetUid: string) => void;
  onRemovePlayer: (targetUid: string) => void;
  onAddBot: (count?: number | 'fill') => void;
  onSetMaxPlayers?: (maxPlayers: number) => void;
  onBeginGame?: () => void;
  onAction: (action: Record<string, unknown>) => void;
  onResetGame: () => void;
  onCloseGame: () => void;
  onOpenPicker: () => void;
}

export const PlatoGameStage: React.FC<PlatoGameStageProps> = ({
  game,
  currentUid,
  isHost,
  roomParticipants,
  isStandalone = false,
  tableCode,
  chatUnreadCount = 0,
  onOpenChat,
  onOpenInvite,
  onJoinSeat,
  onAssignPlayer,
  onRemovePlayer,
  onAddBot,
  onSetMaxPlayers,
  onBeginGame,
  onAction,
  onResetGame,
  onCloseGame,
  onOpenPicker,
}) => {
  const [muted, setMuted] = useState(false);
  const [rosterOpen, setRosterOpen] = useState(false);
  const meta = getPlatoGameMeta(game.gameId);
  const amSeated = game.players.some((p) => p.uid === currentUid);
  const hasBotSeat = game.players.some((p) => p.isBot);
  const hasRoomForHuman = game.players.length < game.maxPlayers || hasBotSeat;
  const canJoinSeat = !amSeated && hasRoomForHuman;
  const canAddBot = game.players.length < game.maxPlayers && game.status !== 'finished';
  const canStartLobby =
    game.status === 'lobby' &&
    Boolean(onBeginGame) &&
    game.players.length >= game.minPlayers &&
    game.players.length < game.maxPlayers &&
    (game.gameId !== 'carroms' || game.players.length === 2 || game.players.length === 4);
  const activePlayer = game.players[game.turnIndex];
  const isMyTurn = game.status === 'playing' && activePlayer?.uid === currentUid;

  useEffect(() => {
    setGameAudioMuted(muted);
  }, [muted]);

  useEffect(() => {
    if (game.status === 'finished') {
      playWinFx();
    }
  }, [game.status, game.winnerUid]);

  const renderBoard = () => {
    const props = { game, currentUid, onAction };
    switch (game.gameId) {
      case 'carroms':
        return <CarromBoard {...props} />;
      case 'ludo':
        return <LudoBoard {...props} />;
      case 'ocho':
        return <OchoBoard {...props} />;
      case 'chess':
        return <ChessBoard {...props} />;
      case 'checkers':
        return <CheckersBoard {...props} />;
      case 'connect4':
        return <Connect4Board {...props} />;
      case 'reversi':
        return <ReversiBoard {...props} />;
      case 'seabattle':
        return <SeaBattleBoard {...props} />;
      case 'dots':
        return <DotsBoard {...props} />;
      case 'bankroll':
        return <BankrollBoard {...props} />;
      case 'wordguess':
        return <WordGuessBoard {...props} />;
    }
  };

  const renderLiveRoster = () => {
    const othersInRoom = roomParticipants.filter(
      (rp) => !game.players.some((gp) => gp.uid === rp.uid)
    );
    if (roomParticipants.length <= 1 && !isHost) return null;
    return (
      <div className="w-full max-w-md rounded-2xl bg-[#151824] border border-white/10 p-3 space-y-2 text-left">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-white flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-violet-300" />
            <span>
              {isHost ? 'Select Live Participants to Play' : 'Players in Live'}
            </span>
          </span>
          <span className="text-[11px] font-mono-tabular text-zinc-400">
            {game.players.length}/{game.maxPlayers} seated
          </span>
        </div>

        <div className="space-y-1.5 max-h-40 overflow-y-auto pr-0.5">
          {roomParticipants.map((rp) => {
            const seated = game.players.some((gp) => gp.uid === rp.uid);
            const isMe = rp.uid === currentUid;
            return (
              <div
                key={rp.uid}
                className="px-2.5 py-1.5 rounded-xl bg-[#1C2030] flex items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <img
                    src={rp.photoUrl}
                    alt={rp.displayName}
                    referrerPolicy="no-referrer"
                    className="w-7 h-7 rounded-full object-cover shrink-0"
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-white truncate">
                      {rp.displayName} {isMe ? '(You)' : ''}
                    </p>
                    <p className="text-[10px] text-zinc-400">
                      {seated ? 'Seated in game' : rp.role === 'stage' ? 'On stage' : 'Watching'}
                    </p>
                  </div>
                </div>

                <div className="shrink-0">
                  {seated ? (
                    (isHost || isMe) && (
                      <button
                        type="button"
                        onClick={() => onRemovePlayer(rp.uid)}
                        className="h-7 px-2.5 rounded-full bg-rose-600/20 hover:bg-rose-600/40 text-rose-200 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <UserMinus className="w-3 h-3" />
                        <span>{isMe ? 'Leave' : 'Remove'}</span>
                      </button>
                    )
                  ) : isHost ? (
                    <button
                      type="button"
                      disabled={!hasRoomForHuman}
                      onClick={() => onAssignPlayer(rp.uid)}
                      className="h-7 px-2.5 rounded-full bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-zinc-950 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <UserPlus className="w-3 h-3" />
                      <span>{hasBotSeat && game.players.length >= game.maxPlayers ? 'Swap Bot' : 'Select'}</span>
                    </button>
                  ) : isMe && hasRoomForHuman ? (
                    <button
                      type="button"
                      onClick={onJoinSeat}
                      className="h-7 px-2.5 rounded-full bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <UserPlus className="w-3 h-3" />
                      <span>Join</span>
                    </button>
                  ) : (
                    <span className="text-[10px] text-zinc-500 px-1.5">Watching</span>
                  )}
                </div>
              </div>
            );
          })}

          {othersInRoom.length === 0 && (
            <p className="text-[11px] text-zinc-400 text-center py-1">
              More viewers who join your live will appear here so you can add them.
            </p>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="flex-1 min-h-0 w-full rounded-2xl bg-[#10131C]/95 border border-white/10 flex flex-col overflow-hidden">
      {/* Compact Game Top Bar */}
      <div className="px-3 py-2 border-b border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-base shrink-0">{meta.badgeIcon}</span>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <p className="font-display text-xs sm:text-sm font-bold text-white truncate">
                {meta.name}
              </p>
              {tableCode && (
                <span className="px-1.5 py-0.5 rounded bg-white/10 font-mono-tabular text-[10px] font-bold text-zinc-200 shrink-0">
                  #{tableCode}
                </span>
              )}
            </div>
            <p className="text-[11px] text-zinc-400 truncate">{game.lastEvent}</p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onOpenChat && (
            <button
              type="button"
              onClick={onOpenChat}
              aria-label="Open game chat"
              title={isStandalone ? 'Game Chat' : 'Live Chat'}
              className="relative h-8 px-2.5 rounded-full bg-violet-600/25 hover:bg-violet-600/40 border border-violet-400/35 text-violet-100 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Chat</span>
              {chatUnreadCount > 0 && (
                <span className="min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center">
                  {chatUnreadCount > 9 ? '9+' : chatUnreadCount}
                </span>
              )}
            </button>
          )}
          {onOpenInvite && (
            <button
              type="button"
              onClick={onOpenInvite}
              aria-label="Invite friends"
              title="Invite friends to play"
              className="h-8 px-2.5 rounded-full bg-[#1B1F2C] hover:bg-[#252A3B] text-emerald-300 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Invite</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setMuted((m) => !m)}
            aria-label={muted ? 'Unmute game sounds' : 'Mute game sounds'}
            className="w-8 h-8 rounded-full bg-[#1B1F2C] hover:bg-[#252A3B] text-zinc-300 flex items-center justify-center cursor-pointer"
          >
            {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={onOpenPicker}
            className="h-8 px-2.5 rounded-full bg-[#1B1F2C] hover:bg-[#252A3B] text-zinc-200 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
          >
            <Gamepad2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Switch</span>
          </button>
          <button
            type="button"
            onClick={onResetGame}
            title="Restart match"
            aria-label="Restart match"
            className="w-8 h-8 rounded-full bg-[#1B1F2C] hover:bg-[#252A3B] text-zinc-300 flex items-center justify-center cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onCloseGame}
            title="Exit game"
            aria-label="Exit game"
            className="w-8 h-8 rounded-full bg-rose-600/80 hover:bg-rose-500 text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Seated Players & Quick Join / Host Select Bar */}
      <div className="px-3 py-2 border-b border-white/[0.06] flex items-center justify-between gap-2 overflow-x-auto no-scrollbar shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          {game.players.map((p, idx) => {
            const active = game.status === 'playing' && game.turnIndex === idx;
            const canRemove = isHost || p.uid === currentUid;
            return (
              <div
                key={p.uid}
                className={`h-7 pl-2 pr-1.5 rounded-full text-[11px] font-semibold flex items-center gap-1 shrink-0 border ${
                  active
                    ? 'bg-white text-zinc-950 border-white'
                    : 'bg-[#181B26] text-zinc-300 border-white/10'
                }`}
              >
                {p.isBot && <Bot className="w-3 h-3 shrink-0" />}
                <span className="truncate max-w-[76px]">{p.displayName}</span>
                {canRemove && (
                  <button
                    type="button"
                    onClick={() => onRemovePlayer(p.uid)}
                    title={p.uid === currentUid ? 'Leave seat' : `Remove ${p.displayName}`}
                    aria-label={p.uid === currentUid ? 'Leave seat' : `Remove ${p.displayName}`}
                    className={`w-4 h-4 rounded-full flex items-center justify-center cursor-pointer ${
                      active
                        ? 'hover:bg-zinc-200 text-zinc-700'
                        : 'hover:bg-white/15 text-zinc-400 hover:text-white'
                    }`}
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                )}
              </div>
            );
          })}
          {isMyTurn && (
            <span className="text-[11px] font-bold text-emerald-300 ml-1 shrink-0">
              Your turn
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {game.gameId === 'carroms' && onSetMaxPlayers && game.status !== 'finished' && (
            <div className="flex items-center gap-0.5 p-0.5 rounded-full bg-[#181B26] border border-white/15 shrink-0">
              {([2, 4] as const).map((seats) => {
                const humanCount = game.players.filter((p) => !p.isBot).length;
                return (
                  <button
                    key={seats}
                    type="button"
                    disabled={seats < humanCount}
                    onClick={() => onSetMaxPlayers(seats)}
                    className={`h-6 px-2 rounded-full text-[11px] font-bold font-mono-tabular whitespace-nowrap transition-colors cursor-pointer disabled:opacity-35 ${
                      game.maxPlayers === seats
                        ? 'bg-white text-zinc-950'
                        : 'text-zinc-300 hover:text-white'
                    }`}
                  >
                    {seats}P
                  </button>
                );
              })}
            </div>
          )}
          {game.gameId === 'ocho' && onSetMaxPlayers && game.status !== 'finished' && (
            <select
              aria-label="Ocho player count"
              value={game.maxPlayers}
              onChange={(e) => onSetMaxPlayers(Number(e.target.value))}
              className="h-7 px-2 rounded-full bg-[#181B26] border border-white/15 text-[11px] font-bold text-white cursor-pointer shrink-0 focus:outline-none focus:border-white/40"
            >
              {[2, 3, 4, 5, 6, 7, 8].map((seats) => {
                const humanCount = game.players.filter((p) => !p.isBot).length;
                return (
                  <option
                    key={seats}
                    value={seats}
                    disabled={seats < humanCount}
                    className="bg-[#131620] text-white"
                  >
                    {seats}P Table
                  </option>
                );
              })}
            </select>
          )}
          {canStartLobby && (
            <button
              type="button"
              onClick={onBeginGame}
              className="h-7 px-3 rounded-full bg-emerald-400 hover:bg-emerald-300 text-zinc-950 text-[11px] font-bold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="w-3 h-3 fill-current" />
              <span>Start ({game.players.length}P)</span>
            </button>
          )}
          {canJoinSeat && (
            <button
              type="button"
              onClick={onJoinSeat}
              className="h-7 px-3 rounded-full bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-[11px] font-bold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <UserPlus className="w-3 h-3" />
              <span>Join</span>
            </button>
          )}
          {isHost && (
            <button
              type="button"
              onClick={() => setRosterOpen((v) => !v)}
              className={`h-7 px-2.5 rounded-full text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer ${
                rosterOpen
                  ? 'bg-violet-600 text-white'
                  : 'bg-[#222738] hover:bg-[#2D344A] text-zinc-200'
              }`}
            >
              <Users className="w-3 h-3" />
              <span>Players</span>
            </button>
          )}
          {canAddBot && (
            <>
              <button
                type="button"
                onClick={() => onAddBot(1)}
                className="h-7 px-2.5 rounded-full bg-[#222738] hover:bg-[#2D344A] text-zinc-200 text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Bot className="w-3 h-3" />
                <span>+ Bot</span>
              </button>
              {game.maxPlayers - game.players.length > 1 && (
                <button
                  type="button"
                  onClick={() => onAddBot('fill')}
                  className="h-7 px-2.5 rounded-full bg-violet-600 hover:bg-violet-500 text-white text-[11px] font-bold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Bot className="w-3 h-3" />
                  <span>Fill {game.maxPlayers}</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Expandable Host Player Selection Roster (when active match is running) */}
      {rosterOpen && game.status !== 'lobby' && (
        <div className="px-3 py-2.5 border-b border-white/[0.08] bg-[#0D1018] flex justify-center shrink-0">
          {renderLiveRoster()}
        </div>
      )}

      {/* Main Playable Area */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3 flex flex-col items-center justify-center relative gap-3">
        {game.status === 'lobby' ? (
          <div className="max-w-md w-full text-center space-y-4 py-3 flex flex-col items-center">
            <div className="text-4xl">{meta.badgeIcon}</div>
            <div className="space-y-1">
              <h4 className="font-display text-lg font-bold text-white">{meta.name} Lobby</h4>
              <p className="text-xs text-zinc-400">
                {game.gameId === 'carroms' && game.players.length === 3
                  ? '3/4 seated — Carroms uses 2 or 4 players. Add 1 more player or bot to start 4P.'
                  : canStartLobby
                    ? `${game.players.length} of ${game.maxPlayers} seated — start now as a ${game.players.length}-player match or wait for more players.`
                    : isStandalone
                      ? `Waiting for players (${game.players.length}/${game.maxPlayers} seated). Play vs Bot now or invite friends${tableCode ? ` with code #${tableCode}` : ''}.`
                      : `Waiting for players (${game.players.length}/${game.maxPlayers} seated). Anyone in live can tap Join, ${isHost ? 'select players below, or ' : 'or '}add a Bot.`}
              </p>
            </div>
            {game.gameId === 'carroms' && onSetMaxPlayers && (
              <div className="flex flex-col items-center gap-1.5">
                <span className="text-[11px] font-semibold text-zinc-300">Table Format</span>
                <div className="flex items-center gap-1 p-1 rounded-xl bg-[#181B26] border border-white/10">
                  {([2, 4] as const).map((seats) => {
                    const humanCount = game.players.filter((p) => !p.isBot).length;
                    return (
                      <button
                        key={seats}
                        type="button"
                        disabled={seats < humanCount}
                        onClick={() => onSetMaxPlayers(seats)}
                        className={`min-w-[68px] h-8 px-3 rounded-lg text-xs font-bold whitespace-nowrap transition-colors cursor-pointer disabled:opacity-35 ${
                          game.maxPlayers === seats
                            ? 'bg-white text-zinc-950'
                            : 'text-zinc-300 hover:text-white'
                        }`}
                      >
                        {seats === 2 ? '2 Players' : '4 Players'}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            {game.gameId === 'ocho' && onSetMaxPlayers && (
              <div className="flex flex-col items-center gap-1.5">
                <span className="text-[11px] font-semibold text-zinc-300">Select Players</span>
                <div className="flex items-center gap-1 p-1 rounded-xl bg-[#181B26] border border-white/10">
                  {[2, 3, 4, 5, 6, 7, 8].map((seats) => {
                    const humanCount = game.players.filter((p) => !p.isBot).length;
                    return (
                      <button
                        key={seats}
                        type="button"
                        disabled={seats < humanCount}
                        onClick={() => onSetMaxPlayers(seats)}
                        className={`min-w-[32px] h-8 px-2 rounded-lg text-xs font-bold font-mono-tabular whitespace-nowrap transition-colors cursor-pointer disabled:opacity-35 ${
                          game.maxPlayers === seats
                            ? 'bg-white text-zinc-950'
                            : 'text-zinc-300 hover:text-white'
                        }`}
                      >
                        {seats}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            <div className="flex items-center justify-center gap-2 flex-wrap">
              {canStartLobby && (
                <button
                  type="button"
                  onClick={onBeginGame}
                  className="min-h-[42px] px-5 rounded-full bg-emerald-400 hover:bg-emerald-300 text-zinc-950 font-bold text-xs flex items-center gap-1.5 whitespace-nowrap cursor-pointer shadow-lg"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>Start {game.players.length}-Player Match</span>
                </button>
              )}
              {canJoinSeat && (
                <button
                  type="button"
                  onClick={onJoinSeat}
                  className="min-h-[42px] px-5 rounded-full bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-bold text-xs flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>Join Game</span>
                </button>
              )}
              {canAddBot && (
                <>
                  <button
                    type="button"
                    onClick={() => onAddBot(1)}
                    className="min-h-[42px] px-4 rounded-full bg-white hover:bg-zinc-200 text-zinc-950 font-bold text-xs flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Bot className="w-4 h-4" />
                    <span>{game.players.length >= game.minPlayers ? '+ Add Bot' : 'Play vs Bot'}</span>
                  </button>
                  {game.maxPlayers > 2 && game.maxPlayers - game.players.length > 1 && (
                    <button
                      type="button"
                      onClick={() => onAddBot('fill')}
                      className="min-h-[42px] px-4 rounded-full bg-violet-600 hover:bg-violet-500 text-white font-bold text-xs flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      <Bot className="w-4 h-4" />
                      <span>Fill {game.maxPlayers}-Player Table</span>
                    </button>
                  )}
                </>
              )}
            </div>
            {renderLiveRoster()}
          </div>
        ) : (
          renderBoard()
        )}

        {game.status === 'finished' && (
          <div className="mt-2 w-full max-w-sm rounded-2xl bg-[#191E2D] border border-amber-300/35 p-3.5 flex items-center justify-between gap-3 shadow-xl">
            <div className="flex items-center gap-2.5 min-w-0">
              <Trophy className="w-5 h-5 text-amber-300 shrink-0" />
              <div className="min-w-0">
                <p className="font-display text-sm font-bold text-white truncate">
                  {game.winnerName ? `${game.winnerName} Wins!` : 'Match Finished'}
                </p>
                <p className="text-[11px] text-zinc-400 truncate">{game.lastEvent}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={onResetGame}
              className="min-h-[36px] px-3.5 rounded-full bg-white text-zinc-950 font-bold text-xs shrink-0 cursor-pointer"
            >
              Play Again
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
