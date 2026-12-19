import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import {
  addPlatoBot,
  applyPlatoAction,
  assignPlatoPlayer,
  computeBotAction,
  createPlatoGame,
  joinPlatoSeat,
  removePlatoPlayer,
  resetPlatoGame,
  serializeGameForUid,
  setPlatoMaxPlayers,
  startPlatoLobbyGame,
} from './server/platoGames.ts';
import type {
  AdminCallTranscriptRecord,
  AdminDirectCallSnapshot,
  AdminFeedEvent,
  AdminLiveRoomSnapshot,
  AdminOverviewPayload,
  LiveWhiteboardState,
  PlatoGameId,
  PlatoGameState,
  RoomBanEntry,
  RoomChatBanEntry,
  WhiteboardPoint,
  WhiteboardStroke,
} from './src/types.ts';
import { CarromArenaManager } from './server/carromArena.ts';
import {
  isAuthorizedAdmin,
  verifyAdminBearerHeader,
  verifyFirebaseUserToken,
} from './server/adminAuth.ts';
import {
  getVapidPublicKey,
  removePushSubscription,
  savePushSubscription,
  sendWebPushToUser,
  signDeliveryToken,
  verifyDeliveryToken,
} from './server/webPush.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROFILE_VIDEOS_DIR = path.resolve(__dirname, 'uploads', 'profile-videos');
const LAST_SEEN_STORE_PATH = path.resolve(__dirname, 'uploads', 'last-seen.json');
fs.mkdirSync(PROFILE_VIDEOS_DIR, { recursive: true });

const PORT = Number(process.env.PORT || 3000);

interface RoomParticipant {
  uid: string;
  displayName: string;
  username: string;
  photoUrl: string;
  role: 'stage' | 'watcher';
  handRaised: boolean;
  camOn: boolean;
  micOn: boolean;
  screenSharing: boolean;
  audioSharing: boolean;
  joinedAt: number;
}

interface RoomChatMessage {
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

interface LiveRoom {
  id: string;
  hostUid: string;
  title: string;
  mode: 'video' | 'audio' | 'screenshare';
  isBoosted: boolean;
  isPrivate: boolean;
  accessCode: string;
  allowedUids: Set<string>;
  createdAt: number;
  participants: Map<string, RoomParticipant>;
  chat: RoomChatMessage[];
  game: PlatoGameState | null;
  whiteboard: LiveWhiteboardState;
  botTimer?: ReturnType<typeof setTimeout> | null;
  bannedFromLive: Map<string, RoomBanEntry>;
  chatBans: Map<string, RoomChatBanEntry>;
  chatBanTimers: Map<string, ReturnType<typeof setTimeout>>;
}

interface StandaloneGameSession {
  id: string;
  code: string;
  hostUid: string;
  createdAt: number;
  participants: Map<string, RoomParticipant>;
  chat: RoomChatMessage[];
  game: PlatoGameState;
  botTimer?: ReturnType<typeof setTimeout> | null;
}

interface ConnectedClient {
  ws: WebSocket;
  uid: string;
  displayName: string;
  username: string;
  photoUrl: string;
  roomId: string | null;
  standaloneGameId: string | null;
  activeChat: { conversationId: string; peerUid: string } | null;
  mmr: number;
  strikerId: string;
  boardId: string;
  isAdmin: boolean;
}

const VALID_PLATO_GAMES: PlatoGameId[] = [
  'carroms',
  'ludo',
  'ocho',
  'chess',
  'checkers',
  'connect4',
  'reversi',
  'seabattle',
  'dots',
  'bankroll',
  'wordguess',
];

interface ActiveDirectCall {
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
  ringTimer?: ReturnType<typeof setTimeout> | null;
}

const clients = new Map<WebSocket, ConnectedClient>();
const userSockets = new Map<string, Set<WebSocket>>();
const lastSeenByUid = new Map<string, number>();
const deliveredWatermarks = new Map<
  string,
  { senderUid: string; toUid: string; conversationId: string; deliveredAtMs: number }
>();
let lastSeenSaveTimer: ReturnType<typeof setTimeout> | null = null;

function sanitizeNotificationPreview(raw: string): string {
  const cleaned = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'Sent a message';
  const shortened = cleaned
    .replace(/https?:\/\/[^\s]+/gi, (match) => {
      try {
        const parsed = new URL(match);
        if (parsed.searchParams.has('live')) return 'Live room invite';
        if (parsed.searchParams.has('game')) return 'Game invite';
        if (parsed.searchParams.has('call')) return 'Call invite';
        if (parsed.searchParams.has('chat')) return 'Chat link';
        const host = parsed.hostname.replace(/^www\./i, '');
        return host ? `Link (${host})` : 'Shared link';
      } catch {
        return 'Shared link';
      }
    })
    .replace(/\s+/g, ' ')
    .trim();
  return (shortened || 'Sent a message').slice(0, 180);
}

function recordDeliveredWatermark(
  senderUid: string,
  toUid: string,
  conversationId: string,
  deliveredAtMs = Date.now()
) {
  if (!senderUid || !toUid || !conversationId) return;
  const key = `${conversationId}:${toUid}`;
  const prev = deliveredWatermarks.get(key);
  const nextMs = prev ? Math.max(prev.deliveredAtMs, deliveredAtMs) : deliveredAtMs;
  deliveredWatermarks.set(key, {
    senderUid,
    toUid,
    conversationId,
    deliveredAtMs: nextMs,
  });
  if (deliveredWatermarks.size > 4000) {
    const firstKey = deliveredWatermarks.keys().next().value;
    if (firstKey) deliveredWatermarks.delete(firstKey);
  }
  sendToUser(senderUid, {
    type: 'chat:delivered',
    conversationId,
    fromUid: toUid,
    deliveredAtMs: nextMs,
  });
}

try {
  if (fs.existsSync(LAST_SEEN_STORE_PATH)) {
    const raw = fs.readFileSync(LAST_SEEN_STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const cutoff = Date.now() - 90 * 24 * 60 * 60 * 1000;
    for (const [uid, ts] of Object.entries(parsed)) {
      if (typeof ts === 'number' && Number.isFinite(ts) && ts > cutoff) {
        lastSeenByUid.set(uid, ts);
      }
    }
  }
} catch {
  // ignore corrupted cache
}

function flushLastSeenSync() {
  if (lastSeenSaveTimer) {
    clearTimeout(lastSeenSaveTimer);
    lastSeenSaveTimer = null;
  }
  try {
    fs.writeFileSync(
      LAST_SEEN_STORE_PATH,
      JSON.stringify(Object.fromEntries(lastSeenByUid.entries())),
      'utf8'
    );
  } catch {
    // ignore disk errors
  }
}

function recordUserLastSeen(uid: string, ts = Date.now()) {
  if (!uid) return;
  lastSeenByUid.set(uid, ts);
  if (lastSeenSaveTimer) return;
  lastSeenSaveTimer = setTimeout(() => {
    lastSeenSaveTimer = null;
    fs.promises
      .writeFile(
        LAST_SEEN_STORE_PATH,
        JSON.stringify(Object.fromEntries(lastSeenByUid.entries())),
        'utf8'
      )
      .catch(() => {});
  }, 1500);
}

const socketAlive = new WeakMap<WebSocket, boolean>();
const socketMissedPongs = new WeakMap<WebSocket, number>();
const liveRooms = new Map<string, LiveRoom>();
const standaloneGames = new Map<string, StandaloneGameSession>();
const activeCalls = new Map<string, ActiveDirectCall>();
const endedCallTranscripts: AdminCallTranscriptRecord[] = [];
const pendingCallDisconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();
const bannedUsers = new Map<string, string>();
const mutedChatUsers = new Set<string>();
const adminFeed: AdminFeedEvent[] = [];

function archiveEndedCall(call: ActiveDirectCall, endReason: string) {
  if (call.chat.length === 0 && call.status !== 'active') return;
  const existingIdx = endedCallTranscripts.findIndex((c) => c.callId === call.callId);
  const entry: AdminCallTranscriptRecord = {
    callId: call.callId,
    callerUid: call.callerUid,
    callerName: call.callerName,
    callerPhoto: call.callerPhoto,
    calleeUid: call.calleeUid,
    calleeName: call.calleeName,
    calleePhoto: call.calleePhoto,
    mode: call.mode,
    status: 'ended',
    endReason,
    startedAt: call.startedAt,
    acceptedAt: call.acceptedAt,
    endedAt: Date.now(),
    chat: call.chat.map((m) => ({ ...m })),
  };
  if (existingIdx >= 0) {
    endedCallTranscripts.splice(existingIdx, 1);
  }
  endedCallTranscripts.unshift(entry);
  if (endedCallTranscripts.length > 80) {
    endedCallTranscripts.length = 80;
  }
}

function pruneExpiredChatBans(room: LiveRoom): boolean {
  const now = Date.now();
  let changed = false;
  for (const [uid, entry] of room.chatBans.entries()) {
    if (entry.expiresAt !== null && entry.expiresAt <= now) {
      room.chatBans.delete(uid);
      const timer = room.chatBanTimers.get(uid);
      if (timer) {
        clearTimeout(timer);
        room.chatBanTimers.delete(uid);
      }
      changed = true;
    }
  }
  return changed;
}

function clearRoomModerationTimers(room: LiveRoom) {
  for (const timer of room.chatBanTimers.values()) {
    clearTimeout(timer);
  }
  room.chatBanTimers.clear();
}

function resolveUserMetaForRoom(
  room: LiveRoom,
  targetUid: string,
  fallback?: { displayName?: unknown; username?: unknown; photoUrl?: unknown }
): { displayName: string; username: string; photoUrl: string } {
  const inRoom = room.participants.get(targetUid);
  if (inRoom) {
    return {
      displayName: inRoom.displayName,
      username: inRoom.username,
      photoUrl: inRoom.photoUrl,
    };
  }
  for (const c of clients.values()) {
    if (c.uid === targetUid) {
      return {
        displayName: c.displayName,
        username: c.username,
        photoUrl: c.photoUrl,
      };
    }
  }
  const chatMsg = [...room.chat].reverse().find((m) => m.uid === targetUid);
  const existingBan = room.bannedFromLive.get(targetUid) || room.chatBans.get(targetUid);
  return {
    displayName:
      String(fallback?.displayName || chatMsg?.displayName || existingBan?.displayName || 'User').slice(0, 60),
    username:
      String(fallback?.username || existingBan?.username || 'user').slice(0, 32),
    photoUrl:
      String(fallback?.photoUrl || chatMsg?.photoUrl || existingBan?.photoUrl || '').slice(0, 350000),
  };
}

function serializeRoom(room: LiveRoom, includePrivateDetails = false) {
  pruneExpiredChatBans(room);
  return {
    id: room.id,
    hostUid: room.hostUid,
    title: room.title,
    mode: room.mode,
    isBoosted: room.isBoosted,
    isPrivate: room.isPrivate,
    ...(includePrivateDetails
      ? {
          accessCode: room.accessCode,
          bannedFromLive: Array.from(room.bannedFromLive.values()),
          chatBans: Array.from(room.chatBans.values()),
        }
      : {}),
    createdAt: room.createdAt,
    participantCount: room.participants.size,
    participants: Array.from(room.participants.values()),
    game: room.game
      ? {
          gameId: room.game.gameId,
          status: room.game.status,
          playerCount: room.game.players.length,
        }
      : null,
    whiteboard: room.whiteboard,
  };
}

function sendJson(ws: WebSocket, payload: unknown) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastAll(payload: unknown) {
  const raw = JSON.stringify(payload);
  for (const client of clients.values()) {
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(raw);
    }
  }
}

function broadcastRoomsSync() {
  const rooms = Array.from(liveRooms.values())
    .filter((r) => !r.isPrivate)
    .sort((a, b) => {
      if (a.isBoosted !== b.isBoosted) return a.isBoosted ? -1 : 1;
      return b.createdAt - a.createdAt;
    })
    .map((r) => serializeRoom(r, false));
  broadcastAll({ type: 'rooms:sync', rooms });
}

function broadcastPresence() {
  const now = Date.now();
  for (const [uid, socks] of userSockets.entries()) {
    for (const sock of Array.from(socks)) {
      if (sock.readyState !== WebSocket.OPEN) {
        socks.delete(sock);
        clients.delete(sock);
      }
    }
    if (socks.size === 0) {
      userSockets.delete(uid);
      if (!lastSeenByUid.has(uid)) {
        recordUserLastSeen(uid, now);
      }
    }
  }
  const onlineUsers = Array.from(userSockets.keys());
  broadcastAll({
    type: 'presence:sync',
    onlineUids: onlineUsers,
    lastSeenByUid: Object.fromEntries(lastSeenByUid.entries()),
  });
}

function sendToUser(uid: string, payload: unknown) {
  const sockets = userSockets.get(uid);
  if (!sockets) return;
  const raw = JSON.stringify(payload);
  for (const sock of sockets) {
    if (sock.readyState === WebSocket.OPEN) {
      sock.send(raw);
    }
  }
}

function pushAdminFeed(event: AdminFeedEvent) {
  adminFeed.unshift(event);
  if (adminFeed.length > 250) {
    adminFeed.length = 250;
  }
  const raw = JSON.stringify({ type: 'admin:feed', event });
  for (const client of clients.values()) {
    if (client.isAdmin && client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(raw);
    }
  }
}

const carromArena = new CarromArenaManager({
  sendToUser,
  broadcastAll,
  onActivity: pushAdminFeed,
});

function buildAdminOverview(): AdminOverviewPayload {
  const uniqueUsers = new Map<
    string,
    {
      uid: string;
      displayName: string;
      username: string;
      photoUrl: string;
      roomId: string | null;
      muted: boolean;
      banned: boolean;
    }
  >();

  for (const c of clients.values()) {
    uniqueUsers.set(c.uid, {
      uid: c.uid,
      displayName: c.displayName,
      username: c.username,
      photoUrl: c.photoUrl,
      roomId: c.roomId,
      muted: mutedChatUsers.has(c.uid),
      banned: bannedUsers.has(c.uid),
    });
  }

  const roomsSnapshot: AdminLiveRoomSnapshot[] = Array.from(liveRooms.values())
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((r) => ({
      id: r.id,
      hostUid: r.hostUid,
      title: r.title,
      mode: r.mode,
      isBoosted: r.isBoosted,
      isPrivate: r.isPrivate,
      accessCode: r.accessCode,
      createdAt: r.createdAt,
      participantCount: r.participants.size,
      participants: Array.from(r.participants.values()),
      chat: r.chat.slice(-80),
      game: r.game
        ? {
            gameId: r.game.gameId,
            status: r.game.status,
            playerCount: r.game.players.length,
          }
        : null,
      whiteboard: r.whiteboard,
    }));

  const callsSnapshot: AdminDirectCallSnapshot[] = Array.from(activeCalls.values())
    .sort((a, b) => b.startedAt - a.startedAt)
    .map((c) => ({
      callId: c.callId,
      callerUid: c.callerUid,
      callerName: c.callerName,
      callerPhoto: c.callerPhoto,
      calleeUid: c.calleeUid,
      calleeName: c.calleeName,
      calleePhoto: c.calleePhoto,
      mode: c.mode,
      status: c.status,
      startedAt: c.startedAt,
      acceptedAt: c.acceptedAt,
      chat: c.chat.slice(-120),
    }));

  const carromSnap = carromArena.getAdminSnapshot();
  return {
    onlineUsers: Array.from(uniqueUsers.values()),
    liveRooms: roomsSnapshot,
    carromMatches: carromSnap.matches,
    activeCalls: callsSnapshot,
    callTranscripts: endedCallTranscripts.slice(0, 60),
    queueCount: carromSnap.queueCount,
    feed: adminFeed.slice(0, 200),
    bannedUids: Object.fromEntries(bannedUsers.entries()),
    mutedUids: Array.from(mutedChatUsers.values()),
  };
}

function getConnectedUserSummary(uid: string): { displayName: string; photoUrl: string } | null {
  const socks = userSockets.get(uid);
  if (!socks) return null;
  for (const ws of socks) {
    const c = clients.get(ws);
    if (c) return { displayName: c.displayName, photoUrl: c.photoUrl };
  }
  return null;
}

function clearCallRingTimer(call: ActiveDirectCall) {
  if (call.ringTimer) {
    clearTimeout(call.ringTimer);
    call.ringTimer = null;
  }
}

function hasOnlineSocket(uid: string): boolean {
  const socks = userSockets.get(uid);
  if (!socks) return false;
  for (const ws of socks) {
    if (ws.readyState === WebSocket.OPEN) return true;
  }
  return false;
}

function clearCallDisconnectGrace(uid: string) {
  const existing = pendingCallDisconnectTimers.get(uid);
  if (existing) {
    clearTimeout(existing);
    pendingCallDisconnectTimers.delete(uid);
  }
}

function scheduleCallDisconnectGrace(uid: string) {
  const hasCall = Array.from(activeCalls.values()).some(
    (c) => c.callerUid === uid || c.calleeUid === uid
  );
  if (!hasCall) return;

  clearCallDisconnectGrace(uid);
  for (const call of activeCalls.values()) {
    if (call.callerUid === uid || call.calleeUid === uid) {
      const otherUid = call.callerUid === uid ? call.calleeUid : call.callerUid;
      sendToUser(otherUid, {
        type: 'call:peer-status',
        callId: call.callId,
        peerOnline: false,
      });
    }
  }

  // Allow up to 2 minutes of WebSocket interruption (mobile screen lock / app switch / transient network drop)
  // while WebRTC P2P media & foreground recovery remain active.
  const timer = setTimeout(() => {
    pendingCallDisconnectTimers.delete(uid);
    if (!hasOnlineSocket(uid)) {
      terminateCallsForUser(uid, 'Connection lost', true);
    }
  }, 120_000);
  pendingCallDisconnectTimers.set(uid, timer);
}

function isUserFocusingChat(uid: string, conversationId: string, excludeWs?: WebSocket): boolean {
  for (const c of clients.values()) {
    if (excludeWs && c.ws === excludeWs) continue;
    if (c.uid === uid && c.activeChat?.conversationId === conversationId && c.ws.readyState === WebSocket.OPEN) {
      return true;
    }
  }
  return false;
}

function sanitizeWhiteboardStroke(
  raw: Record<string, unknown>,
  uid: string,
  displayName: string
): WhiteboardStroke | null {
  const rawPoints = Array.isArray(raw.points) ? raw.points : [];
  const points: WhiteboardPoint[] = [];
  for (const pt of rawPoints.slice(0, 600)) {
    if (!pt || typeof pt !== 'object') continue;
    const p = pt as Record<string, unknown>;
    const x = Number(p.x);
    const y = Number(p.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    points.push({
      x: Math.max(0, Math.min(1, Math.round(x * 10000) / 10000)),
      y: Math.max(0, Math.min(1, Math.round(y * 10000) / 10000)),
    });
  }
  if (points.length === 0) return null;
  const tool = raw.tool === 'eraser' ? 'eraser' : 'pen';
  const color = typeof raw.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(raw.color) ? raw.color : '#111827';
  const sizeNum = Number(raw.size);
  const size = Number.isFinite(sizeNum) ? Math.max(1, Math.min(48, sizeNum)) : 4;
  const strokeId =
    typeof raw.id === 'string' && raw.id.trim()
      ? raw.id.trim().slice(0, 64)
      : `wb_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  return {
    id: strokeId,
    uid,
    displayName: displayName.slice(0, 60),
    tool,
    color,
    size,
    points,
    createdAt: Date.now(),
  };
}

function broadcastRoomWhiteboard(room: LiveRoom) {
  broadcastToRoom(room.id, {
    type: 'room:wb-state',
    roomId: room.id,
    whiteboard: room.whiteboard,
  });
}

function terminateCallsForUser(uid: string, reason: string, notifyTargetToo = false) {
  clearCallDisconnectGrace(uid);
  let changed = false;
  for (const [callId, call] of activeCalls.entries()) {
    if (call.callerUid !== uid && call.calleeUid !== uid) continue;
    clearCallRingTimer(call);
    const otherUid = call.callerUid === uid ? call.calleeUid : call.callerUid;
    sendToUser(otherUid, {
      type: 'call:end',
      fromUid: uid,
      fromName: call.callerUid === uid ? call.callerName : call.calleeName,
      fromPhoto: '',
      callId,
      mode: call.mode,
      reason,
    });
    if (notifyTargetToo) {
      sendToUser(uid, {
        type: 'call:end',
        fromUid: 'moderator',
        fromName: 'Moderator',
        fromPhoto: '',
        callId,
        mode: call.mode,
        reason,
      });
    }
    archiveEndedCall(call, reason);
    activeCalls.delete(callId);
    pushAdminFeed({
      id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      kind: 'call_lifecycle',
      channelId: callId,
      channelTitle: `Call: ${call.callerName} ↔ ${call.calleeName}`,
      uid,
      displayName: call.callerUid === uid ? call.callerName : call.calleeName,
      text: `Call ended (${reason})`,
      createdAt: Date.now(),
    });
    changed = true;
  }
  if (changed) {
    broadcastAdminOverview();
  }
}

function broadcastAdminOverview() {
  const hasAdmins = Array.from(clients.values()).some(
    (c) => c.isAdmin && c.ws.readyState === WebSocket.OPEN
  );
  if (!hasAdmins) return;
  const raw = JSON.stringify({ type: 'admin:overview', overview: buildAdminOverview() });
  for (const client of clients.values()) {
    if (client.isAdmin && client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(raw);
    }
  }
}

function broadcastToRoom(roomId: string, payload: unknown, excludeUid?: string) {
  const room = liveRooms.get(roomId);
  if (!room) return;
  for (const uid of room.participants.keys()) {
    if (excludeUid && uid === excludeUid) continue;
    sendToUser(uid, payload);
  }
}

function clearRoomBotTimer(room: LiveRoom) {
  if (room.botTimer) {
    clearTimeout(room.botTimer);
    room.botTimer = null;
  }
}

function broadcastRoomGame(room: LiveRoom) {
  for (const uid of room.participants.keys()) {
    sendToUser(uid, {
      type: 'game:state',
      roomId: room.id,
      game: room.game ? serializeGameForUid(room.game, uid) : null,
    });
  }
}

function scheduleBotMoveIfNeeded(room: LiveRoom) {
  clearRoomBotTimer(room);
  if (!room.game || room.game.status !== 'playing') return;
  const activePlayer = room.game.players[room.game.turnIndex];
  if (!activePlayer || !activePlayer.isBot) return;

  const botDelayMs = room.game.gameId === 'carroms' ? 1350 : 700;
  room.botTimer = setTimeout(() => {
    room.botTimer = null;
    if (liveRooms.get(room.id) !== room) return;
    if (!room.game || room.game.status !== 'playing') return;
    const current = room.game.players[room.game.turnIndex];
    if (!current || current.uid !== activePlayer.uid) return;

    const action = computeBotAction(room.game);
    if (!action) return;
    const changed = applyPlatoAction(room.game, current.uid, action);
    if (changed) {
      broadcastRoomGame(room);
      if (room.game.status !== 'playing') {
        broadcastRoomsSync();
      }
      scheduleBotMoveIfNeeded(room);
    }
  }, botDelayMs);
}

function leaveCurrentRoom(client: ConnectedClient) {
  if (!client.roomId) return;
  const roomId = client.roomId;
  const room = liveRooms.get(roomId);
  client.roomId = null;

  if (!room) return;
  room.participants.delete(client.uid);

  if (room.participants.size === 0) {
    clearRoomBotTimer(room);
    clearRoomModerationTimers(room);
    liveRooms.delete(roomId);
  } else {
    if (room.hostUid === client.uid) {
      const nextStage = Array.from(room.participants.values()).find((p) => p.role === 'stage');
      const nextHost = nextStage || room.participants.values().next().value;
      if (nextHost) {
        room.hostUid = nextHost.uid;
        nextHost.role = 'stage';
        if (room.game) room.game.hostUid = nextHost.uid;
      }
    }
    if (room.game && removePlatoPlayer(room.game, client.uid)) {
      broadcastRoomGame(room);
      scheduleBotMoveIfNeeded(room);
    }
    broadcastToRoom(roomId, {
      type: 'room:peer-left',
      roomId,
      uid: client.uid,
      room: serializeRoom(room, true),
    });
  }
  broadcastRoomsSync();
}

function generateStandaloneCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

function serializeStandaloneSessionForUid(session: StandaloneGameSession, uid: string) {
  return {
    sessionId: session.id,
    code: session.code,
    hostUid: session.hostUid,
    game: serializeGameForUid(session.game, uid),
    participants: Array.from(session.participants.values()),
  };
}

function clearStandaloneBotTimer(session: StandaloneGameSession) {
  if (session.botTimer) {
    clearTimeout(session.botTimer);
    session.botTimer = null;
  }
}

function broadcastToStandaloneGame(session: StandaloneGameSession, payload: unknown) {
  for (const uid of session.participants.keys()) {
    sendToUser(uid, payload);
  }
}

function broadcastStandaloneGame(session: StandaloneGameSession) {
  for (const uid of session.participants.keys()) {
    sendToUser(uid, {
      type: 'pGame:state',
      session: serializeStandaloneSessionForUid(session, uid),
    });
  }
}

function scheduleStandaloneBotMoveIfNeeded(session: StandaloneGameSession) {
  clearStandaloneBotTimer(session);
  if (session.game.status !== 'playing') return;
  const activePlayer = session.game.players[session.game.turnIndex];
  if (!activePlayer || !activePlayer.isBot) return;

  const botDelayMs = session.game.gameId === 'carroms' ? 1350 : 700;
  session.botTimer = setTimeout(() => {
    session.botTimer = null;
    if (standaloneGames.get(session.id) !== session) return;
    if (session.game.status !== 'playing') return;
    const current = session.game.players[session.game.turnIndex];
    if (!current || current.uid !== activePlayer.uid) return;

    const action = computeBotAction(session.game);
    if (!action) return;
    const changed = applyPlatoAction(session.game, current.uid, action);
    if (changed) {
      broadcastStandaloneGame(session);
      scheduleStandaloneBotMoveIfNeeded(session);
    }
  }, botDelayMs);
}

function leaveCurrentStandaloneGame(client: ConnectedClient) {
  if (!client.standaloneGameId) return;
  const sessionId = client.standaloneGameId;
  client.standaloneGameId = null;

  const session = standaloneGames.get(sessionId);
  if (!session) return;

  const hasAnotherTab = Array.from(clients.values()).some(
    (c) => c !== client && c.uid === client.uid && c.standaloneGameId === sessionId
  );
  if (hasAnotherTab) return;

  session.participants.delete(client.uid);
  if (session.participants.size === 0) {
    clearStandaloneBotTimer(session);
    standaloneGames.delete(sessionId);
    return;
  }

  if (session.hostUid === client.uid) {
    const nextHost = session.participants.values().next().value;
    if (nextHost) {
      session.hostUid = nextHost.uid;
      session.game.hostUid = nextHost.uid;
    }
  }
  removePlatoPlayer(session.game, client.uid);
  broadcastStandaloneGame(session);
  scheduleStandaloneBotMoveIfNeeded(session);
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use((_req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=*, microphone=*, display-capture=*');
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      onlineUsers: userSockets.size,
      activeRooms: liveRooms.size,
    });
  });

  app.get('/api/rooms', (_req, res) => {
    const rooms = Array.from(liveRooms.values())
      .filter((r) => !r.isPrivate)
      .map((r) => serializeRoom(r, false));
    res.json({ rooms });
  });

  app.get('/api/carrom/tables', (_req, res) => {
    res.json({ tables: carromArena.getPublicTables() });
  });

  app.get('/api/push/vapid-public-key', (_req, res) => {
    res.json({ publicKey: getVapidPublicKey() });
  });

  app.post('/api/push/subscribe', async (req, res) => {
    const rawAuth = String(req.headers.authorization || '');
    const token = rawAuth.replace(/^Bearer\s+/i, '').trim();
    const decoded = await verifyFirebaseUserToken(token);
    if (!decoded?.uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const ok = savePushSubscription(decoded.uid, req.body?.subscription || {});
    if (!ok) {
      res.status(400).json({ error: 'Invalid push subscription.' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/push/unsubscribe', async (req, res) => {
    const rawAuth = String(req.headers.authorization || '');
    const token = rawAuth.replace(/^Bearer\s+/i, '').trim();
    const decoded = await verifyFirebaseUserToken(token);
    if (!decoded?.uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const endpoint = String(req.body?.endpoint || '').trim();
    if (endpoint) {
      removePushSubscription(decoded.uid, endpoint);
    }
    res.json({ ok: true });
  });

  app.post('/api/notify/message', async (req, res) => {
    const rawAuth = String(req.headers.authorization || '');
    const token = rawAuth.replace(/^Bearer\s+/i, '').trim();
    const decoded = await verifyFirebaseUserToken(token);
    if (!decoded?.uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const toUid = String(req.body?.toUid || '').trim();
    const conversationId = String(req.body?.conversationId || '').trim();
    const previewText = sanitizeNotificationPreview(String(req.body?.previewText || 'New message'));
    const senderName = String(req.body?.senderName || 'New message')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60);
    const senderPhoto = String(req.body?.senderPhoto || '').trim();

    if (!toUid || !conversationId || toUid === decoded.uid) {
      res.status(400).json({ error: 'Invalid recipient or conversation.' });
      return;
    }

    const recipientOnline = hasOnlineSocket(toUid);
    if (recipientOnline) {
      recordDeliveredWatermark(decoded.uid, toUid, conversationId, Date.now());
    }

    // Only skip push if recipient currently has this exact chat thread visible & focused
    if (recipientOnline && isUserFocusingChat(toUid, conversationId)) {
      res.json({ ok: true, skipped: 'in-chat' });
      return;
    }

    const deliveryToken = signDeliveryToken(decoded.uid, toUid, conversationId);
    void sendWebPushToUser(toUid, {
      kind: 'message',
      title: senderName || 'New message',
      body: previewText || 'Sent a message',
      icon: senderPhoto,
      tag: `knect-chat-${conversationId}`,
      renotify: true,
      requireInteraction: false,
      conversationId,
      toUid,
      deliveryToken,
      url: `/?chat=${encodeURIComponent(conversationId)}`,
    });

    res.json({ ok: true });
  });

  app.post('/api/notify/message-delivered', (req, res) => {
    const deliveryToken = String(req.body?.deliveryToken || '').trim();
    const verified = verifyDeliveryToken(deliveryToken);
    if (!verified) {
      res.status(400).json({ ok: false });
      return;
    }
    const bodyConvoId = String(req.body?.conversationId || '').trim();
    const bodyToUid = String(req.body?.toUid || '').trim();
    if (bodyConvoId && bodyConvoId !== verified.conversationId) {
      res.status(400).json({ ok: false });
      return;
    }
    if (bodyToUid && bodyToUid !== verified.toUid) {
      res.status(400).json({ ok: false });
      return;
    }
    recordDeliveredWatermark(
      verified.senderUid,
      verified.toUid,
      verified.conversationId,
      Date.now()
    );
    res.json({ ok: true });
  });

  app.get('/api/calls/:callId', async (req, res) => {
    const rawAuth = String(req.headers.authorization || '');
    const token = rawAuth.replace(/^Bearer\s+/i, '').trim();
    const decoded = await verifyFirebaseUserToken(token);
    if (!decoded?.uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const callId = String(req.params.callId || '').trim();
    const call = activeCalls.get(callId);
    if (!call || (call.calleeUid !== decoded.uid && call.callerUid !== decoded.uid)) {
      res.status(404).json({ error: 'Call not found or already ended.' });
      return;
    }
    res.json({
      call: {
        callId: call.callId,
        callerUid: call.callerUid,
        callerName: call.callerName,
        callerPhoto: call.callerPhoto,
        calleeUid: call.calleeUid,
        calleeName: call.calleeName,
        calleePhoto: call.calleePhoto,
        mode: call.mode,
        status: call.status,
        startedAt: call.startedAt,
        acceptedAt: call.acceptedAt,
      },
    });
  });

  app.post('/api/calls/:callId/end', async (req, res) => {
    const rawAuth = String(req.headers.authorization || '');
    const token = rawAuth.replace(/^Bearer\s+/i, '').trim();
    const decoded = await verifyFirebaseUserToken(token);
    if (!decoded?.uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const callId = String(req.params.callId || '').trim();
    const call = activeCalls.get(callId);
    if (!call || (call.calleeUid !== decoded.uid && call.callerUid !== decoded.uid)) {
      res.json({ ok: false });
      return;
    }
    clearCallRingTimer(call);
    archiveEndedCall(call, 'ended');
    activeCalls.delete(callId);
    const enderName = decoded.uid === call.callerUid ? call.callerName : call.calleeName;
    const otherUid = decoded.uid === call.callerUid ? call.calleeUid : call.callerUid;
    sendToUser(otherUid, {
      type: 'call:end',
      fromUid: decoded.uid,
      fromName: enderName,
      fromPhoto: '',
      callId,
      mode: call.mode,
      reason: 'ended',
    });
    sendToUser(decoded.uid, {
      type: 'call:end',
      fromUid: decoded.uid,
      fromName: enderName,
      fromPhoto: '',
      callId,
      mode: call.mode,
      reason: 'ended',
    });
    pushAdminFeed({
      id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      kind: 'call_lifecycle',
      channelId: callId,
      channelTitle: `Call: ${call.callerName} ↔ ${call.calleeName}`,
      uid: decoded.uid,
      displayName: enderName,
      text: 'Ended call from notification',
      createdAt: Date.now(),
    });
    broadcastAdminOverview();
    res.json({ ok: true });
  });

  app.post('/api/calls/:callId/decline', (req, res) => {
    const callId = String(req.params.callId || '').trim();
    const calleeUid = String(req.body?.calleeUid || '').trim();
    const call = activeCalls.get(callId);
    if (!call || (calleeUid && call.calleeUid !== calleeUid)) {
      res.json({ ok: false });
      return;
    }
    clearCallRingTimer(call);
    archiveEndedCall(call, 'declined');
    activeCalls.delete(callId);
    pushAdminFeed({
      id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      kind: 'call_lifecycle',
      channelId: callId,
      channelTitle: `Call: ${call.callerName} ↔ ${call.calleeName}`,
      uid: call.calleeUid,
      displayName: call.calleeName,
      text: 'Declined call from notification',
      createdAt: Date.now(),
    });
    broadcastAdminOverview();
    sendToUser(call.callerUid, {
      type: 'call:decline',
      fromUid: call.calleeUid,
      fromName: call.calleeName,
      fromPhoto: call.calleePhoto,
      callId,
      mode: call.mode,
      reason: 'declined',
    });
    res.json({ ok: true });
  });

  app.post(
    '/api/profile/video',
    express.raw({ type: ['video/*', 'application/octet-stream'], limit: '26mb' }),
    async (req, res) => {
      const rawAuth = String(req.headers.authorization || '');
      const token = rawAuth.replace(/^Bearer\s+/i, '').trim();
      const decoded = await verifyFirebaseUserToken(token);
      if (!decoded?.uid) {
        res.status(401).json({ error: 'Authentication required to post a profile video.' });
        return;
      }

      const body = req.body;
      if (!Buffer.isBuffer(body) || body.length === 0) {
        res.status(400).json({ error: 'Empty video payload.' });
        return;
      }
      if (body.length > 25 * 1024 * 1024) {
        res.status(413).json({ error: 'Video must be 25 MB or smaller.' });
        return;
      }

      const contentType = String(req.headers['content-type'] || '').toLowerCase();
      const origName = String(req.headers['x-video-filename'] || '').toLowerCase();
      let ext = 'mp4';
      if (contentType.includes('webm') || origName.endsWith('.webm')) {
        ext = 'webm';
      } else if (contentType.includes('quicktime') || origName.endsWith('.mov')) {
        ext = 'mov';
      } else if (contentType.includes('ogg') || origName.endsWith('.ogv')) {
        ext = 'ogv';
      }

      const safeUid = decoded.uid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
      if (!safeUid) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }

      try {
        const existingFiles = await fs.promises.readdir(PROFILE_VIDEOS_DIR);
        await Promise.all(
          existingFiles
            .filter((f) => f.startsWith(`${safeUid}_`))
            .map((f) => fs.promises.unlink(path.join(PROFILE_VIDEOS_DIR, f)).catch(() => {}))
        );

        const filename = `${safeUid}_${Date.now()}.${ext}`;
        const destPath = path.join(PROFILE_VIDEOS_DIR, filename);
        await fs.promises.writeFile(destPath, body);
        res.json({ ok: true, videoUrl: `/api/media/videos/${filename}` });
      } catch (err) {
        console.error('Failed to store profile video:', err);
        res.status(500).json({ error: 'Failed to save video on server.' });
      }
    }
  );

  app.delete('/api/profile/video', async (req, res) => {
    const rawAuth = String(req.headers.authorization || '');
    const token = rawAuth.replace(/^Bearer\s+/i, '').trim();
    const decoded = await verifyFirebaseUserToken(token);
    if (!decoded?.uid) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const safeUid = decoded.uid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
    try {
      const existingFiles = await fs.promises.readdir(PROFILE_VIDEOS_DIR);
      await Promise.all(
        existingFiles
          .filter((f) => f.startsWith(`${safeUid}_`))
          .map((f) => fs.promises.unlink(path.join(PROFILE_VIDEOS_DIR, f)).catch(() => {}))
      );
      res.json({ ok: true });
    } catch {
      res.json({ ok: true });
    }
  });

  app.get('/api/media/videos/:filename', (req, res) => {
    const filename = String(req.params.filename || '');
    if (!/^[a-zA-Z0-9_-]+\.(mp4|webm|mov|ogv)$/.test(filename)) {
      res.status(400).json({ error: 'Invalid media filename.' });
      return;
    }
    const fullPath = path.join(PROFILE_VIDEOS_DIR, filename);
    if (!fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'Video not found.' });
      return;
    }
    const mimeByExt: Record<string, string> = {
      '.mp4': 'video/mp4',
      '.webm': 'video/webm',
      '.mov': 'video/quicktime',
      '.ogv': 'video/ogg',
    };
    const ext = path.extname(filename).toLowerCase();
    res.sendFile(fullPath, {
      headers: {
        'Content-Type': mimeByExt[ext] || 'video/mp4',
        'Cache-Control': 'public, max-age=86400',
      },
    });
  });

  app.get('/api/admin/overview', async (req, res) => {
    const authResult = await verifyAdminBearerHeader(req.headers.authorization);
    if (!authResult.ok) {
      res.status(authResult.status).json({ error: authResult.error });
      return;
    }
    res.json(buildAdminOverview());
  });

  app.post('/api/admin/action', async (req, res) => {
    const authResult = await verifyAdminBearerHeader(req.headers.authorization);
    if (!authResult.ok) {
      res.status(authResult.status).json({ error: authResult.error });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const action = String(body.action || '');
    const adminEmail = authResult.decoded.email || 'admin';

    if (action === 'room:end') {
      const roomId = String(body.roomId || '');
      const reason = String(body.reason || 'Closed by moderator').slice(0, 140);
      const room = liveRooms.get(roomId);
      if (!room) {
        res.status(404).json({ error: 'Room not found' });
        return;
      }
      clearRoomBotTimer(room);
      clearRoomModerationTimers(room);
      broadcastToRoom(roomId, { type: 'room:ended', roomId });
      for (const c of clients.values()) {
        if (c.roomId === roomId) {
          c.roomId = null;
          sendJson(c.ws, { type: 'room:kicked', roomId, reason });
        }
      }
      liveRooms.delete(roomId);
      broadcastRoomsSync();
      pushAdminFeed({
        id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: 'moderation',
        channelId: roomId,
        channelTitle: room.title,
        uid: authResult.decoded.uid,
        displayName: adminEmail,
        text: `Terminated live room "${room.title}" (${reason})`,
        createdAt: Date.now(),
      });
      broadcastAdminOverview();
      res.json({ ok: true, overview: buildAdminOverview() });
      return;
    }

    if (action === 'room:kick') {
      const roomId = String(body.roomId || '');
      const targetUid = String(body.targetUid || '');
      const reason = String(body.reason || 'Removed from room by moderator').slice(0, 140);
      const room = liveRooms.get(roomId);
      if (!room || !targetUid) {
        res.status(404).json({ error: 'Room or participant not found' });
        return;
      }
      room.participants.delete(targetUid);
      room.allowedUids.delete(targetUid);
      for (const c of clients.values()) {
        if (c.uid === targetUid && c.roomId === roomId) c.roomId = null;
      }
      if (room.game && removePlatoPlayer(room.game, targetUid)) {
        broadcastRoomGame(room);
        scheduleBotMoveIfNeeded(room);
      }
      sendToUser(targetUid, { type: 'room:kicked', roomId, reason });
      broadcastToRoom(roomId, {
        type: 'room:peer-left',
        roomId,
        uid: targetUid,
        room: serializeRoom(room, true),
      });
      broadcastRoomsSync();
      pushAdminFeed({
        id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: 'moderation',
        channelId: roomId,
        channelTitle: room.title,
        uid: authResult.decoded.uid,
        displayName: adminEmail,
        text: `Kicked ${targetUid} from "${room.title}"`,
        createdAt: Date.now(),
      });
      broadcastAdminOverview();
      res.json({ ok: true, overview: buildAdminOverview() });
      return;
    }

    if (action === 'room:mute') {
      const roomId = String(body.roomId || '');
      const targetUid = String(body.targetUid || '');
      const muted = body.muted !== undefined ? Boolean(body.muted) : true;
      const room = liveRooms.get(roomId);
      const target = room?.participants.get(targetUid);
      if (!room || !target) {
        res.status(404).json({ error: 'Participant not found' });
        return;
      }
      target.micOn = !muted;
      broadcastToRoom(roomId, { type: 'room:state', roomId, room: serializeRoom(room, true) });
      sendToUser(targetUid, { type: 'room:host-muted', roomId, muted });
      broadcastRoomsSync();
      broadcastAdminOverview();
      res.json({ ok: true, overview: buildAdminOverview() });
      return;
    }

    if (action === 'room:move-watcher') {
      const roomId = String(body.roomId || '');
      const targetUid = String(body.targetUid || '');
      const room = liveRooms.get(roomId);
      const target = room?.participants.get(targetUid);
      if (!room || !target) {
        res.status(404).json({ error: 'Participant not found' });
        return;
      }
      target.role = 'watcher';
      target.handRaised = false;
      target.camOn = false;
      target.micOn = false;
      target.screenSharing = false;
      target.audioSharing = false;
      broadcastToRoom(roomId, { type: 'room:state', roomId, room: serializeRoom(room, true) });
      sendToUser(targetUid, { type: 'room:moved-to-watcher', roomId });
      broadcastRoomsSync();
      broadcastAdminOverview();
      res.json({ ok: true, overview: buildAdminOverview() });
      return;
    }

    if (action === 'room:announce') {
      const roomId = String(body.roomId || '');
      const text = String(body.text || '').trim().slice(0, 240);
      const room = liveRooms.get(roomId);
      if (!room || !text) {
        res.status(400).json({ error: 'Valid roomId and text required' });
        return;
      }
      const modMsg: RoomChatMessage = {
        id: `mod_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        uid: 'moderator',
        displayName: 'Moderator Notice',
        photoUrl: '',
        text,
        createdAt: Date.now(),
      };
      room.chat.push(modMsg);
      if (room.chat.length > 100) room.chat.shift();
      broadcastToRoom(roomId, { type: 'room:chat', roomId, message: modMsg });
      pushAdminFeed({
        id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: 'moderation',
        channelId: roomId,
        channelTitle: room.title,
        uid: authResult.decoded.uid,
        displayName: adminEmail,
        text: `Sent notice in "${room.title}": ${text}`,
        createdAt: Date.now(),
      });
      broadcastAdminOverview();
      res.json({ ok: true, overview: buildAdminOverview() });
      return;
    }

    if (action === 'room:invite') {
      const roomId = String(body.roomId || '');
      const targetUid = String(body.targetUid || '').trim();
      const room = liveRooms.get(roomId);
      if (!room || !targetUid) {
        res.status(400).json({ error: 'Valid roomId and targetUid required' });
        return;
      }
      room.allowedUids.add(targetUid);
      sendToUser(targetUid, {
        type: 'room:invite',
        roomId: room.id,
        roomTitle: room.title,
        fromUid: authResult.decoded.uid,
        fromName: 'Moderator',
        fromPhoto: '',
        isPrivate: room.isPrivate,
        accessCode: room.isPrivate ? room.accessCode : undefined,
      });
      pushAdminFeed({
        id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: 'moderation',
        channelId: roomId,
        channelTitle: room.title,
        uid: authResult.decoded.uid,
        displayName: adminEmail,
        text: `Invited ${targetUid} to "${room.title}"`,
        createdAt: Date.now(),
      });
      broadcastAdminOverview();
      res.json({ ok: true, overview: buildAdminOverview() });
      return;
    }

    if (action === 'room:wb-start' || action === 'room:wb-stop' || action === 'room:wb-clear' || action === 'room:wb-undo' || action === 'room:wb-stroke') {
      const roomId = String(body.roomId || '');
      const room = liveRooms.get(roomId);
      if (!room) {
        res.status(404).json({ error: 'Room not found' });
        return;
      }
      if (action === 'room:wb-start') {
        room.whiteboard.active = true;
        room.whiteboard.startedByUid = authResult.decoded.uid;
        broadcastRoomWhiteboard(room);
      } else if (action === 'room:wb-stop') {
        room.whiteboard.active = false;
        broadcastRoomWhiteboard(room);
      } else if (action === 'room:wb-clear') {
        room.whiteboard.strokes = [];
        broadcastRoomWhiteboard(room);
      } else if (action === 'room:wb-undo') {
        if (room.whiteboard.strokes.length > 0) {
          room.whiteboard.strokes.pop();
          broadcastRoomWhiteboard(room);
        }
      } else if (action === 'room:wb-stroke') {
        const stroke = sanitizeWhiteboardStroke(
          (body.stroke && typeof body.stroke === 'object' ? body.stroke : body) as Record<string, unknown>,
          authResult.decoded.uid,
          'Moderator'
        );
        if (!stroke) {
          res.status(400).json({ error: 'Invalid stroke payload' });
          return;
        }
        room.whiteboard.active = true;
        room.whiteboard.strokes.push(stroke);
        if (room.whiteboard.strokes.length > 500) {
          room.whiteboard.strokes.shift();
        }
        broadcastToRoom(room.id, { type: 'room:wb-stroke', roomId: room.id, stroke });
      }
      broadcastToRoom(room.id, { type: 'room:state', roomId: room.id, room: serializeRoom(room, true) });
      broadcastAdminOverview();
      res.json({ ok: true, overview: buildAdminOverview() });
      return;
    }

    if (action === 'carrom:close') {
      const matchId = String(body.matchId || '');
      const reason = String(body.reason || 'Closed by moderator').slice(0, 140);
      const ok = carromArena.adminCloseMatch(matchId, reason);
      if (!ok) {
        res.status(404).json({ error: 'Carrom table not found' });
        return;
      }
      broadcastAdminOverview();
      res.json({ ok: true, overview: buildAdminOverview() });
      return;
    }

    if (action === 'carrom:announce') {
      const matchId = String(body.matchId || '');
      const text = String(body.text || '').trim().slice(0, 240);
      const ok = carromArena.adminPostNotice(matchId, text);
      if (!ok) {
        res.status(400).json({ error: 'Valid Carrom matchId and text required' });
        return;
      }
      broadcastAdminOverview();
      res.json({ ok: true, overview: buildAdminOverview() });
      return;
    }

    if (action === 'call:end') {
      const callId = String(body.callId || '');
      const reason = String(body.reason || 'Ended by moderator').slice(0, 140);
      const call = activeCalls.get(callId);
      if (!call) {
        res.status(404).json({ error: 'Active call not found' });
        return;
      }
      clearCallRingTimer(call);
      sendToUser(call.callerUid, {
        type: 'call:end',
        fromUid: 'moderator',
        fromName: 'Moderator',
        fromPhoto: '',
        callId: call.callId,
        mode: call.mode,
        reason,
      });
      sendToUser(call.calleeUid, {
        type: 'call:end',
        fromUid: 'moderator',
        fromName: 'Moderator',
        fromPhoto: '',
        callId: call.callId,
        mode: call.mode,
        reason,
      });
      archiveEndedCall(call, reason);
      activeCalls.delete(callId);
      pushAdminFeed({
        id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: 'moderation',
        channelId: callId,
        channelTitle: `Call: ${call.callerName} ↔ ${call.calleeName}`,
        uid: authResult.decoded.uid,
        displayName: adminEmail,
        text: `Terminated ${call.mode} call (${reason})`,
        createdAt: Date.now(),
      });
      broadcastAdminOverview();
      res.json({ ok: true, overview: buildAdminOverview() });
      return;
    }

    if (action === 'call:announce') {
      const callId = String(body.callId || '');
      const text = String(body.text || '').trim().slice(0, 240);
      const call = activeCalls.get(callId);
      if (!call || !text) {
        res.status(400).json({ error: 'Valid callId and text required' });
        return;
      }
      const modMsg: RoomChatMessage = {
        id: `cmod_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        uid: 'moderator',
        displayName: 'Moderator Notice',
        photoUrl: '',
        text,
        createdAt: Date.now(),
      };
      call.chat.push(modMsg);
      if (call.chat.length > 120) call.chat.shift();
      sendToUser(call.callerUid, { type: 'call:chat', callId, message: modMsg });
      sendToUser(call.calleeUid, { type: 'call:chat', callId, message: modMsg });
      pushAdminFeed({
        id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: 'moderation',
        channelId: callId,
        channelTitle: `Call: ${call.callerName} ↔ ${call.calleeName}`,
        uid: authResult.decoded.uid,
        displayName: adminEmail,
        text: `Sent notice in 1:1 call: ${text}`,
        createdAt: Date.now(),
      });
      broadcastAdminOverview();
      res.json({ ok: true, overview: buildAdminOverview() });
      return;
    }

    if (action === 'user:ban') {
      const targetUid = String(body.targetUid || '').trim();
      const reason = String(body.reason || 'Suspended by moderator').trim().slice(0, 200);
      if (!targetUid || targetUid === authResult.decoded.uid) {
        res.status(400).json({ error: 'Invalid targetUid' });
        return;
      }
      bannedUsers.set(targetUid, reason);
      for (const c of clients.values()) {
        if (c.uid === targetUid) {
          leaveCurrentRoom(c);
          leaveCurrentStandaloneGame(c);
          sendJson(c.ws, { type: 'moderation:banned', reason });
        }
      }
      terminateCallsForUser(targetUid, `Account suspended: ${reason}`, true);
      carromArena.adminKickUser(targetUid, `Account suspended: ${reason}`);
      pushAdminFeed({
        id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: 'moderation',
        channelId: targetUid,
        channelTitle: 'Account Moderation',
        uid: authResult.decoded.uid,
        displayName: adminEmail,
        text: `Suspended user ${targetUid}: ${reason}`,
        createdAt: Date.now(),
      });
      broadcastAdminOverview();
      res.json({ ok: true, overview: buildAdminOverview() });
      return;
    }

    if (action === 'user:unban') {
      const targetUid = String(body.targetUid || '').trim();
      if (!targetUid) {
        res.status(400).json({ error: 'Missing targetUid' });
        return;
      }
      bannedUsers.delete(targetUid);
      for (const c of clients.values()) {
        if (c.uid === targetUid) {
          sendJson(c.ws, { type: 'moderation:unbanned' });
        }
      }
      pushAdminFeed({
        id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: 'moderation',
        channelId: targetUid,
        channelTitle: 'Account Moderation',
        uid: authResult.decoded.uid,
        displayName: adminEmail,
        text: `Lifted suspension for ${targetUid}`,
        createdAt: Date.now(),
      });
      broadcastAdminOverview();
      res.json({ ok: true, overview: buildAdminOverview() });
      return;
    }

    if (action === 'user:global-mute') {
      const targetUid = String(body.targetUid || '').trim();
      const muted = body.muted !== undefined ? Boolean(body.muted) : true;
      if (!targetUid) {
        res.status(400).json({ error: 'Missing targetUid' });
        return;
      }
      if (muted) {
        mutedChatUsers.add(targetUid);
      } else {
        mutedChatUsers.delete(targetUid);
      }
      sendToUser(targetUid, {
        type: 'room:error',
        error: muted
          ? 'Your live/game chat has been muted by a moderator.'
          : 'Your live/game chat mute has been lifted.',
      });
      pushAdminFeed({
        id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: 'moderation',
        channelId: targetUid,
        channelTitle: 'Chat Moderation',
        uid: authResult.decoded.uid,
        displayName: adminEmail,
        text: muted ? `Globally muted ${targetUid} in room chats` : `Unmuted ${targetUid}`,
        createdAt: Date.now(),
      });
      broadcastAdminOverview();
      res.json({ ok: true, overview: buildAdminOverview() });
      return;
    }

    res.status(400).json({ error: 'Unsupported moderation action' });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('error', (err: NodeJS.ErrnoException) => {
    console.error('[HTTP server error]', err);
    if (err.code === 'EADDRINUSE' || err.code === 'EACCES') {
      process.exit(1);
    }
  });

  wss.on('error', (err) => {
    console.error('[WebSocketServer error]', err);
  });

  server.on('upgrade', (req, socket, head) => {
    socket.on('error', (err) => {
      console.error('[WS upgrade socket error]', err.message);
    });
    const pathname = (req.url || '').split('?')[0];
    if (pathname === '/ws') {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    } else if (process.env.DISABLE_HMR === 'true') {
      socket.destroy();
    }
  });

  const disconnectClientSocket = (ws: WebSocket) => {
    const client = clients.get(ws);
    if (!client) return;
    const prevChat = client.activeChat;
    client.activeChat = null;
    clients.delete(ws);
    if (prevChat && !isUserFocusingChat(client.uid, prevChat.conversationId, ws)) {
      sendToUser(prevChat.peerUid, {
        type: 'chat:peer-in-chat',
        conversationId: prevChat.conversationId,
        fromUid: client.uid,
        inChat: false,
      });
    }
    leaveCurrentRoom(client);
    leaveCurrentStandaloneGame(client);
    const socks = userSockets.get(client.uid);
    if (socks) {
      socks.delete(ws);
      if (socks.size === 0) {
        userSockets.delete(client.uid);
        recordUserLastSeen(client.uid, Date.now());
        carromArena.handleUserDisconnected(client.uid);
        scheduleCallDisconnectGrace(client.uid);
      }
    } else {
      recordUserLastSeen(client.uid, Date.now());
    }
    broadcastPresence();
  };

  const presenceHeartbeatTimer = setInterval(() => {
    let prunedAny = false;
    for (const ws of wss.clients) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      if (socketAlive.get(ws) === false) {
        const missed = (socketMissedPongs.get(ws) || 0) + 1;
        socketMissedPongs.set(ws, missed);
        // Allow up to 3 consecutive missed heartbeat cycles (~45s) so backgrounded mobile
        // browsers throttling WebSocket frames aren't spuriously disconnected mid-call.
        if (missed >= 3) {
          prunedAny = true;
          try {
            ws.terminate();
          } catch {
            disconnectClientSocket(ws);
          }
          continue;
        }
      } else {
        socketMissedPongs.set(ws, 0);
      }
      socketAlive.set(ws, false);
      try {
        ws.ping();
      } catch {
        prunedAny = true;
        try {
          ws.terminate();
        } catch {
          disconnectClientSocket(ws);
        }
      }
    }
    if (prunedAny) {
      broadcastPresence();
    }
  }, 15000);

  wss.on('connection', (ws) => {
    socketAlive.set(ws, true);
    socketMissedPongs.set(ws, 0);
    ws.on('pong', () => {
      socketAlive.set(ws, true);
      socketMissedPongs.set(ws, 0);
    });
    ws.on('error', (err) => {
      console.error('[WS client error]', err.message);
    });

    ws.on('message', (rawData) => {
      socketAlive.set(ws, true);
      socketMissedPongs.set(ws, 0);
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(rawData.toString());
      } catch {
        return;
      }

      try {
      const type = String(msg.type || '');

      if (type === 'auth:bye') {
        disconnectClientSocket(ws);
        try {
          ws.close(1000, 'bye');
        } catch {
          // ignore
        }
        return;
      }

      if (type === 'auth:hello') {
        const uid = String(msg.uid || '').slice(0, 128);
        if (!uid) return;
        const displayName = String(msg.displayName || 'User').slice(0, 60);
        const username = String(msg.username || 'user').slice(0, 32);
        const photoUrl = String(msg.photoUrl || '').slice(0, 350000);
        const mmr = Number.isFinite(Number(msg.mmr)) ? Number(msg.mmr) : 1000;
        const strikerId = String(msg.strikerId || 'ivory_star').slice(0, 48);
        const boardId = String(msg.boardId || 'classic_birch').slice(0, 48);
        const idToken = typeof msg.idToken === 'string' ? msg.idToken : '';

        const existingClient = clients.get(ws);
        if (existingClient && existingClient.uid !== uid) {
          const prevSocks = userSockets.get(existingClient.uid);
          prevSocks?.delete(ws);
          if (prevSocks && prevSocks.size === 0) {
            userSockets.delete(existingClient.uid);
            recordUserLastSeen(existingClient.uid, Date.now());
          }
        }

        const client: ConnectedClient = {
          ws,
          uid,
          displayName,
          username,
          photoUrl,
          roomId: existingClient?.roomId || null,
          standaloneGameId: existingClient?.standaloneGameId || null,
          activeChat: existingClient?.activeChat || null,
          mmr,
          strikerId,
          boardId,
          isAdmin: false,
        };
        clients.set(ws, client);

        if (!userSockets.has(uid)) {
          userSockets.set(uid, new Set());
        }
        userSockets.get(uid)!.add(ws);
        clearCallDisconnectGrace(uid);
        recordUserLastSeen(uid, Date.now());

        if (idToken) {
          void verifyFirebaseUserToken(idToken).then(async (decoded) => {
            if (decoded && decoded.uid === client.uid && (await isAuthorizedAdmin(decoded, idToken))) {
              client.isAdmin = true;
            }
          });
        }

        if (bannedUsers.has(uid)) {
          sendJson(ws, {
            type: 'moderation:banned',
            reason: bannedUsers.get(uid) || 'Your account has been suspended.',
          });
        }

        broadcastPresence();
        sendJson(ws, {
          type: 'rooms:sync',
          rooms: Array.from(liveRooms.values())
            .filter((r) => !r.isPrivate)
            .sort((a, b) => (a.isBoosted === b.isBoosted ? b.createdAt - a.createdAt : a.isBoosted ? -1 : 1))
            .map((r) => serializeRoom(r, false)),
        });
        carromArena.handleUserConnected(uid);
        for (const other of clients.values()) {
          if (other.uid !== uid && other.activeChat?.peerUid === uid && other.ws.readyState === WebSocket.OPEN) {
            sendJson(ws, {
              type: 'chat:peer-in-chat',
              conversationId: other.activeChat.conversationId,
              fromUid: other.uid,
              inChat: true,
            });
          }
        }
        for (const call of activeCalls.values()) {
          if (call.calleeUid === uid && call.status === 'ringing') {
            sendJson(ws, {
              type: 'call:invite',
              fromUid: call.callerUid,
              fromName: call.callerName,
              fromPhoto: call.callerPhoto,
              callId: call.callId,
              mode: call.mode,
            });
            sendToUser(call.callerUid, {
              type: 'call:peer-status',
              callId: call.callId,
              peerOnline: true,
            });
          } else if (call.callerUid === uid || call.calleeUid === uid) {
            const otherUid = call.callerUid === uid ? call.calleeUid : call.callerUid;
            const otherOnline = hasOnlineSocket(otherUid);
            sendJson(ws, {
              type: 'call:peer-status',
              callId: call.callId,
              peerOnline: otherOnline,
            });
            sendToUser(otherUid, {
              type: 'call:peer-status',
              callId: call.callId,
              peerOnline: true,
            });
            if (call.status === 'active' && call.callerUid === uid) {
              sendJson(ws, {
                type: 'call:accept',
                fromUid: call.calleeUid,
                fromName: call.calleeName,
                fromPhoto: call.calleePhoto,
                callId: call.callId,
                mode: call.mode,
                acceptedAt: call.acceptedAt,
                startedAt: call.startedAt,
              });
            }
          }
        }
        for (const wm of deliveredWatermarks.values()) {
          if (wm.senderUid === uid) {
            sendJson(ws, {
              type: 'chat:delivered',
              conversationId: wm.conversationId,
              fromUid: wm.toUid,
              deliveredAtMs: wm.deliveredAtMs,
            });
          }
        }
        broadcastAdminOverview();
        return;
      }

      const client = clients.get(ws);
      if (!client) return;

      if (type === 'ws:ping') {
        sendJson(ws, { type: 'ws:pong', t: Number(msg.t || Date.now()) });
        return;
      }

      if (bannedUsers.has(client.uid) && type !== 'carrom:ping' && type !== 'room:leave' && type !== 'carrom:leave') {
        sendJson(ws, {
          type: 'moderation:banned',
          reason: bannedUsers.get(client.uid) || 'Your account has been suspended.',
        });
        return;
      }

      if (type === 'room:create') {
        leaveCurrentRoom(client);
        const roomId = `room_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const title = String(msg.title || `${client.displayName}'s Live`).trim().slice(0, 80) || `${client.displayName}'s Live`;
        const modeRaw = String(msg.mode || 'video');
        const mode: 'video' | 'audio' | 'screenshare' =
          modeRaw === 'audio' || modeRaw === 'screenshare' ? modeRaw : 'video';
        const isBoosted = Boolean(msg.isBoosted);
        const isPrivate = Boolean(msg.isPrivate);
        const accessCode = Math.random().toString(36).slice(2, 10);
        const camOn = msg.camOn !== undefined ? Boolean(msg.camOn) : mode === 'video';
        const micOn = msg.micOn !== undefined ? Boolean(msg.micOn) : true;
        const screenSharing = Boolean(msg.screenSharing);
        const audioSharing = Boolean(msg.audioSharing);
        const initialGame = msg.initialGame ? (String(msg.initialGame) as PlatoGameId) : null;

        const room: LiveRoom = {
          id: roomId,
          hostUid: client.uid,
          title,
          mode,
          isBoosted: isPrivate ? false : isBoosted,
          isPrivate,
          accessCode,
          allowedUids: new Set([client.uid]),
          createdAt: Date.now(),
          participants: new Map(),
          chat: [],
          game: null,
          whiteboard: { active: false, startedByUid: null, strokes: [] },
          botTimer: null,
          bannedFromLive: new Map(),
          chatBans: new Map(),
          chatBanTimers: new Map(),
        };

        const hostParticipant: RoomParticipant = {
          uid: client.uid,
          displayName: client.displayName,
          username: client.username,
          photoUrl: client.photoUrl,
          role: 'stage',
          handRaised: false,
          camOn,
          micOn,
          screenSharing,
          audioSharing,
          joinedAt: Date.now(),
        };
        room.participants.set(client.uid, hostParticipant);

        if (initialGame) {
          const validGames: PlatoGameId[] = [
            'carroms',
            'ludo',
            'ocho',
            'chess',
            'checkers',
            'connect4',
            'reversi',
            'seabattle',
            'dots',
            'bankroll',
            'wordguess',
          ];
          if (validGames.includes(initialGame)) {
            const parsedMax = Number(msg.maxPlayers);
            const maxPlayers =
              Number.isInteger(parsedMax) && parsedMax >= 2 && parsedMax <= 8
                ? parsedMax
                : undefined;
            room.game = createPlatoGame(
              initialGame,
              {
                roomId,
                hostUid: client.uid,
                participants: [hostParticipant],
              },
              client.uid,
              undefined,
              maxPlayers
            );
          }
        }

        liveRooms.set(roomId, room);
        client.roomId = roomId;

        sendJson(ws, {
          type: 'room:joined',
          room: serializeRoom(room, true),
          chat: room.chat,
          game: room.game ? serializeGameForUid(room.game, client.uid) : null,
        });
        broadcastRoomsSync();
        pushAdminFeed({
          id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          kind: 'room_lifecycle',
          channelId: room.id,
          channelTitle: room.title,
          isPrivate: room.isPrivate,
          uid: client.uid,
          displayName: client.displayName,
          text: `Started ${room.isPrivate ? 'private' : 'public'} ${room.mode} live room`,
          createdAt: Date.now(),
        });
        broadcastAdminOverview();
        return;
      }

      if (type === 'room:join') {
        const roomId = String(msg.roomId || '');
        const code = String(msg.code || '');
        const room = liveRooms.get(roomId);
        if (!room) {
          sendJson(ws, { type: 'room:error', error: 'This live room has ended.' });
          return;
        }
        if (room.bannedFromLive.has(client.uid)) {
          sendJson(ws, { type: 'room:error', error: 'You are banned from this live room.' });
          return;
        }
        if (room.isPrivate) {
          const isAuthorized =
            client.isAdmin ||
            room.hostUid === client.uid ||
            room.allowedUids.has(client.uid) ||
            room.participants.has(client.uid) ||
            (Boolean(code) && code === room.accessCode);
          if (!isAuthorized) {
            sendJson(ws, {
              type: 'room:error',
              error: 'This live is private. Ask the host for an invite or private link.',
            });
            return;
          }
          room.allowedUids.add(client.uid);
        }
        if (client.roomId && client.roomId !== roomId) {
          leaveCurrentRoom(client);
        }

        // Watchers always join with audio & video OFF by default
        const participant: RoomParticipant = {
          uid: client.uid,
          displayName: client.displayName,
          username: client.username,
          photoUrl: client.photoUrl,
          role: 'watcher',
          handRaised: false,
          camOn: false,
          micOn: false,
          screenSharing: false,
          audioSharing: false,
          joinedAt: Date.now(),
        };
        room.participants.set(client.uid, participant);
        client.roomId = roomId;

        sendJson(ws, {
          type: 'room:joined',
          room: serializeRoom(room, true),
          chat: room.chat,
          game: room.game ? serializeGameForUid(room.game, client.uid) : null,
        });
        broadcastToRoom(
          roomId,
          {
            type: 'room:peer-joined',
            roomId,
            participant,
            room: serializeRoom(room, true),
          },
          client.uid
        );
        broadcastRoomsSync();
        return;
      }

      if (type === 'room:pull-up') {
        const roomId = client.roomId;
        const targetUid = String(msg.targetUid || '');
        if (!roomId || !targetUid) return;
        const room = liveRooms.get(roomId);
        if (!room || room.hostUid !== client.uid) return;
        const target = room.participants.get(targetUid);
        if (!target) return;

        target.role = 'stage';
        target.handRaised = false;
        broadcastToRoom(roomId, {
          type: 'room:state',
          roomId,
          room: serializeRoom(room, true),
        });
        sendToUser(targetUid, {
          type: 'room:pulled-up',
          roomId,
        });
        broadcastRoomsSync();
        return;
      }

      if (type === 'room:move-to-watcher') {
        const roomId = client.roomId;
        const targetUid = String(msg.targetUid || client.uid);
        if (!roomId) return;
        const room = liveRooms.get(roomId);
        if (!room) return;
        if (targetUid !== client.uid && room.hostUid !== client.uid) return;
        if (targetUid === room.hostUid) return;
        const target = room.participants.get(targetUid);
        if (!target) return;

        target.role = 'watcher';
        target.handRaised = false;
        target.camOn = false;
        target.micOn = false;
        target.screenSharing = false;
        target.audioSharing = false;

        broadcastToRoom(roomId, {
          type: 'room:state',
          roomId,
          room: serializeRoom(room, true),
        });
        sendToUser(targetUid, {
          type: 'room:moved-to-watcher',
          roomId,
        });
        broadcastRoomsSync();
        return;
      }

      if (type === 'room:raise-hand') {
        const roomId = client.roomId;
        if (!roomId) return;
        const room = liveRooms.get(roomId);
        const participant = room?.participants.get(client.uid);
        if (!room || !participant || participant.role !== 'watcher') return;

        participant.handRaised = Boolean(msg.raised);
        broadcastToRoom(roomId, {
          type: 'room:state',
          roomId,
          room: serializeRoom(room, true),
        });
        return;
      }

      if (type === 'room:leave') {
        leaveCurrentRoom(client);
        return;
      }

      if (type === 'room:end') {
        const roomId = String(msg.roomId || client.roomId || '');
        const room = liveRooms.get(roomId);
        if (!room || room.hostUid !== client.uid) return;
        clearRoomBotTimer(room);
        clearRoomModerationTimers(room);
        broadcastToRoom(roomId, { type: 'room:ended', roomId });
        for (const c of clients.values()) {
          if (c.roomId === roomId) c.roomId = null;
        }
        liveRooms.delete(roomId);
        broadcastRoomsSync();
        pushAdminFeed({
          id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          kind: 'room_lifecycle',
          channelId: roomId,
          channelTitle: room.title,
          isPrivate: room.isPrivate,
          uid: client.uid,
          displayName: client.displayName,
          text: 'Ended live room',
          createdAt: Date.now(),
        });
        broadcastAdminOverview();
        return;
      }

      if (type === 'room:kick') {
        const roomId = client.roomId;
        const targetUid = String(msg.targetUid || '');
        if (!roomId || !targetUid) return;
        const room = liveRooms.get(roomId);
        if (!room) return;

        if (targetUid === client.uid) {
          leaveCurrentRoom(client);
          return;
        }

        if (room.hostUid !== client.uid) return;
        if (!room.participants.has(targetUid)) return;

        room.participants.delete(targetUid);
        room.allowedUids.delete(targetUid);
        for (const c of clients.values()) {
          if (c.uid === targetUid && c.roomId === roomId) {
            c.roomId = null;
          }
        }
        if (room.game && removePlatoPlayer(room.game, targetUid)) {
          broadcastRoomGame(room);
          scheduleBotMoveIfNeeded(room);
        }
        sendToUser(targetUid, {
          type: 'room:kicked',
          roomId,
          reason: 'You were removed from the live room.',
        });
        broadcastToRoom(roomId, {
          type: 'room:peer-left',
          roomId,
          uid: targetUid,
          room: serializeRoom(room, true),
        });
        broadcastRoomsSync();
        return;
      }

      if (type === 'room:ban') {
        const roomId = client.roomId;
        const targetUid = String(msg.targetUid || '').trim();
        if (!roomId || !targetUid || targetUid === client.uid) return;
        const room = liveRooms.get(roomId);
        if (!room || room.hostUid !== client.uid) return;

        const meta = resolveUserMetaForRoom(room, targetUid, msg);
        room.bannedFromLive.set(targetUid, {
          uid: targetUid,
          displayName: meta.displayName,
          username: meta.username,
          photoUrl: meta.photoUrl,
          bannedAt: Date.now(),
        });

        const wasInRoom = room.participants.has(targetUid);
        room.participants.delete(targetUid);
        room.allowedUids.delete(targetUid);
        for (const c of clients.values()) {
          if (c.uid === targetUid && c.roomId === roomId) {
            c.roomId = null;
          }
        }
        if (room.game && removePlatoPlayer(room.game, targetUid)) {
          broadcastRoomGame(room);
          scheduleBotMoveIfNeeded(room);
        }
        if (wasInRoom) {
          sendToUser(targetUid, {
            type: 'room:kicked',
            roomId,
            reason: `You were banned from "${room.title}".`,
          });
          broadcastToRoom(roomId, {
            type: 'room:peer-left',
            roomId,
            uid: targetUid,
            room: serializeRoom(room, true),
          });
        } else {
          broadcastToRoom(roomId, {
            type: 'room:state',
            roomId,
            room: serializeRoom(room, true),
          });
        }
        broadcastRoomsSync();
        sendJson(ws, {
          type: 'room:notice',
          roomId,
          text: `${meta.displayName} was banned from the live.`,
        });
        return;
      }

      if (type === 'room:unban') {
        const roomId = client.roomId;
        const targetUid = String(msg.targetUid || '').trim();
        if (!roomId || !targetUid) return;
        const room = liveRooms.get(roomId);
        if (!room || room.hostUid !== client.uid) return;

        const existing = room.bannedFromLive.get(targetUid);
        if (!existing) return;
        room.bannedFromLive.delete(targetUid);
        broadcastToRoom(roomId, {
          type: 'room:state',
          roomId,
          room: serializeRoom(room, true),
        });
        sendToUser(targetUid, {
          type: 'room:notice',
          roomId,
          text: `You were unbanned from "${room.title}".`,
        });
        sendJson(ws, {
          type: 'room:notice',
          roomId,
          text: `${existing.displayName} was unbanned from the live.`,
        });
        return;
      }

      if (type === 'room:chat-ban') {
        const roomId = client.roomId;
        const targetUid = String(msg.targetUid || '').trim();
        const mode: '5m' | 'forever' = msg.mode === 'forever' ? 'forever' : '5m';
        if (!roomId || !targetUid || targetUid === client.uid) return;
        const room = liveRooms.get(roomId);
        if (!room || room.hostUid !== client.uid) return;

        const oldTimer = room.chatBanTimers.get(targetUid);
        if (oldTimer) {
          clearTimeout(oldTimer);
          room.chatBanTimers.delete(targetUid);
        }

        const meta = resolveUserMetaForRoom(room, targetUid, msg);
        const bannedAt = Date.now();
        const expiresAt = mode === '5m' ? bannedAt + 5 * 60 * 1000 : null;

        room.chatBans.set(targetUid, {
          uid: targetUid,
          displayName: meta.displayName,
          username: meta.username,
          photoUrl: meta.photoUrl,
          mode,
          bannedAt,
          expiresAt,
        });

        if (mode === '5m') {
          const timer = setTimeout(() => {
            room.chatBanTimers.delete(targetUid);
            if (liveRooms.get(roomId) !== room) return;
            const current = room.chatBans.get(targetUid);
            if (!current || current.bannedAt !== bannedAt) return;
            room.chatBans.delete(targetUid);
            broadcastToRoom(roomId, {
              type: 'room:state',
              roomId,
              room: serializeRoom(room, true),
            });
            sendToUser(targetUid, {
              type: 'room:notice',
              roomId,
              text: `Your 5-minute chat ban in "${room.title}" ended.`,
            });
          }, 5 * 60 * 1000);
          room.chatBanTimers.set(targetUid, timer);
        }

        broadcastToRoom(roomId, {
          type: 'room:state',
          roomId,
          room: serializeRoom(room, true),
        });
        sendToUser(targetUid, {
          type: 'room:notice',
          roomId,
          text:
            mode === 'forever'
              ? `You were banned from chatting forever in "${room.title}".`
              : `You were banned from chatting for 5 minutes in "${room.title}".`,
        });
        sendJson(ws, {
          type: 'room:notice',
          roomId,
          text:
            mode === 'forever'
              ? `${meta.displayName} was banned from chatting forever.`
              : `${meta.displayName} was banned from chatting for 5 minutes.`,
        });
        return;
      }

      if (type === 'room:chat-unban') {
        const roomId = client.roomId;
        const targetUid = String(msg.targetUid || '').trim();
        const modeFilter = msg.mode === '5m' || msg.mode === 'forever' ? msg.mode : null;
        if (!roomId || !targetUid) return;
        const room = liveRooms.get(roomId);
        if (!room || room.hostUid !== client.uid) return;

        pruneExpiredChatBans(room);
        const existing = room.chatBans.get(targetUid);
        if (!existing) return;
        if (modeFilter && existing.mode !== modeFilter) return;

        const timer = room.chatBanTimers.get(targetUid);
        if (timer) {
          clearTimeout(timer);
          room.chatBanTimers.delete(targetUid);
        }
        room.chatBans.delete(targetUid);

        broadcastToRoom(roomId, {
          type: 'room:state',
          roomId,
          room: serializeRoom(room, true),
        });
        sendToUser(targetUid, {
          type: 'room:notice',
          roomId,
          text: `You can now chat again in "${room.title}".`,
        });
        sendJson(ws, {
          type: 'room:notice',
          roomId,
          text: `${existing.displayName}'s chat ban was lifted.`,
        });
        return;
      }

      if (type === 'room:mute-participant') {
        const roomId = client.roomId;
        const targetUid = String(msg.targetUid || '');
        if (!roomId || !targetUid) return;
        const room = liveRooms.get(roomId);
        if (!room || room.hostUid !== client.uid || targetUid === client.uid) return;
        const target = room.participants.get(targetUid);
        if (!target) return;

        const muted = Boolean(msg.muted);
        target.micOn = !muted;
        broadcastToRoom(roomId, {
          type: 'room:state',
          roomId,
          room: serializeRoom(room, true),
        });
        sendToUser(targetUid, {
          type: 'room:host-muted',
          roomId,
          muted,
        });
        broadcastRoomsSync();
        return;
      }

      if (type === 'room:update-title') {
        const roomId = client.roomId;
        if (!roomId) return;
        const room = liveRooms.get(roomId);
        if (!room || room.hostUid !== client.uid) return;
        const nextTitle = String(msg.title || '').trim().slice(0, 80);
        if (!nextTitle) return;

        room.title = nextTitle;
        broadcastToRoom(roomId, {
          type: 'room:state',
          roomId,
          room: serializeRoom(room, true),
        });
        broadcastRoomsSync();
        return;
      }

      if (type === 'room:update-privacy') {
        const roomId = client.roomId;
        if (!roomId) return;
        const room = liveRooms.get(roomId);
        if (!room || room.hostUid !== client.uid) return;

        room.isPrivate = Boolean(msg.isPrivate);
        for (const uid of room.participants.keys()) {
          room.allowedUids.add(uid);
        }
        broadcastToRoom(roomId, {
          type: 'room:state',
          roomId,
          room: serializeRoom(room, true),
        });
        broadcastRoomsSync();
        return;
      }

      if (type === 'room:invite') {
        const roomId = String(msg.roomId || client.roomId || '');
        const toUid = String(msg.toUid || '');
        if (!roomId || !toUid) return;
        const room = liveRooms.get(roomId);
        if (!room) return;
        if (!client.isAdmin && room.hostUid !== client.uid && !room.participants.has(client.uid)) {
          return;
        }

        room.allowedUids.add(toUid);
        sendToUser(toUid, {
          type: 'room:invite',
          roomId: room.id,
          roomTitle: room.title,
          fromUid: client.uid,
          fromName: client.displayName,
          fromPhoto: client.photoUrl,
          isPrivate: room.isPrivate,
          accessCode: room.isPrivate ? room.accessCode : undefined,
        });
        return;
      }

      if (type === 'room:report') {
        const roomId = String(msg.roomId || client.roomId || '');
        const reason = String(msg.reason || 'Inappropriate content').trim().slice(0, 120);
        if (!roomId) return;
        const reportedRoom = liveRooms.get(roomId);
        pushAdminFeed({
          id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          kind: 'report',
          channelId: roomId,
          channelTitle: reportedRoom?.title || 'Live Room',
          isPrivate: reportedRoom?.isPrivate,
          uid: client.uid,
          displayName: client.displayName,
          text: `Reported live room: ${reason}`,
          createdAt: Date.now(),
        });
        sendJson(ws, { type: 'room:reported', roomId });
        return;
      }

      if (type === 'room:media-state') {
        const roomId = client.roomId;
        if (!roomId) return;
        const room = liveRooms.get(roomId);
        const participant = room?.participants.get(client.uid);
        if (!room || !participant) return;

        if (participant.role === 'watcher') {
          participant.camOn = false;
          participant.micOn = false;
          participant.screenSharing = false;
          participant.audioSharing = false;
        } else {
          if (msg.camOn !== undefined) participant.camOn = Boolean(msg.camOn);
          if (msg.micOn !== undefined) participant.micOn = Boolean(msg.micOn);
          if (msg.screenSharing !== undefined) participant.screenSharing = Boolean(msg.screenSharing);
          if (msg.audioSharing !== undefined) participant.audioSharing = Boolean(msg.audioSharing);
        }

        broadcastToRoom(roomId, {
          type: 'room:state',
          roomId,
          room: serializeRoom(room, true),
        });
        broadcastRoomsSync();
        return;
      }

      if (type === 'room:chat') {
        if (mutedChatUsers.has(client.uid)) {
          sendJson(ws, { type: 'room:error', error: 'Your chat has been muted by a moderator.' });
          return;
        }
        const roomId = client.roomId;
        if (!roomId) return;
        const room = liveRooms.get(roomId);
        if (!room) return;
        if (pruneExpiredChatBans(room)) {
          broadcastToRoom(roomId, {
            type: 'room:state',
            roomId,
            room: serializeRoom(room, true),
          });
        }
        const activeChatBan = room.chatBans.get(client.uid);
        if (activeChatBan) {
          if (activeChatBan.mode === 'forever') {
            sendJson(ws, {
              type: 'room:error',
              error: 'You are banned from chatting forever in this live.',
            });
          } else {
            const remSec = Math.max(
              1,
              Math.ceil(((activeChatBan.expiresAt || Date.now()) - Date.now()) / 1000)
            );
            const mins = Math.floor(remSec / 60);
            const secs = remSec % 60;
            sendJson(ws, {
              type: 'room:error',
              error: `You are banned from chatting (${mins}:${String(secs).padStart(2, '0')} remaining).`,
            });
          }
          return;
        }
        const text = String(msg.text || '').trim().slice(0, 300);
        if (!text) return;

        const chatMsg: RoomChatMessage = {
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          uid: client.uid,
          displayName: client.displayName,
          photoUrl: client.photoUrl,
          text,
          createdAt: Date.now(),
        };
        room.chat.push(chatMsg);
        if (room.chat.length > 100) room.chat.shift();

        broadcastToRoom(roomId, {
          type: 'room:chat',
          roomId,
          message: chatMsg,
        });
        pushAdminFeed({
          id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          kind: 'room_chat',
          channelId: roomId,
          channelTitle: room.title,
          isPrivate: room.isPrivate,
          uid: client.uid,
          displayName: client.displayName,
          text,
          createdAt: chatMsg.createdAt,
        });
        return;
      }

      if (type === 'room:reaction') {
        const roomId = client.roomId;
        if (!roomId) return;
        const emoji = String(msg.emoji || '🔥').slice(0, 12);
        broadcastToRoom(roomId, {
          type: 'room:reaction',
          roomId,
          uid: client.uid,
          displayName: client.displayName,
          emoji,
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        });
        return;
      }

      if (type === 'game:start') {
        const roomId = client.roomId;
        if (!roomId) return;
        const room = liveRooms.get(roomId);
        if (!room) return;
        const gameId = String(msg.gameId || '') as PlatoGameId;
        const validGames: PlatoGameId[] = [
          'carroms',
          'ludo',
          'ocho',
          'chess',
          'checkers',
          'connect4',
          'reversi',
          'seabattle',
          'dots',
          'bankroll',
          'wordguess',
        ];
        if (!validGames.includes(gameId)) return;

        const selectedPlayerUids =
          room.hostUid === client.uid && Array.isArray(msg.playerUids)
            ? msg.playerUids.map((u) => String(u)).filter(Boolean)
            : undefined;
        const parsedMax = Number(msg.maxPlayers);
        const maxPlayers =
          Number.isInteger(parsedMax) && parsedMax >= 2 && parsedMax <= 8
            ? parsedMax
            : undefined;

        clearRoomBotTimer(room);
        room.game = createPlatoGame(
          gameId,
          {
            roomId: room.id,
            hostUid: room.hostUid,
            participants: Array.from(room.participants.values()),
          },
          client.uid,
          selectedPlayerUids,
          maxPlayers
        );
        broadcastRoomGame(room);
        broadcastToRoom(roomId, {
          type: 'room:state',
          roomId,
          room: serializeRoom(room, true),
        });
        broadcastRoomsSync();
        scheduleBotMoveIfNeeded(room);
        return;
      }

      if (type === 'game:join-seat') {
        const roomId = client.roomId;
        if (!roomId) return;
        const room = liveRooms.get(roomId);
        const participant = room?.participants.get(client.uid);
        if (!room || !room.game || !participant) return;

        joinPlatoSeat(room.game, participant);
        broadcastRoomGame(room);
        broadcastToRoom(roomId, {
          type: 'room:state',
          roomId,
          room: serializeRoom(room, true),
        });
        broadcastRoomsSync();
        scheduleBotMoveIfNeeded(room);
        return;
      }

      if (type === 'game:assign-player') {
        const roomId = client.roomId;
        const targetUid = String(msg.targetUid || '');
        if (!roomId || !targetUid) return;
        const room = liveRooms.get(roomId);
        if (!room || !room.game || room.hostUid !== client.uid) return;
        const participant = room.participants.get(targetUid);
        if (!participant) return;

        if (assignPlatoPlayer(room.game, participant)) {
          broadcastRoomGame(room);
          broadcastToRoom(roomId, {
            type: 'room:state',
            roomId,
            room: serializeRoom(room, true),
          });
          broadcastRoomsSync();
          scheduleBotMoveIfNeeded(room);
        }
        return;
      }

      if (type === 'game:remove-player') {
        const roomId = client.roomId;
        const targetUid = String(msg.targetUid || '');
        if (!roomId || !targetUid) return;
        const room = liveRooms.get(roomId);
        if (!room || !room.game) return;
        if (room.hostUid !== client.uid && targetUid !== client.uid) return;

        if (removePlatoPlayer(room.game, targetUid)) {
          broadcastRoomGame(room);
          broadcastToRoom(roomId, {
            type: 'room:state',
            roomId,
            room: serializeRoom(room, true),
          });
          broadcastRoomsSync();
          scheduleBotMoveIfNeeded(room);
        }
        return;
      }

      if (type === 'game:add-bot') {
        const roomId = client.roomId;
        if (!roomId) return;
        const room = liveRooms.get(roomId);
        if (!room || !room.game) return;

        const botCount =
          msg.count === 'fill'
            ? room.game.maxPlayers - room.game.players.length
            : Math.max(1, Number(msg.count || 1));

        clearRoomBotTimer(room);
        addPlatoBot(room.game, botCount);
        broadcastRoomGame(room);
        broadcastToRoom(roomId, {
          type: 'room:state',
          roomId,
          room: serializeRoom(room, true),
        });
        broadcastRoomsSync();
        scheduleBotMoveIfNeeded(room);
        return;
      }

      if (type === 'game:set-max-players') {
        const roomId = client.roomId;
        if (!roomId) return;
        const room = liveRooms.get(roomId);
        if (!room || !room.game) return;
        const isSeated = room.game.players.some((p) => p.uid === client.uid);
        if (room.hostUid !== client.uid && !isSeated) return;

        const nextMax = Number(msg.maxPlayers);
        clearRoomBotTimer(room);
        if (setPlatoMaxPlayers(room.game, nextMax)) {
          broadcastRoomGame(room);
          broadcastToRoom(roomId, {
            type: 'room:state',
            roomId,
            room: serializeRoom(room, true),
          });
          broadcastRoomsSync();
        }
        scheduleBotMoveIfNeeded(room);
        return;
      }

      if (type === 'game:begin') {
        const roomId = client.roomId;
        if (!roomId) return;
        const room = liveRooms.get(roomId);
        if (!room || !room.game) return;
        const isSeated = room.game.players.some((p) => p.uid === client.uid);
        if (room.hostUid !== client.uid && !isSeated) return;

        clearRoomBotTimer(room);
        if (startPlatoLobbyGame(room.game)) {
          broadcastRoomGame(room);
          broadcastToRoom(roomId, {
            type: 'room:state',
            roomId,
            room: serializeRoom(room, true),
          });
          broadcastRoomsSync();
          scheduleBotMoveIfNeeded(room);
        }
        return;
      }

      if (type === 'game:action') {
        const roomId = client.roomId;
        if (!roomId) return;
        const room = liveRooms.get(roomId);
        if (!room || !room.game) return;
        const action =
          msg.action && typeof msg.action === 'object'
            ? (msg.action as Record<string, unknown>)
            : {};

        const changed = applyPlatoAction(room.game, client.uid, action);
        if (changed) {
          broadcastRoomGame(room);
          if (room.game.status !== 'playing') {
            broadcastRoomsSync();
          }
          scheduleBotMoveIfNeeded(room);
        }
        return;
      }

      if (type === 'game:reset') {
        const roomId = client.roomId;
        if (!roomId) return;
        const room = liveRooms.get(roomId);
        if (!room || !room.game) return;

        clearRoomBotTimer(room);
        resetPlatoGame(room.game);
        broadcastRoomGame(room);
        broadcastRoomsSync();
        scheduleBotMoveIfNeeded(room);
        return;
      }

      if (type === 'game:close') {
        const roomId = client.roomId;
        if (!roomId) return;
        const room = liveRooms.get(roomId);
        if (!room) return;
        clearRoomBotTimer(room);
        room.game = null;
        broadcastRoomGame(room);
        broadcastToRoom(roomId, {
          type: 'room:state',
          roomId,
          room: serializeRoom(room, true),
        });
        broadcastRoomsSync();
        return;
      }

      if (
        type === 'room:wb-start' ||
        type === 'room:wb-stop' ||
        type === 'room:wb-stroke' ||
        type === 'room:wb-undo' ||
        type === 'room:wb-clear'
      ) {
        const targetRoomId = client.isAdmin && msg.roomId ? String(msg.roomId) : client.roomId;
        if (!targetRoomId) return;
        const room = liveRooms.get(targetRoomId);
        if (!room) return;
        const participant = room.participants.get(client.uid);
        const canDraw =
          client.isAdmin ||
          room.hostUid === client.uid ||
          participant?.role === 'stage';
        if (!canDraw) return;

        if (type === 'room:wb-start') {
          room.whiteboard.active = true;
          room.whiteboard.startedByUid = client.uid;
          broadcastRoomWhiteboard(room);
          broadcastToRoom(room.id, { type: 'room:state', roomId: room.id, room: serializeRoom(room, true) });
          broadcastAdminOverview();
        } else if (type === 'room:wb-stop') {
          room.whiteboard.active = false;
          broadcastRoomWhiteboard(room);
          broadcastToRoom(room.id, { type: 'room:state', roomId: room.id, room: serializeRoom(room, true) });
          broadcastAdminOverview();
        } else if (type === 'room:wb-clear') {
          room.whiteboard.strokes = [];
          broadcastRoomWhiteboard(room);
          broadcastAdminOverview();
        } else if (type === 'room:wb-undo') {
          if (client.isAdmin || room.hostUid === client.uid) {
            if (room.whiteboard.strokes.length > 0) {
              room.whiteboard.strokes.pop();
              broadcastRoomWhiteboard(room);
              broadcastAdminOverview();
            }
          } else {
            const idx = [...room.whiteboard.strokes].reverse().findIndex((s) => s.uid === client.uid);
            if (idx >= 0) {
              const actualIdx = room.whiteboard.strokes.length - 1 - idx;
              room.whiteboard.strokes.splice(actualIdx, 1);
              broadcastRoomWhiteboard(room);
              broadcastAdminOverview();
            }
          }
        } else if (type === 'room:wb-stroke') {
          const rawStroke =
            msg.stroke && typeof msg.stroke === 'object'
              ? (msg.stroke as Record<string, unknown>)
              : msg;
          const stroke = sanitizeWhiteboardStroke(rawStroke, client.uid, client.displayName);
          if (!stroke) return;
          if (!room.whiteboard.active) {
            room.whiteboard.active = true;
            room.whiteboard.startedByUid = client.uid;
            broadcastRoomWhiteboard(room);
          }
          room.whiteboard.strokes.push(stroke);
          if (room.whiteboard.strokes.length > 500) {
            room.whiteboard.strokes.shift();
          }
          broadcastToRoom(room.id, {
            type: 'room:wb-stroke',
            roomId: room.id,
            stroke,
          });
          broadcastAdminOverview();
        }
        return;
      }

      if (type === 'rtc:signal') {
        const toUid = String(msg.toUid || '');
        if (!toUid) return;
        sendToUser(toUid, {
          type: 'rtc:signal',
          fromUid: client.uid,
          fromName: client.displayName,
          fromPhoto: client.photoUrl,
          roomId: msg.roomId || null,
          callId: msg.callId || null,
          signalType: msg.signalType,
          payload: msg.payload,
        });
        return;
      }

      if (type === 'chat:typing') {
        const toUid = String(msg.toUid || '');
        const conversationId = String(msg.conversationId || '');
        if (!toUid || !conversationId) return;
        sendToUser(toUid, {
          type: 'chat:typing',
          fromUid: client.uid,
          conversationId,
          isTyping: Boolean(msg.isTyping),
        });
        return;
      }

      if (type === 'chat:focus') {
        const conversationId = String(msg.conversationId || '').trim();
        const peerUid = String(msg.peerUid || '').trim();
        const active = Boolean(msg.active) && Boolean(conversationId) && Boolean(peerUid);
        const prev = client.activeChat;

        if (active) {
          client.activeChat = { conversationId, peerUid };
        } else {
          client.activeChat = null;
        }

        if (prev && (!active || prev.conversationId !== conversationId)) {
          if (!isUserFocusingChat(client.uid, prev.conversationId)) {
            sendToUser(prev.peerUid, {
              type: 'chat:peer-in-chat',
              conversationId: prev.conversationId,
              fromUid: client.uid,
              inChat: false,
            });
          }
        }

        if (active) {
          sendToUser(peerUid, {
            type: 'chat:peer-in-chat',
            conversationId,
            fromUid: client.uid,
            inChat: true,
          });
        }
        return;
      }

      if (type === 'call:sync') {
        const callId = String(msg.callId || '').trim();
        if (!callId) return;
        const call = activeCalls.get(callId);
        if (!call || (call.callerUid !== client.uid && call.calleeUid !== client.uid)) {
          sendJson(ws, {
            type: 'call:end',
            fromUid: client.uid,
            fromName: client.displayName,
            fromPhoto: client.photoUrl,
            callId,
            mode: 'video',
            reason: 'ended',
          });
          return;
        }
        const otherUid = call.callerUid === client.uid ? call.calleeUid : call.callerUid;
        sendJson(ws, {
          type: 'call:peer-status',
          callId: call.callId,
          peerOnline: hasOnlineSocket(otherUid),
        });
            if (call.status === 'active' && call.callerUid === client.uid) {
          sendJson(ws, {
            type: 'call:accept',
            fromUid: call.calleeUid,
            fromName: call.calleeName,
            fromPhoto: call.calleePhoto,
            callId: call.callId,
            mode: call.mode,
            acceptedAt: call.acceptedAt,
            startedAt: call.startedAt,
          });
        }
        if (call.chat.length > 0) {
          sendJson(ws, {
            type: 'call:chat-sync',
            callId: call.callId,
            messages: call.chat,
          });
        }
        return;
      }

      if (type === 'call:invite' || type === 'call:accept' || type === 'call:decline' || type === 'call:end') {
        const toUid = String(msg.toUid || '');
        const callId = String(msg.callId || '');
        const mode = msg.mode === 'audio' ? 'audio' : 'video';
        if (!toUid || !callId) return;

        if (type === 'call:invite') {
          if (activeCalls.has(callId)) {
            return;
          }
          const calleeSummary = getConnectedUserSummary(toUid);
          const calleeName =
            String(msg.toName || '').trim().slice(0, 60) ||
            calleeSummary?.displayName ||
            'Friend';
          const calleePhoto =
            String(msg.toPhoto || '').slice(0, 350000) ||
            calleeSummary?.photoUrl ||
            '';
          const ringTimer = setTimeout(() => {
            const timedOut = activeCalls.get(callId);
            if (!timedOut || timedOut.status !== 'ringing') return;
            archiveEndedCall(timedOut, 'missed');
            activeCalls.delete(callId);
            sendToUser(timedOut.callerUid, {
              type: 'call:end',
              fromUid: timedOut.calleeUid,
              fromName: timedOut.calleeName,
              fromPhoto: timedOut.calleePhoto,
              callId,
              mode: timedOut.mode,
              reason: 'missed',
            });
            sendToUser(timedOut.calleeUid, {
              type: 'call:end',
              fromUid: timedOut.callerUid,
              fromName: timedOut.callerName,
              fromPhoto: timedOut.callerPhoto,
              callId,
              mode: timedOut.mode,
              reason: 'missed',
            });
            pushAdminFeed({
              id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              kind: 'call_lifecycle',
              channelId: callId,
              channelTitle: `Call: ${timedOut.callerName} ↔ ${timedOut.calleeName}`,
              uid: timedOut.callerUid,
              displayName: timedOut.callerName,
              text: `Missed ${timedOut.mode} call (unanswered)`,
              createdAt: Date.now(),
            });
            broadcastAdminOverview();
          }, 45000);

          activeCalls.set(callId, {
            callId,
            callerUid: client.uid,
            callerName: client.displayName,
            callerPhoto: client.photoUrl,
            calleeUid: toUid,
            calleeName,
            calleePhoto,
            mode,
            status: 'ringing',
            startedAt: Date.now(),
            acceptedAt: null,
            chat: [],
            ringTimer,
          });
          sendJson(ws, {
            type: 'call:peer-status',
            callId,
            peerOnline: hasOnlineSocket(toUid),
          });
          pushAdminFeed({
            id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            kind: 'call_lifecycle',
            channelId: callId,
            channelTitle: `Call: ${client.displayName} ↔ ${calleeName}`,
            uid: client.uid,
            displayName: client.displayName,
            text: `Started ${mode} call with ${calleeName}`,
            createdAt: Date.now(),
          });
          broadcastAdminOverview();

          void sendWebPushToUser(toUid, {
            kind: 'call',
            callId,
            callerUid: client.uid,
            calleeUid: toUid,
            mode,
            title: client.displayName,
            body: `Incoming ${mode === 'video' ? 'video' : 'voice'} call · Tap to answer`,
            icon: client.photoUrl,
            tag: `knect-call-${callId}`,
            renotify: true,
            requireInteraction: true,
            url: `/?call=${encodeURIComponent(callId)}&callAction=open`,
            actions: [
              { action: 'answer', title: 'Answer' },
              { action: 'decline', title: 'Decline' },
            ],
          });
        } else if (type === 'call:accept') {
          const call = activeCalls.get(callId);
          if (call && (call.callerUid === client.uid || call.calleeUid === client.uid)) {
            clearCallRingTimer(call);
            call.status = 'active';
            call.acceptedAt = Date.now();
            if (call.calleeUid === client.uid) {
              call.calleeName = client.displayName;
              call.calleePhoto = client.photoUrl;
            }
            pushAdminFeed({
              id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              kind: 'call_lifecycle',
              channelId: callId,
              channelTitle: `Call: ${call.callerName} ↔ ${call.calleeName}`,
              uid: client.uid,
              displayName: client.displayName,
              text: `Accepted ${call.mode} call`,
              createdAt: Date.now(),
            });
            broadcastAdminOverview();
          }
        } else if (type === 'call:decline' || type === 'call:end') {
          const call = activeCalls.get(callId);
          if (call) {
            clearCallRingTimer(call);
            archiveEndedCall(call, type === 'call:decline' ? 'declined' : 'ended');
            activeCalls.delete(callId);
            pushAdminFeed({
              id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              kind: 'call_lifecycle',
              channelId: callId,
              channelTitle: `Call: ${call.callerName} ↔ ${call.calleeName}`,
              uid: client.uid,
              displayName: client.displayName,
              text: type === 'call:decline' ? 'Declined call' : 'Ended call (temporary chat cleared)',
              createdAt: Date.now(),
            });
            broadcastAdminOverview();
          }
        }

        sendToUser(toUid, {
          type,
          fromUid: client.uid,
          fromName: client.displayName,
          fromPhoto: client.photoUrl,
          callId,
          mode,
          reason: type === 'call:decline' ? 'declined' : 'ended',
        });
        return;
      }

      if (type === 'call:chat') {
        const callId = String(msg.callId || '');
        if (!callId) return;
        if (mutedChatUsers.has(client.uid)) {
          sendJson(ws, {
            type: 'call:error',
            callId,
            error: 'Your chat has been muted by a moderator.',
          });
          return;
        }
        const call = activeCalls.get(callId);
        if (!call || (call.callerUid !== client.uid && call.calleeUid !== client.uid)) {
          return;
        }
        const text = String(msg.text || '').trim().slice(0, 400);
        if (!text) return;

        const now = Date.now();
        const peerUid = call.callerUid === client.uid ? call.calleeUid : call.callerUid;
        const chatMsg: RoomChatMessage = {
          id: `cc_${now}_${Math.random().toString(36).slice(2, 7)}`,
          uid: client.uid,
          displayName: client.displayName,
          photoUrl: client.photoUrl,
          text,
          createdAt: now,
          ...(hasOnlineSocket(peerUid) ? { deliveredAt: now } : {}),
        };
        call.chat.push(chatMsg);
        if (call.chat.length > 120) call.chat.shift();

        sendToUser(call.callerUid, { type: 'call:chat', callId, message: chatMsg });
        sendToUser(call.calleeUid, { type: 'call:chat', callId, message: chatMsg });

        pushAdminFeed({
          id: `ev_${now}_${Math.random().toString(36).slice(2, 6)}`,
          kind: 'call_chat',
          channelId: call.callId,
          channelTitle: `Call: ${call.callerName} ↔ ${call.calleeName}`,
          uid: client.uid,
          displayName: client.displayName,
          text,
          createdAt: chatMsg.createdAt,
        });
        broadcastAdminOverview();
        return;
      }

      if (type === 'call:chat-receipt') {
        const callId = String(msg.callId || '');
        const kind = msg.kind === 'seen' ? 'seen' : 'delivered';
        if (!callId) return;
        const call = activeCalls.get(callId);
        if (!call || (call.callerUid !== client.uid && call.calleeUid !== client.uid)) {
          return;
        }
        const now = Date.now();
        let changed = false;
        for (const m of call.chat) {
          if (m.uid === client.uid) continue;
          if (!m.deliveredAt) {
            m.deliveredAt = now;
            changed = true;
          }
          if (kind === 'seen' && !m.seenAt) {
            m.seenAt = now;
            changed = true;
          }
        }
        if (changed) {
          sendToUser(call.callerUid, {
            type: 'call:chat-receipt',
            callId,
            fromUid: client.uid,
            kind,
            at: now,
          });
          sendToUser(call.calleeUid, {
            type: 'call:chat-receipt',
            callId,
            fromUid: client.uid,
            kind,
            at: now,
          });
          broadcastAdminOverview();
        }
        return;
      }

      if (type === 'call:chat-keep') {
        const callId = String(msg.callId || '');
        const messageId = String(msg.messageId || '');
        const keptMessageId = String(msg.keptMessageId || '').slice(0, 128);
        if (!callId || !messageId) return;
        const call = activeCalls.get(callId);
        if (!call || (call.callerUid !== client.uid && call.calleeUid !== client.uid)) {
          return;
        }
        const target = call.chat.find((m) => m.id === messageId);
        if (!target) return;
        target.keptPermanent = true;
        target.keptByUid = client.uid;
        if (keptMessageId) {
          target.keptMessageId = keptMessageId;
        }
        sendToUser(call.callerUid, {
          type: 'call:chat-kept',
          callId,
          messageId,
          keptByUid: client.uid,
          keptMessageId: target.keptMessageId || '',
        });
        sendToUser(call.calleeUid, {
          type: 'call:chat-kept',
          callId,
          messageId,
          keptByUid: client.uid,
          keptMessageId: target.keptMessageId || '',
        });
        pushAdminFeed({
          id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          kind: 'call_chat',
          channelId: call.callId,
          channelTitle: `Call: ${call.callerName} ↔ ${call.calleeName}`,
          uid: client.uid,
          displayName: client.displayName,
          text: `Kept temporary message permanently: "${target.text.slice(0, 120)}"`,
          createdAt: Date.now(),
        });
        broadcastAdminOverview();
        return;
      }

      // ==========================================
      // Standalone Real-Time Multiplayer Carrom
      // ==========================================
      if (type === 'carrom:ping') {
        sendJson(ws, { type: 'carrom:pong', t: Number(msg.t || Date.now()) });
        return;
      }

      if (type === 'carrom:sync-profile') {
        if (Number.isFinite(Number(msg.mmr))) client.mmr = Number(msg.mmr);
        if (typeof msg.strikerId === 'string') client.strikerId = msg.strikerId.slice(0, 48);
        if (typeof msg.boardId === 'string') client.boardId = msg.boardId.slice(0, 48);
        return;
      }

      const identity = {
        uid: client.uid,
        displayName: client.displayName,
        username: client.username,
        photoUrl: client.photoUrl,
        mmr: client.mmr,
        strikerId: client.strikerId,
        boardId: client.boardId,
      };

      if (type === 'carrom:practice') {
        carromArena.startPractice(identity, {
          difficulty: msg.difficulty === 'easy' || msg.difficulty === 'hard' ? msg.difficulty : 'medium',
          ruleset: msg.ruleset === 'casual' ? 'casual' : 'official',
          maxPlayers: msg.maxPlayers === 4 ? 4 : 2,
        });
        return;
      }

      if (type === 'carrom:create-room') {
        carromArena.createPrivateOrDoublesRoom(identity, {
          mode:
            msg.mode === 'doubles' || msg.mode === 'friends' || msg.mode === 'private'
              ? msg.mode
              : 'private',
          ruleset: msg.ruleset === 'casual' ? 'casual' : 'official',
          maxPlayers: msg.maxPlayers === 4 ? 4 : 2,
          difficulty: msg.difficulty === 'easy' || msg.difficulty === 'hard' ? msg.difficulty : 'medium',
        });
        return;
      }

      if (type === 'carrom:join-code') {
        carromArena.joinByCode(identity, String(msg.code || ''));
        return;
      }

      if (type === 'carrom:join-match') {
        carromArena.joinMatch(identity, String(msg.matchId || ''));
        return;
      }

      if (type === 'carrom:spectate') {
        carromArena.spectateMatch(identity, String(msg.matchId || ''));
        return;
      }

      if (type === 'carrom:ready') {
        carromArena.toggleReady(client.uid, msg.ready !== undefined ? Boolean(msg.ready) : undefined);
        return;
      }

      if (type === 'carrom:add-bot') {
        carromArena.addBotToLobby(client.uid);
        return;
      }

      if (type === 'carrom:start-lobby') {
        carromArena.startLobbyMatch(client.uid);
        return;
      }

      if (type === 'carrom:queue-join') {
        carromArena.enqueueQuickMatch(identity, {
          ruleset: msg.ruleset === 'casual' ? 'casual' : 'official',
          maxPlayers: msg.maxPlayers === 4 ? 4 : 2,
        });
        return;
      }

      if (type === 'carrom:queue-leave') {
        carromArena.leaveQueue(client.uid);
        return;
      }

      if (type === 'carrom:queue-fill-bot') {
        carromArena.startQueueWithBot(client.uid);
        return;
      }

      if (type === 'carrom:invite') {
        const toUid = String(msg.toUid || '');
        if (!toUid) return;
        carromArena.sendFriendInvite(identity, toUid, {
          ruleset: msg.ruleset === 'casual' ? 'casual' : 'official',
          maxPlayers: msg.maxPlayers === 4 ? 4 : 2,
        });
        return;
      }

      if (type === 'carrom:shoot') {
        carromArena.shoot(client.uid, {
          strikerX: Number(msg.strikerX),
          vx: Number(msg.vx),
          vy: Number(msg.vy),
        });
        return;
      }

      if (type === 'carrom:chat') {
        if (mutedChatUsers.has(client.uid)) {
          sendJson(ws, { type: 'carrom:error', error: 'Your chat has been muted by a moderator.' });
          return;
        }
        carromArena.addChatMessage(client.uid, String(msg.text || ''));
        return;
      }

      if (type === 'carrom:reaction') {
        carromArena.sendReaction(client.uid, String(msg.emoji || ''));
        return;
      }

      if (type === 'carrom:rematch') {
        carromArena.voteRematch(client.uid);
        return;
      }

      if (type === 'carrom:forfeit') {
        carromArena.forfeitMatch(client.uid);
        return;
      }

      if (type === 'carrom:leave') {
        carromArena.leaveMatch(client.uid);
        return;
      }

      if (type === 'carrom:list-tables') {
        sendJson(ws, { type: 'carrom:tables', tables: carromArena.getPublicTables() });
        return;
      }

      // ==========================================
      // Standalone Plato Games (Solo / Bot / Invite)
      // ==========================================
      if (type === 'pGame:create') {
        const gameId = String(msg.gameId || '') as PlatoGameId;
        if (!VALID_PLATO_GAMES.includes(gameId)) {
          sendJson(ws, { type: 'pGame:error', error: 'Unknown game selected.' });
          return;
        }
        leaveCurrentStandaloneGame(client);

        const sessionId = `pg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        let code = generateStandaloneCode();
        while (Array.from(standaloneGames.values()).some((s) => s.code === code)) {
          code = generateStandaloneCode();
        }

        const participant: RoomParticipant = {
          uid: client.uid,
          displayName: client.displayName,
          username: client.username,
          photoUrl: client.photoUrl,
          role: 'stage',
          handRaised: false,
          camOn: false,
          micOn: false,
          screenSharing: false,
          audioSharing: false,
          joinedAt: Date.now(),
        };

        const parsedMax = Number(msg.maxPlayers);
        const maxPlayers =
          Number.isInteger(parsedMax) && parsedMax >= 2 && parsedMax <= 8 ? parsedMax : undefined;

        const game = createPlatoGame(
          gameId,
          {
            roomId: sessionId,
            hostUid: client.uid,
            participants: [participant],
          },
          client.uid,
          [client.uid],
          maxPlayers
        );

        if (msg.vsBot) {
          const seatsNeeded = Math.max(1, game.maxPlayers - game.players.length);
          addPlatoBot(game, gameId === 'ocho' || gameId === 'ludo' || gameId === 'dots' || gameId === 'bankroll' ? Math.min(3, seatsNeeded) : seatsNeeded);
          if (game.status === 'lobby') {
            startPlatoLobbyGame(game);
          }
        }

        const session: StandaloneGameSession = {
          id: sessionId,
          code,
          hostUid: client.uid,
          createdAt: Date.now(),
          participants: new Map([[client.uid, participant]]),
          chat: [],
          game,
          botTimer: null,
        };
        standaloneGames.set(sessionId, session);
        client.standaloneGameId = sessionId;

        sendJson(ws, {
          type: 'pGame:joined',
          session: serializeStandaloneSessionForUid(session, client.uid),
          chat: session.chat,
        });
        scheduleStandaloneBotMoveIfNeeded(session);
        return;
      }

      if (type === 'pGame:join') {
        const targetId = String(msg.sessionId || '').trim();
        const targetCode = String(msg.code || '').trim().toUpperCase();
        const session =
          (targetId ? standaloneGames.get(targetId) : undefined) ||
          (targetCode
            ? Array.from(standaloneGames.values()).find((s) => s.code === targetCode)
            : undefined);

        if (!session) {
          sendJson(ws, {
            type: 'pGame:error',
            error: 'Game table was not found or has already ended.',
          });
          return;
        }

        if (client.standaloneGameId && client.standaloneGameId !== session.id) {
          leaveCurrentStandaloneGame(client);
        }

        const participant: RoomParticipant = {
          uid: client.uid,
          displayName: client.displayName,
          username: client.username,
          photoUrl: client.photoUrl,
          role: 'stage',
          handRaised: false,
          camOn: false,
          micOn: false,
          screenSharing: false,
          audioSharing: false,
          joinedAt: Date.now(),
        };
        session.participants.set(client.uid, participant);
        client.standaloneGameId = session.id;

        if (!session.game.players.some((p) => p.uid === client.uid)) {
          joinPlatoSeat(session.game, participant);
        }

        sendJson(ws, {
          type: 'pGame:joined',
          session: serializeStandaloneSessionForUid(session, client.uid),
          chat: session.chat,
        });
        broadcastStandaloneGame(session);
        scheduleStandaloneBotMoveIfNeeded(session);
        return;
      }

      if (type === 'pGame:invite') {
        const toUid = String(msg.toUid || '').trim();
        const sessionId = String(msg.sessionId || client.standaloneGameId || '');
        const session = standaloneGames.get(sessionId);
        if (!toUid || !session) return;

        sendToUser(toUid, {
          type: 'pGame:invite',
          invite: {
            sessionId: session.id,
            code: session.code,
            gameId: session.game.gameId,
            fromUid: client.uid,
            fromName: client.displayName,
            fromPhoto: client.photoUrl,
          },
        });
        return;
      }

      if (type === 'pGame:switch-game') {
        const sessionId = client.standaloneGameId;
        if (!sessionId) return;
        const session = standaloneGames.get(sessionId);
        if (!session) return;
        const gameId = String(msg.gameId || '') as PlatoGameId;
        if (!VALID_PLATO_GAMES.includes(gameId)) return;

        const parsedMax = Number(msg.maxPlayers);
        const maxPlayers =
          Number.isInteger(parsedMax) && parsedMax >= 2 && parsedMax <= 8 ? parsedMax : undefined;

        clearStandaloneBotTimer(session);
        session.game = createPlatoGame(
          gameId,
          {
            roomId: session.id,
            hostUid: session.hostUid,
            participants: Array.from(session.participants.values()),
          },
          client.uid,
          undefined,
          maxPlayers
        );
        broadcastStandaloneGame(session);
        scheduleStandaloneBotMoveIfNeeded(session);
        return;
      }

      if (type === 'pGame:join-seat') {
        const sessionId = client.standaloneGameId;
        if (!sessionId) return;
        const session = standaloneGames.get(sessionId);
        const participant = session?.participants.get(client.uid);
        if (!session || !participant) return;

        joinPlatoSeat(session.game, participant);
        broadcastStandaloneGame(session);
        scheduleStandaloneBotMoveIfNeeded(session);
        return;
      }

      if (type === 'pGame:assign-player') {
        const sessionId = client.standaloneGameId;
        const targetUid = String(msg.targetUid || '');
        if (!sessionId || !targetUid) return;
        const session = standaloneGames.get(sessionId);
        if (!session || session.hostUid !== client.uid) return;
        const participant = session.participants.get(targetUid);
        if (!participant) return;

        if (assignPlatoPlayer(session.game, participant)) {
          broadcastStandaloneGame(session);
          scheduleStandaloneBotMoveIfNeeded(session);
        }
        return;
      }

      if (type === 'pGame:remove-player') {
        const sessionId = client.standaloneGameId;
        const targetUid = String(msg.targetUid || '');
        if (!sessionId || !targetUid) return;
        const session = standaloneGames.get(sessionId);
        if (!session) return;
        if (session.hostUid !== client.uid && targetUid !== client.uid) return;

        if (removePlatoPlayer(session.game, targetUid)) {
          broadcastStandaloneGame(session);
          scheduleStandaloneBotMoveIfNeeded(session);
        }
        return;
      }

      if (type === 'pGame:add-bot') {
        const sessionId = client.standaloneGameId;
        if (!sessionId) return;
        const session = standaloneGames.get(sessionId);
        if (!session) return;

        const botCount =
          msg.count === 'fill'
            ? session.game.maxPlayers - session.game.players.length
            : Math.max(1, Number(msg.count || 1));

        clearStandaloneBotTimer(session);
        addPlatoBot(session.game, botCount);
        broadcastStandaloneGame(session);
        scheduleStandaloneBotMoveIfNeeded(session);
        return;
      }

      if (type === 'pGame:set-max-players') {
        const sessionId = client.standaloneGameId;
        if (!sessionId) return;
        const session = standaloneGames.get(sessionId);
        if (!session) return;
        const isSeated = session.game.players.some((p) => p.uid === client.uid);
        if (session.hostUid !== client.uid && !isSeated) return;

        const nextMax = Number(msg.maxPlayers);
        clearStandaloneBotTimer(session);
        if (setPlatoMaxPlayers(session.game, nextMax)) {
          broadcastStandaloneGame(session);
        }
        scheduleStandaloneBotMoveIfNeeded(session);
        return;
      }

      if (type === 'pGame:begin') {
        const sessionId = client.standaloneGameId;
        if (!sessionId) return;
        const session = standaloneGames.get(sessionId);
        if (!session) return;
        const isSeated = session.game.players.some((p) => p.uid === client.uid);
        if (session.hostUid !== client.uid && !isSeated) return;

        clearStandaloneBotTimer(session);
        if (startPlatoLobbyGame(session.game)) {
          broadcastStandaloneGame(session);
          scheduleStandaloneBotMoveIfNeeded(session);
        }
        return;
      }

      if (type === 'pGame:action') {
        const sessionId = client.standaloneGameId;
        if (!sessionId) return;
        const session = standaloneGames.get(sessionId);
        if (!session) return;
        const action =
          msg.action && typeof msg.action === 'object'
            ? (msg.action as Record<string, unknown>)
            : {};

        if (applyPlatoAction(session.game, client.uid, action)) {
          broadcastStandaloneGame(session);
          scheduleStandaloneBotMoveIfNeeded(session);
        }
        return;
      }

      if (type === 'pGame:reset') {
        const sessionId = client.standaloneGameId;
        if (!sessionId) return;
        const session = standaloneGames.get(sessionId);
        if (!session) return;

        clearStandaloneBotTimer(session);
        resetPlatoGame(session.game);
        broadcastStandaloneGame(session);
        scheduleStandaloneBotMoveIfNeeded(session);
        return;
      }

      if (type === 'pGame:chat') {
        if (mutedChatUsers.has(client.uid)) {
          sendJson(ws, { type: 'pGame:error', error: 'Your chat has been muted by a moderator.' });
          return;
        }
        const sessionId = client.standaloneGameId;
        if (!sessionId) return;
        const session = standaloneGames.get(sessionId);
        if (!session) return;
        const text = String(msg.text || '').trim().slice(0, 300);
        if (!text) return;

        const chatMsg: RoomChatMessage = {
          id: `pgc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          uid: client.uid,
          displayName: client.displayName,
          photoUrl: client.photoUrl,
          text,
          createdAt: Date.now(),
        };
        session.chat.push(chatMsg);
        if (session.chat.length > 100) session.chat.shift();

        broadcastToStandaloneGame(session, {
          type: 'pGame:chat',
          sessionId: session.id,
          message: chatMsg,
        });
        pushAdminFeed({
          id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          kind: 'carrom_chat',
          channelId: session.id,
          channelTitle: `Game (${session.game.gameId}) #${session.code}`,
          uid: client.uid,
          displayName: client.displayName,
          text,
          createdAt: chatMsg.createdAt,
        });
        return;
      }

      if (type === 'pGame:leave') {
        leaveCurrentStandaloneGame(client);
        return;
      }

      if (type === 'admin:subscribe') {
        const token = String(msg.idToken || '');
        void verifyFirebaseUserToken(token).then(async (decoded) => {
          if (decoded && (await isAuthorizedAdmin(decoded, token))) {
            client.isAdmin = true;
            sendJson(ws, { type: 'admin:overview', overview: buildAdminOverview() });
          } else {
            sendJson(ws, { type: 'admin:error', error: 'Moderator privileges required.' });
          }
        });
        return;
      }

      if (type === 'admin:unsubscribe') {
        client.isAdmin = false;
        return;
      }
      } catch (err) {
        console.error('[WS message error]', err);
      }
    });

    ws.on('close', () => {
      disconnectClientSocket(ws);
    });
  });

  let viteServer: { close: () => Promise<void> } | null = null;
  if (process.env.NODE_ENV !== 'production') {
    app.get('/manifest.webmanifest', (_req, res) => {
      res.type('application/manifest+json').send(
        JSON.stringify({
          id: '/',
          name: 'Knect — Meet People, Chat & Go Live',
          short_name: 'Knect',
          description:
            'Social discovery, photo reactions, real-time messaging, and live multi-user video, audio, and screen-sharing rooms.',
          theme_color: '#0B0C10',
          background_color: '#0B0C10',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        })
      );
    });

    app.get('/@vite-plugin-pwa/pwa-entry-point-loaded', (_req, res) => {
      res
        .type('application/javascript')
        .setHeader('Cache-Control', 'no-store')
        .send('export default function registerDevSW() {}\n');
    });

    const devSwScript = [
      "importScripts('/knect-sw-push.js');",
      "self.addEventListener('install', () => self.skipWaiting());",
      "self.addEventListener('activate', (e) => e.waitUntil((async () => {",
      "  const keys = await caches.keys();",
      "  await Promise.all(keys.map((k) => caches.delete(k)));",
      "  await self.clients.claim();",
      "})()));",
      "self.addEventListener('fetch', () => {});",
    ].join('\n');

    app.get('/sw.js', (_req, res) => {
      res
        .type('application/javascript')
        .setHeader('Cache-Control', 'no-store')
        .send(devSwScript);
    });

    app.get('/dev-sw.js', (_req, res) => {
      res
        .type('application/javascript')
        .setHeader('Cache-Control', 'no-store')
        .send(devSwScript);
    });

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server },
        hmr: process.env.DISABLE_HMR !== 'true',
        watch: process.env.DISABLE_HMR === 'true' ? null : {},
        allowedHosts: true,
      },
      appType: 'spa',
    });
    viteServer = vite;
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Shutting down Knect server (${signal})...`);
    clearInterval(presenceHeartbeatTimer);
    for (const uid of userSockets.keys()) {
      recordUserLastSeen(uid, Date.now());
    }
    flushLastSeenSync();
    carromArena.destroy();
    for (const room of liveRooms.values()) {
      clearRoomBotTimer(room);
    }
    for (const client of clients.values()) {
      try {
        client.ws.terminate();
      } catch {
        // ignore
      }
    }
    wss.close(() => {});
    Promise.resolve(viteServer?.close()).finally(() => {
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 1500).unref();
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Knect server listening on http://0.0.0.0:${PORT}`);
  });
}

process.on('unhandledRejection', (reason) => {
  console.error('[Unhandled Rejection]', reason);
});

process.on('uncaughtException', (err) => {
  console.error('[Uncaught Exception]', err);
});

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
