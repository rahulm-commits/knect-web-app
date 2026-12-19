import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AdminFeedEvent,
  AdminOverviewPayload,
  CarromDifficulty,
  CarromInvite,
  CarromMatchState,
  CarromMode,
  CarromRuleset,
  CarromTableSummary,
  FloatingReaction,
  IncomingCallInfo,
  LiveRoomInfo,
  LiveRoomInvite,
  LiveWhiteboardState,
  PlatoGameId,
  PlatoGameState,
  PublicProfile,
  RoomChatMessage,
  RtcSignalMessage,
  StandaloneGameInvite,
  StandaloneGameSessionInfo,
  WhiteboardStroke,
} from '../types';

interface SocketCallbacks {
  getIdToken?: () => Promise<string | null>;
  onPeerJoined?: (roomId: string, participantUid: string) => void;
  onPeerLeft?: (roomId: string, participantUid: string) => void;
  onRtcSignal?: (signal: RtcSignalMessage) => void;
  onPulledUp?: (roomId: string) => void;
  onMovedToWatcher?: (roomId: string) => void;
  onHostMuted?: (roomId: string, muted: boolean) => void;
  onKickedFromRoom?: (roomId: string, reason: string) => void;
  onRoomNotice?: (roomId: string, text: string) => void;
  onRoomInvite?: (invite: LiveRoomInvite) => void;
  onCarromInvite?: (invite: CarromInvite) => void;
  onStandaloneGameInvite?: (invite: StandaloneGameInvite) => void;
  onCallInvite?: (invite: IncomingCallInfo) => void;
  onCallAccepted?: (fromUid: string, callId: string, acceptedAt?: number) => void;
  onCallDeclined?: (fromUid: string, callId: string) => void;
  onCallEnded?: (fromUid: string, callId: string, reason?: string) => void;
  onCallPeerStatus?: (callId: string, peerOnline: boolean) => void;
  onRoomEnded?: (roomId: string) => void;
}

export function useSocket(profile: PublicProfile | null, callbacks: SocketCallbacks) {
  const wsRef = useRef<WebSocket | null>(null);
  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;

  const [connected, setConnected] = useState(false);
  const [onlineUids, setOnlineUids] = useState<string[]>([]);
  const [lastSeenByUid, setLastSeenByUid] = useState<Record<string, number>>({});
  const [liveRooms, setLiveRooms] = useState<LiveRoomInfo[]>([]);
  const [activeRoom, setActiveRoom] = useState<LiveRoomInfo | null>(null);
  const [roomChat, setRoomChat] = useState<RoomChatMessage[]>([]);
  const [roomGame, setRoomGame] = useState<PlatoGameState | null>(null);
  const [floatingReactions, setFloatingReactions] = useState<FloatingReaction[]>([]);
  const [roomError, setRoomError] = useState<string | null>(null);

  // Moderation & Admin oversight state
  const [moderationBanNotice, setModerationBanNotice] = useState<string | null>(null);
  const [adminOverview, setAdminOverview] = useState<AdminOverviewPayload | null>(null);
  const [adminError, setAdminError] = useState<string | null>(null);

  // Standalone Carrom Arena state
  const [carromMatch, setCarromMatch] = useState<CarromMatchState | null>(null);
  const [carromTables, setCarromTables] = useState<CarromTableSummary[]>([]);
  const [carromQueueState, setCarromQueueState] = useState<{
    queued: boolean;
    ruleset?: CarromRuleset;
    maxPlayers?: 2 | 4;
  }>({ queued: false });
  const [carromError, setCarromError] = useState<string | null>(null);
  const [carromReactions, setCarromReactions] = useState<FloatingReaction[]>([]);
  const [carromPingMs, setCarromPingMs] = useState<number | null>(null);
  const [wsPingMs, setWsPingMs] = useState<number | null>(null);

  // Standalone Plato Games (Solo / Bot / Invite — outside Live)
  const [standaloneGame, setStandaloneGame] = useState<StandaloneGameSessionInfo | null>(null);
  const [standaloneGameChat, setStandaloneGameChat] = useState<RoomChatMessage[]>([]);
  const [standaloneGameError, setStandaloneGameError] = useState<string | null>(null);

  // Direct message typing status (conversationId -> senderUid)
  const [typingByConvo, setTypingByConvo] = useState<Record<string, string>>({});
  const typingTimeoutsRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  // Peer actively viewing the chat thread (conversationId -> peerUid)
  const [inChatByConvo, setInChatByConvo] = useState<Record<string, string>>({});
  // Real-time delivery watermarks per conversationId (ms timestamp)
  const [deliveredByConvo, setDeliveredByConvo] = useState<Record<string, number>>({});

  // Temporary in-call chat state (clears completely when call ends)
  const [callChatState, setCallChatState] = useState<{
    callId: string | null;
    messages: RoomChatMessage[];
  }>({ callId: null, messages: [] });
  const [callError, setCallError] = useState<string | null>(null);

  useEffect(() => {
    if (!profile) return;

    let cancelled = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;

    const connect = () => {
      if (cancelled) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${protocol}//${window.location.host}/ws`;
      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = async () => {
        if (cancelled) return;
        const idToken = await Promise.resolve(callbacksRef.current.getIdToken?.()).catch(() => null);
        if (cancelled || ws.readyState !== WebSocket.OPEN) return;
        setConnected(true);
        ws.send(
          JSON.stringify({
            type: 'auth:hello',
            uid: profile.uid,
            displayName: profile.displayName,
            username: profile.username,
            photoUrl: profile.photoUrl,
            idToken: idToken || undefined,
          })
        );
        ws.send(JSON.stringify({ type: 'carrom:ping', t: Date.now() }));
        ws.send(JSON.stringify({ type: 'ws:ping', t: Date.now() }));
        if (pingTimer) clearInterval(pingTimer);
        pingTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            const now = Date.now();
            ws.send(JSON.stringify({ type: 'carrom:ping', t: now }));
            ws.send(JSON.stringify({ type: 'ws:ping', t: now }));
          }
        }, 4500);
      };

      ws.onmessage = (event) => {
        let data: Record<string, unknown>;
        try {
          data = JSON.parse(String(event.data));
        } catch {
          return;
        }
        const type = String(data.type || '');

        if (type === 'carrom:pong') {
          const sentAt = Number(data.t || 0);
          if (sentAt > 0) {
            const rtt = Math.max(1, Math.min(999, Date.now() - sentAt));
            setCarromPingMs(rtt);
            setWsPingMs(rtt);
          }
        } else if (type === 'ws:pong') {
          const sentAt = Number(data.t || 0);
          if (sentAt > 0) {
            setWsPingMs(Math.max(1, Math.min(999, Date.now() - sentAt)));
          }
        } else if (type === 'carrom:state') {
          setCarromError(null);
          setCarromMatch((data.match as CarromMatchState | null) || null);
        } else if (type === 'carrom:tables') {
          setCarromTables(Array.isArray(data.tables) ? (data.tables as CarromTableSummary[]) : []);
        } else if (type === 'carrom:queue-status') {
          setCarromQueueState({
            queued: Boolean(data.queued),
            ruleset: data.ruleset === 'casual' ? 'casual' : 'official',
            maxPlayers: data.maxPlayers === 4 ? 4 : 2,
          });
        } else if (type === 'carrom:error') {
          setCarromError(String(data.error || 'Carrom table error'));
        } else if (type === 'carrom:invite') {
          const inv = data.invite as CarromInvite | undefined;
          if (inv) callbacksRef.current.onCarromInvite?.(inv);
        } else if (type === 'carrom:reaction') {
          const reaction: FloatingReaction = {
            id: String(data.id),
            uid: String(data.uid),
            displayName: String(data.displayName),
            emoji: String(data.emoji),
          };
          setCarromReactions((prev) => [...prev.slice(-14), reaction]);
          setTimeout(() => {
            setCarromReactions((prev) => prev.filter((r) => r.id !== reaction.id));
          }, 2300);
        } else if (type === 'presence:sync') {
          setOnlineUids(Array.isArray(data.onlineUids) ? (data.onlineUids as string[]) : []);
          if (data.lastSeenByUid && typeof data.lastSeenByUid === 'object') {
            setLastSeenByUid(data.lastSeenByUid as Record<string, number>);
          }
        } else if (type === 'rooms:sync') {
          setLiveRooms(Array.isArray(data.rooms) ? (data.rooms as LiveRoomInfo[]) : []);
        } else if (type === 'room:joined') {
          setRoomError(null);
          setActiveRoom(data.room as LiveRoomInfo);
          setRoomChat(Array.isArray(data.chat) ? (data.chat as RoomChatMessage[]) : []);
          setRoomGame((data.game as PlatoGameState | null) || null);
        } else if (type === 'room:state') {
          setActiveRoom(data.room as LiveRoomInfo);
        } else if (type === 'room:wb-state') {
          const rid = String(data.roomId || '');
          const wb = data.whiteboard as LiveWhiteboardState | undefined;
          if (rid && wb) {
            setActiveRoom((prev) => (prev && prev.id === rid ? { ...prev, whiteboard: wb } : prev));
          }
        } else if (type === 'room:wb-stroke') {
          const rid = String(data.roomId || '');
          const stroke = data.stroke as WhiteboardStroke | undefined;
          if (rid && stroke) {
            setActiveRoom((prev) => {
              if (!prev || prev.id !== rid) return prev;
              const existing = prev.whiteboard?.strokes || [];
              if (existing.some((s) => s.id === stroke.id)) return prev;
              return {
                ...prev,
                whiteboard: {
                  active: true,
                  startedByUid: prev.whiteboard?.startedByUid || stroke.uid,
                  strokes: [...existing.slice(-499), stroke],
                },
              };
            });
          }
        } else if (type === 'game:state') {
          setRoomGame((data.game as PlatoGameState | null) || null);
        } else if (type === 'room:peer-joined') {
          const room = data.room as LiveRoomInfo;
          const participant = data.participant as { uid: string };
          setActiveRoom(room);
          callbacksRef.current.onPeerJoined?.(room.id, participant.uid);
        } else if (type === 'room:peer-left') {
          const room = data.room as LiveRoomInfo;
          const uid = String(data.uid || '');
          setActiveRoom(room);
          callbacksRef.current.onPeerLeft?.(room.id, uid);
        } else if (type === 'room:pulled-up') {
          callbacksRef.current.onPulledUp?.(String(data.roomId || ''));
        } else if (type === 'room:moved-to-watcher') {
          callbacksRef.current.onMovedToWatcher?.(String(data.roomId || ''));
        } else if (type === 'room:host-muted') {
          callbacksRef.current.onHostMuted?.(String(data.roomId || ''), Boolean(data.muted));
        } else if (type === 'room:kicked') {
          const roomId = String(data.roomId || '');
          setActiveRoom(null);
          setRoomChat([]);
          setRoomGame(null);
          callbacksRef.current.onKickedFromRoom?.(
            roomId,
            String(data.reason || 'Removed from live room.')
          );
        } else if (type === 'room:invite') {
          callbacksRef.current.onRoomInvite?.({
            roomId: String(data.roomId || ''),
            roomTitle: String(data.roomTitle || 'Live Room'),
            fromUid: String(data.fromUid || ''),
            fromName: String(data.fromName || 'Friend'),
            fromPhoto: String(data.fromPhoto || ''),
            isPrivate: Boolean(data.isPrivate),
            accessCode: data.accessCode ? String(data.accessCode) : undefined,
          });
        } else if (type === 'room:ended') {
          const roomId = String(data.roomId || '');
          setActiveRoom(null);
          setRoomChat([]);
          setRoomGame(null);
          callbacksRef.current.onRoomEnded?.(roomId);
        } else if (type === 'room:error') {
          setRoomError(String(data.error || 'Could not join live room'));
        } else if (type === 'room:notice') {
          callbacksRef.current.onRoomNotice?.(
            String(data.roomId || ''),
            String(data.text || '')
          );
        } else if (type === 'room:chat') {
          const msg = data.message as RoomChatMessage;
          setRoomChat((prev) => {
            if (prev.some((m) => m.id === msg.id)) return prev;
            return [...prev.slice(-99), msg];
          });
        } else if (type === 'room:reaction') {
          const reaction: FloatingReaction = {
            id: String(data.id),
            uid: String(data.uid),
            displayName: String(data.displayName),
            emoji: String(data.emoji),
          };
          setFloatingReactions((prev) => [...prev.slice(-16), reaction]);
          setTimeout(() => {
            setFloatingReactions((prev) => prev.filter((r) => r.id !== reaction.id));
          }, 2300);
        } else if (type === 'rtc:signal') {
          callbacksRef.current.onRtcSignal?.({
            fromUid: String(data.fromUid),
            fromName: String(data.fromName || ''),
            fromPhoto: String(data.fromPhoto || ''),
            roomId: data.roomId ? String(data.roomId) : null,
            callId: data.callId ? String(data.callId) : null,
            signalType: data.signalType as 'offer' | 'answer' | 'ice' | 'ready' | 'media-state',
            payload: data.payload,
          });
        } else if (type === 'chat:typing') {
          const conversationId = String(data.conversationId || '');
          const fromUid = String(data.fromUid || '');
          const isTyping = Boolean(data.isTyping);
          if (conversationId && fromUid) {
            if (typingTimeoutsRef.current[conversationId]) {
              clearTimeout(typingTimeoutsRef.current[conversationId]);
              delete typingTimeoutsRef.current[conversationId];
            }
            if (isTyping) {
              setTypingByConvo((prev) =>
                prev[conversationId] === fromUid ? prev : { ...prev, [conversationId]: fromUid }
              );
              typingTimeoutsRef.current[conversationId] = setTimeout(() => {
                setTypingByConvo((prev) => {
                  if (!(conversationId in prev)) return prev;
                  const next = { ...prev };
                  delete next[conversationId];
                  return next;
                });
                delete typingTimeoutsRef.current[conversationId];
              }, 3500);
            } else {
              setTypingByConvo((prev) => {
                if (!(conversationId in prev)) return prev;
                const next = { ...prev };
                delete next[conversationId];
                return next;
              });
            }
          }
        } else if (type === 'chat:peer-in-chat') {
          const conversationId = String(data.conversationId || '');
          const fromUid = String(data.fromUid || '');
          const inChat = Boolean(data.inChat);
          if (conversationId && fromUid) {
            setInChatByConvo((prev) => {
              if (inChat) {
                if (prev[conversationId] === fromUid) return prev;
                return { ...prev, [conversationId]: fromUid };
              }
              if (!(conversationId in prev)) return prev;
              const next = { ...prev };
              delete next[conversationId];
              return next;
            });
          }
        } else if (type === 'chat:delivered') {
          const conversationId = String(data.conversationId || '');
          const deliveredAtMs = Number(data.deliveredAtMs || Date.now());
          if (conversationId && Number.isFinite(deliveredAtMs)) {
            setDeliveredByConvo((prev) => {
              const cur = prev[conversationId] || 0;
              if (deliveredAtMs <= cur) return prev;
              return { ...prev, [conversationId]: deliveredAtMs };
            });
          }
        } else if (type === 'call:invite') {
          setCallChatState({ callId: String(data.callId || ''), messages: [] });
          setCallError(null);
          callbacksRef.current.onCallInvite?.({
            callId: String(data.callId),
            fromUid: String(data.fromUid),
            fromName: String(data.fromName || 'Friend'),
            fromPhoto: String(data.fromPhoto || ''),
            mode: data.mode === 'audio' ? 'audio' : 'video',
          });
        } else if (type === 'call:accept') {
          const acceptedAt = typeof data.acceptedAt === 'number' ? data.acceptedAt : undefined;
          callbacksRef.current.onCallAccepted?.(String(data.fromUid), String(data.callId), acceptedAt);
        } else if (type === 'call:decline') {
          const cid = String(data.callId || '');
          setCallChatState((prev) =>
            prev.callId === cid ? { callId: null, messages: [] } : prev
          );
          setCallError(null);
          callbacksRef.current.onCallDeclined?.(String(data.fromUid), cid);
        } else if (type === 'call:end') {
          const cid = String(data.callId || '');
          const reason = data.reason ? String(data.reason) : undefined;
          setCallChatState((prev) =>
            prev.callId === cid ? { callId: null, messages: [] } : prev
          );
          setCallError(null);
          callbacksRef.current.onCallEnded?.(String(data.fromUid), cid, reason);
        } else if (type === 'call:peer-status') {
          const cid = String(data.callId || '');
          if (cid) {
            callbacksRef.current.onCallPeerStatus?.(cid, Boolean(data.peerOnline));
          }
        } else if (type === 'call:chat') {
          const cid = String(data.callId || '');
          const msg = data.message as RoomChatMessage | undefined;
          if (cid && msg) {
            setCallError(null);
            setCallChatState((prev) => {
              const base = prev.callId === cid ? prev.messages : [];
              if (base.some((m) => m.id === msg.id)) return prev;
              return { callId: cid, messages: [...base.slice(-119), msg] };
            });
            if (msg.uid && msg.uid !== profile.uid && ws.readyState === WebSocket.OPEN) {
              ws.send(
                JSON.stringify({
                  type: 'call:chat-receipt',
                  callId: cid,
                  kind: 'delivered',
                })
              );
            }
          }
        } else if (type === 'call:chat-receipt') {
          const cid = String(data.callId || '');
          const fromUid = String(data.fromUid || '');
          const kind = data.kind === 'seen' ? 'seen' : 'delivered';
          const at = typeof data.at === 'number' ? data.at : Date.now();
          if (cid && fromUid) {
            setCallChatState((prev) => {
              if (prev.callId !== cid) return prev;
              return {
                ...prev,
                messages: prev.messages.map((m) => {
                  if (m.uid === fromUid) return m;
                  return {
                    ...m,
                    deliveredAt: m.deliveredAt || at,
                    ...(kind === 'seen' ? { seenAt: m.seenAt || at } : {}),
                  };
                }),
              };
            });
          }
        } else if (type === 'call:chat-kept') {
          const cid = String(data.callId || '');
          const messageId = String(data.messageId || '');
          const keptByUid = String(data.keptByUid || '');
          const keptMessageId = String(data.keptMessageId || '');
          if (cid && messageId) {
            setCallChatState((prev) => {
              if (prev.callId !== cid) return prev;
              return {
                ...prev,
                messages: prev.messages.map((m) =>
                  m.id === messageId
                    ? {
                        ...m,
                        keptPermanent: true,
                        ...(keptByUid ? { keptByUid } : {}),
                        ...(keptMessageId ? { keptMessageId } : {}),
                      }
                    : m
                ),
              };
            });
          }
        } else if (type === 'call:chat-sync') {
          const cid = String(data.callId || '');
          const list = Array.isArray(data.messages) ? (data.messages as RoomChatMessage[]) : [];
          if (cid) {
            setCallChatState((prev) => {
              const base = prev.callId === cid ? prev.messages : [];
              const merged = [...base];
              for (const m of list) {
                if (m && m.id && !merged.some((x) => x.id === m.id)) {
                  merged.push(m);
                }
              }
              merged.sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0));
              return { callId: cid, messages: merged.slice(-120) };
            });
            if (
              list.some((m) => m.uid && m.uid !== profile.uid && !m.deliveredAt) &&
              ws.readyState === WebSocket.OPEN
            ) {
              ws.send(
                JSON.stringify({
                  type: 'call:chat-receipt',
                  callId: cid,
                  kind: 'delivered',
                })
              );
            }
          }
        } else if (type === 'call:error') {
          setCallError(String(data.error || 'Could not send call message'));
        } else if (type === 'moderation:banned') {
          setActiveRoom(null);
          setRoomChat([]);
          setRoomGame(null);
          setCarromMatch(null);
          setStandaloneGame(null);
          setStandaloneGameChat([]);
          setCallChatState({ callId: null, messages: [] });
          setCallError(null);
          setModerationBanNotice(String(data.reason || 'Your account has been suspended.'));
        } else if (type === 'pGame:joined') {
          setStandaloneGameError(null);
          setStandaloneGame((data.session as StandaloneGameSessionInfo | null) || null);
          setStandaloneGameChat(Array.isArray(data.chat) ? (data.chat as RoomChatMessage[]) : []);
        } else if (type === 'pGame:state') {
          setStandaloneGame((data.session as StandaloneGameSessionInfo | null) || null);
        } else if (type === 'pGame:chat') {
          const msg = data.message as RoomChatMessage | undefined;
          if (msg) {
            setStandaloneGameChat((prev) => {
              if (prev.some((m) => m.id === msg.id)) return prev;
              return [...prev.slice(-99), msg];
            });
          }
        } else if (type === 'pGame:invite') {
          const inv = data.invite as StandaloneGameInvite | undefined;
          if (inv) callbacksRef.current.onStandaloneGameInvite?.(inv);
        } else if (type === 'pGame:error') {
          setStandaloneGameError(String(data.error || 'Game session error'));
        } else if (type === 'moderation:unbanned') {
          setModerationBanNotice(null);
        } else if (type === 'admin:overview') {
          setAdminError(null);
          setAdminOverview((data.overview as AdminOverviewPayload | null) || null);
        } else if (type === 'admin:feed') {
          const ev = data.event as AdminFeedEvent | undefined;
          if (ev) {
            setAdminOverview((prev) => {
              if (!prev) return prev;
              if (prev.feed.some((existing) => existing.id === ev.id)) return prev;
              return {
                ...prev,
                feed: [ev, ...prev.feed].slice(0, 200),
              };
            });
          }
        } else if (type === 'admin:error') {
          setAdminError(String(data.error || 'Moderator request failed'));
        }
      };

      let lastPongAt = Date.now();
      let pingVerifyTimer: ReturnType<typeof setTimeout> | null = null;

      ws.addEventListener('message', () => {
        lastPongAt = Date.now();
        if (pingVerifyTimer) {
          clearTimeout(pingVerifyTimer);
          pingVerifyTimer = null;
        }
      });

      ws.onclose = () => {
        if (cancelled) return;
        setConnected(false);
        setOnlineUids([]);
        setInChatByConvo({});
        if (pingTimer) clearInterval(pingTimer);
        if (pingVerifyTimer) {
          clearTimeout(pingVerifyTimer);
          pingVerifyTimer = null;
        }
        reconnectTimer = setTimeout(connect, 1400);
      };

      // Expose quick health check on the active socket instance
      (ws as WebSocket & { __verifyAlive?: () => void }).__verifyAlive = () => {
        if (cancelled || ws.readyState !== WebSocket.OPEN) return;
        const now = Date.now();
        if (now - lastPongAt < 1800) return;
        try {
          ws.send(JSON.stringify({ type: 'ws:ping', t: now }));
        } catch {
          try {
            ws.close();
          } catch {
            // ignore
          }
          return;
        }
        if (pingVerifyTimer) clearTimeout(pingVerifyTimer);
        pingVerifyTimer = setTimeout(() => {
          pingVerifyTimer = null;
          if (!cancelled && wsRef.current === ws && Date.now() - lastPongAt > 3500) {
            try {
              ws.close();
            } catch {
              // ignore
            }
          }
        }, 3500);
      };
    };

    const handleOffline = () => {
      try {
        wsRef.current?.close();
      } catch {
        // ignore
      }
      setConnected(false);
      setOnlineUids([]);
    };

    const handleForegroundOrOnline = () => {
      if (cancelled) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const ws = wsRef.current as (WebSocket & { __verifyAlive?: () => void }) | null;
      if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
        if (reconnectTimer) {
          clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
        connect();
      } else if (ws.readyState === WebSocket.OPEN) {
        ws.__verifyAlive?.();
      }
    };

    // Never send auth:bye on pagehide: mobile backgrounding / app-switching / screen-lock
    // fires pagehide and would spuriously tear down signaling during active background calls.
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleForegroundOrOnline);
    window.addEventListener('pageshow', handleForegroundOrOnline);
    window.addEventListener('focus', handleForegroundOrOnline);
    document.addEventListener('visibilitychange', handleForegroundOrOnline);
    connect();

    return () => {
      cancelled = true;
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleForegroundOrOnline);
      window.removeEventListener('pageshow', handleForegroundOrOnline);
      window.removeEventListener('focus', handleForegroundOrOnline);
      document.removeEventListener('visibilitychange', handleForegroundOrOnline);
      if (pingTimer) clearInterval(pingTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      Object.values(typingTimeoutsRef.current).forEach((t) => clearTimeout(t));
      typingTimeoutsRef.current = {};
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'auth:bye' }));
        } catch {
          // ignore
        }
      }
      wsRef.current?.close();
      wsRef.current = null;
      setOnlineUids([]);
    };
  }, [profile?.uid, profile?.displayName, profile?.username, profile?.photoUrl]);

  const send = useCallback((payload: unknown) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
    }
  }, []);

  const createRoom = useCallback(
    (opts: {
      title: string;
      mode: 'video' | 'audio' | 'screenshare';
      isBoosted: boolean;
      isPrivate?: boolean;
      camOn: boolean;
      micOn: boolean;
      screenSharing: boolean;
      audioSharing: boolean;
      initialGame?: PlatoGameId;
    }) => {
      send({ type: 'room:create', ...opts });
    },
    [send]
  );

  const joinRoom = useCallback(
    (roomId: string, code?: string) => {
      send({ type: 'room:join', roomId, code });
    },
    [send]
  );

  const pullUpWatcher = useCallback((targetUid: string) => send({ type: 'room:pull-up', targetUid }), [send]);
  const moveToWatcher = useCallback((targetUid: string) => send({ type: 'room:move-to-watcher', targetUid }), [send]);
  const raiseHand = useCallback((raised: boolean) => send({ type: 'room:raise-hand', raised }), [send]);

  const leaveRoom = useCallback(() => {
    send({ type: 'room:leave' });
    setActiveRoom(null);
    setRoomChat([]);
    setRoomGame(null);
  }, [send]);

  const endRoom = useCallback(
    (roomId: string) => {
      send({ type: 'room:end', roomId });
      setActiveRoom(null);
      setRoomChat([]);
      setRoomGame(null);
    },
    [send]
  );

  const kickParticipant = useCallback((targetUid: string) => send({ type: 'room:kick', targetUid }), [send]);
  const banParticipant = useCallback(
    (targetUid: string, meta?: { displayName?: string; username?: string; photoUrl?: string }) =>
      send({ type: 'room:ban', targetUid, ...meta }),
    [send]
  );
  const unbanParticipant = useCallback((targetUid: string) => send({ type: 'room:unban', targetUid }), [send]);
  const banParticipantChat = useCallback(
    (
      targetUid: string,
      mode: '5m' | 'forever',
      meta?: { displayName?: string; username?: string; photoUrl?: string }
    ) => send({ type: 'room:chat-ban', targetUid, mode, ...meta }),
    [send]
  );
  const unbanParticipantChat = useCallback(
    (targetUid: string, mode?: '5m' | 'forever') => send({ type: 'room:chat-unban', targetUid, mode }),
    [send]
  );
  const muteParticipant = useCallback((targetUid: string, muted: boolean) => send({ type: 'room:mute-participant', targetUid, muted }), [send]);
  const updateRoomTitle = useCallback((title: string) => send({ type: 'room:update-title', title }), [send]);
  const updateRoomPrivacy = useCallback((isPrivate: boolean) => send({ type: 'room:update-privacy', isPrivate }), [send]);
  const inviteToRoom = useCallback((toUid: string, roomId: string) => send({ type: 'room:invite', toUid, roomId }), [send]);
  const reportRoom = useCallback((roomId: string, reason: string) => send({ type: 'room:report', roomId, reason }), [send]);
  const updateMediaState = useCallback(
    (patch: { camOn?: boolean; micOn?: boolean; screenSharing?: boolean; audioSharing?: boolean }) => {
      send({ type: 'room:media-state', ...patch });
    },
    [send]
  );
  const sendRoomChat = useCallback((text: string) => send({ type: 'room:chat', text }), [send]);
  const sendRoomReaction = useCallback((emoji: string) => send({ type: 'room:reaction', emoji }), [send]);

  const sendRtcSignal = useCallback(
    (opts: { toUid: string; roomId?: string | null; callId?: string | null; signalType: 'offer' | 'answer' | 'ice' | 'ready' | 'media-state'; payload: unknown }) => {
      send({ type: 'rtc:signal', ...opts });
    },
    [send]
  );

  const sendCallEvent = useCallback(
    (
      eventType: 'call:invite' | 'call:accept' | 'call:decline' | 'call:end',
      toUid: string,
      callId: string,
      mode?: 'video' | 'audio',
      peerMeta?: { toName?: string; toPhoto?: string; reason?: string }
    ) => {
      if (eventType === 'call:invite') {
        setCallChatState({ callId, messages: [] });
        setCallError(null);
      } else if (eventType === 'call:decline' || eventType === 'call:end') {
        setCallChatState((prev) =>
          prev.callId === callId ? { callId: null, messages: [] } : prev
        );
        setCallError(null);
      }
      send({
        type: eventType,
        toUid,
        callId,
        mode,
        ...(peerMeta?.toName ? { toName: peerMeta.toName } : {}),
        ...(peerMeta?.toPhoto ? { toPhoto: peerMeta.toPhoto } : {}),
        ...(peerMeta?.reason ? { reason: peerMeta.reason } : {}),
      });
    },
    [send]
  );

  const sendCallChat = useCallback(
    (callId: string, text: string) => {
      send({ type: 'call:chat', callId, text });
    },
    [send]
  );

  const markCallChatSeen = useCallback(
    (callId: string) => {
      if (!callId) return;
      send({ type: 'call:chat-receipt', callId, kind: 'seen' });
    },
    [send]
  );

  const markCallChatKept = useCallback(
    (callId: string, messageId: string, keptMessageId: string) => {
      if (!callId || !messageId) return;
      setCallChatState((prev) => {
        if (prev.callId !== callId) return prev;
        return {
          ...prev,
          messages: prev.messages.map((m) =>
            m.id === messageId
              ? {
                  ...m,
                  keptPermanent: true,
                  keptByUid: profile?.uid,
                  ...(keptMessageId ? { keptMessageId } : {}),
                }
              : m
          ),
        };
      });
      send({ type: 'call:chat-keep', callId, messageId, keptMessageId });
    },
    [send, profile?.uid]
  );

  const clearCallChat = useCallback(() => {
    setCallChatState({ callId: null, messages: [] });
    setCallError(null);
  }, []);

  const sendTypingStatus = useCallback(
    (toUid: string, conversationId: string, isTyping: boolean) => {
      send({ type: 'chat:typing', toUid, conversationId, isTyping });
    },
    [send]
  );

  const sendChatFocus = useCallback(
    (conversationId: string, peerUid: string, active: boolean) => {
      send({ type: 'chat:focus', conversationId, peerUid, active });
    },
    [send]
  );

  const syncCallState = useCallback(
    (callId: string) => {
      if (callId) send({ type: 'call:sync', callId });
    },
    [send]
  );

  const startRoomWhiteboard = useCallback(
    (roomId?: string) => send({ type: 'room:wb-start', ...(roomId ? { roomId } : {}) }),
    [send]
  );
  const stopRoomWhiteboard = useCallback(
    (roomId?: string) => send({ type: 'room:wb-stop', ...(roomId ? { roomId } : {}) }),
    [send]
  );
  const sendWhiteboardStroke = useCallback(
    (stroke: WhiteboardStroke, roomId?: string) =>
      send({ type: 'room:wb-stroke', stroke, ...(roomId ? { roomId } : {}) }),
    [send]
  );
  const undoWhiteboardStroke = useCallback(
    (roomId?: string) => send({ type: 'room:wb-undo', ...(roomId ? { roomId } : {}) }),
    [send]
  );
  const clearWhiteboard = useCallback(
    (roomId?: string) => send({ type: 'room:wb-clear', ...(roomId ? { roomId } : {}) }),
    [send]
  );

  const startRoomGame = useCallback(
    (gameId: PlatoGameId, playerUids?: string[], maxPlayers?: number) => send({ type: 'game:start', gameId, playerUids, maxPlayers }),
    [send]
  );
  const joinGameSeat = useCallback(() => send({ type: 'game:join-seat' }), [send]);
  const assignGamePlayer = useCallback((targetUid: string) => send({ type: 'game:assign-player', targetUid }), [send]);
  const removeGamePlayer = useCallback((targetUid: string) => send({ type: 'game:remove-player', targetUid }), [send]);
  const addGameBot = useCallback((count?: number | 'fill') => send({ type: 'game:add-bot', count }), [send]);
  const setGameMaxPlayers = useCallback((maxPlayers: number) => send({ type: 'game:set-max-players', maxPlayers }), [send]);
  const beginRoomGame = useCallback(() => send({ type: 'game:begin' }), [send]);
  const sendGameAction = useCallback((action: Record<string, unknown>) => send({ type: 'game:action', action }), [send]);
  const resetRoomGame = useCallback(() => send({ type: 'game:reset' }), [send]);
  const closeRoomGame = useCallback(() => send({ type: 'game:close' }), [send]);

  // Standalone Plato Games (without Live)
  const createStandaloneGame = useCallback(
    (gameId: PlatoGameId, opts?: { vsBot?: boolean; maxPlayers?: number }) => {
      setStandaloneGameError(null);
      send({ type: 'pGame:create', gameId, vsBot: opts?.vsBot, maxPlayers: opts?.maxPlayers });
    },
    [send]
  );
  const joinStandaloneGame = useCallback(
    (opts: { sessionId?: string; code?: string }) => {
      setStandaloneGameError(null);
      send({ type: 'pGame:join', ...opts });
    },
    [send]
  );
  const inviteToStandaloneGame = useCallback(
    (toUid: string, sessionId?: string) => send({ type: 'pGame:invite', toUid, sessionId }),
    [send]
  );
  const switchStandaloneGame = useCallback(
    (gameId: PlatoGameId, maxPlayers?: number) => send({ type: 'pGame:switch-game', gameId, maxPlayers }),
    [send]
  );
  const joinStandaloneGameSeat = useCallback(() => send({ type: 'pGame:join-seat' }), [send]);
  const assignStandaloneGamePlayer = useCallback(
    (targetUid: string) => send({ type: 'pGame:assign-player', targetUid }),
    [send]
  );
  const removeStandaloneGamePlayer = useCallback(
    (targetUid: string) => send({ type: 'pGame:remove-player', targetUid }),
    [send]
  );
  const addStandaloneGameBot = useCallback(
    (count?: number | 'fill') => send({ type: 'pGame:add-bot', count }),
    [send]
  );
  const setStandaloneGameMaxPlayers = useCallback(
    (maxPlayers: number) => send({ type: 'pGame:set-max-players', maxPlayers }),
    [send]
  );
  const beginStandaloneGame = useCallback(() => send({ type: 'pGame:begin' }), [send]);
  const sendStandaloneGameAction = useCallback(
    (action: Record<string, unknown>) => send({ type: 'pGame:action', action }),
    [send]
  );
  const resetStandaloneGame = useCallback(() => send({ type: 'pGame:reset' }), [send]);
  const sendStandaloneGameChat = useCallback(
    (text: string) => send({ type: 'pGame:chat', text }),
    [send]
  );
  const leaveStandaloneGame = useCallback(() => {
    send({ type: 'pGame:leave' });
    setStandaloneGame(null);
    setStandaloneGameChat([]);
    setStandaloneGameError(null);
  }, [send]);

  // Carrom Arena actions
  const syncCarromProfile = useCallback(
    (opts: { mmr: number; strikerId: string; boardId: string }) => send({ type: 'carrom:sync-profile', ...opts }),
    [send]
  );
  const startCarromPractice = useCallback(
    (opts: { difficulty: CarromDifficulty; ruleset: CarromRuleset; maxPlayers?: 2 | 4 }) =>
      send({ type: 'carrom:practice', ...opts }),
    [send]
  );
  const createCarromRoom = useCallback(
    (opts: { mode: CarromMode; ruleset: CarromRuleset; maxPlayers: 2 | 4 }) =>
      send({ type: 'carrom:create-room', ...opts }),
    [send]
  );
  const joinCarromByCode = useCallback((code: string) => send({ type: 'carrom:join-code', code }), [send]);
  const joinCarromMatch = useCallback((matchId: string) => send({ type: 'carrom:join-match', matchId }), [send]);
  const spectateCarromMatch = useCallback((matchId: string) => send({ type: 'carrom:spectate', matchId }), [send]);
  const toggleCarromReady = useCallback((ready?: boolean) => send({ type: 'carrom:ready', ready }), [send]);
  const addCarromBot = useCallback(() => send({ type: 'carrom:add-bot' }), [send]);
  const startCarromLobby = useCallback(() => send({ type: 'carrom:start-lobby' }), [send]);
  const joinCarromQueue = useCallback(
    (opts: { ruleset: CarromRuleset; maxPlayers: 2 | 4 }) => send({ type: 'carrom:queue-join', ...opts }),
    [send]
  );
  const leaveCarromQueue = useCallback(() => send({ type: 'carrom:queue-leave' }), [send]);
  const fillCarromQueueWithBot = useCallback(() => send({ type: 'carrom:queue-fill-bot' }), [send]);
  const inviteCarromFriend = useCallback(
    (toUid: string, opts: { ruleset: CarromRuleset; maxPlayers: 2 | 4 }) =>
      send({ type: 'carrom:invite', toUid, ...opts }),
    [send]
  );
  const shootCarrom = useCallback(
    (shot: { strikerX: number; vx: number; vy: number }) => send({ type: 'carrom:shoot', ...shot }),
    [send]
  );
  const sendCarromChat = useCallback((text: string) => send({ type: 'carrom:chat', text }), [send]);
  const sendCarromReaction = useCallback((emoji: string) => send({ type: 'carrom:reaction', emoji }), [send]);
  const voteCarromRematch = useCallback(() => send({ type: 'carrom:rematch' }), [send]);
  const forfeitCarromMatch = useCallback(() => send({ type: 'carrom:forfeit' }), [send]);
  const leaveCarromMatch = useCallback(() => {
    send({ type: 'carrom:leave' });
    setCarromMatch(null);
  }, [send]);
  const refreshCarromTables = useCallback(() => send({ type: 'carrom:list-tables' }), [send]);
  const subscribeAdmin = useCallback(
    (idToken: string) => send({ type: 'admin:subscribe', idToken }),
    [send]
  );
  const unsubscribeAdmin = useCallback(() => send({ type: 'admin:unsubscribe' }), [send]);

  return {
    connected,
    onlineUids,
    lastSeenByUid,
    liveRooms,
    activeRoom,
    roomChat,
    roomGame,
    floatingReactions,
    roomError,
    setRoomError,
    moderationBanNotice,
    setModerationBanNotice,
    adminOverview,
    setAdminOverview,
    adminError,
    carromMatch,
    carromTables,
    carromQueueState,
    carromError,
    setCarromError,
    carromReactions,
    carromPingMs,
    wsPingMs,
    createRoom,
    joinRoom,
    pullUpWatcher,
    moveToWatcher,
    raiseHand,
    leaveRoom,
    endRoom,
    kickParticipant,
    banParticipant,
    unbanParticipant,
    banParticipantChat,
    unbanParticipantChat,
    muteParticipant,
    updateRoomTitle,
    updateRoomPrivacy,
    inviteToRoom,
    reportRoom,
    updateMediaState,
    sendRoomChat,
    sendRoomReaction,
    sendRtcSignal,
    sendCallEvent,
    callChat: callChatState.messages,
    callChatCallId: callChatState.callId,
    callError,
    setCallError,
    sendCallChat,
    markCallChatSeen,
    markCallChatKept,
    clearCallChat,
    typingByConvo,
    inChatByConvo,
    deliveredByConvo,
    sendTypingStatus,
    sendChatFocus,
    syncCallState,
    startRoomWhiteboard,
    stopRoomWhiteboard,
    sendWhiteboardStroke,
    undoWhiteboardStroke,
    clearWhiteboard,
    startRoomGame,
    joinGameSeat,
    assignGamePlayer,
    removeGamePlayer,
    addGameBot,
    setGameMaxPlayers,
    beginRoomGame,
    sendGameAction,
    resetRoomGame,
    closeRoomGame,
    syncCarromProfile,
    startCarromPractice,
    createCarromRoom,
    joinCarromByCode,
    joinCarromMatch,
    spectateCarromMatch,
    toggleCarromReady,
    addCarromBot,
    startCarromLobby,
    joinCarromQueue,
    leaveCarromQueue,
    fillCarromQueueWithBot,
    inviteCarromFriend,
    shootCarrom,
    sendCarromChat,
    sendCarromReaction,
    voteCarromRematch,
    forfeitCarromMatch,
    leaveCarromMatch,
    refreshCarromTables,
    subscribeAdmin,
    unsubscribeAdmin,
    standaloneGame,
    standaloneGameChat,
    standaloneGameError,
    setStandaloneGameError,
    createStandaloneGame,
    joinStandaloneGame,
    inviteToStandaloneGame,
    switchStandaloneGame,
    joinStandaloneGameSeat,
    assignStandaloneGamePlayer,
    removeStandaloneGamePlayer,
    addStandaloneGameBot,
    setStandaloneGameMaxPlayers,
    beginStandaloneGame,
    sendStandaloneGameAction,
    resetStandaloneGame,
    sendStandaloneGameChat,
    leaveStandaloneGame,
  };
}
