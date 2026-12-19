export type TabId = 'swipe' | 'chat' | 'reactions' | 'friends' | 'live';

export type SocialPlatform = 'instagram' | 'snapchat' | 'none';

export interface PublicProfile {
  uid: string;
  displayName: string;
  username: string;
  age: number;
  location: string;
  bio: string;
  socialHandle: string;
  socialPlatform: SocialPlatform;
  photoUrl: string;
  photos: string[];
  videoUrl?: string;
  interests: string[];
  isDiscoverable: boolean;
  isBoosted: boolean;
  isStarter?: boolean;
  lastSeenAt?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserPrivate {
  uid: string;
  email: string;
  coins: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SwipeRecord {
  id: string;
  fromUid: string;
  toUid: string;
  direction: 'like' | 'pass';
  createdAt?: unknown;
}

export type ReactionKind = 'message' | 'photo_reaction' | 'added_you' | 'social_share';

export interface ReactionRecord {
  id: string;
  fromUid: string;
  fromName: string;
  fromPhoto: string;
  toUid: string;
  targetPhotoUrl: string;
  kind: ReactionKind;
  message: string;
  emoji: string;
  revealed: boolean;
  status: 'pending' | 'accepted' | 'dismissed';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FriendshipRecord {
  id: string;
  participants: string[];
  requesterId: string;
  recipientId: string;
  status: 'pending' | 'accepted' | 'declined';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ConversationRecord {
  id: string;
  participants: string[];
  lastMessage: string;
  lastSenderId: string;
  createdAt?: unknown;
  updatedAt?: unknown;
  lastMessageDeliveredAt?: unknown;
  lastMessageSeenAt?: unknown;
  hiddenForUids?: string[];
  clearedAtByUid?: Record<string, unknown>;
}

export interface MessageRecord {
  id: string;
  conversationId: string;
  participants: string[];
  senderId: string;
  text: string;
  mediaUrl: string;
  clientSentAt?: number;
  createdAt?: unknown;
  deliveredAt?: unknown;
  seenAt?: unknown;
  editedAt?: unknown;
  deletedForEveryone?: boolean;
  deletedAt?: unknown;
  deletedByUid?: string;
  deletedByAdmin?: boolean;
  archivedText?: string;
  archivedMediaUrl?: string;
  hiddenForUids?: string[];
  replyPreview?: string;
  isForwarded?: boolean;
  callEvent?: string;
  isSticker?: boolean;
  stickerName?: string;
  stickerAudioUrl?: string;
  reactions?: Record<string, string>;
}

export type MessageAccessStatus = 'pending' | 'granted' | 'declined' | 'revoked';

export interface MessageAccessGrantRecord {
  id: string;
  ownerUid: string;
  viewerUid: string;
  status: MessageAccessStatus;
  note?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
  grantedAt?: unknown;
  revokedAt?: unknown;
}

export interface StickerRecord {
  id: string;
  ownerUid: string;
  name: string;
  packName: string;
  imageUrl: string;
  audioUrl: string;
  isFavorite: boolean;
  lastUsedMs?: number;
  source?: 'created' | 'imported' | 'saved';
  tags?: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type LiveParticipantRole = 'stage' | 'watcher';

export interface RoomParticipant {
  uid: string;
  displayName: string;
  username: string;
  photoUrl: string;
  role: LiveParticipantRole;
  handRaised: boolean;
  camOn: boolean;
  micOn: boolean;
  screenSharing: boolean;
  audioSharing: boolean;
  joinedAt: number;
}

export interface LiveRoomGameSummary {
  gameId: PlatoGameId;
  status: 'lobby' | 'playing' | 'finished';
  playerCount: number;
}

export interface RoomBanEntry {
  uid: string;
  displayName: string;
  username: string;
  photoUrl: string;
  bannedAt: number;
}

export interface RoomChatBanEntry {
  uid: string;
  displayName: string;
  username: string;
  photoUrl: string;
  mode: '5m' | 'forever';
  bannedAt: number;
  expiresAt: number | null;
}

export interface WhiteboardPoint {
  x: number;
  y: number;
}

export interface WhiteboardStroke {
  id: string;
  uid: string;
  displayName: string;
  tool: 'pen' | 'eraser';
  color: string;
  size: number;
  points: WhiteboardPoint[];
  createdAt: number;
}

export interface LiveWhiteboardState {
  active: boolean;
  startedByUid: string | null;
  strokes: WhiteboardStroke[];
}

export interface LiveRoomInfo {
  id: string;
  hostUid: string;
  title: string;
  mode: 'video' | 'audio' | 'screenshare';
  isBoosted: boolean;
  isPrivate?: boolean;
  accessCode?: string;
  createdAt: number;
  participantCount: number;
  participants: RoomParticipant[];
  game?: LiveRoomGameSummary | null;
  whiteboard?: LiveWhiteboardState;
  bannedFromLive?: RoomBanEntry[];
  chatBans?: RoomChatBanEntry[];
}

export interface RoomChatMessage {
  id: string;
  uid: string;
  displayName: string;
  photoUrl: string;
  text: string;
  createdAt: number;
  deliveredAt?: number;
  seenAt?: number;
  keptPermanent?: boolean;
  keptByUid?: string;
  keptMessageId?: string;
}

export interface FloatingReaction {
  id: string;
  uid: string;
  displayName: string;
  emoji: string;
}

export interface IncomingCallInfo {
  callId: string;
  fromUid: string;
  fromName: string;
  fromPhoto: string;
  mode: 'video' | 'audio';
}

export interface RtcSignalMessage {
  fromUid: string;
  fromName: string;
  fromPhoto: string;
  roomId: string | null;
  callId: string | null;
  signalType: 'offer' | 'answer' | 'ice' | 'ready' | 'media-state';
  payload: unknown;
}

export interface LiveRoomInvite {
  roomId: string;
  roomTitle: string;
  fromUid: string;
  fromName: string;
  fromPhoto: string;
  isPrivate?: boolean;
  accessCode?: string;
}

export type PlatoGameId =
  | 'carroms'
  | 'ludo'
  | 'ocho'
  | 'chess'
  | 'checkers'
  | 'connect4'
  | 'reversi'
  | 'seabattle'
  | 'dots'
  | 'bankroll'
  | 'wordguess';

export interface PlatoPlayer {
  uid: string;
  displayName: string;
  photoUrl: string;
  isBot: boolean;
  seat: number;
}

export interface PlatoGameState {
  gameId: PlatoGameId;
  roomId: string;
  hostUid: string;
  status: 'lobby' | 'playing' | 'finished';
  minPlayers: number;
  maxPlayers: number;
  players: PlatoPlayer[];
  turnIndex: number;
  winnerUid: string | null;
  winnerName: string | null;
  lastEvent: string;
  data: Record<string, unknown>;
}

export interface StandaloneGameSessionInfo {
  sessionId: string;
  code: string;
  hostUid: string;
  game: PlatoGameState;
  participants: RoomParticipant[];
}

export interface StandaloneGameInvite {
  sessionId: string;
  code: string;
  gameId: PlatoGameId;
  fromUid: string;
  fromName: string;
  fromPhoto: string;
}

// ==========================================
// Standalone Real-Time Multiplayer Carrom Types
// ==========================================

export type CarromMode = 'quick_1v1' | 'private' | 'friends' | 'practice' | 'doubles';
export type CarromRuleset = 'official' | 'casual';
export type CarromDifficulty = 'easy' | 'medium' | 'hard';

export interface CarromArenaPlayer {
  uid: string;
  displayName: string;
  username: string;
  photoUrl: string;
  isBot: boolean;
  seat: number;
  team: 0 | 1;
  ready: boolean;
  online: boolean;
  mmr: number;
  strikerId: string;
  boardId: string;
}

export interface CarromSpectator {
  uid: string;
  displayName: string;
  photoUrl: string;
}

export interface CarromShotRecord {
  seq: number;
  seat: number;
  uid: string;
  displayName: string;
  strikerX: number;
  vx: number;
  vy: number;
  preShotCoins: Array<{
    id: string;
    color: 'white' | 'black' | 'queen';
    x: number;
    y: number;
    pocketed: boolean;
  }>;
  pocketedColors: Array<'white' | 'black' | 'queen'>;
  strikerPocketed: boolean;
  foulReason: string | null;
  summary: string;
  timestamp: number;
}

export interface CarromMatchState {
  matchId: string;
  code: string;
  hostUid: string;
  mode: CarromMode;
  ruleset: CarromRuleset;
  difficulty: CarromDifficulty;
  maxPlayers: 2 | 4;
  status: 'lobby' | 'playing' | 'finished';
  players: CarromArenaPlayer[];
  spectators: CarromSpectator[];
  turnIndex: number;
  turnDeadlineAt: number | null;
  turnDurationSec: number;
  coins: Array<{
    id: string;
    color: 'white' | 'black' | 'queen';
    x: number;
    y: number;
    pocketed: boolean;
  }>;
  preShotCoins: Array<{
    id: string;
    color: 'white' | 'black' | 'queen';
    x: number;
    y: number;
    pocketed: boolean;
  }> | null;
  assignedColors: ['white' | 'black', 'white' | 'black'] | null;
  pocketedCounts: [number, number];
  dueCoins: [number, number];
  queenOwner: number | null;
  queenPendingSeat: number | null;
  strikerX: number;
  lastShot: {
    seq: number;
    seat: number;
    strikerX: number;
    vx: number;
    vy: number;
  } | null;
  shotHistory: CarromShotRecord[];
  chat: RoomChatMessage[];
  rematchVotes: string[];
  winnerTeam: 0 | 1 | null;
  winnerUid: string | null;
  winnerName: string | null;
  pointsAwarded: [number, number];
  lastEvent: string;
  lastNoticeKind: 'normal' | 'sink' | 'queen' | 'foul' | 'win';
  startedAt: number | null;
  endedAt: number | null;
}

export interface CarromTableSummary {
  matchId: string;
  code: string;
  mode: CarromMode;
  ruleset: CarromRuleset;
  status: 'lobby' | 'playing' | 'finished';
  maxPlayers: 2 | 4;
  playerCount: number;
  spectatorCount: number;
  hostName: string;
  players: Array<{ displayName: string; photoUrl: string; isBot: boolean }>;
}

export interface CarromInvite {
  matchId: string;
  code: string;
  mode: CarromMode;
  ruleset: CarromRuleset;
  fromUid: string;
  fromName: string;
  fromPhoto: string;
}

export interface CarromProfileDoc {
  uid: string;
  displayName: string;
  username: string;
  photoUrl: string;
  xp: number;
  level: number;
  elo: number;
  wins: number;
  losses: number;
  matchesPlayed: number;
  coinsPocketed: number;
  queensCovered: number;
  winStreak: number;
  bestStreak: number;
  equippedStriker: string;
  equippedBoard: string;
  badges: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CarromVaultDoc {
  uid: string;
  virtualCoins: number;
  unlockedStrikers: string[];
  unlockedBoards: string[];
  lastDailyClaimDate: string;
  dailyStreak: number;
  blockedUids: string[];
  soundEnabled: boolean;
  vibrationEnabled: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CarromMatchHistoryDoc {
  id?: string;
  matchId: string;
  mode: CarromMode;
  ruleset: CarromRuleset;
  participantUids: string[];
  winnerUid: string;
  winnerName: string;
  shotsCount: number;
  durationSec: number;
  summary: string;
  createdAt?: unknown;
}

export type ModerationReportCategory = 'chat' | 'live' | 'reaction' | 'profile' | 'carrom';
export type ModerationReportStatus = 'open' | 'resolved' | 'dismissed';

export interface ModerationReportDoc {
  id?: string;
  reporterUid: string;
  targetUid: string;
  category: ModerationReportCategory;
  contextId: string;
  contextSummary: string;
  reason: string;
  status: ModerationReportStatus;
  reviewedByUid: string;
  resolutionNote: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ModerationBanDoc {
  uid: string;
  displayName: string;
  reason: string;
  status: 'banned' | 'active';
  bannedByUid: string;
  bannedByEmail: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ModerationLogDoc {
  id?: string;
  adminUid: string;
  adminEmail: string;
  action: string;
  targetType: 'room' | 'carrom' | 'user' | 'message' | 'reaction' | 'report' | 'admin';
  targetId: string;
  details: string;
  createdAt?: unknown;
}

export interface AdminRoleDoc {
  uid: string;
  email: string;
  displayName: string;
  grantedByUid: string;
  createdAt?: unknown;
}

export interface AdminFeedEvent {
  id: string;
  kind:
    | 'room_chat'
    | 'carrom_chat'
    | 'call_chat'
    | 'room_lifecycle'
    | 'carrom_lifecycle'
    | 'call_lifecycle'
    | 'report'
    | 'moderation';
  channelId: string;
  channelTitle: string;
  isPrivate?: boolean;
  uid: string;
  displayName: string;
  text: string;
  createdAt: number;
}

export interface AdminDirectCallSnapshot {
  callId: string;
  callerUid: string;
  callerName: string;
  callerPhoto: string;
  calleeUid: string;
  calleeName: string;
  calleePhoto: string;
  mode: 'video' | 'audio';
  status: 'ringing' | 'active';
  startedAt: number;
  acceptedAt: number | null;
  chat: RoomChatMessage[];
}

export interface AdminLiveRoomSnapshot {
  id: string;
  hostUid: string;
  title: string;
  mode: 'video' | 'audio' | 'screenshare';
  isBoosted: boolean;
  isPrivate: boolean;
  accessCode: string;
  createdAt: number;
  participantCount: number;
  participants: RoomParticipant[];
  chat: RoomChatMessage[];
  game: LiveRoomGameSummary | null;
  whiteboard?: LiveWhiteboardState;
}

export interface AdminCarromTableSnapshot {
  matchId: string;
  code: string;
  hostUid: string;
  mode: CarromMode;
  ruleset: CarromRuleset;
  status: 'lobby' | 'playing' | 'finished';
  maxPlayers: 2 | 4;
  players: CarromArenaPlayer[];
  spectators: CarromSpectator[];
  pocketedCounts: [number, number];
  lastEvent: string;
  chat: RoomChatMessage[];
  shotsCount: number;
  startedAt: number | null;
}

export interface AdminCallTranscriptRecord {
  callId: string;
  callerUid: string;
  callerName: string;
  callerPhoto: string;
  calleeUid: string;
  calleeName: string;
  calleePhoto: string;
  mode: 'video' | 'audio';
  status: 'ringing' | 'active' | 'ended';
  endReason?: string;
  startedAt: number;
  acceptedAt: number | null;
  endedAt: number | null;
  chat: RoomChatMessage[];
}

export interface AdminOverviewPayload {
  onlineUsers: Array<{
    uid: string;
    displayName: string;
    username: string;
    photoUrl: string;
    roomId: string | null;
    muted: boolean;
    banned: boolean;
  }>;
  liveRooms: AdminLiveRoomSnapshot[];
  carromMatches: AdminCarromTableSnapshot[];
  activeCalls: AdminDirectCallSnapshot[];
  callTranscripts?: AdminCallTranscriptRecord[];
  queueCount: number;
  feed: AdminFeedEvent[];
  bannedUids: Record<string, string>;
  mutedUids: string[];
}

