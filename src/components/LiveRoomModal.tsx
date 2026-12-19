import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDownCircle,
  ArrowLeft,
  ArrowUpCircle,
  Ban,
  Check,
  Clock,
  Eye,
  Flag,
  Gamepad2,
  Globe,
  Hand,
  Lock,
  LogOut,
  Maximize2,
  MessageCircle,
  MessageSquareOff,
  Mic,
  MicOff,
  Minimize2,
  MonitorOff,
  MonitorUp,
  PenTool,
  PhoneOff,
  RefreshCw,
  Send,
  Settings,
  Share2,
  ShieldCheck,
  Sparkles,
  UserPlus,
  UserX,
  Video,
  VideoOff,
  Volume2,
  X,
} from 'lucide-react';
import { acquireCameraStreamForFacing, CameraFacing } from '../lib/camera';
import { androidBridge } from '../lib/androidBridge';
import {
  getRawAudioFallbackTrack,
  isDspAudioSuspended,
  resumeDspAudioContext,
  subscribeDspAudioHealth,
} from '../lib/audioQuality';
import {
  bindCallMediaSessionControls,
  setCallScreenWakeLock,
  startBackgroundAudioKeepalive,
  stopBackgroundAudioKeepalive,
  updateMediaSessionMicState,
} from '../lib/backgroundAudioSession';
import {
  adoptOverlayHistory,
  clearOverlayHistoryOnUnmount,
  ensureOverlayHistoryActivated,
  popOverlayHistoryIfActive,
  pushOverlayHistory,
} from '../lib/callHistory';
import {
  clearOngoingCallNotification,
  requestCallNotificationPermission,
  showOngoingCallNotification,
  syncCallMediaSession,
} from '../lib/callNotification';
import { isNativeAndroidBridgeAvailable } from '../lib/platform';
import { createLensPipeline, LENS_OPTIONS, LensId, LensPipeline } from '../lib/videoLenses';
import {
  acquireHighQualityMediaStream,
  boostVideoSdpBitrate,
  collectAdaptiveCallMetrics,
  DEFAULT_RTC_CONFIG,
  evaluateAdaptiveQualityTier,
  tuneVideoSendersForHD,
  VideoResolutionTier,
} from '../lib/videoQuality';
import {
  FloatingReaction,
  LiveRoomInfo,
  PlatoGameId,
  PlatoGameState,
  PublicProfile,
  RoomChatMessage,
  RoomParticipant,
  RtcSignalMessage,
  WhiteboardStroke,
} from '../types';
import {
  canUseNativeScreenShare,
  ScreenCaptureIssue,
  StageShareModal,
} from './StageShareModal';
import { LiveWhiteboardBoard } from './LiveWhiteboardBoard';
import { PlatoGamePickerModal, PlatoGameStage } from './games/PlatoGameStage';

interface LiveRoomModalProps {
  room: LiveRoomInfo;
  currentUser: PublicProfile;
  isAdmin?: boolean;
  allProfiles?: PublicProfile[];
  initialLens?: LensId;
  expandNonce?: number;
  minimized: boolean;
  onMinimizedChange: (minimized: boolean) => void;
  callBarHost?: HTMLElement | null;
  chatMessages: RoomChatMessage[];
  floatingReactions: FloatingReaction[];
  roomGame: PlatoGameState | null;
  friendsProfiles: PublicProfile[];
  friendUids: Set<string>;
  onUpdateMediaState: (patch: {
    camOn?: boolean;
    micOn?: boolean;
    screenSharing?: boolean;
    audioSharing?: boolean;
  }) => void;
  onPullUpWatcher: (targetUid: string) => void;
  onMoveToWatcher: (targetUid: string) => void;
  onKickParticipant: (targetUid: string) => void;
  onBanParticipant: (
    targetUid: string,
    meta?: { displayName?: string; username?: string; photoUrl?: string }
  ) => void;
  onUnbanParticipant: (targetUid: string) => void;
  onBanParticipantChat: (
    targetUid: string,
    mode: '5m' | 'forever',
    meta?: { displayName?: string; username?: string; photoUrl?: string }
  ) => void;
  onUnbanParticipantChat: (targetUid: string, mode?: '5m' | 'forever') => void;
  onEndRoom: (roomId: string) => void;
  onMuteParticipant: (targetUid: string, muted: boolean) => void;
  onUpdateRoomTitle: (title: string) => void;
  onUpdateRoomPrivacy: (isPrivate: boolean) => void;
  onInviteFriend: (friendUid: string) => void;
  onReportRoom: (roomId: string, reason: string) => void;
  onRaiseHand: (raised: boolean) => void;
  onSendChat: (text: string) => void;
  onSendReaction: (emoji: string) => void;
  onAddParticipantFriend: (participant: RoomParticipant) => void;
  onStartWhiteboard: () => void;
  onStopWhiteboard: () => void;
  onSendWhiteboardStroke: (stroke: WhiteboardStroke) => void;
  onUndoWhiteboardStroke: () => void;
  onClearWhiteboard: () => void;
  onStartRoomGame: (gameId: PlatoGameId, playerUids?: string[], maxPlayers?: number) => void;
  onJoinGameSeat: () => void;
  onAssignGamePlayer: (targetUid: string) => void;
  onRemoveGamePlayer: (targetUid: string) => void;
  onAddGameBot: (count?: number | 'fill') => void;
  onSetGameMaxPlayers: (maxPlayers: number) => void;
  onBeginRoomGame: () => void;
  onSendGameAction: (action: Record<string, unknown>) => void;
  onResetRoomGame: () => void;
  onCloseRoomGame: () => void;
  onSendRtcSignal: (opts: {
    toUid: string;
    roomId: string;
    signalType: 'offer' | 'answer' | 'ice' | 'ready' | 'media-state';
    payload: unknown;
  }) => void;
  registerRtcHandlers: (handlers: {
    onPeerJoined: (roomId: string, peerUid: string) => void;
    onPeerLeft: (roomId: string, peerUid: string) => void;
    onRtcSignal: (sig: RtcSignalMessage) => void;
    onHostMuted?: (roomId: string, muted: boolean) => void;
  }) => void;
}

interface RemoteStreamsState {
  cameraStream: MediaStream | null;
  screenStream: MediaStream | null;
}

const StreamVideoPlayer: React.FC<{
  stream: MediaStream | null;
  muted?: boolean;
  className?: string;
  onAutoplayBlocked?: () => void;
}> = ({ stream, muted = true, className = '', onAutoplayBlocked }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (el.srcObject !== stream) {
      el.srcObject = stream;
    }
    if (!stream) return;

    const tryPlay = () => {
      el.play().catch((err) => {
        if (err?.name === 'NotAllowedError') {
          onAutoplayBlocked?.();
        }
      });
    };

    tryPlay();
    el.addEventListener('loadedmetadata', tryPlay);
    el.addEventListener('canplay', tryPlay);
    stream.addEventListener('addtrack', tryPlay);
    const vTracks = stream.getVideoTracks();
    vTracks.forEach((t) => t.addEventListener('unmute', tryPlay));

    return () => {
      el.removeEventListener('loadedmetadata', tryPlay);
      el.removeEventListener('canplay', tryPlay);
      stream.removeEventListener('addtrack', tryPlay);
      vTracks.forEach((t) => t.removeEventListener('unmute', tryPlay));
    };
  }, [stream, muted]);

  return (
    <video
      ref={videoRef}
      autoPlay
      playsInline
      muted={muted}
      className={className}
    />
  );
};

const RemoteAudioPlayer: React.FC<{
  stream: MediaStream | null;
  minimized?: boolean;
  onAutoplayBlocked?: () => void;
}> = ({ stream, minimized, onAutoplayBlocked }) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.muted = false;
    el.volume = 1;
    el.srcObject = stream;
    const tryPlay = () => {
      if (!stream || stream.getAudioTracks().length === 0) return;
      el.play().catch((err) => {
        if (err?.name === 'NotAllowedError') {
          onAutoplayBlocked?.();
        }
      });
    };
    tryPlay();
    const audioTracks = stream?.getAudioTracks() || [];
    audioTracks.forEach((t) => {
      t.onunmute = tryPlay;
    });
    return () => {
      audioTracks.forEach((t) => {
        t.onunmute = null;
      });
    };
  }, [stream, minimized]);

  return (
    <audio
      ref={audioRef}
      autoPlay
      playsInline
      className="sr-only w-0 h-0 opacity-0 pointer-events-none"
    />
  );
};

function getZeroScrollGridClass(count: number): string {
  if (count <= 1) return 'grid-cols-1 grid-rows-1';
  if (count === 2) return 'grid-cols-1 grid-rows-2 sm:grid-cols-2 sm:grid-rows-1';
  if (count <= 4) return 'grid-cols-2 grid-rows-2';
  if (count <= 6) return 'grid-cols-2 grid-rows-3 sm:grid-cols-3 sm:grid-rows-2';
  if (count <= 9) return 'grid-cols-3 grid-rows-3';
  return 'grid-cols-3 grid-rows-4 sm:grid-cols-4 sm:grid-rows-3';
}

function getSpotlightStripGridClass(count: number): string {
  if (count <= 1) return 'grid-cols-1 grid-rows-1';
  if (count === 2) return 'grid-cols-2 grid-rows-1';
  if (count === 3) return 'grid-cols-3 grid-rows-1';
  return 'grid-cols-4 grid-rows-1';
}

export const LiveRoomModal: React.FC<LiveRoomModalProps> = ({
  room,
  currentUser,
  isAdmin = false,
  allProfiles = [],
  initialLens = 'none',
  expandNonce,
  minimized,
  onMinimizedChange,
  callBarHost,
  chatMessages,
  floatingReactions,
  roomGame,
  friendsProfiles,
  friendUids,
  onUpdateMediaState,
  onPullUpWatcher,
  onMoveToWatcher,
  onKickParticipant,
  onBanParticipant,
  onUnbanParticipant,
  onBanParticipantChat,
  onUnbanParticipantChat,
  onEndRoom,
  onMuteParticipant,
  onUpdateRoomTitle,
  onUpdateRoomPrivacy,
  onInviteFriend,
  onReportRoom,
  onRaiseHand,
  onSendChat,
  onSendReaction,
  onAddParticipantFriend,
  onStartWhiteboard,
  onStopWhiteboard,
  onSendWhiteboardStroke,
  onUndoWhiteboardStroke,
  onClearWhiteboard,
  onStartRoomGame,
  onJoinGameSeat,
  onAssignGamePlayer,
  onRemoveGamePlayer,
  onAddGameBot,
  onSetGameMaxPlayers,
  onBeginRoomGame,
  onSendGameAction,
  onResetRoomGame,
  onCloseRoomGame,
  onSendRtcSignal,
  registerRtcHandlers,
}) => {
  const isHost = room.hostUid === currentUser.uid;
  const myParticipant = room.participants.find((p) => p.uid === currentUser.uid);
  const myRole = myParticipant?.role || (isHost ? 'stage' : 'watcher');
  const isOnStage = myRole === 'stage';
  const hasRaisedHand = Boolean(myParticipant?.handRaised);
  const whiteboardState = room.whiteboard || { active: false, startedByUid: null, strokes: [] };
  const canEditWhiteboard = Boolean(isHost || isOnStage || isAdmin);
  const canToggleWhiteboard = canEditWhiteboard;
  const inviteCandidates = isAdmin && allProfiles.length > 0 ? allProfiles : friendsProfiles;

  const stageParticipants = room.participants.filter((p) => p.role === 'stage');
  const watchers = room.participants.filter((p) => p.role === 'watcher');
  const raisedCount = watchers.filter((w) => w.handRaised).length;

  const [camOn, setCamOn] = useState(myParticipant?.camOn ?? false);
  const [micOn, setMicOn] = useState(myParticipant?.micOn ?? false);
  const [facingMode, setFacingMode] = useState<CameraFacing>('user');
  const [selectedLens, setSelectedLens] = useState<LensId>(initialLens);
  const [screenSharing, setScreenSharing] = useState(false);
  const [screenAudioOn, setScreenAudioOn] = useState(false);
  const [mediaNotice, setMediaNotice] = useState<string | null>(null);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);

  const [overlayMode, setOverlayMode] = useState<'clean' | 'chat' | 'people'>('chat');
  const [peopleTab, setPeopleTab] = useState<'active' | 'banned'>('active');
  const [panelSubView, setPanelSubView] = useState<'main' | 'invite' | 'report'>('main');
  const [moderationTarget, setModerationTarget] = useState<{
    uid: string;
    displayName: string;
    username: string;
    photoUrl: string;
  } | null>(null);
  const [nowTs, setNowTs] = useState(() => Date.now());
  const [invitedUids, setInvitedUids] = useState<string[]>([]);
  const [titleDraft, setTitleDraft] = useState(room.title);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [stageShareOpen, setStageShareOpen] = useState(false);
  const [stageShareIssue, setStageShareIssue] = useState<ScreenCaptureIssue>(null);
  const [gamePickerOpen, setGamePickerOpen] = useState(false);
  const [gameChatOpen, setGameChatOpen] = useState(false);
  const [gameChatSeenCount, setGameChatSeenCount] = useState(chatMessages.length);
  const [chatInput, setChatInput] = useState('');
  const [expandedStage, setExpandedStage] = useState(false);
  const [selectedBubbleUid, setSelectedBubbleUid] = useState<string | null>(null);
  const [confirmMiniCloseOpen, setConfirmMiniCloseOpen] = useState(false);
  const [miniPos, setMiniPos] = useState<{ x: number; y: number } | null>(null);

  const [localCamStream, setLocalCamStream] = useState<MediaStream | null>(null);
  const [localScreenStream, setLocalScreenStream] = useState<MediaStream | null>(null);
  const [remoteStreams, setRemoteStreams] = useState<Record<string, RemoteStreamsState>>({});

  const roomRef = useRef(room);
  roomRef.current = room;
  const minimizedRef = useRef(minimized);
  minimizedRef.current = minimized;
  const notifRequestedRef = useRef(false);
  const miniCardRef = useRef<HTMLDivElement | null>(null);
  const miniDragRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);

  const rawMediaRef = useRef<MediaStream | null>(null);
  const localCamRef = useRef<MediaStream | null>(null);
  const localScreenRef = useRef<MediaStream | null>(null);
  const screenCleanupRef = useRef<(() => void) | null>(null);
  const lensPipelineRef = useRef<LensPipeline | null>(null);
  const selectedLensRef = useRef<LensId>(initialLens);
  selectedLensRef.current = selectedLens;
  const facingModeRef = useRef<CameraFacing>('user');
  facingModeRef.current = facingMode;
  const flippingCameraRef = useRef(false);

  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const makingOfferRef = useRef<Map<string, boolean>>(new Map());
  const ignoreOfferRef = useRef<Map<string, boolean>>(new Map());
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const remoteStreamRolesRef = useRef<Map<string, Record<string, 'camera' | 'screen'>>>(new Map());
  const remoteTrackRolesRef = useRef<Map<string, Record<string, 'camera' | 'screen'>>>(new Map());
  const prevRoleRef = useRef<'stage' | 'watcher'>(myRole);
  const floatingChatEndRef = useRef<HTMLDivElement | null>(null);
  const panelChatEndRef = useRef<HTMLDivElement | null>(null);
  const gameChatEndRef = useRef<HTMLDivElement | null>(null);
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!roomGame) {
      setGameChatOpen(false);
      setGameChatSeenCount(chatMessages.length);
    }
  }, [roomGame, chatMessages.length]);

  useEffect(() => {
    if (gameChatOpen) {
      setGameChatSeenCount(chatMessages.length);
      gameChatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [gameChatOpen, chatMessages.length]);

  const gameChatUnreadCount =
    roomGame && !gameChatOpen
      ? Math.max(0, chatMessages.length - gameChatSeenCount)
      : 0;

  useEffect(() => {
    if (expandNonce) {
      minimizedRef.current = false;
      pushOverlayHistory('live', room.id);
      onMinimizedChange(false);
    }
  }, [expandNonce, room.id, onMinimizedChange]);

  useEffect(() => {
    if (minimized) {
      setSettingsOpen(false);
      setGamePickerOpen(false);
      setGameChatOpen(false);
    } else {
      adoptOverlayHistory('live', 'pending_live', room.id);
    }
  }, [minimized, room.id]);

  useEffect(() => {
    return () => {
      clearOverlayHistoryOnUnmount(room.id);
    };
  }, [room.id]);

  const roomDspBypassRef = useRef(false);
  const toggleMicRef = useRef<(() => Promise<void>) | null>(null);
  const unlockRemoteAudioRef = useRef<(() => void) | null>(null);
  const micOnRef = useRef(micOn);
  micOnRef.current = micOn;

  useEffect(() => {
    syncCallMediaSession({
      active: true,
      peerName: room.title,
      peerPhoto: currentUser.photoUrl,
      mode: 'video',
    });
    startBackgroundAudioKeepalive();
    setCallScreenWakeLock(camOn || isOnStage);
    bindCallMediaSessionControls({
      active: true,
      onToggleMute: () => void toggleMicRef.current?.(),
      onHangup: () => {
        if (isHost) {
          onEndRoom(room.id);
        }
      },
      onKeepPlaying: () => unlockRemoteAudioRef.current?.(),
    });
    return () => {
      bindCallMediaSessionControls({ active: false });
      setCallScreenWakeLock(false);
      stopBackgroundAudioKeepalive();
      void clearOngoingCallNotification(room.id);
      syncCallMediaSession({
        active: false,
        peerName: '',
        mode: 'video',
      });
    };
  }, [room.id, room.title, currentUser.photoUrl, camOn, isOnStage, isHost]);

  useEffect(() => {
    updateMediaSessionMicState(micOn);
  }, [micOn]);

  useEffect(() => {
    const syncNotif = () => {
      const shouldShow =
        minimized ||
        document.hidden ||
        (isNativeAndroidBridgeAvailable() && isOnStage);
      if (shouldShow) {
        void showOngoingCallNotification({
          callId: room.id,
          peerName: room.title,
          peerPhoto: currentUser.photoUrl,
          mode: 'video',
          statusLabel: `${room.participants.length} in call`,
          muted: !micOn,
          connectedAtMs: room.createdAt,
          onRestore: expandFromMini,
        });
      } else {
        void clearOngoingCallNotification(room.id);
      }
    };
    syncNotif();
    document.addEventListener('visibilitychange', syncNotif);
    return () => document.removeEventListener('visibilitychange', syncNotif);
  }, [minimized, room.id, room.title, room.participants.length, room.createdAt, currentUser.photoUrl, micOn, isOnStage]);

  useEffect(() => {
    const handleAction = (action: 'return' | 'mute' | 'unmute' | 'end', targetId: string) => {
      if (targetId && targetId !== roomRef.current.id) return;
      if (action === 'return') {
        expandFromMini();
      } else if (action === 'mute') {
        if (micOnRef.current) void toggleMicRef.current?.();
      } else if (action === 'unmute') {
        if (!micOnRef.current) void toggleMicRef.current?.();
      }
    };
    const unsubNative = androidBridge.subscribeCallActions(({ callId, action }) => {
      handleAction(action, callId);
    });
    const onExternal = (ev: Event) => {
      const detail = (ev as CustomEvent<{ callId?: string; action?: string }>).detail;
      if (!detail?.action) return;
      handleAction(detail.action as 'return' | 'mute' | 'unmute' | 'end', String(detail.callId || ''));
    };
    window.addEventListener('knect:external-call-action', onExternal);
    return () => {
      unsubNative();
      window.removeEventListener('knect:external-call-action', onExternal);
    };
  }, [room.id]);

  useEffect(() => {
    const audioTrack = localCamStream?.getAudioTracks()[0];
    const applyBypassIfNeeded = async () => {
      const processed = localCamRef.current?.getAudioTracks()[0];
      const rawFallback = getRawAudioFallbackTrack(processed);
      if (!processed || !rawFallback) return;
      const hiddenOrSuspended =
        (typeof document !== 'undefined' && document.hidden) || isDspAudioSuspended(processed);
      if (hiddenOrSuspended && isDspAudioSuspended(processed) && !roomDspBypassRef.current) {
        if (rawFallback.readyState === 'live') {
          rawFallback.enabled = micOnRef.current;
          roomDspBypassRef.current = true;
          for (const pc of pcsRef.current.values()) {
            const sender = pc.getSenders().find((s) => s.track?.kind === 'audio');
            if (sender) await sender.replaceTrack(rawFallback).catch(() => {});
          }
        }
      } else if (!hiddenOrSuspended && roomDspBypassRef.current) {
        await resumeDspAudioContext(processed);
        if (!isDspAudioSuspended(processed) && processed.readyState === 'live') {
          processed.enabled = micOnRef.current;
          roomDspBypassRef.current = false;
          for (const pc of pcsRef.current.values()) {
            const sender = pc.getSenders().find((s) => s.track?.kind === 'audio');
            if (sender) await sender.replaceTrack(processed).catch(() => {});
          }
        }
      }
    };

    const unsubDsp = audioTrack
      ? subscribeDspAudioHealth(audioTrack, () => {
          void applyBypassIfNeeded();
        })
      : () => {};

    const onLifecycle = async () => {
      const screenIds = new Set(localScreenRef.current?.getTracks().map((t) => t.id) || []);
      if (typeof document !== 'undefined' && document.hidden) {
        for (const pc of pcsRef.current.values()) {
          if (pc.connectionState !== 'closed') {
            tuneVideoSendersForHD(pc, screenIds, '360p');
          }
        }
        await applyBypassIfNeeded();
        return;
      }

      startBackgroundAudioKeepalive();
      unlockRemoteAudioRef.current?.();
      if (audioTrack) await resumeDspAudioContext(audioTrack);
      await applyBypassIfNeeded();
      for (const pc of pcsRef.current.values()) {
        if (pc.connectionState !== 'closed') {
          if (pc.iceConnectionState === 'disconnected' || pc.iceConnectionState === 'failed') {
            pc.restartIce();
          }
          tuneVideoSendersForHD(pc, screenIds, '1080p');
        }
      }
    };

    document.addEventListener('visibilitychange', onLifecycle);
    window.addEventListener('pageshow', onLifecycle);
    window.addEventListener('focus', onLifecycle);
    window.addEventListener('online', onLifecycle);
    return () => {
      unsubDsp();
      document.removeEventListener('visibilitychange', onLifecycle);
      window.removeEventListener('pageshow', onLifecycle);
      window.removeEventListener('focus', onLifecycle);
      window.removeEventListener('online', onLifecycle);
    };
  }, [localCamStream]);

  const minimizeToFloating = () => {
    if (!notifRequestedRef.current) {
      notifRequestedRef.current = true;
      void requestCallNotificationPermission();
    }
    setSettingsOpen(false);
    setGamePickerOpen(false);
    minimizedRef.current = true;
    onMinimizedChange(true);
    popOverlayHistoryIfActive(room.id);
  };

  const expandFromMini = () => {
    minimizedRef.current = false;
    pushOverlayHistory('live', room.id);
    onMinimizedChange(false);
  };

  const getLocalStreamRoles = (): Record<string, 'camera' | 'screen'> => {
    const roles: Record<string, 'camera' | 'screen'> = {};
    if (localCamRef.current) roles[localCamRef.current.id] = 'camera';
    if (localScreenRef.current) roles[localScreenRef.current.id] = 'screen';
    return roles;
  };

  const getLocalTrackRoles = (): Record<string, 'camera' | 'screen'> => {
    const roles: Record<string, 'camera' | 'screen'> = {};
    localCamRef.current?.getTracks().forEach((t) => {
      roles[t.id] = 'camera';
    });
    localScreenRef.current?.getTracks().forEach((t) => {
      roles[t.id] = 'screen';
    });
    return roles;
  };

  const syncLocalTracksToPc = (pc: RTCPeerConnection) => {
    const existingTrackIds = new Set(
      pc.getSenders().map((s) => s.track?.id).filter(Boolean)
    );
    if (localCamRef.current) {
      for (const track of localCamRef.current.getTracks()) {
        if (!existingTrackIds.has(track.id)) {
          pc.addTrack(track, localCamRef.current);
        }
      }
    }
    if (localScreenRef.current) {
      for (const track of localScreenRef.current.getTracks()) {
        if (!existingTrackIds.has(track.id)) {
          pc.addTrack(track, localScreenRef.current);
        }
      }
    }
    const screenIds = new Set(localScreenRef.current?.getTracks().map((t) => t.id) || []);
    tuneVideoSendersForHD(pc, screenIds, '1080p');
  };

  const sendOfferToPeer = async (peerUid: string, retryCount = 0) => {
    const pc = getOrCreatePeerConnection(peerUid);
    if (makingOfferRef.current.get(peerUid) || pc.signalingState !== 'stable') {
      if (retryCount < 3) {
        setTimeout(() => {
          if (pcsRef.current.has(peerUid)) {
            void sendOfferToPeer(peerUid, retryCount + 1);
          }
        }, 250);
      }
      return;
    }
    makingOfferRef.current.set(peerUid, true);
    try {
      syncLocalTracksToPc(pc);
      if (pc.getTransceivers().length === 0) {
        pc.addTransceiver('audio', { direction: 'recvonly' });
        pc.addTransceiver('video', { direction: 'recvonly' });
      }
      const offer = await pc.createOffer();
      if (pc.signalingState !== 'stable') return;
      const boostedOfferSdp = offer.sdp ? boostVideoSdpBitrate(offer.sdp) : offer.sdp;
      try {
        await pc.setLocalDescription(
          boostedOfferSdp ? { type: offer.type, sdp: boostedOfferSdp } : offer
        );
      } catch {
        await pc.setLocalDescription(offer);
      }
      onSendRtcSignal({
        toUid: peerUid,
        roomId: roomRef.current.id,
        signalType: 'offer',
        payload: {
          sdp: pc.localDescription,
          streamRoles: getLocalStreamRoles(),
          trackRoles: getLocalTrackRoles(),
        },
      });
    } catch {
      // ignore transient glare
    } finally {
      makingOfferRef.current.set(peerUid, false);
    }
  };

  const getOrCreatePeerConnection = (peerUid: string): RTCPeerConnection => {
    const existing = pcsRef.current.get(peerUid);
    if (existing) return existing;

    const pc = new RTCPeerConnection(DEFAULT_RTC_CONFIG);
    pcsRef.current.set(peerUid, pc);

    syncLocalTracksToPc(pc);

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        onSendRtcSignal({
          toUid: peerUid,
          roomId: roomRef.current.id,
          signalType: 'ice',
          payload: event.candidate.toJSON(),
        });
      }
    };

    pc.ontrack = (event) => {
      const incomingStream = event.streams[0] || new MediaStream([event.track]);
      const streamRoles = remoteStreamRolesRef.current.get(peerUid) || {};
      const trackRoles = remoteTrackRolesRef.current.get(peerUid) || {};
      const peerParticipant = roomRef.current.participants.find((p) => p.uid === peerUid);

      const role: 'camera' | 'screen' =
        trackRoles[event.track.id] ||
        streamRoles[incomingStream.id] ||
        (peerParticipant?.screenSharing && Object.keys(streamRoles).length === 0
          ? 'screen'
          : 'camera');

      const applyStreamUpdate = () => {
        setRemoteStreams((prev) => {
          const cur = prev[peerUid] || { cameraStream: null, screenStream: null };
          const existingTarget = role === 'screen' ? cur.screenStream : cur.cameraStream;
          const tracksMap = new Map<string, MediaStreamTrack>();
          existingTarget?.getTracks().forEach((t) => {
            if (t.readyState !== 'ended' && t.kind !== event.track.kind) {
              tracksMap.set(t.id, t);
            }
          });
          incomingStream.getTracks().forEach((t) => {
            if (t.readyState !== 'ended') {
              tracksMap.set(t.id, t);
            }
          });
          if (event.track.readyState !== 'ended') {
            tracksMap.set(event.track.id, event.track);
          }

          const tracksArr = Array.from(tracksMap.values());
          const freshStream = tracksArr.length > 0 ? new MediaStream(tracksArr) : null;

          return {
            ...prev,
            [peerUid]: {
              cameraStream: role === 'camera' ? freshStream : cur.cameraStream,
              screenStream: role === 'screen' ? freshStream : cur.screenStream,
            },
          };
        });
      };

      applyStreamUpdate();
      event.track.onunmute = () => applyStreamUpdate();
      event.track.onended = () => applyStreamUpdate();
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') {
        pc.restartIce();
      }
    };

    return pc;
  };

  const renegotiateAllPeers = async () => {
    for (const p of roomRef.current.participants) {
      if (p.uid !== currentUser.uid) {
        await sendOfferToPeer(p.uid);
      }
    }
  };

  const buildOutboundStream = (raw: MediaStream, lens: LensId): MediaStream => {
    const audioTracks = raw.getAudioTracks();
    const rawVideoTracks = raw.getVideoTracks();

    if (rawVideoTracks.length === 0) {
      if (lensPipelineRef.current) {
        lensPipelineRef.current.destroy();
        lensPipelineRef.current = null;
      }
      return new MediaStream(audioTracks);
    }

    if (lens === 'none') {
      if (lensPipelineRef.current) {
        lensPipelineRef.current.destroy();
        lensPipelineRef.current = null;
      }
      return new MediaStream([...audioTracks, rawVideoTracks[0]]);
    }

    if (!lensPipelineRef.current) {
      const pipeline = createLensPipeline(new MediaStream([rawVideoTracks[0]]), lens);
      if (pipeline) {
        lensPipelineRef.current = pipeline;
        return new MediaStream([...audioTracks, pipeline.track]);
      }
    } else {
      lensPipelineRef.current.setLens(lens);
      lensPipelineRef.current.setSourceStream(new MediaStream([rawVideoTracks[0]]));
      return new MediaStream([...audioTracks, lensPipelineRef.current.track]);
    }

    return new MediaStream([...audioTracks, rawVideoTracks[0]]);
  };

  const replaceOrRenegotiateVideoTrack = async (newTrack: MediaStreamTrack | null, targetStream: MediaStream | null) => {
    const screenTrackIds = new Set(localScreenRef.current?.getTracks().map((t) => t.id) || []);
    let needsRenegotiate = false;

    for (const pc of pcsRef.current.values()) {
      const camVideoSender = pc
        .getSenders()
        .find((s) => s.track?.kind === 'video' && !screenTrackIds.has(s.track.id));

      if (newTrack) {
        if (camVideoSender) {
          await camVideoSender.replaceTrack(newTrack).catch(() => {
            needsRenegotiate = true;
          });
          tuneVideoSendersForHD(pc, screenTrackIds, '1080p');
        } else if (targetStream) {
          pc.addTrack(newTrack, targetStream);
          tuneVideoSendersForHD(pc, screenTrackIds, '1080p');
          needsRenegotiate = true;
        }
      } else if (camVideoSender) {
        await camVideoSender.replaceTrack(null).catch(() => {});
      }
    }

    if (needsRenegotiate) {
      await renegotiateAllPeers();
    }
  };

  const stopAllLocalMedia = async () => {
    if (lensPipelineRef.current) {
      lensPipelineRef.current.destroy();
      lensPipelineRef.current = null;
    }
    if (localCamRef.current) {
      const ids = new Set(localCamRef.current.getTracks().map((t) => t.id));
      for (const pc of pcsRef.current.values()) {
        for (const sender of pc.getSenders()) {
          if (sender.track && ids.has(sender.track.id)) {
            pc.removeTrack(sender);
          }
        }
      }
      localCamRef.current = null;
    }
    if (rawMediaRef.current) {
      rawMediaRef.current.getTracks().forEach((t) => t.stop());
      rawMediaRef.current = null;
    }
    if (localScreenRef.current) {
      const ids = new Set(localScreenRef.current.getTracks().map((t) => t.id));
      for (const pc of pcsRef.current.values()) {
        for (const sender of pc.getSenders()) {
          if (sender.track && ids.has(sender.track.id)) {
            pc.removeTrack(sender);
          }
        }
      }
      localScreenRef.current.getTracks().forEach((t) => t.stop());
      localScreenRef.current = null;
    }
    screenCleanupRef.current?.();
    screenCleanupRef.current = null;
    setLocalCamStream(null);
    setLocalScreenStream(null);
    setCamOn(false);
    setMicOn(false);
    setScreenSharing(false);
    setScreenAudioOn(false);
    await renegotiateAllPeers();
  };

  const startStageMedia = async (wantVideo: boolean, wantAudio: boolean) => {
    if (!wantVideo && !wantAudio) {
      setCamOn(false);
      setMicOn(false);
      onUpdateMediaState({ camOn: false, micOn: false });
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) return;
    let stream: MediaStream | null = null;
    try {
      stream = await acquireHighQualityMediaStream({
        video: wantVideo,
        audio: wantAudio,
        facingMode: facingModeRef.current,
      });
    } catch {
      if (wantVideo && wantAudio) {
        try {
          stream = await acquireHighQualityMediaStream({ video: false, audio: true });
          setMediaNotice('Camera unavailable — joined stage with audio only.');
        } catch {
          stream = null;
        }
      }
    }

    if (!stream) {
      setCamOn(false);
      setMicOn(false);
      onUpdateMediaState({ camOn: false, micOn: false });
      setMediaNotice(
        'Camera or microphone permission was blocked. Use Settings below to retry.'
      );
      return;
    }

    rawMediaRef.current = stream;
    const outbound = buildOutboundStream(stream, selectedLensRef.current);
    localCamRef.current = outbound;
    setLocalCamStream(outbound);

    const hasCam = stream.getVideoTracks().length > 0 && wantVideo;
    const hasMic = stream.getAudioTracks().length > 0 && wantAudio;
    setCamOn(hasCam);
    setMicOn(hasMic);
    onUpdateMediaState({ camOn: hasCam, micOn: hasMic });
    await renegotiateAllPeers();
  };

  useEffect(() => {
    registerRtcHandlers({
      onPeerJoined: (targetRoomId, peerUid) => {
        if (targetRoomId !== roomRef.current.id || peerUid === currentUser.uid) return;
        setTimeout(() => {
          if (!pcsRef.current.has(peerUid)) {
            void sendOfferToPeer(peerUid);
          }
        }, 250);
      },
      onPeerLeft: (targetRoomId, peerUid) => {
        if (targetRoomId !== roomRef.current.id) return;
        const pc = pcsRef.current.get(peerUid);
        if (pc) {
          pc.close();
          pcsRef.current.delete(peerUid);
        }
        setRemoteStreams((prev) => {
          const next = { ...prev };
          delete next[peerUid];
          return next;
        });
      },
      onRtcSignal: async (sig) => {
        if (sig.roomId !== roomRef.current.id) return;
        const peerUid = sig.fromUid;

        if (sig.signalType === 'ready') {
          await sendOfferToPeer(peerUid);
          return;
        }

        const pc = getOrCreatePeerConnection(peerUid);
        const polite = currentUser.uid < peerUid;

        if (sig.signalType === 'offer') {
          const data = sig.payload as {
            sdp: RTCSessionDescriptionInit;
            streamRoles?: Record<string, 'camera' | 'screen'>;
            trackRoles?: Record<string, 'camera' | 'screen'>;
          };
          if (data.streamRoles) {
            remoteStreamRolesRef.current.set(peerUid, data.streamRoles);
          }
          if (data.trackRoles) {
            remoteTrackRolesRef.current.set(peerUid, data.trackRoles);
          }

          const offerCollision =
            Boolean(makingOfferRef.current.get(peerUid)) || pc.signalingState !== 'stable';
          const ignoreOffer = !polite && offerCollision;
          ignoreOfferRef.current.set(peerUid, ignoreOffer);
          if (ignoreOffer) return;

          if (offerCollision && polite) {
            await pc.setLocalDescription({ type: 'rollback' }).catch(() => {});
          }

          try {
            await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
          } catch {
            return;
          }
          const queued = pendingIceRef.current.get(peerUid) || [];
          for (const ice of queued) {
            await pc.addIceCandidate(new RTCIceCandidate(ice)).catch(() => {});
          }
          pendingIceRef.current.delete(peerUid);

          syncLocalTracksToPc(pc);
          const answer = await pc.createAnswer();
          const boostedAnswerSdp = answer.sdp ? boostVideoSdpBitrate(answer.sdp) : answer.sdp;
          try {
            await pc.setLocalDescription(
              boostedAnswerSdp ? { type: answer.type, sdp: boostedAnswerSdp } : answer
            );
          } catch {
            await pc.setLocalDescription(answer);
          }
          onSendRtcSignal({
            toUid: peerUid,
            roomId: roomRef.current.id,
            signalType: 'answer',
            payload: {
              sdp: pc.localDescription,
              streamRoles: getLocalStreamRoles(),
              trackRoles: getLocalTrackRoles(),
            },
          });
        } else if (sig.signalType === 'answer') {
          const data = sig.payload as {
            sdp: RTCSessionDescriptionInit;
            streamRoles?: Record<string, 'camera' | 'screen'>;
            trackRoles?: Record<string, 'camera' | 'screen'>;
          };
          if (data.streamRoles) {
            remoteStreamRolesRef.current.set(peerUid, data.streamRoles);
          }
          if (data.trackRoles) {
            remoteTrackRolesRef.current.set(peerUid, data.trackRoles);
          }
          if (pc.signalingState !== 'have-local-offer') return;
          try {
            await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
          } catch {
            return;
          }
          const queued = pendingIceRef.current.get(peerUid) || [];
          for (const ice of queued) {
            await pc.addIceCandidate(new RTCIceCandidate(ice)).catch(() => {});
          }
          pendingIceRef.current.delete(peerUid);
        } else if (sig.signalType === 'ice') {
          const ice = sig.payload as RTCIceCandidateInit;
          if (pc.remoteDescription) {
            await pc.addIceCandidate(new RTCIceCandidate(ice)).catch(() => {});
          } else {
            const list = pendingIceRef.current.get(peerUid) || [];
            list.push(ice);
            pendingIceRef.current.set(peerUid, list);
          }
        }
      },
      onHostMuted: (targetRoomId, muted) => {
        if (targetRoomId !== roomRef.current.id) return;
        const nextMic = !muted;
        rawMediaRef.current?.getAudioTracks().forEach((t) => {
          t.enabled = nextMic;
        });
        localCamRef.current?.getAudioTracks().forEach((t) => {
          t.enabled = nextMic;
        });
        setMicOn(nextMic);
        setMediaNotice(muted ? 'Host muted your microphone.' : 'Host unmuted your microphone.');
      },
    });

    for (const p of roomRef.current.participants) {
      if (p.uid !== currentUser.uid) {
        onSendRtcSignal({
          toUid: p.uid,
          roomId: roomRef.current.id,
          signalType: 'ready',
          payload: null,
        });
      }
    }
  }, [room.id, currentUser.uid]);

  useEffect(() => {
    let active = true;

    const boot = async () => {
      if (isHost) {
        const wantCam = myParticipant?.camOn ?? false;
        const wantMic = myParticipant?.micOn ?? false;
        if (room.mode === 'screenshare') {
          await startStageMedia(false, wantMic);
          if (active) await startScreenShare();
        } else {
          await startStageMedia(wantCam, wantMic);
        }
      }
    };

    void boot();

    const peerTiers = new Map<string, { tier: VideoResolutionTier; streak: number }>();
    const adaptTimer = window.setInterval(() => {
      if (!active) return;
      const screenIds = new Set(localScreenRef.current?.getTracks().map((t) => t.id) || []);
      pcsRef.current.forEach((pc, peerUid) => {
        if (pc.connectionState !== 'connected') return;
        void collectAdaptiveCallMetrics(pc)
          .then((metrics) => {
            const state = peerTiers.get(peerUid) || { tier: '1080p', streak: 0 };
            const { nextTier, nextHealthyStreak } = evaluateAdaptiveQualityTier(
              state.tier,
              metrics,
              state.streak
            );
            peerTiers.set(peerUid, { tier: nextTier, streak: nextHealthyStreak });
            if (nextTier !== state.tier) {
              tuneVideoSendersForHD(pc, screenIds, nextTier);
            }
          })
          .catch(() => {});
      });
    }, 3000);

    return () => {
      active = false;
      window.clearInterval(adaptTimer);
      lensPipelineRef.current?.destroy();
      rawMediaRef.current?.getTracks().forEach((t) => t.stop());
      localScreenRef.current?.getTracks().forEach((t) => t.stop());
      screenCleanupRef.current?.();
      screenCleanupRef.current = null;
      for (const pc of pcsRef.current.values()) {
        pc.close();
      }
      pcsRef.current.clear();
    };
  }, [room.id]);

  useEffect(() => {
    const prev = prevRoleRef.current;
    prevRoleRef.current = myRole;
    if (prev === 'watcher' && myRole === 'stage') {
      setMediaNotice('Host pulled you up onto stage!');
      void startStageMedia(true, true);
    } else if (prev === 'stage' && myRole === 'watcher') {
      setMediaNotice('Moved back to watchers list.');
      setSettingsOpen(false);
      void stopAllLocalMedia();
    }
  }, [myRole]);

  useEffect(() => {
    setTitleDraft(room.title);
  }, [room.title]);

  useEffect(() => {
    floatingChatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    panelChatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatMessages.length, overlayMode]);

  const unlockRemoteAudio = () => {
    setAutoplayBlocked(false);
    document.querySelectorAll('audio, video').forEach((el) => {
      const media = el as HTMLMediaElement;
      if (!media.muted) {
        media.play().catch(() => {});
      }
    });
  };
  unlockRemoteAudioRef.current = unlockRemoteAudio;

  const toggleMic = async () => {
    if (!isOnStage) {
      setMediaNotice('Waiting for host to pull you up to enable mic.');
      return;
    }
    if (!rawMediaRef.current || rawMediaRef.current.getAudioTracks().length === 0) {
      try {
        const audioStream = await acquireHighQualityMediaStream({ video: false, audio: true });
        if (!rawMediaRef.current) {
          rawMediaRef.current = audioStream;
        } else {
          audioStream.getAudioTracks().forEach((t) => rawMediaRef.current!.addTrack(t));
        }
        const outbound = buildOutboundStream(rawMediaRef.current, selectedLensRef.current);
        localCamRef.current = outbound;
        setLocalCamStream(outbound);
        setMicOn(true);
        onUpdateMediaState({ micOn: true });
        await renegotiateAllPeers();
      } catch {
        setMediaNotice('Microphone permission was blocked.');
      }
      return;
    }

    const next = !micOn;
    rawMediaRef.current.getAudioTracks().forEach((t) => {
      t.enabled = next;
    });
    localCamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = next;
      const rawFallback = getRawAudioFallbackTrack(t);
      if (rawFallback) rawFallback.enabled = next;
    });
    setMicOn(next);
    onUpdateMediaState({ micOn: next });
  };
  toggleMicRef.current = toggleMic;

  const toggleCam = async () => {
    if (!isOnStage) {
      setMediaNotice('Waiting for host to pull you up to turn on camera.');
      return;
    }
    if (!rawMediaRef.current || rawMediaRef.current.getVideoTracks().length === 0) {
      try {
        const videoStream = await acquireHighQualityMediaStream({
          video: true,
          audio: false,
          facingMode: facingModeRef.current,
        });
        if (!rawMediaRef.current) {
          rawMediaRef.current = videoStream;
        } else {
          videoStream.getVideoTracks().forEach((t) => rawMediaRef.current!.addTrack(t));
        }
        const outbound = buildOutboundStream(rawMediaRef.current, selectedLensRef.current);
        localCamRef.current = outbound;
        setLocalCamStream(outbound);
        setCamOn(true);
        onUpdateMediaState({ camOn: true });
        await replaceOrRenegotiateVideoTrack(outbound.getVideoTracks()[0] || null, outbound);
      } catch {
        setMediaNotice('Camera permission was blocked or no camera found.');
      }
      return;
    }

    const next = !camOn;
    rawMediaRef.current.getVideoTracks().forEach((t) => {
      t.enabled = next;
    });
    localCamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = next;
    });
    setCamOn(next);
    onUpdateMediaState({ camOn: next });
  };

  const reverseCamera = async () => {
    if (flippingCameraRef.current) return;
    const nextFacing: CameraFacing = facingModeRef.current === 'user' ? 'environment' : 'user';
    if (!isOnStage || !camOn) {
      facingModeRef.current = nextFacing;
      setFacingMode(nextFacing);
      setMediaNotice(`Camera set to ${nextFacing === 'user' ? 'front' : 'back'}.`);
      return;
    }

    flippingCameraRef.current = true;
    try {
      const currentRawTrack = rawMediaRef.current?.getVideoTracks()[0];
      const currentDeviceId = currentRawTrack?.getSettings?.().deviceId;

      const result = await acquireCameraStreamForFacing(nextFacing, currentDeviceId, () => {
        rawMediaRef.current?.getVideoTracks().forEach((t) => {
          rawMediaRef.current?.removeTrack(t);
          t.stop();
        });
      });

      if (!result) {
        setMediaNotice('Only one camera is available on this device.');
        return;
      }

      const remainingOldTracks = (rawMediaRef.current?.getVideoTracks() || []).filter(
        (t) => t.id !== result.track.id
      );
      remainingOldTracks.forEach((t) => {
        rawMediaRef.current?.removeTrack(t);
        t.stop();
      });

      if (!rawMediaRef.current) {
        rawMediaRef.current = new MediaStream([result.track]);
      } else {
        rawMediaRef.current.addTrack(result.track);
      }

      const outbound = buildOutboundStream(rawMediaRef.current, selectedLensRef.current);
      localCamRef.current = outbound;
      setLocalCamStream(outbound);
      facingModeRef.current = result.facing;
      setFacingMode(result.facing);

      const activeVideoTrack = outbound.getVideoTracks()[0] || result.track;
      await replaceOrRenegotiateVideoTrack(activeVideoTrack, outbound);
    } catch {
      setMediaNotice('Only one camera is available on this device.');
    } finally {
      flippingCameraRef.current = false;
    }
  };

  const selectLens = async (lens: LensId) => {
    setSelectedLens(lens);
    selectedLensRef.current = lens;
    if (!isOnStage || !rawMediaRef.current || rawMediaRef.current.getVideoTracks().length === 0) {
      return;
    }
    const outbound = buildOutboundStream(rawMediaRef.current, lens);
    localCamRef.current = outbound;
    setLocalCamStream(outbound);
    const activeVideoTrack = outbound.getVideoTracks()[0] || null;
    await replaceOrRenegotiateVideoTrack(activeVideoTrack, outbound);
  };

  const stopScreenShare = async () => {
    if (localScreenRef.current) {
      const trackIds = new Set(localScreenRef.current.getTracks().map((t) => t.id));
      for (const pc of pcsRef.current.values()) {
        for (const sender of pc.getSenders()) {
          if (sender.track && trackIds.has(sender.track.id)) {
            pc.removeTrack(sender);
          }
        }
      }
      localScreenRef.current.getTracks().forEach((t) => t.stop());
      localScreenRef.current = null;
    }
    screenCleanupRef.current?.();
    screenCleanupRef.current = null;
    setLocalScreenStream(null);
    setScreenSharing(false);
    setScreenAudioOn(false);
    onUpdateMediaState({ screenSharing: false, audioSharing: false });
    await renegotiateAllPeers();
  };

  const attachScreenStream = async (
    displayStream: MediaStream,
    noticeText?: string,
    cleanup?: () => void
  ) => {
    screenCleanupRef.current?.();
    screenCleanupRef.current = cleanup || null;

    const hasAudio = displayStream.getAudioTracks().length > 0;
    localScreenRef.current = displayStream;
    setLocalScreenStream(displayStream);
    setScreenSharing(true);
    setScreenAudioOn(hasAudio);
    setMediaNotice(
      noticeText ||
        (hasAudio
          ? 'Sharing screen with audio live.'
          : 'Screen live. Enable "Share audio" in picker to stream sound.')
    );

    onUpdateMediaState({ screenSharing: true, audioSharing: hasAudio });

    const videoTrack = displayStream.getVideoTracks()[0];
    if (videoTrack) {
      videoTrack.onended = () => {
        void stopScreenShare();
      };
    }

    await renegotiateAllPeers();
  };

  const startScreenShare = () => {
    if (!isOnStage) {
      setMediaNotice('Waiting for host to pull you up before sharing screen.');
      return;
    }
    setStageShareIssue(canUseNativeScreenShare() ? null : 'unsupported');
    setStageShareOpen(true);
  };

  const remoteSharer = stageParticipants.find(
    (p) => p.uid !== currentUser.uid && p.screenSharing && remoteStreams[p.uid]?.screenStream
  );
  const spotlightScreenStream =
    localScreenStream || (remoteSharer ? remoteStreams[remoteSharer.uid]?.screenStream : null);
  const spotlightSharerName = localScreenStream
    ? `${currentUser.displayName} (Screen)`
    : remoteSharer?.displayName || '';
  const spotlightHasAudio = localScreenStream
    ? screenAudioOn
    : Boolean(remoteSharer?.audioSharing);

  const videoStageParticipants = stageParticipants.filter((p) => {
    if (p.uid === currentUser.uid) {
      return camOn && Boolean(localCamStream?.getVideoTracks().some((t) => t.readyState === 'live'));
    }
    return p.camOn;
  });

  const camOffStageParticipants = stageParticipants.filter(
    (p) => !videoStageParticipants.some((vp) => vp.uid === p.uid)
  );

  const hasVideoGrid =
    videoStageParticipants.length > 0 ||
    Boolean(spotlightScreenStream) ||
    whiteboardState.active;

  const bannedFromLive = room.bannedFromLive || [];
  const activeChatBans = (room.chatBans || []).filter(
    (b) => b.mode === 'forever' || b.expiresAt === null || b.expiresAt > nowTs
  );
  const fiveMinChatBans = activeChatBans.filter((b) => b.mode === '5m');
  const foreverChatBans = activeChatBans.filter((b) => b.mode === 'forever');
  const bannedPeopleCount = new Set([
    ...bannedFromLive.map((b) => b.uid),
    ...activeChatBans.map((b) => b.uid),
  ]).size;
  const myChatBan = activeChatBans.find((b) => b.uid === currentUser.uid) || null;

  useEffect(() => {
    if (fiveMinChatBans.length === 0 && !myChatBan) return;
    setNowTs(Date.now());
    const id = setInterval(() => setNowTs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [fiveMinChatBans.length, Boolean(myChatBan)]);

  const formatBanRemaining = (expiresAt: number | null) => {
    if (expiresAt === null) return '';
    const remSec = Math.max(0, Math.ceil((expiresAt - nowTs) / 1000));
    const m = Math.floor(remSec / 60);
    const s = remSec % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  };

  const openCommenterModal = (m: RoomChatMessage) => {
    if (!m.uid || m.uid === 'moderator') return;
    const p = room.participants.find((part) => part.uid === m.uid);
    const liveBan = bannedFromLive.find((b) => b.uid === m.uid);
    const cBan = activeChatBans.find((b) => b.uid === m.uid);
    setModerationTarget({
      uid: m.uid,
      displayName: p?.displayName || liveBan?.displayName || cBan?.displayName || m.displayName,
      username: p?.username || liveBan?.username || cBan?.username || 'user',
      photoUrl: p?.photoUrl || liveBan?.photoUrl || cBan?.photoUrl || m.photoUrl,
    });
  };

  const openParticipantModal = (p: RoomParticipant) => {
    setModerationTarget({
      uid: p.uid,
      displayName: p.displayName,
      username: p.username,
      photoUrl: p.photoUrl,
    });
  };

  const handleChatSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (myChatBan) return;
    const clean = chatInput.trim();
    if (!clean) return;
    onSendChat(clean);
    setChatInput('');
  };

  const applyHorizontalSwipe = (dx: number, dy: number) => {
    if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy)) return;
    if (dx < -48) {
      // Swipe right-to-left: clean -> chat -> people
      setOverlayMode((cur) => (cur === 'clean' ? 'chat' : 'people'));
    } else if (dx > 48) {
      // Swipe left-to-right: people -> chat -> clean
      setOverlayMode((cur) => (cur === 'people' ? 'chat' : 'clean'));
    }
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-plato-board]')) return;
    const t = e.touches[0];
    swipeStartRef.current = { x: t.clientX, y: t.clientY };
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (!swipeStartRef.current) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - swipeStartRef.current.x;
    const dy = t.clientY - swipeStartRef.current.y;
    swipeStartRef.current = null;
    applyHorizontalSwipe(dx, dy);
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, input, textarea, a, [data-plato-board]')) return;
    swipeStartRef.current = { x: e.clientX, y: e.clientY };
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (e.pointerType !== 'mouse' || !swipeStartRef.current) return;
    const dx = e.clientX - swipeStartRef.current.x;
    const dy = e.clientY - swipeStartRef.current.y;
    swipeStartRef.current = null;
    applyHorizontalSwipe(dx, dy);
  };

  const handleShareRoom = async () => {
    const shareUrl =
      room.isPrivate && room.accessCode
        ? `${window.location.origin}/?live=${encodeURIComponent(room.id)}&code=${encodeURIComponent(room.accessCode)}`
        : `${window.location.origin}/?live=${encodeURIComponent(room.id)}`;
    if (navigator.share) {
      try {
        await navigator.share({
          title: room.title,
          text: room.isPrivate
            ? `Join my private live "${room.title}" on Knect`
            : `Join ${room.title} live on Knect`,
          url: shareUrl,
        });
        return;
      } catch {
        // fallback to clipboard
      }
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      setMediaNotice(
        room.isPrivate ? 'Private live link copied!' : 'Live link copied to share!'
      );
    } catch {
      setMediaNotice(`Share room ID: ${room.id}`);
    }
  };

  const handleTitleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = titleDraft.trim();
    if (!clean || !isHost) return;
    onUpdateRoomTitle(clean);
    setMediaNotice('Live title updated.');
  };

  const showSettingsButton = isOnStage || hasRaisedHand;

  const primaryVideoParticipant =
    videoStageParticipants.find(
      (p) => p.uid !== currentUser.uid && p.uid === room.hostUid && remoteStreams[p.uid]?.cameraStream
    ) ||
    videoStageParticipants.find(
      (p) => p.uid !== currentUser.uid && remoteStreams[p.uid]?.cameraStream
    ) ||
    (camOn && localCamStream ? myParticipant : undefined);

  const miniVideoStream =
    spotlightScreenStream ||
    (primaryVideoParticipant
      ? primaryVideoParticipant.uid === currentUser.uid
        ? localCamStream
        : remoteStreams[primaryVideoParticipant.uid]?.cameraStream || null
      : null);

  const miniFallbackParticipant =
    stageParticipants.find((p) => p.uid === room.hostUid) ||
    stageParticipants[0] ||
    room.participants[0];

  const miniMirror =
    !spotlightScreenStream &&
    primaryVideoParticipant?.uid === currentUser.uid &&
    facingMode === 'user';

  const handleMiniPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('button')) return;
    const rect = miniCardRef.current?.getBoundingClientRect();
    if (!rect) return;
    miniDragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: rect.left,
      origY: rect.top,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleMiniPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = miniDragRef.current;
    const rect = miniCardRef.current?.getBoundingClientRect();
    if (!drag || !rect) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) > 6) {
      drag.moved = true;
    }
    if (drag.moved) {
      const nextX = Math.max(8, Math.min(window.innerWidth - rect.width - 8, drag.origX + dx));
      const nextY = Math.max(8, Math.min(window.innerHeight - rect.height - 8, drag.origY + dy));
      setMiniPos({ x: nextX, y: nextY });
    }
  };

  const handleMiniPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = miniDragRef.current;
    miniDragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (drag && !drag.moved) {
      expandFromMini();
    }
  };

  const liveNotificationBar =
    minimized && callBarHost
      ? createPortal(
          <div
            role="button"
            tabIndex={0}
            onClick={expandFromMini}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                expandFromMini();
              }
            }}
            aria-label={`Return to live call ${room.title}`}
            className="w-full h-11 px-3 sm:px-5 bg-gradient-to-r from-[#0C2B22] via-[#10382C] to-[#0C2B22] border-b border-emerald-400/35 text-white flex items-center justify-between gap-2 shadow-lg cursor-pointer select-none"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="relative flex h-2.5 w-2.5 shrink-0">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-400" />
              </span>
              <span className="text-xs sm:text-sm font-bold truncate">{room.title}</span>
              <span className="font-mono-tabular text-[11px] font-semibold text-emerald-200 shrink-0">
                {room.participants.length} live
              </span>
              <span className="hidden md:inline text-[11px] text-emerald-200/75 truncate">
                · Tap to return
              </span>
            </div>

            <div
              className="flex items-center gap-1.5 shrink-0"
              onClick={(e) => e.stopPropagation()}
            >
              {isOnStage && (
                <button
                  type="button"
                  onClick={() => void toggleMic()}
                  aria-label={micOn ? 'Mute mic' : 'Unmute mic'}
                  className={`w-8 h-8 rounded-full flex items-center justify-center cursor-pointer ${
                    micOn
                      ? 'bg-white/15 hover:bg-white/25 text-white'
                      : 'bg-rose-600 text-white'
                  }`}
                >
                  {micOn ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
                </button>
              )}
              <button
                type="button"
                onClick={expandFromMini}
                aria-label="Return to live call"
                className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setConfirmMiniCloseOpen(true)}
                aria-label={isHost ? 'End live' : 'Leave live'}
                className="h-8 px-2.5 rounded-full bg-rose-600 hover:bg-rose-500 text-white font-semibold text-xs flex items-center gap-1 cursor-pointer"
              >
                <PhoneOff className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{isHost ? 'End' : 'Leave'}</span>
              </button>
            </div>
          </div>,
          callBarHost
        )
      : null;

  return (
    <>
      {liveNotificationBar}
      {/* Keep ALL remote stage participants' audio unconditionally mounted even when minimized */}
      {stageParticipants
        .filter((p) => p.uid !== currentUser.uid)
        .map((p) => (
          <RemoteAudioPlayer
            key={`aud_${p.uid}`}
            stream={remoteStreams[p.uid]?.cameraStream || null}
            minimized={minimized}
            onAutoplayBlocked={() => setAutoplayBlocked(true)}
          />
        ))}
      {remoteSharer && spotlightScreenStream && (
        <RemoteAudioPlayer
          stream={spotlightScreenStream}
          minimized={minimized}
          onAutoplayBlocked={() => setAutoplayBlocked(true)}
        />
      )}

      {minimized ? (
        <div
          ref={miniCardRef}
          onPointerDown={handleMiniPointerDown}
          onPointerMove={handleMiniPointerMove}
          onPointerUp={handleMiniPointerUp}
          onPointerCancel={() => {
            miniDragRef.current = null;
          }}
          style={
            miniPos
              ? { left: `${miniPos.x}px`, top: `${miniPos.y}px` }
              : undefined
          }
          className={`fixed z-40 w-[132px] sm:w-[152px] aspect-[3/4] rounded-2xl overflow-hidden bg-[#131620] border border-white/20 shadow-2xl select-none touch-none cursor-pointer group ${
            miniPos ? '' : 'bottom-24 right-3 sm:bottom-8 sm:right-6'
          }`}
        >
          {miniVideoStream ? (
            <StreamVideoPlayer
              stream={miniVideoStream}
              muted
              onAutoplayBlocked={() => setAutoplayBlocked(true)}
              className={`w-full h-full object-cover ${miniMirror ? '-scale-x-100' : ''}`}
            />
          ) : (
            <div className="w-full h-full bg-[#151822] flex flex-col items-center justify-center gap-2 p-2">
              {miniFallbackParticipant?.photoUrl ? (
                <img
                  src={miniFallbackParticipant.photoUrl}
                  alt={miniFallbackParticipant.displayName}
                  referrerPolicy="no-referrer"
                  className="w-14 h-14 rounded-full object-cover ring-2 ring-rose-500/80"
                />
              ) : (
                <div className="w-14 h-14 rounded-full bg-[#242838] flex items-center justify-center text-white font-bold text-lg">
                  {room.title.slice(0, 1).toUpperCase()}
                </div>
              )}
              <span className="text-[11px] font-semibold text-zinc-200 truncate max-w-full">
                {miniFallbackParticipant?.displayName || room.title}
              </span>
            </div>
          )}

          {/* Top Floating Mini Overlay */}
          <div className="absolute inset-x-0 top-0 p-1.5 flex items-center justify-between bg-gradient-to-b from-black/75 to-transparent">
            <span className="px-2 py-0.5 rounded-full bg-rose-600/90 text-white text-[10px] font-bold flex items-center gap-1">
              <Eye className="w-2.5 h-2.5" />
              <span className="font-mono-tabular">{room.participants.length}</span>
            </span>
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                setConfirmMiniCloseOpen(true);
              }}
              aria-label={isHost ? 'End live' : 'Leave live'}
              title={isHost ? 'End live' : 'Leave live'}
              className="w-6 h-6 rounded-full bg-black/65 hover:bg-rose-600 text-white flex items-center justify-center cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Bottom Floating Mini Overlay */}
          <div className="absolute inset-x-0 bottom-0 px-2 py-1.5 bg-gradient-to-t from-black/85 via-black/45 to-transparent flex items-center justify-between gap-1">
            <span className="text-[10px] font-semibold text-white truncate">
              {room.title}
            </span>
            <Maximize2 className="w-3 h-3 text-white/85 shrink-0" />
          </div>

          {autoplayBlocked && (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                unlockRemoteAudio();
              }}
              className="absolute inset-x-2 bottom-7 py-1 rounded-full bg-amber-300 text-zinc-950 text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer"
            >
              <Volume2 className="w-3 h-3" />
              <span>Sound</span>
            </button>
          )}
        </div>
      ) : (
        <div
          onPointerDownCapture={() => ensureOverlayHistoryActivated('live', room.id)}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerUp}
          className="fixed inset-0 z-50 h-[100dvh] w-screen overflow-hidden bg-[#090A0F] text-zinc-100 flex flex-col select-none touch-pan-y"
        >
          {/* Full-Screen Live Stage (Back to Floating Window + Clean Participant Count on Top) */}
          <div className="flex-1 min-h-0 relative overflow-hidden p-1.5 sm:p-2.5 flex flex-col gap-2">
            <div className="pointer-events-none absolute top-3 left-3 z-30 flex items-center gap-2">
              <button
                type="button"
                onClick={minimizeToFloating}
                aria-label="Back to app"
                title="Minimize to floating window"
                className="pointer-events-auto w-[34px] h-[34px] rounded-full bg-black/55 hover:bg-black/75 backdrop-blur-md border border-white/10 text-white flex items-center justify-center cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>

              <div className="relative min-h-[34px] px-3 rounded-full bg-black/55 backdrop-blur-md border border-white/10 text-white text-xs font-semibold flex items-center gap-1.5">
                {room.isPrivate && (
                  <Lock className="w-3 h-3 text-amber-300 shrink-0" />
                )}
                <Eye className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                <span className="font-mono-tabular">{room.participants.length}</span>
                {isHost && raisedCount > 0 && (
                  <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse shrink-0" />
                )}
              </div>

              {autoplayBlocked && (
                <button
                  type="button"
                  onClick={unlockRemoteAudio}
                  className="pointer-events-auto min-h-[34px] px-3 rounded-full bg-amber-300 text-zinc-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  <span>Tap for Sound</span>
                </button>
              )}
            </div>

            {/* Top-Right Whiteboard, Games & Quick Settings Controls inside Live */}
            {overlayMode !== 'people' && (
              <div className="pointer-events-none absolute top-3 right-3 z-30 flex items-center gap-1.5">
                {canToggleWhiteboard && (
                  <button
                    type="button"
                    onClick={() =>
                      whiteboardState.active ? onStopWhiteboard() : onStartWhiteboard()
                    }
                    aria-label={whiteboardState.active ? 'Hide Whiteboard' : 'Open Whiteboard'}
                    title={whiteboardState.active ? 'Close Whiteboard' : 'Open Live Whiteboard'}
                    className={`pointer-events-auto min-h-[34px] px-3 rounded-full backdrop-blur-md border text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors ${
                      whiteboardState.active
                        ? 'bg-emerald-500/90 border-emerald-300/60 text-zinc-950'
                        : 'bg-black/55 hover:bg-black/75 border-white/15 text-white'
                    }`}
                  >
                    <PenTool className="w-3.5 h-3.5 shrink-0" />
                    <span className="hidden sm:inline">Board</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setGamePickerOpen(true)}
                  aria-label="Plato Games"
                  title="Select Plato Game"
                  className={`pointer-events-auto min-h-[34px] px-3 rounded-full backdrop-blur-md border text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors ${
                    roomGame
                      ? 'bg-violet-600/90 border-violet-400/50 text-white'
                      : 'bg-black/55 hover:bg-black/75 border-white/15 text-white'
                  }`}
                >
                  <Gamepad2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Games</span>
                </button>

                {showSettingsButton && (
                  <button
                    type="button"
                    onClick={() => setSettingsOpen((v) => !v)}
                    aria-label="Live settings"
                    title="Camera, mic, screen & lenses"
                    className={`pointer-events-auto w-[34px] h-[34px] rounded-full backdrop-blur-md border flex items-center justify-center cursor-pointer shrink-0 ${
                      settingsOpen
                        ? 'bg-white text-zinc-950 border-white'
                        : 'bg-black/55 hover:bg-black/75 border-white/15 text-white'
                    }`}
                  >
                    <Settings className="w-4 h-4" />
                  </button>
                )}
              </div>
            )}

        {/* Transient Notice Toast */}
        {mediaNotice && (
          <div className="absolute top-14 left-1/2 -translate-x-1/2 z-50 max-w-[90vw] px-3.5 py-1.5 rounded-full bg-black/80 backdrop-blur-md border border-white/10 text-xs text-zinc-200 flex items-center gap-2">
            <span className="truncate">{mediaNotice}</span>
            <button
              type="button"
              onClick={() => setMediaNotice(null)}
              className="text-zinc-400 hover:text-white cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Floating Emoji Reactions */}
        <div className="pointer-events-none absolute bottom-20 right-4 z-30 flex flex-col items-end gap-1.5">
          {floatingReactions.map((r) => (
            <div
              key={r.id}
              className="animate-float-up flex items-center gap-1.5 px-3 py-1 rounded-full bg-black/65 backdrop-blur-md text-white text-xs"
            >
              <span className="text-base">{r.emoji}</span>
              <span className="font-medium">{r.displayName}</span>
            </div>
          ))}
        </div>

        {roomGame ? (
          <div className="flex-1 min-h-0 flex flex-col gap-2">
            {/* Compact Speaker Strip Clearing Top-Left Back & Top-Right Games/Settings */}
            <div className="pl-[104px] pr-[136px] min-h-[40px] flex items-center gap-2 overflow-x-auto no-scrollbar shrink-0">
              {stageParticipants.map((p) => {
                const isMe = p.uid === currentUser.uid;
                const stream = isMe
                  ? localCamStream
                  : remoteStreams[p.uid]?.cameraStream || null;
                const showVid =
                  (isMe ? camOn : p.camOn) &&
                  Boolean(stream?.getVideoTracks().some((t) => t.readyState === 'live'));
                return (
                  <div
                    key={p.uid}
                    className="h-9 pl-1 pr-2.5 rounded-full bg-[#161924]/90 border border-white/10 flex items-center gap-1.5 shrink-0"
                  >
                    <div className="w-7 h-7 rounded-full overflow-hidden bg-[#222636] shrink-0">
                      {showVid && stream ? (
                        <StreamVideoPlayer
                          stream={stream}
                          muted
                          className={`w-full h-full object-cover ${
                            isMe && facingMode === 'user' ? '-scale-x-100' : ''
                          }`}
                        />
                      ) : (
                        <img
                          src={p.photoUrl || currentUser.photoUrl}
                          alt={p.displayName}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      )}
                    </div>
                    <span className="text-[11px] font-semibold text-white max-w-[70px] truncate">
                      {p.displayName}
                    </span>
                    {p.micOn ? (
                      <Mic className="w-3 h-3 text-emerald-400 shrink-0" />
                    ) : (
                      <MicOff className="w-3 h-3 text-rose-400 shrink-0" />
                    )}
                  </div>
                );
              })}
            </div>

            <div data-plato-board className="flex-1 min-h-0 flex flex-col">
              <PlatoGameStage
                game={roomGame}
                currentUid={currentUser.uid}
                isHost={isHost}
                roomParticipants={room.participants}
                chatUnreadCount={gameChatUnreadCount}
                onOpenChat={() => setGameChatOpen((v) => !v)}
                onJoinSeat={onJoinGameSeat}
                onAssignPlayer={onAssignGamePlayer}
                onRemovePlayer={onRemoveGamePlayer}
                onAddBot={onAddGameBot}
                onSetMaxPlayers={onSetGameMaxPlayers}
                onBeginGame={onBeginRoomGame}
                onAction={onSendGameAction}
                onResetGame={onResetRoomGame}
                onCloseGame={onCloseRoomGame}
                onOpenPicker={() => setGamePickerOpen(true)}
              />
            </div>

            {gameChatOpen && (
              <div
                data-plato-board
                className="fixed inset-x-3 sm:inset-x-auto sm:right-4 bottom-20 z-50 sm:w-[360px] max-h-[54dvh] bg-[#10131C]/95 backdrop-blur-xl border border-white/15 rounded-3xl shadow-2xl flex flex-col overflow-hidden"
              >
                <div className="px-3.5 py-2.5 border-b border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <MessageCircle className="w-4 h-4 text-violet-300 shrink-0" />
                    <span className="font-display text-xs font-bold text-white truncate">
                      Live Chat
                    </span>
                    <span className="text-[10px] text-zinc-400">
                      ({chatMessages.length})
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setGameChatOpen(false)}
                    aria-label="Close live chat"
                    className="w-7 h-7 rounded-full bg-white/10 hover:bg-white/20 text-zinc-200 flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex-1 min-h-[140px] overflow-y-auto px-3 py-2.5 space-y-2">
                  {chatMessages.length === 0 ? (
                    <p className="text-center text-xs text-zinc-500 py-6">
                      No messages in live yet. Say hi!
                    </p>
                  ) : (
                    chatMessages.map((m) => {
                      const isMine = m.uid === currentUser.uid;
                      const clickable = Boolean(m.uid && m.uid !== 'moderator');
                      return (
                        <button
                          key={m.id}
                          type="button"
                          disabled={!clickable}
                          onClick={() => openCommenterModal(m)}
                          className={`w-full text-left flex items-start gap-2 text-xs ${
                            clickable ? 'cursor-pointer group' : 'cursor-default'
                          }`}
                        >
                          <img
                            src={m.photoUrl || currentUser.photoUrl}
                            alt={m.displayName}
                            referrerPolicy="no-referrer"
                            className="w-6 h-6 rounded-full object-cover shrink-0 mt-0.5 ring-1 ring-white/10 group-hover:ring-white/40"
                          />
                          <div className="min-w-0 flex-1 bg-white/[0.05] group-hover:bg-white/[0.1] rounded-2xl px-2.5 py-1.5 transition-colors">
                            <span
                              className={`font-bold mr-1.5 ${
                                isMine ? 'text-violet-300' : 'text-zinc-200'
                              }`}
                            >
                              {m.displayName}
                            </span>
                            <span className="text-zinc-100 break-words">{m.text}</span>
                          </div>
                        </button>
                      );
                    })
                  )}
                  <div ref={gameChatEndRef} />
                </div>

                {myChatBan ? (
                  <div className="p-2.5 border-t border-white/[0.08] bg-rose-500/15 text-rose-200 text-xs flex items-center gap-2 shrink-0">
                    <MessageSquareOff className="w-4 h-4 shrink-0 text-rose-300" />
                    <span className="truncate">
                      {myChatBan.mode === 'forever'
                        ? 'You are banned from chatting forever in this live.'
                        : `Chat banned · ${formatBanRemaining(myChatBan.expiresAt)} remaining`}
                    </span>
                  </div>
                ) : (
                  <form
                    onSubmit={handleChatSubmit}
                    className="p-2.5 border-t border-white/[0.08] flex items-center gap-2 shrink-0"
                  >
                    <input
                      type="text"
                      maxLength={300}
                      value={chatInput}
                      onChange={(e) => setChatInput(e.target.value)}
                      placeholder="Message in live..."
                      className="flex-1 min-w-0 min-h-[38px] px-3.5 rounded-full bg-[#191C26] border border-white/10 text-xs text-white placeholder:text-zinc-400 focus:outline-none focus:border-violet-500"
                    />
                    <button
                      type="submit"
                      disabled={!chatInput.trim()}
                      aria-label="Send live message"
                      className="min-w-[38px] min-h-[38px] rounded-full bg-white text-zinc-950 disabled:opacity-40 flex items-center justify-center cursor-pointer shrink-0"
                    >
                      <Send className="w-4 h-4" />
                    </button>
                  </form>
                )}
              </div>
            )}
          </div>
        ) : (
          <>
            {/* Interactive Collaborative Live Whiteboard Spotlight */}
            {whiteboardState.active && (
              <div
                data-plato-board
                className={`relative w-full min-h-0 flex flex-col pt-10 sm:pt-11 ${
                  expandedStage ? 'flex-1' : 'flex-[1.7]'
                }`}
              >
                <LiveWhiteboardBoard
                  whiteboard={whiteboardState}
                  currentUid={currentUser.uid}
                  currentDisplayName={currentUser.displayName}
                  canEdit={canEditWhiteboard}
                  onAddStroke={onSendWhiteboardStroke}
                  onUndo={onUndoWhiteboardStroke}
                  onClear={onClearWhiteboard}
                  onStop={canEditWhiteboard ? onStopWhiteboard : undefined}
                />
              </div>
            )}

            {/* Screen Share Spotlight (when active and whiteboard not occupying primary focus) */}
            {spotlightScreenStream && !whiteboardState.active && (
              <div
                className={`relative w-full min-h-0 rounded-2xl overflow-hidden bg-black border border-white/10 ${
                  expandedStage ? 'flex-1' : 'flex-[1.6]'
                }`}
              >
                <StreamVideoPlayer
                  stream={spotlightScreenStream}
                  muted
                  onAutoplayBlocked={() => setAutoplayBlocked(true)}
                  className="w-full h-full object-contain bg-black"
                />
                <div className="absolute bottom-2.5 left-2.5 px-3 py-1 rounded-full bg-black/70 backdrop-blur-md text-white text-xs font-semibold flex items-center gap-2">
                  <MonitorUp className="w-3.5 h-3.5 text-emerald-400" />
                  <span>{spotlightSharerName}</span>
                  {spotlightHasAudio && (
                    <span className="inline-flex items-center gap-1 text-emerald-300">
                      <Volume2 className="w-3.5 h-3.5" />
                      Audio
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setExpandedStage((v) => !v)}
                  aria-label="Toggle fullscreen screen share"
                  className="absolute bottom-2.5 right-2.5 min-w-[36px] min-h-[36px] rounded-full bg-black/70 text-white flex items-center justify-center cursor-pointer"
                >
                  {expandedStage ? (
                    <Minimize2 className="w-4 h-4" />
                  ) : (
                    <Maximize2 className="w-4 h-4" />
                  )}
                </button>
              </div>
            )}

            {/* WhatsApp-Style Zero-Scroll Video Grid OR Centered Audio Stage */}
            {hasVideoGrid ? (
              videoStageParticipants.length > 0 && !((spotlightScreenStream || whiteboardState.active) && expandedStage) && (
                <div
                  className={`min-h-0 w-full grid gap-1.5 sm:gap-2 ${
                    spotlightScreenStream || whiteboardState.active
                      ? `h-28 sm:h-36 shrink-0 ${getSpotlightStripGridClass(videoStageParticipants.length)}`
                      : `flex-1 ${getZeroScrollGridClass(videoStageParticipants.length)}`
                  }`}
                >
                  {videoStageParticipants.map((p) => {
                    const isMe = p.uid === currentUser.uid;
                    const stream = isMe
                      ? localCamStream
                      : remoteStreams[p.uid]?.cameraStream || null;
                    const hasLiveVideo = Boolean(
                      stream && stream.getVideoTracks().some((t) => t.readyState === 'live')
                    );
                    const isFriend = friendUids.has(p.uid);

                    return (
                      <div
                        key={p.uid}
                        className="relative w-full h-full min-h-0 min-w-0 rounded-2xl overflow-hidden bg-[#151822] border border-white/10"
                      >
                        {hasLiveVideo && stream ? (
                          <StreamVideoPlayer
                            stream={stream}
                            muted
                            onAutoplayBlocked={() => setAutoplayBlocked(true)}
                            className={`w-full h-full object-cover ${
                              isMe && facingMode === 'user' ? '-scale-x-100' : ''
                            }`}
                          />
                        ) : (
                          <div className="w-full h-full flex flex-col items-center justify-center gap-2 bg-[#161924]">
                            <img
                              src={p.photoUrl || currentUser.photoUrl}
                              alt={p.displayName}
                              referrerPolicy="no-referrer"
                              className="w-16 h-16 rounded-full object-cover ring-2 ring-white/20"
                            />
                            <span className="text-[11px] text-zinc-400">Connecting video...</span>
                          </div>
                        )}

                        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/35 to-transparent p-2.5 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-xs font-bold text-white truncate">
                              {p.displayName} {isMe ? '(You)' : ''}
                            </span>
                            {p.uid === room.hostUid && (
                              <span className="px-1.5 py-0.5 rounded bg-white/20 text-[10px] font-semibold text-white shrink-0">
                                Host
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            {isHost && !isMe && (
                              <button
                                type="button"
                                onClick={() => onMoveToWatcher(p.uid)}
                                title="Move to watchers"
                                className="w-7 h-7 rounded-full bg-black/65 hover:bg-amber-400 hover:text-zinc-950 text-zinc-200 flex items-center justify-center cursor-pointer"
                              >
                                <ArrowDownCircle className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {!isMe && !isFriend && !p.uid.startsWith('community_') && (
                              <button
                                type="button"
                                onClick={() => onAddParticipantFriend(p)}
                                aria-label={`Add ${p.displayName}`}
                                className="w-7 h-7 rounded-full bg-white text-zinc-950 flex items-center justify-center hover:bg-zinc-200 cursor-pointer"
                              >
                                <UserPlus className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <span
                              className={`w-7 h-7 rounded-full flex items-center justify-center ${
                                p.micOn ? 'bg-black/55 text-white' : 'bg-rose-600 text-white'
                              }`}
                            >
                              {p.micOn ? (
                                <Mic className="w-3.5 h-3.5" />
                              ) : (
                                <MicOff className="w-3.5 h-3.5" />
                              )}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )
            ) : (
              /* Audio-Only Stage Fallback (when nobody currently has camera ON) */
              <div className="flex-1 min-h-0 flex flex-wrap items-center justify-center gap-5 p-6">
                {stageParticipants.map((p) => {
                  const isMe = p.uid === currentUser.uid;
                  return (
                    <div
                      key={p.uid}
                      className="flex flex-col items-center gap-2 text-center"
                    >
                      <div className="relative">
                        <img
                          src={p.photoUrl || currentUser.photoUrl}
                          alt={p.displayName}
                          referrerPolicy="no-referrer"
                          className={`w-22 h-22 sm:w-26 sm:h-26 rounded-full object-cover ring-4 ${
                            p.micOn ? 'ring-emerald-400/60' : 'ring-white/15'
                          }`}
                        />
                        <span
                          className={`absolute -bottom-1 -right-1 w-7 h-7 rounded-full flex items-center justify-center border-2 border-[#090A0F] ${
                            p.micOn ? 'bg-emerald-500 text-zinc-950' : 'bg-rose-600 text-white'
                          }`}
                        >
                          {p.micOn ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
                        </span>
                      </div>
                      <div className="flex items-center gap-1">
                        <span className="text-xs font-bold text-white">
                          {p.displayName} {isMe ? '(You)' : ''}
                        </span>
                        {p.uid === room.hostUid && (
                          <span className="px-1.5 py-0.5 rounded bg-white/15 text-[10px] text-zinc-200">
                            Host
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {/* Camera-Off Stage Participants as Small Side Avatar Bubbles (when video call is active) */}
        {!roomGame && hasVideoGrid && camOffStageParticipants.length > 0 && (
          <div className="absolute right-2.5 top-16 z-20 flex flex-col items-end gap-2 max-h-[52dvh] overflow-y-auto py-1">
            {camOffStageParticipants.map((p) => {
              const isMe = p.uid === currentUser.uid;
              const expanded = selectedBubbleUid === p.uid;
              return (
                <div key={p.uid} className="flex items-center gap-1.5">
                  {expanded && (
                    <div className="px-2.5 py-1.5 rounded-2xl bg-black/80 backdrop-blur-md border border-white/10 flex items-center gap-2 text-xs text-white">
                      <span className="font-semibold truncate max-w-[90px]">
                        {p.displayName}
                      </span>
                      {isHost && !isMe && (
                        <button
                          type="button"
                          onClick={() => onMoveToWatcher(p.uid)}
                          className="text-amber-300 hover:text-amber-200 cursor-pointer"
                          title="Move to watchers"
                        >
                          <ArrowDownCircle className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {!isMe && !friendUids.has(p.uid) && !p.uid.startsWith('community_') && (
                        <button
                          type="button"
                          onClick={() => onAddParticipantFriend(p)}
                          className="text-white hover:text-zinc-300 cursor-pointer"
                          title="Add friend"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedBubbleUid((cur) => (cur === p.uid ? null : p.uid))}
                    className="relative group cursor-pointer"
                    title={`${p.displayName} (Camera off)`}
                  >
                    <img
                      src={p.photoUrl || currentUser.photoUrl}
                      alt={p.displayName}
                      referrerPolicy="no-referrer"
                      className={`w-11 h-11 rounded-full object-cover ring-2 shadow-lg ${
                        p.micOn ? 'ring-emerald-400' : 'ring-white/30'
                      }`}
                    />
                    <span
                      className={`absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full flex items-center justify-center border border-[#090A0F] ${
                        p.micOn ? 'bg-emerald-500 text-zinc-950' : 'bg-rose-600 text-white'
                      }`}
                    >
                      {p.micOn ? (
                        <Mic className="w-2.5 h-2.5" />
                      ) : (
                        <MicOff className="w-2.5 h-2.5" />
                      )}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* DEFAULT STATE ('chat'): Transparent Floating Messages Directly Over the Video Screen */}
        {overlayMode === 'chat' && !roomGame && (
          <div className="pointer-events-none absolute left-3 right-16 bottom-3 z-20 flex flex-col justify-end gap-2 max-h-[38dvh]">
            <div className="pointer-events-auto overflow-y-auto no-scrollbar space-y-1.5 pr-1">
              {chatMessages.map((m) => {
                const clickable = Boolean(m.uid && m.uid !== 'moderator');
                return (
                  <div key={m.id} className="flex justify-start">
                    <button
                      type="button"
                      disabled={!clickable}
                      onClick={() => openCommenterModal(m)}
                      className={`inline-flex items-start gap-2 max-w-full px-3 py-1.5 rounded-2xl bg-black/45 backdrop-blur-sm text-left text-xs text-white transition-colors ${
                        clickable ? 'hover:bg-black/65 cursor-pointer' : 'cursor-default'
                      }`}
                    >
                      <img
                        src={m.photoUrl || currentUser.photoUrl}
                        alt={m.displayName}
                        referrerPolicy="no-referrer"
                        className="w-5 h-5 rounded-full object-cover shrink-0 mt-0.5"
                      />
                      <div className="min-w-0 leading-snug">
                        <span className="font-bold text-zinc-100 mr-1.5">{m.displayName}</span>
                        <span className="text-zinc-100/95 break-words">{m.text}</span>
                      </div>
                    </button>
                  </div>
                );
              })}
              <div ref={floatingChatEndRef} />
            </div>

            <div className="pointer-events-auto flex items-center gap-1.5">
              {['🔥', '❤️', '😂', '👏'].map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => onSendReaction(emoji)}
                  className="w-8 h-8 rounded-full bg-black/45 backdrop-blur-sm hover:bg-black/65 text-sm flex items-center justify-center cursor-pointer"
                >
                  {emoji}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* FULL-HEIGHT PARTIAL-WIDTH PANEL ('people'): Occupies top-to-bottom on right, leaves left side as Live screen */}
      <aside
        className={`fixed top-0 bottom-0 right-0 z-40 w-[80vw] max-w-[350px] bg-[#0F1219]/92 backdrop-blur-xl border-l border-white/12 shadow-2xl flex flex-col transition-all duration-250 ease-out ${
          overlayMode === 'people'
            ? 'translate-x-0 opacity-100 pointer-events-auto'
            : 'translate-x-full opacity-0 pointer-events-none'
        }`}
      >
        {/* Top Action Buttons: Invite | Games | Settings | Share | Report */}
        <div className="px-3 pt-3 pb-2.5 border-b border-white/[0.08] space-y-2.5 shrink-0">
          <div className="grid grid-cols-5 gap-1">
            <button
              type="button"
              onClick={() => setPanelSubView((v) => (v === 'invite' ? 'main' : 'invite'))}
              className={`min-h-[44px] px-1 rounded-2xl flex flex-col items-center justify-center gap-1 text-[10px] font-semibold cursor-pointer ${
                panelSubView === 'invite'
                  ? 'bg-white text-zinc-950'
                  : 'bg-[#191D28] hover:bg-[#232838] text-zinc-200'
              }`}
            >
              <UserPlus className="w-4 h-4" />
              <span>Invite</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setPanelSubView('main');
                setGamePickerOpen(true);
              }}
              className={`min-h-[44px] px-1 rounded-2xl flex flex-col items-center justify-center gap-1 text-[10px] font-semibold cursor-pointer ${
                roomGame
                  ? 'bg-violet-600 text-white'
                  : 'bg-[#191D28] hover:bg-[#232838] text-zinc-200'
              }`}
            >
              <Gamepad2 className="w-4 h-4" />
              <span>Games</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setPanelSubView('main');
                setSettingsOpen(true);
              }}
              className="min-h-[44px] px-1 rounded-2xl bg-[#191D28] hover:bg-[#232838] text-zinc-200 flex flex-col items-center justify-center gap-1 text-[10px] font-semibold cursor-pointer"
            >
              <Settings className="w-4 h-4" />
              <span>Settings</span>
            </button>

            <button
              type="button"
              onClick={() => void handleShareRoom()}
              className="min-h-[44px] px-1 rounded-2xl bg-[#191D28] hover:bg-[#232838] text-zinc-200 flex flex-col items-center justify-center gap-1 text-[10px] font-semibold cursor-pointer"
            >
              <Share2 className="w-4 h-4" />
              <span>Share</span>
            </button>

            <button
              type="button"
              onClick={() => setPanelSubView((v) => (v === 'report' ? 'main' : 'report'))}
              className={`min-h-[44px] px-1 rounded-2xl flex flex-col items-center justify-center gap-1 text-[10px] font-semibold cursor-pointer ${
                panelSubView === 'report'
                  ? 'bg-rose-500 text-white'
                  : 'bg-[#191D28] hover:bg-[#232838] text-zinc-200'
              }`}
            >
              <Flag className="w-4 h-4" />
              <span>Report</span>
            </button>
          </div>

          {/* Title Input Below Top Row */}
          {isHost ? (
            <form onSubmit={handleTitleSave} className="flex items-center gap-1.5">
              <input
                type="text"
                maxLength={80}
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                placeholder="Enter live title..."
                className="flex-1 min-w-0 min-h-[38px] px-3 rounded-xl bg-[#171B25] border border-white/10 text-xs font-semibold text-white placeholder:text-zinc-500 focus:outline-none focus:border-violet-500"
              />
              {titleDraft.trim() !== room.title && titleDraft.trim().length > 0 && (
                <button
                  type="submit"
                  aria-label="Save live title"
                  className="min-w-[38px] min-h-[38px] rounded-xl bg-white text-zinc-950 flex items-center justify-center cursor-pointer shrink-0"
                >
                  <Check className="w-4 h-4" />
                </button>
              )}
            </form>
          ) : (
            <div className="px-3 py-2 rounded-xl bg-[#171B25] border border-white/[0.06]">
              <p className="font-display text-xs font-bold text-white truncate">{room.title}</p>
            </div>
          )}
        </div>

        {/* Subviews: Invite Friends OR Report OR Main Streamers/Watchers + Chat */}
        {panelSubView === 'invite' ? (
          <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-bold text-white">
                {isAdmin ? 'Invite Users (Moderator)' : 'Invite Friends (Add with Us)'}
              </span>
              <button
                type="button"
                onClick={() => setPanelSubView('main')}
                className="text-xs text-zinc-400 hover:text-white cursor-pointer"
              >
                Back
              </button>
            </div>
            {inviteCandidates.length === 0 ? (
              <p className="text-xs text-zinc-400 text-center py-6">
                Add friends first to invite them directly into your live!
              </p>
            ) : (
              inviteCandidates
                .filter((f) => f.uid !== currentUser.uid)
                .map((f) => {
                  const alreadyInRoom = room.participants.some((p) => p.uid === f.uid);
                  const sent = invitedUids.includes(f.uid);
                  return (
                    <div
                      key={f.uid}
                      className="p-2.5 rounded-2xl bg-[#181B25] flex items-center justify-between gap-2"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <img
                          src={f.photoUrl}
                          alt={f.displayName}
                          referrerPolicy="no-referrer"
                          className="w-9 h-9 rounded-full object-cover shrink-0"
                        />
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-white truncate">{f.displayName}</p>
                          <p className="text-[10px] text-zinc-400 truncate">@{f.username}</p>
                        </div>
                      </div>
                      {alreadyInRoom ? (
                        <span className="text-[11px] font-semibold text-emerald-400 shrink-0">
                          In room
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={sent}
                          onClick={() => {
                            onInviteFriend(f.uid);
                            setInvitedUids((prev) => [...prev, f.uid]);
                          }}
                          className={`min-h-[34px] px-3 rounded-full text-xs font-semibold cursor-pointer shrink-0 ${
                            sent
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'bg-white text-zinc-950 hover:bg-zinc-200'
                          }`}
                        >
                          {sent ? 'Invited' : 'Invite'}
                        </button>
                      )}
                    </div>
                  );
                })
            )}
          </div>
        ) : panelSubView === 'report' ? (
          <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-bold text-white">Report Live Room</span>
              <button
                type="button"
                onClick={() => setPanelSubView('main')}
                className="text-xs text-zinc-400 hover:text-white cursor-pointer"
              >
                Back
              </button>
            </div>
            {[
              'Inappropriate content',
              'Harassment or bullying',
              'Spam or scam',
              'Underage or safety concern',
            ].map((reason) => (
              <button
                key={reason}
                type="button"
                onClick={() => {
                  onReportRoom(room.id, reason);
                  setPanelSubView('main');
                  setMediaNotice('Report submitted. Thank you.');
                }}
                className="w-full min-h-[42px] px-3.5 rounded-2xl bg-[#181B25] hover:bg-rose-500/20 border border-white/[0.06] text-left text-xs font-medium text-zinc-200 cursor-pointer"
              >
                {reason}
              </button>
            ))}
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            {isHost && (
              <div className="px-3 pt-2.5 pb-1.5 border-b border-white/[0.06] grid grid-cols-2 gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setPeopleTab('active')}
                  className={`min-h-[34px] px-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    peopleTab === 'active'
                      ? 'bg-white text-zinc-950'
                      : 'bg-[#181B25] text-zinc-300 hover:bg-[#222634]'
                  }`}
                >
                  <span>In Live</span>
                  <span className="font-mono-tabular text-[11px]">({room.participants.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPeopleTab('banned')}
                  className={`min-h-[34px] px-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    peopleTab === 'banned'
                      ? 'bg-rose-500 text-white'
                      : 'bg-[#181B25] text-zinc-300 hover:bg-[#222634]'
                  }`}
                >
                  <Ban className="w-3.5 h-3.5 shrink-0" />
                  <span>Banned</span>
                  <span className="font-mono-tabular text-[11px]">({bannedPeopleCount})</span>
                </button>
              </div>
            )}

            {isHost && peopleTab === 'banned' ? (
              <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-4 border-b border-white/[0.08]">
                {bannedPeopleCount === 0 ? (
                  <div className="text-center py-8 space-y-1.5">
                    <ShieldCheck className="w-7 h-7 text-zinc-500 mx-auto" />
                    <p className="text-xs font-semibold text-zinc-300">No banned people</p>
                    <p className="text-[11px] text-zinc-500">
                      Anyone banned from this live or from chatting will appear here to unban.
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="space-y-1.5">
                      <div className="text-[10px] font-semibold text-zinc-400 uppercase tracking-wider px-1">
                        Banned from Live ({bannedFromLive.length})
                      </div>
                      {bannedFromLive.length === 0 ? (
                        <p className="text-[11px] text-zinc-500 px-1">None</p>
                      ) : (
                        bannedFromLive.map((b) => (
                          <div
                            key={`live_ban_${b.uid}`}
                            onClick={() => onUnbanParticipant(b.uid)}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                onUnbanParticipant(b.uid);
                              }
                            }}
                            className="p-2 rounded-2xl bg-[#181B25]/85 hover:bg-[#212534] border border-rose-500/20 flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <img
                                src={b.photoUrl || currentUser.photoUrl}
                                alt={b.displayName}
                                referrerPolicy="no-referrer"
                                className="w-8 h-8 rounded-full object-cover shrink-0"
                              />
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-white truncate">
                                  {b.displayName}
                                </p>
                                <p className="text-[10px] text-rose-300 truncate">
                                  Banned from live · Tap to unban
                                </p>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onUnbanParticipant(b.uid);
                              }}
                              className="h-7 px-2.5 rounded-full bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold text-[10px] cursor-pointer shrink-0"
                            >
                              Unban
                            </button>
                          </div>
                        ))
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <div className="text-[10px] font-semibold text-zinc-400 uppercase tracking-wider px-1">
                        Chat Banned · 5 Minutes ({fiveMinChatBans.length})
                      </div>
                      {fiveMinChatBans.length === 0 ? (
                        <p className="text-[11px] text-zinc-500 px-1">None</p>
                      ) : (
                        fiveMinChatBans.map((b) => (
                          <div
                            key={`chat_5m_${b.uid}`}
                            onClick={() => onUnbanParticipantChat(b.uid, '5m')}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                onUnbanParticipantChat(b.uid, '5m');
                              }
                            }}
                            className="p-2 rounded-2xl bg-[#181B25]/85 hover:bg-[#212534] border border-amber-400/20 flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <img
                                src={b.photoUrl || currentUser.photoUrl}
                                alt={b.displayName}
                                referrerPolicy="no-referrer"
                                className="w-8 h-8 rounded-full object-cover shrink-0"
                              />
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-white truncate">
                                  {b.displayName}
                                </p>
                                <p className="text-[10px] text-amber-300 truncate font-mono-tabular">
                                  5m chat ban · {formatBanRemaining(b.expiresAt)} left
                                </p>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onUnbanParticipantChat(b.uid, '5m');
                              }}
                              className="h-7 px-2.5 rounded-full bg-amber-300 hover:bg-amber-200 text-zinc-950 font-semibold text-[10px] cursor-pointer shrink-0"
                            >
                              Unban
                            </button>
                          </div>
                        ))
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <div className="text-[10px] font-semibold text-zinc-400 uppercase tracking-wider px-1">
                        Chat Banned · Forever ({foreverChatBans.length})
                      </div>
                      {foreverChatBans.length === 0 ? (
                        <p className="text-[11px] text-zinc-500 px-1">None</p>
                      ) : (
                        foreverChatBans.map((b) => (
                          <div
                            key={`chat_forever_${b.uid}`}
                            onClick={() => onUnbanParticipantChat(b.uid, 'forever')}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                onUnbanParticipantChat(b.uid, 'forever');
                              }
                            }}
                            className="p-2 rounded-2xl bg-[#181B25]/85 hover:bg-[#212534] border border-rose-500/20 flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <img
                                src={b.photoUrl || currentUser.photoUrl}
                                alt={b.displayName}
                                referrerPolicy="no-referrer"
                                className="w-8 h-8 rounded-full object-cover shrink-0"
                              />
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-white truncate">
                                  {b.displayName}
                                </p>
                                <p className="text-[10px] text-rose-300 truncate">
                                  Chat banned forever · Tap to unban
                                </p>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onUnbanParticipantChat(b.uid, 'forever');
                              }}
                              className="h-7 px-2.5 rounded-full bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold text-[10px] cursor-pointer shrink-0"
                            >
                              Unban
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  </>
                )}
              </div>
            ) : (
              /* Upper Half: Streamers & Watchers List with Kick Out + Ban + Host Mute */
              <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3 border-b border-white/[0.08]">
                {!isOnStage && (
                  <div className="p-2.5 rounded-2xl bg-[#181B25]/90 border border-white/[0.06] flex items-center justify-between gap-2">
                    <span className="text-[11px] text-zinc-300">Want to join stage?</span>
                    <button
                      type="button"
                      onClick={() => onRaiseHand(!hasRaisedHand)}
                      className={`min-h-[32px] px-3 rounded-full text-xs font-semibold flex items-center gap-1 cursor-pointer shrink-0 ${
                        hasRaisedHand
                          ? 'bg-amber-300 text-zinc-950'
                          : 'bg-white text-zinc-950'
                      }`}
                    >
                      <Hand className="w-3.5 h-3.5" />
                      <span>{hasRaisedHand ? 'Raised' : 'Raise'}</span>
                    </button>
                  </div>
                )}

                <div className="space-y-1.5">
                  <div className="text-[10px] font-semibold text-zinc-400 uppercase tracking-wider px-1">
                    Streamers ({stageParticipants.length})
                  </div>
                  {stageParticipants.map((p) => {
                    const isMe = p.uid === currentUser.uid;
                    return (
                      <div
                        key={p.uid}
                        className="p-2 rounded-2xl bg-[#181B25]/85 flex items-center justify-between gap-2"
                      >
                        <button
                          type="button"
                          onClick={() => openParticipantModal(p)}
                          className="flex items-center gap-2 min-w-0 text-left flex-1 cursor-pointer"
                        >
                          <img
                            src={p.photoUrl || currentUser.photoUrl}
                            alt={p.displayName}
                            referrerPolicy="no-referrer"
                            className="w-8 h-8 rounded-full object-cover shrink-0"
                          />
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-white truncate">
                              {p.displayName} {isMe ? '(You)' : ''}
                              {p.uid === room.hostUid ? ' · Host' : ''}
                            </p>
                            <p className="text-[10px] text-zinc-400 truncate">
                              {p.camOn ? 'Cam on' : 'Cam off'} · {p.micOn ? 'Mic on' : 'Muted'}
                            </p>
                          </div>
                        </button>
                        <div className="flex items-center gap-1 shrink-0">
                          {!isMe && !friendUids.has(p.uid) && !p.uid.startsWith('community_') && (
                            <button
                              type="button"
                              onClick={() => onAddParticipantFriend(p)}
                              aria-label={`Add ${p.displayName}`}
                              className="w-7 h-7 rounded-full bg-white text-zinc-950 flex items-center justify-center cursor-pointer"
                            >
                              <UserPlus className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {isHost && !isMe && (
                            <>
                              <button
                                type="button"
                                onClick={() => onMuteParticipant(p.uid, p.micOn)}
                                title={p.micOn ? 'Mute participant' : 'Unmute participant'}
                                aria-label={p.micOn ? `Mute ${p.displayName}` : `Unmute ${p.displayName}`}
                                className={`w-7 h-7 rounded-full flex items-center justify-center cursor-pointer ${
                                  p.micOn
                                    ? 'bg-[#242838] hover:bg-amber-400 hover:text-zinc-950 text-zinc-200'
                                    : 'bg-rose-600 text-white'
                                }`}
                              >
                                {p.micOn ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
                              </button>
                              <button
                                type="button"
                                onClick={() => onMoveToWatcher(p.uid)}
                                title="Move to watchers"
                                aria-label={`Move ${p.displayName} to watchers`}
                                className="w-7 h-7 rounded-full bg-[#242838] hover:bg-amber-400 hover:text-zinc-950 text-zinc-200 flex items-center justify-center cursor-pointer"
                              >
                                <ArrowDownCircle className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onKickParticipant(p.uid)}
                                title="Kick out of live"
                                aria-label={`Kick ${p.displayName}`}
                                className="w-7 h-7 rounded-full bg-amber-500/80 hover:bg-amber-400 text-zinc-950 flex items-center justify-center cursor-pointer"
                              >
                                <UserX className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  onBanParticipant(p.uid, {
                                    displayName: p.displayName,
                                    username: p.username,
                                    photoUrl: p.photoUrl,
                                  })
                                }
                                title="Ban from live"
                                aria-label={`Ban ${p.displayName} from live`}
                                className="w-7 h-7 rounded-full bg-rose-600/85 hover:bg-rose-500 text-white flex items-center justify-center cursor-pointer"
                              >
                                <Ban className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                          {isMe && (
                            <button
                              type="button"
                              onClick={() => onKickParticipant(currentUser.uid)}
                              title="Kick yourself out of live"
                              className="h-7 px-2.5 rounded-full bg-rose-600/85 hover:bg-rose-500 text-white text-[10px] font-semibold flex items-center gap-1 cursor-pointer"
                            >
                              <LogOut className="w-3 h-3" />
                              <span>Kick out</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="space-y-1.5">
                  <div className="text-[10px] font-semibold text-zinc-400 uppercase tracking-wider px-1">
                    Watchers ({watchers.length})
                  </div>
                  {watchers.length === 0 ? (
                    <p className="text-[11px] text-zinc-500 text-center py-2">
                      No watchers yet
                    </p>
                  ) : (
                    [...watchers]
                      .sort((a, b) => Number(b.handRaised) - Number(a.handRaised))
                      .map((w) => {
                        const isMe = w.uid === currentUser.uid;
                        return (
                          <div
                            key={w.uid}
                            className="p-2 rounded-2xl bg-[#181B25]/85 flex items-center justify-between gap-2"
                          >
                            <button
                              type="button"
                              onClick={() => openParticipantModal(w)}
                              className="flex items-center gap-2 min-w-0 text-left flex-1 cursor-pointer"
                            >
                              <img
                                src={w.photoUrl || currentUser.photoUrl}
                                alt={w.displayName}
                                referrerPolicy="no-referrer"
                                className="w-8 h-8 rounded-full object-cover shrink-0"
                              />
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-white truncate">
                                  {w.displayName} {isMe ? '(You)' : ''}
                                </p>
                                <p className="text-[10px] text-zinc-400 truncate">
                                  {w.handRaised ? '✋ Hand raised' : 'Watching'}
                                </p>
                              </div>
                            </button>
                            <div className="flex items-center gap-1 shrink-0">
                              {!isMe && !friendUids.has(w.uid) && !w.uid.startsWith('community_') && (
                                <button
                                  type="button"
                                  onClick={() => onAddParticipantFriend(w)}
                                  aria-label={`Add ${w.displayName}`}
                                  className="w-7 h-7 rounded-full bg-white text-zinc-950 flex items-center justify-center cursor-pointer"
                                >
                                  <UserPlus className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {isHost && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => onPullUpWatcher(w.uid)}
                                    className="h-7 px-2.5 rounded-full bg-white hover:bg-zinc-200 text-zinc-950 font-semibold text-[10px] flex items-center gap-1 cursor-pointer"
                                  >
                                    <ArrowUpCircle className="w-3 h-3" />
                                    <span>Pull up</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onKickParticipant(w.uid)}
                                    title="Kick out of live"
                                    aria-label={`Kick ${w.displayName}`}
                                    className="w-7 h-7 rounded-full bg-amber-500/80 hover:bg-amber-400 text-zinc-950 flex items-center justify-center cursor-pointer"
                                  >
                                    <UserX className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onBanParticipant(w.uid, {
                                        displayName: w.displayName,
                                        username: w.username,
                                        photoUrl: w.photoUrl,
                                      })
                                    }
                                    title="Ban from live"
                                    aria-label={`Ban ${w.displayName} from live`}
                                    className="w-7 h-7 rounded-full bg-rose-600/85 hover:bg-rose-500 text-white flex items-center justify-center cursor-pointer"
                                  >
                                    <Ban className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                              {isMe && (
                                <button
                                  type="button"
                                  onClick={() => onKickParticipant(currentUser.uid)}
                                  title="Kick yourself out of live"
                                  className="h-7 px-2.5 rounded-full bg-rose-600/85 hover:bg-rose-500 text-white text-[10px] font-semibold flex items-center gap-1 cursor-pointer"
                                >
                                  <LogOut className="w-3 h-3" />
                                  <span>Kick out</span>
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })
                  )}
                </div>
              </div>
            )}

            {/* Lower Half: Streamers & Watchers Chat Section (Clickable Comments) */}
            <div className="h-[34%] min-h-[115px] flex flex-col">
              <div className="px-3 py-1.5 flex items-center justify-between border-b border-white/[0.06] shrink-0">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                  Live Chat ({chatMessages.length})
                </span>
              </div>
              <div className="flex-1 overflow-y-auto px-3 py-2 space-y-1.5">
                {chatMessages.length === 0 ? (
                  <p className="text-[11px] text-zinc-500 text-center py-2">
                    No messages yet
                  </p>
                ) : (
                  chatMessages.map((m) => {
                    const clickable = Boolean(m.uid && m.uid !== 'moderator');
                    return (
                      <button
                        key={m.id}
                        type="button"
                        disabled={!clickable}
                        onClick={() => openCommenterModal(m)}
                        className={`w-full text-left text-xs leading-snug rounded-lg px-1.5 py-0.5 transition-colors ${
                          clickable ? 'hover:bg-white/[0.06] cursor-pointer' : 'cursor-default'
                        }`}
                      >
                        <span className="font-bold text-zinc-200 mr-1.5">{m.displayName}:</span>
                        <span className="text-zinc-300 break-words">{m.text}</span>
                      </button>
                    );
                  })
                )}
                <div ref={panelChatEndRef} />
              </div>
            </div>
          </div>
        )}
      </aside>

      {/* Live Settings Popover Sheet (Reverse Cam, Cam Toggle, Mic Toggle, Screen Share, Snapchat-Style Lenses) */}
      {settingsOpen && (
        <>
          <div
            onClick={() => setSettingsOpen(false)}
            className="fixed inset-0 z-50 bg-black/45"
          />
          <div className="fixed inset-x-2 sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 bottom-18 z-50 sm:w-full sm:max-w-lg p-4 rounded-3xl bg-[#13151E]/95 backdrop-blur-xl border border-white/10 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <span className="font-display text-sm font-bold text-white">Live Controls</span>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="w-7 h-7 rounded-full bg-[#1F2330] text-zinc-300 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!isOnStage && (
              <p className="text-xs text-amber-300 bg-amber-400/10 border border-amber-400/20 rounded-xl px-3 py-2">
                Hand raised — waiting for host to pull you onto stage. Your lens & camera angle will apply as soon as you join stage.
              </p>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <button
                type="button"
                onClick={() => void toggleMic()}
                className={`min-h-[44px] px-3 rounded-2xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                  micOn ? 'bg-[#202433] text-white' : 'bg-rose-600 text-white'
                }`}
              >
                {micOn ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                <span>{micOn ? 'Mute Mic' : 'Unmute Mic'}</span>
              </button>

              <button
                type="button"
                onClick={() => void toggleCam()}
                className={`min-h-[44px] px-3 rounded-2xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                  camOn ? 'bg-[#202433] text-white' : 'bg-[#181B25] text-zinc-300'
                }`}
              >
                {camOn ? <Video className="w-4 h-4" /> : <VideoOff className="w-4 h-4" />}
                <span>{camOn ? 'Cam Off' : 'Cam On'}</span>
              </button>

              <button
                type="button"
                onClick={() => void reverseCamera()}
                className="min-h-[44px] px-3 rounded-2xl bg-[#202433] hover:bg-[#2A2F42] text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Flip Cam</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  screenSharing ? void stopScreenShare() : void startScreenShare()
                }
                className={`min-h-[44px] px-3 rounded-2xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                  screenSharing
                    ? 'bg-emerald-500 text-zinc-950'
                    : 'bg-violet-600 hover:bg-violet-500 text-white'
                }`}
              >
                {screenSharing ? (
                  <>
                    <MonitorOff className="w-4 h-4" />
                    <span>Stop Share</span>
                  </>
                ) : (
                  <>
                    <MonitorUp className="w-4 h-4" />
                    <span>Screen</span>
                  </>
                )}
              </button>
            </div>

            {/* Interactive Live Whiteboard & Plato Games Launchers */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {canToggleWhiteboard && (
                <button
                  type="button"
                  onClick={() => {
                    setSettingsOpen(false);
                    if (whiteboardState.active) {
                      onStopWhiteboard();
                    } else {
                      onStartWhiteboard();
                    }
                  }}
                  className={`w-full min-h-[44px] px-3.5 rounded-2xl border text-xs font-semibold flex items-center justify-between gap-2 cursor-pointer ${
                    whiteboardState.active
                      ? 'bg-emerald-500/20 hover:bg-emerald-500/30 border-emerald-400/40 text-emerald-100'
                      : 'bg-[#1D2230] hover:bg-[#252B3C] border-white/10 text-white'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <PenTool className="w-4 h-4 text-emerald-300" />
                    <span>{whiteboardState.active ? 'Close Live Whiteboard' : 'Live Whiteboard'}</span>
                  </span>
                  <span className="text-[11px] font-bold text-emerald-300">
                    {whiteboardState.active ? 'ACTIVE' : 'DRAW'}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setSettingsOpen(false);
                  setGamePickerOpen(true);
                }}
                className="w-full min-h-[44px] px-3.5 rounded-2xl bg-violet-600/20 hover:bg-violet-600/35 border border-violet-400/30 text-white text-xs font-semibold flex items-center justify-between gap-2 cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Gamepad2 className="w-4 h-4 text-violet-300" />
                  <span>{roomGame ? 'Switch Plato Game' : 'Play Plato Games'}</span>
                </span>
                <span className="text-[11px] font-bold text-violet-200">
                  {roomGame ? 'ACTIVE' : 'OPEN'}
                </span>
              </button>
            </div>

            {/* Snapchat-style Lenses Strip */}
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-300">
                <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                <span>Lenses</span>
              </div>
              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                {LENS_OPTIONS.map((lens) => {
                  const active = selectedLens === lens.id;
                  return (
                    <button
                      key={lens.id}
                      type="button"
                      onClick={() => void selectLens(lens.id)}
                      className={`shrink-0 min-h-[44px] px-3 py-1.5 rounded-2xl text-xs font-semibold flex items-center gap-1.5 border transition-colors cursor-pointer ${
                        active
                          ? 'bg-white text-zinc-950 border-white'
                          : 'bg-[#1A1D28] text-zinc-200 border-white/10 hover:bg-[#242838]'
                      }`}
                    >
                      <span className="text-base leading-none">{lens.emoji}</span>
                      <span className="flex flex-col items-start leading-tight text-left">
                        <span>{lens.label}</span>
                        {lens.subtitle && (
                          <span
                            className={`text-[9px] font-medium ${
                              active ? 'text-zinc-600' : 'text-zinc-400'
                            }`}
                          >
                            {lens.subtitle}
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {isHost && (
              <button
                type="button"
                onClick={() => onUpdateRoomPrivacy(!room.isPrivate)}
                className={`w-full min-h-[42px] px-3.5 rounded-2xl border flex items-center justify-between text-xs font-semibold cursor-pointer transition-colors ${
                  room.isPrivate
                    ? 'bg-amber-400/15 border-amber-300/40 text-amber-200'
                    : 'bg-[#1A1D28] border-white/10 text-zinc-200 hover:bg-[#242838]'
                }`}
              >
                <span className="flex items-center gap-2">
                  {room.isPrivate ? (
                    <Lock className="w-4 h-4 text-amber-300" />
                  ) : (
                    <Globe className="w-4 h-4 text-zinc-300" />
                  )}
                  <span>
                    {room.isPrivate
                      ? 'Private Live (Invite / Link only)'
                      : 'Public Live (Visible to everyone)'}
                  </span>
                </span>
                <span className="text-[11px] font-bold">
                  {room.isPrivate ? 'PRIVATE' : 'PUBLIC'}
                </span>
              </button>
            )}

            {isOnStage && !isHost && (
              <button
                type="button"
                onClick={() => {
                  setSettingsOpen(false);
                  onMoveToWatcher(currentUser.uid);
                }}
                className="w-full min-h-[40px] rounded-2xl bg-[#1A1D28] hover:bg-[#242838] text-zinc-300 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <ArrowDownCircle className="w-4 h-4" />
                <span>Step down to watchers</span>
              </button>
            )}
          </div>
        </>
      )}

      {/* Bottom Bar: Common Live Chat Input + Hand Raise + Settings Gear (Hidden in Clean Uninterrupted Mode) */}
      {overlayMode !== 'clean' && (
        <footer className="h-16 px-2.5 sm:px-4 border-t border-white/[0.08] bg-[#10121A]/90 backdrop-blur-md flex items-center gap-2 shrink-0 z-30">
          {myChatBan ? (
            <div className="flex-1 min-w-0 min-h-[42px] px-4 rounded-full bg-rose-500/15 border border-rose-400/30 text-xs text-rose-200 flex items-center gap-2">
              <MessageSquareOff className="w-4 h-4 shrink-0 text-rose-300" />
              <span className="truncate">
                {myChatBan.mode === 'forever'
                  ? 'You are banned from chatting forever in this live.'
                  : `Chat banned · ${formatBanRemaining(myChatBan.expiresAt)} remaining`}
              </span>
            </div>
          ) : (
            <form onSubmit={handleChatSubmit} className="flex-1 flex items-center gap-2 min-w-0">
              <input
                type="text"
                maxLength={300}
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Message in live..."
                className="flex-1 min-w-0 min-h-[42px] px-4 rounded-full bg-[#191C26] border border-white/10 text-xs sm:text-sm text-white placeholder:text-zinc-400 focus:outline-none focus:border-violet-500"
              />
              {chatInput.trim().length > 0 && (
                <button
                  type="submit"
                  aria-label="Send message"
                  className="min-w-[42px] min-h-[42px] rounded-full bg-white text-zinc-950 flex items-center justify-center cursor-pointer shrink-0"
                >
                  <Send className="w-4 h-4" />
                </button>
              )}
            </form>
          )}

          <button
            type="button"
            onClick={() => setGamePickerOpen(true)}
            aria-label="Play Plato Games"
            title="Play Plato Games in Live"
            className={`min-w-[44px] min-h-[44px] px-3 rounded-full flex items-center justify-center gap-1.5 text-xs font-semibold cursor-pointer shrink-0 ${
              roomGame
                ? 'bg-violet-600 text-white'
                : 'bg-[#1D202C] hover:bg-[#272B3B] text-white'
            }`}
          >
            <Gamepad2 className="w-4 h-4" />
            <span className="hidden sm:inline">Games</span>
          </button>

          {!isOnStage && (
            <button
              type="button"
              onClick={() => onRaiseHand(!hasRaisedHand)}
              aria-label={hasRaisedHand ? 'Lower hand' : 'Raise hand'}
              title={hasRaisedHand ? 'Lower hand' : 'Raise hand to join stage'}
              className={`min-w-[44px] min-h-[44px] px-3 rounded-full flex items-center justify-center gap-1.5 text-xs font-semibold cursor-pointer shrink-0 ${
                hasRaisedHand
                  ? 'bg-amber-300 text-zinc-950'
                  : 'bg-[#1D202C] hover:bg-[#272B3B] text-white'
              }`}
            >
              <Hand className="w-4 h-4" />
              <span className="hidden sm:inline">{hasRaisedHand ? 'Raised' : 'Raise'}</span>
            </button>
          )}

          {isOnStage && (
            <button
              type="button"
              onClick={() =>
                screenSharing ? void stopScreenShare() : void startScreenShare()
              }
              aria-label={screenSharing ? 'Stop screen share' : 'Share screen'}
              title={screenSharing ? 'Stop screen share' : 'Share screen'}
              className={`min-w-[44px] min-h-[44px] px-3 rounded-full flex items-center justify-center gap-1.5 text-xs font-semibold cursor-pointer shrink-0 ${
                screenSharing
                  ? 'bg-emerald-500 text-zinc-950'
                  : 'bg-[#1D202C] hover:bg-[#272B3B] text-white'
              }`}
            >
              {screenSharing ? (
                <MonitorOff className="w-4 h-4" />
              ) : (
                <MonitorUp className="w-4 h-4" />
              )}
              <span className="hidden sm:inline">
                {screenSharing ? 'Stop' : 'Share'}
              </span>
            </button>
          )}

          {showSettingsButton && (
            <button
              type="button"
              onClick={() => setSettingsOpen((v) => !v)}
              aria-label="Live settings"
              title="Camera, mic, screen & lenses"
              className={`min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center cursor-pointer shrink-0 ${
                settingsOpen
                  ? 'bg-white text-zinc-950'
                  : 'bg-[#1D202C] hover:bg-[#272B3B] text-white'
              }`}
            >
              <Settings className="w-4 h-4" />
            </button>
          )}
        </footer>
      )}
        </div>
      )}

      {confirmMiniCloseOpen && (
        <div className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-xs w-full bg-[#13151E] border border-white/15 rounded-3xl p-5 text-center space-y-4 shadow-2xl">
            <div className="space-y-1.5">
              <h3 className="font-display text-lg font-bold text-white">
                {isHost ? 'End live stream?' : 'Leave live stream?'}
              </h3>
              <p className="text-xs text-zinc-400">
                {isHost
                  ? 'This will end the live stream for everyone watching.'
                  : 'You will exit this live stream.'}
              </p>
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmMiniCloseOpen(false)}
                className="flex-1 min-h-[44px] rounded-full bg-[#222634] hover:bg-[#2C3142] text-zinc-200 font-semibold text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmMiniCloseOpen(false);
                  if (isHost) {
                    onEndRoom(room.id);
                  } else {
                    onKickParticipant(currentUser.uid);
                  }
                }}
                className="flex-1 min-h-[44px] rounded-full bg-rose-600 hover:bg-rose-500 text-white font-semibold text-xs cursor-pointer"
              >
                {isHost ? 'End Live' : 'Leave Live'}
              </button>
            </div>
          </div>
        </div>
      )}

      <StageShareModal
        open={stageShareOpen}
        initialIssue={stageShareIssue}
        onClose={() => setStageShareOpen(false)}
        onStartInteractiveWhiteboard={() => {
          onStartWhiteboard();
          setStageShareOpen(false);
          setSettingsOpen(false);
        }}
        onStartStream={(result) => {
          setStageShareOpen(false);
          setStageShareIssue(null);
          setSettingsOpen(false);
          void attachScreenStream(result.stream, `Streaming ${result.label} live.`, result.cleanup);
        }}
      />

      <PlatoGamePickerModal
        open={gamePickerOpen}
        activeGameId={roomGame?.gameId}
        isHost={isHost}
        currentUid={currentUser.uid}
        roomParticipants={room.participants}
        onSelectGame={(gameId, playerUids, maxPlayers) => {
          onStartRoomGame(gameId, playerUids, maxPlayers);
          setSettingsOpen(false);
        }}
        onClose={() => setGamePickerOpen(false)}
      />

      {moderationTarget && (() => {
        const target = moderationTarget;
        const isSelf = target.uid === currentUser.uid;
        const inRoomParticipant = room.participants.find((p) => p.uid === target.uid) || null;
        const isBannedLive = bannedFromLive.some((b) => b.uid === target.uid);
        const targetChatBan = activeChatBans.find((b) => b.uid === target.uid) || null;
        const is5mChatBanned = targetChatBan?.mode === '5m';
        const isForeverChatBanned = targetChatBan?.mode === 'forever';
        const isFriend = friendUids.has(target.uid);
        const targetParticipantPayload: RoomParticipant = inRoomParticipant || {
          uid: target.uid,
          displayName: target.displayName,
          username: target.username,
          photoUrl: target.photoUrl,
          role: 'watcher',
          handRaised: false,
          camOn: false,
          micOn: false,
          screenSharing: false,
          audioSharing: false,
          joinedAt: Date.now(),
        };
        const meta = {
          displayName: target.displayName,
          username: target.username,
          photoUrl: target.photoUrl,
        };

        return (
          <div
            onClick={() => setModerationTarget(null)}
            className="fixed inset-0 z-[70] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="max-w-sm w-full bg-[#13151E] border border-white/15 rounded-3xl p-5 space-y-4 shadow-2xl"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <img
                    src={target.photoUrl || currentUser.photoUrl}
                    alt={target.displayName}
                    referrerPolicy="no-referrer"
                    className="w-12 h-12 rounded-full object-cover ring-2 ring-white/15 shrink-0"
                  />
                  <div className="min-w-0">
                    <h3 className="font-display text-base font-bold text-white truncate">
                      {target.displayName} {isSelf ? '(You)' : ''}
                    </h3>
                    <p className="text-xs text-zinc-400 truncate">
                      @{target.username} · {inRoomParticipant ? 'In Live' : 'Left Live'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setModerationTarget(null)}
                  aria-label="Close profile actions"
                  className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-zinc-200 flex items-center justify-center cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {(isBannedLive || targetChatBan) && (
                <div className="flex flex-wrap gap-1.5">
                  {isBannedLive && (
                    <span className="px-2.5 py-1 rounded-full bg-rose-500/20 border border-rose-500/35 text-[11px] font-semibold text-rose-200">
                      Banned from Live
                    </span>
                  )}
                  {is5mChatBanned && (
                    <span className="px-2.5 py-1 rounded-full bg-amber-400/20 border border-amber-400/35 text-[11px] font-semibold text-amber-200 font-mono-tabular">
                      Chat banned 5m ({formatBanRemaining(targetChatBan?.expiresAt ?? null)})
                    </span>
                  )}
                  {isForeverChatBanned && (
                    <span className="px-2.5 py-1 rounded-full bg-rose-500/20 border border-rose-500/35 text-[11px] font-semibold text-rose-200">
                      Chat banned forever
                    </span>
                  )}
                </div>
              )}

              <div className="space-y-2">
                {!isSelf && !isFriend && !target.uid.startsWith('community_') && (
                  <button
                    type="button"
                    onClick={() => {
                      onAddParticipantFriend(targetParticipantPayload);
                      setModerationTarget(null);
                    }}
                    className="w-full min-h-[42px] px-4 rounded-2xl bg-white hover:bg-zinc-200 text-zinc-950 font-semibold text-xs flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <UserPlus className="w-4 h-4" />
                    <span>Add Friend</span>
                  </button>
                )}

                {isHost && !isSelf && (
                  <div className="space-y-2 pt-1 border-t border-white/[0.08]">
                    {inRoomParticipant && (
                      <button
                        type="button"
                        onClick={() => {
                          onKickParticipant(target.uid);
                          setModerationTarget(null);
                        }}
                        className="w-full min-h-[42px] px-4 rounded-2xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/30 text-amber-200 font-semibold text-xs flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <UserX className="w-4 h-4" />
                        <span>Kick Out of Live</span>
                      </button>
                    )}

                    {isBannedLive ? (
                      <button
                        type="button"
                        onClick={() => onUnbanParticipant(target.uid)}
                        className="w-full min-h-[42px] px-4 rounded-2xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/35 text-emerald-200 font-semibold text-xs flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <ShieldCheck className="w-4 h-4" />
                        <span>Unban from Live</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onBanParticipant(target.uid, meta)}
                        className="w-full min-h-[42px] px-4 rounded-2xl bg-rose-600/85 hover:bg-rose-500 text-white font-semibold text-xs flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <Ban className="w-4 h-4" />
                        <span>Ban from Live</span>
                      </button>
                    )}

                    {is5mChatBanned ? (
                      <button
                        type="button"
                        onClick={() => onUnbanParticipantChat(target.uid, '5m')}
                        className="w-full min-h-[42px] px-4 rounded-2xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/35 text-emerald-200 font-semibold text-xs flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <ShieldCheck className="w-4 h-4" />
                        <span>Unban 5-Minute Chat Ban</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onBanParticipantChat(target.uid, '5m', meta)}
                        className="w-full min-h-[42px] px-4 rounded-2xl bg-[#1C202E] hover:bg-amber-500/25 border border-white/10 text-amber-200 font-semibold text-xs flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <Clock className="w-4 h-4" />
                        <span>Ban from Chatting (5 Minutes)</span>
                      </button>
                    )}

                    {isForeverChatBanned ? (
                      <button
                        type="button"
                        onClick={() => onUnbanParticipantChat(target.uid, 'forever')}
                        className="w-full min-h-[42px] px-4 rounded-2xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/35 text-emerald-200 font-semibold text-xs flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <ShieldCheck className="w-4 h-4" />
                        <span>Unban Forever Chat Ban</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onBanParticipantChat(target.uid, 'forever', meta)}
                        className="w-full min-h-[42px] px-4 rounded-2xl bg-[#1C202E] hover:bg-rose-500/25 border border-white/10 text-rose-200 font-semibold text-xs flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <MessageSquareOff className="w-4 h-4" />
                        <span>Ban from Chatting (Forever)</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}
    </>
  );
};
