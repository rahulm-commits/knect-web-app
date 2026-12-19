/**
 * Background Web Audio / MediaSession Keepalive & Wake Lock manager.
 *
 * Keeps browser & mobile Chromium audio focus active while a call is running so:
 * - Minimizing/switching tabs or locking the screen preserves audio priority longer
 * - OS Lock Screen / Media Notification exposes Mute & Hangup controls via MediaSession
 * - Screen Wake Lock stays active during active video calls and auto-reacquires on return
 */

let silentWavUrl: string | null = null;
let keepaliveAudioEl: HTMLAudioElement | null = null;
let activeWakeLock: { release: () => Promise<void>; addEventListener?: (t: string, cb: () => void) => void } | null =
  null;
let wakeLockNeeded = false;
let wakeLockVisibilityBound = false;

function buildSilentWavBlobUrl(): string {
  if (silentWavUrl) return silentWavUrl;
  // 1-second 8kHz mono PCM silence WAV (valid RIFF header + zeroed samples)
  const sampleRate = 8000;
  const numSamples = sampleRate;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) {
      view.setUint8(offset + i, s.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  const blob = new Blob([buffer], { type: 'audio/wav' });
  silentWavUrl = URL.createObjectURL(blob);
  return silentWavUrl;
}

export function startBackgroundAudioKeepalive(): void {
  if (typeof document === 'undefined') return;
  try {
    if (!keepaliveAudioEl) {
      const audio = document.createElement('audio');
      audio.src = buildSilentWavBlobUrl();
      audio.loop = true;
      audio.volume = 0.01;
      audio.muted = false;
      audio.setAttribute('playsinline', '');
      audio.className = 'sr-only w-0 h-0 opacity-0 pointer-events-none fixed bottom-0 left-0';
      document.body.appendChild(audio);
      keepaliveAudioEl = audio;
    }
    if (keepaliveAudioEl.paused) {
      void keepaliveAudioEl.play().catch(() => {});
    }
  } catch {
    // Ignore autoplay blocks prior to interaction; caller retries on interaction/foreground
  }
}

export function stopBackgroundAudioKeepalive(): void {
  if (!keepaliveAudioEl) return;
  try {
    keepaliveAudioEl.pause();
    keepaliveAudioEl.src = '';
    keepaliveAudioEl.remove();
  } catch {
    // ignore
  }
  keepaliveAudioEl = null;
}

async function acquireScreenWakeLock(): Promise<void> {
  if (typeof navigator === 'undefined' || typeof document === 'undefined') return;
  if (!wakeLockNeeded || document.visibilityState !== 'visible') return;
  const wl = (
    navigator as Navigator & {
      wakeLock?: {
        request: (type: 'screen') => Promise<{
          release: () => Promise<void>;
          addEventListener?: (t: string, cb: () => void) => void;
        }>;
      };
    }
  ).wakeLock;
  if (!wl?.request) return;
  if (activeWakeLock) return;
  try {
    const sentinel = await wl.request('screen');
    if (!wakeLockNeeded) {
      void sentinel.release().catch(() => {});
      return;
    }
    activeWakeLock = sentinel;
    sentinel.addEventListener?.('release', () => {
      if (activeWakeLock === sentinel) {
        activeWakeLock = null;
      }
    });
  } catch {
    // Wake Lock denied or battery saver active
  }
}

function handleWakeLockVisibility(): void {
  if (document.visibilityState === 'visible' && wakeLockNeeded) {
    void acquireScreenWakeLock();
  }
}

export function setCallScreenWakeLock(enabled: boolean): void {
  wakeLockNeeded = enabled;
  if (typeof document !== 'undefined' && !wakeLockVisibilityBound) {
    wakeLockVisibilityBound = true;
    document.addEventListener('visibilitychange', handleWakeLockVisibility);
  }
  if (enabled) {
    void acquireScreenWakeLock();
  } else if (activeWakeLock) {
    const toRelease = activeWakeLock;
    activeWakeLock = null;
    void toRelease.release().catch(() => {});
  }
}

export function bindCallMediaSessionControls(handlers: {
  active: boolean;
  onToggleMute?: () => void;
  onHangup?: () => void;
  onKeepPlaying?: () => void;
}): void {
  if (
    typeof navigator === 'undefined' ||
    !('mediaSession' in navigator) ||
    typeof navigator.mediaSession.setActionHandler !== 'function'
  ) {
    return;
  }

  const ms = navigator.mediaSession as MediaSession & {
    setActionHandler: (action: string, handler: (() => void) | null) => void;
    setMicrophoneActive?: (active: boolean) => Promise<void> | void;
  };

  const setSafe = (action: string, fn: (() => void) | null) => {
    try {
      ms.setActionHandler(action, fn);
    } catch {
      // Action not supported on this browser version
    }
  };

  if (!handlers.active) {
    setSafe('togglemicrophone', null);
    setSafe('hangup', null);
    setSafe('play', null);
    setSafe('pause', null);
    return;
  }

  setSafe('togglemicrophone', () => handlers.onToggleMute?.());
  setSafe('hangup', () => handlers.onHangup?.());
  setSafe('play', () => {
    startBackgroundAudioKeepalive();
    handlers.onKeepPlaying?.();
  });
  setSafe('pause', () => {
    handlers.onToggleMute?.();
  });
}

export function updateMediaSessionMicState(micOn: boolean): void {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
  try {
    const ms = navigator.mediaSession as MediaSession & {
      setMicrophoneActive?: (active: boolean) => Promise<void> | void;
    };
    if (typeof ms.setMicrophoneActive === 'function') {
      void Promise.resolve(ms.setMicrophoneActive(micOn)).catch(() => {});
    }
  } catch {
    // Ignore unsupported Chrome/Safari API
  }
}
