import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  ArrowLeftRight,
  Bookmark,
  BookmarkCheck,
  Check,
  CheckCheck,
  Clock,
  Maximize2,
  MessageCircle,
  Mic,
  MicOff,
  Minimize2,
  MonitorOff,
  MonitorUp,
  Move,
  Phone,
  PhoneOff,
  PictureInPicture2,
  RefreshCw,
  Send,
  Sparkles,
  Video,
  VideoOff,
  Volume2,
  X,
} from 'lucide-react';
import { acquireCameraStreamForFacing } from '../lib/camera';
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
  clearOverlayHistoryOnUnmount,
  ensureOverlayHistoryActivated,
  popOverlayHistoryIfActive,
  pushOverlayHistory,
} from '../lib/callHistory';
import {
  clearIncomingCallNotification,
  clearOngoingCallNotification,
  requestCallNotificationPermission,
  showIncomingCallNotification,
  showOngoingCallNotification,
  startCallRingtone,
  stopCallRingtone,
  syncCallMediaSession,
  unlockCallRingAudio,
} from '../lib/callNotification';
import { isNativeAndroidBridgeAvailable } from '../lib/platform';
import { createLensPipeline, LENS_OPTIONS, LensId, LensPipeline } from '../lib/videoLenses';
import { IncomingCallInfo, PublicProfile, RoomChatMessage, RtcSignalMessage } from '../types';
import {
  canUseNativeScreenShare,
  ScreenCaptureIssue,
  StageShareModal,
  StageShareResult,
} from './StageShareModal';
import {
  acquireHighQualityMediaStream,
  boostVideoSdpBitrate,
  collectAdaptiveCallMetrics,
  DEFAULT_RTC_CONFIG,
  evaluateAdaptiveQualityTier,
  tuneVideoSendersForHD,
  VideoResolutionTier,
} from '../lib/videoQuality';
import { renderTextWithLinks } from '../lib/linkify';

interface DirectCallModalProps {
  currentUser: PublicProfile;
  callState: {
    callId: string;
    peer: PublicProfile;
    mode: 'video' | 'audio';
    direction: 'outgoing' | 'incoming';
    status: 'ringing' | 'active';
  };
  connectedAtMs?: number | null;
  minimized: boolean;
  onMinimizedChange: (minimized: boolean) => void;
  callBarHost: HTMLElement | null;
  callChatMessages: RoomChatMessage[];
  callChatError?: string | null;
  onClearCallChatError?: () => void;
  onSendCallChat: (text: string) => void;
  onMarkCallChatSeen?: () => void;
  onKeepCallChatMessage?: (msg: RoomChatMessage) => Promise<void> | void;
  onAcceptIncoming: (invite: IncomingCallInfo) => void;
  onDeclineIncoming: (invite: IncomingCallInfo) => void;
  onEndCall: () => void;
  onSendRtcSignal: (opts: {
    toUid: string;
    callId: string;
    signalType: 'offer' | 'answer' | 'ice' | 'ready' | 'media-state';
    payload: unknown;
  }) => void;
  registerDirectRtcHandler: (handler: ((sig: RtcSignalMessage) => void) | null) => void;
  socketConnected?: boolean;
  wsPingMs?: number | null;
  peerOnline?: boolean;
}

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

interface CallVideoElProps {
  stream: MediaStream | null;
  muted?: boolean;
  className?: string;
  onAutoplayBlocked?: () => void;
}

const CallVideoEl: React.FC<CallVideoElProps> = ({
  stream,
  muted = false,
  className = '',
  onAutoplayBlocked,
}) => {
  const ref = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const el = ref.current;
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

  return <video ref={ref} autoPlay playsInline muted={muted} className={className} />;
};

async function acquireCallStream(opts: {
  video: boolean;
  facingMode: 'user' | 'environment';
}): Promise<MediaStream> {
  return acquireHighQualityMediaStream({
    video: opts.video,
    audio: true,
    facingMode: opts.facingMode,
  });
}

export const DirectCallModal: React.FC<DirectCallModalProps> = ({
  currentUser,
  callState,
  connectedAtMs = null,
  minimized,
  onMinimizedChange,
  callBarHost,
  callChatMessages,
  callChatError,
  onClearCallChatError,
  onSendCallChat,
  onMarkCallChatSeen,
  onKeepCallChatMessage,
  onAcceptIncoming,
  onDeclineIncoming,
  onEndCall,
  onSendRtcSignal,
  registerDirectRtcHandler,
  socketConnected = true,
  peerOnline,
}) => {
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(callState.mode === 'video');
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [activeLens, setActiveLens] = useState<LensId>('none');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const [localScreenStream, setLocalScreenStream] = useState<MediaStream | null>(null);
  const [stageShareOpen, setStageShareOpen] = useState(false);
  const [stageShareIssue, setStageShareIssue] = useState<ScreenCaptureIssue>(null);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [connState, setConnState] = useState<'connecting' | 'connected' | 'reconnecting'>('connecting');
  const [elapsedSec, setElapsedSec] = useState(() =>
    connectedAtMs ? Math.max(0, Math.floor((Date.now() - connectedAtMs) / 1000)) : 0
  );
  const [swappedView, setSwappedView] = useState(false);
  const [floatingPos, setFloatingPos] = useState<{ x: number; y: number } | null>(null);
  const [isDraggingMini, setIsDraggingMini] = useState(false);
  const [pipWindowOpen, setPipWindowOpen] = useState(false);
  const [keepingMsgId, setKeepingMsgId] = useState<string | null>(null);
  const [peerCamOff, setPeerCamOff] = useState(false);
  const [chatOpen, setChatOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : false
  );
  const [chatDraft, setChatDraft] = useState('');
  const [chatInputFocused, setChatInputFocused] = useState(false);
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const [endConfirmArmed, setEndConfirmArmed] = useState(false);

  const [localStreamState, setLocalStreamState] = useState<MediaStream | null>(null);
  const [remoteCamStream, setRemoteCamStream] = useState<MediaStream | null>(null);
  const [remoteScreenStream, setRemoteScreenStream] = useState<MediaStream | null>(null);
  const [remoteHasVideo, setRemoteHasVideo] = useState(false);

  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const remoteScreenAudioRef = useRef<HTMLAudioElement | null>(null);
  const floatingCardRef = useRef<HTMLDivElement | null>(null);
  const floatingDragRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const suppressMiniTapRef = useRef(false);
  const pipCleanupRef = useRef<(() => void) | null>(null);
  const pipSyncRef = useRef<(() => void) | null>(null);
  const callChatScrollRef = useRef<HTMLDivElement | null>(null);
  const overlayChatScrollRef = useRef<HTMLDivElement | null>(null);
  const endArmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seenCallMsgIdsRef = useRef<Set<string>>(new Set());

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const rawStreamRef = useRef<MediaStream | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const screenCleanupRef = useRef<(() => void) | null>(null);
  const lensPipelineRef = useRef<LensPipeline | null>(null);
  const activeLensRef = useRef<LensId>('none');
  const camOnRef = useRef(camOn);
  camOnRef.current = camOn;
  const micOnRef = useRef(micOn);
  micOnRef.current = micOn;

  const mediaInitPromiseRef = useRef<Promise<void> | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const queuedSignalsRef = useRef<RtcSignalMessage[]>([]);
  const remoteStreamRolesRef = useRef<Record<string, 'camera' | 'screen'>>({});
  const makingOfferRef = useRef(false);
  const mediaReadyRef = useRef(false);
  const initialOfferSentRef = useRef(false);
  const readySentRef = useRef(false);
  const iceRecoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastIceRestartAtRef = useRef(0);
  const adaptiveTierRef = useRef<VideoResolutionTier>('1080p');
  const healthyStreakRef = useRef(0);
  const signalChainRef = useRef<Promise<void>>(Promise.resolve());
  const prevSocketConnectedRef = useRef(socketConnected);
  const callStateRef = useRef(callState);
  callStateRef.current = callState;
  const minimizedRef = useRef(minimized);
  minimizedRef.current = minimized;
  const notifRequestedRef = useRef(false);
  const activeStartedAtMsRef = useRef<number | null>(connectedAtMs || null);
  const recoveringMediaRef = useRef(false);
  const dspBypassActiveRef = useRef(false);
  const toggleMicRef = useRef<(() => Promise<void>) | null>(null);
  const onEndCallRef = useRef(onEndCall);
  onEndCallRef.current = onEndCall;

  const requestNotifOnce = () => {
    if (!notifRequestedRef.current) {
      notifRequestedRef.current = true;
      void requestCallNotificationPermission();
    }
  };

  const resumeRemoteAudioPlayback = () => {
    for (const el of [remoteAudioRef.current, remoteScreenAudioRef.current]) {
      if (!el || !el.srcObject) continue;
      el.muted = false;
      el.volume = 1;
      el.play().catch((err) => {
        if (err?.name === 'NotAllowedError') {
          setAutoplayBlocked(true);
        }
      });
    }
  };

  const expandCall = () => {
    requestNotifOnce();
    minimizedRef.current = false;
    pushOverlayHistory('call', callState.callId);
    onMinimizedChange(false);
    resumeRemoteAudioPlayback();
  };

  const minimizeCall = () => {
    requestNotifOnce();
    minimizedRef.current = true;
    onMinimizedChange(true);
    popOverlayHistoryIfActive(callState.callId);
    resumeRemoteAudioPlayback();
    setTimeout(resumeRemoteAudioPlayback, 80);
  };

  useEffect(() => {
    if (!minimized) {
      pushOverlayHistory('call', callState.callId);
    }
  }, [minimized, callState.callId]);

  useEffect(() => {
    seenCallMsgIdsRef.current.clear();
    setUnreadChatCount(0);
    setChatDraft('');
    setEndConfirmArmed(false);
    return () => {
      clearOverlayHistoryOnUnmount(callState.callId);
    };
  }, [callState.callId]);

  useEffect(() => {
    setTimeout(() => {
      const ov = overlayChatScrollRef.current;
      if (ov) ov.scrollTop = ov.scrollHeight;
    }, 30);

    if (chatOpen && !minimized) {
      setUnreadChatCount(0);
      let hasUnseenIncoming = false;
      for (const m of callChatMessages) {
        seenCallMsgIdsRef.current.add(m.id);
        if (m.uid !== currentUser.uid && !m.seenAt) {
          hasUnseenIncoming = true;
        }
      }
      if (hasUnseenIncoming) {
        onMarkCallChatSeen?.();
      }
      setTimeout(() => {
        const el = callChatScrollRef.current;
        if (el) el.scrollTop = el.scrollHeight;
      }, 40);
      return;
    }

    let added = 0;
    for (const m of callChatMessages) {
      if (!seenCallMsgIdsRef.current.has(m.id)) {
        seenCallMsgIdsRef.current.add(m.id);
        if (m.uid !== currentUser.uid) {
          added += 1;
        }
      }
    }
    if (added > 0) {
      setUnreadChatCount((prev) => prev + added);
    }
  }, [callChatMessages, chatOpen, minimized, currentUser.uid]);

  const getLocalStreamRoles = (): Record<string, 'camera' | 'screen'> => {
    const roles: Record<string, 'camera' | 'screen'> = {};
    if (localStreamRef.current) roles[localStreamRef.current.id] = 'camera';
    if (screenStreamRef.current) roles[screenStreamRef.current.id] = 'screen';
    return roles;
  };

  const getScreenTrackIds = () =>
    new Set(screenStreamRef.current?.getTracks().map((t) => t.id) || []);

  const findCameraVideoSender = (pc: RTCPeerConnection) => {
    const screenIds = getScreenTrackIds();
    const activeVideoSender = pc.getSenders().find((s) => {
      if (s.track && screenIds.has(s.track.id)) return false;
      return s.track?.kind === 'video';
    });
    if (activeVideoSender) return activeVideoSender;
    const videoTransceiver = pc.getTransceivers().find((t) => {
      if (t.sender.track && screenIds.has(t.sender.track.id)) return false;
      const kind = t.sender.track?.kind || t.receiver.track?.kind;
      return kind === 'video';
    });
    return videoTransceiver?.sender;
  };

  const tuneSenderParameters = (pc: RTCPeerConnection) => {
    tuneVideoSendersForHD(pc, getScreenTrackIds(), adaptiveTierRef.current);
  };

  const emitMediaState = () => {
    if (callStateRef.current.status !== 'active') return;
    onSendRtcSignal({
      toUid: callStateRef.current.peer.uid,
      callId: callStateRef.current.callId,
      signalType: 'media-state',
      payload: { camOn: camOnRef.current, micOn: micOnRef.current },
    });
  };

  const syncLocalTracksToPc = (pc: RTCPeerConnection, allowCreateTransceivers = true) => {
    const screenIds = getScreenTrackIds();
    const existingIds = new Set(pc.getSenders().map((s) => s.track?.id).filter(Boolean));
    const localAudio = localStreamRef.current?.getAudioTracks()[0] || null;
    const localVideo = localStreamRef.current?.getVideoTracks()[0] || null;

    if (localAudio && !existingIds.has(localAudio.id)) {
      const audioTransceiver = pc
        .getTransceivers()
        .find((t) => (t.sender.track?.kind || t.receiver.track?.kind) === 'audio');
      if (audioTransceiver && !audioTransceiver.sender.track) {
        void audioTransceiver.sender.replaceTrack(localAudio).catch(() => {});
        try {
          audioTransceiver.direction = 'sendrecv';
        } catch {
          // ignore
        }
      } else {
        pc.addTrack(localAudio, localStreamRef.current!);
      }
    } else if (
      allowCreateTransceivers &&
      !localAudio &&
      !pc.getTransceivers().some((t) => (t.sender.track?.kind || t.receiver.track?.kind) === 'audio')
    ) {
      pc.addTransceiver('audio', { direction: 'recvonly' });
    }

    if (localVideo && !existingIds.has(localVideo.id)) {
      const camTransceiver = pc.getTransceivers().find((t) => {
        if (t.sender.track && screenIds.has(t.sender.track.id)) return false;
        const kind = t.sender.track?.kind || t.receiver.track?.kind;
        return kind === 'video';
      });
      if (camTransceiver) {
        void camTransceiver.sender.replaceTrack(localVideo).catch(() => {});
        try {
          camTransceiver.direction = 'sendrecv';
        } catch {
          // ignore
        }
      } else {
        pc.addTrack(localVideo, localStreamRef.current!);
      }
    } else if (
      allowCreateTransceivers &&
      !localVideo &&
      callStateRef.current.mode === 'video' &&
      !pc.getTransceivers().some((t) => {
        if (t.sender.track && screenIds.has(t.sender.track.id)) return false;
        return (t.sender.track?.kind || t.receiver.track?.kind) === 'video';
      })
    ) {
      // Ensure m=video exists in the offer even if camera is temporarily off/unavailable on one side
      pc.addTransceiver('video', { direction: 'recvonly' });
    }

    if (screenStreamRef.current) {
      for (const t of screenStreamRef.current.getTracks()) {
        if (!existingIds.has(t.id)) {
          pc.addTrack(t, screenStreamRef.current);
        }
      }
    }
    tuneSenderParameters(pc);
  };

  const enqueueSignalTask = (task: () => Promise<void>) => {
    signalChainRef.current = signalChainRef.current.then(task).catch(() => {});
    return signalChainRef.current;
  };

  const triggerIceRestart = () => {
    const pc = pcRef.current;
    if (!pc || pc.signalingState === 'closed') return;
    if (pc.connectionState === 'connected' || pc.iceConnectionState === 'connected') return;
    const now = Date.now();
    if (now - lastIceRestartAtRef.current < 8000) return;
    lastIceRestartAtRef.current = now;
    try {
      pc.restartIce();
    } catch {
      // ignore if unsupported
    }
    if (callStateRef.current.status === 'active') {
      void sendOffer(true);
    }
  };

  const ensurePc = () => {
    if (pcRef.current) return pcRef.current;
    const pc = new RTCPeerConnection(DEFAULT_RTC_CONFIG);
    pcRef.current = pc;

    syncLocalTracksToPc(pc, true);

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        onSendRtcSignal({
          toUid: callStateRef.current.peer.uid,
          callId: callStateRef.current.callId,
          signalType: 'ice',
          payload: e.candidate.toJSON(),
        });
      }
    };

    const handleConnChange = () => {
      const state = pc.connectionState;
      const iceState = pc.iceConnectionState;
      if (state === 'connected' || iceState === 'connected' || iceState === 'completed') {
        if (iceRecoverTimerRef.current) {
          clearTimeout(iceRecoverTimerRef.current);
          iceRecoverTimerRef.current = null;
        }
        setConnState('connected');
      } else if (
        state === 'disconnected' ||
        state === 'failed' ||
        iceState === 'disconnected' ||
        iceState === 'failed'
      ) {
        setConnState('reconnecting');
        if (state === 'failed' || iceState === 'failed') {
          triggerIceRestart();
        } else if (!iceRecoverTimerRef.current) {
          iceRecoverTimerRef.current = setTimeout(() => {
            iceRecoverTimerRef.current = null;
            if (
              pcRef.current &&
              (pcRef.current.iceConnectionState === 'disconnected' ||
                pcRef.current.connectionState === 'disconnected')
            ) {
              triggerIceRestart();
            }
          }, 3500);
        }
      }
    };

    pc.onconnectionstatechange = handleConnChange;
    pc.oniceconnectionstatechange = handleConnChange;

    pc.ontrack = (e) => {
      const incoming = e.streams[0] || new MediaStream([e.track]);
      const role = remoteStreamRolesRef.current[incoming.id] || 'camera';

      if (role === 'screen') {
        setRemoteScreenStream((prev) => {
          const map = new Map<string, MediaStreamTrack>();
          prev?.getTracks().forEach((t) => {
            if (t.readyState !== 'ended' && t.kind !== e.track.kind) map.set(t.id, t);
          });
          incoming.getTracks().forEach((t) => {
            if (t.readyState !== 'ended') map.set(t.id, t);
          });
          map.set(e.track.id, e.track);
          return new MediaStream(Array.from(map.values()));
        });
      } else {
        setRemoteCamStream((prev) => {
          const map = new Map<string, MediaStreamTrack>();
          prev?.getTracks().forEach((t) => {
            if (t.readyState !== 'ended' && t.kind !== e.track.kind) map.set(t.id, t);
          });
          incoming.getTracks().forEach((t) => {
            if (t.readyState !== 'ended') map.set(t.id, t);
          });
          map.set(e.track.id, e.track);
          return new MediaStream(Array.from(map.values()));
        });
        if (e.track.kind === 'video' && e.track.readyState === 'live') {
          setRemoteHasVideo(true);
        }
      }

      e.track.onunmute = () => {
        if (role === 'camera' && e.track.kind === 'video') {
          setRemoteHasVideo(true);
        }
      };
      // Do NOT clear remoteHasVideo on transient e.track.onmute;
      // keeping the <video> mounted prevents decoder freeze/blank screens during brief keyframe gaps.
      e.track.onended = () => {
        if (role === 'screen') {
          setRemoteScreenStream(null);
        } else if (e.track.kind === 'video') {
          setRemoteHasVideo(false);
        }
      };
    };

    return pc;
  };

  const sendOfferInternal = async (iceRestart = false) => {
    const pc = ensurePc();
    if (makingOfferRef.current) return;
    if (pc.signalingState !== 'stable') return;
    makingOfferRef.current = true;
    try {
      syncLocalTracksToPc(pc, true);
      const offer = await pc.createOffer(iceRestart ? { iceRestart: true } : undefined);
      if (pc.signalingState !== 'stable') return;
      const boostedOfferSdp = offer.sdp ? boostVideoSdpBitrate(offer.sdp) : offer.sdp;
      try {
        await pc.setLocalDescription(
          boostedOfferSdp ? { type: offer.type, sdp: boostedOfferSdp } : offer
        );
      } catch {
        await pc.setLocalDescription(offer);
      }
      initialOfferSentRef.current = true;
      onSendRtcSignal({
        toUid: callStateRef.current.peer.uid,
        callId: callStateRef.current.callId,
        signalType: 'offer',
        payload: {
          sdp: pc.localDescription,
          streamRoles: getLocalStreamRoles(),
          mediaState: { camOn: camOnRef.current, micOn: micOnRef.current },
        },
      });
    } catch {
      // ignore transient glare
    } finally {
      makingOfferRef.current = false;
    }
  };

  const sendOffer = (iceRestart = false) =>
    enqueueSignalTask(() => sendOfferInternal(iceRestart));

  const processRtcSignalInternal = async (sig: RtcSignalMessage) => {
    if (sig.callId !== callStateRef.current.callId) return;

    if (sig.signalType === 'ready') {
      if (callStateRef.current.direction === 'outgoing' && !initialOfferSentRef.current) {
        await sendOfferInternal(false);
      }
      return;
    }

    if (sig.signalType === 'media-state') {
      const payload = sig.payload as { camOn?: boolean; micOn?: boolean } | null;
      if (payload && typeof payload.camOn === 'boolean') {
        setPeerCamOff(!payload.camOn);
      }
      return;
    }

    const pc = ensurePc();
    const polite = currentUser.uid < callStateRef.current.peer.uid;

    if (sig.signalType === 'offer') {
      const raw = sig.payload as
        | {
            sdp: RTCSessionDescriptionInit;
            streamRoles?: Record<string, 'camera' | 'screen'>;
            mediaState?: { camOn?: boolean; micOn?: boolean };
          }
        | RTCSessionDescriptionInit;
      const sdp =
        'sdp' in raw && typeof raw.sdp === 'object' ? raw.sdp : (raw as RTCSessionDescriptionInit);
      if ('streamRoles' in raw && raw.streamRoles) {
        remoteStreamRolesRef.current = { ...remoteStreamRolesRef.current, ...raw.streamRoles };
      }
      if ('mediaState' in raw && raw.mediaState && typeof raw.mediaState.camOn === 'boolean') {
        setPeerCamOff(!raw.mediaState.camOn);
      }

      const offerCollision = makingOfferRef.current || pc.signalingState !== 'stable';
      if (!polite && offerCollision) return;
      if (offerCollision && polite) {
        await pc.setLocalDescription({ type: 'rollback' }).catch(() => {});
      }

      try {
        await pc.setRemoteDescription(new RTCSessionDescription(sdp));
      } catch {
        return;
      }
      for (const ice of pendingIceRef.current) {
        await pc.addIceCandidate(new RTCIceCandidate(ice)).catch(() => {});
      }
      pendingIceRef.current = [];

      syncLocalTracksToPc(pc, false);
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
        toUid: callStateRef.current.peer.uid,
        callId: callStateRef.current.callId,
        signalType: 'answer',
        payload: {
          sdp: pc.localDescription,
          streamRoles: getLocalStreamRoles(),
          mediaState: { camOn: camOnRef.current, micOn: micOnRef.current },
        },
      });
    } else if (sig.signalType === 'answer') {
      const raw = sig.payload as
        | {
            sdp: RTCSessionDescriptionInit;
            streamRoles?: Record<string, 'camera' | 'screen'>;
            mediaState?: { camOn?: boolean; micOn?: boolean };
          }
        | RTCSessionDescriptionInit;
      const sdp =
        'sdp' in raw && typeof raw.sdp === 'object' ? raw.sdp : (raw as RTCSessionDescriptionInit);
      if ('streamRoles' in raw && raw.streamRoles) {
        remoteStreamRolesRef.current = { ...remoteStreamRolesRef.current, ...raw.streamRoles };
      }
      if ('mediaState' in raw && raw.mediaState && typeof raw.mediaState.camOn === 'boolean') {
        setPeerCamOff(!raw.mediaState.camOn);
      }
      if (pc.signalingState !== 'have-local-offer') return;
      try {
        await pc.setRemoteDescription(new RTCSessionDescription(sdp));
      } catch {
        return;
      }
      for (const ice of pendingIceRef.current) {
        await pc.addIceCandidate(new RTCIceCandidate(ice)).catch(() => {});
      }
      pendingIceRef.current = [];
    } else if (sig.signalType === 'ice') {
      const ice = sig.payload as RTCIceCandidateInit;
      if (pc.remoteDescription) {
        await pc.addIceCandidate(new RTCIceCandidate(ice)).catch(() => {});
      } else {
        pendingIceRef.current.push(ice);
      }
    }
  };

  const processRtcSignal = (sig: RtcSignalMessage) =>
    enqueueSignalTask(() => processRtcSignalInternal(sig));

  useEffect(() => {
    registerDirectRtcHandler((sig) => {
      if (sig.callId !== callStateRef.current.callId) return;
      if (!mediaReadyRef.current) {
        queuedSignalsRef.current.push(sig);
        return;
      }
      void processRtcSignal(sig);
    });
    return () => {
      registerDirectRtcHandler(null);
    };
  }, [callState.callId]);

  // Keep remoteHasVideo derived cleanly from remoteCamStream tracks
  useEffect(() => {
    if (!remoteCamStream) {
      setRemoteHasVideo(false);
      return;
    }
    const syncFlag = () => {
      setRemoteHasVideo(remoteCamStream.getVideoTracks().some((t) => t.readyState === 'live'));
    };
    syncFlag();
    remoteCamStream.addEventListener('addtrack', syncFlag);
    remoteCamStream.addEventListener('removetrack', syncFlag);
    return () => {
      remoteCamStream.removeEventListener('addtrack', syncFlag);
      remoteCamStream.removeEventListener('removetrack', syncFlag);
    };
  }, [remoteCamStream]);

  const applyVideoLens = async (lensId: LensId) => {
    activeLensRef.current = lensId;
    setActiveLens(lensId);

    const rawVideoTrack = rawStreamRef.current?.getVideoTracks()[0];
    if (!rawVideoTrack) return;

    let outTrack: MediaStreamTrack = rawVideoTrack;
    if (lensId === 'none') {
      lensPipelineRef.current?.destroy();
      lensPipelineRef.current = null;
    } else {
      const sourceStream = new MediaStream([rawVideoTrack]);
      if (lensPipelineRef.current) {
        lensPipelineRef.current.setLens(lensId);
        lensPipelineRef.current.setSourceStream(sourceStream);
        outTrack = lensPipelineRef.current.track;
      } else {
        const pipe = createLensPipeline(sourceStream, lensId);
        if (pipe) {
          lensPipelineRef.current = pipe;
          outTrack = pipe.track;
        }
      }
    }

    outTrack.enabled = camOnRef.current;
    const audioTracks = rawStreamRef.current?.getAudioTracks() || [];
    const nextLocal = new MediaStream([...audioTracks, outTrack]);
    localStreamRef.current = nextLocal;
    setLocalStreamState(nextLocal);

    const pc = pcRef.current;
    if (pc) {
      const sender = findCameraVideoSender(pc);
      if (sender) {
        await sender.replaceTrack(outTrack).catch(() => {});
        tuneSenderParameters(pc);
      } else if (callStateRef.current.status === 'active') {
        pc.addTrack(outTrack, nextLocal);
        await sendOffer();
      }
    }
  };

  // Acquire instant HD camera preview immediately on mount for video calls (while ringing!)
  useEffect(() => {
    if (callState.mode !== 'video') {
      mediaInitPromiseRef.current = Promise.resolve();
      return;
    }
    let cancelled = false;

    const initVideoPreview = async () => {
      if (typeof navigator.mediaDevices?.getUserMedia !== 'function') return;
      let stream: MediaStream | null = null;
      try {
        stream = await acquireCallStream({ video: true, facingMode: 'user' });
      } catch {
        try {
          stream = await acquireCallStream({ video: false, facingMode: 'user' });
          if (!cancelled) {
            setCamOn(false);
            setNotice('Camera unavailable — ready with audio only.');
          }
        } catch {
          if (!cancelled) {
            setCamOn(false);
            setMicOn(false);
            setNotice('Mic & camera permission blocked. Check browser settings.');
          }
        }
      }

      if (cancelled) {
        stream?.getTracks().forEach((t) => t.stop());
        return;
      }

      if (stream) {
        const shouldMuteMicDuringIncomingRing =
          callStateRef.current.direction === 'incoming' &&
          callStateRef.current.status === 'ringing';
        stream.getAudioTracks().forEach((t) => {
          t.enabled = !shouldMuteMicDuringIncomingRing && micOnRef.current;
        });
        rawStreamRef.current = stream;
        localStreamRef.current = stream;
        setLocalStreamState(stream);
        setMicOn(stream.getAudioTracks().length > 0);
        setCamOn(stream.getVideoTracks().length > 0);
      }
    };

    mediaInitPromiseRef.current = initVideoPreview();

    return () => {
      cancelled = true;
    };
  }, [callState.callId, callState.mode]);

  // Start / complete WebRTC handshake once call becomes active
  useEffect(() => {
    if (callState.status !== 'active') return;
    let mounted = true;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;

    const activateCallAndHandshake = async () => {
      if (mediaInitPromiseRef.current) {
        await mediaInitPromiseRef.current;
      }
      if (!mounted) return;

      if (!rawStreamRef.current && typeof navigator.mediaDevices?.getUserMedia === 'function') {
        try {
          const stream = await acquireCallStream({
            video: callState.mode === 'video',
            facingMode,
          });
          if (!mounted) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          rawStreamRef.current = stream;
          localStreamRef.current = stream;
          setLocalStreamState(stream);
          setMicOn(stream.getAudioTracks().length > 0);
          setCamOn(stream.getVideoTracks().length > 0 && callState.mode === 'video');
        } catch {
          if (callState.mode === 'video') {
            try {
              const audioOnly = await acquireCallStream({ video: false, facingMode });
              if (!mounted) {
                audioOnly.getTracks().forEach((t) => t.stop());
                return;
              }
              rawStreamRef.current = audioOnly;
              localStreamRef.current = audioOnly;
              setLocalStreamState(audioOnly);
              setCamOn(false);
              setMicOn(audioOnly.getAudioTracks().length > 0);
              setNotice('Camera unavailable — connected with audio only.');
            } catch {
              setCamOn(false);
              setMicOn(false);
              setNotice('Mic & camera permission blocked. Check browser settings.');
            }
          } else {
            setMicOn(false);
            setNotice('Microphone permission was blocked.');
          }
        }
      }

      if (!mounted) return;

      if (rawStreamRef.current) {
        rawStreamRef.current.getAudioTracks().forEach((t) => {
          t.enabled = micOnRef.current;
        });
        rawStreamRef.current.getVideoTracks().forEach((t) => {
          t.enabled = camOnRef.current;
        });
      }
      if (localStreamRef.current) {
        localStreamRef.current.getAudioTracks().forEach((t) => {
          t.enabled = micOnRef.current;
        });
        localStreamRef.current.getVideoTracks().forEach((t) => {
          t.enabled = camOnRef.current;
        });
      }

      const pc = ensurePc();
      tuneSenderParameters(pc);
      mediaReadyRef.current = true;

      const queued = [...queuedSignalsRef.current];
      queuedSignalsRef.current = [];
      for (const sig of queued) {
        await processRtcSignal(sig);
      }

      emitMediaState();

      if (callState.direction === 'incoming' && !readySentRef.current) {
        readySentRef.current = true;
        onSendRtcSignal({
          toUid: callState.peer.uid,
          callId: callState.callId,
          signalType: 'ready',
          payload: null,
        });
      } else if (callState.direction === 'outgoing') {
        fallbackTimer = setTimeout(() => {
          if (mounted && !initialOfferSentRef.current) {
            void sendOffer(false);
          }
        }, 350);
      }
    };

    void activateCallAndHandshake();

    return () => {
      mounted = false;
      if (fallbackTimer) clearTimeout(fallbackTimer);
    };
  }, [callState.status, callState.callId]);

  // Attach remote audio elements cleanly and keep audio playing across minimize/expand
  useEffect(() => {
    const bindAudio = (el: HTMLAudioElement | null, stream: MediaStream | null) => {
      if (!el) return () => {};
      if (el.srcObject !== stream) {
        el.srcObject = stream;
      }
      el.muted = false;
      el.volume = 1;
      const playNow = () => {
        if (stream && stream.getAudioTracks().length > 0) {
          el.play().catch((err) => {
            if (err?.name === 'NotAllowedError') {
              setAutoplayBlocked(true);
            }
          });
        }
      };
      playNow();
      const tracks = stream?.getAudioTracks() || [];
      tracks.forEach((t) => {
        t.addEventListener('unmute', playNow);
      });
      return () => {
        tracks.forEach((t) => {
          t.removeEventListener('unmute', playNow);
        });
      };
    };

    const cleanCam = bindAudio(remoteAudioRef.current, remoteCamStream);
    const cleanScreen = bindAudio(remoteScreenAudioRef.current, remoteScreenStream);
    return () => {
      cleanCam();
      cleanScreen();
    };
  }, [remoteCamStream, remoteScreenStream, minimized]);

  // Retry only missing initial ready/offer handshake — never disrupt in-flight ICE negotiation
  useEffect(() => {
    if (callState.status !== 'active' || connState === 'connected' || !socketConnected) {
      return;
    }
    let attempts = 0;
    const retryTimer = setInterval(() => {
      attempts += 1;
      if (attempts > 6) {
        clearInterval(retryTimer);
        return;
      }
      const pc = pcRef.current;
      if (callStateRef.current.direction === 'incoming') {
        if (!pc || (!pc.remoteDescription && pc.signalingState === 'stable')) {
          onSendRtcSignal({
            toUid: callStateRef.current.peer.uid,
            callId: callStateRef.current.callId,
            signalType: 'ready',
            payload: null,
          });
        }
      } else if (callStateRef.current.direction === 'outgoing') {
        if (!pc || (!pc.localDescription && pc.signalingState === 'stable')) {
          void sendOffer(false);
        }
      }
    }, 3000);
    return () => clearInterval(retryTimer);
  }, [callState.status, callState.callId, connState, socketConnected]);

  // Auto-recover WebRTC if WebSocket drops and reconnects during an active call
  useEffect(() => {
    const wasConnected = prevSocketConnectedRef.current;
    prevSocketConnectedRef.current = socketConnected;
    if (!wasConnected && socketConnected && callState.status === 'active') {
      if (connState !== 'connected') {
        triggerIceRestart();
      }
    }
  }, [socketConnected, callState.status, connState]);

  // Silently adapt video resolution/bitrate & preserve audio clarity based on live WebRTC stats
  useEffect(() => {
    if (callState.status !== 'active') return;
    const adaptQuality = async () => {
      const pc = pcRef.current;
      if (!pc || pc.connectionState === 'closed') return;
      if (!socketConnected) {
        if (adaptiveTierRef.current !== '360p') {
          adaptiveTierRef.current = '360p';
          healthyStreakRef.current = 0;
          tuneVideoSendersForHD(pc, getScreenTrackIds(), '360p');
        }
        return;
      }
      try {
        const metrics = await collectAdaptiveCallMetrics(pc);
        const { nextTier, nextHealthyStreak } = evaluateAdaptiveQualityTier(
          adaptiveTierRef.current,
          metrics,
          healthyStreakRef.current
        );
        healthyStreakRef.current = nextHealthyStreak;
        if (nextTier !== adaptiveTierRef.current) {
          adaptiveTierRef.current = nextTier;
          tuneVideoSendersForHD(pc, getScreenTrackIds(), nextTier);
        }
      } catch {
        // Ignore transient getStats errors
      }
    };

    void adaptQuality();
    const id = setInterval(() => void adaptQuality(), 2500);
    return () => clearInterval(id);
  }, [callState.status, socketConnected, connState]);

  // Track accurate wall-clock call duration even if background timers throttle
  useEffect(() => {
    if (callState.status !== 'active') {
      activeStartedAtMsRef.current = null;
      return;
    }
    if (!activeStartedAtMsRef.current) {
      activeStartedAtMsRef.current = connectedAtMs || Date.now();
    } else if (connectedAtMs && connectedAtMs < activeStartedAtMsRef.current) {
      activeStartedAtMsRef.current = connectedAtMs;
    }

    const syncElapsed = () => {
      if (!activeStartedAtMsRef.current) return;
      setElapsedSec(Math.max(0, Math.floor((Date.now() - activeStartedAtMsRef.current) / 1000)));
    };
    syncElapsed();
    const id = setInterval(syncElapsed, 1000);
    document.addEventListener('visibilitychange', syncElapsed);
    window.addEventListener('pageshow', syncElapsed);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', syncElapsed);
      window.removeEventListener('pageshow', syncElapsed);
    };
  }, [callState.status, callState.callId, connectedAtMs]);

  useEffect(() => {
    if (callState.status === 'active' && !notifRequestedRef.current) {
      notifRequestedRef.current = true;
      void requestCallNotificationPermission();
    }
  }, [callState.status]);

  // Keep OS audio focus, Screen Wake Lock (video), and MediaSession controls active
  useEffect(() => {
    syncCallMediaSession({
      active: true,
      peerName: callState.peer.displayName,
      peerPhoto: callState.peer.photoUrl,
      mode: callState.mode,
    });

    if (callState.status === 'active') {
      startBackgroundAudioKeepalive();
      setCallScreenWakeLock(callState.mode === 'video' || camOn);
      bindCallMediaSessionControls({
        active: true,
        onToggleMute: () => void toggleMicRef.current?.(),
        onHangup: () => {
          stopCallRingtone();
          onEndCallRef.current();
        },
        onKeepPlaying: resumeRemoteAudioPlayback,
      });
    } else {
      bindCallMediaSessionControls({ active: false });
      setCallScreenWakeLock(false);
    }

    return () => {
      bindCallMediaSessionControls({ active: false });
      setCallScreenWakeLock(false);
      stopBackgroundAudioKeepalive();
      syncCallMediaSession({
        active: false,
        peerName: '',
        mode: callState.mode,
      });
    };
  }, [
    callState.callId,
    callState.status,
    callState.peer.displayName,
    callState.peer.photoUrl,
    callState.mode,
    camOn,
  ]);

  useEffect(() => {
    updateMediaSessionMicState(micOn);
  }, [micOn]);

  // Silently failover Web Audio DSP -> raw hardware-NS track if AudioContext suspends in background,
  // and recover any OS-terminated tracks cleanly when returning to foreground.
  useEffect(() => {
    if (callState.status !== 'active') return;

    const applyAudioBypassIfNeeded = async () => {
      const processedTrack = localStreamRef.current?.getAudioTracks()[0] || null;
      const rawFallback = getRawAudioFallbackTrack(processedTrack);
      const pc = pcRef.current;
      if (!processedTrack || !rawFallback || !pc) return;

      const audioSender = pc.getSenders().find((s) => s.track?.kind === 'audio');
      if (!audioSender) return;

      const hiddenOrSuspended =
        (typeof document !== 'undefined' && document.hidden) || isDspAudioSuspended(processedTrack);

      if (hiddenOrSuspended && isDspAudioSuspended(processedTrack)) {
        if (!dspBypassActiveRef.current && rawFallback.readyState === 'live') {
          rawFallback.enabled = micOnRef.current;
          dspBypassActiveRef.current = true;
          await audioSender.replaceTrack(rawFallback).catch(() => {});
        }
      } else if (!hiddenOrSuspended && dspBypassActiveRef.current) {
        await resumeDspAudioContext(processedTrack);
        if (!isDspAudioSuspended(processedTrack) && processedTrack.readyState === 'live') {
          processedTrack.enabled = micOnRef.current;
          dspBypassActiveRef.current = false;
          await audioSender.replaceTrack(processedTrack).catch(() => {});
        }
      }
    };

    const audioTrack = localStreamRef.current?.getAudioTracks()[0];
    const unsubDsp = audioTrack
      ? subscribeDspAudioHealth(audioTrack, () => {
          void applyAudioBypassIfNeeded();
        })
      : () => {};

    const handleLifecycleChange = async () => {
      const isHidden = typeof document !== 'undefined' && document.hidden;

      if (callState.status === 'active') {
        if (isHidden) {
          // While backgrounded, preserve audio & peer connection while lowering camera bandwidth
          // unless Document/Video PiP is actively displayed.
          const pc = pcRef.current;
          if (pc && pc.connectionState !== 'closed' && !pipWindowOpen) {
            if (adaptiveTierRef.current !== '360p') {
              adaptiveTierRef.current = '360p';
              healthyStreakRef.current = 0;
              tuneVideoSendersForHD(pc, getScreenTrackIds(), '360p');
            }
          }
          await applyAudioBypassIfNeeded();
          return;
        }

        // Returned to foreground (visible / pageshow / focus / online):
        startBackgroundAudioKeepalive();
        resumeRemoteAudioPlayback();

        const curAudio = localStreamRef.current?.getAudioTracks()[0];
        if (curAudio) {
          await resumeDspAudioContext(curAudio);
        }
        await applyAudioBypassIfNeeded();

        // Recover ONLY tracks that the mobile OS forcibly ended during background/lock screen;
        // if existing tracks are still live & valid, never restart or re-request mic access.
        if (!recoveringMediaRef.current && typeof navigator.mediaDevices?.getUserMedia === 'function') {
          const curRawAudio = rawStreamRef.current?.getAudioTracks()[0];
          const curRawVideo = rawStreamRef.current?.getVideoTracks()[0];
          const audioDead = !curRawAudio || curRawAudio.readyState === 'ended';
          const videoDead =
            callState.mode === 'video' &&
            camOnRef.current &&
            (!curRawVideo || curRawVideo.readyState === 'ended');

          if (audioDead || videoDead) {
            recoveringMediaRef.current = true;
            try {
              const recovered = await acquireCallStream({
                video: videoDead,
                facingMode,
              });
              const pc = pcRef.current;
              const newAudio = recovered.getAudioTracks()[0];
              const newVideo = recovered.getVideoTracks()[0];

              if (audioDead && newAudio) {
                newAudio.enabled = micOnRef.current;
                const prevAudio = rawStreamRef.current?.getAudioTracks() || [];
                prevAudio.forEach((t) => rawStreamRef.current?.removeTrack(t));
                rawStreamRef.current?.addTrack(newAudio);
                if (localStreamRef.current) {
                  localStreamRef.current.getAudioTracks().forEach((t) => localStreamRef.current?.removeTrack(t));
                  localStreamRef.current.addTrack(newAudio);
                  setLocalStreamState(new MediaStream(localStreamRef.current.getTracks()));
                }
                const aSender = pc?.getSenders().find((s) => s.track?.kind === 'audio');
                if (aSender) {
                  await aSender.replaceTrack(newAudio).catch(() => {});
                }
              } else {
                recovered.getAudioTracks().forEach((t) => t.stop());
              }

              if (videoDead && newVideo) {
                newVideo.enabled = camOnRef.current;
                const prevVid = rawStreamRef.current?.getVideoTracks() || [];
                prevVid.forEach((t) => rawStreamRef.current?.removeTrack(t));
                rawStreamRef.current?.addTrack(newVideo);
                if (activeLensRef.current !== 'none') {
                  await applyVideoLens(activeLensRef.current);
                } else if (localStreamRef.current) {
                  localStreamRef.current.getVideoTracks().forEach((t) => localStreamRef.current?.removeTrack(t));
                  localStreamRef.current.addTrack(newVideo);
                  setLocalStreamState(new MediaStream(localStreamRef.current.getTracks()));
                  const vSender = pc ? findCameraVideoSender(pc) : undefined;
                  if (vSender) {
                    await vSender.replaceTrack(newVideo).catch(() => {});
                  }
                }
              } else {
                recovered.getVideoTracks().forEach((t) => t.stop());
              }
            } catch {
              // Keep existing session alive even if a single track recovery fails
            } finally {
              recoveringMediaRef.current = false;
            }
          }
        }

        const pc = pcRef.current;
        if (pc && pc.connectionState !== 'closed') {
          if (
            pc.iceConnectionState === 'disconnected' ||
            pc.iceConnectionState === 'failed' ||
            pc.connectionState === 'disconnected' ||
            pc.connectionState === 'failed'
          ) {
            triggerIceRestart();
          }
          adaptiveTierRef.current = '720p';
          healthyStreakRef.current = 1;
          tuneVideoSendersForHD(pc, getScreenTrackIds(), '720p');
        }
      }
    };

    document.addEventListener('visibilitychange', handleLifecycleChange);
    window.addEventListener('pageshow', handleLifecycleChange);
    window.addEventListener('focus', handleLifecycleChange);
    window.addEventListener('online', handleLifecycleChange);
    return () => {
      unsubDsp();
      document.removeEventListener('visibilitychange', handleLifecycleChange);
      window.removeEventListener('pageshow', handleLifecycleChange);
      window.removeEventListener('focus', handleLifecycleChange);
      window.removeEventListener('online', handleLifecycleChange);
    };
  }, [callState.callId, callState.status, callState.mode, pipWindowOpen, facingMode, localStreamState]);

  // Ringtone + high-priority incoming call notification
  useEffect(() => {
    if (callState.status === 'ringing') {
      startCallRingtone(callState.direction === 'incoming' ? 'incoming' : 'outgoing');
      if (callState.direction === 'incoming') {
        void showIncomingCallNotification({
          callId: callState.callId,
          calleeUid: currentUser.uid,
          callerUid: callState.peer.uid,
          peerName: callState.peer.displayName,
          peerPhoto: callState.peer.photoUrl,
          mode: callState.mode,
          onOpen: expandCall,
        });
      } else {
        void clearIncomingCallNotification(callState.callId);
      }
    } else {
      stopCallRingtone();
      void clearIncomingCallNotification(callState.callId);
    }
    return () => {
      stopCallRingtone();
      void clearIncomingCallNotification(callState.callId);
    };
  }, [
    callState.callId,
    callState.status,
    callState.direction,
    callState.mode,
    callState.peer.displayName,
    callState.peer.uid,
    callState.peer.photoUrl,
    currentUser.uid,
  ]);

  useEffect(() => {
    const statusText =
      callState.status === 'ringing'
        ? callState.direction === 'incoming'
          ? `Incoming ${callState.mode} call`
          : peerOnline === false
            ? 'Offline · Ringing...'
            : 'Ringing...'
        : connState === 'connected'
          ? formatDuration(elapsedSec)
          : connState === 'reconnecting'
            ? 'Reconnecting...'
            : 'Connecting...';

    const syncSystemNotification = () => {
      if (callState.status === 'ringing' && callState.direction === 'incoming') {
        void clearOngoingCallNotification(callState.callId);
        return;
      }
      // On Android native wrapper, keep Foreground Service running continuously for active calls
      // even before minimizing so screen lock / home button is covered instantly without race gaps.
      const shouldShow =
        minimized ||
        document.hidden ||
        (isNativeAndroidBridgeAvailable() && callState.status === 'active');

      if (shouldShow) {
        void showOngoingCallNotification({
          callId: callState.callId,
          peerName: callState.peer.displayName,
          peerPhoto: callState.peer.photoUrl,
          mode: callState.mode,
          statusLabel: statusText,
          muted: !micOn,
          connectedAtMs: activeStartedAtMsRef.current,
          onRestore: expandCall,
        });
      } else {
        void clearOngoingCallNotification(callState.callId);
      }
    };

    syncSystemNotification();
    document.addEventListener('visibilitychange', syncSystemNotification);
    return () => {
      document.removeEventListener('visibilitychange', syncSystemNotification);
    };
  }, [
    callState.callId,
    minimized,
    callState.status,
    callState.direction,
    callState.mode,
    callState.peer.displayName,
    callState.peer.photoUrl,
    connState,
    elapsedSec,
    peerOnline,
    micOn,
  ]);

  // Listen to Mute / Unmute / Return / End actions from Android Foreground Service or SW Notification
  useEffect(() => {
    const handleAction = (action: 'return' | 'mute' | 'unmute' | 'end', targetCallId: string) => {
      if (targetCallId && targetCallId !== callStateRef.current.callId) return;
      if (action === 'return') {
        expandCall();
      } else if (action === 'mute') {
        if (micOnRef.current) void toggleMicRef.current?.();
      } else if (action === 'unmute') {
        if (!micOnRef.current) void toggleMicRef.current?.();
      } else if (action === 'end') {
        stopCallRingtone();
        onEndCallRef.current();
      }
    };

    const unsubNative = androidBridge.subscribeCallActions(({ callId, action }) => {
      handleAction(action, callId);
    });

    const onExternalWindowAction = (ev: Event) => {
      const detail = (ev as CustomEvent<{ callId?: string; action?: string }>).detail;
      if (!detail?.action) return;
      const act = detail.action as 'return' | 'mute' | 'unmute' | 'end';
      handleAction(act, String(detail.callId || ''));
    };
    window.addEventListener('knect:external-call-action', onExternalWindowAction);

    return () => {
      unsubNative();
      window.removeEventListener('knect:external-call-action', onExternalWindowAction);
    };
  }, [callState.callId]);

  useEffect(() => {
    const cid = callState.callId;
    return () => {
      stopCallRingtone();
      setCallScreenWakeLock(false);
      stopBackgroundAudioKeepalive();
      void clearIncomingCallNotification(cid);
      void clearOngoingCallNotification(cid);
      if (endArmTimerRef.current) {
        clearTimeout(endArmTimerRef.current);
        endArmTimerRef.current = null;
      }
      if (iceRecoverTimerRef.current) {
        clearTimeout(iceRecoverTimerRef.current);
        iceRecoverTimerRef.current = null;
      }
      lensPipelineRef.current?.destroy();
      lensPipelineRef.current = null;
      rawStreamRef.current?.getTracks().forEach((t) => t.stop());
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenCleanupRef.current?.();
      screenCleanupRef.current = null;
      pcRef.current?.close();
    };
  }, []);

  const handleGuardedEndCall = () => {
    if (chatInputFocused || chatDraft.trim().length > 0) {
      setNotice('Finish typing or clear chat, then tap End twice to hang up.');
      return;
    }
    if (!endConfirmArmed) {
      setEndConfirmArmed(true);
      if (endArmTimerRef.current) clearTimeout(endArmTimerRef.current);
      endArmTimerRef.current = setTimeout(() => {
        setEndConfirmArmed(false);
        endArmTimerRef.current = null;
      }, 3500);
      return;
    }
    if (endArmTimerRef.current) {
      clearTimeout(endArmTimerRef.current);
      endArmTimerRef.current = null;
    }
    setEndConfirmArmed(false);
    stopCallRingtone();
    onEndCall();
  };

  const unlockAudio = () => {
    setAutoplayBlocked(false);
    unlockCallRingAudio();
    resumeRemoteAudioPlayback();
  };

  const toggleMic = async () => {
    if (!rawStreamRef.current || rawStreamRef.current.getAudioTracks().length === 0) {
      try {
        const audio = await acquireCallStream({ video: false, facingMode });
        const audioTrack = audio.getAudioTracks()[0];
        if (!audioTrack) return;
        if (!rawStreamRef.current) {
          rawStreamRef.current = audio;
        } else {
          rawStreamRef.current.addTrack(audioTrack);
        }
        if (!localStreamRef.current) {
          localStreamRef.current = audio;
          setLocalStreamState(audio);
        } else {
          localStreamRef.current.addTrack(audioTrack);
          setLocalStreamState(new MediaStream(localStreamRef.current.getTracks()));
        }
        setMicOn(true);
        if (callStateRef.current.status === 'active') {
          await sendOffer();
        }
      } catch {
        setNotice('Microphone permission was blocked.');
      }
      return;
    }
    const next = !micOn;
    rawStreamRef.current.getAudioTracks().forEach((t) => (t.enabled = next));
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = next;
      const rawFallback = getRawAudioFallbackTrack(t);
      if (rawFallback) rawFallback.enabled = next;
    });
    setMicOn(next);
    emitMediaState();
  };
  toggleMicRef.current = toggleMic;

  const toggleCam = async () => {
    if (!rawStreamRef.current || rawStreamRef.current.getVideoTracks().length === 0) {
      try {
        const vid = await acquireHighQualityMediaStream({
          video: true,
          audio: false,
          facingMode,
        });
        const videoTrack = vid.getVideoTracks()[0];
        if (!videoTrack) return;
        if (!rawStreamRef.current) {
          rawStreamRef.current = new MediaStream([videoTrack]);
        } else {
          rawStreamRef.current.addTrack(videoTrack);
        }
        setCamOn(true);
        camOnRef.current = true;
        emitMediaState();

        if (activeLensRef.current !== 'none') {
          await applyVideoLens(activeLensRef.current);
        } else {
          const audioTracks = rawStreamRef.current.getAudioTracks();
          const nextLocal = new MediaStream([...audioTracks, videoTrack]);
          localStreamRef.current = nextLocal;
          setLocalStreamState(nextLocal);
          const pc = pcRef.current;
          if (pc) {
            const screenIds = getScreenTrackIds();
            const camTransceiver = pc.getTransceivers().find((t) => {
              if (t.sender.track && screenIds.has(t.sender.track.id)) return false;
              const kind = t.sender.track?.kind || t.receiver.track?.kind;
              return kind === 'video';
            });
            if (camTransceiver) {
              await camTransceiver.sender.replaceTrack(videoTrack);
              const wasRecvOnly = camTransceiver.direction === 'recvonly';
              try {
                camTransceiver.direction = 'sendrecv';
              } catch {
                // ignore
              }
              tuneSenderParameters(pc);
              if (wasRecvOnly && callStateRef.current.status === 'active') {
                await sendOffer();
              }
            } else if (callStateRef.current.status === 'active') {
              pc.addTrack(videoTrack, nextLocal);
              await sendOffer();
            }
          }
        }
      } catch {
        setNotice('Camera unavailable or permission blocked.');
      }
      return;
    }
    const next = !camOn;
    camOnRef.current = next;
    rawStreamRef.current.getVideoTracks().forEach((t) => (t.enabled = next));
    localStreamRef.current?.getVideoTracks().forEach((t) => (t.enabled = next));
    setCamOn(next);
    emitMediaState();
    if (!next) setFiltersOpen(false);
  };

  const reverseCamera = async () => {
    if (!camOn) return;
    const nextFacing = facingMode === 'user' ? 'environment' : 'user';
    const currentRawTrack = rawStreamRef.current?.getVideoTracks()[0];
    const currentDeviceId = currentRawTrack?.getSettings?.().deviceId;

    const result = await acquireCameraStreamForFacing(nextFacing, currentDeviceId, () => {
      const oldTracks = rawStreamRef.current?.getVideoTracks() || [];
      oldTracks.forEach((t) => {
        rawStreamRef.current?.removeTrack(t);
        t.stop();
      });
    });

    if (!result) {
      setNotice('Only one camera is available on this device.');
      return;
    }

    const remainingOld = (rawStreamRef.current?.getVideoTracks() || []).filter(
      (t) => t.id !== result.track.id
    );
    remainingOld.forEach((t) => {
      rawStreamRef.current?.removeTrack(t);
      t.stop();
    });

    if (!rawStreamRef.current) {
      rawStreamRef.current = new MediaStream([result.track]);
    } else {
      rawStreamRef.current.addTrack(result.track);
    }

    setFacingMode(result.facing);

    if (activeLensRef.current !== 'none' && lensPipelineRef.current) {
      lensPipelineRef.current.setSourceStream(new MediaStream([result.track]));
      return;
    }

    const audioTracks = rawStreamRef.current.getAudioTracks();
    const nextLocal = new MediaStream([...audioTracks, result.track]);
    localStreamRef.current = nextLocal;
    setLocalStreamState(nextLocal);

    const pc = pcRef.current;
    if (pc) {
      const sender = findCameraVideoSender(pc);
      if (sender) {
        await sender.replaceTrack(result.track);
        tuneSenderParameters(pc);
      } else if (callStateRef.current.status === 'active') {
        pc.addTrack(result.track, nextLocal);
        await sendOffer();
      }
    }
  };

  const stopScreenShare = async () => {
    if (screenStreamRef.current) {
      const ids = new Set(screenStreamRef.current.getTracks().map((t) => t.id));
      const pc = pcRef.current;
      if (pc) {
        for (const sender of pc.getSenders()) {
          if (sender.track && ids.has(sender.track.id)) {
            pc.removeTrack(sender);
          }
        }
      }
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    }
    screenCleanupRef.current?.();
    screenCleanupRef.current = null;
    setLocalScreenStream(null);
    setScreenSharing(false);
    if (pcRef.current && callStateRef.current.status === 'active') {
      await sendOffer();
    }
  };

  const attachScreenStream = async (display: MediaStream, cleanup?: () => void) => {
    if (screenStreamRef.current) {
      await stopScreenShare();
    }
    screenCleanupRef.current = cleanup || null;
    screenStreamRef.current = display;
    setLocalScreenStream(display);
    setScreenSharing(true);
    const vid = display.getVideoTracks()[0];
    if (vid) {
      vid.onended = () => {
        void stopScreenShare();
      };
    }
    const pc = ensurePc();
    display.getTracks().forEach((t) => pc.addTrack(t, display));
    tuneSenderParameters(pc);
    if (callStateRef.current.status === 'active') {
      await sendOffer();
    }
  };

  const toggleScreen = async () => {
    if (screenSharing) {
      await stopScreenShare();
      return;
    }
    setStageShareIssue(canUseNativeScreenShare() ? null : 'unsupported');
    setStageShareOpen(true);
  };

  const showRemoteVideo = Boolean(remoteCamStream && remoteHasVideo && !peerCamOff);
  const showLocalVideo = Boolean(camOn && localStreamState?.getVideoTracks().length);
  const isIncomingRinging = callState.status === 'ringing' && callState.direction === 'incoming';
  const isOutgoingRinging = callState.status === 'ringing' && callState.direction === 'outgoing';

  const statusLabel =
    callState.status === 'ringing'
      ? callState.direction === 'incoming'
        ? `Incoming ${callState.mode} call`
        : peerOnline === false
          ? 'Offline · Ringing...'
          : 'Ringing...'
      : !socketConnected || connState === 'reconnecting'
        ? 'Reconnecting...'
        : connState === 'connected'
          ? formatDuration(elapsedSec)
          : 'Connecting...';

  const hasMiniVideo =
    !isIncomingRinging &&
    (callState.mode === 'video' ||
      Boolean(remoteScreenStream || localScreenStream || showRemoteVideo || showLocalVideo));

  // Local self-view mirrors ONLY front selfie camera (like WhatsApp/Instagram).
  // Remote stream is never mirrored so natural perspective is preserved.
  const localMirrorClass = facingMode === 'user' ? '-scale-x-100' : '';

  const activeScreenStream = remoteScreenStream || localScreenStream;
  const isShowingLocalScreen = !remoteScreenStream && Boolean(localScreenStream);

  // Floating tab shows BOTH participants simultaneously: primary feed + corner inset
  const miniPrimaryShowsLocal = !activeScreenStream && swappedView;
  const miniPrimaryStream = activeScreenStream
    ? activeScreenStream
    : miniPrimaryShowsLocal
      ? showLocalVideo
        ? localStreamState
        : null
      : showRemoteVideo
        ? remoteCamStream
        : null;
  const miniPrimaryIsLocal = Boolean(!activeScreenStream && miniPrimaryShowsLocal);
  const miniSecondaryStream = activeScreenStream
    ? isShowingLocalScreen
      ? showRemoteVideo
        ? remoteCamStream
        : null
      : showLocalVideo
        ? localStreamState
        : null
    : miniPrimaryShowsLocal
      ? showRemoteVideo
        ? remoteCamStream
        : null
      : showLocalVideo
        ? localStreamState
        : null;
  const miniSecondaryIsLocal = activeScreenStream ? !isShowingLocalScreen : !miniPrimaryShowsLocal;
  const canSwapMiniViews = !activeScreenStream && (showRemoteVideo || showLocalVideo);

  const clampFloatingPos = (x: number, y: number) => {
    if (typeof window === 'undefined') return { x, y };
    const cardW = floatingCardRef.current?.offsetWidth || (window.innerWidth >= 640 ? 176 : 144);
    const cardH = floatingCardRef.current?.offsetHeight || Math.round((cardW * 4) / 3);
    const pad = 10;
    const minX = pad;
    const minY = 56;
    const maxX = Math.max(minX, window.innerWidth - cardW - pad);
    const maxY = Math.max(minY, window.innerHeight - cardH - pad);
    return {
      x: Math.min(Math.max(x, minX), maxX),
      y: Math.min(Math.max(y, minY), maxY),
    };
  };

  useEffect(() => {
    if (!minimized || !floatingPos) return;
    const handleResize = () => {
      setFloatingPos((prev) => (prev ? clampFloatingPos(prev.x, prev.y) : prev));
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [minimized, Boolean(floatingPos)]);

  const handleMiniPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement | null)?.closest('button')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const el = floatingCardRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    floatingDragRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      originX: rect.left,
      originY: rect.top,
      moved: false,
    };
    suppressMiniTapRef.current = false;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const handleMiniPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = floatingDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startClientX;
    const dy = e.clientY - drag.startClientY;
    if (!drag.moved && Math.hypot(dx, dy) >= 6) {
      drag.moved = true;
      suppressMiniTapRef.current = true;
      setIsDraggingMini(true);
    }
    if (drag.moved) {
      e.preventDefault();
      setFloatingPos(clampFloatingPos(drag.originX + dx, drag.originY + dy));
    }
  };

  const handleMiniPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = floatingDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    floatingDragRef.current = null;
    setIsDraggingMini(false);
    try {
      floatingCardRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    if (drag.moved) {
      setTimeout(() => {
        suppressMiniTapRef.current = false;
      }, 60);
    }
  };

  const pipSnapshotRef = useRef({
    primaryStream: miniPrimaryStream,
    primaryIsLocal: miniPrimaryIsLocal,
    secondaryStream: miniSecondaryStream,
    secondaryIsLocal: miniSecondaryIsLocal,
    mirrorLocal: facingMode === 'user',
    peerName: callState.peer.displayName,
    peerPhoto: callState.peer.photoUrl,
    myName: currentUser.displayName,
    myPhoto: currentUser.photoUrl,
    statusLabel,
    micOn,
    canSwap: canSwapMiniViews,
  });
  pipSnapshotRef.current = {
    primaryStream: miniPrimaryStream,
    primaryIsLocal: miniPrimaryIsLocal,
    secondaryStream: miniSecondaryStream,
    secondaryIsLocal: miniSecondaryIsLocal,
    mirrorLocal: facingMode === 'user',
    peerName: callState.peer.displayName,
    peerPhoto: callState.peer.photoUrl,
    myName: currentUser.displayName,
    myPhoto: currentUser.photoUrl,
    statusLabel,
    micOn,
    canSwap: canSwapMiniViews,
  };

  const closeFloatingPip = () => {
    if (pipCleanupRef.current) {
      const fn = pipCleanupRef.current;
      pipCleanupRef.current = null;
      pipSyncRef.current = null;
      fn();
    }
    setPipWindowOpen(false);
  };

  const openFloatingPip = async () => {
    if (pipWindowOpen && pipCleanupRef.current) {
      closeFloatingPip();
      return;
    }
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    type DocPipApi = {
      requestWindow: (opts?: { width?: number; height?: number }) => Promise<Window>;
    };
    const docPip = (window as unknown as { documentPictureInPicture?: DocPipApi })
      .documentPictureInPicture;

    if (docPip && typeof docPip.requestWindow === 'function') {
      try {
        const pipWin = await docPip.requestWindow({ width: 320, height: 420 });
        const d = pipWin.document;
        d.body.style.margin = '0';
        d.body.style.background = '#090B12';
        d.body.style.color = '#ffffff';
        d.body.style.fontFamily = 'system-ui, -apple-system, BlinkMacSystemFont, sans-serif';
        d.body.style.overflow = 'hidden';
        d.body.style.userSelect = 'none';

        const root = d.createElement('div');
        root.style.cssText =
          'position:relative;width:100vw;height:100vh;background:#0D1018;overflow:hidden;';

        const primaryVideo = d.createElement('video');
        primaryVideo.autoplay = true;
        primaryVideo.playsInline = true;
        primaryVideo.muted = true;
        primaryVideo.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block;';

        const primaryFallback = d.createElement('div');
        primaryFallback.style.cssText =
          'position:absolute;inset:0;display:none;flex-direction:column;align-items:center;justify-content:center;gap:8px;background:radial-gradient(circle at top,#1c1f2e,#090b12);';
        const primaryAvatar = d.createElement('img');
        primaryAvatar.referrerPolicy = 'no-referrer';
        primaryAvatar.style.cssText =
          'width:76px;height:76px;border-radius:9999px;object-fit:cover;border:2px solid rgba(255,255,255,0.22);';
        const primaryFallbackName = d.createElement('div');
        primaryFallbackName.style.cssText = 'font-size:13px;font-weight:700;color:#fff;';
        primaryFallback.append(primaryAvatar, primaryFallbackName);

        const topBar = d.createElement('div');
        topBar.style.cssText =
          'position:absolute;top:0;left:0;right:0;padding:8px 10px;background:linear-gradient(to bottom,rgba(0,0,0,0.78),transparent);display:flex;align-items:center;justify-content:space-between;gap:8px;z-index:3;';
        const titleEl = d.createElement('div');
        titleEl.style.cssText =
          'font-size:12px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
        const statusEl = d.createElement('div');
        statusEl.style.cssText =
          'font-size:11px;font-weight:600;color:#6ee7b7;flex-shrink:0;';
        topBar.append(titleEl, statusEl);

        const insetBtn = d.createElement('button');
        insetBtn.type = 'button';
        insetBtn.title = 'Swap camera views';
        insetBtn.style.cssText =
          'position:absolute;right:10px;bottom:56px;width:92px;height:122px;border-radius:14px;overflow:hidden;border:1.5px solid rgba(255,255,255,0.35);background:#151824;padding:0;cursor:pointer;z-index:4;box-shadow:0 10px 24px rgba(0,0,0,0.55);';
        const secondaryVideo = d.createElement('video');
        secondaryVideo.autoplay = true;
        secondaryVideo.playsInline = true;
        secondaryVideo.muted = true;
        secondaryVideo.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block;';
        const secondaryFallback = d.createElement('div');
        secondaryFallback.style.cssText =
          'position:absolute;inset:0;display:none;flex-direction:column;align-items:center;justify-content:center;gap:4px;background:#171A27;color:#e4e4e7;font-size:10px;font-weight:600;';
        const secondaryAvatar = d.createElement('img');
        secondaryAvatar.referrerPolicy = 'no-referrer';
        secondaryAvatar.style.cssText =
          'width:34px;height:34px;border-radius:9999px;object-fit:cover;border:1px solid rgba(255,255,255,0.25);';
        const secondaryLabel = d.createElement('span');
        secondaryFallback.append(secondaryAvatar, secondaryLabel);
        insetBtn.append(secondaryVideo, secondaryFallback);
        insetBtn.onclick = () => {
          if (pipSnapshotRef.current.canSwap) {
            setSwappedView((v) => !v);
          }
        };

        const controls = d.createElement('div');
        controls.style.cssText =
          'position:absolute;left:0;right:0;bottom:0;padding:8px 10px;background:linear-gradient(to top,rgba(0,0,0,0.85),transparent);display:flex;align-items:center;justify-content:center;gap:8px;z-index:3;';

        const makeActionBtn = (label: string, bg: string, fg: string, onClick: () => void) => {
          const b = d.createElement('button');
          b.type = 'button';
          b.textContent = label;
          b.style.cssText = `height:32px;padding:0 12px;border-radius:9999px;border:none;font-size:11px;font-weight:700;cursor:pointer;background:${bg};color:${fg};`;
          b.onclick = onClick;
          return b;
        };

        const micBtn = makeActionBtn('Mic On', 'rgba(255,255,255,0.18)', '#ffffff', () => {
          void toggleMic();
        });
        const swapBtn = makeActionBtn('Swap', 'rgba(255,255,255,0.18)', '#ffffff', () => {
          setSwappedView((v) => !v);
        });
        const endBtn = makeActionBtn('End', '#e11d48', '#ffffff', () => {
          closeFloatingPip();
          onEndCall();
        });
        controls.append(micBtn, swapBtn, endBtn);

        root.append(primaryVideo, primaryFallback, topBar, insetBtn, controls);
        d.body.appendChild(root);

        const syncDocPip = () => {
          const snap = pipSnapshotRef.current;
          titleEl.textContent = snap.peerName;
          statusEl.textContent = snap.statusLabel;

          if (snap.primaryStream) {
            primaryVideo.style.display = 'block';
            primaryFallback.style.display = 'none';
            primaryVideo.style.transform =
              snap.primaryIsLocal && snap.mirrorLocal ? 'scaleX(-1)' : 'none';
            if (primaryVideo.srcObject !== snap.primaryStream) {
              primaryVideo.srcObject = snap.primaryStream;
              void primaryVideo.play().catch(() => {});
            }
          } else {
            primaryVideo.style.display = 'none';
            primaryVideo.srcObject = null;
            primaryFallback.style.display = 'flex';
            primaryAvatar.src = snap.primaryIsLocal ? snap.myPhoto : snap.peerPhoto;
            primaryFallbackName.textContent = snap.primaryIsLocal ? 'You' : snap.peerName;
          }

          if (snap.secondaryStream) {
            secondaryVideo.style.display = 'block';
            secondaryFallback.style.display = 'none';
            secondaryVideo.style.transform =
              snap.secondaryIsLocal && snap.mirrorLocal ? 'scaleX(-1)' : 'none';
            if (secondaryVideo.srcObject !== snap.secondaryStream) {
              secondaryVideo.srcObject = snap.secondaryStream;
              void secondaryVideo.play().catch(() => {});
            }
          } else {
            secondaryVideo.style.display = 'none';
            secondaryVideo.srcObject = null;
            secondaryFallback.style.display = 'flex';
            secondaryAvatar.src = snap.secondaryIsLocal ? snap.myPhoto : snap.peerPhoto;
            secondaryLabel.textContent = snap.secondaryIsLocal ? 'You' : snap.peerName;
          }

          micBtn.textContent = snap.micOn ? 'Mute' : 'Unmute';
          micBtn.style.background = snap.micOn ? 'rgba(255,255,255,0.18)' : '#e11d48';
          swapBtn.style.display = snap.canSwap ? 'inline-flex' : 'none';
          swapBtn.style.alignItems = 'center';
        };

        pipSyncRef.current = syncDocPip;
        syncDocPip();

        const cleanup = () => {
          pipWin.removeEventListener('pagehide', onHide);
          primaryVideo.srcObject = null;
          secondaryVideo.srcObject = null;
          if (!pipWin.closed) {
            pipWin.close();
          }
        };
        const onHide = () => {
          pipCleanupRef.current = null;
          pipSyncRef.current = null;
          primaryVideo.srcObject = null;
          secondaryVideo.srcObject = null;
          setPipWindowOpen(false);
        };
        pipWin.addEventListener('pagehide', onHide);
        pipCleanupRef.current = cleanup;
        setPipWindowOpen(true);
        return;
      } catch {
        // Fallback to composited dual-video PiP below
      }
    }

    // Fallback: Canvas-composited dual-video <video>.requestPictureInPicture()
    if (!document.pictureInPictureEnabled) {
      setNotice('Floating PiP outside browser is unsupported on this device.');
      return;
    }

    try {
      const canvas = document.createElement('canvas');
      canvas.width = 540;
      canvas.height = 720;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const vPrimary = document.createElement('video');
      vPrimary.muted = true;
      vPrimary.autoplay = true;
      vPrimary.playsInline = true;

      const vSecondary = document.createElement('video');
      vSecondary.muted = true;
      vSecondary.autoplay = true;
      vSecondary.playsInline = true;

      const hostVideo = document.createElement('video');
      hostVideo.muted = true;
      hostVideo.autoplay = true;
      hostVideo.playsInline = true;
      hostVideo.className = 'sr-only w-px h-px opacity-0 pointer-events-none fixed bottom-0 right-0';
      document.body.appendChild(hostVideo);

      const drawCover = (
        vid: HTMLVideoElement,
        x: number,
        y: number,
        w: number,
        h: number,
        mirror: boolean
      ) => {
        const vw = vid.videoWidth;
        const vh = vid.videoHeight;
        if (!vw || !vh) return false;
        const scale = Math.max(w / vw, h / vh);
        const dw = vw * scale;
        const dh = vh * scale;
        const dx = x + (w - dw) / 2;
        const dy = y + (h - dh) / 2;
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, y, w, h);
        ctx.clip();
        if (mirror) {
          ctx.translate(x + w, y);
          ctx.scale(-1, 1);
          ctx.drawImage(vid, (w - dw) / 2, (h - dh) / 2, dw, dh);
        } else {
          ctx.drawImage(vid, dx, dy, dw, dh);
        }
        ctx.restore();
        return true;
      };

      const renderFrame = () => {
        const snap = pipSnapshotRef.current;
        if (vPrimary.srcObject !== snap.primaryStream) {
          vPrimary.srcObject = snap.primaryStream;
          if (snap.primaryStream) void vPrimary.play().catch(() => {});
        }
        if (vSecondary.srcObject !== snap.secondaryStream) {
          vSecondary.srcObject = snap.secondaryStream;
          if (snap.secondaryStream) void vSecondary.play().catch(() => {});
        }

        ctx.fillStyle = '#0B0D14';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        const drewPrimary =
          snap.primaryStream &&
          drawCover(
            vPrimary,
            0,
            0,
            canvas.width,
            canvas.height,
            snap.primaryIsLocal && snap.mirrorLocal
          );
        if (!drewPrimary) {
          ctx.fillStyle = '#151826';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.fillStyle = '#ffffff';
          ctx.font = 'bold 26px system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(
            snap.primaryIsLocal ? 'You' : snap.peerName,
            canvas.width / 2,
            canvas.height / 2
          );
        }

        const ix = canvas.width - 172;
        const iy = canvas.height - 230;
        const iw = 152;
        const ih = 204;
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(ix, iy, iw, ih, 18);
        ctx.clip();
        ctx.fillStyle = '#181B29';
        ctx.fillRect(ix, iy, iw, ih);
        const drewSecondary =
          snap.secondaryStream &&
          drawCover(vSecondary, ix, iy, iw, ih, snap.secondaryIsLocal && snap.mirrorLocal);
        if (!drewSecondary) {
          ctx.fillStyle = '#e4e4e7';
          ctx.font = '600 18px system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(snap.secondaryIsLocal ? 'You' : snap.peerName, ix + iw / 2, iy + ih / 2 + 6);
        }
        ctx.restore();
        ctx.strokeStyle = 'rgba(255,255,255,0.65)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.roundRect(ix, iy, iw, ih, 18);
        ctx.stroke();

        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.fillRect(0, 0, canvas.width, 54);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 20px system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(snap.peerName, 18, 34);
        ctx.fillStyle = '#6ee7b7';
        ctx.textAlign = 'right';
        ctx.fillText(snap.statusLabel, canvas.width - 18, 34);
      };

      renderFrame();
      // Interval instead of requestAnimationFrame so frames keep rendering while minimized
      const timer = setInterval(renderFrame, 42);
      const outStream = canvas.captureStream(24);
      hostVideo.srcObject = outStream;
      await hostVideo.play();
      await hostVideo.requestPictureInPicture();

      const cleanup = () => {
        clearInterval(timer);
        hostVideo.removeEventListener('leavepictureinpicture', onLeave);
        vPrimary.srcObject = null;
        vSecondary.srcObject = null;
        hostVideo.srcObject = null;
        outStream.getTracks().forEach((t) => t.stop());
        if (document.pictureInPictureElement === hostVideo) {
          void document.exitPictureInPicture().catch(() => {});
        }
        hostVideo.remove();
      };
      const onLeave = () => {
        pipCleanupRef.current = null;
        pipSyncRef.current = null;
        clearInterval(timer);
        vPrimary.srcObject = null;
        vSecondary.srcObject = null;
        hostVideo.srcObject = null;
        outStream.getTracks().forEach((t) => t.stop());
        hostVideo.remove();
        setPipWindowOpen(false);
      };
      hostVideo.addEventListener('leavepictureinpicture', onLeave);
      pipSyncRef.current = renderFrame;
      pipCleanupRef.current = cleanup;
      setPipWindowOpen(true);
    } catch {
      setNotice('Tap again to pop out floating Picture-in-Picture video.');
    }
  };

  useEffect(() => {
    pipSyncRef.current?.();
  }, [
    miniPrimaryStream,
    miniPrimaryIsLocal,
    miniSecondaryStream,
    miniSecondaryIsLocal,
    facingMode,
    swappedView,
    micOn,
    statusLabel,
    canSwapMiniViews,
  ]);

  useEffect(() => {
    if (
      typeof navigator === 'undefined' ||
      !('mediaSession' in navigator) ||
      typeof navigator.mediaSession.setActionHandler !== 'function'
    ) {
      return;
    }
    const canAutoPip =
      callState.status === 'active' &&
      (callState.mode === 'video' || Boolean(showRemoteVideo || showLocalVideo || activeScreenStream));
    try {
      (
        navigator.mediaSession as MediaSession & {
          setActionHandler: (action: string, handler: (() => void) | null) => void;
        }
      ).setActionHandler(
        'enterpictureinpicture',
        canAutoPip ? () => void openFloatingPip() : null
      );
    } catch {
      // Browser doesn't support enterpictureinpicture action
    }
    return () => {
      try {
        (
          navigator.mediaSession as MediaSession & {
            setActionHandler: (action: string, handler: (() => void) | null) => void;
          }
        ).setActionHandler('enterpictureinpicture', null);
      } catch {
        // ignore
      }
    };
  }, [callState.status, callState.mode, showRemoteVideo, showLocalVideo, Boolean(activeScreenStream)]);

  useEffect(() => {
    return () => {
      closeFloatingPip();
    };
  }, [callState.callId]);

  const callNotificationBar =
    minimized && callBarHost
      ? createPortal(
          <div
            role="button"
            tabIndex={0}
            onClick={expandCall}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                expandCall();
              }
            }}
            aria-label={`Return to call with ${callState.peer.displayName}`}
            className="w-full h-11 px-3 sm:px-5 bg-gradient-to-r from-[#0C2B22] via-[#10382C] to-[#0C2B22] border-b border-emerald-400/35 text-white flex items-center justify-between gap-2 shadow-lg cursor-pointer select-none"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="relative flex h-2.5 w-2.5 shrink-0">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-400" />
              </span>
              <img
                src={callState.peer.photoUrl}
                alt={callState.peer.displayName}
                referrerPolicy="no-referrer"
                className="w-7 h-7 rounded-full object-cover ring-1 ring-emerald-300/60 shrink-0"
              />
              <div className="min-w-0 flex items-center gap-2">
                <span className="text-xs sm:text-sm font-bold truncate">
                  {callState.peer.displayName}
                </span>
                <span className="font-mono-tabular text-[11px] sm:text-xs font-semibold text-emerald-200 shrink-0">
                  {statusLabel}
                </span>
                <span className="hidden md:inline text-[11px] text-emerald-200/75 truncate">
                  · Tap to return to call
                </span>
              </div>
            </div>

            <div
              className="flex items-center gap-1.5 shrink-0"
              onClick={(e) => e.stopPropagation()}
            >
              {isIncomingRinging ? (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      onAcceptIncoming({
                        callId: callState.callId,
                        fromUid: callState.peer.uid,
                        fromName: callState.peer.displayName,
                        fromPhoto: callState.peer.photoUrl,
                        mode: callState.mode,
                      })
                    }
                    aria-label="Accept call"
                    className="h-8 px-3 rounded-full bg-emerald-400 hover:bg-emerald-300 text-zinc-950 font-bold text-xs flex items-center gap-1 cursor-pointer"
                  >
                    <Phone className="w-3.5 h-3.5" />
                    <span>Accept</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onDeclineIncoming({
                        callId: callState.callId,
                        fromUid: callState.peer.uid,
                        fromName: callState.peer.displayName,
                        fromPhoto: callState.peer.photoUrl,
                        mode: callState.mode,
                      })
                    }
                    aria-label="Decline call"
                    className="h-8 px-2.5 rounded-full bg-rose-600 hover:bg-rose-500 text-white font-semibold text-xs flex items-center gap-1 cursor-pointer"
                  >
                    <PhoneOff className="w-3.5 h-3.5" />
                  </button>
                </>
              ) : (
                <>
                  {autoplayBlocked && (
                    <button
                      type="button"
                      onClick={unlockAudio}
                      className="h-8 px-2.5 rounded-full bg-amber-300 text-zinc-950 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Audio</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void toggleMic()}
                    aria-label={micOn ? 'Mute mic' : 'Unmute mic'}
                    className={`w-8 h-8 rounded-full flex items-center justify-center cursor-pointer ${
                      micOn ? 'bg-white/15 hover:bg-white/25 text-white' : 'bg-rose-600 text-white'
                    }`}
                  >
                    {micOn ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
                  </button>
                  {callState.status === 'active' &&
                    (callState.mode === 'video' || showRemoteVideo || showLocalVideo || activeScreenStream) && (
                      <button
                        type="button"
                        onClick={() => void openFloatingPip()}
                        aria-label={pipWindowOpen ? 'Close floating PiP window' : 'Pop out floating dual-video window'}
                        title="Floating movable Picture-in-Picture"
                        className={`w-8 h-8 rounded-full flex items-center justify-center cursor-pointer ${
                          pipWindowOpen
                            ? 'bg-emerald-400 text-zinc-950'
                            : 'bg-white/15 hover:bg-white/25 text-white'
                        }`}
                      >
                        <PictureInPicture2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  <button
                    type="button"
                    onClick={expandCall}
                    aria-label="Expand call"
                    title="Return to call"
                    className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={onEndCall}
                    aria-label="End call"
                    className="h-8 px-2.5 rounded-full bg-rose-600 hover:bg-rose-500 text-white font-semibold text-xs flex items-center gap-1 cursor-pointer"
                  >
                    <PhoneOff className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">End</span>
                  </button>
                </>
              )}
            </div>
          </div>,
          callBarHost
        )
      : null;

  // Determine main stage & floating PiP streams (WhatsApp/Instagram style)
  const mainIsLocalDuringRing = isOutgoingRinging && showLocalVideo;
  const mainShowsRemote =
    !activeScreenStream &&
    !mainIsLocalDuringRing &&
    ((showRemoteVideo && !swappedView) || (showRemoteVideo && !showLocalVideo));
  const mainShowsLocal =
    !activeScreenStream &&
    (mainIsLocalDuringRing ||
      (showLocalVideo && swappedView) ||
      (showLocalVideo && !showRemoteVideo));

  const pipStream = activeScreenStream
    ? showRemoteVideo
      ? remoteCamStream
      : showLocalVideo
        ? localStreamState
        : null
    : mainShowsRemote && showLocalVideo
      ? localStreamState
      : mainShowsLocal && showRemoteVideo
        ? remoteCamStream
        : null;
  const pipIsLocal = activeScreenStream ? !showRemoteVideo : mainShowsRemote;

  const isVideoOffView = !activeScreenStream && !mainShowsRemote && !mainShowsLocal;
  const overlayMessages = isVideoOffView ? callChatMessages : callChatMessages.slice(-6);

  return (
    <>
      <audio
        ref={remoteAudioRef}
        autoPlay
        playsInline
        className="sr-only w-0 h-0 opacity-0 pointer-events-none"
      />
      <audio
        ref={remoteScreenAudioRef}
        autoPlay
        playsInline
        className="sr-only w-0 h-0 opacity-0 pointer-events-none"
      />
      {callNotificationBar}

      {minimized && hasMiniVideo && (
        <div
          ref={floatingCardRef}
          onPointerDown={handleMiniPointerDown}
          onPointerMove={handleMiniPointerMove}
          onPointerUp={handleMiniPointerEnd}
          onPointerCancel={handleMiniPointerEnd}
          onClick={() => {
            if (suppressMiniTapRef.current) return;
            expandCall();
          }}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              expandCall();
            }
          }}
          aria-label="Draggable dual video call window. Drag to move or tap to expand."
          style={
            floatingPos
              ? { left: `${floatingPos.x}px`, top: `${floatingPos.y}px` }
              : undefined
          }
          className={`fixed z-40 w-36 sm:w-44 aspect-[3/4] rounded-2xl overflow-hidden bg-[#13151C] border border-emerald-400/50 shadow-2xl select-none touch-none ${
            floatingPos ? '' : 'bottom-20 right-3 lg:bottom-5 lg:right-5'
          } ${isDraggingMini ? 'cursor-grabbing scale-[1.03] ring-2 ring-emerald-400/70' : 'cursor-grab'} transition-transform`}
        >
          {/* Main Video / Fallback */}
          {miniPrimaryStream ? (
            <CallVideoEl
              key={miniPrimaryIsLocal ? 'mini-primary-local' : 'mini-primary-remote'}
              stream={miniPrimaryStream}
              muted
              className={`w-full h-full object-cover ${
                miniPrimaryIsLocal ? localMirrorClass : ''
              }`}
            />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 bg-gradient-to-b from-[#1A1D2B] to-[#0E1018] p-2">
              <img
                src={miniPrimaryIsLocal ? currentUser.photoUrl : callState.peer.photoUrl}
                alt={miniPrimaryIsLocal ? 'You' : callState.peer.displayName}
                referrerPolicy="no-referrer"
                className="w-12 h-12 rounded-full object-cover ring-2 ring-white/25"
              />
              <span className="text-[10px] font-semibold text-zinc-200 truncate max-w-full">
                {miniPrimaryIsLocal ? 'You' : callState.peer.displayName}
              </span>
            </div>
          )}

          {/* Top Drag Indicator + Pop-out PiP Button */}
          <div className="absolute inset-x-0 top-0 p-1.5 bg-gradient-to-b from-black/75 via-black/30 to-transparent flex items-center justify-between gap-1 pointer-events-none">
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-black/55 border border-white/15 text-[9px] font-semibold text-zinc-200">
              <Move className="w-2.5 h-2.5 text-emerald-300" />
              <span className="font-mono-tabular">{statusLabel}</span>
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void openFloatingPip();
              }}
              aria-label={pipWindowOpen ? 'Close floating PiP window' : 'Pop out floating PiP window'}
              title="Pop out movable floating video window (stays visible when app is minimized)"
              className={`pointer-events-auto w-6 h-6 rounded-full flex items-center justify-center border cursor-pointer ${
                pipWindowOpen
                  ? 'bg-emerald-500 border-emerald-300 text-zinc-950'
                  : 'bg-black/65 hover:bg-black/85 border-white/20 text-white'
              }`}
            >
              <PictureInPicture2 className="w-3 h-3" />
            </button>
          </div>

          {/* Second Person Live Corner Feed */}
          <div className="absolute right-1.5 bottom-8 w-12 sm:w-14 aspect-[3/4] rounded-xl overflow-hidden bg-[#191C28] border border-white/40 shadow-xl">
            {miniSecondaryStream ? (
              <CallVideoEl
                key={miniSecondaryIsLocal ? 'mini-secondary-local' : 'mini-secondary-remote'}
                stream={miniSecondaryStream}
                muted
                className={`w-full h-full object-cover ${
                  miniSecondaryIsLocal ? localMirrorClass : ''
                }`}
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center bg-[#181B28]">
                <img
                  src={miniSecondaryIsLocal ? currentUser.photoUrl : callState.peer.photoUrl}
                  alt={miniSecondaryIsLocal ? 'You' : callState.peer.displayName}
                  referrerPolicy="no-referrer"
                  className="w-7 h-7 rounded-full object-cover ring-1 ring-white/25"
                />
              </div>
            )}
            {canSwapMiniViews && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setSwappedView((v) => !v);
                }}
                aria-label="Swap primary and corner video"
                title="Swap videos"
                className="absolute inset-0 bg-transparent hover:bg-black/30 flex items-end justify-end p-0.5 cursor-pointer"
              >
                <span className="w-4 h-4 rounded-full bg-black/70 text-white flex items-center justify-center">
                  <ArrowLeftRight className="w-2.5 h-2.5" />
                </span>
              </button>
            )}
          </div>

          {/* Bottom Bar: Name + Quick Mute + Expand */}
          <div className="absolute inset-x-0 bottom-0 px-1.5 py-1 bg-gradient-to-t from-black/85 via-black/55 to-transparent flex items-center justify-between gap-1">
            <span className="text-[10px] font-semibold text-white truncate min-w-0">
              {callState.peer.displayName}
            </span>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void toggleMic();
                }}
                aria-label={micOn ? 'Mute mic' : 'Unmute mic'}
                className={`w-5 h-5 rounded-full flex items-center justify-center cursor-pointer ${
                  micOn ? 'bg-white/20 text-white' : 'bg-rose-600 text-white'
                }`}
              >
                {micOn ? <Mic className="w-2.5 h-2.5" /> : <MicOff className="w-2.5 h-2.5" />}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  expandCall();
                }}
                aria-label="Expand call"
                className="w-5 h-5 rounded-full bg-emerald-500/90 text-zinc-950 flex items-center justify-center cursor-pointer"
              >
                <Maximize2 className="w-2.5 h-2.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {isIncomingRinging ? (
        <div
          onPointerDownCapture={() => ensureOverlayHistoryActivated('call', callState.callId)}
          className={
            minimized
              ? 'hidden'
              : 'fixed inset-0 z-[90] bg-[#08090E] flex flex-col justify-between overflow-hidden'
          }
        >
          {callState.mode === 'video' && showLocalVideo ? (
            <CallVideoEl
              key="incoming-preview-local"
              stream={localStreamState}
              muted
              className={`absolute inset-0 w-full h-full object-cover opacity-55 blur-[2px] ${localMirrorClass}`}
            />
          ) : (
            <img
              src={callState.peer.photoUrl}
              alt=""
              referrerPolicy="no-referrer"
              className="absolute inset-0 w-full h-full object-cover opacity-20 blur-2xl scale-110"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-b from-black/75 via-black/45 to-black/85" />

          <div className="relative z-10 flex items-center justify-between px-4 pt-5">
            <button
              type="button"
              onClick={minimizeCall}
              aria-label="Back and minimize incoming call"
              className="w-10 h-10 rounded-full bg-white/12 backdrop-blur-md hover:bg-white/20 text-white flex items-center justify-center cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>

            <div className="px-3 py-1 rounded-full bg-black/50 backdrop-blur-md border border-white/15 text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
              {callState.mode === 'video' ? (
                <Video className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Phone className="w-3.5 h-3.5 text-emerald-400" />
              )}
              <span>Incoming {callState.mode === 'video' ? 'Video' : 'Voice'} Call</span>
            </div>

            <button
              type="button"
              onClick={minimizeCall}
              aria-label="Minimize incoming call"
              className="w-10 h-10 rounded-full bg-white/12 backdrop-blur-md hover:bg-white/20 text-white flex items-center justify-center cursor-pointer"
            >
              <Minimize2 className="w-4 h-4" />
            </button>
          </div>

          <div className="relative z-10 flex flex-col items-center text-center px-6 space-y-4">
            <div className="relative">
              <span className="absolute -inset-2 rounded-full bg-emerald-400/25 animate-ping" />
              <img
                src={callState.peer.photoUrl}
                alt={callState.peer.displayName}
                referrerPolicy="no-referrer"
                className="relative w-28 h-28 rounded-full object-cover ring-4 ring-white/25 shadow-2xl"
              />
            </div>
            <div className="space-y-1">
              <h3 className="font-display text-3xl font-bold text-white drop-shadow">
                {callState.peer.displayName}
              </h3>
              <p className="text-sm text-zinc-200/85">
                {callState.mode === 'video'
                  ? 'Live video preview ready'
                  : 'Incoming Knect voice call...'}
              </p>
            </div>
          </div>

          <div className="relative z-10 pb-10 px-6 flex items-center justify-center gap-8">
            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  stopCallRingtone();
                  onDeclineIncoming({
                    callId: callState.callId,
                    fromUid: callState.peer.uid,
                    fromName: callState.peer.displayName,
                    fromPhoto: callState.peer.photoUrl,
                    mode: callState.mode,
                  });
                }}
                aria-label="Decline call"
                className="w-16 h-16 rounded-full bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center shadow-xl shadow-rose-900/40 cursor-pointer active:scale-95 transition-transform"
              >
                <PhoneOff className="w-7 h-7" />
              </button>
              <span className="text-xs font-semibold text-zinc-300">Decline</span>
            </div>

            {callState.mode === 'video' && (
              <div className="flex flex-col items-center gap-2">
                <button
                  type="button"
                  onClick={() => void toggleCam()}
                  aria-label={camOn ? 'Turn preview camera off' : 'Turn preview camera on'}
                  className={`w-12 h-12 rounded-full backdrop-blur-md border border-white/15 flex items-center justify-center cursor-pointer ${
                    camOn ? 'bg-white/15 text-white' : 'bg-black/60 text-zinc-400'
                  }`}
                >
                  {camOn ? <Video className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />}
                </button>
                <span className="text-[11px] font-medium text-zinc-400">
                  {camOn ? 'Cam On' : 'Cam Off'}
                </span>
              </div>
            )}

            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  unlockCallRingAudio();
                  stopCallRingtone();
                  requestNotifOnce();
                  ensureOverlayHistoryActivated('call', callState.callId);
                  onAcceptIncoming({
                    callId: callState.callId,
                    fromUid: callState.peer.uid,
                    fromName: callState.peer.displayName,
                    fromPhoto: callState.peer.photoUrl,
                    mode: callState.mode,
                  });
                }}
                aria-label="Accept call"
                className="w-16 h-16 rounded-full bg-[#25D366] hover:bg-emerald-400 text-zinc-950 flex items-center justify-center shadow-xl shadow-emerald-900/40 cursor-pointer active:scale-95 transition-transform"
              >
                {callState.mode === 'video' ? (
                  <Video className="w-7 h-7" />
                ) : (
                  <Phone className="w-7 h-7" />
                )}
              </button>
              <span className="text-xs font-semibold text-emerald-300">Accept</span>
            </div>
          </div>
        </div>
      ) : (
        <div
          onPointerDownCapture={() => ensureOverlayHistoryActivated('call', callState.callId)}
          className={
            minimized
              ? 'hidden'
              : 'fixed inset-0 z-[90] h-[100dvh] w-screen bg-[#07080D] flex flex-col overflow-hidden'
          }
        >
          <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden relative">
            {/* Edge-to-Edge Video Stage */}
            <div className="flex-1 min-h-0 relative flex items-center justify-center bg-[#0B0D14] overflow-hidden">
              {activeScreenStream ? (
                <div className="w-full h-full bg-black relative flex items-center justify-center">
                  <CallVideoEl
                    stream={activeScreenStream}
                    muted={isShowingLocalScreen}
                    onAutoplayBlocked={() => setAutoplayBlocked(true)}
                    className="w-full h-full object-contain bg-black"
                  />
                  {isShowingLocalScreen && (
                    <div className="absolute bottom-24 left-1/2 -translate-x-1/2 z-20 px-4 py-2 rounded-full bg-emerald-500/90 text-zinc-950 text-xs font-bold flex items-center gap-2 shadow-xl">
                      <span>You are sharing your screen/media</span>
                      <button
                        type="button"
                        onClick={() => void stopScreenShare()}
                        className="px-2.5 py-0.5 rounded-full bg-zinc-950 text-white text-[11px] cursor-pointer"
                      >
                        Stop
                      </button>
                    </div>
                  )}
                </div>
              ) : mainShowsRemote ? (
                <CallVideoEl
                  key="main-remote"
                  stream={remoteCamStream}
                  muted
                  onAutoplayBlocked={() => setAutoplayBlocked(true)}
                  className="w-full h-full object-cover"
                />
              ) : mainShowsLocal ? (
                <CallVideoEl
                  key="main-local"
                  stream={localStreamState}
                  muted
                  className={`w-full h-full object-cover ${localMirrorClass}`}
                />
              ) : (
                <div
                  className={`flex flex-col items-center text-center gap-3 px-6 transition-transform ${
                    !chatOpen && callChatMessages.length > 0 ? '-translate-y-24 sm:-translate-y-16' : ''
                  }`}
                >
                  <div className="relative">
                    {callState.status === 'ringing' && (
                      <span className="absolute -inset-2.5 rounded-full bg-violet-500/25 animate-ping" />
                    )}
                    <img
                      src={callState.peer.photoUrl}
                      alt={callState.peer.displayName}
                      referrerPolicy="no-referrer"
                      className={`relative w-28 h-28 sm:w-36 sm:h-36 rounded-full object-cover ring-4 ${
                        connState === 'connected' ? 'ring-emerald-400/50' : 'ring-violet-500/40'
                      }`}
                    />
                  </div>
                  <div>
                    <h3 className="font-display text-2xl font-bold text-white">
                      {callState.peer.displayName}
                    </h3>
                    <p className="text-sm text-zinc-400 mt-0.5">{statusLabel}</p>
                  </div>
                </div>
              )}

              {/* Subtle Top & Bottom Gradients for Readability */}
              <div className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-black/75 via-black/35 to-transparent z-10" />
              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-black/65 via-black/25 to-transparent z-10" />

              {/* Outgoing Ringing Overlay Header over Fullscreen Self Preview */}
              {isOutgoingRinging && showLocalVideo && (
                <div className="pointer-events-none absolute top-16 inset-x-4 z-20 flex flex-col items-center text-center gap-2.5">
                  <div className="relative">
                    <span className="absolute -inset-1.5 rounded-full bg-emerald-400/30 animate-ping" />
                    <img
                      src={callState.peer.photoUrl}
                      alt={callState.peer.displayName}
                      referrerPolicy="no-referrer"
                      className="relative w-20 h-20 rounded-full object-cover ring-2 ring-white/40 shadow-2xl"
                    />
                  </div>
                  <div className="px-4 py-1.5 rounded-2xl bg-black/45 backdrop-blur-md border border-white/10">
                    <p className="text-base font-bold text-white">{callState.peer.displayName}</p>
                    <p className="text-xs text-emerald-300 font-medium">{statusLabel}</p>
                  </div>
                </div>
              )}

              {/* Top Floating HUD — Cleanly Arranged Name + Right Corner Controls */}
              <div className="absolute top-3 left-3 right-3 sm:top-4 sm:left-4 sm:right-4 flex items-center justify-between gap-2 z-20 pointer-events-none">
                <div className="flex items-center gap-2 pointer-events-auto min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={minimizeCall}
                    aria-label="Back to app and minimize call"
                    title="Minimize call to notification bar"
                    className="w-9 h-9 rounded-full bg-black/45 hover:bg-black/65 backdrop-blur-md border border-white/15 text-white flex items-center justify-center cursor-pointer shrink-0"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <div className="min-w-0 flex flex-col">
                    <span className="text-sm sm:text-base font-bold text-white leading-tight truncate drop-shadow">
                      {callState.peer.displayName}
                    </span>
                    <span className="text-[11px] font-mono-tabular font-semibold text-zinc-200/90 leading-tight">
                      {statusLabel}
                    </span>
                  </div>
                  {autoplayBlocked && (
                    <button
                      type="button"
                      onClick={unlockAudio}
                      className="px-2.5 py-1 rounded-full bg-amber-300 text-zinc-950 text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      <Volume2 className="w-3 h-3" />
                      <span>Sound</span>
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-1.5 pointer-events-auto shrink-0">
                  {callState.status === 'active' &&
                    (callState.mode === 'video' || showRemoteVideo || showLocalVideo || activeScreenStream) && (
                      <button
                        type="button"
                        onClick={() => void openFloatingPip()}
                        aria-label={pipWindowOpen ? 'Close floating PiP window' : 'Pop out floating dual-video window'}
                        title="Floating movable Picture-in-Picture (works when app is minimized)"
                        className={`w-8 h-8 rounded-full backdrop-blur-md border text-xs font-semibold flex items-center justify-center cursor-pointer ${
                          pipWindowOpen
                            ? 'bg-emerald-500 border-emerald-300 text-zinc-950'
                            : 'bg-black/45 hover:bg-black/65 border-white/15 text-white'
                        }`}
                      >
                        <PictureInPicture2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  <button
                    type="button"
                    onClick={() => setChatOpen((v) => !v)}
                    aria-label={chatOpen ? 'Hide temporary call chat' : 'Open temporary call chat'}
                    className={`relative h-8 px-2.5 sm:px-3 rounded-full backdrop-blur-md border text-xs font-semibold flex items-center gap-1 cursor-pointer ${
                      chatOpen
                        ? 'bg-violet-600/90 border-violet-400/50 text-white'
                        : 'bg-black/45 hover:bg-black/65 border-white/15 text-white'
                    }`}
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Chat</span>
                    {!chatOpen && unreadChatCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full bg-emerald-400 text-zinc-950 text-[10px] font-bold leading-none">
                        {unreadChatCount}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={minimizeCall}
                    aria-label="Minimize call to floating dual-video window"
                    className="w-8 h-8 sm:w-auto sm:px-2.5 rounded-full bg-black/45 hover:bg-black/65 backdrop-blur-md border border-white/15 text-white text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Minimize2 className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Minimize</span>
                  </button>
                </div>
              </div>

              {notice && (
                <div className="absolute top-16 left-4 right-4 sm:right-auto sm:max-w-sm z-30 px-3.5 py-2 rounded-2xl bg-black/70 backdrop-blur-md border border-white/15 text-xs text-zinc-200 flex items-center justify-between gap-2">
                  <span>{notice}</span>
                  <button
                    type="button"
                    onClick={() => setNotice(null)}
                    className="text-zinc-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* Floating PiP Window (Tap to Swap Local <-> Remote like WhatsApp/IG) */}
              {pipStream && (
                <button
                  type="button"
                  onClick={() => setSwappedView((v) => !v)}
                  title="Tap to swap camera views"
                  aria-label="Tap to swap camera views"
                  className="absolute bottom-24 right-3 sm:bottom-24 sm:right-5 w-28 sm:w-36 aspect-[3/4] rounded-2xl overflow-hidden bg-[#161924] border border-white/25 shadow-2xl z-20 cursor-pointer active:scale-95 transition-transform"
                >
                  <CallVideoEl
                    key={pipIsLocal ? 'pip-local' : 'pip-remote'}
                    stream={pipStream}
                    muted
                    className={`w-full h-full object-cover ${
                      pipIsLocal ? localMirrorClass : ''
                    }`}
                  />
                  {activeLens !== 'none' && pipIsLocal && (
                    <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-full bg-black/65 text-[9px] font-bold text-violet-200">
                      {LENS_OPTIONS.find((l) => l.id === activeLens)?.label}
                    </span>
                  )}
                </button>
              )}

              {/* Live Video Filter Picker Dock */}
              {filtersOpen && camOn && (
                <div className="absolute bottom-20 inset-x-3 sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:max-w-xl z-30 p-2 rounded-2xl bg-black/80 backdrop-blur-xl border border-white/15 shadow-2xl">
                  <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
                    {LENS_OPTIONS.map((lens) => {
                      const active = activeLens === lens.id;
                      return (
                        <button
                          key={lens.id}
                          type="button"
                          onClick={() => void applyVideoLens(lens.id)}
                          className={`shrink-0 px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
                            active
                              ? 'bg-violet-600 text-white'
                              : 'bg-white/10 hover:bg-white/20 text-zinc-200'
                          }`}
                        >
                          <span>{lens.emoji}</span>
                          <span>{lens.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Transparent On-Screen Call Chat Stream + Clear Readable Messages */}
              {!chatOpen && (
                <div
                  className={`absolute bottom-3 left-3 z-20 flex flex-col gap-1.5 ${
                    isVideoOffView
                      ? 'right-3 sm:right-auto sm:w-96'
                      : 'w-[calc(100%-9rem)] sm:w-80'
                  }`}
                >
                  {overlayMessages.length > 0 && (
                    <div
                      ref={overlayChatScrollRef}
                      className={`${
                        isVideoOffView ? 'max-h-[42dvh]' : 'max-h-[26dvh]'
                      } overflow-y-auto overscroll-contain space-y-1.5 pr-1`}
                    >
                      {overlayMessages.map((m) => {
                        const isMine = m.uid === currentUser.uid;
                        const isMod = m.uid === 'moderator';
                        return (
                          <div
                            key={m.id}
                            onClick={() => setChatOpen(true)}
                            className={`px-3 py-1.5 rounded-2xl backdrop-blur-[2px] border text-xs text-white cursor-pointer transition-colors [text-shadow:0_1px_4px_rgba(0,0,0,0.95)] ${
                              isMod
                                ? 'bg-amber-500/15 border-amber-300/35'
                                : isMine
                                  ? 'bg-violet-500/20 hover:bg-violet-500/30 border-violet-300/25'
                                  : 'bg-black/15 hover:bg-black/25 border-white/15'
                            }`}
                          >
                            <span className="font-bold text-violet-200 mr-1.5">
                              {isMine ? 'You' : m.displayName}:
                            </span>
                            <span className="text-white font-medium break-words">
                              {renderTextWithLinks(
                                m.text,
                                'underline underline-offset-2 text-sky-300 hover:text-sky-100 break-all'
                              )}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const clean = chatDraft.trim();
                      if (!clean) return;
                      onSendCallChat(clean);
                      setChatDraft('');
                    }}
                    className="flex items-center gap-1.5"
                  >
                    <input
                      type="text"
                      maxLength={400}
                      value={chatDraft}
                      onFocus={() => setChatInputFocused(true)}
                      onBlur={() => setTimeout(() => setChatInputFocused(false), 120)}
                      onChange={(e) => setChatDraft(e.target.value)}
                      placeholder="Temp message (clears on end)..."
                      className="flex-1 min-w-0 h-9 px-3.5 rounded-full bg-transparent focus:bg-black/25 backdrop-blur-sm border border-white/30 text-xs font-medium text-white placeholder:text-white/80 [text-shadow:0_1px_3px_rgba(0,0,0,0.9)] focus:outline-none focus:border-violet-400"
                    />
                    <button
                      type="submit"
                      disabled={!chatDraft.trim()}
                      onMouseDown={(e) => e.preventDefault()}
                      aria-label="Send temporary call message"
                      className="w-9 h-9 rounded-full bg-violet-600/80 hover:bg-violet-500 text-white flex items-center justify-center disabled:opacity-40 cursor-pointer shrink-0 backdrop-blur-sm border border-white/20"
                    >
                      <Send className="w-3.5 h-3.5" />
                    </button>
                  </form>
                </div>
              )}
            </div>

            {/* Transparent Temporary In-Call Chat Panel */}
            {chatOpen && (
              <aside className="h-64 md:h-full w-full md:w-80 lg:w-96 bg-black/30 md:bg-[#0D1018]/50 backdrop-blur-md border-t md:border-t-0 md:border-l border-white/15 flex flex-col overflow-hidden shrink-0 z-20 shadow-2xl">
                <div className="px-4 py-2.5 border-b border-white/[0.1] flex items-center justify-between gap-2 shrink-0">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <MessageCircle className="w-4 h-4 text-violet-400 shrink-0" />
                      <h3 className="text-sm font-bold text-white truncate">In-Call Chat</h3>
                    </div>
                    <p className="text-[11px] text-zinc-200/80 truncate">
                      Temporary · shown in Messages until call ends
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setChatOpen(false)}
                    aria-label="Collapse call chat"
                    className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-zinc-200 flex items-center justify-center cursor-pointer shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div
                  ref={callChatScrollRef}
                  className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2"
                >
                  {callChatMessages.length === 0 ? (
                    <div className="h-full flex flex-col items-center justify-center text-center px-4 py-6 space-y-1.5 [text-shadow:0_1px_3px_rgba(0,0,0,0.9)]">
                      <p className="text-xs font-semibold text-white">
                        No temporary messages yet
                      </p>
                      <p className="text-[11px] text-zinc-200 leading-relaxed">
                        Messages sent here are only visible while this call is active and disappear
                        once it ends.
                      </p>
                    </div>
                  ) : (
                    callChatMessages.map((m) => {
                      const isMine = m.uid === currentUser.uid;
                      const isModerator = m.uid === 'moderator';
                      const isKept = Boolean(m.keptPermanent);
                      const isKeepingThis = keepingMsgId === m.id;
                      return (
                        <div
                          key={m.id}
                          className={`flex flex-col ${
                            isModerator ? 'items-center' : isMine ? 'items-end' : 'items-start'
                          }`}
                        >
                          <div
                            className={`max-w-[85%] rounded-2xl px-3 py-1.5 text-xs leading-snug break-words border backdrop-blur-[2px] [text-shadow:0_1px_3px_rgba(0,0,0,0.95)] ${
                              isModerator
                                ? 'bg-amber-500/20 border-amber-400/40 text-amber-50 text-center'
                                : isKept
                                  ? isMine
                                    ? 'bg-violet-600/55 border-emerald-400/50 text-white rounded-br-sm'
                                    : 'bg-black/45 border-emerald-400/50 text-white rounded-bl-sm'
                                  : isMine
                                    ? 'bg-violet-600/35 border-dashed border-violet-300/35 text-white rounded-br-sm'
                                    : 'bg-black/25 border-dashed border-white/20 text-white rounded-bl-sm'
                            }`}
                          >
                            {!isMine && (
                              <p className="text-[10px] font-bold text-violet-200 mb-0.5">
                                {m.displayName}
                              </p>
                            )}
                            <p className="font-medium whitespace-pre-wrap">
                              {renderTextWithLinks(
                                m.text,
                                'underline underline-offset-2 text-sky-300 hover:text-sky-100 break-all'
                              )}
                            </p>
                            <div
                              className={`mt-1 flex items-center justify-between gap-2 text-[9px] ${
                                isMine ? 'text-white/85' : 'text-zinc-200/85'
                              }`}
                            >
                              {!isModerator && onKeepCallChatMessage ? (
                                isKept ? (
                                  <span className="inline-flex items-center gap-0.5 text-emerald-300 font-semibold">
                                    <BookmarkCheck className="w-2.5 h-2.5" />
                                    <span>Kept</span>
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={isKeepingThis}
                                    onClick={() => {
                                      setKeepingMsgId(m.id);
                                      void Promise.resolve(onKeepCallChatMessage(m)).finally(() =>
                                        setKeepingMsgId((cur) => (cur === m.id ? null : cur))
                                      );
                                    }}
                                    title="Keep this message permanently in chat"
                                    className="inline-flex items-center gap-0.5 text-zinc-300 hover:text-emerald-300 cursor-pointer disabled:opacity-50"
                                  >
                                    <Bookmark className="w-2.5 h-2.5" />
                                    <span>{isKeepingThis ? 'Saving...' : 'Keep'}</span>
                                  </button>
                                )
                              ) : (
                                <span />
                              )}

                              <span className="inline-flex items-center gap-1 ml-auto font-mono-tabular">
                                {!isModerator && (
                                  isKept ? (
                                    <BookmarkCheck
                                      className="w-2.5 h-2.5 text-emerald-300"
                                      aria-label="Kept permanently"
                                    />
                                  ) : (
                                    <Clock
                                      className="w-2.5 h-2.5 opacity-80"
                                      aria-label="Temporary message"
                                    />
                                  )
                                )}
                                <span>
                                  {new Date(m.createdAt).toLocaleTimeString([], {
                                    hour: 'numeric',
                                    minute: '2-digit',
                                  })}
                                </span>
                                {isMine && !isModerator && (
                                  m.seenAt ? (
                                    <CheckCheck className="w-3 h-3 text-[#4ADE80]" aria-label="Seen" />
                                  ) : m.deliveredAt ? (
                                    <CheckCheck className="w-3 h-3 text-white/85" aria-label="Delivered" />
                                  ) : (
                                    <Check className="w-3 h-3 text-white/75" aria-label="Sent" />
                                  )
                                )}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {callChatError && (
                  <div className="px-3 py-1.5 bg-rose-500/15 border-t border-rose-500/30 text-[11px] text-rose-200 flex items-center justify-between gap-2 shrink-0">
                    <span className="truncate">{callChatError}</span>
                    {onClearCallChatError && (
                      <button
                        type="button"
                        onClick={onClearCallChatError}
                        className="text-rose-200 hover:text-white cursor-pointer shrink-0"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const clean = chatDraft.trim();
                    if (!clean) return;
                    onSendCallChat(clean);
                    setChatDraft('');
                  }}
                  className="p-2.5 border-t border-white/[0.1] bg-transparent flex items-center gap-2 shrink-0"
                >
                  <input
                    type="text"
                    maxLength={400}
                    value={chatDraft}
                    onFocus={() => setChatInputFocused(true)}
                    onBlur={() => setTimeout(() => setChatInputFocused(false), 120)}
                    onChange={(e) => setChatDraft(e.target.value)}
                    placeholder="Type temporary message..."
                    className="flex-1 min-w-0 h-9 px-3.5 rounded-full bg-transparent focus:bg-black/25 border border-white/25 text-xs font-medium text-white placeholder:text-white/80 [text-shadow:0_1px_3px_rgba(0,0,0,0.9)] focus:outline-none focus:border-violet-400"
                  />
                  <button
                    type="submit"
                    disabled={!chatDraft.trim()}
                    onMouseDown={(e) => e.preventDefault()}
                    aria-label="Send call chat message"
                    className="w-9 h-9 rounded-full bg-violet-600/85 hover:bg-violet-500 text-white flex items-center justify-center disabled:opacity-40 cursor-pointer shrink-0"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </form>
              </aside>
            )}
          </div>

          {/* Floating Bottom Control Bar — End Call Separated on Far Left + 2-Tap Hangup Guard */}
          <div className="h-[72px] border-t border-white/10 bg-[#0D0F17]/90 backdrop-blur-xl flex items-center justify-center gap-2 sm:gap-3 px-3 shrink-0 z-20">
            <button
              type="button"
              onClick={handleGuardedEndCall}
              aria-label={endConfirmArmed ? 'Confirm end call' : 'End call'}
              title={
                chatInputFocused || chatDraft.trim().length > 0
                  ? 'Finish or clear chat before ending'
                  : endConfirmArmed
                    ? 'Tap again to end call'
                    : 'Tap twice to end call'
              }
              className={`h-10 sm:h-11 rounded-full font-semibold text-xs sm:text-sm flex items-center gap-1.5 cursor-pointer transition-all shrink-0 ${
                chatInputFocused || chatDraft.trim().length > 0
                  ? 'px-3 bg-rose-950/70 border border-rose-500/30 text-rose-300/60'
                  : endConfirmArmed
                    ? 'px-4 bg-rose-500 ring-2 ring-amber-300 text-white animate-pulse'
                    : 'px-3.5 sm:px-4 bg-rose-600 hover:bg-rose-500 text-white'
              }`}
            >
              <PhoneOff className="w-4 h-4 shrink-0" />
              <span>{endConfirmArmed ? 'Tap to End' : 'End'}</span>
            </button>

            <div className="w-px h-6 bg-white/10 shrink-0" />

            <button
              type="button"
              onClick={() => void toggleMic()}
              aria-label={micOn ? 'Mute mic' : 'Unmute mic'}
              className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full flex items-center justify-center cursor-pointer ${
                micOn ? 'bg-[#1D202C] hover:bg-[#272B3B] text-white' : 'bg-rose-600 text-white'
              }`}
            >
              {micOn ? <Mic className="w-4 h-4 sm:w-5 sm:h-5" /> : <MicOff className="w-4 h-4 sm:w-5 sm:h-5" />}
            </button>

            <button
              type="button"
              onClick={() => void toggleCam()}
              aria-label={camOn ? 'Turn camera off' : 'Turn camera on'}
              className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full flex items-center justify-center cursor-pointer ${
                camOn
                  ? 'bg-[#1D202C] hover:bg-[#272B3B] text-white'
                  : 'bg-[#171922] text-zinc-400'
              }`}
            >
              {camOn ? <Video className="w-4 h-4 sm:w-5 sm:h-5" /> : <VideoOff className="w-4 h-4 sm:w-5 sm:h-5" />}
            </button>

            {camOn && (
              <>
                <button
                  type="button"
                  onClick={() => void reverseCamera()}
                  aria-label="Flip camera"
                  title="Flip front / back camera"
                  className="w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-[#1D202C] hover:bg-[#272B3B] text-white flex items-center justify-center cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4 sm:w-5 sm:h-5" />
                </button>

                <button
                  type="button"
                  onClick={() => setFiltersOpen((v) => !v)}
                  aria-label="Video filters and effects"
                  title="Filters & Effects"
                  className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full flex items-center justify-center cursor-pointer ${
                    activeLens !== 'none' || filtersOpen
                      ? 'bg-violet-600 text-white'
                      : 'bg-[#1D202C] hover:bg-[#272B3B] text-white'
                  }`}
                >
                  <Sparkles className="w-4 h-4 sm:w-5 sm:h-5" />
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => void toggleScreen()}
              aria-label={screenSharing ? 'Stop sharing screen or media' : 'Share screen or video'}
              title={screenSharing ? 'Stop sharing' : 'Share screen, video, or whiteboard'}
              className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full flex items-center justify-center cursor-pointer ${
                screenSharing
                  ? 'bg-emerald-500 text-zinc-950'
                  : 'bg-[#1D202C] hover:bg-[#272B3B] text-white'
              }`}
            >
              {screenSharing ? <MonitorOff className="w-4 h-4 sm:w-5 sm:h-5" /> : <MonitorUp className="w-4 h-4 sm:w-5 sm:h-5" />}
            </button>

            <button
              type="button"
              onClick={() => setChatOpen((v) => !v)}
              aria-label={chatOpen ? 'Close temporary call chat' : 'Open temporary call chat'}
              className={`relative w-10 h-10 sm:w-11 sm:h-11 rounded-full flex items-center justify-center cursor-pointer ${
                chatOpen
                  ? 'bg-violet-600 text-white'
                  : 'bg-[#1D202C] hover:bg-[#272B3B] text-white'
              }`}
            >
              <MessageCircle className="w-4 h-4 sm:w-5 sm:h-5" />
              {!chatOpen && unreadChatCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-emerald-400 text-zinc-950 text-[10px] font-bold flex items-center justify-center">
                  {unreadChatCount > 9 ? '9+' : unreadChatCount}
                </span>
              )}
            </button>
          </div>

          <StageShareModal
            open={stageShareOpen}
            initialIssue={stageShareIssue}
            onClose={() => setStageShareOpen(false)}
            onStartStream={(res: StageShareResult) => {
              setStageShareIssue(null);
              void attachScreenStream(res.stream, res.cleanup);
              setNotice(`Sharing ${res.label}`);
            }}
          />
        </div>
      )}
    </>
  );
};
