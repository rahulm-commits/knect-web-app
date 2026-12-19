import React, { useMemo, useState } from 'react';
import { Crown, Dice1, Dice2, Dice3, Dice4, Dice5, Dice6 } from 'lucide-react';
import { PlatoGameState } from '../../types';
import { playDiceFx, playMoveFx } from '../../lib/gameAudio';

interface BoardProps {
  game: PlatoGameState;
  currentUid: string;
  onAction: (action: Record<string, unknown>) => void;
}

// ============================================================================
// 1. LUDO (15x15 grid)
// ============================================================================
const LUDO_RING: Array<[number, number]> = [
  [6, 1], [6, 2], [6, 3], [6, 4], [6, 5],
  [5, 6], [4, 6], [3, 6], [2, 6], [1, 6], [0, 6],
  [0, 7],
  [0, 8], [1, 8], [2, 8], [3, 8], [4, 8], [5, 8],
  [6, 9], [6, 10], [6, 11], [6, 12], [6, 13], [6, 14],
  [7, 14],
  [8, 14], [8, 13], [8, 12], [8, 11], [8, 10], [8, 9],
  [9, 8], [10, 8], [11, 8], [12, 8], [13, 8], [14, 8],
  [14, 7],
  [14, 6], [13, 6], [12, 6], [11, 6], [10, 6], [9, 6],
  [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0],
  [7, 0], [6, 0],
];

const LUDO_START_OFFSETS = [0, 13, 26, 39];
const LUDO_SAFE_IDX = new Set([0, 8, 13, 21, 26, 34, 39, 47]);
const LUDO_HOMES: Array<Array<[number, number]>> = [
  [[7, 1], [7, 2], [7, 3], [7, 4], [7, 5], [7, 6]],
  [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7], [6, 7]],
  [[7, 13], [7, 12], [7, 11], [7, 10], [7, 9], [7, 8]],
  [[13, 7], [12, 7], [11, 7], [10, 7], [9, 7], [8, 7]],
];
const LUDO_BASES: Array<Array<[number, number]>> = [
  [[2, 2], [2, 3], [3, 2], [3, 3]],
  [[2, 11], [2, 12], [3, 11], [3, 12]],
  [[11, 11], [11, 12], [12, 11], [12, 12]],
  [[11, 2], [11, 3], [12, 2], [12, 3]],
];
const SEAT_COLORS = [
  { fill: 'bg-rose-500', border: 'border-rose-300', tint: 'bg-rose-500/25', text: 'text-rose-300' },
  { fill: 'bg-sky-500', border: 'border-sky-300', tint: 'bg-sky-500/25', text: 'text-sky-300' },
  { fill: 'bg-amber-400', border: 'border-amber-200', tint: 'bg-amber-400/25', text: 'text-amber-300' },
  { fill: 'bg-emerald-500', border: 'border-emerald-300', tint: 'bg-emerald-500/25', text: 'text-emerald-300' },
];

function getDiceIcon(v: number | null) {
  switch (v) {
    case 1: return Dice1;
    case 2: return Dice2;
    case 3: return Dice3;
    case 4: return Dice4;
    case 5: return Dice5;
    default: return Dice6;
  }
}

export const LudoBoard: React.FC<BoardProps> = ({ game, currentUid, onAction }) => {
  const data = game.data as {
    tokens?: number[][];
    dice?: number | null;
    lastRoll?: { seat: number; value: number } | null;
    mustMove?: boolean;
  };
  const tokens = data.tokens || [];
  const dice = data.dice ?? null;
  const mustMove = Boolean(data.mustMove);
  const mySeat = game.players.findIndex((p) => p.uid === currentUid);
  const isMyTurn = game.status === 'playing' && mySeat === game.turnIndex;

  const legalTokenSet = useMemo(() => {
    const set = new Set<number>();
    if (!isMyTurn || !mustMove || dice === null || !tokens[mySeat]) return set;
    tokens[mySeat].forEach((pos, idx) => {
      if ((pos === -1 && dice === 6) || (pos >= 0 && pos + dice <= 56)) {
        set.add(idx);
      }
    });
    return set;
  }, [isMyTurn, mustMove, dice, tokens, mySeat]);

  const cellTokens = useMemo(() => {
    const map = new Map<string, Array<{ seat: number; tokenIdx: number; legal: boolean }>>();
    tokens.forEach((seatTokens, seat) => {
      seatTokens.forEach((pos, tokenIdx) => {
        let coord: [number, number];
        if (pos === -1) {
          coord = LUDO_BASES[seat]?.[tokenIdx] || [0, 0];
        } else if (pos <= 50) {
          const gIdx = (LUDO_START_OFFSETS[seat] + pos) % 52;
          coord = LUDO_RING[gIdx];
        } else {
          const homeStep = Math.min(5, pos - 51);
          coord = LUDO_HOMES[seat][homeStep];
        }
        const key = `${coord[0]},${coord[1]}`;
        const list = map.get(key) || [];
        list.push({
          seat,
          tokenIdx,
          legal: seat === mySeat && legalTokenSet.has(tokenIdx),
        });
        map.set(key, list);
      });
    });
    return map;
  }, [tokens, mySeat, legalTokenSet]);

  const DiceIcon = getDiceIcon(dice ?? data.lastRoll?.value ?? 6);

  return (
    <div className="flex flex-col items-center gap-3 w-full">
      {/* 15x15 Crisp Ludo Board */}
      <div className="w-full max-w-[350px] sm:max-w-[390px] aspect-square bg-[#181C28] p-1.5 rounded-2xl border border-white/15 shadow-xl">
        <div className="w-full h-full grid grid-cols-15 grid-rows-15 gap-[1px] bg-black/40 rounded-xl overflow-hidden">
          {Array.from({ length: 15 * 15 }, (_, flatIdx) => {
            const r = Math.floor(flatIdx / 15);
            const c = flatIdx % 15;
            const key = `${r},${c}`;
            const here = cellTokens.get(key) || [];

            let bg = 'bg-[#222738]';
            // 4 Corner yards
            if (r < 6 && c < 6) bg = 'bg-rose-950/80';
            else if (r < 6 && c > 8) bg = 'bg-sky-950/80';
            else if (r > 8 && c > 8) bg = 'bg-amber-950/80';
            else if (r > 8 && c < 6) bg = 'bg-emerald-950/80';
            // Center home
            else if (r >= 6 && r <= 8 && c >= 6 && c <= 8) bg = 'bg-[#2E344B]';
            // Home stretches & start squares
            else if (r === 7 && c >= 1 && c <= 5) bg = 'bg-rose-500/35';
            else if (c === 7 && r >= 1 && r <= 5) bg = 'bg-sky-500/35';
            else if (r === 7 && c >= 9 && c <= 13) bg = 'bg-amber-400/35';
            else if (c === 7 && r >= 9 && r <= 13) bg = 'bg-emerald-500/35';
            else if (r === 6 && c === 1) bg = 'bg-rose-500/55';
            else if (r === 1 && c === 8) bg = 'bg-sky-500/55';
            else if (r === 8 && c === 13) bg = 'bg-amber-400/55';
            else if (r === 13 && c === 6) bg = 'bg-emerald-500/55';

            const ringIdx = LUDO_RING.findIndex(([rr, cc]) => rr === r && cc === c);
            const isSafe = ringIdx !== -1 && LUDO_SAFE_IDX.has(ringIdx);

            return (
              <div
                key={key}
                className={`relative flex items-center justify-center ${bg}`}
              >
                {isSafe && here.length === 0 && (
                  <span className="text-[8px] text-white/45 select-none">★</span>
                )}
                {r === 7 && c === 7 && (
                  <span className="text-[10px] font-bold text-amber-300">🏆</span>
                )}
                {here.length > 0 && (
                  <div className="flex flex-wrap items-center justify-center gap-0.5 w-full h-full p-[1px]">
                    {here.map((item) => {
                      const color = SEAT_COLORS[item.seat] || SEAT_COLORS[0];
                      return (
                        <button
                          key={`${item.seat}_${item.tokenIdx}`}
                          type="button"
                          disabled={!item.legal}
                          onClick={() => {
                            if (!item.legal) return;
                            playMoveFx();
                            onAction({ kind: 'move', tokenIndex: item.tokenIdx });
                          }}
                          className={`rounded-full border shadow-sm transition-transform ${color.fill} ${color.border} ${
                            here.length > 1 ? 'w-[44%] h-[44%]' : 'w-[82%] h-[82%]'
                          } ${
                            item.legal
                              ? 'ring-2 ring-white scale-110 animate-pulse cursor-pointer z-10'
                              : 'cursor-default'
                          }`}
                        />
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Dice & Turn Action Bar */}
      <div className="flex items-center justify-center gap-3 w-full max-w-[380px]">
        <div className="flex items-center gap-2 px-3 py-2 rounded-2xl bg-[#161924] border border-white/10 text-xs text-zinc-300">
          <DiceIcon className="w-5 h-5 text-amber-300" />
          <span className="font-mono-tabular font-bold text-white">
            {dice ?? data.lastRoll?.value ?? '—'}
          </span>
        </div>

        {isMyTurn ? (
          mustMove ? (
            <div className="flex-1 min-h-[44px] px-4 rounded-2xl bg-amber-400/15 border border-amber-300/35 text-amber-200 text-xs font-semibold flex items-center justify-center">
              Tap a glowing token to move {dice}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                playDiceFx();
                onAction({ kind: 'roll' });
              }}
              className="flex-1 min-h-[44px] px-5 rounded-2xl bg-white hover:bg-zinc-200 text-zinc-950 font-display font-bold text-sm flex items-center justify-center gap-2 cursor-pointer active:scale-95 transition-transform"
            >
              <Dice5 className="w-4 h-4" />
              <span>Roll Dice</span>
            </button>
          )
        ) : (
          <div className="flex-1 min-h-[44px] px-4 rounded-2xl bg-[#161924] border border-white/10 text-zinc-400 text-xs font-medium flex items-center justify-center">
            Waiting for {game.players[game.turnIndex]?.displayName || 'opponent'}...
          </div>
        )}
      </div>
    </div>
  );
};

// ============================================================================
// 2. CHESS
// ============================================================================
const CHESS_GLYPHS: Record<string, string> = {
  wK: '♔', wQ: '♕', wR: '♖', wB: '♗', wN: '♘', wP: '♙',
  bK: '♚', bQ: '♛', bR: '♜', bB: '♝', bN: '♞', bP: '♟',
};

function isChessPseudoCandidate(
  board: (string | null)[][],
  fr: number,
  fc: number,
  tr: number,
  tc: number
): boolean {
  const piece = board[fr][fc];
  if (!piece) return false;
  const color = piece[0];
  const kind = piece[1];
  const target = board[tr][tc];
  if (target && target[0] === color) return false;
  const dr = tr - fr;
  const dc = tc - fc;
  if (dr === 0 && dc === 0) return false;

  if (kind === 'P') {
    const dir = color === 'w' ? -1 : 1;
    const startRow = color === 'w' ? 6 : 1;
    if (dc === 0 && !target) {
      if (dr === dir) return true;
      if (fr === startRow && dr === dir * 2 && !board[fr + dir][fc]) return true;
    }
    if (Math.abs(dc) === 1 && dr === dir) return true; // includes en-passant candidate
    return false;
  }
  if (kind === 'N') {
    return (Math.abs(dr) === 2 && Math.abs(dc) === 1) || (Math.abs(dr) === 1 && Math.abs(dc) === 2);
  }
  if (kind === 'K') {
    return (Math.abs(dr) <= 1 && Math.abs(dc) <= 1) || (dr === 0 && Math.abs(dc) === 2);
  }
  const stepR = dr === 0 ? 0 : dr > 0 ? 1 : -1;
  const stepC = dc === 0 ? 0 : dc > 0 ? 1 : -1;
  if (kind === 'R' && dr !== 0 && dc !== 0) return false;
  if (kind === 'B' && Math.abs(dr) !== Math.abs(dc)) return false;
  if (kind === 'Q' && dr !== 0 && dc !== 0 && Math.abs(dr) !== Math.abs(dc)) return false;

  let cr = fr + stepR;
  let cc = fc + stepC;
  while (cr !== tr || cc !== tc) {
    if (cr < 0 || cr >= 8 || cc < 0 || cc >= 8) return false;
    if (board[cr][cc]) return false;
    cr += stepR;
    cc += stepC;
  }
  return true;
}

export const ChessBoard: React.FC<BoardProps> = ({ game, currentUid, onAction }) => {
  const data = game.data as {
    board?: (string | null)[][];
    inCheck?: 'w' | 'b' | null;
    lastMove?: { from: [number, number]; to: [number, number] } | null;
    captured?: { w: string[]; b: string[] };
  };
  const board = data.board || [];
  const mySeat = game.players.findIndex((p) => p.uid === currentUid);
  const myColor: 'w' | 'b' = mySeat === 1 ? 'b' : 'w';
  const isMyTurn = game.status === 'playing' && mySeat === game.turnIndex;
  const flipped = mySeat === 1;

  const [selected, setSelected] = useState<[number, number] | null>(null);
  const [promoMove, setPromoMove] = useState<{ from: [number, number]; to: [number, number] } | null>(null);

  const displayRows = flipped ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];
  const displayCols = flipped ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];

  const handleSquareClick = (r: number, c: number) => {
    if (!isMyTurn) return;
    const piece = board[r]?.[c] || null;
    if (selected) {
      const [sr, sc] = selected;
      if (sr === r && sc === c) {
        setSelected(null);
        return;
      }
      if (piece && piece[0] === myColor) {
        setSelected([r, c]);
        return;
      }
      const movingPiece = board[sr]?.[sc];
      if (movingPiece && movingPiece[1] === 'P' && (r === 0 || r === 7)) {
        setPromoMove({ from: [sr, sc], to: [r, c] });
        setSelected(null);
        return;
      }
      playMoveFx();
      onAction({ from: [sr, sc], to: [r, c] });
      setSelected(null);
    } else if (piece && piece[0] === myColor) {
      setSelected([r, c]);
    }
  };

  return (
    <div className="flex flex-col items-center gap-2.5 w-full">
      {data.inCheck && (
        <span className="text-xs font-bold text-rose-300">
          {data.inCheck === 'w' ? 'White' : 'Black'} King is in Check!
        </span>
      )}

      <div className="relative w-full max-w-[350px] sm:max-w-[385px] aspect-square rounded-2xl overflow-hidden border-2 border-[#3E3A35] shadow-2xl grid grid-cols-8 grid-rows-8">
        {displayRows.map((r) =>
          displayCols.map((c) => {
            const isLight = (r + c) % 2 === 0;
            const piece = board[r]?.[c] || null;
            const isSelected = selected?.[0] === r && selected?.[1] === c;
            const isLast =
              (data.lastMove?.from[0] === r && data.lastMove?.from[1] === c) ||
              (data.lastMove?.to[0] === r && data.lastMove?.to[1] === c);
            const isHint =
              selected &&
              isMyTurn &&
              isChessPseudoCandidate(board, selected[0], selected[1], r, c);

            return (
              <button
                key={`${r}_${c}`}
                type="button"
                onClick={() => handleSquareClick(r, c)}
                className={`relative flex items-center justify-center text-2xl sm:text-[28px] leading-none select-none cursor-pointer ${
                  isSelected
                    ? 'bg-amber-400/75'
                    : isLast
                      ? isLight
                        ? 'bg-[#D8D39B]'
                        : 'bg-[#A1A655]'
                      : isLight
                        ? 'bg-[#EAE2CE]'
                        : 'bg-[#6F8766]'
                }`}
              >
                {piece && (
                  <span
                    className={
                      piece[0] === 'w'
                        ? 'text-white drop-shadow-[0_1.5px_2px_rgba(0,0,0,0.85)]'
                        : 'text-zinc-950 drop-shadow-[0_1px_1px_rgba(255,255,255,0.35)]'
                    }
                  >
                    {CHESS_GLYPHS[piece]}
                  </span>
                )}
                {isHint && !piece && (
                  <span className="w-2.5 h-2.5 rounded-full bg-zinc-950/30" />
                )}
                {isHint && piece && (
                  <span className="absolute inset-0.5 rounded-full border-2 border-zinc-950/45 pointer-events-none" />
                )}
              </button>
            );
          })
        )}

        {promoMove && (
          <div className="absolute inset-0 bg-black/75 flex flex-col items-center justify-center gap-3 p-4">
            <span className="text-xs font-bold text-white">Promote Pawn to</span>
            <div className="flex items-center gap-2">
              {(['Q', 'R', 'B', 'N'] as const).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  onClick={() => {
                    playMoveFx();
                    onAction({ from: promoMove.from, to: promoMove.to, promote: kind });
                    setPromoMove(null);
                  }}
                  className="w-12 h-12 rounded-2xl bg-white text-zinc-950 text-2xl flex items-center justify-center cursor-pointer"
                >
                  {CHESS_GLYPHS[`${myColor}${kind}`]}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {data.captured && (
        <div className="flex items-center justify-between w-full max-w-[385px] text-xs text-zinc-400 px-1">
          <span className="truncate">
            White took: {data.captured.w.map((p) => CHESS_GLYPHS[p]).join(' ') || '—'}
          </span>
          <span className="truncate">
            Black took: {data.captured.b.map((p) => CHESS_GLYPHS[p]).join(' ') || '—'}
          </span>
        </div>
      )}
    </div>
  );
};

// ============================================================================
// 3. CHECKERS
// ============================================================================
export const CheckersBoard: React.FC<BoardProps> = ({ game, currentUid, onAction }) => {
  const data = game.data as {
    board?: Array<Array<{ c: 'r' | 'b'; king: boolean } | null>>;
    mustContinueFrom?: [number, number] | null;
    lastMove?: { from: [number, number]; to: [number, number] } | null;
  };
  const board = data.board || [];
  const mySeat = game.players.findIndex((p) => p.uid === currentUid);
  const myColor: 'r' | 'b' = mySeat === 1 ? 'b' : 'r';
  const isMyTurn = game.status === 'playing' && mySeat === game.turnIndex;
  const flipped = mySeat === 1;
  const [selected, setSelected] = useState<[number, number] | null>(null);

  const activeSel = isMyTurn && data.mustContinueFrom ? data.mustContinueFrom : selected;
  const displayRows = flipped ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];
  const displayCols = flipped ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];

  const handleCellClick = (r: number, c: number) => {
    if (!isMyTurn) return;
    const p = board[r]?.[c] || null;
    if (activeSel) {
      const [sr, sc] = activeSel;
      if (sr === r && sc === c && !data.mustContinueFrom) {
        setSelected(null);
        return;
      }
      if (p && p.c === myColor && !data.mustContinueFrom) {
        setSelected([r, c]);
        return;
      }
      playMoveFx();
      onAction({ from: [sr, sc], to: [r, c] });
      setSelected(null);
    } else if (p && p.c === myColor) {
      setSelected([r, c]);
    }
  };

  return (
    <div className="w-full max-w-[350px] sm:max-w-[385px] aspect-square rounded-2xl overflow-hidden border-2 border-[#3A2820] shadow-2xl grid grid-cols-8 grid-rows-8 mx-auto">
      {displayRows.map((r) =>
        displayCols.map((c) => {
          const isDark = (r + c) % 2 === 1;
          const p = board[r]?.[c] || null;
          const isSel = activeSel?.[0] === r && activeSel?.[1] === c;
          return (
            <button
              key={`${r}_${c}`}
              type="button"
              disabled={!isDark}
              onClick={() => isDark && handleCellClick(r, c)}
              className={`relative flex items-center justify-center cursor-pointer ${
                isSel ? 'bg-amber-500/70' : isDark ? 'bg-[#36241B]' : 'bg-[#EADBC8]'
              }`}
            >
              {p && (
                <div
                  className={`w-[76%] h-[76%] rounded-full border-2 flex items-center justify-center shadow-md ${
                    p.c === 'r'
                      ? 'bg-rose-600 border-rose-300 text-amber-200'
                      : 'bg-zinc-900 border-zinc-500 text-amber-300'
                  }`}
                >
                  {p.king && <Crown className="w-4 h-4" />}
                </div>
              )}
            </button>
          );
        })
      )}
    </div>
  );
};

// ============================================================================
// 4. CONNECT 4 (4 in a Row)
// ============================================================================
export const Connect4Board: React.FC<BoardProps> = ({ game, currentUid, onAction }) => {
  const data = game.data as {
    board?: Array<Array<number | null>>;
    winningCells?: Array<[number, number]>;
  };
  const board = data.board || [];
  const winSet = new Set((data.winningCells || []).map(([r, c]) => `${r},${c}`));
  const mySeat = game.players.findIndex((p) => p.uid === currentUid);
  const isMyTurn = game.status === 'playing' && mySeat === game.turnIndex;

  return (
    <div className="flex flex-col items-center gap-3 w-full">
      <div className="w-full max-w-[350px] bg-[#1E40AF] p-2.5 rounded-3xl border border-sky-300/30 shadow-2xl">
        <div className="grid grid-cols-7 gap-1.5">
          {Array.from({ length: 6 }, (_, r) =>
            Array.from({ length: 7 }, (__, c) => {
              const cell = board[r]?.[c] ?? null;
              const isWin = winSet.has(`${r},${c}`);
              return (
                <button
                  key={`${r}_${c}`}
                  type="button"
                  disabled={!isMyTurn}
                  onClick={() => {
                    if (!isMyTurn) return;
                    playMoveFx();
                    onAction({ col: c });
                  }}
                  aria-label={`Drop disc in column ${c + 1}`}
                  className={`aspect-square rounded-full transition-transform ${
                    cell === 0
                      ? 'bg-rose-500 shadow-inner'
                      : cell === 1
                        ? 'bg-amber-300 shadow-inner'
                        : 'bg-[#0C1222]'
                  } ${isWin ? 'ring-4 ring-white scale-105' : ''} ${
                    isMyTurn ? 'cursor-pointer hover:brightness-110' : 'cursor-default'
                  }`}
                />
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 5. REVERSI (OTHELLO)
// ============================================================================
export const ReversiBoard: React.FC<BoardProps> = ({ game, currentUid, onAction }) => {
  const data = game.data as {
    board?: Array<Array<number | null>>;
    validMoves?: Array<[number, number]>;
    counts?: [number, number];
  };
  const board = data.board || [];
  const mySeat = game.players.findIndex((p) => p.uid === currentUid);
  const isMyTurn = game.status === 'playing' && mySeat === game.turnIndex;
  const validSet = new Set((data.validMoves || []).map(([r, c]) => `${r},${c}`));
  const counts = data.counts || [2, 2];

  return (
    <div className="flex flex-col items-center gap-2.5 w-full">
      <div className="flex items-center justify-center gap-6 text-xs font-semibold text-zinc-200">
        <span className="flex items-center gap-1.5">
          <span className="w-3.5 h-3.5 rounded-full bg-zinc-950 border border-white/40 inline-block" />
          <span className="font-mono-tabular">{counts[0]}</span>
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-3.5 h-3.5 rounded-full bg-white inline-block" />
          <span className="font-mono-tabular">{counts[1]}</span>
        </span>
      </div>

      <div className="w-full max-w-[350px] aspect-square bg-[#0F5132] p-1.5 rounded-2xl border border-emerald-400/25 shadow-2xl grid grid-cols-8 grid-rows-8 gap-1">
        {Array.from({ length: 8 }, (_, r) =>
          Array.from({ length: 8 }, (__, c) => {
            const cell = board[r]?.[c] ?? null;
            const isValid = isMyTurn && validSet.has(`${r},${c}`);
            return (
              <button
                key={`${r}_${c}`}
                type="button"
                disabled={!isValid}
                onClick={() => {
                  if (!isValid) return;
                  playMoveFx();
                  onAction({ r, c });
                }}
                className={`rounded-md bg-[#146C43] flex items-center justify-center ${
                  isValid ? 'cursor-pointer hover:bg-[#198754]' : 'cursor-default'
                }`}
              >
                {cell !== null ? (
                  <span
                    className={`w-[78%] h-[78%] rounded-full shadow-md transition-transform ${
                      cell === 0 ? 'bg-zinc-950 border border-zinc-700' : 'bg-white'
                    }`}
                  />
                ) : (
                  isValid && <span className="w-2.5 h-2.5 rounded-full bg-emerald-200/55" />
                )}
              </button>
            );
          })
        )}
      </div>
    </div>
  );
};
