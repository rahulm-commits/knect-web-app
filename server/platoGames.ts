import type { PlatoGameId, PlatoGameState, PlatoPlayer } from '../src/types.ts';
import {
  CARROM_BASELINE_MAX_X,
  CARROM_BASELINE_MIN_X,
  CARROM_COIN_RADIUS,
  CARROM_POCKETS,
  CARROM_STRIKER_RADIUS,
  createInitialCarromCoins,
  findCenterFreePosition,
  findNearestFreeStrikerX,
  getStrikerCoords,
  isStrikerSpotFree,
  simulateCarromShot,
  type CarromCoin,
} from '../src/lib/carromPhysics.ts';

export interface ServerGameRoomContext {
  roomId: string;
  hostUid: string;
  participants: Array<{ uid: string; displayName: string; photoUrl: string }>;
}

const GAME_LIMITS: Record<PlatoGameId, { min: number; max: number }> = {
  carroms: { min: 2, max: 4 },
  ludo: { min: 2, max: 4 },
  ocho: { min: 2, max: 8 },
  chess: { min: 2, max: 2 },
  checkers: { min: 2, max: 2 },
  connect4: { min: 2, max: 2 },
  reversi: { min: 2, max: 2 },
  seabattle: { min: 2, max: 2 },
  dots: { min: 2, max: 4 },
  bankroll: { min: 2, max: 4 },
  wordguess: { min: 1, max: 4 },
};

function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// ============================================================================
// LUDO
// ============================================================================
const LUDO_SAFE_GLOBAL = new Set([0, 8, 13, 21, 26, 34, 39, 47]);
const LUDO_START_OFFSET = [0, 13, 26, 39];

function ludoGlobalSquare(seat: number, rel: number): number | null {
  if (rel < 0 || rel > 50) return null;
  return (LUDO_START_OFFSET[seat] + rel) % 52;
}

function ludoLegalTokens(tokens: number[], die: number): number[] {
  const legal: number[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const pos = tokens[i];
    if (pos === -1) {
      if (die === 6) legal.push(i);
    } else if (pos + die <= 56) {
      legal.push(i);
    }
  }
  return legal;
}

function initLudoData(players: PlatoPlayer[]) {
  const tokens: number[][] = players.map(() => [-1, -1, -1, -1]);
  return {
    tokens,
    dice: null as number | null,
    lastRoll: null as { seat: number; value: number } | null,
    mustMove: false,
  };
}

// ============================================================================
// OCHO (UNO-STYLE)
// ============================================================================
type OchoColor = 'red' | 'blue' | 'green' | 'yellow';
interface OchoCard {
  id: string;
  color: OchoColor | 'wild';
  value: string;
}

function createOchoDeck(deckCount = 1): OchoCard[] {
  const colors: OchoColor[] = ['red', 'blue', 'green', 'yellow'];
  const deck: OchoCard[] = [];
  let seq = 0;
  for (let dIdx = 0; dIdx < deckCount; dIdx++) {
    for (const color of colors) {
      deck.push({ id: `oc_${seq++}`, color, value: '0' });
      for (const v of ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'skip', 'reverse', 'draw2']) {
        deck.push({ id: `oc_${seq++}`, color, value: v });
        deck.push({ id: `oc_${seq++}`, color, value: v });
      }
    }
    for (let i = 0; i < 4; i++) {
      deck.push({ id: `oc_${seq++}`, color: 'wild', value: 'wild' });
      deck.push({ id: `oc_${seq++}`, color: 'wild', value: 'wild4' });
    }
  }
  return shuffle(deck);
}

function initOchoData(players: PlatoPlayer[]) {
  const deck = createOchoDeck(players.length > 4 ? 2 : 1);
  const hands: Record<string, OchoCard[]> = {};
  for (const p of players) {
    hands[p.uid] = deck.splice(0, 7);
  }
  let topIdx = deck.findIndex((c) => c.color !== 'wild' && /^\d$/.test(c.value));
  if (topIdx < 0) topIdx = 0;
  const [firstCard] = deck.splice(topIdx, 1);
  return {
    deck,
    discardPile: [firstCard],
    hands,
    activeColor: (firstCard.color === 'wild' ? 'red' : firstCard.color) as OchoColor,
    direction: 1 as 1 | -1,
    hasDrawnThisTurn: false,
  };
}

function isOchoCardPlayable(card: OchoCard, topCard: OchoCard, activeColor: OchoColor): boolean {
  if (card.color === 'wild') return true;
  if (card.color === activeColor) return true;
  if (card.value === topCard.value) return true;
  return false;
}

// ============================================================================
// CHESS
// ============================================================================
type ChessPiece = string | null; // 'wP','wN','wB','wR','wQ','wK','bP',...
interface ChessStateData {
  board: ChessPiece[][];
  castling: { wK: boolean; wQ: boolean; bK: boolean; bQ: boolean };
  enPassant: [number, number] | null;
  captured: { w: string[]; b: string[] };
  inCheck: 'w' | 'b' | null;
  lastMove: { from: [number, number]; to: [number, number] } | null;
}

function createInitialChessBoard(): ChessPiece[][] {
  return [
    ['bR', 'bN', 'bB', 'bQ', 'bK', 'bB', 'bN', 'bR'],
    ['bP', 'bP', 'bP', 'bP', 'bP', 'bP', 'bP', 'bP'],
    [null, null, null, null, null, null, null, null],
    [null, null, null, null, null, null, null, null],
    [null, null, null, null, null, null, null, null],
    [null, null, null, null, null, null, null, null],
    ['wP', 'wP', 'wP', 'wP', 'wP', 'wP', 'wP', 'wP'],
    ['wR', 'wN', 'wB', 'wQ', 'wK', 'wB', 'wN', 'wR'],
  ];
}

function initChessData(): ChessStateData {
  return {
    board: createInitialChessBoard(),
    castling: { wK: true, wQ: true, bK: true, bQ: true },
    enPassant: null,
    captured: { w: [], b: [] },
    inCheck: null,
    lastMove: null,
  };
}

function inBounds(r: number, c: number) {
  return r >= 0 && r < 8 && c >= 0 && c < 8;
}

function getPseudoMoves(
  board: ChessPiece[][],
  r: number,
  c: number,
  castling: ChessStateData['castling'],
  enPassant: [number, number] | null,
  includeCastling = true
): Array<[number, number]> {
  const piece = board[r][c];
  if (!piece) return [];
  const color = piece[0] as 'w' | 'b';
  const kind = piece[1];
  const opp = color === 'w' ? 'b' : 'w';
  const moves: Array<[number, number]> = [];

  if (kind === 'P') {
    const dir = color === 'w' ? -1 : 1;
    const startRow = color === 'w' ? 6 : 1;
    if (inBounds(r + dir, c) && !board[r + dir][c]) {
      moves.push([r + dir, c]);
      if (r === startRow && !board[r + dir * 2][c]) {
        moves.push([r + dir * 2, c]);
      }
    }
    for (const dc of [-1, 1]) {
      const nr = r + dir;
      const nc = c + dc;
      if (!inBounds(nr, nc)) continue;
      const target = board[nr][nc];
      if (target && target[0] === opp) moves.push([nr, nc]);
      else if (enPassant && enPassant[0] === nr && enPassant[1] === nc) moves.push([nr, nc]);
    }
    return moves;
  }

  if (kind === 'N') {
    for (const [dr, dc] of [
      [-2, -1], [-2, 1], [-1, -2], [-1, 2],
      [1, -2], [1, 2], [2, -1], [2, 1],
    ]) {
      const nr = r + dr;
      const nc = c + dc;
      if (inBounds(nr, nc) && board[nr][nc]?.[0] !== color) moves.push([nr, nc]);
    }
    return moves;
  }

  const dirs: Array<[number, number]> = [];
  if (kind === 'B' || kind === 'Q') dirs.push([-1, -1], [-1, 1], [1, -1], [1, 1]);
  if (kind === 'R' || kind === 'Q') dirs.push([-1, 0], [1, 0], [0, -1], [0, 1]);

  if (dirs.length > 0) {
    for (const [dr, dc] of dirs) {
      let nr = r + dr;
      let nc = c + dc;
      while (inBounds(nr, nc)) {
        const target = board[nr][nc];
        if (!target) {
          moves.push([nr, nc]);
        } else {
          if (target[0] === opp) moves.push([nr, nc]);
          break;
        }
        nr += dr;
        nc += dc;
      }
    }
    return moves;
  }

  if (kind === 'K') {
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const nr = r + dr;
        const nc = c + dc;
        if (inBounds(nr, nc) && board[nr][nc]?.[0] !== color) moves.push([nr, nc]);
      }
    }
    if (includeCastling) {
      const homeRow = color === 'w' ? 7 : 0;
      if (r === homeRow && c === 4 && !isSquareAttacked(board, homeRow, 4, opp)) {
        const canK = color === 'w' ? castling.wK : castling.bK;
        const canQ = color === 'w' ? castling.wQ : castling.bQ;
        if (
          canK &&
          !board[homeRow][5] &&
          !board[homeRow][6] &&
          board[homeRow][7] === `${color}R` &&
          !isSquareAttacked(board, homeRow, 5, opp) &&
          !isSquareAttacked(board, homeRow, 6, opp)
        ) {
          moves.push([homeRow, 6]);
        }
        if (
          canQ &&
          !board[homeRow][3] &&
          !board[homeRow][2] &&
          !board[homeRow][1] &&
          board[homeRow][0] === `${color}R` &&
          !isSquareAttacked(board, homeRow, 3, opp) &&
          !isSquareAttacked(board, homeRow, 2, opp)
        ) {
          moves.push([homeRow, 2]);
        }
      }
    }
  }
  return moves;
}

function isSquareAttacked(board: ChessPiece[][], tr: number, tc: number, byColor: 'w' | 'b'): boolean {
  const dummyCastling = { wK: false, wQ: false, bK: false, bQ: false };
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p || p[0] !== byColor) continue;
      if (p[1] === 'P') {
        const dir = byColor === 'w' ? -1 : 1;
        if (r + dir === tr && (c - 1 === tc || c + 1 === tc)) return true;
        continue;
      }
      const pseudo = getPseudoMoves(board, r, c, dummyCastling, null, false);
      if (pseudo.some(([mr, mc]) => mr === tr && mc === tc)) return true;
    }
  }
  return false;
}

function isKingInCheck(board: ChessPiece[][], color: 'w' | 'b'): boolean {
  const opp = color === 'w' ? 'b' : 'w';
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if (board[r][c] === `${color}K`) {
        return isSquareAttacked(board, r, c, opp);
      }
    }
  }
  return false;
}

function applyChessMoveSim(
  state: ChessStateData,
  from: [number, number],
  to: [number, number],
  promoteTo = 'Q'
): ChessStateData {
  const board = state.board.map((row) => [...row]);
  const castling = { ...state.castling };
  const captured = { w: [...state.captured.w], b: [...state.captured.b] };
  const [fr, fc] = from;
  const [tr, tc] = to;
  const piece = board[fr][fc]!;
  const color = piece[0] as 'w' | 'b';
  const kind = piece[1];
  const target = board[tr][tc];
  let nextEnPassant: [number, number] | null = null;

  if (target) captured[color].push(target);

  // En passant capture
  if (kind === 'P' && state.enPassant && tr === state.enPassant[0] && tc === state.enPassant[1] && !target) {
    const capRow = color === 'w' ? tr + 1 : tr - 1;
    const capPiece = board[capRow][tc];
    if (capPiece) captured[color].push(capPiece);
    board[capRow][tc] = null;
  }

  board[tr][tc] = piece;
  board[fr][fc] = null;

  // Pawn double push sets enPassant
  if (kind === 'P' && Math.abs(tr - fr) === 2) {
    nextEnPassant = [(fr + tr) / 2, fc];
  }

  // Promotion
  if (kind === 'P' && (tr === 0 || tr === 7)) {
    const validPromo = ['Q', 'R', 'B', 'N'].includes(promoteTo) ? promoteTo : 'Q';
    board[tr][tc] = `${color}${validPromo}`;
  }

  // Castling rook shift
  if (kind === 'K' && Math.abs(tc - fc) === 2) {
    if (tc === 6) {
      board[tr][5] = board[tr][7];
      board[tr][7] = null;
    } else if (tc === 2) {
      board[tr][3] = board[tr][0];
      board[tr][0] = null;
    }
  }

  if (piece === 'wK') { castling.wK = false; castling.wQ = false; }
  if (piece === 'bK') { castling.bK = false; castling.bQ = false; }
  if (fr === 7 && fc === 0) castling.wQ = false;
  if (fr === 7 && fc === 7) castling.wK = false;
  if (fr === 0 && fc === 0) castling.bQ = false;
  if (fr === 0 && fc === 7) castling.bK = false;
  if (tr === 7 && tc === 0) castling.wQ = false;
  if (tr === 7 && tc === 7) castling.wK = false;
  if (tr === 0 && tc === 0) castling.bQ = false;
  if (tr === 0 && tc === 7) castling.bK = false;

  const opp = color === 'w' ? 'b' : 'w';
  return {
    board,
    castling,
    enPassant: nextEnPassant,
    captured,
    inCheck: isKingInCheck(board, opp) ? opp : null,
    lastMove: { from, to },
  };
}

function getAllLegalChessMoves(state: ChessStateData, color: 'w' | 'b') {
  const legal: Array<{ from: [number, number]; to: [number, number] }> = [];
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = state.board[r][c];
      if (!p || p[0] !== color) continue;
      const pseudo = getPseudoMoves(state.board, r, c, state.castling, state.enPassant, true);
      for (const [tr, tc] of pseudo) {
        const sim = applyChessMoveSim(state, [r, c], [tr, tc]);
        if (!isKingInCheck(sim.board, color)) {
          legal.push({ from: [r, c], to: [tr, tc] });
        }
      }
    }
  }
  return legal;
}

// ============================================================================
// CHECKERS
// ============================================================================
type CheckerPiece = { c: 'r' | 'b'; king: boolean } | null;

function initCheckersData() {
  const board: CheckerPiece[][] = Array.from({ length: 8 }, (_, r) =>
    Array.from({ length: 8 }, (_, c) => {
      if ((r + c) % 2 !== 1) return null;
      if (r < 3) return { c: 'b', king: false };
      if (r > 4) return { c: 'r', king: false };
      return null;
    })
  );
  return {
    board,
    mustContinueFrom: null as [number, number] | null,
    lastMove: null as { from: [number, number]; to: [number, number] } | null,
  };
}

function getCheckerJumps(board: CheckerPiece[][], r: number, c: number): Array<[number, number]> {
  const p = board[r][c];
  if (!p) return [];
  const dirs = p.king
    ? [[-1, -1], [-1, 1], [1, -1], [1, 1]]
    : p.c === 'r'
      ? [[-1, -1], [-1, 1]]
      : [[1, -1], [1, 1]];
  const jumps: Array<[number, number]> = [];
  for (const [dr, dc] of dirs) {
    const mr = r + dr;
    const mc = c + dc;
    const jr = r + dr * 2;
    const jc = c + dc * 2;
    if (inBounds(jr, jc) && board[mr][mc] && board[mr][mc]!.c !== p.c && !board[jr][jc]) {
      jumps.push([jr, jc]);
    }
  }
  return jumps;
}

function getAllCheckerMoves(
  board: CheckerPiece[][],
  color: 'r' | 'b',
  mustContinueFrom: [number, number] | null
) {
  const jumps: Array<{ from: [number, number]; to: [number, number] }> = [];
  const steps: Array<{ from: [number, number]; to: [number, number] }> = [];

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if (mustContinueFrom && (mustContinueFrom[0] !== r || mustContinueFrom[1] !== c)) continue;
      const p = board[r][c];
      if (!p || p.c !== color) continue;
      for (const to of getCheckerJumps(board, r, c)) {
        jumps.push({ from: [r, c], to });
      }
      if (!mustContinueFrom) {
        const dirs = p.king
          ? [[-1, -1], [-1, 1], [1, -1], [1, 1]]
          : p.c === 'r'
            ? [[-1, -1], [-1, 1]]
            : [[1, -1], [1, 1]];
        for (const [dr, dc] of dirs) {
          const nr = r + dr;
          const nc = c + dc;
          if (inBounds(nr, nc) && !board[nr][nc]) steps.push({ from: [r, c], to: [nr, nc] });
        }
      }
    }
  }
  return jumps.length > 0 ? { moves: jumps, hasJump: true } : { moves: steps, hasJump: false };
}

// ============================================================================
// CONNECT 4
// ============================================================================
function initConnect4Data() {
  return {
    board: Array.from({ length: 6 }, () => Array<number | null>(7).fill(null)),
    winningCells: [] as Array<[number, number]>,
  };
}

function findConnect4Win(board: (number | null)[][], seat: number): Array<[number, number]> | null {
  const dirs = [[0, 1], [1, 0], [1, 1], [1, -1]];
  for (let r = 0; r < 6; r++) {
    for (let c = 0; c < 7; c++) {
      if (board[r][c] !== seat) continue;
      for (const [dr, dc] of dirs) {
        const cells: Array<[number, number]> = [[r, c]];
        for (let k = 1; k < 4; k++) {
          const nr = r + dr * k;
          const nc = c + dc * k;
          if (nr < 0 || nr >= 6 || nc < 0 || nc >= 7 || board[nr][nc] !== seat) break;
          cells.push([nr, nc]);
        }
        if (cells.length === 4) return cells;
      }
    }
  }
  return null;
}

// ============================================================================
// REVERSI
// ============================================================================
function getReversiFlips(board: (number | null)[][], r: number, c: number, seat: number): Array<[number, number]> {
  if (board[r][c] !== null) return [];
  const opp = seat === 0 ? 1 : 0;
  const allFlips: Array<[number, number]> = [];
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const line: Array<[number, number]> = [];
      let nr = r + dr;
      let nc = c + dc;
      while (inBounds(nr, nc) && board[nr][nc] === opp) {
        line.push([nr, nc]);
        nr += dr;
        nc += dc;
      }
      if (line.length > 0 && inBounds(nr, nc) && board[nr][nc] === seat) {
        allFlips.push(...line);
      }
    }
  }
  return allFlips;
}

function getReversiValidMoves(board: (number | null)[][], seat: number): Array<[number, number]> {
  const valid: Array<[number, number]> = [];
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if (getReversiFlips(board, r, c, seat).length > 0) valid.push([r, c]);
    }
  }
  return valid;
}

function initReversiData() {
  const board: (number | null)[][] = Array.from({ length: 8 }, () => Array<number | null>(8).fill(null));
  board[3][3] = 1;
  board[3][4] = 0;
  board[4][3] = 0;
  board[4][4] = 1;
  return {
    board,
    validMoves: getReversiValidMoves(board, 0),
    counts: [2, 2],
  };
}

// ============================================================================
// SEA BATTLE (8x8)
// ============================================================================
interface ShipSpec {
  id: string;
  size: number;
  cells: Array<[number, number]>;
}

function generateSeaFleet(): ShipSpec[] {
  const sizes = [4, 3, 3, 2, 2];
  const occupied = new Set<string>();
  const ships: ShipSpec[] = [];
  sizes.forEach((size, idx) => {
    for (let attempt = 0; attempt < 150; attempt++) {
      const horiz = Math.random() < 0.5;
      const r = Math.floor(Math.random() * (horiz ? 8 : 9 - size));
      const c = Math.floor(Math.random() * (horiz ? 9 - size : 8));
      const cells: Array<[number, number]> = [];
      let clash = false;
      for (let k = 0; k < size; k++) {
        const cr = r + (horiz ? 0 : k);
        const cc = c + (horiz ? k : 0);
        if (occupied.has(`${cr},${cc}`)) {
          clash = true;
          break;
        }
        cells.push([cr, cc]);
      }
      if (!clash) {
        cells.forEach(([cr, cc]) => occupied.add(`${cr},${cc}`));
        ships.push({ id: `s_${idx}`, size, cells });
        break;
      }
    }
  });
  return ships;
}

function initSeaBattleData(players: PlatoPlayer[]) {
  const fleets: Record<string, ShipSpec[]> = {};
  const shotsTaken: Record<string, Array<{ r: number; c: number; hit: boolean }>> = {};
  for (const p of players) {
    fleets[p.uid] = generateSeaFleet();
    shotsTaken[p.uid] = [];
  }
  return { fleets, shotsTaken };
}

// ============================================================================
// DOTS & BOXES (5x5 dots -> 4x4 boxes)
// ============================================================================
function initDotsData(players: PlatoPlayer[]) {
  return {
    hLines: Array.from({ length: 5 }, () => Array<number | null>(4).fill(null)),
    vLines: Array.from({ length: 4 }, () => Array<number | null>(5).fill(null)),
    boxes: Array.from({ length: 4 }, () => Array<number | null>(4).fill(null)),
    scores: players.map(() => 0),
  };
}

// ============================================================================
// BANKROLL (DICE RACE TO 100)
// ============================================================================
function initBankrollData(players: PlatoPlayer[]) {
  return {
    scores: players.map(() => 0),
    turnPot: 0,
    lastDie: null as number | null,
    targetScore: 100,
  };
}

// ============================================================================
// WORD GUESS (PLATO HANG)
// ============================================================================
const WORD_BANK: Array<{ category: string; word: string }> = [
  { category: 'Animals', word: 'PANTHER' },
  { category: 'Animals', word: 'DOLPHIN' },
  { category: 'Animals', word: 'CHAMELEON' },
  { category: 'Animals', word: 'FLAMINGO' },
  { category: 'Animals', word: 'PENGUIN' },
  { category: 'Space', word: 'NEBULA' },
  { category: 'Space', word: 'ECLIPSE' },
  { category: 'Space', word: 'ASTEROID' },
  { category: 'Space', word: 'GALAXY' },
  { category: 'Music', word: 'SYMPHONY' },
  { category: 'Music', word: 'GUITAR' },
  { category: 'Music', word: 'HARMONY' },
  { category: 'Music', word: 'VINYL' },
  { category: 'Food', word: 'ESPRESSO' },
  { category: 'Food', word: 'CROISSANT' },
  { category: 'Food', word: 'AVOCADO' },
  { category: 'Food', word: 'PANCAKE' },
  { category: 'Food', word: 'PIZZA' },
  { category: 'Travel', word: 'HORIZON' },
  { category: 'Travel', word: 'ISLAND' },
  { category: 'Travel', word: 'COMPASS' },
  { category: 'Travel', word: 'PASSPORT' },
  { category: 'Sports', word: 'VOLLEYBALL' },
  { category: 'Sports', word: 'MARATHON' },
  { category: 'Sports', word: 'BASKETBALL' },
  { category: 'Sports', word: 'BADMINTON' },
  { category: 'Tech', word: 'KEYBOARD' },
  { category: 'Tech', word: 'SATELLITE' },
  { category: 'Tech', word: 'SPEAKER' },
  { category: 'Nature', word: 'WATERFALL' },
  { category: 'Nature', word: 'VOLCANO' },
  { category: 'Nature', word: 'RAINBOW' },
];

function initWordGuessData(players: PlatoPlayer[]) {
  const pick = WORD_BANK[Math.floor(Math.random() * WORD_BANK.length)];
  return {
    category: pick.category,
    secretWord: pick.word,
    guessed: [] as string[],
    wrongCount: 0,
    maxWrong: 7,
    scores: Object.fromEntries(players.map((p) => [p.uid, 0])) as Record<string, number>,
  };
}

// ============================================================================
// CARROM
// ============================================================================
interface CarromData {
  coins: CarromCoin[];
  preShotCoins: CarromCoin[] | null;
  lastShot: {
    seq: number;
    seat: number;
    strikerX: number;
    vx: number;
    vy: number;
  } | null;
  queenOwner: number | null;
  queenPendingSeat: number | null;
  pocketedCounts: [number, number];
  strikerX: number;
}

function initCarromData(): CarromData {
  const coins = createInitialCarromCoins();
  return {
    coins,
    preShotCoins: null,
    lastShot: null,
    queenOwner: null,
    queenPendingSeat: null,
    pocketedCounts: [0, 0],
    strikerX: findNearestFreeStrikerX(coins, 500, 0),
  };
}

function segmentMinDistSq(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  px: number,
  py: number
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const abLenSq = abx * abx + aby * aby;
  if (abLenSq < 1e-6) return (px - ax) ** 2 + (py - ay) ** 2;
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / abLenSq));
  const cx = ax + t * abx;
  const cy = ay + t * aby;
  return (px - cx) ** 2 + (py - cy) ** 2;
}

// ============================================================================
// PUBLIC ENGINE ENTRY POINTS
// ============================================================================
function buildInitialGameData(gameId: PlatoGameId, players: PlatoPlayer[]): Record<string, unknown> {
  switch (gameId) {
    case 'carroms':
      return initCarromData() as unknown as Record<string, unknown>;
    case 'ludo':
      return initLudoData(players);
    case 'ocho':
      return initOchoData(players);
    case 'chess':
      return initChessData() as unknown as Record<string, unknown>;
    case 'checkers':
      return initCheckersData() as unknown as Record<string, unknown>;
    case 'connect4':
      return initConnect4Data() as unknown as Record<string, unknown>;
    case 'reversi':
      return initReversiData() as unknown as Record<string, unknown>;
    case 'seabattle':
      return initSeaBattleData(players) as unknown as Record<string, unknown>;
    case 'dots':
      return initDotsData(players) as unknown as Record<string, unknown>;
    case 'bankroll':
      return initBankrollData(players) as unknown as Record<string, unknown>;
    case 'wordguess':
      return initWordGuessData(players) as unknown as Record<string, unknown>;
  }
}

function remapUidInGameData(game: PlatoGameState, oldUid: string, newUid: string) {
  const data = game.data as Record<string, unknown>;
  if (!data || typeof data !== 'object') return;
  if (game.gameId === 'ocho' && data.hands && typeof data.hands === 'object') {
    const hands = data.hands as Record<string, unknown>;
    if (oldUid in hands) {
      hands[newUid] = hands[oldUid];
      delete hands[oldUid];
    }
  } else if (game.gameId === 'seabattle') {
    const fleets = data.fleets as Record<string, unknown> | undefined;
    const shotsTaken = data.shotsTaken as Record<string, unknown> | undefined;
    if (fleets && oldUid in fleets) {
      fleets[newUid] = fleets[oldUid];
      delete fleets[oldUid];
    }
    if (shotsTaken && oldUid in shotsTaken) {
      shotsTaken[newUid] = shotsTaken[oldUid];
      delete shotsTaken[oldUid];
    }
  } else if (game.gameId === 'wordguess' && data.scores && typeof data.scores === 'object') {
    const scores = data.scores as Record<string, number>;
    if (oldUid in scores) {
      scores[newUid] = scores[oldUid];
      delete scores[oldUid];
    }
  }
  if (game.winnerUid === oldUid) {
    game.winnerUid = newUid;
  }
}

export function createPlatoGame(
  gameId: PlatoGameId,
  ctx: ServerGameRoomContext,
  initiatorUid: string,
  selectedPlayerUids?: string[],
  maxPlayersOverride?: number
): PlatoGameState {
  const limits = GAME_LIMITS[gameId] || { min: 2, max: 2 };
  const validOverride =
    gameId === 'ocho' &&
    typeof maxPlayersOverride === 'number' &&
    Number.isInteger(maxPlayersOverride) &&
    maxPlayersOverride >= limits.min &&
    maxPlayersOverride <= limits.max
      ? maxPlayersOverride
      : gameId === 'carroms' && (maxPlayersOverride === 2 || maxPlayersOverride === 4)
        ? maxPlayersOverride
        : null;
  const defaultMax = gameId === 'carroms' ? 2 : limits.max;
  const baseMax = validOverride !== null ? validOverride : defaultMax;
  const selectedCount = Array.isArray(selectedPlayerUids) ? selectedPlayerUids.length : 0;
  const effectiveMax =
    gameId === 'carroms'
      ? selectedCount > 2 || baseMax === 4
        ? 4
        : 2
      : Math.min(limits.max, Math.max(baseMax, selectedCount));
  const players: PlatoPlayer[] = [];

  if (Array.isArray(selectedPlayerUids) && selectedPlayerUids.length > 0) {
    const seen = new Set<string>();
    const orderedUids = selectedPlayerUids.includes(initiatorUid)
      ? selectedPlayerUids
      : [initiatorUid, ...selectedPlayerUids];

    for (const uid of orderedUids) {
      if (players.length >= effectiveMax || seen.has(uid)) continue;
      const p = ctx.participants.find((part) => part.uid === uid);
      if (!p) continue;
      seen.add(uid);
      players.push({
        uid: p.uid,
        displayName: p.displayName,
        photoUrl: p.photoUrl,
        isBot: false,
        seat: players.length,
      });
    }
  }

  if (players.length === 0) {
    const initiator =
      ctx.participants.find((p) => p.uid === initiatorUid) || ctx.participants[0];
    if (initiator) {
      players.push({
        uid: initiator.uid,
        displayName: initiator.displayName,
        photoUrl: initiator.photoUrl,
        isBot: false,
        seat: 0,
      });
    }
  }

  const carromsReady = gameId !== 'carroms' || players.length === effectiveMax;
  const startNow =
    players.length >= limits.min &&
    carromsReady &&
    (players.length >= effectiveMax || (selectedCount >= limits.min && gameId !== 'carroms'));
  const finalMax =
    startNow && selectedCount >= limits.min && gameId !== 'carroms'
      ? players.length
      : effectiveMax;

  return {
    gameId,
    roomId: ctx.roomId,
    hostUid: ctx.hostUid,
    status: startNow ? 'playing' : 'lobby',
    minPlayers: limits.min,
    maxPlayers: finalMax,
    players,
    turnIndex: 0,
    winnerUid: null,
    winnerName: null,
    lastEvent: startNow
      ? `${players.map((p) => p.displayName).join(' vs ')} — Match started!`
      : `Waiting for players (${players.length}/${finalMax} seated) — invite or add Bots`,
    data: startNow ? buildInitialGameData(gameId, players) : {},
  };
}

export function assignPlatoPlayer(
  game: PlatoGameState,
  participant: { uid: string; displayName: string; photoUrl: string }
): boolean {
  if (game.players.some((p) => p.uid === participant.uid)) return false;

  if (game.players.length >= game.maxPlayers) {
    const botIdx = game.players.findIndex((p) => p.isBot);
    if (botIdx === -1) return false;
    const oldBot = game.players[botIdx];
    game.players[botIdx] = {
      uid: participant.uid,
      displayName: participant.displayName,
      photoUrl: participant.photoUrl,
      isBot: false,
      seat: botIdx,
    };
    if (game.status === 'playing' || game.status === 'finished') {
      remapUidInGameData(game, oldBot.uid, participant.uid);
    }
    game.lastEvent = `${participant.displayName} took over ${oldBot.displayName}'s seat`;
    return true;
  }

  // In playing state of fixed-seat games (e.g. Ludo/Ocho/Dots/Bankroll/SeaBattle),
  // if there is a bot we could replace, or for wordguess anyone can join anytime,
  // otherwise add if lobby or restart cleanly if adding a 3rd/4th player mid-game.
  if (game.status === 'playing' && game.gameId !== 'wordguess') {
    const botIdx = game.players.findIndex((p) => p.isBot);
    if (botIdx !== -1) {
      const oldBot = game.players[botIdx];
      game.players[botIdx] = {
        uid: participant.uid,
        displayName: participant.displayName,
        photoUrl: participant.photoUrl,
        isBot: false,
        seat: botIdx,
      };
      remapUidInGameData(game, oldBot.uid, participant.uid);
      game.lastEvent = `${participant.displayName} took over ${oldBot.displayName}'s seat`;
      return true;
    }
    game.players.push({
      uid: participant.uid,
      displayName: participant.displayName,
      photoUrl: participant.photoUrl,
      isBot: false,
      seat: game.players.length,
    });
    resetPlatoGame(game);
    game.lastEvent = `${participant.displayName} joined — fresh round started!`;
    return true;
  }

  game.players.push({
    uid: participant.uid,
    displayName: participant.displayName,
    photoUrl: participant.photoUrl,
    isBot: false,
    seat: game.players.length,
  });

  if (game.status === 'lobby' && game.players.length >= game.maxPlayers) {
    game.status = 'playing';
    game.turnIndex = 0;
    game.winnerUid = null;
    game.winnerName = null;
    game.data = buildInitialGameData(game.gameId, game.players);
    game.lastEvent = `${participant.displayName} joined — match started!`;
  } else if (game.status === 'lobby') {
    game.lastEvent =
      game.players.length >= game.minPlayers
        ? `${participant.displayName} joined (${game.players.length}/${game.maxPlayers}) — ready to start or wait for more!`
        : `${participant.displayName} joined (${game.players.length}/${game.maxPlayers})`;
  } else {
    game.lastEvent = `${participant.displayName} joined seat ${game.players.length}`;
    if (game.gameId === 'wordguess' && game.status === 'playing') {
      const d = game.data as ReturnType<typeof initWordGuessData>;
      d.scores[participant.uid] = 0;
    }
  }
  return true;
}

export function joinPlatoSeat(
  game: PlatoGameState,
  participant: { uid: string; displayName: string; photoUrl: string }
): PlatoGameState {
  assignPlatoPlayer(game, participant);
  return game;
}

export function removePlatoPlayer(game: PlatoGameState, targetUid: string): boolean {
  const idx = game.players.findIndex((p) => p.uid === targetUid);
  if (idx === -1) return false;
  const [removed] = game.players.splice(idx, 1);
  game.players = game.players.map((p, i) => ({ ...p, seat: i }));

  if (game.players.length < game.minPlayers) {
    game.status = 'lobby';
    game.data = {};
    game.turnIndex = 0;
    game.winnerUid = null;
    game.winnerName = null;
    game.lastEvent = `${removed.displayName} left the game — waiting for players`;
    return true;
  }

  if (game.gameId === 'wordguess' && game.status === 'playing') {
    const d = game.data as ReturnType<typeof initWordGuessData>;
    delete d.scores[targetUid];
    game.turnIndex = game.turnIndex % game.players.length;
    game.lastEvent = `${removed.displayName} left the game`;
    return true;
  }

  if (game.status === 'playing') {
    resetPlatoGame(game);
    game.lastEvent = `${removed.displayName} left — restarted with ${game.players.length} players`;
  } else {
    game.lastEvent = `${removed.displayName} removed from table`;
  }
  return true;
}

export function addPlatoBot(game: PlatoGameState, requestedCount = 1): PlatoGameState {
  const openSeats = game.maxPlayers - game.players.length;
  if (openSeats <= 0) return game;
  const toAdd = Math.max(1, Math.min(openSeats, Math.floor(requestedCount) || 1));

  const addedBots: PlatoPlayer[] = [];
  for (let i = 0; i < toAdd; i++) {
    const usedNums = new Set(
      game.players
        .filter((p) => p.isBot)
        .map((p) => {
          const m = p.displayName.match(/Bot(?:\s+(\d+))?$/);
          return m ? (m[1] ? Number(m[1]) : 1) : 0;
        })
    );
    let botNum = 1;
    while (usedNums.has(botNum)) botNum += 1;

    const bot: PlatoPlayer = {
      uid: `bot_${game.roomId}_${botNum}_${Date.now().toString(36)}_${i}`,
      displayName: `Plato Bot${botNum > 1 ? ` ${botNum}` : ''}`,
      photoUrl: '',
      isBot: true,
      seat: game.players.length,
    };
    game.players.push(bot);
    addedBots.push(bot);
  }

  if (game.status === 'lobby' && game.players.length >= game.maxPlayers) {
    game.status = 'playing';
    game.turnIndex = 0;
    game.winnerUid = null;
    game.winnerName = null;
    game.data = buildInitialGameData(game.gameId, game.players);
    game.lastEvent =
      addedBots.length > 1
        ? `${addedBots.length} Bots joined (${game.players.length} players) — match on!`
        : `${addedBots[0].displayName} joined — match on!`;
  } else if (game.gameId === 'wordguess' && game.status === 'playing') {
    const d = game.data as ReturnType<typeof initWordGuessData>;
    for (const bot of addedBots) {
      d.scores[bot.uid] = 0;
    }
    game.lastEvent =
      addedBots.length > 1
        ? `${addedBots.length} Bots joined the round!`
        : `${addedBots[0].displayName} joined the round!`;
  } else if (game.status === 'playing') {
    resetPlatoGame(game);
    game.lastEvent =
      addedBots.length > 1
        ? `Table filled to ${game.players.length} players — fresh round started!`
        : `${addedBots[0].displayName} joined (${game.players.length}/${game.maxPlayers}) — fresh round started!`;
  } else {
    game.lastEvent =
      addedBots.length > 1
        ? `${addedBots.length} Bots joined (${game.players.length}/${game.maxPlayers})`
        : `${addedBots[0].displayName} joined (${game.players.length}/${game.maxPlayers})`;
  }
  return game;
}

export function startPlatoLobbyGame(game: PlatoGameState): boolean {
  if (game.status !== 'lobby') return false;
  if (game.players.length < game.minPlayers) return false;
  if (game.gameId === 'carroms' && game.players.length !== 2 && game.players.length !== 4) {
    return false;
  }

  game.players = game.players.map((p, i) => ({ ...p, seat: i }));
  game.maxPlayers = game.players.length;
  game.status = 'playing';
  game.turnIndex = 0;
  game.winnerUid = null;
  game.winnerName = null;
  game.data = buildInitialGameData(game.gameId, game.players);
  game.lastEvent = `Started ${game.players.length}-player match!`;
  return true;
}

export function setPlatoMaxPlayers(game: PlatoGameState, nextMax: number): boolean {
  if (game.gameId === 'ocho') {
    if (!Number.isInteger(nextMax) || nextMax < 2 || nextMax > 8) return false;
  } else if (game.gameId === 'carroms') {
    if (nextMax !== 2 && nextMax !== 4) return false;
  } else {
    return false;
  }
  if (game.maxPlayers === nextMax) return false;

  const humanCount = game.players.filter((p) => !p.isBot).length;
  if (humanCount > nextMax) return false;

  game.maxPlayers = nextMax;
  let trimmed = false;
  while (game.players.length > nextMax) {
    const botIdx = [...game.players].reverse().findIndex((p) => p.isBot);
    if (botIdx === -1) break;
    const actualIdx = game.players.length - 1 - botIdx;
    game.players.splice(actualIdx, 1);
    trimmed = true;
  }
  game.players = game.players.map((p, i) => ({ ...p, seat: i }));

  if (game.gameId === 'carroms' && game.status === 'playing' && game.players.length !== nextMax) {
    game.status = 'lobby';
    game.data = {};
    game.turnIndex = 0;
    game.winnerUid = null;
    game.winnerName = null;
    game.lastEvent = `Carroms set to ${nextMax} players (${game.players.length}/${nextMax} seated)`;
    return true;
  }

  if (trimmed && game.status === 'playing') {
    resetPlatoGame(game);
    game.lastEvent = `Table set to ${nextMax} players — fresh round started!`;
  } else {
    game.lastEvent = `Table set to ${nextMax} players (${game.players.length}/${nextMax} seated)`;
  }
  return true;
}

export function resetPlatoGame(game: PlatoGameState): PlatoGameState {
  game.players = game.players.map((p, idx) => ({ ...p, seat: idx }));
  if (game.players.length < game.minPlayers) {
    game.status = 'lobby';
    game.data = {};
  } else {
    game.status = 'playing';
    game.data = buildInitialGameData(game.gameId, game.players);
  }
  game.turnIndex = 0;
  game.winnerUid = null;
  game.winnerName = null;
  game.lastEvent = 'New round started!';
  return game;
}

export function applyPlatoAction(
  game: PlatoGameState,
  actorUid: string,
  action: Record<string, unknown>
): boolean {
  if (game.status !== 'playing') return false;
  const actorSeat = game.players.findIndex((p) => p.uid === actorUid);
  if (actorSeat === -1) return false;
  const actor = game.players[actorSeat];
  const isTurn = actorSeat === game.turnIndex;

  // Sea Battle allows shuffling own fleet before shots have been fired at it
  if (game.gameId === 'seabattle' && action.kind === 'shuffle') {
    const d = game.data as ReturnType<typeof initSeaBattleData>;
    const totalShots = Object.values(d.shotsTaken).reduce((acc, s) => acc + s.length, 0);
    if (totalShots === 0) {
      d.fleets[actorUid] = generateSeaFleet();
      game.lastEvent = `${actor.displayName} shuffled their fleet`;
      return true;
    }
    return false;
  }

  // Word Guess allows any seated player to guess on turn (or co-op if 1 player)
  if (game.gameId === 'wordguess') {
    if (!isTurn && game.players.length > 1) return false;
    const d = game.data as ReturnType<typeof initWordGuessData>;
    const letter = String(action.letter || '').toUpperCase().slice(0, 1);
    if (!/^[A-Z]$/.test(letter) || d.guessed.includes(letter)) return false;
    d.guessed.push(letter);

    const hits = d.secretWord.split('').filter((ch) => ch === letter).length;
    if (hits > 0) {
      d.scores[actorUid] = (d.scores[actorUid] || 0) + hits * 10;
      const allSolved = d.secretWord.split('').every((ch) => d.guessed.includes(ch));
      if (allSolved) {
        d.scores[actorUid] += 30;
        game.status = 'finished';
        game.winnerUid = actor.uid;
        game.winnerName = actor.displayName;
        game.lastEvent = `${actor.displayName} solved "${d.secretWord}"!`;
      } else {
        game.lastEvent = `${actor.displayName} found ${hits}× "${letter}"!`;
      }
    } else {
      d.wrongCount += 1;
      if (d.wrongCount >= d.maxWrong) {
        game.status = 'finished';
        game.winnerUid = null;
        game.winnerName = null;
        game.lastEvent = `Out of tries! Word was ${d.secretWord}`;
      } else {
        game.turnIndex = (game.turnIndex + 1) % game.players.length;
        game.lastEvent = `"${letter}" is not in the word`;
      }
    }
    return true;
  }

  if (!isTurn) return false;

  if (game.gameId === 'ludo') {
    const d = game.data as ReturnType<typeof initLudoData>;
    if (action.kind === 'roll') {
      if (d.mustMove && d.dice !== null) return false;
      const die = Math.floor(Math.random() * 6) + 1;
      d.dice = die;
      d.lastRoll = { seat: actorSeat, value: die };
      const legal = ludoLegalTokens(d.tokens[actorSeat], die);
      if (legal.length === 0) {
        d.dice = null;
        d.mustMove = false;
        game.turnIndex = (game.turnIndex + 1) % game.players.length;
        game.lastEvent = `${actor.displayName} rolled ${die} — no legal moves`;
      } else {
        d.mustMove = true;
        game.lastEvent = `${actor.displayName} rolled a ${die}!`;
      }
      return true;
    }

    if (action.kind === 'move') {
      if (!d.mustMove || d.dice === null) return false;
      const tokenIdx = Number(action.tokenIndex);
      if (!Number.isInteger(tokenIdx) || tokenIdx < 0 || tokenIdx > 3) return false;
      const die = d.dice;
      const pos = d.tokens[actorSeat][tokenIdx];
      let nextPos = pos;
      if (pos === -1) {
        if (die !== 6) return false;
        nextPos = 0;
      } else if (pos + die <= 56) {
        nextPos = pos + die;
      } else {
        return false;
      }

      d.tokens[actorSeat][tokenIdx] = nextPos;
      let capturedSomeone = false;

      const landedGlobal = ludoGlobalSquare(actorSeat, nextPos);
      if (landedGlobal !== null && !LUDO_SAFE_GLOBAL.has(landedGlobal)) {
        for (let s = 0; s < game.players.length; s++) {
          if (s === actorSeat) continue;
          for (let t = 0; t < 4; t++) {
            const oppGlobal = ludoGlobalSquare(s, d.tokens[s][t]);
            if (oppGlobal === landedGlobal) {
              d.tokens[s][t] = -1;
              capturedSomeone = true;
            }
          }
        }
      }

      d.dice = null;
      d.mustMove = false;

      if (d.tokens[actorSeat].every((p) => p === 56)) {
        game.status = 'finished';
        game.winnerUid = actor.uid;
        game.winnerName = actor.displayName;
        game.lastEvent = `${actor.displayName} won Ludo!`;
        return true;
      }

      if (die === 6 || capturedSomeone || nextPos === 56) {
        game.lastEvent = capturedSomeone
          ? `${actor.displayName} captured a token! Bonus roll!`
          : nextPos === 56
            ? `${actor.displayName} reached Home! Bonus roll!`
            : `${actor.displayName} rolled 6 — roll again!`;
      } else {
        game.turnIndex = (game.turnIndex + 1) % game.players.length;
        game.lastEvent = `${actor.displayName} moved token`;
      }
      return true;
    }
    return false;
  }

  if (game.gameId === 'ocho') {
    const d = game.data as ReturnType<typeof initOchoData>;
    const hand = d.hands[actorUid] || [];
    const topCard = d.discardPile[d.discardPile.length - 1];

    const drawCards = (targetUid: string, count: number) => {
      if (!d.hands[targetUid]) d.hands[targetUid] = [];
      for (let i = 0; i < count; i++) {
        if (d.deck.length === 0) {
          if (d.discardPile.length <= 1) break;
          const top = d.discardPile.pop()!;
          d.deck = shuffle(d.discardPile);
          d.discardPile = [top];
        }
        const c = d.deck.pop();
        if (c) d.hands[targetUid].push(c);
      }
    };

    if (action.kind === 'draw') {
      if (d.hasDrawnThisTurn) return false;
      drawCards(actorUid, 1);
      d.hasDrawnThisTurn = true;
      const drawn = d.hands[actorUid][d.hands[actorUid].length - 1];
      if (!drawn || !isOchoCardPlayable(drawn, topCard, d.activeColor)) {
        d.hasDrawnThisTurn = false;
        game.turnIndex =
          (game.turnIndex + d.direction + game.players.length) % game.players.length;
        game.lastEvent = `${actor.displayName} drew a card`;
      } else {
        game.lastEvent = `${actor.displayName} drew a playable card`;
      }
      return true;
    }

    if (action.kind === 'pass') {
      if (!d.hasDrawnThisTurn) return false;
      d.hasDrawnThisTurn = false;
      game.turnIndex =
        (game.turnIndex + d.direction + game.players.length) % game.players.length;
      game.lastEvent = `${actor.displayName} passed`;
      return true;
    }

    if (action.kind === 'play') {
      const cardId = String(action.cardId || '');
      const idx = hand.findIndex((c) => c.id === cardId);
      if (idx === -1) return false;
      const card = hand[idx];
      if (!isOchoCardPlayable(card, topCard, d.activeColor)) return false;

      hand.splice(idx, 1);
      d.discardPile.push(card);
      d.hasDrawnThisTurn = false;

      const chosenColor = String(action.chosenColor || 'red');
      if (card.color === 'wild') {
        d.activeColor = (['red', 'blue', 'green', 'yellow'].includes(chosenColor)
          ? chosenColor
          : 'red') as OchoColor;
      } else {
        d.activeColor = card.color;
      }

      if (hand.length === 0) {
        game.status = 'finished';
        game.winnerUid = actor.uid;
        game.winnerName = actor.displayName;
        game.lastEvent = `${actor.displayName} won Ocho!`;
        return true;
      }

      let steps = 1;
      if (card.value === 'reverse') {
        if (game.players.length === 2) {
          steps = 2;
        } else {
          d.direction = (d.direction * -1) as 1 | -1;
        }
      } else if (card.value === 'skip') {
        steps = 2;
      } else if (card.value === 'draw2') {
        const victimIdx =
          (game.turnIndex + d.direction + game.players.length) % game.players.length;
        drawCards(game.players[victimIdx].uid, 2);
        steps = 2;
      } else if (card.value === 'wild4') {
        const victimIdx =
          (game.turnIndex + d.direction + game.players.length) % game.players.length;
        drawCards(game.players[victimIdx].uid, 4);
        steps = 2;
      }

      game.turnIndex =
        (game.turnIndex + d.direction * steps + game.players.length * 4) % game.players.length;
      game.lastEvent =
        hand.length === 1
          ? `${actor.displayName} called OCHO! (1 card left)`
          : `${actor.displayName} played ${card.value}`;
      return true;
    }
    return false;
  }

  if (game.gameId === 'chess') {
    const d = game.data as unknown as ChessStateData;
    const from = action.from as [number, number];
    const to = action.to as [number, number];
    if (!Array.isArray(from) || !Array.isArray(to)) return false;
    const myColor: 'w' | 'b' = actorSeat === 0 ? 'w' : 'b';
    const oppColor: 'w' | 'b' = myColor === 'w' ? 'b' : 'w';
    const legal = getAllLegalChessMoves(d, myColor);
    const isValid = legal.some(
      (m) => m.from[0] === from[0] && m.from[1] === from[1] && m.to[0] === to[0] && m.to[1] === to[1]
    );
    if (!isValid) return false;

    const nextState = applyChessMoveSim(d, from, to, String(action.promote || 'Q'));
    game.data = nextState as unknown as Record<string, unknown>;

    const oppMoves = getAllLegalChessMoves(nextState, oppColor);
    if (oppMoves.length === 0) {
      game.status = 'finished';
      if (nextState.inCheck === oppColor) {
        game.winnerUid = actor.uid;
        game.winnerName = actor.displayName;
        game.lastEvent = `Checkmate! ${actor.displayName} wins!`;
      } else {
        game.winnerUid = null;
        game.winnerName = null;
        game.lastEvent = 'Stalemate — Draw!';
      }
      return true;
    }

    game.turnIndex = actorSeat === 0 ? 1 : 0;
    game.lastEvent = nextState.inCheck
      ? `${actor.displayName} put opponent in Check!`
      : `${actor.displayName} moved`;
    return true;
  }

  if (game.gameId === 'checkers') {
    const d = game.data as unknown as ReturnType<typeof initCheckersData>;
    const from = action.from as [number, number];
    const to = action.to as [number, number];
    if (!Array.isArray(from) || !Array.isArray(to)) return false;
    const myColor: 'r' | 'b' = actorSeat === 0 ? 'r' : 'b';
    const oppColor: 'r' | 'b' = myColor === 'r' ? 'b' : 'r';

    const { moves, hasJump } = getAllCheckerMoves(d.board, myColor, d.mustContinueFrom);
    const matched = moves.some(
      (m) => m.from[0] === from[0] && m.from[1] === from[1] && m.to[0] === to[0] && m.to[1] === to[1]
    );
    if (!matched) return false;

    const [fr, fc] = from;
    const [tr, tc] = to;
    const piece = { ...d.board[fr][fc]! };
    d.board[fr][fc] = null;
    if (hasJump) {
      const mr = (fr + tr) / 2;
      const mc = (fc + tc) / 2;
      d.board[mr][mc] = null;
    }

    const becameKing =
      !piece.king && ((myColor === 'r' && tr === 0) || (myColor === 'b' && tr === 7));
    if (becameKing) piece.king = true;
    d.board[tr][tc] = piece;
    d.lastMove = { from, to };

    if (hasJump && !becameKing && getCheckerJumps(d.board, tr, tc).length > 0) {
      d.mustContinueFrom = [tr, tc];
      game.lastEvent = `${actor.displayName} captured — multi-jump!`;
      return true;
    }

    d.mustContinueFrom = null;
    const oppMoves = getAllCheckerMoves(d.board, oppColor, null);
    if (oppMoves.moves.length === 0) {
      game.status = 'finished';
      game.winnerUid = actor.uid;
      game.winnerName = actor.displayName;
      game.lastEvent = `${actor.displayName} won Checkers!`;
      return true;
    }

    game.turnIndex = actorSeat === 0 ? 1 : 0;
    game.lastEvent = hasJump ? `${actor.displayName} captured a piece` : `${actor.displayName} moved`;
    return true;
  }

  if (game.gameId === 'connect4') {
    const d = game.data as unknown as ReturnType<typeof initConnect4Data>;
    const col = Number(action.col);
    if (!Number.isInteger(col) || col < 0 || col > 6) return false;
    let targetRow = -1;
    for (let r = 5; r >= 0; r--) {
      if (d.board[r][col] === null) {
        targetRow = r;
        break;
      }
    }
    if (targetRow === -1) return false;
    d.board[targetRow][col] = actorSeat;

    const winCells = findConnect4Win(d.board, actorSeat);
    if (winCells) {
      d.winningCells = winCells;
      game.status = 'finished';
      game.winnerUid = actor.uid;
      game.winnerName = actor.displayName;
      game.lastEvent = `${actor.displayName} connected 4!`;
      return true;
    }

    if (d.board[0].every((cell) => cell !== null)) {
      game.status = 'finished';
      game.winnerUid = null;
      game.winnerName = null;
      game.lastEvent = 'Board full — Draw!';
      return true;
    }

    game.turnIndex = actorSeat === 0 ? 1 : 0;
    game.lastEvent = `${actor.displayName} dropped disc in col ${col + 1}`;
    return true;
  }

  if (game.gameId === 'reversi') {
    const d = game.data as unknown as ReturnType<typeof initReversiData>;
    const r = Number(action.r);
    const c = Number(action.c);
    if (!Number.isInteger(r) || !Number.isInteger(c) || !inBounds(r, c)) return false;
    const flips = getReversiFlips(d.board, r, c, actorSeat);
    if (flips.length === 0) return false;

    d.board[r][c] = actorSeat;
    flips.forEach(([fr, fc]) => {
      d.board[fr][fc] = actorSeat;
    });

    let c0 = 0;
    let c1 = 0;
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        if (d.board[row][col] === 0) c0++;
        else if (d.board[row][col] === 1) c1++;
      }
    }
    d.counts = [c0, c1];

    const nextSeat = actorSeat === 0 ? 1 : 0;
    const nextMoves = getReversiValidMoves(d.board, nextSeat);
    if (nextMoves.length > 0) {
      game.turnIndex = nextSeat;
      d.validMoves = nextMoves;
      game.lastEvent = `${actor.displayName} flipped ${flips.length} discs`;
    } else {
      const sameMoves = getReversiValidMoves(d.board, actorSeat);
      if (sameMoves.length > 0) {
        d.validMoves = sameMoves;
        game.lastEvent = `${game.players[nextSeat].displayName} has no moves — ${actor.displayName} plays again`;
      } else {
        d.validMoves = [];
        game.status = 'finished';
        if (c0 !== c1) {
          const wSeat = c0 > c1 ? 0 : 1;
          game.winnerUid = game.players[wSeat].uid;
          game.winnerName = game.players[wSeat].displayName;
          game.lastEvent = `${game.winnerName} wins ${Math.max(c0, c1)}–${Math.min(c0, c1)}!`;
        } else {
          game.winnerUid = null;
          game.winnerName = null;
          game.lastEvent = `Tie game ${c0}–${c1}!`;
        }
      }
    }
    return true;
  }

  if (game.gameId === 'seabattle') {
    const d = game.data as unknown as ReturnType<typeof initSeaBattleData>;
    const r = Number(action.r);
    const c = Number(action.c);
    if (!Number.isInteger(r) || !Number.isInteger(c) || !inBounds(r, c)) return false;
    const myShots = d.shotsTaken[actorUid] || [];
    if (myShots.some((s) => s.r === r && s.c === c)) return false;

    const opp = game.players[actorSeat === 0 ? 1 : 0];
    const oppFleet = d.fleets[opp.uid] || [];
    const hitShip = oppFleet.find((ship) => ship.cells.some(([sr, sc]) => sr === r && sc === c));
    const isHit = Boolean(hitShip);
    myShots.push({ r, c, hit: isHit });
    d.shotsTaken[actorUid] = myShots;

    if (isHit && hitShip) {
      const shotSet = new Set(myShots.map((s) => `${s.r},${s.c}`));
      const shipSunk = hitShip.cells.every(([sr, sc]) => shotSet.has(`${sr},${sc}`));
      const allSunk = oppFleet.every((ship) =>
        ship.cells.every(([sr, sc]) => shotSet.has(`${sr},${sc}`))
      );
      if (allSunk) {
        game.status = 'finished';
        game.winnerUid = actor.uid;
        game.winnerName = actor.displayName;
        game.lastEvent = `${actor.displayName} sank the entire fleet!`;
        return true;
      }
      game.lastEvent = shipSunk
        ? `${actor.displayName} sank a ${hitShip.size}-cell ship! Fire again!`
        : `${actor.displayName} scored a HIT! Fire again!`;
      return true;
    }

    game.turnIndex = actorSeat === 0 ? 1 : 0;
    game.lastEvent = `${actor.displayName} fired at (${r + 1}, ${String.fromCharCode(65 + c)}) — Miss`;
    return true;
  }

  if (game.gameId === 'dots') {
    const d = game.data as unknown as ReturnType<typeof initDotsData>;
    const orient = action.orient === 'v' ? 'v' : 'h';
    const r = Number(action.r);
    const c = Number(action.c);
    if (orient === 'h') {
      if (r < 0 || r >= 5 || c < 0 || c >= 4 || d.hLines[r][c] !== null) return false;
      d.hLines[r][c] = actorSeat;
    } else {
      if (r < 0 || r >= 4 || c < 0 || c >= 5 || d.vLines[r][c] !== null) return false;
      d.vLines[r][c] = actorSeat;
    }

    let claimed = 0;
    for (let br = 0; br < 4; br++) {
      for (let bc = 0; bc < 4; bc++) {
        if (
          d.boxes[br][bc] === null &&
          d.hLines[br][bc] !== null &&
          d.hLines[br + 1][bc] !== null &&
          d.vLines[br][bc] !== null &&
          d.vLines[br][bc + 1] !== null
        ) {
          d.boxes[br][bc] = actorSeat;
          d.scores[actorSeat] += 1;
          claimed += 1;
        }
      }
    }

    const totalClaimed = d.scores.reduce((a, b) => a + b, 0);
    if (totalClaimed >= 16) {
      game.status = 'finished';
      const maxScore = Math.max(...d.scores);
      const winners = game.players.filter((_, idx) => d.scores[idx] === maxScore);
      if (winners.length === 1) {
        game.winnerUid = winners[0].uid;
        game.winnerName = winners[0].displayName;
        game.lastEvent = `${winners[0].displayName} wins Dots & Boxes (${maxScore} boxes)!`;
      } else {
        game.winnerUid = null;
        game.winnerName = null;
        game.lastEvent = `Tie at ${maxScore} boxes!`;
      }
      return true;
    }

    if (claimed > 0) {
      game.lastEvent = `${actor.displayName} claimed ${claimed} box${claimed > 1 ? 'es' : ''}! Bonus turn!`;
    } else {
      game.turnIndex = (game.turnIndex + 1) % game.players.length;
      game.lastEvent = `${actor.displayName} drew a line`;
    }
    return true;
  }

  if (game.gameId === 'bankroll') {
    const d = game.data as unknown as ReturnType<typeof initBankrollData>;
    if (action.kind === 'roll') {
      const die = Math.floor(Math.random() * 6) + 1;
      d.lastDie = die;
      if (die === 1) {
        d.turnPot = 0;
        game.turnIndex = (game.turnIndex + 1) % game.players.length;
        game.lastEvent = `${actor.displayName} rolled 1 — busted pot!`;
      } else {
        d.turnPot += die;
        game.lastEvent = `${actor.displayName} rolled ${die} (pot: ${d.turnPot})`;
      }
      return true;
    }
    if (action.kind === 'bank') {
      if (d.turnPot === 0) return false;
      d.scores[actorSeat] += d.turnPot;
      const banked = d.turnPot;
      d.turnPot = 0;
      if (d.scores[actorSeat] >= d.targetScore) {
        game.status = 'finished';
        game.winnerUid = actor.uid;
        game.winnerName = actor.displayName;
        game.lastEvent = `${actor.displayName} hit ${d.scores[actorSeat]} pts and won Bankroll!`;
      } else {
        game.turnIndex = (game.turnIndex + 1) % game.players.length;
        game.lastEvent = `${actor.displayName} banked +${banked} (total ${d.scores[actorSeat]})`;
      }
      return true;
    }
    return false;
  }

  if (game.gameId === 'carroms') {
    const d = game.data as unknown as CarromData;
    if (action.kind !== 'shoot') return false;
    const rawX = Number(action.strikerX);
    const vx = Number(action.vx);
    const vy = Number(action.vy);
    if (!Number.isFinite(rawX) || !Number.isFinite(vx) || !Number.isFinite(vy)) return false;
    if (Math.hypot(vx, vy) < 2) return false;

    const totalPlayers = game.players.length === 4 ? 4 : 2;
    const strikerX = findNearestFreeStrikerX(d.coins, rawX, actorSeat, totalPlayers);
    const preShotCoins = d.coins.map((c) => ({ ...c }));
    const sim = simulateCarromShot(d.coins, actorSeat, { strikerX, vx, vy }, false, totalPlayers);

    d.preShotCoins = preShotCoins;
    d.coins = sim.coins;
    d.lastShot = {
      seq: (d.lastShot?.seq || 0) + 1,
      seat: actorSeat,
      strikerX,
      vx,
      vy,
    };

    const myTeam = actorSeat % 2; // Team 0 (seats 0 & 2) = white, Team 1 (seats 1 & 3) = black
    const myColor: 'white' | 'black' = myTeam === 0 ? 'white' : 'black';
    const myPocketed = sim.pocketedThisShot.filter((c) => c.color === myColor);
    const queenPocketed = sim.pocketedThisShot.some((c) => c.color === 'queen');

    const returnOneCoinToCenter = (color: 'white' | 'black' | 'queen'): boolean => {
      const target = d.coins.find((coin) => coin.color === color && coin.pocketed);
      if (!target) return false;
      const pos = findCenterFreePosition(d.coins);
      target.pocketed = false;
      target.x = pos.x;
      target.y = pos.y;
      return true;
    };

    let eventMsg = `${actor.displayName} took a shot`;
    let keepTurn = false;

    if (sim.strikerPocketed) {
      if (queenPocketed || d.queenPendingSeat === actorSeat) {
        returnOneCoinToCenter('queen');
        d.queenPendingSeat = null;
      }
      const penalized = returnOneCoinToCenter(myColor);
      keepTurn = false;
      eventMsg = penalized
        ? `${actor.displayName} pocketed the striker — foul! 1 coin returned`
        : `${actor.displayName} pocketed the striker — foul!`;
    } else {
      let coveredQueenMsg = '';
      if (d.queenPendingSeat === actorSeat) {
        if (myPocketed.length > 0) {
          d.queenOwner = myTeam;
          d.queenPendingSeat = null;
          coveredQueenMsg = ' & covered the Queen!';
        } else {
          returnOneCoinToCenter('queen');
          d.queenPendingSeat = null;
          coveredQueenMsg = ' — Queen returned to center';
        }
      }

      if (queenPocketed) {
        if (myPocketed.length > 0) {
          d.queenOwner = myTeam;
          d.queenPendingSeat = null;
          coveredQueenMsg = ' & covered the Queen!';
        } else {
          d.queenPendingSeat = actorSeat;
          coveredQueenMsg = ' — pocketed Queen! Sink your coin next to cover';
        }
      }

      if (myPocketed.length > 0 || queenPocketed) {
        keepTurn = true;
        if (queenPocketed && myPocketed.length === 0) {
          eventMsg = `${actor.displayName}${coveredQueenMsg.trim()}`;
        } else {
          eventMsg = `${actor.displayName} pocketed ${myPocketed.length} ${myColor} coin${myPocketed.length > 1 ? 's' : ''}${coveredQueenMsg}`;
        }
      } else {
        keepTurn = false;
        const oppPocketed = sim.pocketedThisShot.filter((c) => c.color !== myColor && c.color !== 'queen');
        if (oppPocketed.length > 0) {
          eventMsg = `${actor.displayName} sank opponent's coin${coveredQueenMsg}`;
        } else if (coveredQueenMsg) {
          eventMsg = `${actor.displayName}${coveredQueenMsg}`;
        } else {
          eventMsg = `${actor.displayName} missed`;
        }
      }
    }

    const wCount = d.coins.filter((c) => c.color === 'white' && c.pocketed).length;
    const bCount = d.coins.filter((c) => c.color === 'black' && c.pocketed).length;
    d.pocketedCounts = [wCount, bCount];

    if (wCount >= 9 || bCount >= 9) {
      if (d.queenPendingSeat !== null) {
        returnOneCoinToCenter('queen');
        d.queenPendingSeat = null;
      }
      const winnerTeam =
        wCount >= 9 && bCount >= 9
          ? d.queenOwner !== null
            ? d.queenOwner % 2
            : myTeam
          : wCount >= 9
            ? 0
            : 1;
      const partnerA = game.players[winnerTeam];
      const partnerB = totalPlayers === 4 ? game.players[winnerTeam + 2] : null;
      const winnerDisplay = partnerB
        ? `${partnerA.displayName} & ${partnerB.displayName}`
        : partnerA.displayName;
      game.status = 'finished';
      game.winnerUid = actorSeat % 2 === winnerTeam ? actor.uid : partnerA.uid;
      game.winnerName = winnerDisplay;
      game.lastEvent = `${winnerDisplay} cleared all 9 coins and won Carroms!`;
      return true;
    }

    if (!keepTurn) {
      game.turnIndex = (actorSeat + 1) % totalPlayers;
    }
    d.strikerX = findNearestFreeStrikerX(d.coins, 500, game.turnIndex, totalPlayers);
    game.lastEvent = eventMsg;
    return true;
  }

  return false;
}

export function computeBotAction(game: PlatoGameState): Record<string, unknown> | null {
  if (game.status !== 'playing') return null;
  const bot = game.players[game.turnIndex];
  if (!bot || !bot.isBot) return null;

  if (game.gameId === 'ludo') {
    const d = game.data as ReturnType<typeof initLudoData>;
    if (!d.mustMove || d.dice === null) return { kind: 'roll' };
    const legal = ludoLegalTokens(d.tokens[game.turnIndex], d.dice);
    if (legal.length === 0) return null;
    // Prefer coming out or advancing furthest token
    legal.sort((a, b) => d.tokens[game.turnIndex][b] - d.tokens[game.turnIndex][a]);
    return { kind: 'move', tokenIndex: legal[0] };
  }

  if (game.gameId === 'ocho') {
    const d = game.data as ReturnType<typeof initOchoData>;
    const hand = d.hands[bot.uid] || [];
    const topCard = d.discardPile[d.discardPile.length - 1];
    const playable = hand.find((c) => isOchoCardPlayable(c, topCard, d.activeColor));
    if (playable) {
      const colors: OchoColor[] = ['red', 'blue', 'green', 'yellow'];
      const colorCounts = Object.fromEntries(colors.map((c) => [c, 0])) as Record<OchoColor, number>;
      hand.forEach((c) => {
        if (c.color !== 'wild') colorCounts[c.color]++;
      });
      const bestColor = colors.sort((a, b) => colorCounts[b] - colorCounts[a])[0];
      return { kind: 'play', cardId: playable.id, chosenColor: bestColor };
    }
    return d.hasDrawnThisTurn ? { kind: 'pass' } : { kind: 'draw' };
  }

  if (game.gameId === 'chess') {
    const d = game.data as unknown as ChessStateData;
    const botColor: 'w' | 'b' = game.turnIndex === 0 ? 'w' : 'b';
    const legal = getAllLegalChessMoves(d, botColor);
    if (legal.length === 0) return null;
    const weights: Record<string, number> = { P: 1, N: 3, B: 3, R: 5, Q: 9, K: 100 };
    legal.sort((a, b) => {
      const capA = d.board[a.to[0]][a.to[1]];
      const capB = d.board[b.to[0]][b.to[1]];
      return (capB ? weights[capB[1]] || 0 : 0) - (capA ? weights[capA[1]] || 0 : 0);
    });
    const topScore = d.board[legal[0].to[0]][legal[0].to[1]];
    const pool = topScore ? [legal[0]] : legal;
    const chosen = pool[Math.floor(Math.random() * pool.length)];
    return { from: chosen.from, to: chosen.to, promote: 'Q' };
  }

  if (game.gameId === 'checkers') {
    const d = game.data as unknown as ReturnType<typeof initCheckersData>;
    const color: 'r' | 'b' = game.turnIndex === 0 ? 'r' : 'b';
    const { moves } = getAllCheckerMoves(d.board, color, d.mustContinueFrom);
    if (moves.length === 0) return null;
    const pick = moves[Math.floor(Math.random() * moves.length)];
    return { from: pick.from, to: pick.to };
  }

  if (game.gameId === 'connect4') {
    const d = game.data as unknown as ReturnType<typeof initConnect4Data>;
    const validCols = [0, 1, 2, 3, 4, 5, 6].filter((c) => d.board[0][c] === null);
    if (validCols.length === 0) return null;
    // Check winning col for bot or blocking player
    for (const seatCheck of [game.turnIndex, game.turnIndex === 0 ? 1 : 0]) {
      for (const col of validCols) {
        let r = 5;
        while (r >= 0 && d.board[r][col] !== null) r--;
        if (r >= 0) {
          d.board[r][col] = seatCheck;
          const win = findConnect4Win(d.board, seatCheck);
          d.board[r][col] = null;
          if (win) return { col };
        }
      }
    }
    const centerBias = validCols.includes(3) && Math.random() < 0.45 ? 3 : validCols[Math.floor(Math.random() * validCols.length)];
    return { col: centerBias };
  }

  if (game.gameId === 'reversi') {
    const d = game.data as unknown as ReturnType<typeof initReversiData>;
    if (d.validMoves.length === 0) return null;
    // Prefer corners
    const corner = d.validMoves.find(([r, c]) => (r === 0 || r === 7) && (c === 0 || c === 7));
    const pick = corner || d.validMoves[Math.floor(Math.random() * d.validMoves.length)];
    return { r: pick[0], c: pick[1] };
  }

  if (game.gameId === 'seabattle') {
    const d = game.data as unknown as ReturnType<typeof initSeaBattleData>;
    const fired = new Set((d.shotsTaken[bot.uid] || []).map((s) => `${s.r},${s.c}`));
    const candidates: Array<[number, number]> = [];
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        if (!fired.has(`${r},${c}`)) candidates.push([r, c]);
      }
    }
    if (candidates.length === 0) return null;
    // Target adjacent to known hits first
    const hits = (d.shotsTaken[bot.uid] || []).filter((s) => s.hit);
    for (const h of hits) {
      for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const nr = h.r + dr;
        const nc = h.c + dc;
        if (inBounds(nr, nc) && !fired.has(`${nr},${nc}`)) {
          return { r: nr, c: nc };
        }
      }
    }
    const pick = candidates[Math.floor(Math.random() * candidates.length)];
    return { r: pick[0], c: pick[1] };
  }

  if (game.gameId === 'dots') {
    const d = game.data as unknown as ReturnType<typeof initDotsData>;
    const allOpen: Array<{ orient: 'h' | 'v'; r: number; c: number }> = [];
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 4; c++) {
        if (d.hLines[r][c] === null) allOpen.push({ orient: 'h', r, c });
      }
    }
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 5; c++) {
        if (d.vLines[r][c] === null) allOpen.push({ orient: 'v', r, c });
      }
    }
    if (allOpen.length === 0) return null;
    // Complete a 3-sided box if available
    for (let br = 0; br < 4; br++) {
      for (let bc = 0; bc < 4; bc++) {
        if (d.boxes[br][bc] !== null) continue;
        const sides = [
          d.hLines[br][bc] === null ? { orient: 'h' as const, r: br, c: bc } : null,
          d.hLines[br + 1][bc] === null ? { orient: 'h' as const, r: br + 1, c: bc } : null,
          d.vLines[br][bc] === null ? { orient: 'v' as const, r: br, c: bc } : null,
          d.vLines[br][bc + 1] === null ? { orient: 'v' as const, r: br, c: bc + 1 } : null,
        ].filter(Boolean);
        if (sides.length === 1) return sides[0]!;
      }
    }
    return allOpen[Math.floor(Math.random() * allOpen.length)];
  }

  if (game.gameId === 'bankroll') {
    const d = game.data as unknown as ReturnType<typeof initBankrollData>;
    const myScore = d.scores[game.turnIndex] || 0;
    if (myScore + d.turnPot >= d.targetScore || d.turnPot >= 18) {
      return { kind: 'bank' };
    }
    return { kind: 'roll' };
  }

  if (game.gameId === 'wordguess') {
    const d = game.data as ReturnType<typeof initWordGuessData>;
    const common = 'ETAOINSHRDLCUMWFGYPBVKJXQZ'.split('');
    const nextLetter = common.find((ch) => !d.guessed.includes(ch));
    return nextLetter ? { letter: nextLetter } : null;
  }

  if (game.gameId === 'carroms') {
    const d = game.data as unknown as CarromData;
    const seat = game.turnIndex;
    const totalPlayers = game.players.length === 4 ? 4 : 2;
    const myColor: 'white' | 'black' = seat % 2 === 0 ? 'white' : 'black';

    const targets = d.coins.filter((c) => {
      if (c.pocketed) return false;
      if (d.queenPendingSeat === seat) return c.color === myColor;
      return c.color === myColor || c.color === 'queen';
    });
    if (targets.length === 0) return null;

    const strikerXs = [250, 320, 390, 450, 500, 550, 610, 680, 750].filter((x) =>
      isStrikerSpotFree(d.coins, x, seat, totalPlayers)
    );
    if (strikerXs.length === 0) {
      strikerXs.push(findNearestFreeStrikerX(d.coins, 500, seat, totalPlayers));
    }

    let bestShot: { strikerX: number; vx: number; vy: number; score: number } | null = null;

    for (const target of targets) {
      for (const pocket of CARROM_POCKETS) {
        const pdx = pocket.x - target.x;
        const pdy = pocket.y - target.y;
        const pDist = Math.hypot(pdx, pdy);
        if (pDist < 1) continue;
        const pux = pdx / pDist;
        const puy = pdy / pDist;

        const ghostX = target.x - pux * (CARROM_COIN_RADIUS + CARROM_STRIKER_RADIUS);
        const ghostY = target.y - puy * (CARROM_COIN_RADIUS + CARROM_STRIKER_RADIUS);

        for (const posCoord of strikerXs) {
          const { x: sx, y: sy } = getStrikerCoords(seat, posCoord, totalPlayers);
          const sdx = ghostX - sx;
          const sdy = ghostY - sy;
          const sDist = Math.hypot(sdx, sdy);
          if (sDist < 20) continue;
          const sux = sdx / sDist;
          const suy = sdy / sDist;

          const dot = sux * pux + suy * puy;
          if (dot < 0.35) continue;

          let blockedCount = 0;
          const blockRadiusSq1 = (CARROM_STRIKER_RADIUS + CARROM_COIN_RADIUS - 2) ** 2;
          const blockRadiusSq2 = (CARROM_COIN_RADIUS * 2 - 2) ** 2;
          for (const other of d.coins) {
            if (other.pocketed || other.id === target.id) continue;
            if (segmentMinDistSq(sx, sy, ghostX, ghostY, other.x, other.y) < blockRadiusSq1) {
              blockedCount += 1;
            }
            if (segmentMinDistSq(target.x, target.y, pocket.x, pocket.y, other.x, other.y) < blockRadiusSq2) {
              blockedCount += 1;
            }
          }

          const queenBonus = target.color === 'queen' ? 14 : 0;
          const score = dot * 100 + queenBonus - pDist * 0.06 - sDist * 0.03 - blockedCount * 95;
          if (!bestShot || score > bestShot.score) {
            const speed = Math.min(34, Math.max(20, 17 + (sDist + pDist) * 0.018));
            const jitter = (Math.random() - 0.5) * 0.035;
            const cosJ = Math.cos(jitter);
            const sinJ = Math.sin(jitter);
            bestShot = {
              strikerX: posCoord,
              vx: (sux * cosJ - suy * sinJ) * speed,
              vy: (sux * sinJ + suy * cosJ) * speed,
              score,
            };
          }
        }
      }
    }

    if (bestShot) {
      return {
        kind: 'shoot',
        strikerX: bestShot.strikerX,
        vx: Number(bestShot.vx.toFixed(2)),
        vy: Number(bestShot.vy.toFixed(2)),
      };
    }

    // Fallback: shoot directly toward the closest target coin
    const fallbackPos = strikerXs[Math.floor(strikerXs.length / 2)] ?? 500;
    const { x: sx, y: sy } = getStrikerCoords(seat, fallbackPos, totalPlayers);
    const t = targets[0];
    const ang = Math.atan2(t.y - sy, t.x - sx);
    const clampedPos = Math.max(CARROM_BASELINE_MIN_X, Math.min(CARROM_BASELINE_MAX_X, fallbackPos));
    return {
      kind: 'shoot',
      strikerX: clampedPos,
      vx: Number((Math.cos(ang) * 28).toFixed(2)),
      vy: Number((Math.sin(ang) * 28).toFixed(2)),
    };
  }

  return null;
}

export function serializeGameForUid(game: PlatoGameState, viewerUid: string): PlatoGameState {
  if (game.status !== 'playing' && game.status !== 'finished') {
    return game;
  }

  if (game.gameId === 'ocho') {
    const d = game.data as ReturnType<typeof initOchoData>;
    const cardCounts: Record<string, number> = {};
    for (const p of game.players) {
      cardCounts[p.uid] = (d.hands[p.uid] || []).length;
    }
    const topCard = d.discardPile[d.discardPile.length - 1] || null;
    return {
      ...game,
      data: {
        topCard,
        deckCount: d.deck.length,
        activeColor: d.activeColor,
        direction: d.direction,
        hasDrawnThisTurn: d.hasDrawnThisTurn,
        cardCounts,
        myHand: d.hands[viewerUid] || [],
      },
    };
  }

  if (game.gameId === 'seabattle') {
    const d = game.data as ReturnType<typeof initSeaBattleData>;
    const myShips = d.fleets[viewerUid] || [];
    const opp = game.players.find((p) => p.uid !== viewerUid);
    const oppShips = opp ? d.fleets[opp.uid] || [] : [];
    const myShots = d.shotsTaken[viewerUid] || [];
    const oppShots = opp ? d.shotsTaken[opp.uid] || [] : [];
    const myShotSet = new Set(myShots.map((s) => `${s.r},${s.c}`));
    const sunkEnemyShips =
      game.status === 'finished'
        ? oppShips
        : oppShips.filter((ship) => ship.cells.every(([r, c]) => myShotSet.has(`${r},${c}`)));

    return {
      ...game,
      data: {
        myShips,
        myShots,
        oppShots,
        sunkEnemyShips,
        totalEnemyShips: oppShips.length,
      },
    };
  }

  if (game.gameId === 'wordguess') {
    const d = game.data as ReturnType<typeof initWordGuessData>;
    const maskedWord =
      game.status === 'finished'
        ? d.secretWord.split('')
        : d.secretWord.split('').map((ch) => (d.guessed.includes(ch) ? ch : '_'));
    return {
      ...game,
      data: {
        category: d.category,
        maskedWord,
        guessed: d.guessed,
        wrongCount: d.wrongCount,
        maxWrong: d.maxWrong,
        scores: d.scores,
        revealedWord: game.status === 'finished' ? d.secretWord : null,
      },
    };
  }

  return game;
}
