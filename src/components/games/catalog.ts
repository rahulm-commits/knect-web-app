import { PlatoGameId } from '../../types';

export interface PlatoGameMeta {
  id: PlatoGameId;
  name: string;
  tagline: string;
  playersLabel: string;
  accentBg: string;
  accentText: string;
  badgeIcon: string;
}

export const PLATO_GAMES_CATALOG: PlatoGameMeta[] = [
  {
    id: 'carroms',
    name: 'Carroms',
    tagline: 'Flick the striker, sink all 9 coins & cover the Red Queen',
    playersLabel: '2 or 4 players',
    accentBg: 'from-teal-500/25 to-amber-500/20',
    accentText: 'text-amber-300',
    badgeIcon: '🎯',
  },
  {
    id: 'ludo',
    name: 'Ludo',
    tagline: 'Race all 4 tokens home with captures & bonus rolls',
    playersLabel: '2–4 players',
    accentBg: 'from-rose-500/25 to-amber-500/20',
    accentText: 'text-amber-300',
    badgeIcon: '🎲',
  },
  {
    id: 'ocho',
    name: 'Ocho',
    tagline: 'Match color or rank, drop +2 & Wilds, shout Ocho!',
    playersLabel: '2–8 players',
    accentBg: 'from-violet-500/25 to-pink-500/20',
    accentText: 'text-pink-300',
    badgeIcon: '🃏',
  },
  {
    id: 'chess',
    name: 'Chess',
    tagline: 'Full legal moves, castling, promotion & checkmate',
    playersLabel: '2 players',
    accentBg: 'from-slate-500/30 to-zinc-600/20',
    accentText: 'text-zinc-100',
    badgeIcon: '♟️',
  },
  {
    id: 'checkers',
    name: 'Checkers',
    tagline: 'Diagonal jumps, multi-captures & King crowns',
    playersLabel: '2 players',
    accentBg: 'from-red-500/25 to-stone-700/30',
    accentText: 'text-rose-300',
    badgeIcon: '🔴',
  },
  {
    id: 'connect4',
    name: '4 in a Row',
    tagline: 'Drop discs & connect four horizontally or diagonally',
    playersLabel: '2 players',
    accentBg: 'from-blue-500/25 to-cyan-500/20',
    accentText: 'text-sky-300',
    badgeIcon: '🔵',
  },
  {
    id: 'reversi',
    name: 'Reversi',
    tagline: 'Outflank opponent lines and control the corners',
    playersLabel: '2 players',
    accentBg: 'from-emerald-500/25 to-teal-500/20',
    accentText: 'text-emerald-300',
    badgeIcon: '⚫',
  },
  {
    id: 'seabattle',
    name: 'Sea Battle',
    tagline: 'Hidden fleets — hunt & sink all 5 enemy ships',
    playersLabel: '2 players',
    accentBg: 'from-sky-500/25 to-indigo-500/20',
    accentText: 'text-cyan-300',
    badgeIcon: '🚢',
  },
  {
    id: 'dots',
    name: 'Dots & Boxes',
    tagline: 'Close squares to claim points & earn bonus turns',
    playersLabel: '2–4 players',
    accentBg: 'from-amber-500/25 to-orange-500/20',
    accentText: 'text-amber-300',
    badgeIcon: '⬜',
  },
  {
    id: 'bankroll',
    name: 'Bankroll',
    tagline: 'Push your luck rolling dice or bank your pot at 100',
    playersLabel: '2–4 players',
    accentBg: 'from-lime-500/25 to-emerald-500/20',
    accentText: 'text-lime-300',
    badgeIcon: '🪙',
  },
  {
    id: 'wordguess',
    name: 'Word Guess',
    tagline: 'Crack the secret word letter-by-letter together',
    playersLabel: '1–4 players',
    accentBg: 'from-fuchsia-500/25 to-violet-500/20',
    accentText: 'text-fuchsia-300',
    badgeIcon: '🔤',
  },
];

export function getPlatoGameMeta(id: PlatoGameId): PlatoGameMeta {
  return PLATO_GAMES_CATALOG.find((g) => g.id === id) || PLATO_GAMES_CATALOG[0];
}
