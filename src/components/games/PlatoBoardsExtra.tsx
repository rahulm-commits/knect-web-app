import React, { useState } from 'react';
import { Bot, Crosshair, Dice5, Flame, Landmark, RefreshCw, RotateCcw, RotateCw, Ship, User as UserIcon, Waves } from 'lucide-react';
import { PlatoGameState } from '../../types';
import { playDiceFx, playMoveFx } from '../../lib/gameAudio';

interface BoardProps {
  game: PlatoGameState;
  currentUid: string;
  onAction: (action: Record<string, unknown>) => void;
}

// ============================================================================
// 6. OCHO (UNO-STYLE CARD SHEDDING)
// ============================================================================
interface OchoCardView {
  id: string;
  color: 'red' | 'blue' | 'green' | 'yellow' | 'wild';
  value: string;
}

const OCHO_STYLE: Record<string, string> = {
  red: 'bg-rose-600 border-rose-300 text-white',
  blue: 'bg-sky-600 border-sky-300 text-white',
  green: 'bg-emerald-600 border-emerald-300 text-white',
  yellow: 'bg-amber-400 border-amber-200 text-zinc-950',
  wild: 'bg-gradient-to-br from-rose-500 via-violet-600 to-sky-500 border-white text-white',
};

function formatCardValue(v: string): string {
  if (v === 'skip') return '⊘';
  if (v === 'reverse') return '⇄';
  if (v === 'draw2') return '+2';
  if (v === 'wild') return '★';
  if (v === 'wild4') return '+4';
  return v;
}

export const OchoBoard: React.FC<BoardProps> = ({ game, currentUid, onAction }) => {
  const data = game.data as {
    topCard?: OchoCardView | null;
    deckCount?: number;
    activeColor?: 'red' | 'blue' | 'green' | 'yellow';
    direction?: 1 | -1;
    hasDrawnThisTurn?: boolean;
    cardCounts?: Record<string, number>;
    myHand?: OchoCardView[];
  };

  const [pickingWildCardId, setPickingWildCardId] = useState<string | null>(null);
  const mySeat = game.players.findIndex((p) => p.uid === currentUid);
  const isMyTurn = game.status === 'playing' && mySeat === game.turnIndex;
  const topCard = data.topCard || null;
  const activeColor = data.activeColor || 'red';
  const direction = data.direction ?? 1;
  const myHand = data.myHand || [];

  const canPlay = (card: OchoCardView) => {
    if (!isMyTurn || !topCard) return false;
    return card.color === 'wild' || card.color === activeColor || card.value === topCard.value;
  };

  const colorRing: Record<string, string> = {
    red: 'bg-rose-500',
    blue: 'bg-sky-500',
    green: 'bg-emerald-500',
    yellow: 'bg-amber-400',
  };

  const colorLabel: Record<string, string> = {
    red: 'Red',
    blue: 'Blue',
    green: 'Green',
    yellow: 'Yellow',
  };

  // Order opponents clockwise starting from the seat right after the viewer
  const startOffset = mySeat >= 0 ? mySeat + 1 : 0;
  const orderedOpponents = Array.from({ length: game.players.length }, (_, idx) => {
    const seatIdx = (startOffset + idx) % game.players.length;
    return game.players[seatIdx];
  }).filter((p) => p && p.uid !== currentUid);

  const oppGridCols =
    orderedOpponents.length === 1
      ? 'grid-cols-1'
      : orderedOpponents.length === 2
        ? 'grid-cols-2'
        : orderedOpponents.length === 3 || orderedOpponents.length === 5
          ? 'grid-cols-2 sm:grid-cols-3'
          : 'grid-cols-2 sm:grid-cols-4';

  const activePlayer = game.players[game.turnIndex];

  return (
    <div className="flex flex-col items-center gap-3 w-full max-w-[540px]">
      {/* Opponent Seats in Turn Order (scales cleanly from 2 to 8 players) */}
      <div className={`w-full grid ${oppGridCols} gap-1.5`}>
        {orderedOpponents.map((p) => {
          const count = data.cardCounts?.[p.uid] ?? 0;
          const isTurn = game.status === 'playing' && p.seat === game.turnIndex;
          const isOcho = count === 1;
          return (
            <div
              key={p.uid}
              className={`px-2.5 py-1.5 rounded-xl border text-xs flex items-center justify-between gap-2 transition-colors ${
                isTurn
                  ? 'bg-white/12 border-emerald-400/60'
                  : isOcho
                    ? 'bg-amber-500/12 border-amber-400/45'
                    : 'bg-[#181B26] border-white/10'
              }`}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                {p.photoUrl ? (
                  <img
                    src={p.photoUrl}
                    alt={p.displayName}
                    referrerPolicy="no-referrer"
                    className="w-5 h-5 rounded-full object-cover shrink-0"
                  />
                ) : (
                  <span className="w-5 h-5 rounded-full bg-white/10 text-zinc-300 flex items-center justify-center shrink-0">
                    {p.isBot ? <Bot className="w-3 h-3" /> : <UserIcon className="w-3 h-3" />}
                  </span>
                )}
                <span className="font-semibold text-zinc-100 truncate text-[11px]">
                  {p.displayName}
                </span>
              </div>

              <div className="flex items-center gap-1 shrink-0 font-mono-tabular">
                {isTurn && (
                  <span className="text-[10px] font-bold text-emerald-300">Turn</span>
                )}
                <span
                  className={`text-[11px] font-bold ${
                    isOcho ? 'text-amber-300' : 'text-zinc-300'
                  }`}
                >
                  {isOcho ? 'OCHO!' : `${count}`}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Table Center: Draw Pile + Discard Pile + Active Color & Direction */}
      <div className="w-full rounded-3xl bg-[#0F5132]/75 border border-emerald-400/20 p-4 flex items-center justify-center gap-5">
        <button
          type="button"
          disabled={!isMyTurn || Boolean(data.hasDrawnThisTurn)}
          onClick={() => {
            playMoveFx();
            onAction({ kind: 'draw' });
          }}
          className={`w-16 h-24 rounded-2xl bg-[#1B1F2D] border-2 border-white/25 flex flex-col items-center justify-center gap-1 shadow-lg ${
            isMyTurn && !data.hasDrawnThisTurn
              ? 'cursor-pointer hover:scale-105 transition-transform ring-2 ring-white/40'
              : 'opacity-70 cursor-default'
          }`}
        >
          <span className="font-display text-sm font-extrabold italic text-white">OCHO</span>
          <span className="font-mono-tabular text-[10px] text-zinc-300">{data.deckCount ?? 0}</span>
        </button>

        {topCard && (
          <div
            className={`w-18 h-26 rounded-2xl border-2 flex flex-col items-center justify-center shadow-xl ${
              OCHO_STYLE[topCard.color] || OCHO_STYLE.wild
            }`}
          >
            <span className="font-display text-2xl font-extrabold">
              {formatCardValue(topCard.value)}
            </span>
          </div>
        )}

        <div className="flex flex-col items-center gap-1.5 min-w-[64px]">
          <span className="text-[10px] text-zinc-200 font-medium">
            {colorLabel[activeColor] || 'Color'}
          </span>
          <span className={`w-6 h-6 rounded-full border-2 border-white ${colorRing[activeColor]}`} />
          <span className="text-[10px] text-emerald-100/85 flex items-center gap-1 font-medium">
            {direction === 1 ? (
              <RotateCw className="w-3 h-3" />
            ) : (
              <RotateCcw className="w-3 h-3" />
            )}
            <span>{direction === 1 ? 'CW' : 'CCW'}</span>
          </span>
          {isMyTurn && data.hasDrawnThisTurn && (
            <button
              type="button"
              onClick={() => onAction({ kind: 'pass' })}
              className="mt-0.5 px-2.5 py-1 rounded-full bg-white text-zinc-950 text-[11px] font-bold cursor-pointer"
            >
              Pass
            </button>
          )}
        </div>
      </div>

      {/* Wild Color Selector */}
      {pickingWildCardId && (
        <div className="flex items-center gap-2 p-2.5 rounded-2xl bg-[#191D2A] border border-white/15">
          <span className="text-xs text-zinc-200 font-semibold mr-1">Pick color:</span>
          {(['red', 'blue', 'green', 'yellow'] as const).map((col) => (
            <button
              key={col}
              type="button"
              onClick={() => {
                playMoveFx();
                onAction({ kind: 'play', cardId: pickingWildCardId, chosenColor: col });
                setPickingWildCardId(null);
              }}
              className={`w-8 h-8 rounded-full border-2 border-white cursor-pointer ${colorRing[col]}`}
              aria-label={col}
            />
          ))}
        </div>
      )}

      {/* Player Hand */}
      {mySeat !== -1 ? (
        <div className="w-full space-y-1.5">
          <div className="flex items-center justify-between px-1 text-[11px]">
            <span className={isMyTurn ? 'font-bold text-emerald-300' : 'text-zinc-400'}>
              {isMyTurn
                ? 'Your turn — tap a highlighted card or draw'
                : activePlayer
                  ? `Waiting for ${activePlayer.displayName}...`
                  : 'Waiting...'}
            </span>
            <span className="font-mono-tabular text-zinc-300">
              {myHand.length} {myHand.length === 1 ? 'card' : 'cards'} · {game.players.length}/{game.maxPlayers} seats
            </span>
          </div>
          <div className="w-full flex items-center gap-1.5 overflow-x-auto pb-1.5 px-1 pt-1.5">
            {myHand.map((card) => {
              const playable = canPlay(card);
              return (
                <button
                  key={card.id}
                  type="button"
                  disabled={!playable}
                  onClick={() => {
                    if (!playable) return;
                    if (card.color === 'wild') {
                      setPickingWildCardId(card.id);
                      return;
                    }
                    playMoveFx();
                    onAction({ kind: 'play', cardId: card.id });
                  }}
                  className={`w-14 h-20 shrink-0 rounded-2xl border-2 flex flex-col items-center justify-center shadow-md transition-transform ${
                    OCHO_STYLE[card.color] || OCHO_STYLE.wild
                  } ${
                    playable
                      ? '-translate-y-1 ring-2 ring-white cursor-pointer hover:-translate-y-2'
                      : 'opacity-45 cursor-default'
                  }`}
                >
                  <span className="font-display text-lg font-extrabold">
                    {formatCardValue(card.value)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <p className="text-xs text-zinc-400">
          Spectating live Ocho match ({game.players.length}/{game.maxPlayers} seats)
        </p>
      )}
    </div>
  );
};

// ============================================================================
// 7. SEA BATTLE (8x8 BATTLESHIP)
// ============================================================================
interface ShipSpecView {
  id: string;
  size: number;
  cells: Array<[number, number]>;
}
interface ShotView {
  r: number;
  c: number;
  hit: boolean;
}

export const SeaBattleBoard: React.FC<BoardProps> = ({ game, currentUid, onAction }) => {
  const data = game.data as {
    myShips?: ShipSpecView[];
    myShots?: ShotView[];
    oppShots?: ShotView[];
    sunkEnemyShips?: ShipSpecView[];
    totalEnemyShips?: number;
  };
  const [viewMode, setViewMode] = useState<'radar' | 'fleet'>('radar');
  const mySeat = game.players.findIndex((p) => p.uid === currentUid);
  const isMyTurn = game.status === 'playing' && mySeat === game.turnIndex;

  const myShots = data.myShots || [];
  const oppShots = data.oppShots || [];
  const myShips = data.myShips || [];
  const sunkShips = data.sunkEnemyShips || [];
  const canShuffle = mySeat !== -1 && myShots.length === 0 && oppShots.length === 0 && game.status === 'playing';

  const myShipCells = new Set(myShips.flatMap((s) => s.cells.map(([r, c]) => `${r},${c}`)));
  const sunkEnemyCells = new Set(sunkShips.flatMap((s) => s.cells.map(([r, c]) => `${r},${c}`)));
  const myShotMap = new Map(myShots.map((s) => [`${s.r},${s.c}`, s.hit]));
  const oppShotMap = new Map(oppShots.map((s) => [`${s.r},${s.c}`, s.hit]));

  return (
    <div className="flex flex-col items-center gap-2.5 w-full">
      <div className="flex items-center justify-between w-full max-w-[340px] gap-2">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-[#161A26] border border-white/10">
          <button
            type="button"
            onClick={() => setViewMode('radar')}
            className={`px-3 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
              viewMode === 'radar' ? 'bg-white text-zinc-950' : 'text-zinc-300'
            }`}
          >
            <Crosshair className="w-3.5 h-3.5" />
            <span>Enemy Waters</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('fleet')}
            className={`px-3 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
              viewMode === 'fleet' ? 'bg-white text-zinc-950' : 'text-zinc-300'
            }`}
          >
            <Ship className="w-3.5 h-3.5" />
            <span>My Fleet</span>
          </button>
        </div>

        <span className="font-mono-tabular text-xs font-semibold text-cyan-300">
          Sunk {sunkShips.length}/{data.totalEnemyShips ?? 5}
        </span>
      </div>

      <div className="w-full max-w-[330px] aspect-square bg-[#0C213D] p-1.5 rounded-2xl border border-cyan-400/25 shadow-2xl grid grid-cols-8 grid-rows-8 gap-1">
        {Array.from({ length: 8 }, (_, r) =>
          Array.from({ length: 8 }, (__, c) => {
            const key = `${r},${c}`;
            if (viewMode === 'radar') {
              const shotHit = myShotMap.get(key);
              const isSunk = sunkEnemyCells.has(key);
              const clickable = isMyTurn && shotHit === undefined;
              return (
                <button
                  key={key}
                  type="button"
                  disabled={!clickable}
                  onClick={() => {
                    if (!clickable) return;
                    playMoveFx();
                    onAction({ r, c });
                  }}
                  className={`rounded-md flex items-center justify-center transition-colors ${
                    isSunk
                      ? 'bg-rose-700 border border-rose-300'
                      : shotHit === true
                        ? 'bg-rose-500/80'
                        : shotHit === false
                          ? 'bg-[#173963]'
                          : 'bg-[#102E52] hover:bg-[#19457A]'
                  } ${clickable ? 'cursor-pointer' : 'cursor-default'}`}
                >
                  {shotHit === true && <Flame className="w-3.5 h-3.5 text-amber-200" />}
                  {shotHit === false && <Waves className="w-3 h-3 text-cyan-300/60" />}
                </button>
              );
            }

            const hasShip = myShipCells.has(key);
            const oppHit = oppShotMap.get(key);
            return (
              <div
                key={key}
                className={`rounded-md flex items-center justify-center ${
                  oppHit === true
                    ? 'bg-rose-600'
                    : hasShip
                      ? 'bg-zinc-300'
                      : oppHit === false
                        ? 'bg-[#173963]'
                        : 'bg-[#102E52]'
                }`}
              >
                {oppHit === true && <Flame className="w-3.5 h-3.5 text-white" />}
                {oppHit === false && <Waves className="w-3 h-3 text-cyan-300/60" />}
              </div>
            );
          })
        )}
      </div>

      {canShuffle && (
        <button
          type="button"
          onClick={() => onAction({ kind: 'shuffle' })}
          className="px-4 py-1.5 rounded-full bg-[#192030] hover:bg-[#232C42] border border-white/10 text-xs font-semibold text-zinc-200 flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Shuffle My Fleet</span>
        </button>
      )}
    </div>
  );
};

// ============================================================================
// 8. DOTS & BOXES (5x5 dots -> 4x4 boxes)
// ============================================================================
const DOTS_BOX_COLORS = [
  'bg-rose-500/75 text-white',
  'bg-sky-500/75 text-white',
  'bg-amber-400/80 text-zinc-950',
  'bg-emerald-500/75 text-white',
];
const DOTS_LINE_COLORS = [
  'bg-rose-400',
  'bg-sky-400',
  'bg-amber-300',
  'bg-emerald-400',
];

export const DotsBoard: React.FC<BoardProps> = ({ game, currentUid, onAction }) => {
  const data = game.data as {
    hLines?: Array<Array<number | null>>;
    vLines?: Array<Array<number | null>>;
    boxes?: Array<Array<number | null>>;
    scores?: number[];
  };
  const hLines = data.hLines || [];
  const vLines = data.vLines || [];
  const boxes = data.boxes || [];
  const scores = data.scores || [];
  const mySeat = game.players.findIndex((p) => p.uid === currentUid);
  const isMyTurn = game.status === 'playing' && mySeat === game.turnIndex;

  return (
    <div className="flex flex-col items-center gap-3 w-full">
      <div className="flex flex-wrap items-center justify-center gap-3 text-xs">
        {game.players.map((p, idx) => (
          <div
            key={p.uid}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-[#161924] border border-white/10"
          >
            <span className={`w-2.5 h-2.5 rounded-full ${DOTS_LINE_COLORS[idx] || 'bg-white'}`} />
            <span className="text-zinc-200 font-medium truncate max-w-[75px]">{p.displayName}</span>
            <span className="font-mono-tabular font-bold text-white">{scores[idx] ?? 0}</span>
          </div>
        ))}
      </div>

      {/* 9x9 visual grid representing alternating Dots/H-lines and V-lines/Boxes */}
      <div className="w-full max-w-[320px] aspect-square bg-[#131722] p-4 rounded-2xl border border-white/10 shadow-2xl grid grid-cols-[14px_1fr_14px_1fr_14px_1fr_14px_1fr_14px] grid-rows-[14px_1fr_14px_1fr_14px_1fr_14px_1fr_14px]">
        {Array.from({ length: 9 }, (_, gr) =>
          Array.from({ length: 9 }, (__, gc) => {
            const evenR = gr % 2 === 0;
            const evenC = gc % 2 === 0;
            if (evenR && evenC) {
              return (
                <div key={`${gr}_${gc}`} className="flex items-center justify-center">
                  <span className="w-2.5 h-2.5 rounded-full bg-white" />
                </div>
              );
            }
            if (evenR && !evenC) {
              const hr = gr / 2;
              const hc = (gc - 1) / 2;
              const owner = hLines[hr]?.[hc] ?? null;
              const clickable = isMyTurn && owner === null;
              return (
                <button
                  key={`${gr}_${gc}`}
                  type="button"
                  disabled={!clickable}
                  onClick={() => {
                    if (!clickable) return;
                    playMoveFx();
                    onAction({ orient: 'h', r: hr, c: hc });
                  }}
                  aria-label="Draw horizontal line"
                  className={`flex items-center justify-center px-0.5 ${
                    clickable ? 'cursor-pointer group' : 'cursor-default'
                  }`}
                >
                  <span
                    className={`w-full h-2 rounded-full transition-colors ${
                      owner !== null
                        ? DOTS_LINE_COLORS[owner] || 'bg-white'
                        : 'bg-white/10 group-hover:bg-white/40'
                    }`}
                  />
                </button>
              );
            }
            if (!evenR && evenC) {
              const vr = (gr - 1) / 2;
              const vc = gc / 2;
              const owner = vLines[vr]?.[vc] ?? null;
              const clickable = isMyTurn && owner === null;
              return (
                <button
                  key={`${gr}_${gc}`}
                  type="button"
                  disabled={!clickable}
                  onClick={() => {
                    if (!clickable) return;
                    playMoveFx();
                    onAction({ orient: 'v', r: vr, c: vc });
                  }}
                  aria-label="Draw vertical line"
                  className={`flex items-center justify-center py-0.5 ${
                    clickable ? 'cursor-pointer group' : 'cursor-default'
                  }`}
                >
                  <span
                    className={`h-full w-2 rounded-full transition-colors ${
                      owner !== null
                        ? DOTS_LINE_COLORS[owner] || 'bg-white'
                        : 'bg-white/10 group-hover:bg-white/40'
                    }`}
                  />
                </button>
              );
            }
            const br = (gr - 1) / 2;
            const bc = (gc - 1) / 2;
            const boxOwner = boxes[br]?.[bc] ?? null;
            return (
              <div
                key={`${gr}_${gc}`}
                className={`m-0.5 rounded-lg flex items-center justify-center font-display text-xs font-bold ${
                  boxOwner !== null
                    ? DOTS_BOX_COLORS[boxOwner] || 'bg-white/20 text-white'
                    : 'bg-transparent'
                }`}
              >
                {boxOwner !== null ? game.players[boxOwner]?.displayName.slice(0, 1).toUpperCase() : ''}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};

// ============================================================================
// 9. BANKROLL (DICE RACE TO 100)
// ============================================================================
export const BankrollBoard: React.FC<BoardProps> = ({ game, currentUid, onAction }) => {
  const data = game.data as {
    scores?: number[];
    turnPot?: number;
    lastDie?: number | null;
    targetScore?: number;
  };
  const scores = data.scores || [];
  const pot = data.turnPot ?? 0;
  const target = data.targetScore ?? 100;
  const mySeat = game.players.findIndex((p) => p.uid === currentUid);
  const isMyTurn = game.status === 'playing' && mySeat === game.turnIndex;

  return (
    <div className="flex flex-col items-center gap-4 w-full max-w-[360px] py-2">
      {/* Race Bars */}
      <div className="w-full space-y-2.5 bg-[#161A26] border border-white/10 rounded-3xl p-4">
        {game.players.map((p, idx) => {
          const score = scores[idx] ?? 0;
          const pct = Math.min(100, Math.round((score / target) * 100));
          const active = game.status === 'playing' && game.turnIndex === idx;
          return (
            <div key={p.uid} className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className={`font-semibold truncate ${active ? 'text-amber-300' : 'text-zinc-200'}`}>
                  {p.displayName} {active ? '• Turn' : ''}
                </span>
                <span className="font-mono-tabular font-bold text-white">
                  {score}/{target}
                </span>
              </div>
              <div className="h-2.5 rounded-full bg-[#0E111A] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    idx === 0
                      ? 'bg-rose-500'
                      : idx === 1
                        ? 'bg-emerald-400'
                        : idx === 2
                          ? 'bg-sky-400'
                          : 'bg-amber-400'
                  }`}
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>

      {/* Turn Pot + Die */}
      <div className="flex items-center justify-center gap-6 py-2">
        <div className="w-18 h-18 rounded-2xl bg-white text-zinc-950 font-display text-3xl font-extrabold flex items-center justify-center shadow-xl">
          {data.lastDie ?? '?'}
        </div>
        <div className="text-left">
          <p className="text-xs text-zinc-400">Current Turn Pot</p>
          <p className="font-mono-tabular text-3xl font-extrabold text-amber-300">+{pot}</p>
          <p className="text-[11px] text-zinc-400">Roll 1 loses pot</p>
        </div>
      </div>

      {/* Controls */}
      {isMyTurn ? (
        <div className="flex items-center gap-2.5 w-full">
          <button
            type="button"
            onClick={() => {
              playDiceFx();
              onAction({ kind: 'roll' });
            }}
            className="flex-1 min-h-[46px] rounded-2xl bg-white hover:bg-zinc-200 text-zinc-950 font-display font-bold text-sm flex items-center justify-center gap-2 cursor-pointer"
          >
            <Dice5 className="w-4 h-4" />
            <span>Roll</span>
          </button>
          <button
            type="button"
            disabled={pot === 0}
            onClick={() => {
              playMoveFx();
              onAction({ kind: 'bank' });
            }}
            className="flex-1 min-h-[46px] rounded-2xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-zinc-950 font-display font-bold text-sm flex items-center justify-center gap-2 cursor-pointer"
          >
            <Landmark className="w-4 h-4" />
            <span>Bank +{pot}</span>
          </button>
        </div>
      ) : (
        <p className="text-xs text-zinc-400">
          Waiting for {game.players[game.turnIndex]?.displayName || 'opponent'}...
        </p>
      )}
    </div>
  );
};

// ============================================================================
// 10. WORD GUESS (PLATO HANG)
// ============================================================================
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

export const WordGuessBoard: React.FC<BoardProps> = ({ game, currentUid, onAction }) => {
  const data = game.data as {
    category?: string;
    maskedWord?: string[];
    guessed?: string[];
    wrongCount?: number;
    maxWrong?: number;
    scores?: Record<string, number>;
  };

  const maskedWord = data.maskedWord || [];
  const guessed = new Set(data.guessed || []);
  const wrongCount = data.wrongCount ?? 0;
  const maxWrong = data.maxWrong ?? 7;
  const mySeat = game.players.findIndex((p) => p.uid === currentUid);
  const canGuess =
    game.status === 'playing' &&
    mySeat !== -1 &&
    (game.players.length === 1 || mySeat === game.turnIndex);

  return (
    <div className="flex flex-col items-center gap-4 w-full max-w-[400px]">
      <div className="flex items-center justify-between w-full px-1 text-xs">
        <span className="text-fuchsia-300 font-semibold">Category · {data.category || 'Word'}</span>
        <span className="font-mono-tabular text-zinc-300">
          Mistakes {wrongCount}/{maxWrong}
        </span>
      </div>

      {/* Word Slots */}
      <div className="flex flex-wrap items-center justify-center gap-1.5 py-2">
        {maskedWord.map((ch, idx) => (
          <div
            key={idx}
            className={`w-8 h-10 sm:w-9 sm:h-11 rounded-xl border flex items-center justify-center font-display text-lg font-extrabold ${
              ch === '_'
                ? 'bg-[#171A26] border-white/15 text-zinc-500'
                : 'bg-white border-white text-zinc-950'
            }`}
          >
            {ch === '_' ? '' : ch}
          </div>
        ))}
      </div>

      {/* Score Strip */}
      {data.scores && (
        <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
          {game.players.map((p) => (
            <span
              key={p.uid}
              className="px-2.5 py-1 rounded-xl bg-[#161924] border border-white/10 text-zinc-200"
            >
              {p.displayName}: <strong className="font-mono-tabular text-white">{data.scores?.[p.uid] ?? 0}</strong>
            </span>
          ))}
        </div>
      )}

      {/* A-Z Keyboard */}
      <div className="grid grid-cols-7 sm:grid-cols-9 gap-1.5 w-full">
        {ALPHABET.map((letter) => {
          const used = guessed.has(letter);
          const inWord = used && maskedWord.includes(letter);
          return (
            <button
              key={letter}
              type="button"
              disabled={!canGuess || used}
              onClick={() => {
                if (!canGuess || used) return;
                playMoveFx();
                onAction({ letter });
              }}
              className={`min-h-[38px] rounded-xl font-display text-xs font-bold flex items-center justify-center transition-colors ${
                inWord
                  ? 'bg-emerald-500 text-zinc-950'
                  : used
                    ? 'bg-[#151822] text-zinc-600'
                    : canGuess
                      ? 'bg-[#212636] hover:bg-white hover:text-zinc-950 text-white cursor-pointer'
                      : 'bg-[#1B1E2A] text-zinc-400 cursor-default'
              }`}
            >
              {letter}
            </button>
          );
        })}
      </div>
    </div>
  );
};
