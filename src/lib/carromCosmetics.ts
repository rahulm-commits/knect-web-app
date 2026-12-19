import type { CarromRuleset } from '../types';

export interface CarromBoardTheme {
  id: string;
  name: string;
  price: number;
  subtitle: string;
  frameDark: string;
  frameMid: string;
  frameLight: string;
  cornerLight: string;
  cornerDark: string;
  bedCenter: string;
  bedMid: string;
  bedEdge: string;
  lineStroke: string;
  accentFill: string;
  compassPrimary: string;
  compassSecondary: string;
  pocketStroke: string;
}

export interface CarromStrikerSkin {
  id: string;
  name: string;
  price: number;
  subtitle: string;
  gradStart: string;
  gradMid: string;
  gradEdge: string;
  rimStroke: string;
  emblemFill: string;
  coreFill: string;
  pattern: 'star' | 'compass' | 'lotus' | 'bolt' | 'crown';
}

export interface CarromAchievementBadge {
  id: string;
  name: string;
  description: string;
  icon: string;
}

export const CARROM_BOARD_THEMES: CarromBoardTheme[] = [
  {
    id: 'classic_birch',
    name: 'Classic Walnut & Birch',
    price: 0,
    subtitle: 'Traditional tournament honey birch',
    frameDark: '#231006',
    frameMid: '#432210',
    frameLight: '#6D3C1E',
    cornerLight: '#F5CA9F',
    cornerDark: '#753C1B',
    bedCenter: '#EBC69B',
    bedMid: '#DDB07E',
    bedEdge: '#C99660',
    lineStroke: '#644127',
    accentFill: '#E07C53',
    compassPrimary: '#CB523A',
    compassSecondary: '#E8C59B',
    pocketStroke: '#5C361D',
  },
  {
    id: 'royal_rosewood',
    name: 'Royal Rosewood',
    price: 250,
    subtitle: 'Deep crimson rails & champagne maple',
    frameDark: '#1C090A',
    frameMid: '#4A181C',
    frameLight: '#73262C',
    cornerLight: '#F8DDA8',
    cornerDark: '#8E6222',
    bedCenter: '#F2DFC6',
    bedMid: '#E2C6A1',
    bedEdge: '#CBA779',
    lineStroke: '#4D231E',
    accentFill: '#C84B3C',
    compassPrimary: '#9F2B2B',
    compassSecondary: '#F1D4A7',
    pocketStroke: '#4A1B18',
  },
  {
    id: 'emerald_club',
    name: 'Emerald Club',
    price: 450,
    subtitle: 'Forest baize trim with pale ash deck',
    frameDark: '#061B15',
    frameMid: '#0F3D31',
    frameLight: '#185948',
    cornerLight: '#F2D69A',
    cornerDark: '#785A26',
    bedCenter: '#EEE2CC',
    bedMid: '#DFCEAF',
    bedEdge: '#C7B089',
    lineStroke: '#1D4C3E',
    accentFill: '#2E856E',
    compassPrimary: '#C04436',
    compassSecondary: '#EBD9B7',
    pocketStroke: '#113A2F',
  },
  {
    id: 'midnight_obsidian',
    name: 'Midnight Obsidian',
    price: 700,
    subtitle: 'Ebony slate rails & brushed gold rings',
    frameDark: '#0A0C12',
    frameMid: '#1C2230',
    frameLight: '#2F3950',
    cornerLight: '#F7E09E',
    cornerDark: '#7B5F21',
    bedCenter: '#E6D9C7',
    bedMid: '#D4C2AA',
    bedEdge: '#B9A385',
    lineStroke: '#252B3B',
    accentFill: '#D1933A',
    compassPrimary: '#B83932',
    compassSecondary: '#E7D5B9',
    pocketStroke: '#1E2432',
  },
];

export const CARROM_STRIKER_SKINS: CarromStrikerSkin[] = [
  {
    id: 'ivory_star',
    name: 'Ivory Star',
    price: 0,
    subtitle: 'Standard tournament acrylic',
    gradStart: '#FFFDF7',
    gradMid: '#F3E6CA',
    gradEdge: '#A97D3E',
    rimStroke: '#9D692B',
    emblemFill: '#C94B38',
    coreFill: '#8C2214',
    pattern: 'star',
  },
  {
    id: 'jade_compass',
    name: 'Jade Compass',
    price: 180,
    subtitle: 'Emerald pearl core',
    gradStart: '#F0FFF9',
    gradMid: '#9FE8C9',
    gradEdge: '#1E7A56',
    rimStroke: '#166345',
    emblemFill: '#0F5239',
    coreFill: '#FBBF24',
    pattern: 'compass',
  },
  {
    id: 'crimson_lotus',
    name: 'Crimson Lotus',
    price: 320,
    subtitle: 'Ruby lacquer inlay',
    gradStart: '#FFF1F2',
    gradMid: '#FDA4AF',
    gradEdge: '#9F1239',
    rimStroke: '#881337',
    emblemFill: '#FFFBEB',
    coreFill: '#F59E0B',
    pattern: 'lotus',
  },
  {
    id: 'cobalt_bolt',
    name: 'Cobalt Bolt',
    price: 480,
    subtitle: 'Sapphire anodized ring',
    gradStart: '#EFF6FF',
    gradMid: '#93C5FD',
    gradEdge: '#1D4ED8',
    rimStroke: '#1E40AF',
    emblemFill: '#FDE047',
    coreFill: '#1E3A8A',
    pattern: 'bolt',
  },
  {
    id: 'solar_crown',
    name: 'Solar Crown',
    price: 750,
    subtitle: '24k tournament gold finish',
    gradStart: '#FFFBEB',
    gradMid: '#FDE047',
    gradEdge: '#B45309',
    rimStroke: '#92400E',
    emblemFill: '#7C2D12',
    coreFill: '#DC2626',
    pattern: 'crown',
  },
];

export const CARROM_ACHIEVEMENTS: CarromAchievementBadge[] = [
  { id: 'first_win', name: 'First Strike', description: 'Win your first Carrom match', icon: '🏆' },
  { id: 'queen_slayer', name: 'Royal Cover', description: 'Cover the Red Queen 3 times', icon: '👑' },
  { id: 'streak_3', name: 'Hot Hand', description: 'Reach a 3-match win streak', icon: '🔥' },
  { id: 'collector_50', name: 'Sharp Shooter', description: 'Pocket 50 coins across matches', icon: '🎯' },
  { id: 'veteran_10', name: 'Club Regular', description: 'Play 10 Carrom matches', icon: '🪵' },
  { id: 'fashionista', name: 'Custom Kit', description: 'Unlock any board theme or striker', icon: '✨' },
];

export const DAILY_REWARD_AMOUNTS = [50, 75, 100, 125, 160, 200, 300];

export function getBoardTheme(themeId?: string): CarromBoardTheme {
  return CARROM_BOARD_THEMES.find((t) => t.id === themeId) || CARROM_BOARD_THEMES[0];
}

export function getStrikerSkin(skinId?: string): CarromStrikerSkin {
  return CARROM_STRIKER_SKINS.find((s) => s.id === skinId) || CARROM_STRIKER_SKINS[0];
}

export function getCarromLevelFromXp(xp: number): {
  level: number;
  currentLevelXp: number;
  nextLevelXp: number;
  progressPct: number;
} {
  const safeXp = Math.max(0, Math.floor(xp));
  const level = Math.floor(safeXp / 250) + 1;
  const currentLevelXp = safeXp % 250;
  const nextLevelXp = 250;
  return {
    level,
    currentLevelXp,
    nextLevelXp,
    progressPct: Math.min(100, Math.round((currentLevelXp / nextLevelXp) * 100)),
  };
}

export function getCarromRulesCopy(ruleset: CarromRuleset, totalPlayers: number): string[] {
  const modeLabel = totalPlayers === 4 ? 'Doubles (2v2)' : 'Singles (1v1)';
  if (ruleset === 'official') {
    return [
      `${modeLabel} · Official ICF Ruleset:`,
      '• Auto Assignment: Break starts open. The first White or Black coin legally pocketed assigns team colors.',
      '• Bonus Turn: Pocketing one or more of your own coins continues your turn.',
      '• Red Queen: Pocket the Queen and cover it with your own coin on the same or immediate next shot.',
      '• Uncovered Last Coin Rule: You cannot pocket your 9th coin while the Queen is still on the board — doing so is a foul that returns that coin.',
      '• Striker Foul & Due Coin: Pocketing the striker forfeits your turn and returns 1 pocketed coin (or adds 1 Due Coin repaid on your next sink).',
      '• Jumped Coin: Any coin forced off the board returns to the center circle.',
    ];
  }
  return [
    `${modeLabel} · Casual Ruleset:`,
    '• Auto Assignment: First White or Black coin sunk locks your team color for the rack.',
    '• Bonus Turn: Pocketing your own coin keeps your turn going.',
    '• Red Queen: Pocket the Queen and sink your coin on the same or next shot to claim it.',
    '• Flexible Finish: Clearing all 9 of your coins wins immediately (any uncovered Queen returns to center).',
    '• Striker Foul: Pocketing the striker returns 1 pocketed coin to the center and ends your turn.',
  ];
}
