import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bell, X } from 'lucide-react';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
import {
  addDoc,
  arrayRemove,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { AuthGate } from './components/AuthGate';
import { AdminConsoleModal } from './components/admin/AdminConsoleModal';
import { BottomNav } from './components/BottomNav';
import { ChatView } from './components/ChatView';
import { DirectCallModal } from './components/DirectCallModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FriendsView } from './components/FriendsView';
import { FullProfileModal } from './components/FullProfileModal';
import { LiveRoomModal } from './components/LiveRoomModal';
import { LiveView } from './components/LiveView';
import { MessageAccessModal } from './components/MessageAccessModal';
import { getPlatoGameMeta } from './components/games/catalog';
import { StandaloneGameModal } from './components/games/StandaloneGameModal';
import { ProfileModal } from './components/ProfileModal';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { ReactionsView } from './components/ReactionsView';
import { ReadOnlyMessagesModal } from './components/ReadOnlyMessagesModal';
import { CoinsModal, SearchModal } from './components/SearchAndCoinsModals';
import { SwipeView } from './components/SwipeView';
import { TopBar } from './components/TopBar';
import { useSocket } from './hooks/useSocket';
import { COMMUNITY_PROFILES } from './lib/communityCatalog';
import {
  auth,
  db,
  deterministicPairId,
  handleFirestoreError,
  OperationType,
} from './lib/firebase';
import {
  cancelAppExit,
  consumeProgrammaticBack,
  ensureAppBackTrap,
  exitAppHistory,
  initAppBackGuard,
  isExitingApp,
  pushOverlayHistory,
} from './lib/callHistory';
import {
  clearOngoingCallNotification,
  ensureNotificationAudioUnlocked,
  fetchActiveCallById,
  playCallEndedTone,
  playMessageNotificationChime,
  registerWebPushSubscription,
  requestCallNotificationPermission,
  showMessageNotification,
  unlockCallRingAudio,
} from './lib/callNotification';
import { CallPermissionsModal } from './components/CallPermissionsModal';
import { androidBridge } from './lib/androidBridge';
import {
  CallPermissionsSnapshot,
  inspectCallPermissions,
  needsCallPermissionPrompt,
} from './lib/callPermissions';
import { resolveLastSeenMs } from './lib/presence';
import { isBootstrapAdminEmail } from './lib/adminConfig';
import {
  submitModerationReport,
  subscribeUserBanStatus,
} from './lib/moderationStore';
import { requestMessageAccess } from './lib/messageAccess';
import { useOfflineOutboxAutoSync } from './lib/offlineOutbox';
import type { LensId } from './lib/videoLenses';
import {
  ConversationRecord,
  FriendshipRecord,
  IncomingCallInfo,
  LiveRoomInfo,
  LiveRoomInvite,
  MessageAccessGrantRecord,
  ModerationBanDoc,
  PlatoGameId,
  PublicProfile,
  ReactionKind,
  ReactionRecord,
  RoomChatMessage,
  RoomParticipant,
  RtcSignalMessage,
  StandaloneGameInvite,
  SwipeRecord,
  TabId,
} from './types';

function MainApp() {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<PublicProfile | null>(null);
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  const [coins, setCoins] = useState(5);

  const [activeTab, setActiveTab] = useState<TabId>('swipe');
  const [swipeFilterOpen, setSwipeFilterOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [viewedSearchProfile, setViewedSearchProfile] = useState<PublicProfile | null>(null);
  const [coinsOpen, setCoinsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);
  const [banDoc, setBanDoc] = useState<ModerationBanDoc | null>(null);
  const [exitPromptOpen, setExitPromptOpen] = useState(false);
  const [appExited, setAppExited] = useState(false);

  const [firestoreProfiles, setFirestoreProfiles] = useState<PublicProfile[]>([]);
  const [extraPeerProfiles, setExtraPeerProfiles] = useState<Record<string, PublicProfile>>({});
  const fetchedMissingPeerUidsRef = useRef<Set<string>>(new Set());
  const [swipesSent, setSwipesSent] = useState<SwipeRecord[]>([]);
  const [swipesReceived, setSwipesReceived] = useState<SwipeRecord[]>([]);
  const [starterSwipedIds, setStarterSwipedIds] = useState<string[]>([]);
  const [starterSentReactions, setStarterSentReactions] = useState<ReactionRecord[]>([]);
  const [incomingReactions, setIncomingReactions] = useState<ReactionRecord[]>([]);
  const [sentReactions, setSentReactions] = useState<ReactionRecord[]>([]);
  const [friendships, setFriendships] = useState<FriendshipRecord[]>([]);
  const [conversations, setConversations] = useState<ConversationRecord[]>([]);
  const [grantsReceived, setGrantsReceived] = useState<MessageAccessGrantRecord[]>([]);
  const [grantsSent, setGrantsSent] = useState<MessageAccessGrantRecord[]>([]);
  const [messageAccessOpen, setMessageAccessOpen] = useState(false);
  const [readOnlyGrantId, setReadOnlyGrantId] = useState<string | null>(null);
  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(null);
  const [seenChatTimes, setSeenChatTimes] = useState<Record<string, number>>({});
  const [matchBanner, setMatchBanner] = useState<PublicProfile | null>(null);
  const [liveInviteBanner, setLiveInviteBanner] = useState<LiveRoomInvite | null>(null);
  const [standaloneInviteBanner, setStandaloneInviteBanner] =
    useState<StandaloneGameInvite | null>(null);
  const [roomToast, setRoomToast] = useState<string | null>(null);
  const [liveExpandNonce, setLiveExpandNonce] = useState(0);
  const [liveMinimized, setLiveMinimized] = useState(false);
  const [liveInitialLens, setLiveInitialLens] = useState<LensId>('none');
  const [installBannerDismissed, setInstallBannerDismissed] = useState(() => {
    try {
      return sessionStorage.getItem('knect_install_banner_dismissed') === '1';
    } catch {
      return false;
    }
  });
  const [notifBannerVisible, setNotifBannerVisible] = useState(() => {
    try {
      if (typeof window === 'undefined' || !('Notification' in window)) return false;
      if (Notification.permission !== 'default') return false;
      return localStorage.getItem('knect_notif_banner_dismissed') !== '1';
    } catch {
      return false;
    }
  });

  const [directCall, setDirectCall] = useState<{
    callId: string;
    peer: PublicProfile;
    mode: 'video' | 'audio';
    direction: 'outgoing' | 'incoming';
    status: 'ringing' | 'active';
  } | null>(null);
  const directCallRef = useRef(directCall);
  directCallRef.current = directCall;
  const [directCallConnectedAtMs, setDirectCallConnectedAtMs] = useState<number | null>(null);
  const [pendingCallPermRequest, setPendingCallPermRequest] = useState<
    | {
        kind: 'outgoing';
        peer: PublicProfile;
        mode: 'video' | 'audio';
        snapshot: CallPermissionsSnapshot;
      }
    | {
        kind: 'accept';
        invite: IncomingCallInfo;
        snapshot: CallPermissionsSnapshot;
      }
    | null
  >(null);
  const [directCallPeerOnline, setDirectCallPeerOnline] = useState<boolean | undefined>(undefined);
  const [callMinimized, setCallMinimized] = useState(false);
  const [callBarHost, setCallBarHost] = useState<HTMLDivElement | null>(null);

  const roomRtcHandlersRef = useRef<{
    onPeerJoined?: (roomId: string, peerUid: string) => void;
    onPeerLeft?: (roomId: string, peerUid: string) => void;
    onRtcSignal?: (sig: RtcSignalMessage) => void;
    onHostMuted?: (roomId: string, muted: boolean) => void;
  }>({});
  const directRtcHandlerRef = useRef<((sig: RtcSignalMessage) => void) | null>(null);
  const pendingDirectSignalsRef = useRef<RtcSignalMessage[]>([]);
  const joinedUrlRoomRef = useRef(false);
  const handledNotifUrlRef = useRef(false);
  const deliverySyncInFlightRef = useRef<Set<string>>(new Set());
  const lastDeliveredSyncTsRef = useRef<Record<string, number>>({});
  const convosHydratedRef = useRef(false);
  const lastNotifiedConvoTsRef = useRef<Record<string, number>>({});
  const lastPushChimeAtRef = useRef<number>(0);
  const viewFocusRef = useRef({ activeTab, selectedConversationId });
  viewFocusRef.current = { activeTab, selectedConversationId };
  const pendingNotifCallRef = useRef<{
    callId: string;
    action: 'answer' | 'decline' | 'open';
    timer: ReturnType<typeof setTimeout> | null;
  } | null>(null);
  const callMetaRef = useRef<{
    callId: string;
    peerUid: string;
    callerUid: string;
    mode: 'video' | 'audio';
    startedAt: number;
    connectedAt: number | null;
    ringTimer: ReturnType<typeof setTimeout> | null;
  } | null>(null);
  const recordedCallIdsRef = useRef<Set<string>>(new Set());
  const recordCallLogRef = useRef<
    ((opts: {
      callId: string;
      peerUid: string;
      callerUid: string;
      mode: 'video' | 'audio';
      outcome: 'completed' | 'declined' | 'missed' | 'canceled';
      durationSec?: number;
      isFallback?: boolean;
    }) => Promise<void>) | null
  >(null);

  const clearCallRingTimer = () => {
    if (callMetaRef.current?.ringTimer) {
      clearTimeout(callMetaRef.current.ringTimer);
      callMetaRef.current.ringTimer = null;
    }
  };

  const allKnownProfiles = useMemo(() => {
    const map = new Map<string, PublicProfile>();
    for (const c of COMMUNITY_PROFILES) {
      map.set(c.uid, c);
    }
    for (const p of Object.values(extraPeerProfiles)) {
      map.set(p.uid, p);
    }
    for (const p of firestoreProfiles) {
      map.set(p.uid, p);
    }
    if (profile) {
      map.set(profile.uid, profile);
    }
    return map;
  }, [firestoreProfiles, extraPeerProfiles, profile]);

  const allKnownRef = useRef(allKnownProfiles);
  allKnownRef.current = allKnownProfiles;

  const getFirebaseIdToken = useCallback(async (): Promise<string | null> => {
    const user = auth.currentUser;
    if (!user) return null;
    try {
      return await user.getIdToken();
    } catch {
      return null;
    }
  }, []);

  const socket = useSocket(profile, {
    getIdToken: getFirebaseIdToken,
    onPeerJoined: (roomId, peerUid) => {
      roomRtcHandlersRef.current.onPeerJoined?.(roomId, peerUid);
    },
    onPeerLeft: (roomId, peerUid) => {
      roomRtcHandlersRef.current.onPeerLeft?.(roomId, peerUid);
    },
    onRtcSignal: (sig) => {
      if (sig.roomId) {
        roomRtcHandlersRef.current.onRtcSignal?.(sig);
      } else if (sig.callId) {
        if (directRtcHandlerRef.current) {
          directRtcHandlerRef.current(sig);
        } else {
          pendingDirectSignalsRef.current.push(sig);
        }
      }
    },
    onHostMuted: (roomId, muted) => {
      roomRtcHandlersRef.current.onHostMuted?.(roomId, muted);
    },
    onKickedFromRoom: (_roomId, reason) => {
      setRoomToast(reason);
      setTimeout(() => setRoomToast(null), 4000);
    },
    onRoomNotice: (_roomId, text) => {
      if (!text) return;
      setRoomToast(text);
      setTimeout(() => setRoomToast(null), 4000);
    },
    onRoomInvite: (invite) => {
      setLiveInviteBanner(invite);
    },
    onStandaloneGameInvite: (invite) => {
      setStandaloneInviteBanner(invite);
    },
    onCallPeerStatus: (callId, peerOnline) => {
      if (callMetaRef.current?.callId === callId) {
        setDirectCallPeerOnline(peerOnline);
      }
    },
    onCallInvite: (invite: IncomingCallInfo) => {
      const existingCall = directCallRef.current;
      if (existingCall && (existingCall.callId === invite.callId || existingCall.status === 'active')) {
        return;
      }
      const peer = allKnownRef.current.get(invite.fromUid) || {
        uid: invite.fromUid,
        displayName: invite.fromName,
        username: 'friend',
        age: 21,
        location: '',
        bio: '',
        socialHandle: '',
        socialPlatform: 'none',
        photoUrl: invite.fromPhoto,
        photos: [invite.fromPhoto],
        interests: [],
        isDiscoverable: true,
        isBoosted: false,
      };
      clearCallRingTimer();
      callMetaRef.current = {
        callId: invite.callId,
        peerUid: invite.fromUid,
        callerUid: invite.fromUid,
        mode: invite.mode,
        startedAt: Date.now(),
        connectedAt: null,
        ringTimer: null,
      };
      setDirectCallConnectedAtMs(null);
      setDirectCallPeerOnline(true);
      setCallMinimized(false);
      setDirectCall({
        callId: invite.callId,
        peer,
        mode: invite.mode,
        direction: 'incoming',
        status: 'ringing',
      });
    },
    onCallAccepted: (_fromUid, callId, acceptedAt) => {
      const connTs = acceptedAt || Date.now();
      if (callMetaRef.current?.callId === callId) {
        clearCallRingTimer();
        callMetaRef.current.connectedAt = connTs;
      }
      setDirectCallConnectedAtMs(connTs);
      setDirectCall((prev) =>
        prev && prev.callId === callId ? { ...prev, status: 'active' } : prev
      );
    },
    onCallDeclined: (fromUid, callId) => {
      clearCallRingTimer();
      const meta = callMetaRef.current;
      if (meta && meta.callId === callId) {
        callMetaRef.current = null;
        playCallEndedTone();
        setCallMinimized(false);
        setDirectCallConnectedAtMs(null);
        void clearOngoingCallNotification(callId);
        void recordCallLogRef.current?.({
          callId,
          peerUid: meta.peerUid || fromUid,
          callerUid: meta.callerUid,
          mode: meta.mode,
          outcome: 'declined',
          durationSec: 0,
          isFallback: false,
        });
      }
      pendingDirectSignalsRef.current = pendingDirectSignalsRef.current.filter(
        (s) => s.callId !== callId
      );
      setDirectCall((prev) => (prev && prev.callId === callId ? null : prev));
    },
    onCallEnded: (fromUid, callId, reason) => {
      clearCallRingTimer();
      const meta = callMetaRef.current;
      if (meta && meta.callId === callId) {
        callMetaRef.current = null;
        playCallEndedTone();
        setCallMinimized(false);
        setDirectCallConnectedAtMs(null);
        void clearOngoingCallNotification(callId);
        const wasConnected = Boolean(meta.connectedAt);
        const durationSec =
          wasConnected && meta.connectedAt
            ? Math.max(1, Math.floor((Date.now() - meta.connectedAt) / 1000))
            : 0;
        const outcome: 'completed' | 'missed' | 'canceled' = wasConnected
          ? 'completed'
          : reason === 'missed'
            ? 'missed'
            : 'canceled';
        const isCaller = Boolean(auth.currentUser?.uid && meta.callerUid === auth.currentUser.uid);
        void recordCallLogRef.current?.({
          callId,
          peerUid: meta.peerUid || fromUid,
          callerUid: meta.callerUid,
          mode: meta.mode,
          outcome,
          durationSec,
          isFallback: !isCaller,
        });
      }
      pendingDirectSignalsRef.current = pendingDirectSignalsRef.current.filter(
        (s) => s.callId !== callId
      );
      setDirectCall((prev) => (prev && prev.callId === callId ? null : prev));
    },
  });

  const dismissOverlaysForNotification = useCallback((minimizeCallToo = false) => {
    setAppExited(false);
    setExitPromptOpen(false);
    setSearchOpen(false);
    setProfileOpen(false);
    setCoinsOpen(false);
    setAdminOpen(false);
    setViewedSearchProfile(null);
    setMessageAccessOpen(false);
    setReadOnlyGrantId(null);
    setSwipeFilterOpen(false);
    setMatchBanner(null);
    setLiveMinimized(true);
    if (minimizeCallToo) {
      setCallMinimized(true);
    }
  }, []);

  const hydrateAndAttendCall = useCallback(
    (callId: string, action: 'answer' | 'decline' | 'open') => {
      if (!callId) return;
      dismissOverlaysForNotification(false);

      const currentCall = directCallRef.current;
      if (currentCall && currentCall.callId === callId) {
        if (action === 'answer' && currentCall.direction === 'incoming' && currentCall.status === 'ringing') {
          clearCallRingTimer();
          unlockCallRingAudio();
          const connTs = Date.now();
          if (callMetaRef.current?.callId === currentCall.callId) {
            callMetaRef.current.connectedAt = connTs;
          }
          setDirectCallConnectedAtMs(connTs);
          socket.sendCallEvent('call:accept', currentCall.peer.uid, currentCall.callId, currentCall.mode);
          setCallMinimized(false);
          setDirectCall((prev) => (prev && prev.callId === currentCall.callId ? { ...prev, status: 'active' } : prev));
        } else if (action === 'decline' && currentCall.status === 'ringing') {
          clearCallRingTimer();
          const meta = callMetaRef.current;
          callMetaRef.current = null;
          setDirectCallConnectedAtMs(null);
          socket.sendCallEvent('call:decline', currentCall.peer.uid, currentCall.callId);
          socket.clearCallChat();
          playCallEndedTone();
          setCallMinimized(false);
          setDirectCall(null);
          void recordCallLogRef.current?.({
            callId: currentCall.callId,
            peerUid: currentCall.peer.uid,
            callerUid: meta?.callerUid || currentCall.peer.uid,
            mode: currentCall.mode,
            outcome: 'declined',
            durationSec: 0,
            isFallback: true,
          });
        } else {
          setCallMinimized(false);
        }
        return;
      }

      if (pendingNotifCallRef.current?.timer) {
        clearTimeout(pendingNotifCallRef.current.timer);
      }
      pendingNotifCallRef.current = {
        callId,
        action,
        timer: setTimeout(() => {
          if (pendingNotifCallRef.current?.callId === callId) {
            pendingNotifCallRef.current = null;
            setRoomToast('Call already ended or timed out');
            setTimeout(
              () =>
                setRoomToast((cur) =>
                  cur === 'Call already ended or timed out' ? null : cur
                ),
              3500
            );
          }
        }, 7000),
      };

      if (socket.connected) {
        socket.syncCallState(callId);
      }

      void fetchActiveCallById(callId, getFirebaseIdToken).then((active) => {
        if (!active || !profile) return;
        if (pendingNotifCallRef.current?.callId === callId) {
          if (pendingNotifCallRef.current.timer) {
            clearTimeout(pendingNotifCallRef.current.timer);
          }
          pendingNotifCallRef.current = null;
        }
        const isIncoming = active.calleeUid === profile.uid;
        const otherUid = isIncoming ? active.callerUid : active.calleeUid;
        const otherName = isIncoming ? active.callerName : active.calleeName;
        const otherPhoto = isIncoming ? active.callerPhoto : active.calleePhoto;
        const peer = allKnownRef.current.get(otherUid) || {
          uid: otherUid,
          displayName: otherName || 'Friend',
          username: 'friend',
          age: 21,
          location: '',
          bio: '',
          socialHandle: '',
          socialPlatform: 'none',
          photoUrl: otherPhoto || '',
          photos: otherPhoto ? [otherPhoto] : [],
          interests: [],
          isDiscoverable: true,
          isBoosted: false,
        };

        if (action === 'decline' && active.status === 'ringing') {
          socket.sendCallEvent('call:decline', otherUid, active.callId);
          playCallEndedTone();
          setDirectCallConnectedAtMs(null);
          setDirectCall(null);
          return;
        }

        clearCallRingTimer();
        const shouldAutoAccept =
          action === 'answer' && isIncoming && active.status === 'ringing';
        const resolvedConnTs =
          active.acceptedAt || (shouldAutoAccept || active.status === 'active' ? Date.now() : null);
        if (callMetaRef.current?.callId !== active.callId) {
          callMetaRef.current = {
            callId: active.callId,
            peerUid: otherUid,
            callerUid: active.callerUid,
            mode: active.mode,
            startedAt: active.startedAt || Date.now(),
            connectedAt: resolvedConnTs,
            ringTimer: null,
          };
        } else if (resolvedConnTs && !callMetaRef.current.connectedAt) {
          callMetaRef.current.connectedAt = resolvedConnTs;
        }
        if (resolvedConnTs) {
          setDirectCallConnectedAtMs(resolvedConnTs);
        }
        setCallMinimized(false);
        setDirectCall((prev) => {
          if (prev && prev.callId === active.callId) {
            if (shouldAutoAccept && prev.status === 'ringing') {
              return { ...prev, status: 'active' };
            }
            return prev;
          }
          return {
            callId: active.callId,
            peer,
            mode: active.mode,
            direction: isIncoming ? 'incoming' : 'outgoing',
            status: shouldAutoAccept ? 'active' : active.status,
          };
        });
        if (shouldAutoAccept) {
          unlockCallRingAudio();
          socket.sendCallEvent('call:accept', otherUid, active.callId, active.mode);
        }
      });
    },
    [dismissOverlaysForNotification, getFirebaseIdToken, profile, socket]
  );

  // Auto-flush any offline-queued chat messages in FIFO order on network recovery
  useOfflineOutboxAutoSync(profile?.uid, socket.connected);

  // Unlock audio playback on first user interaction anywhere in the app
  useEffect(() => {
    ensureNotificationAudioUnlocked();
  }, []);

  // Immediately handle ?chat= and ?call= notification launch params as soon as profile loads
  useEffect(() => {
    if (!profile || handledNotifUrlRef.current) return;
    const params = new URLSearchParams(window.location.search);
    const chatId = params.get('chat');
    const callId = params.get('call');
    const callAction = params.get('callAction');
    if (!chatId && !callId) return;
    handledNotifUrlRef.current = true;

    if (chatId) {
      dismissOverlaysForNotification(true);
      setSelectedConversationId(chatId);
      setActiveTab('chat');
    }
    if (callId) {
      const action: 'answer' | 'decline' | 'open' =
        callAction === 'answer' ? 'answer' : callAction === 'decline' ? 'decline' : 'open';
      hydrateAndAttendCall(callId, action);
    }

    const url = new URL(window.location.href);
    url.searchParams.delete('chat');
    url.searchParams.delete('call');
    url.searchParams.delete('callAction');
    window.history.replaceState(window.history.state, '', url.toString());
    ensureAppBackTrap();
  }, [profile?.uid, dismissOverlaysForNotification, hydrateAndAttendCall]);

  // Auto-join ?live={roomId}&code={accessCode} or ?game={sessionId}&code={code}
  useEffect(() => {
    if (!profile || !socket.connected || joinedUrlRoomRef.current) return;
    joinedUrlRoomRef.current = true;
    const params = new URLSearchParams(window.location.search);
    const liveId = params.get('live');
    const gameId = params.get('game');
    const code = params.get('code') || undefined;
    if (!liveId && !gameId) return;

    if (liveId) {
      socket.joinRoom(liveId, code);
    } else if (gameId) {
      socket.joinStandaloneGame({ sessionId: gameId, code });
    }

    const url = new URL(window.location.href);
    url.searchParams.delete('live');
    url.searchParams.delete('game');
    url.searchParams.delete('code');
    window.history.replaceState(window.history.state, '', url.toString());
    ensureAppBackTrap();
  }, [profile?.uid, socket.connected]);

  // Register background Web Push subscription when permission is granted
  useEffect(() => {
    if (!firebaseUser || !profile?.uid) return;
    if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
      setNotifBannerVisible(false);
      void registerWebPushSubscription(getFirebaseIdToken);
    }
  }, [firebaseUser?.uid, profile?.uid, getFirebaseIdToken]);

  // Execute pending or SW-posted notification actions (open chat, answer/decline/expand call)
  useEffect(() => {
    if (!directCall || !socket.connected) return;
    const pending = pendingNotifCallRef.current;
    if (!pending || pending.callId !== directCall.callId) return;

    if (pending.timer) clearTimeout(pending.timer);
    pendingNotifCallRef.current = null;

    if (pending.action === 'answer' && directCall.direction === 'incoming' && directCall.status === 'ringing') {
      clearCallRingTimer();
      unlockCallRingAudio();
      const connTs = Date.now();
      if (callMetaRef.current?.callId === directCall.callId) {
        callMetaRef.current.connectedAt = connTs;
      }
      setDirectCallConnectedAtMs(connTs);
      socket.sendCallEvent('call:accept', directCall.peer.uid, directCall.callId, directCall.mode);
      setCallMinimized(false);
      setDirectCall((prev) => (prev && prev.callId === directCall.callId ? { ...prev, status: 'active' } : prev));
    } else if (pending.action === 'decline' && directCall.status === 'ringing') {
      clearCallRingTimer();
      const meta = callMetaRef.current;
      callMetaRef.current = null;
      setDirectCallConnectedAtMs(null);
      socket.sendCallEvent('call:decline', directCall.peer.uid, directCall.callId);
      socket.clearCallChat();
      playCallEndedTone();
      setCallMinimized(false);
      setDirectCall(null);
      void recordCallLogRef.current?.({
        callId: directCall.callId,
        peerUid: directCall.peer.uid,
        callerUid: meta?.callerUid || directCall.peer.uid,
        mode: directCall.mode,
        outcome: 'declined',
        durationSec: 0,
        isFallback: true,
      });
    } else {
      setCallMinimized(false);
    }
  }, [directCall?.callId, directCall?.status, directCall?.direction, socket.connected]);

  // Listen to native Android foreground notification actions (Return / Mute / Unmute / End)
  useEffect(() => {
    return androidBridge.subscribeCallActions(({ callId, action }) => {
      if (action === 'mute' || action === 'unmute' || action === 'end') {
        window.dispatchEvent(
          new CustomEvent('knect:external-call-action', {
            detail: { callId, action },
          })
        );
        return;
      }
      if (action === 'return') {
        dismissOverlaysForNotification(false);
        setCallMinimized(false);
        setLiveMinimized(false);
        if (callId && directCallRef.current?.callId !== callId && !socket.activeRoom?.id) {
          hydrateAndAttendCall(callId, 'open');
        }
      }
    });
  }, [dismissOverlaysForNotification, hydrateAndAttendCall, socket.activeRoom?.id]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const onSwMessage = (event: MessageEvent) => {
      const payload = event.data as
        | {
            type?: string;
            kind?: string;
            callId?: string;
            conversationId?: string;
            action?: string;
          }
        | undefined;
      if (!payload) return;

      if (payload.type === 'knect:push-received') {
        if (payload.kind === 'message') {
          const isViewing =
            typeof document !== 'undefined' &&
            document.visibilityState === 'visible' &&
            document.hasFocus() &&
            viewFocusRef.current.activeTab === 'chat' &&
            viewFocusRef.current.selectedConversationId === payload.conversationId;
          if (!isViewing && Date.now() - lastPushChimeAtRef.current > 900) {
            lastPushChimeAtRef.current = Date.now();
            playMessageNotificationChime();
          }
        }
        return;
      }

      if (payload.type !== 'knect:notif-action') return;

      if (payload.kind === 'message' && payload.conversationId) {
        dismissOverlaysForNotification(true);
        setSelectedConversationId(payload.conversationId);
        setActiveTab('chat');
        return;
      }

      if (payload.kind === 'call') {
        const act = payload.action || 'open';
        if (act === 'mute' || act === 'unmute' || act === 'end') {
          window.dispatchEvent(
            new CustomEvent('knect:external-call-action', {
              detail: { callId: payload.callId || '', action: act },
            })
          );
          if (act === 'end' && payload.callId && directCallRef.current?.callId !== payload.callId) {
            void getFirebaseIdToken().then((token) => {
              if (!token) return;
              void fetch(`/api/calls/${encodeURIComponent(payload.callId!)}/end`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${token}` },
              });
            });
          }
          return;
        }
        if (payload.callId) {
          const action: 'answer' | 'decline' | 'open' =
            act === 'answer' ? 'answer' : act === 'decline' ? 'decline' : 'open';
          hydrateAndAttendCall(payload.callId, action);
        } else {
          dismissOverlaysForNotification(false);
          setCallMinimized(false);
          setLiveMinimized(false);
        }
      }
    };

    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', onSwMessage);
    };
  }, [dismissOverlaysForNotification, getFirebaseIdToken, hydrateAndAttendCall]);

  useEffect(() => {
    setLiveMinimized(false);
  }, [socket.activeRoom?.id]);

  // Resync direct call status on WebSocket reconnect so stale connecting overlays never stick
  useEffect(() => {
    if (!socket.connected || !directCall?.callId) return;
    socket.syncCallState(directCall.callId);
  }, [socket.connected, directCall?.callId, socket.syncCallState]);

  // Broadcast real-time "In chat" presence when viewing & focusing an active conversation thread
  useEffect(() => {
    if (!socket.connected || !profile?.uid || activeTab !== 'chat' || !selectedConversationId) {
      return;
    }
    const convo = conversations.find((c) => c.id === selectedConversationId);
    const peerUid = convo?.participants.find((id) => id !== profile.uid);
    if (!peerUid) return;

    const sendFocusState = () => {
      const visible =
        typeof document === 'undefined' ||
        (document.visibilityState === 'visible' && document.hasFocus());
      socket.sendChatFocus(selectedConversationId, peerUid, visible);
    };

    sendFocusState();
    document.addEventListener('visibilitychange', sendFocusState);
    window.addEventListener('focus', sendFocusState);
    window.addEventListener('blur', sendFocusState);
    return () => {
      document.removeEventListener('visibilitychange', sendFocusState);
      window.removeEventListener('focus', sendFocusState);
      window.removeEventListener('blur', sendFocusState);
      socket.sendChatFocus(selectedConversationId, peerUid, false);
    };
  }, [
    socket.connected,
    socket.sendChatFocus,
    profile?.uid,
    activeTab,
    selectedConversationId,
    conversations,
  ]);

  const backStateRef = useRef({
    directCall,
    callMinimized,
    activeRoom: socket.activeRoom,
    liveMinimized,
    standaloneGame: socket.standaloneGame,
    adminOpen,
    profileOpen,
    readOnlyGrantId,
    messageAccessOpen,
    viewedSearchProfile,
    coinsOpen,
    searchOpen,
    swipeFilterOpen,
    matchBanner,
    activeTab,
    selectedConversationId,
    exitPromptOpen,
  });
  backStateRef.current = {
    directCall,
    callMinimized,
    activeRoom: socket.activeRoom,
    liveMinimized,
    standaloneGame: socket.standaloneGame,
    adminOpen,
    profileOpen,
    readOnlyGrantId,
    messageAccessOpen,
    viewedSearchProfile,
    coinsOpen,
    searchOpen,
    swipeFilterOpen,
    matchBanner,
    activeTab,
    selectedConversationId,
    exitPromptOpen,
  };

  // App-wide back-gesture guard: keeps users inside the app on browser Back / edge swipe
  useEffect(() => {
    initAppBackGuard();
    let lastHandledAt = 0;

    const refreshTrapOnGesture = () => {
      if (isExitingApp()) return;
      ensureAppBackTrap();
    };

    const handleBackNavigation = (source: 'popstate' | 'hashchange') => {
      const now = Date.now();
      if (source === 'hashchange' && now - lastHandledAt < 100) {
        return;
      }
      lastHandledAt = now;

      if (isExitingApp()) {
        return;
      }

      if (consumeProgrammaticBack()) {
        ensureAppBackTrap();
        return;
      }

      const st = backStateRef.current;
      if (st.exitPromptOpen) {
        setExitPromptOpen(false);
      } else if (st.directCall && !st.callMinimized) {
        setCallMinimized(true);
      } else if (st.activeRoom && !st.liveMinimized) {
        setLiveMinimized(true);
      } else if (st.standaloneGame) {
        socket.leaveStandaloneGame();
      } else if (st.readOnlyGrantId) {
        setReadOnlyGrantId(null);
      } else if (st.messageAccessOpen) {
        setMessageAccessOpen(false);
      } else if (st.viewedSearchProfile) {
        setViewedSearchProfile(null);
      } else if (st.adminOpen) {
        setAdminOpen(false);
      } else if (st.profileOpen) {
        setProfileOpen(false);
      } else if (st.coinsOpen) {
        setCoinsOpen(false);
      } else if (st.searchOpen) {
        setSearchOpen(false);
      } else if (st.swipeFilterOpen) {
        setSwipeFilterOpen(false);
      } else if (st.matchBanner) {
        setMatchBanner(null);
      } else if (st.activeTab === 'chat' && st.selectedConversationId) {
        setSelectedConversationId(null);
      } else if (st.activeTab !== 'swipe') {
        setActiveTab('swipe');
      } else {
        setExitPromptOpen(true);
      }

      ensureAppBackTrap(true);
    };

    const onPopState = () => handleBackNavigation('popstate');
    const onHashChange = () => handleBackNavigation('hashchange');

    window.addEventListener('pointerdown', refreshTrapOnGesture, true);
    window.addEventListener('touchstart', refreshTrapOnGesture, true);
    window.addEventListener('keydown', refreshTrapOnGesture, true);
    window.addEventListener('popstate', onPopState);
    window.addEventListener('hashchange', onHashChange);

    return () => {
      window.removeEventListener('pointerdown', refreshTrapOnGesture, true);
      window.removeEventListener('touchstart', refreshTrapOnGesture, true);
      window.removeEventListener('keydown', refreshTrapOnGesture, true);
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('hashchange', onHashChange);
    };
  }, []);

  useEffect(() => {
    if (!socket.roomError) return;
    setRoomToast(socket.roomError);
    const timer = setTimeout(() => {
      setRoomToast(null);
      socket.setRoomError(null);
    }, 4000);
    return () => clearTimeout(timer);
  }, [socket.roomError]);

  useEffect(() => {
    if (!socket.standaloneGameError || socket.standaloneGame) return;
    setRoomToast(socket.standaloneGameError);
    const timer = setTimeout(() => {
      setRoomToast(null);
      socket.setStandaloneGameError(null);
    }, 4000);
    return () => clearTimeout(timer);
  }, [socket.standaloneGameError, socket.standaloneGame]);

  // Auth State & Profile Boot
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (!user) {
        setProfile(null);
        setNeedsOnboarding(false);
        setIsAdmin(false);
        setAdminOpen(false);
        setBanDoc(null);
        setAuthReady(true);
        return;
      }

      try {
        let snap;
        try {
          snap = await getDoc(doc(db, 'publicProfiles', user.uid));
        } catch (firstErr) {
          const msg = firstErr instanceof Error ? firstErr.message : String(firstErr);
          if (msg.includes('offline') || msg.includes('unavailable')) {
            await new Promise((r) => setTimeout(r, 1500));
            snap = await getDoc(doc(db, 'publicProfiles', user.uid));
          } else {
            throw firstErr;
          }
        }
        if (snap.exists()) {
          setProfile(snap.data() as PublicProfile);
          setNeedsOnboarding(false);
        } else {
          setProfile(null);
          setNeedsOnboarding(true);
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, `publicProfiles/${user.uid}`);
      } finally {
        setAuthReady(true);
      }
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!firebaseUser || !firebaseUser.emailVerified) {
      setIsAdmin(false);
      setAdminOpen(false);
      return;
    }
    if (isBootstrapAdminEmail(firebaseUser.email)) {
      setIsAdmin(true);
      return;
    }
    const unsubAdmin = onSnapshot(
      doc(db, 'admins', firebaseUser.uid),
      (snap) => {
        const granted = snap.exists();
        setIsAdmin(granted);
        if (!granted) {
          setAdminOpen(false);
        }
      },
      () => {
        setIsAdmin(false);
        setAdminOpen(false);
      }
    );
    return () => unsubAdmin();
  }, [firebaseUser?.uid, firebaseUser?.email, firebaseUser?.emailVerified]);

  useEffect(() => {
    if (!firebaseUser) {
      setBanDoc(null);
      return;
    }
    return subscribeUserBanStatus(firebaseUser.uid, setBanDoc);
  }, [firebaseUser?.uid]);

  // Firestore Realtime Subscriptions once authenticated & onboarded
  useEffect(() => {
    if (!firebaseUser || !profile) return;
    const uid = firebaseUser.uid;

    const unsubPrivate = onSnapshot(
      doc(db, 'usersPrivate', uid),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as { coins?: number };
          setCoins(typeof data.coins === 'number' ? data.coins : 0);
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, `usersPrivate/${uid}`)
    );

    const unsubProfiles = onSnapshot(
      query(collection(db, 'publicProfiles'), where('isDiscoverable', '==', true)),
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as PublicProfile)
          .filter((p) => p.uid !== uid)
          .sort((a, b) => (a.isBoosted === b.isBoosted ? 0 : a.isBoosted ? -1 : 1));
        setFirestoreProfiles(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'publicProfiles')
    );

    const unsubSwipesSent = onSnapshot(
      query(collection(db, 'swipes'), where('fromUid', '==', uid)),
      (snap) => {
        setSwipesSent(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SwipeRecord, 'id'>) }))
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'swipes')
    );

    const unsubSwipesReceived = onSnapshot(
      query(collection(db, 'swipes'), where('toUid', '==', uid)),
      (snap) => {
        setSwipesReceived(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SwipeRecord, 'id'>) }))
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'swipes')
    );

    const unsubIncomingReactions = onSnapshot(
      query(collection(db, 'reactions'), where('toUid', '==', uid)),
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ReactionRecord, 'id'>),
        }));
        setIncomingReactions(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'reactions')
    );

    const unsubSentReactions = onSnapshot(
      query(collection(db, 'reactions'), where('fromUid', '==', uid)),
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ReactionRecord, 'id'>),
        }));
        setSentReactions(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'reactions')
    );

    const unsubFriendships = onSnapshot(
      query(collection(db, 'friendships'), where('participants', 'array-contains', uid)),
      (snap) => {
        setFriendships(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<FriendshipRecord, 'id'>),
          }))
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'friendships')
    );

    const unsubConversations = onSnapshot(
      query(collection(db, 'conversations'), where('participants', 'array-contains', uid)),
      (snap) => {
        const list = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<ConversationRecord, 'id'>),
          }))
          .sort((a, b) => {
            const aSec = (a.updatedAt as { seconds?: number } | null)?.seconds ?? 0;
            const bSec = (b.updatedAt as { seconds?: number } | null)?.seconds ?? 0;
            return bSec - aSec;
          });
        setConversations(list);

        if (!convosHydratedRef.current) {
          convosHydratedRef.current = true;
          const initialTs: Record<string, number> = {};
          for (const c of list) {
            const ts = c.updatedAt as { toMillis?: () => number; seconds?: number } | null | undefined;
            const ms =
              typeof ts?.toMillis === 'function'
                ? ts.toMillis()
                : typeof ts?.seconds === 'number'
                  ? ts.seconds * 1000
                  : 0;
            initialTs[c.id] = ms;
          }
          lastNotifiedConvoTsRef.current = initialTs;
        } else {
          const isAppFocusedAndVisible =
            typeof document !== 'undefined' &&
            document.visibilityState === 'visible' &&
            document.hasFocus();
          for (const c of list) {
            const ts = c.updatedAt as { toMillis?: () => number; seconds?: number } | null | undefined;
            const updatedMs =
              typeof ts?.toMillis === 'function'
                ? ts.toMillis()
                : typeof ts?.seconds === 'number'
                  ? ts.seconds * 1000
                  : 0;
            const prevNotifiedMs = lastNotifiedConvoTsRef.current[c.id] ?? 0;
            if (updatedMs <= prevNotifiedMs) continue;
            lastNotifiedConvoTsRef.current[c.id] = updatedMs;

            if (!c.lastSenderId || c.lastSenderId === uid) continue;
            if ((c.hiddenForUids || []).includes(uid)) continue;

            const isActivelyViewingThread =
              isAppFocusedAndVisible &&
              viewFocusRef.current.activeTab === 'chat' &&
              viewFocusRef.current.selectedConversationId === c.id;

            if (!isActivelyViewingThread) {
              const sender = allKnownRef.current.get(c.lastSenderId);
              if (Date.now() - lastPushChimeAtRef.current > 900) {
                lastPushChimeAtRef.current = Date.now();
                playMessageNotificationChime();
              }
              void showMessageNotification({
                senderName: sender?.displayName || 'New message',
                senderPhoto: sender?.photoUrl,
                previewText: c.lastMessage || 'Sent a message',
                conversationId: c.id,
                onOpen: () => {
                  dismissOverlaysForNotification(true);
                  setSelectedConversationId(c.id);
                  setActiveTab('chat');
                },
              });
            }
          }
        }

        for (const c of list) {
          if (!c.lastSenderId || c.lastSenderId === uid) continue;
          const ts = c.updatedAt as { toMillis?: () => number; seconds?: number } | null | undefined;
          const updatedMs =
            typeof ts?.toMillis === 'function'
              ? ts.toMillis()
              : typeof ts?.seconds === 'number'
                ? ts.seconds * 1000
                : 0;
          const prevSyncedMs = lastDeliveredSyncTsRef.current[c.id] ?? 0;
          const needsConvoDeliver = !c.lastMessageDeliveredAt;
          const needsMsgSweep = updatedMs > prevSyncedMs;
          if (!needsConvoDeliver && !needsMsgSweep) continue;

          const syncKey = `${c.id}_${updatedMs}_${needsConvoDeliver ? 'c' : 'm'}`;
          if (deliverySyncInFlightRef.current.has(syncKey)) continue;
          deliverySyncInFlightRef.current.add(syncKey);

          void (async () => {
            try {
              if (needsConvoDeliver) {
                try {
                  await updateDoc(doc(db, 'conversations', c.id), {
                    lastMessageDeliveredAt: serverTimestamp(),
                  });
                } catch {
                  // Ignore concurrent update race on conversation header
                }
              }
              const msgSnap = await getDocs(
                query(
                  collection(db, 'conversations', c.id, 'messages'),
                  where('participants', 'array-contains', uid)
                )
              );
              const undelivered = msgSnap.docs.filter((d) => {
                const m = d.data() as { senderId?: string; deliveredAt?: unknown };
                return m.senderId !== uid && !m.deliveredAt;
              });
              if (undelivered.length > 0) {
                const batch = writeBatch(db);
                for (const d of undelivered.slice(0, 400)) {
                  batch.update(d.ref, { deliveredAt: serverTimestamp() });
                }
                await batch.commit();
              }
              if (updatedMs > 0) {
                lastDeliveredSyncTsRef.current[c.id] = Math.max(
                  lastDeliveredSyncTsRef.current[c.id] ?? 0,
                  updatedMs
                );
              }
            } catch {
              deliverySyncInFlightRef.current.delete(syncKey);
            }
          })();
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'conversations')
    );

    const sortGrantsByUpdated = (list: MessageAccessGrantRecord[]) =>
      list.sort((a, b) => {
        const aSec = (a.updatedAt as { seconds?: number } | null)?.seconds ?? 0;
        const bSec = (b.updatedAt as { seconds?: number } | null)?.seconds ?? 0;
        return bSec - aSec;
      });

    const unsubGrantsReceived = onSnapshot(
      query(collection(db, 'messageAccessGrants'), where('ownerUid', '==', uid)),
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<MessageAccessGrantRecord, 'id'>),
        }));
        setGrantsReceived(sortGrantsByUpdated(list));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'messageAccessGrants')
    );

    const unsubGrantsSent = onSnapshot(
      query(collection(db, 'messageAccessGrants'), where('viewerUid', '==', uid)),
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<MessageAccessGrantRecord, 'id'>),
        }));
        setGrantsSent(sortGrantsByUpdated(list));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'messageAccessGrants')
    );

    return () => {
      convosHydratedRef.current = false;
      unsubPrivate();
      unsubProfiles();
      unsubSwipesSent();
      unsubSwipesReceived();
      unsubIncomingReactions();
      unsubSentReactions();
      unsubFriendships();
      unsubConversations();
      unsubGrantsReceived();
      unsubGrantsSent();
    };
  }, [firebaseUser?.uid, profile?.uid]);

  // Sparse Firestore lastSeenAt persistence (login, 60s active, visibility change, and pagehide)
  useEffect(() => {
    if (!firebaseUser || !profile) return;
    const uid = firebaseUser.uid;
    let lastWriteAt = 0;

    const stampLastSeen = (force = false) => {
      const now = Date.now();
      if (!force && now - lastWriteAt < 20_000) return;
      lastWriteAt = now;
      void updateDoc(doc(db, 'publicProfiles', uid), {
        lastSeenAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    };

    stampLastSeen(true);
    const interval = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        stampLastSeen(false);
      }
    }, 60_000);

    const onVisibilityChange = () => {
      stampLastSeen(false);
    };
    const onPageHide = () => {
      stampLastSeen(false);
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [firebaseUser?.uid, profile?.uid]);

  // Fetch publicProfile docs for friends/chat peers who may have isDiscoverable=false
  useEffect(() => {
    if (!firebaseUser || !profile) return;
    const myUid = profile.uid;
    const discoverableSet = new Set(firestoreProfiles.map((p) => p.uid));
    const communitySet = new Set(COMMUNITY_PROFILES.map((p) => p.uid));
    const neededUids = new Set<string>();

    for (const f of friendships) {
      for (const id of f.participants) {
        if (id && id !== myUid) neededUids.add(id);
      }
    }
    for (const c of conversations) {
      for (const id of c.participants) {
        if (id && id !== myUid) neededUids.add(id);
      }
    }
    for (const g of grantsReceived) {
      if (g.viewerUid && g.viewerUid !== myUid) neededUids.add(g.viewerUid);
    }
    for (const g of grantsSent) {
      if (g.ownerUid && g.ownerUid !== myUid) neededUids.add(g.ownerUid);
    }

    const toFetch = Array.from(neededUids).filter(
      (id) =>
        !discoverableSet.has(id) &&
        !communitySet.has(id) &&
        !fetchedMissingPeerUidsRef.current.has(id)
    );
    if (toFetch.length === 0) return;

    toFetch.forEach((id) => fetchedMissingPeerUidsRef.current.add(id));
    let cancelled = false;

    void Promise.all(
      toFetch.slice(0, 25).map(async (targetUid) => {
        try {
          const snap = await getDoc(doc(db, 'publicProfiles', targetUid));
          if (snap.exists() && !cancelled) {
            const data = snap.data() as PublicProfile;
            setExtraPeerProfiles((prev) => ({ ...prev, [targetUid]: data }));
          }
        } catch {
          fetchedMissingPeerUidsRef.current.delete(targetUid);
        }
      })
    );

    return () => {
      cancelled = true;
    };
  }, [firebaseUser?.uid, profile?.uid, friendships, conversations, grantsReceived, grantsSent, firestoreProfiles]);

  const ensureConversation = useCallback(
    async (otherUid: string, initialMsg = 'Connected on Knect') => {
      if (!profile) return null;
      const convId = deterministicPairId(profile.uid, otherUid);
      const localExisting = conversations.find((c) => c.id === convId);
      const ref = doc(db, 'conversations', convId);
      if (localExisting) {
        if ((localExisting.hiddenForUids || []).includes(profile.uid)) {
          try {
            await updateDoc(ref, {
              hiddenForUids: arrayRemove(profile.uid),
            });
          } catch {
            // ignore
          }
        }
        return convId;
      }
      try {
        const existing = await getDoc(ref);
        if (!existing.exists()) {
          await setDoc(ref, {
            participants: [profile.uid, otherUid].sort(),
            lastMessage: initialMsg,
            lastSenderId: profile.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          const data = existing.data() as { hiddenForUids?: string[] };
          if ((data.hiddenForUids || []).includes(profile.uid)) {
            await updateDoc(ref, {
              hiddenForUids: arrayRemove(profile.uid),
            });
          }
        }
        return convId;
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `conversations/${convId}`);
      }
    },
    [profile, conversations]
  );

  const handleKeepTempCallMessage = useCallback(
    async (callId: string, peerUid: string, tm: RoomChatMessage) => {
      if (!profile || !callId || !peerUid || !tm?.id || tm.keptPermanent) return;
      const cleanText = (tm.text || '').trim().slice(0, 1000);
      if (!cleanText) return;
      const convId = await ensureConversation(peerUid, cleanText);
      if (!convId) return;

      const replyPreview =
        tm.uid !== profile.uid
          ? `Saved from ${tm.displayName || 'call'}`.slice(0, 180)
          : '';

      const msgRef = await addDoc(collection(db, 'conversations', convId, 'messages'), {
        conversationId: convId,
        participants: [profile.uid, peerUid].sort(),
        senderId: profile.uid,
        text: cleanText,
        mediaUrl: '',
        ...(replyPreview ? { replyPreview } : {}),
        createdAt: serverTimestamp(),
      });

      await updateDoc(doc(db, 'conversations', convId), {
        lastMessage: cleanText.slice(0, 480),
        lastSenderId: profile.uid,
        updatedAt: serverTimestamp(),
        hiddenForUids: [],
        lastMessageDeliveredAt: deleteField(),
        lastMessageSeenAt: deleteField(),
      });

      socket.markCallChatKept(callId, tm.id, msgRef.id);
    },
    [profile, ensureConversation, socket.markCallChatKept]
  );

  const recordCallLog = useCallback(
    async (opts: {
      callId: string;
      peerUid: string;
      callerUid: string;
      mode: 'video' | 'audio';
      outcome: 'completed' | 'declined' | 'missed' | 'canceled';
      durationSec?: number;
      isFallback?: boolean;
    }) => {
      if (!profile || !opts.callId || !opts.peerUid) return;
      if (recordedCallIdsRef.current.has(opts.callId)) return;
      recordedCallIdsRef.current.add(opts.callId);

      const safeDur = Math.max(0, Math.round(opts.durationSec || 0));
      const kind = opts.mode === 'video' ? 'Video call' : 'Voice call';
      const m = Math.floor(safeDur / 60);
      const s = safeDur % 60;
      const clock = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
      const summaryText =
        opts.outcome === 'completed'
          ? `${kind} · ${clock}`
          : opts.outcome === 'declined'
            ? `Declined ${opts.mode === 'video' ? 'video' : 'voice'} call`
            : opts.outcome === 'missed'
              ? `Missed ${opts.mode === 'video' ? 'video' : 'voice'} call`
              : `Canceled ${opts.mode === 'video' ? 'video' : 'voice'} call`;

      const writeLog = async () => {
        try {
          const convId = await ensureConversation(opts.peerUid, summaryText);
          if (!convId) return;
          const msgRef = doc(db, 'conversations', convId, 'messages', `calllog_${opts.callId}`);
          const existing = await getDoc(msgRef);
          if (existing.exists()) return;

          const callEvent = `${opts.mode}|${opts.outcome}|${safeDur}|${opts.callerUid}`.slice(
            0,
            160
          );

          await setDoc(msgRef, {
            conversationId: convId,
            participants: [profile.uid, opts.peerUid].sort(),
            senderId: profile.uid,
            text: summaryText,
            mediaUrl: '',
            callEvent,
            createdAt: serverTimestamp(),
          });

          await updateDoc(doc(db, 'conversations', convId), {
            lastMessage: summaryText,
            lastSenderId: profile.uid,
            updatedAt: serverTimestamp(),
            hiddenForUids: [],
            lastMessageDeliveredAt: deleteField(),
            lastMessageSeenAt: deleteField(),
          });
        } catch (err) {
          recordedCallIdsRef.current.delete(opts.callId);
          console.error('Failed to record call log', err);
        }
      };

      if (opts.isFallback) {
        setTimeout(() => {
          void writeLog();
        }, 1200);
      } else {
        await writeLog();
      }
    },
    [profile, ensureConversation]
  );
  recordCallLogRef.current = recordCallLog;

  // Derived lists
  const swipedTargetIds = useMemo(
    () => new Set([...swipesSent.map((s) => s.toUid), ...starterSwipedIds]),
    [swipesSent, starterSwipedIds]
  );

  const discoverDeck = useMemo(() => {
    const combined = [...firestoreProfiles, ...COMMUNITY_PROFILES];
    return combined.filter((p) => p.uid !== profile?.uid && !swipedTargetIds.has(p.uid));
  }, [firestoreProfiles, profile?.uid, swipedTargetIds]);

  const incomingFriendRequests = useMemo(
    () =>
      friendships.filter(
        (f) => f.status === 'pending' && f.recipientId === profile?.uid
      ),
    [friendships, profile?.uid]
  );

  const sentFriendRequests = useMemo(
    () =>
      friendships.filter(
        (f) => f.status === 'pending' && f.requesterId === profile?.uid
      ),
    [friendships, profile?.uid]
  );

  const acceptedFriendships = useMemo(
    () => friendships.filter((f) => f.status === 'accepted'),
    [friendships]
  );

  const friendUids = useMemo(() => {
    const set = new Set<string>();
    for (const f of acceptedFriendships) {
      for (const id of f.participants) {
        if (id !== profile?.uid) set.add(id);
      }
    }
    return set;
  }, [acceptedFriendships, profile?.uid]);

  const friendsProfiles = useMemo(
    () =>
      Array.from(friendUids)
        .map((id) => allKnownProfiles.get(id))
        .filter((p): p is PublicProfile => Boolean(p)),
    [friendUids, allKnownProfiles]
  );

  const pendingIncomingReactions = useMemo(
    () => incomingReactions.filter((r) => r.status === 'pending'),
    [incomingReactions]
  );

  const allSentReactions = useMemo(
    () => [...sentReactions, ...starterSentReactions],
    [sentReactions, starterSentReactions]
  );

  const getConversationUpdatedMs = useCallback((convo?: ConversationRecord | null): number => {
    if (!convo?.updatedAt || typeof convo.updatedAt !== 'object') return 0;
    const ts = convo.updatedAt as { toMillis?: () => number; seconds?: number };
    if (typeof ts.toMillis === 'function') return ts.toMillis();
    if (typeof ts.seconds === 'number') return ts.seconds * 1000;
    return 0;
  }, []);

  useEffect(() => {
    if (!profile?.uid) {
      setSeenChatTimes({});
      return;
    }
    try {
      const raw = localStorage.getItem(`knect_seen_chats_${profile.uid}`);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, number>;
        if (parsed && typeof parsed === 'object') {
          setSeenChatTimes(parsed);
          return;
        }
      }
    } catch {
      // ignore storage errors
    }
    setSeenChatTimes({});
  }, [profile?.uid]);

  const markConversationSeen = useCallback(
    (convId: string, convo?: ConversationRecord | null) => {
      if (!profile?.uid || !convId) return;
      const target = convo || conversations.find((c) => c.id === convId) || null;
      const seenVal = Math.max(getConversationUpdatedMs(target), Date.now());
      setSeenChatTimes((prev) => {
        if ((prev[convId] ?? 0) >= seenVal) return prev;
        const next = { ...prev, [convId]: seenVal };
        try {
          localStorage.setItem(`knect_seen_chats_${profile.uid}`, JSON.stringify(next));
        } catch {
          // ignore storage errors
        }
        return next;
      });
    },
    [profile?.uid, conversations, getConversationUpdatedMs]
  );

  useEffect(() => {
    if (activeTab !== 'chat' || !selectedConversationId) return;
    const activeConvo = conversations.find((c) => c.id === selectedConversationId);
    if (!activeConvo) return;
    const convoMs = getConversationUpdatedMs(activeConvo);
    const prevSeen = seenChatTimes[selectedConversationId] ?? 0;
    if (prevSeen < convoMs || !(selectedConversationId in seenChatTimes)) {
      markConversationSeen(selectedConversationId, activeConvo);
    }
  }, [
    activeTab,
    selectedConversationId,
    conversations,
    seenChatTimes,
    getConversationUpdatedMs,
    markConversationSeen,
  ]);

  const unreadConversationIds = useMemo(() => {
    const unread = new Set<string>();
    if (!profile?.uid) return unread;
    for (const c of conversations) {
      if ((c.hiddenForUids || []).includes(profile.uid)) continue;
      if (!c.lastSenderId || c.lastSenderId === profile.uid) continue;
      if (activeTab === 'chat' && selectedConversationId === c.id) continue;
      const convoMs = getConversationUpdatedMs(c);
      const seenMs = seenChatTimes[c.id] ?? 0;
      if ((convoMs === 0 && !(c.id in seenChatTimes)) || convoMs > seenMs) {
        unread.add(c.id);
      }
    }
    return unread;
  }, [
    conversations,
    profile?.uid,
    activeTab,
    selectedConversationId,
    seenChatTimes,
    getConversationUpdatedMs,
  ]);

  // Swipe & Social Actions
  const handleSwipePass = async (target: PublicProfile) => {
    if (!profile) return;
    if (target.isStarter) {
      setStarterSwipedIds((prev) => [...prev, target.uid]);
      return;
    }
    const swipeId = `${profile.uid}_${target.uid}`;
    try {
      await setDoc(doc(db, 'swipes', swipeId), {
        fromUid: profile.uid,
        toUid: target.uid,
        direction: 'pass',
        createdAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `swipes/${swipeId}`);
    }
  };

  const handleSendFriendRequest = async (target: PublicProfile) => {
    if (!profile) return;
    if (target.isStarter) {
      setStarterSwipedIds((prev) => [...prev, target.uid]);
      return;
    }

    const pairId = deterministicPairId(profile.uid, target.uid);
    const existingFriendship = friendships.find((f) => f.id === pairId);

    if (existingFriendship) {
      if (
        existingFriendship.status === 'pending' &&
        existingFriendship.recipientId === profile.uid
      ) {
        await handleAcceptFriendship(existingFriendship);
      }
      return;
    }

    try {
      await setDoc(doc(db, 'friendships', pairId), {
        participants: [profile.uid, target.uid].sort(),
        requesterId: profile.uid,
        recipientId: target.uid,
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // Also notify them in Reactions ("Added you")
      await addDoc(collection(db, 'reactions'), {
        fromUid: profile.uid,
        fromName: profile.displayName,
        fromPhoto: profile.photoUrl,
        toUid: target.uid,
        targetPhotoUrl: target.photoUrl,
        kind: 'added_you',
        message: 'Added you',
        emoji: '💛',
        revealed: false,
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `friendships/${pairId}`);
    }
  };

  const handleSwipeLike = async (target: PublicProfile) => {
    if (!profile) return;
    if (target.isStarter) {
      setStarterSwipedIds((prev) => [...prev, target.uid]);
      return;
    }

    const swipeId = `${profile.uid}_${target.uid}`;
    try {
      await setDoc(doc(db, 'swipes', swipeId), {
        fromUid: profile.uid,
        toUid: target.uid,
        direction: 'like',
        createdAt: serverTimestamp(),
      });

      const alreadyLikedMe = swipesReceived.some(
        (s) => s.fromUid === target.uid && s.direction === 'like'
      );
      const pairId = deterministicPairId(profile.uid, target.uid);
      const existingF = friendships.find((f) => f.id === pairId);

      if (existingF && existingF.status === 'pending' && existingF.recipientId === profile.uid) {
        await handleAcceptFriendship(existingF);
        setMatchBanner(target);
      } else if (alreadyLikedMe) {
        await ensureConversation(target.uid, 'Matched on Knect!');
        setMatchBanner(target);
      } else {
        await handleSendFriendRequest(target);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `swipes/${swipeId}`);
    }
  };

  const handleSendReaction = async (
    target: PublicProfile,
    opts: { kind: ReactionKind; message: string; emoji: string; targetPhotoUrl: string }
  ) => {
    if (!profile) return;
    if (target.isStarter) {
      setStarterSentReactions((prev) => [
        {
          id: `starter_${Date.now()}`,
          fromUid: profile.uid,
          fromName: profile.displayName,
          fromPhoto: profile.photoUrl,
          toUid: target.uid,
          targetPhotoUrl: opts.targetPhotoUrl,
          kind: opts.kind,
          message: opts.message,
          emoji: opts.emoji,
          revealed: false,
          status: 'pending',
        },
        ...prev,
      ]);
      return;
    }

    try {
      await addDoc(collection(db, 'reactions'), {
        fromUid: profile.uid,
        fromName: profile.displayName,
        fromPhoto: profile.photoUrl,
        toUid: target.uid,
        targetPhotoUrl: opts.targetPhotoUrl,
        kind: opts.kind,
        message: opts.message.slice(0, 240),
        emoji: opts.emoji.slice(0, 16),
        revealed: false,
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'reactions');
    }
  };

  const handleRevealOneReaction = async (reaction: ReactionRecord) => {
    try {
      await updateDoc(doc(db, 'reactions', reaction.id), {
        revealed: true,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `reactions/${reaction.id}`);
    }
  };

  const handleRevealAllReactions = async () => {
    const unrevealed = incomingReactions.filter(
      (r) => !r.revealed && r.status !== 'dismissed'
    );
    if (unrevealed.length === 0) return;
    try {
      const batch = writeBatch(db);
      for (const r of unrevealed) {
        batch.update(doc(db, 'reactions', r.id), {
          revealed: true,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, 'reactions');
    }
  };

  const handleAcceptReaction = async (reaction: ReactionRecord) => {
    if (!profile) return;
    try {
      await updateDoc(doc(db, 'reactions', reaction.id), {
        revealed: true,
        status: 'accepted',
        updatedAt: serverTimestamp(),
      });

      const pairId = deterministicPairId(profile.uid, reaction.fromUid);
      const existingF = friendships.find((f) => f.id === pairId);
      if (existingF && existingF.status === 'pending' && existingF.recipientId === profile.uid) {
        await updateDoc(doc(db, 'friendships', pairId), {
          status: 'accepted',
          updatedAt: serverTimestamp(),
        });
      } else if (!existingF) {
        // Create accepted conversation directly after mutual reaction acceptance
        await setDoc(doc(db, 'friendships', pairId), {
          participants: [profile.uid, reaction.fromUid].sort(),
          requesterId: profile.uid,
          recipientId: reaction.fromUid,
          status: 'pending',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      const convId = await ensureConversation(
        reaction.fromUid,
        reaction.message || 'Connected via Reactions'
      );
      if (convId) {
        setSelectedConversationId(convId);
        setActiveTab('chat');
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `reactions/${reaction.id}`);
    }
  };

  const handleDismissReaction = async (reaction: ReactionRecord) => {
    try {
      await updateDoc(doc(db, 'reactions', reaction.id), {
        revealed: true,
        status: 'dismissed',
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `reactions/${reaction.id}`);
    }
  };

  const handleAcceptFriendship = async (friendship: FriendshipRecord) => {
    if (!profile) return;
    try {
      await updateDoc(doc(db, 'friendships', friendship.id), {
        status: 'accepted',
        updatedAt: serverTimestamp(),
      });
      const otherUid = friendship.participants.find((id) => id !== profile.uid);
      if (otherUid) {
        await ensureConversation(otherUid, 'Connected on Knect');
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `friendships/${friendship.id}`);
    }
  };

  const handleDeclineFriendship = async (friendship: FriendshipRecord) => {
    try {
      await deleteDoc(doc(db, 'friendships', friendship.id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `friendships/${friendship.id}`);
    }
  };

  const handleResetPasses = async () => {
    setStarterSwipedIds([]);
    const passes = swipesSent.filter((s) => s.direction === 'pass');
    if (passes.length === 0) return;
    try {
      const batch = writeBatch(db);
      for (const p of passes) {
        batch.delete(doc(db, 'swipes', p.id));
      }
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, 'swipes');
    }
  };

  const handleBoostProfile = async () => {
    if (!profile) return;
    const nextBoost = !profile.isBoosted;
    try {
      if (nextBoost && coins > 0) {
        await updateDoc(doc(db, 'usersPrivate', profile.uid), {
          coins: coins - 1,
          updatedAt: serverTimestamp(),
        });
      }
      await updateDoc(doc(db, 'publicProfiles', profile.uid), {
        isBoosted: nextBoost,
        updatedAt: serverTimestamp(),
      });
      setProfile({ ...profile, isBoosted: nextBoost });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `publicProfiles/${profile.uid}`);
    }
  };

  const handleToggleDiscoverable = async () => {
    if (!profile) return;
    const next = !profile.isDiscoverable;
    setProfile({ ...profile, isDiscoverable: next });
    try {
      await updateDoc(doc(db, 'publicProfiles', profile.uid), {
        isDiscoverable: next,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      setProfile({ ...profile, isDiscoverable: !next });
      handleFirestoreError(err, OperationType.UPDATE, `publicProfiles/${profile.uid}`);
    }
  };

  const handleOpenChatWithFriend = async (friend: PublicProfile) => {
    const convId = await ensureConversation(friend.uid, 'Say hi!');
    if (convId) {
      setSelectedConversationId(convId);
      setActiveTab('chat');
    }
  };

  const startOutgoingCallNow = (peer: PublicProfile, mode: 'video' | 'audio') => {
    if (!profile) return;
    const existingCall = directCallRef.current;
    if (existingCall) {
      if (existingCall.peer.uid === peer.uid) {
        setCallMinimized(false);
      } else {
        setRoomToast('End your current call before starting a new one.');
        setTimeout(() => setRoomToast((cur) => (cur === 'End your current call before starting a new one.' ? null : cur)), 3500);
      }
      return;
    }

    clearCallRingTimer();
    unlockCallRingAudio();
    const callId = `call_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    pushOverlayHistory('call', callId);
    setDirectCallConnectedAtMs(null);
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      setNotifBannerVisible(false);
      void registerWebPushSubscription(getFirebaseIdToken);
    }
    setDirectCallPeerOnline(socket.onlineUids.includes(peer.uid));
    setCallMinimized(false);

    const ringTimer = setTimeout(() => {
      const meta = callMetaRef.current;
      if (!meta || meta.callId !== callId || meta.connectedAt) return;
      callMetaRef.current = null;
      setDirectCallConnectedAtMs(null);
      socket.sendCallEvent('call:end', peer.uid, callId, mode, { reason: 'missed' });
      socket.clearCallChat();
      playCallEndedTone();
      setCallMinimized(false);
      setDirectCall((prev) => (prev?.callId === callId ? null : prev));
      void recordCallLog({
        callId,
        peerUid: peer.uid,
        callerUid: profile.uid,
        mode,
        outcome: 'missed',
        durationSec: 0,
        isFallback: false,
      });
    }, 46500);

    callMetaRef.current = {
      callId,
      peerUid: peer.uid,
      callerUid: profile.uid,
      mode,
      startedAt: Date.now(),
      connectedAt: null,
      ringTimer,
    };

    setDirectCall({
      callId,
      peer,
      mode,
      direction: 'outgoing',
      status: 'ringing',
    });
    socket.sendCallEvent('call:invite', peer.uid, callId, mode, {
      toName: peer.displayName,
      toPhoto: peer.photoUrl,
    });
  };

  const acceptIncomingCallNow = (invite: IncomingCallInfo, resolvedMode?: 'video' | 'audio') => {
    clearCallRingTimer();
    unlockCallRingAudio();
    const connTs = Date.now();
    const effectiveMode = resolvedMode || invite.mode;
    if (callMetaRef.current?.callId === invite.callId) {
      callMetaRef.current.connectedAt = connTs;
      callMetaRef.current.mode = effectiveMode;
    }
    setDirectCallConnectedAtMs(connTs);
    socket.sendCallEvent('call:accept', invite.fromUid, invite.callId, effectiveMode);
    setDirectCall((prev) =>
      prev && prev.callId === invite.callId
        ? { ...prev, status: 'active', mode: effectiveMode }
        : prev
    );
  };

  const handleStartDirectCall = (peer: PublicProfile, mode: 'video' | 'audio') => {
    if (!profile) return;
    const existingCall = directCallRef.current;
    if (existingCall) {
      if (existingCall.peer.uid === peer.uid) {
        setCallMinimized(false);
      } else {
        setRoomToast('End your current call before starting a new one.');
        setTimeout(() => setRoomToast((cur) => (cur === 'End your current call before starting a new one.' ? null : cur)), 3500);
      }
      return;
    }

    void inspectCallPermissions().then((snapshot) => {
      if (needsCallPermissionPrompt(snapshot, mode)) {
        setPendingCallPermRequest({ kind: 'outgoing', peer, mode, snapshot });
        return;
      }
      startOutgoingCallNow(peer, mode);
    });
  };

  const exitConfirmModal = exitPromptOpen ? (
    <div
      className="fixed inset-0 z-[120] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={() => setExitPromptOpen(false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="exit-app-dialog-title"
        onClick={(e) => e.stopPropagation()}
        className="max-w-xs w-full bg-[#13151C] border border-white/10 rounded-3xl p-6 text-center space-y-5 shadow-2xl"
      >
        <div className="space-y-1.5">
          <h3 id="exit-app-dialog-title" className="font-display text-xl font-bold text-white">
            Exit Knect?
          </h3>
          <p className="text-sm text-zinc-400">
            Are you sure you want to leave the application?
          </p>
        </div>
        <div className="flex gap-3">
          <button
            type="button"
            onClick={() => setExitPromptOpen(false)}
            className="flex-1 min-h-[44px] rounded-full bg-[#1D202A] hover:bg-[#272B38] text-zinc-100 font-semibold text-sm cursor-pointer"
          >
            No
          </button>
          <button
            type="button"
            onClick={() => {
              setExitPromptOpen(false);
              exitAppHistory(() => setAppExited(true));
            }}
            className="flex-1 min-h-[44px] rounded-full bg-rose-600 hover:bg-rose-500 text-white font-semibold text-sm cursor-pointer"
          >
            Yes
          </button>
        </div>
      </div>
    </div>
  ) : null;

  if (appExited) {
    return (
      <div className="min-h-screen bg-[#0B0C10] text-zinc-100 flex items-center justify-center p-6">
        <div className="max-w-sm w-full bg-[#13151C] border border-white/10 rounded-3xl p-7 text-center space-y-5 shadow-2xl">
          <div className="space-y-2">
            <span className="font-display text-2xl font-extrabold italic text-white block">
              knect
            </span>
            <h1 className="font-display text-xl font-bold text-white">You left the app</h1>
            <p className="text-sm text-zinc-400">
              You can close this tab or press Back once more to finish exiting.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setAppExited(false);
              cancelAppExit();
            }}
            className="w-full min-h-[44px] rounded-full bg-white text-zinc-950 font-semibold text-sm hover:bg-zinc-200 cursor-pointer"
          >
            Continue Using Knect
          </button>
        </div>
      </div>
    );
  }

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#0B0C10] text-zinc-200 flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <span className="font-display text-3xl font-extrabold italic text-white">
            knect
          </span>
          <span className="text-xs text-zinc-400">Connecting...</span>
        </div>
        {exitConfirmModal}
      </div>
    );
  }

  if (!firebaseUser || needsOnboarding || !profile) {
    return (
      <>
        <AuthGate
          firebaseUser={firebaseUser}
          needsOnboarding={needsOnboarding}
          onProfileCreated={(created) => {
            setProfile(created);
            setNeedsOnboarding(false);
          }}
        />
        {exitConfirmModal}
      </>
    );
  }

  const activeBanReason =
    banDoc?.status === 'banned' ? banDoc.reason : socket.moderationBanNotice;

  if (activeBanReason && !isAdmin) {
    return (
      <div className="min-h-screen bg-[#0B0C10] text-zinc-100 flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-3xl bg-[#13151C] border border-rose-500/30 p-7 text-center space-y-5 shadow-2xl">
          <div className="space-y-2">
            <h1 className="font-display text-2xl font-bold text-white">
              Account Suspended
            </h1>
            <p className="text-sm text-zinc-300 leading-relaxed">
              Your access to Knect has been restricted by moderation.
            </p>
            <p className="text-xs text-rose-200 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3.5 py-2.5">
              Reason: {activeBanReason}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void signOut(auth)}
            className="w-full min-h-[44px] rounded-full bg-white text-zinc-950 font-semibold text-sm hover:bg-zinc-200 cursor-pointer"
          >
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  const inMobileChatThread = activeTab === 'chat' && Boolean(selectedConversationId);

  return (
    <div
      className={`bg-[#0B0C10] text-zinc-100 flex flex-col lg:flex-row ${
        activeTab === 'chat' ? 'h-[100dvh] max-h-[100dvh] overflow-hidden' : 'min-h-screen'
      }`}
    >
      <BottomNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        unreadChats={unreadConversationIds.size}
        pendingReactions={pendingIncomingReactions.length}
        pendingFriendRequests={incomingFriendRequests.length}
        activeLiveCount={socket.liveRooms.length}
        hideMobileNav={inMobileChatThread}
      />

      <div
        className={`flex-1 flex flex-col min-w-0 ${
          activeTab === 'chat' ? 'h-full min-h-0 overflow-hidden' : 'min-h-screen'
        }`}
      >
        <div className="sticky top-0 z-30 shrink-0">
          <div ref={setCallBarHost} />
          <div className={inMobileChatThread ? 'hidden lg:block' : 'block'}>
            <TopBar
              activeTab={activeTab}
              coins={coins}
              profile={profile}
              isAdmin={isAdmin}
              onOpenAdmin={() => setAdminOpen(true)}
              onOpenFilter={() => {
                if (activeTab === 'swipe') setSwipeFilterOpen(true);
              }}
              onOpenSearch={() => setSearchOpen(true)}
              onOpenCoins={() => setCoinsOpen(true)}
              onOpenProfile={() => setProfileOpen(true)}
            />
          </div>
        </div>

        {!installBannerDismissed && !inMobileChatThread && (
          <PWAInstallButton
            variant="banner"
            onDismiss={() => {
              setInstallBannerDismissed(true);
              try {
                sessionStorage.setItem('knect_install_banner_dismissed', '1');
              } catch {
                // Ignore storage restrictions
              }
            }}
          />
        )}

        {notifBannerVisible && !inMobileChatThread && (
          <div className="w-full px-3 sm:px-4 py-2 bg-[#13151C]/95 border-b border-white/[0.08] flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-full bg-violet-600/20 border border-violet-400/30 flex items-center justify-center text-violet-300 shrink-0">
                <Bell className="w-4 h-4" />
              </div>
              <p className="text-xs text-zinc-200 truncate">
                Turn on alerts so calls and messages notify you even when Knect is minimized or closed.
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={async () => {
                  const res = await requestCallNotificationPermission();
                  if (res === 'granted') {
                    await registerWebPushSubscription(getFirebaseIdToken);
                    setNotifBannerVisible(false);
                  } else if (res === 'denied') {
                    setNotifBannerVisible(false);
                  }
                }}
                className="min-h-[34px] px-3 rounded-full bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold cursor-pointer"
              >
                Enable
              </button>
              <button
                type="button"
                onClick={() => {
                  setNotifBannerVisible(false);
                  try {
                    localStorage.setItem('knect_notif_banner_dismissed', '1');
                  } catch {
                    // ignore
                  }
                }}
                aria-label="Dismiss notification prompt"
                className="w-8 h-8 rounded-full bg-[#1D202A] hover:bg-[#282C3A] text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {activeTab === 'swipe' && (
          <SwipeView
            profiles={discoverDeck}
            onlineUids={socket.onlineUids}
            onSwipePass={handleSwipePass}
            onSwipeLike={handleSwipeLike}
            onSendReaction={handleSendReaction}
            onResetPasses={() => void handleResetPasses()}
            filterOpen={swipeFilterOpen}
            onCloseFilter={() => setSwipeFilterOpen(false)}
            isProfileHidden={!profile.isDiscoverable}
            onToggleProfileVisibility={handleToggleDiscoverable}
          />
        )}

        {activeTab === 'chat' && (
          <ChatView
            currentUser={profile}
            conversations={conversations}
            friendsProfiles={friendsProfiles}
            allKnownProfiles={allKnownProfiles}
            onlineUids={socket.onlineUids}
            lastSeenByUid={socket.lastSeenByUid}
            typingByConvo={socket.typingByConvo}
            inChatByConvo={socket.inChatByConvo}
            deliveredByConvo={socket.deliveredByConvo}
            pendingReactions={pendingIncomingReactions}
            selectedConversationId={selectedConversationId}
            unreadConversationIds={unreadConversationIds}
            onSelectConversation={(id) => {
              setSelectedConversationId(id);
              if (id) markConversationSeen(id);
            }}
            onTypingChange={socket.sendTypingStatus}
            onGoToReactions={() => setActiveTab('reactions')}
            onBoostProfile={handleBoostProfile}
            onStartDirectCall={handleStartDirectCall}
            onOpenConversationWith={handleOpenChatWithFriend}
            onEnsureConversation={ensureConversation}
            activeCall={
              directCall
                ? {
                    callId: directCall.callId,
                    peerUid: directCall.peer.uid,
                    mode: directCall.mode,
                    status: directCall.status,
                    messages:
                      socket.callChatCallId === directCall.callId ? socket.callChat : [],
                    error: socket.callError,
                  }
                : null
            }
            onSendActiveCallChat={(msgText) => {
              if (directCall) {
                socket.sendCallChat(directCall.callId, msgText);
              }
            }}
            onMarkActiveCallChatSeen={() => {
              if (directCall) {
                socket.markCallChatSeen(directCall.callId);
              }
            }}
            onKeepActiveCallChat={async (tm) => {
              if (directCall) {
                await handleKeepTempCallMessage(directCall.callId, directCall.peer.uid, tm);
              }
            }}
            onReportConversation={async (targetUid, conversationId, summary, reason) => {
              await submitModerationReport({
                reporterUid: profile.uid,
                targetUid,
                category: 'chat',
                contextId: conversationId,
                contextSummary: summary,
                reason,
              });
            }}
            messageAccessPendingCount={
              grantsReceived.filter((g) => g.status === 'pending').length
            }
            sharedMessageGrantsCount={
              grantsSent.filter((g) => g.status === 'granted').length
            }
            onOpenMessageAccess={() => setMessageAccessOpen(true)}
            getMessageAccessGrant={(ownerUid) =>
              grantsSent.find((g) => g.ownerUid === ownerUid) || null
            }
            onAskMessageAccess={async (peer) => {
              const existing = grantsSent.find((g) => g.ownerUid === peer.uid) || null;
              await requestMessageAccess(peer.uid, profile.uid, existing);
            }}
            onOpenSharedMessages={(grant) => setReadOnlyGrantId(grant.id)}
          />
        )}

        {activeTab === 'reactions' && (
          <ReactionsView
            incomingReactions={incomingReactions}
            sentReactions={allSentReactions}
            onRevealOne={handleRevealOneReaction}
            onRevealAll={handleRevealAllReactions}
            onAcceptReaction={handleAcceptReaction}
            onDismissReaction={handleDismissReaction}
          />
        )}

        {activeTab === 'friends' && (
          <FriendsView
            currentUser={profile}
            incomingRequests={incomingFriendRequests}
            sentRequests={sentFriendRequests}
            acceptedFriends={acceptedFriendships}
            discoverableUsers={[...firestoreProfiles, ...COMMUNITY_PROFILES]}
            allKnownProfiles={allKnownProfiles}
            onlineUids={socket.onlineUids}
            lastSeenByUid={socket.lastSeenByUid}
            onAcceptRequest={handleAcceptFriendship}
            onDeclineRequest={handleDeclineFriendship}
            onSendFriendRequest={handleSendFriendRequest}
            onOpenChat={handleOpenChatWithFriend}
            onRemoveFriend={handleDeclineFriendship}
            messageAccessPendingCount={
              grantsReceived.filter((g) => g.status === 'pending').length
            }
            sharedMessageGrantsCount={
              grantsSent.filter((g) => g.status === 'granted').length
            }
            onOpenMessageAccess={() => setMessageAccessOpen(true)}
          />
        )}

        {activeTab === 'live' && (
          <LiveView
            currentUser={profile}
            coins={coins}
            liveRooms={socket.liveRooms}
            friendsProfiles={friendsProfiles}
            onStartLive={(opts) => {
              pushOverlayHistory('live', 'pending_live');
              void requestCallNotificationPermission();
              setLiveInitialLens(opts.lens || 'none');
              socket.createRoom({
                title: opts.title,
                mode: 'video',
                isBoosted: opts.isBoosted,
                isPrivate: opts.isPrivate,
                camOn: opts.camOn,
                micOn: opts.micOn,
                screenSharing: false,
                audioSharing: false,
              });
            }}
            onJoinLive={(room: LiveRoomInfo) => {
              pushOverlayHistory('live', room.id);
              void requestCallNotificationPermission();
              if (socket.activeRoom?.id === room.id) {
                setLiveExpandNonce((n) => n + 1);
              } else {
                setLiveInitialLens('none');
                socket.joinRoom(room.id);
              }
            }}
            onPlayPlatoGame={(gameId: PlatoGameId) => {
              if (socket.activeRoom) {
                socket.startRoomGame(gameId);
                setLiveExpandNonce((n) => n + 1);
              } else {
                pushOverlayHistory('live', 'standalone_game');
                socket.createStandaloneGame(gameId);
              }
            }}
            onJoinGameCode={(code) => {
              pushOverlayHistory('live', 'standalone_game');
              socket.joinStandaloneGame({ code });
            }}
          />
        )}
      </div>

      {/* Live Room Invite Toast */}
      {liveInviteBanner && !socket.activeRoom && (
        <div className="fixed top-16 right-4 z-50 max-w-xs w-[90vw] bg-[#161924]/95 backdrop-blur-xl border border-white/15 rounded-2xl p-3.5 shadow-2xl flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {liveInviteBanner.fromPhoto && (
              <img
                src={liveInviteBanner.fromPhoto}
                alt={liveInviteBanner.fromName}
                referrerPolicy="no-referrer"
                className="w-10 h-10 rounded-full object-cover shrink-0"
              />
            )}
            <div className="min-w-0">
              <p className="text-xs font-bold text-white truncate">
                {liveInviteBanner.fromName} invited you
              </p>
              <p className="text-[11px] text-zinc-400 truncate">
                {liveInviteBanner.isPrivate ? '🔒 ' : ''}
                {liveInviteBanner.roomTitle}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setLiveInviteBanner(null)}
              className="min-h-[32px] px-2.5 rounded-full bg-[#222634] text-xs text-zinc-300 cursor-pointer"
            >
              Later
            </button>
            <button
              type="button"
              onClick={() => {
                const targetId = liveInviteBanner.roomId;
                const accessCode = liveInviteBanner.accessCode;
                pushOverlayHistory('live', targetId);
                void requestCallNotificationPermission();
                setLiveInviteBanner(null);
                socket.joinRoom(targetId, accessCode);
              }}
              className="min-h-[32px] px-3 rounded-full bg-white text-zinc-950 font-semibold text-xs cursor-pointer"
            >
              Join
            </button>
          </div>
        </div>
      )}

      {/* Standalone Plato Game Invite Toast */}
      {standaloneInviteBanner && !socket.standaloneGame && (
        <div className="fixed top-16 right-4 z-50 max-w-xs w-[90vw] bg-[#161924]/95 backdrop-blur-xl border border-violet-500/35 rounded-2xl p-3.5 shadow-2xl flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {standaloneInviteBanner.fromPhoto && (
              <img
                src={standaloneInviteBanner.fromPhoto}
                alt={standaloneInviteBanner.fromName}
                referrerPolicy="no-referrer"
                className="w-10 h-10 rounded-full object-cover shrink-0"
              />
            )}
            <div className="min-w-0">
              <p className="text-xs font-bold text-white truncate">
                {standaloneInviteBanner.fromName} invited you to play
              </p>
              <p className="text-[11px] text-violet-300 truncate">
                {getPlatoGameMeta(standaloneInviteBanner.gameId).name} · #{standaloneInviteBanner.code}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setStandaloneInviteBanner(null)}
              className="min-h-[32px] px-2.5 rounded-full bg-[#222634] text-xs text-zinc-300 cursor-pointer"
            >
              Later
            </button>
            <button
              type="button"
              onClick={() => {
                const { sessionId, code } = standaloneInviteBanner;
                pushOverlayHistory('live', sessionId);
                setStandaloneInviteBanner(null);
                socket.joinStandaloneGame({ sessionId, code });
              }}
              className="min-h-[32px] px-3 rounded-full bg-violet-600 hover:bg-violet-500 text-white font-semibold text-xs cursor-pointer"
            >
              Play
            </button>
          </div>
        </div>
      )}

      {/* Kicked / Room Notice Toast */}
      {roomToast && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-[#191C26]/95 border border-white/15 text-xs font-semibold text-white shadow-xl">
          {roomToast}
        </div>
      )}

      {/* Standalone Plato Game Modal (without going Live) */}
      {socket.standaloneGame && (
        <StandaloneGameModal
          session={socket.standaloneGame}
          currentUser={profile}
          chatMessages={socket.standaloneGameChat}
          friendsProfiles={friendsProfiles}
          errorMessage={socket.standaloneGameError}
          onClearError={() => socket.setStandaloneGameError(null)}
          onInviteFriend={socket.inviteToStandaloneGame}
          onSwitchGame={socket.switchStandaloneGame}
          onJoinSeat={socket.joinStandaloneGameSeat}
          onAssignPlayer={socket.assignStandaloneGamePlayer}
          onRemovePlayer={socket.removeStandaloneGamePlayer}
          onAddBot={socket.addStandaloneGameBot}
          onSetMaxPlayers={socket.setStandaloneGameMaxPlayers}
          onBeginGame={socket.beginStandaloneGame}
          onAction={socket.sendStandaloneGameAction}
          onResetGame={socket.resetStandaloneGame}
          onSendChat={socket.sendStandaloneGameChat}
          onLeave={socket.leaveStandaloneGame}
        />
      )}

      {/* Active Live Room Overlay */}
      {socket.activeRoom && (
        <LiveRoomModal
          key={socket.activeRoom.id}
          room={socket.activeRoom}
          currentUser={profile}
          isAdmin={isAdmin}
          allProfiles={Array.from(allKnownProfiles.values())}
          initialLens={liveInitialLens}
          expandNonce={liveExpandNonce}
          minimized={liveMinimized}
          onMinimizedChange={setLiveMinimized}
          callBarHost={callBarHost}
          chatMessages={socket.roomChat}
          floatingReactions={socket.floatingReactions}
          roomGame={socket.roomGame}
          friendsProfiles={friendsProfiles}
          friendUids={friendUids}
          onUpdateMediaState={socket.updateMediaState}
          onPullUpWatcher={socket.pullUpWatcher}
          onMoveToWatcher={socket.moveToWatcher}
          onKickParticipant={socket.kickParticipant}
          onBanParticipant={socket.banParticipant}
          onUnbanParticipant={socket.unbanParticipant}
          onBanParticipantChat={socket.banParticipantChat}
          onUnbanParticipantChat={socket.unbanParticipantChat}
          onEndRoom={socket.endRoom}
          onMuteParticipant={socket.muteParticipant}
          onUpdateRoomTitle={socket.updateRoomTitle}
          onUpdateRoomPrivacy={socket.updateRoomPrivacy}
          onInviteFriend={(friendUid) => {
            if (socket.activeRoom) {
              socket.inviteToRoom(friendUid, socket.activeRoom.id);
            }
          }}
          onReportRoom={(roomId, reason) => {
            socket.reportRoom(roomId, reason);
            void submitModerationReport({
              reporterUid: profile.uid,
              targetUid: socket.activeRoom?.hostUid || 'reported_content',
              category: 'live',
              contextId: roomId,
              contextSummary: `Live room "${socket.activeRoom?.title || roomId}"`,
              reason,
            }).catch(() => {});
          }}
          onRaiseHand={socket.raiseHand}
          onSendChat={socket.sendRoomChat}
          onSendReaction={socket.sendRoomReaction}
          onAddParticipantFriend={(p: RoomParticipant) => {
            const target = allKnownProfiles.get(p.uid) || {
              uid: p.uid,
              displayName: p.displayName,
              username: p.username,
              age: 21,
              location: '',
              bio: '',
              socialHandle: '',
              socialPlatform: 'none',
              photoUrl: p.photoUrl,
              photos: [p.photoUrl],
              interests: [],
              isDiscoverable: true,
              isBoosted: false,
            };
            void handleSendFriendRequest(target);
          }}
          onStartWhiteboard={() => socket.startRoomWhiteboard()}
          onStopWhiteboard={() => socket.stopRoomWhiteboard()}
          onSendWhiteboardStroke={(stroke) => socket.sendWhiteboardStroke(stroke)}
          onUndoWhiteboardStroke={() => socket.undoWhiteboardStroke()}
          onClearWhiteboard={() => socket.clearWhiteboard()}
          onStartRoomGame={socket.startRoomGame}
          onJoinGameSeat={socket.joinGameSeat}
          onAssignGamePlayer={socket.assignGamePlayer}
          onRemoveGamePlayer={socket.removeGamePlayer}
          onAddGameBot={socket.addGameBot}
          onSetGameMaxPlayers={socket.setGameMaxPlayers}
          onBeginRoomGame={socket.beginRoomGame}
          onSendGameAction={socket.sendGameAction}
          onResetRoomGame={socket.resetRoomGame}
          onCloseRoomGame={socket.closeRoomGame}
          onSendRtcSignal={socket.sendRtcSignal}
          registerRtcHandlers={(handlers) => {
            roomRtcHandlersRef.current = handlers;
          }}
        />
      )}

      {/* Direct 1-on-1 Call Modal */}
      {directCall && (
        <DirectCallModal
          key={directCall.callId}
          currentUser={profile}
          callState={directCall}
          connectedAtMs={directCallConnectedAtMs}
          minimized={callMinimized}
          onMinimizedChange={setCallMinimized}
          callBarHost={callBarHost}
          callChatMessages={
            socket.callChatCallId === directCall.callId ? socket.callChat : []
          }
          callChatError={socket.callError}
          onClearCallChatError={() => socket.setCallError(null)}
          onSendCallChat={(text) => socket.sendCallChat(directCall.callId, text)}
          onMarkCallChatSeen={() => socket.markCallChatSeen(directCall.callId)}
          onKeepCallChatMessage={async (tm) => {
            await handleKeepTempCallMessage(directCall.callId, directCall.peer.uid, tm);
          }}
          socketConnected={socket.connected}
          wsPingMs={socket.wsPingMs}
          peerOnline={directCallPeerOnline}
          onAcceptIncoming={(invite) => {
            void inspectCallPermissions().then((snapshot) => {
              const needMicOrCam =
                snapshot.microphone !== 'granted' ||
                (invite.mode === 'video' && snapshot.camera !== 'granted');
              if (needMicOrCam) {
                setPendingCallPermRequest({ kind: 'accept', invite, snapshot });
                return;
              }
              acceptIncomingCallNow(invite);
            });
          }}
          onDeclineIncoming={(invite) => {
            clearCallRingTimer();
            const meta = callMetaRef.current;
            callMetaRef.current = null;
            setDirectCallConnectedAtMs(null);
            socket.sendCallEvent('call:decline', invite.fromUid, invite.callId);
            socket.clearCallChat();
            playCallEndedTone();
            setCallMinimized(false);
            setDirectCall(null);
            void recordCallLog({
              callId: invite.callId,
              peerUid: invite.fromUid,
              callerUid: meta?.callerUid || invite.fromUid,
              mode: invite.mode,
              outcome: 'declined',
              durationSec: 0,
              isFallback: true,
            });
          }}
          onEndCall={() => {
            clearCallRingTimer();
            const meta = callMetaRef.current;
            callMetaRef.current = null;
            setDirectCallConnectedAtMs(null);
            const callerUid =
              meta?.callerUid ||
              (directCall.direction === 'outgoing' ? profile.uid : directCall.peer.uid);
            const wasConnected = Boolean(meta?.connectedAt || directCall.status === 'active');
            const durationSec =
              wasConnected && meta?.connectedAt
                ? Math.max(1, Math.floor((Date.now() - meta.connectedAt) / 1000))
                : 0;
            const outcome: 'completed' | 'canceled' = wasConnected ? 'completed' : 'canceled';
            const isCaller = callerUid === profile.uid;

            pendingDirectSignalsRef.current = pendingDirectSignalsRef.current.filter(
              (s) => s.callId !== directCall.callId
            );
            socket.sendCallEvent('call:end', directCall.peer.uid, directCall.callId);
            socket.clearCallChat();
            playCallEndedTone();
            setCallMinimized(false);
            setDirectCall(null);
            void recordCallLog({
              callId: directCall.callId,
              peerUid: directCall.peer.uid,
              callerUid,
              mode: directCall.mode,
              outcome,
              durationSec,
              isFallback: !isCaller,
            });
          }}
          onSendRtcSignal={socket.sendRtcSignal}
          registerDirectRtcHandler={(handler) => {
            directRtcHandlerRef.current = handler;
            if (handler && pendingDirectSignalsRef.current.length > 0) {
              const queued = pendingDirectSignalsRef.current;
              pendingDirectSignalsRef.current = [];
              queued.forEach((sig) => handler(sig));
            }
          }}
        />
      )}

      {/* Match Celebration Modal */}
      {matchBanner && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-sm w-full bg-[#13151C] border border-white/10 rounded-3xl p-6 text-center space-y-5">
            <div className="flex items-center justify-center -space-x-4">
              <img
                src={profile.photoUrl}
                alt={profile.displayName}
                referrerPolicy="no-referrer"
                className="w-20 h-20 rounded-full object-cover ring-4 ring-[#13151C]"
              />
              <img
                src={matchBanner.photoUrl}
                alt={matchBanner.displayName}
                referrerPolicy="no-referrer"
                className="w-20 h-20 rounded-full object-cover ring-4 ring-[#13151C]"
              />
            </div>
            <div className="space-y-1">
              <h3 className="font-display text-2xl font-bold text-white">
                You & {matchBanner.displayName} matched!
              </h3>
              <p className="text-sm text-zinc-400">
                You can now text, share photos, or start a call in Chat.
              </p>
            </div>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setMatchBanner(null)}
                className="flex-1 min-h-[44px] rounded-full bg-[#1D202A] text-zinc-200 font-semibold text-sm cursor-pointer"
              >
                Keep swiping
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = matchBanner;
                  setMatchBanner(null);
                  void handleOpenChatWithFriend(target);
                }}
                className="flex-1 min-h-[44px] rounded-full bg-white text-zinc-950 font-semibold text-sm cursor-pointer"
              >
                Message
              </button>
            </div>
          </div>
        </div>
      )}

      {searchOpen && (
        <SearchModal
          profiles={[...firestoreProfiles, ...COMMUNITY_PROFILES]}
          liveRooms={socket.liveRooms}
          currentUid={profile.uid}
          onlineUids={socket.onlineUids}
          lastSeenByUid={socket.lastSeenByUid}
          friendUids={friendUids}
          onClose={() => setSearchOpen(false)}
          onAddFriend={handleSendFriendRequest}
          onJoinRoom={(room) => {
            pushOverlayHistory('live', room.id);
            void requestCallNotificationPermission();
            if (socket.activeRoom?.id === room.id) {
              setLiveExpandNonce((n) => n + 1);
            } else {
              socket.joinRoom(room.id);
            }
          }}
          onViewProfile={(p) => setViewedSearchProfile(p)}
          onOpenChat={handleOpenChatWithFriend}
        />
      )}

      {viewedSearchProfile && (
        <FullProfileModal
          profile={viewedSearchProfile}
          isOnline={socket.onlineUids.includes(viewedSearchProfile.uid)}
          lastSeenMs={resolveLastSeenMs(
            viewedSearchProfile.uid,
            socket.lastSeenByUid,
            viewedSearchProfile
          )}
          messageAccessGrant={
            grantsSent.find((g) => g.ownerUid === viewedSearchProfile.uid) || null
          }
          onAskMessageAccess={async (peer) => {
            const existing = grantsSent.find((g) => g.ownerUid === peer.uid) || null;
            await requestMessageAccess(peer.uid, profile.uid, existing);
          }}
          onOpenSharedMessages={(grant) => setReadOnlyGrantId(grant.id)}
          onClose={() => setViewedSearchProfile(null)}
          onMessage={(p) => void handleOpenChatWithFriend(p)}
          onStartDirectCall={handleStartDirectCall}
          onReportProfile={async (reason) => {
            await submitModerationReport({
              reporterUid: profile.uid,
              targetUid: viewedSearchProfile.uid,
              category: 'profile',
              contextId: viewedSearchProfile.uid,
              contextSummary: `Profile of ${viewedSearchProfile.displayName}`,
              reason,
            });
          }}
        />
      )}

      {messageAccessOpen && (
        <MessageAccessModal
          currentUser={profile}
          friendsProfiles={friendsProfiles}
          allKnownProfiles={allKnownProfiles}
          grantsReceived={grantsReceived}
          grantsSent={grantsSent}
          onlineUids={socket.onlineUids}
          onOpenSharedMessages={(grant) => {
            setMessageAccessOpen(false);
            setReadOnlyGrantId(grant.id);
          }}
          onClose={() => setMessageAccessOpen(false)}
        />
      )}

      {readOnlyGrantId && (() => {
        const activeGrant = grantsSent.find((g) => g.id === readOnlyGrantId);
        if (!activeGrant) return null;
        return (
          <ReadOnlyMessagesModal
            currentUser={profile}
            grant={activeGrant}
            ownerProfile={allKnownProfiles.get(activeGrant.ownerUid) || null}
            allKnownProfiles={allKnownProfiles}
            onlineUids={socket.onlineUids}
            lastSeenByUid={socket.lastSeenByUid}
            onClose={() => setReadOnlyGrantId(null)}
          />
        );
      })()}

      {coinsOpen && (
        <CoinsModal
          coins={coins}
          isBoosted={profile.isBoosted}
          onBoostProfile={handleBoostProfile}
          onClose={() => setCoinsOpen(false)}
        />
      )}

      {profileOpen && (
        <ProfileModal
          profile={profile}
          email={firebaseUser.email || ''}
          onClose={() => setProfileOpen(false)}
          onUpdated={(updated) => setProfile(updated)}
        />
      )}

      {isAdmin && adminOpen && (
        <AdminConsoleModal
          adminUid={profile.uid}
          adminEmail={firebaseUser.email || ''}
          allKnownProfiles={allKnownProfiles}
          liveOverview={socket.adminOverview}
          wsAdminError={socket.adminError}
          getIdToken={getFirebaseIdToken}
          onSubscribeAdmin={socket.subscribeAdmin}
          onUnsubscribeAdmin={socket.unsubscribeAdmin}
          onOverviewUpdated={socket.setAdminOverview}
          onClose={() => setAdminOpen(false)}
        />
      )}

      <CallPermissionsModal
        open={Boolean(pendingCallPermRequest)}
        mode={
          pendingCallPermRequest
            ? pendingCallPermRequest.kind === 'outgoing'
              ? pendingCallPermRequest.mode
              : pendingCallPermRequest.invite.mode
            : 'audio'
        }
        peerName={
          pendingCallPermRequest
            ? pendingCallPermRequest.kind === 'outgoing'
              ? pendingCallPermRequest.peer.displayName
              : pendingCallPermRequest.invite.fromName
            : ''
        }
        actionLabel={
          pendingCallPermRequest?.kind === 'accept' ? 'Answering call' : 'Starting call'
        }
        initialSnapshot={pendingCallPermRequest?.snapshot || null}
        onClose={() => setPendingCallPermRequest(null)}
        onProceed={(resolvedMode) => {
          const req = pendingCallPermRequest;
          setPendingCallPermRequest(null);
          if (!req) return;
          if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
            setNotifBannerVisible(false);
            void registerWebPushSubscription(getFirebaseIdToken);
          }
          if (req.kind === 'outgoing') {
            startOutgoingCallNow(req.peer, resolvedMode);
          } else {
            acceptIncomingCallNow(req.invite, resolvedMode);
          }
        }}
      />

      <OfflineIndicator />
      {exitConfirmModal}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MainApp />
    </ErrorBoundary>
  );
}
