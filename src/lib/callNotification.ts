import { androidBridge } from './androidBridge';

let activeNotification: Notification | null = null;
let incomingNotification: Notification | null = null;

let ringCtx: AudioContext | null = null;
let ringTimer: ReturnType<typeof setInterval> | null = null;
let ringKindActive: 'incoming' | 'outgoing' | null = null;
const activeNodes = new Set<{ stop: () => void; disconnect: () => void }>();
let unlockListenerAttached = false;

let globalAudioUnlockAttached = false;
let chimeAudioUri: string | null = null;

function isNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

function getRingAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!ringCtx || ringCtx.state === 'closed') {
    try {
      ringCtx = new Ctor();
    } catch {
      return null;
    }
  }
  return ringCtx;
}

function getChimeWavDataUri(): string | null {
  if (chimeAudioUri) return chimeAudioUri;
  if (typeof window === 'undefined' || typeof btoa === 'undefined') return null;
  try {
    const sampleRate = 22050;
    const durationSec = 0.28;
    const totalSamples = Math.floor(sampleRate * durationSec);
    const buffer = new ArrayBuffer(44 + totalSamples * 2);
    const view = new DataView(buffer);
    const writeStr = (offset: number, s: string) => {
      for (let i = 0; i < s.length; i += 1) {
        view.setUint8(offset + i, s.charCodeAt(i));
      }
    };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + totalSamples * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, totalSamples * 2, true);

    for (let i = 0; i < totalSamples; i += 1) {
      const t = i / sampleRate;
      let sample = 0;
      if (t < 0.11) {
        const env = Math.min(1, t / 0.015) * Math.exp(-16 * t);
        sample = Math.sin(2 * Math.PI * 880 * t) * env * 0.45;
      } else {
        const dt = t - 0.1;
        const env = Math.min(1, dt / 0.015) * Math.exp(-14 * dt);
        sample = Math.sin(2 * Math.PI * 1174.66 * dt) * env * 0.5;
      }
      const pcm = Math.max(-1, Math.min(1, sample));
      view.setInt16(44 + i * 2, Math.round(pcm * 32767), true);
    }

    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) {
      binary += String.fromCharCode(bytes[i]);
    }
    chimeAudioUri = `data:audio/wav;base64,${btoa(binary)}`;
    return chimeAudioUri;
  } catch {
    return null;
  }
}

function playChimeAudioElementFallback(): void {
  try {
    const uri = getChimeWavDataUri();
    if (!uri) return;
    const audio = new Audio(uri);
    audio.volume = 0.7;
    void audio.play().catch(() => {});
  } catch {
    // ignore autoplay restriction
  }
}

export function unlockCallRingAudio(): void {
  const ctx = getRingAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
}

export function ensureNotificationAudioUnlocked(): void {
  if (typeof window === 'undefined' || globalAudioUnlockAttached) return;
  globalAudioUnlockAttached = true;
  const unlock = () => {
    unlockCallRingAudio();
    if (ringCtx?.state === 'running') {
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('touchstart', unlock, true);
      window.removeEventListener('keydown', unlock, true);
    }
  };
  window.addEventListener('pointerdown', unlock, true);
  window.addEventListener('touchstart', unlock, true);
  window.addEventListener('keydown', unlock, true);
}

export function sanitizeNotificationPreview(raw: string): string {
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

function scheduleTone(
  ctx: AudioContext,
  freq: number,
  startOffsetSec: number,
  durationSec: number,
  peakGain: number,
  type: OscillatorType = 'sine'
) {
  const now = ctx.currentTime + startOffsetSec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(peakGain, now + 0.025);
  gain.gain.setValueAtTime(peakGain, Math.max(now + 0.03, now + durationSec - 0.05));
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + durationSec + 0.02);

  activeNodes.add(osc);
  osc.onended = () => {
    activeNodes.delete(osc);
    try {
      osc.disconnect();
      gain.disconnect();
    } catch {
      // ignore
    }
  };
}

function playIncomingCycle() {
  const ctx = getRingAudioContext();
  if (ctx) {
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    if (ctx.state === 'running') {
      // Crisp melodic two-burst incoming phone ring
      const notes = [659.25, 830.61, 987.77, 1318.5];
      notes.forEach((f, idx) => {
        scheduleTone(ctx, f, idx * 0.09, 0.22, 0.09, 'sine');
      });
      notes.forEach((f, idx) => {
        scheduleTone(ctx, f, 0.68 + idx * 0.09, 0.24, 0.085, 'sine');
      });
    }
  }
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate([380, 180, 380]);
    } catch {
      // ignore restricted vibrate
    }
  }
}

function playOutgoingCycle() {
  const ctx = getRingAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
  if (ctx.state === 'running') {
    // Classic soft dual-tone ringback
    scheduleTone(ctx, 440, 0, 1.05, 0.032, 'sine');
    scheduleTone(ctx, 480, 0, 1.05, 0.032, 'sine');
  }
}

function detachUnlockListeners() {
  if (!unlockListenerAttached || typeof window === 'undefined') return;
  unlockListenerAttached = false;
  window.removeEventListener('pointerdown', handleUserUnlock, true);
  window.removeEventListener('keydown', handleUserUnlock, true);
}

function handleUserUnlock() {
  unlockCallRingAudio();
  if (ringKindActive === 'incoming') {
    playIncomingCycle();
  } else if (ringKindActive === 'outgoing') {
    playOutgoingCycle();
  }
  if (ringCtx?.state === 'running') {
    detachUnlockListeners();
  }
}

export function startCallRingtone(kind: 'incoming' | 'outgoing'): void {
  stopCallRingtone();
  ringKindActive = kind;
  unlockCallRingAudio();

  if (typeof window !== 'undefined' && ringCtx?.state !== 'running' && !unlockListenerAttached) {
    unlockListenerAttached = true;
    window.addEventListener('pointerdown', handleUserUnlock, true);
    window.addEventListener('keydown', handleUserUnlock, true);
  }

  if (kind === 'incoming') {
    playIncomingCycle();
    ringTimer = setInterval(playIncomingCycle, 2450);
  } else {
    playOutgoingCycle();
    ringTimer = setInterval(playOutgoingCycle, 3400);
  }
}

export function stopCallRingtone(): void {
  ringKindActive = null;
  detachUnlockListeners();
  if (ringTimer) {
    clearInterval(ringTimer);
    ringTimer = null;
  }
  for (const node of Array.from(activeNodes)) {
    try {
      node.stop();
      node.disconnect();
    } catch {
      // ignore
    }
  }
  activeNodes.clear();
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate(0);
    } catch {
      // ignore
    }
  }
}

export function playCallEndedTone(): void {
  const ctx = getRingAudioContext();
  if (!ctx) return;
  const playNotes = () => {
    if (ctx.state !== 'running') return;
    // Soft descending two-note disconnect chime
    scheduleTone(ctx, 587.33, 0, 0.13, 0.065, 'sine');
    scheduleTone(ctx, 392.0, 0.12, 0.2, 0.06, 'sine');
  };
  if (ctx.state === 'suspended') {
    void ctx.resume().then(playNotes).catch(() => {});
  } else {
    playNotes();
  }
}

export async function requestCallNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (!isNotificationSupported()) return 'unsupported';
  try {
    if (Notification.permission === 'default') {
      return await Notification.requestPermission();
    }
    return Notification.permission;
  } catch {
    return 'denied';
  }
}

export function syncCallMediaSession(opts: {
  active: boolean;
  peerName: string;
  peerPhoto?: string;
  mode: 'video' | 'audio';
}): void {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
  try {
    if (!opts.active) {
      navigator.mediaSession.metadata = null;
      navigator.mediaSession.playbackState = 'none';
      return;
    }

    const artwork: MediaImage[] = opts.peerPhoto
      ? [{ src: opts.peerPhoto, sizes: '256x256', type: 'image/jpeg' }]
      : [{ src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' }];

    if (typeof MediaMetadata !== 'undefined') {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: `${opts.peerName}`,
        artist: opts.mode === 'video' ? 'Knect Video Call' : 'Knect Voice Call',
        album: 'Active Call',
        artwork,
      });
    }
    navigator.mediaSession.playbackState = 'playing';
  } catch {
    // Ignore unsupported MediaSession implementations
  }
}

export function playMessageNotificationChime(): void {
  const ctx = getRingAudioContext();
  if (!ctx) {
    playChimeAudioElementFallback();
    return;
  }
  const playNotes = () => {
    if (ctx.state !== 'running') {
      playChimeAudioElementFallback();
      return;
    }
    scheduleTone(ctx, 880, 0, 0.1, 0.13, 'sine');
    scheduleTone(ctx, 1174.66, 0.085, 0.18, 0.14, 'sine');
  };
  if (ctx.state === 'suspended') {
    void ctx
      .resume()
      .then(playNotes)
      .catch(() => {
        playChimeAudioElementFallback();
      });
  } else {
    playNotes();
  }
}

function resolveNotificationIcon(photoUrl?: string): string {
  if (photoUrl && (photoUrl.startsWith('https://') || photoUrl.startsWith('/')) && photoUrl.length < 400) {
    return photoUrl;
  }
  return '/pwa-192x192.png';
}

export async function showIncomingCallNotification(opts: {
  callId?: string;
  calleeUid?: string;
  callerUid?: string;
  peerName: string;
  peerPhoto?: string;
  mode: 'video' | 'audio';
  onOpen: () => void;
}): Promise<void> {
  if (!isNotificationSupported()) return;
  if (Notification.permission !== 'granted') return;

  const title = opts.peerName;
  const body = `Incoming ${opts.mode === 'video' ? 'video' : 'voice'} call · Tap to answer`;
  const tag = opts.callId ? `knect-call-${opts.callId}` : 'knect-incoming-call';
  const icon = resolveNotificationIcon(opts.peerPhoto);

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg?.active) {
        const swOptions: NotificationOptions & {
          renotify?: boolean;
          vibrate?: number[];
          actions?: Array<{ action: string; title: string }>;
        } = {
          body,
          icon,
          badge: '/pwa-192x192.png',
          tag,
          renotify: true,
          requireInteraction: true,
          silent: false,
          vibrate: [400, 180, 400, 180, 400],
          data: {
            kind: 'call',
            callId: opts.callId || '',
            calleeUid: opts.calleeUid || '',
            callerUid: opts.callerUid || '',
            mode: opts.mode,
            url: opts.callId
              ? `/?call=${encodeURIComponent(opts.callId)}&callAction=open`
              : '/',
          },
          actions: opts.callId
            ? [
                { action: 'answer', title: 'Answer' },
                { action: 'decline', title: 'Decline' },
              ]
            : [],
        };
        await reg.showNotification(title, swOptions);
        return;
      }
    }
  } catch {
    // Fall back to standard Notification constructor
  }

  try {
    const n = new Notification(title, {
      body,
      icon,
      badge: '/pwa-192x192.png',
      tag,
      requireInteraction: true,
      silent: false,
    });
    n.onclick = () => {
      try {
        window.focus();
      } catch {
        // ignore focus restriction
      }
      opts.onOpen();
      n.close();
    };
    incomingNotification = n;
  } catch {
    // Ignore notification restrictions
  }
}

export async function clearIncomingCallNotification(callId?: string): Promise<void> {
  try {
    incomingNotification?.close();
  } catch {
    // ignore
  }
  incomingNotification = null;

  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        const list = await reg.getNotifications();
        list.forEach((n) => {
          if (
            n.tag === 'knect-incoming-call' ||
            (callId && n.tag === `knect-call-${callId}`) ||
            (!callId && n.tag.startsWith('knect-call-'))
          ) {
            n.close();
          }
        });
      }
    }
  } catch {
    // ignore
  }
}

export async function showMessageNotification(opts: {
  senderName: string;
  senderPhoto?: string;
  previewText: string;
  conversationId: string;
  onOpen: () => void;
}): Promise<void> {
  if (!isNotificationSupported()) return;
  if (Notification.permission !== 'granted') return;

  const title = opts.senderName || 'New message';
  const body = sanitizeNotificationPreview(opts.previewText || 'Sent a message');
  const tag = `knect-chat-${opts.conversationId}`;
  const icon = resolveNotificationIcon(opts.senderPhoto);

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg?.active) {
        const swOptions: NotificationOptions & {
          renotify?: boolean;
          vibrate?: number[];
        } = {
          body,
          icon,
          badge: '/pwa-192x192.png',
          tag,
          renotify: true,
          silent: false,
          vibrate: [180, 90, 180],
          data: {
            kind: 'message',
            conversationId: opts.conversationId,
            url: `/?chat=${encodeURIComponent(opts.conversationId)}`,
          },
        };
        await reg.showNotification(title, swOptions);
        return;
      }
    }
  } catch {
    // Fall back to Notification constructor
  }

  try {
    const n = new Notification(title, {
      body,
      icon,
      badge: '/pwa-192x192.png',
      tag,
      silent: false,
    });
    n.onclick = () => {
      try {
        window.focus();
      } catch {
        // ignore focus restriction
      }
      opts.onOpen();
      n.close();
    };
  } catch {
    // Ignore notification restrictions
  }
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function registerWebPushSubscription(
  getIdToken: () => Promise<string | null>
): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    !('Notification' in window) ||
    Notification.permission !== 'granted' ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window)
  ) {
    return false;
  }

  try {
    const token = await getIdToken();
    if (!token) return false;

    const keyRes = await fetch('/api/push/vapid-public-key');
    if (!keyRes.ok) return false;
    const keyData = (await keyRes.json()) as { publicKey?: string };
    const publicKey = String(keyData.publicKey || '').trim();
    if (!publicKey) return false;

    const reg = await navigator.serviceWorker.ready;
    const expectedKey = urlBase64ToUint8Array(publicKey);
    let sub = await reg.pushManager.getSubscription();

    if (sub?.options?.applicationServerKey) {
      const existing = new Uint8Array(sub.options.applicationServerKey);
      const matches =
        existing.length === expectedKey.length &&
        existing.every((b, idx) => b === expectedKey[idx]);
      if (!matches) {
        await sub.unsubscribe().catch(() => {});
        sub = null;
      }
    }

    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: expectedKey as unknown as BufferSource,
      });
    }

    const res = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ subscription: sub.toJSON() }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function notifyRecipientMessagePush(opts: {
  getIdToken: () => Promise<string | null>;
  toUid: string;
  conversationId: string;
  previewText: string;
  senderName: string;
  senderPhoto?: string;
}): Promise<void> {
  try {
    const token = await opts.getIdToken();
    if (!token) return;
    await fetch('/api/notify/message', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        toUid: opts.toUid,
        conversationId: opts.conversationId,
        previewText: sanitizeNotificationPreview(opts.previewText),
        senderName: opts.senderName,
        senderPhoto: opts.senderPhoto || '',
      }),
    });
  } catch {
    // Ignore transient push dispatch errors
  }
}

export interface ActiveCallLookupResult {
  callId: string;
  callerUid: string;
  callerName: string;
  callerPhoto: string;
  calleeUid: string;
  calleeName: string;
  calleePhoto: string;
  mode: 'video' | 'audio';
  status: 'ringing' | 'active';
  startedAt?: number;
  acceptedAt?: number | null;
}

export async function fetchActiveCallById(
  callId: string,
  getIdToken: () => Promise<string | null>
): Promise<ActiveCallLookupResult | null> {
  if (!callId) return null;
  try {
    const token = await getIdToken();
    if (!token) return null;
    const res = await fetch(`/api/calls/${encodeURIComponent(callId)}`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { call?: ActiveCallLookupResult };
    return data.call || null;
  } catch {
    return null;
  }
}

let nativeServiceActiveCallId: string | null = null;
let lastWebNotifUpdateAt = 0;
let lastWebNotifMuted: boolean | null = null;

export async function showOngoingCallNotification(opts: {
  callId?: string;
  peerName: string;
  peerPhoto?: string;
  mode: 'video' | 'audio';
  statusLabel: string;
  muted?: boolean;
  connectedAtMs?: number | null;
  onRestore: () => void;
}): Promise<void> {
  const callId = opts.callId || 'active';
  const muted = Boolean(opts.muted);
  const connectedAtMs = opts.connectedAtMs || Date.now();

  if (androidBridge.isAvailable()) {
    const payload = {
      callId,
      peerName: opts.peerName,
      mode: opts.mode,
      statusLabel: opts.statusLabel,
      muted,
      connectedAtMs,
    };
    if (nativeServiceActiveCallId !== callId) {
      nativeServiceActiveCallId = callId;
      androidBridge.startCallForegroundService(payload);
    } else {
      androidBridge.updateCallForegroundService(payload);
    }
    return;
  }

  if (!isNotificationSupported()) return;
  if (Notification.permission !== 'granted') return;

  // Throttle browser ongoing notification re-renders to avoid notification-shade churn,
  // while updating immediately on mute state changes or initial display.
  const now = Date.now();
  if (lastWebNotifMuted === muted && now - lastWebNotifUpdateAt < 8000) {
    return;
  }
  lastWebNotifUpdateAt = now;
  lastWebNotifMuted = muted;

  const title = `${opts.mode === 'video' ? 'Video' : 'Voice'} call · ${opts.peerName}`;
  const body = `${opts.statusLabel}${muted ? ' · Muted' : ''} · Tap to return`;
  const tag = 'knect-active-call';
  const icon = resolveNotificationIcon(opts.peerPhoto);

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg?.active) {
        const swOptions: NotificationOptions & {
          requireInteraction?: boolean;
          actions?: Array<{ action: string; title: string }>;
        } = {
          body,
          icon,
          badge: '/pwa-192x192.png',
          tag,
          silent: true,
          requireInteraction: true,
          data: {
            kind: 'call',
            callId: opts.callId || '',
            url: opts.callId
              ? `/?call=${encodeURIComponent(opts.callId)}&callAction=open`
              : '/',
          },
          actions: [
            { action: 'return', title: 'Return' },
            { action: muted ? 'unmute' : 'mute', title: muted ? 'Unmute' : 'Mute' },
            { action: 'end', title: 'End call' },
          ],
        };
        await reg.showNotification(title, swOptions);
        return;
      }
    }
  } catch {
    // Fall back to Notification constructor
  }

  try {
    const n = new Notification(title, {
      body,
      icon,
      badge: '/pwa-192x192.png',
      tag,
      silent: true,
      requireInteraction: true,
    });
    n.onclick = () => {
      try {
        window.focus();
      } catch {
        // ignore focus restriction
      }
      opts.onRestore();
      n.close();
    };
    activeNotification = n;
  } catch {
    // Ignore notification restrictions inside embedded iframes
  }
}

export async function clearOngoingCallNotification(callId?: string): Promise<void> {
  lastWebNotifUpdateAt = 0;
  lastWebNotifMuted = null;

  if (nativeServiceActiveCallId) {
    const stopId = callId || nativeServiceActiveCallId;
    nativeServiceActiveCallId = null;
    androidBridge.stopCallForegroundService(stopId);
  }

  try {
    activeNotification?.close();
  } catch {
    // ignore
  }
  activeNotification = null;

  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        const list = await reg.getNotifications({ tag: 'knect-active-call' });
        list.forEach((n) => n.close());
      }
    }
  } catch {
    // ignore
  }
}
