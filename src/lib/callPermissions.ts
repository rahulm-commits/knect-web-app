import { androidBridge } from './androidBridge';
import { detectRuntimeEnvironment, RuntimeEnvironmentInfo } from './platform';

export type CallPermissionKey = 'microphone' | 'camera' | 'notifications';

export type CallPermissionStatus =
  | 'granted'
  | 'prompt'
  | 'denied'
  | 'permanently-denied'
  | 'unsupported';

export interface CallPermissionsSnapshot {
  microphone: CallPermissionStatus;
  camera: CallPermissionStatus;
  notifications: CallPermissionStatus;
  batteryOptimizationIgnored: boolean;
  runtimeInfo: RuntimeEnvironmentInfo;
}

const DENIED_BEFORE_KEY = 'knect_perm_denied_flags_v1';

function readDeniedBeforeFlags(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(DENIED_BEFORE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

export function markPermissionDeniedOnce(key: CallPermissionKey, denied: boolean): void {
  try {
    const cur = readDeniedBeforeFlags();
    if (denied) {
      cur[key] = true;
    } else {
      delete cur[key];
    }
    localStorage.setItem(DENIED_BEFORE_KEY, JSON.stringify(cur));
  } catch {
    // ignore storage errors
  }
}

async function queryBrowserPermission(name: 'microphone' | 'camera'): Promise<CallPermissionStatus> {
  if (typeof navigator === 'undefined') return 'unsupported';
  if (!navigator.mediaDevices?.getUserMedia) return 'unsupported';
  const deniedBefore = readDeniedBeforeFlags()[name] === true;

  if (navigator.permissions?.query) {
    try {
      const status = await navigator.permissions.query({
        name: name as PermissionName,
      });
      if (status.state === 'granted') {
        markPermissionDeniedOnce(name, false);
        return 'granted';
      }
      if (status.state === 'denied') {
        return deniedBefore ? 'permanently-denied' : 'denied';
      }
      return 'prompt';
    } catch {
      // Safari / Firefox / older WebViews may throw on camera/microphone query
    }
  }

  // Fallback check via enumerateDevices labels (if non-empty labels exist, media perm is granted)
  if (navigator.mediaDevices?.enumerateDevices) {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const targetKind = name === 'microphone' ? 'audioinput' : 'videoinput';
      if (devices.some((d) => d.kind === targetKind && Boolean(d.label))) {
        markPermissionDeniedOnce(name, false);
        return 'granted';
      }
    } catch {
      // ignore
    }
  }

  return deniedBefore ? 'denied' : 'prompt';
}

function queryNotificationPermission(): CallPermissionStatus {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  const perm = Notification.permission;
  if (perm === 'granted') {
    markPermissionDeniedOnce('notifications', false);
    return 'granted';
  }
  if (perm === 'denied') {
    return 'permanently-denied';
  }
  return 'prompt';
}

export async function inspectCallPermissions(): Promise<CallPermissionsSnapshot> {
  const runtimeInfo = detectRuntimeEnvironment();
  const nativeSnap = androidBridge.getPermissionState();

  const [browserMic, browserCam] = await Promise.all([
    queryBrowserPermission('microphone'),
    queryBrowserPermission('camera'),
  ]);
  const browserNotif = queryNotificationPermission();

  if (nativeSnap?.available) {
    const mergeNative = (
      nativeVal: 'granted' | 'denied' | 'prompt',
      webVal: CallPermissionStatus,
      key: CallPermissionKey
    ): CallPermissionStatus => {
      if (nativeVal === 'granted' && (webVal === 'granted' || webVal === 'prompt')) {
        return 'granted';
      }
      if (nativeVal === 'denied' || webVal === 'permanently-denied') {
        return readDeniedBeforeFlags()[key] ? 'permanently-denied' : 'denied';
      }
      if (webVal === 'denied') return 'denied';
      return nativeVal === 'granted' ? webVal : nativeVal;
    };

    return {
      microphone: mergeNative(nativeSnap.microphone, browserMic, 'microphone'),
      camera: mergeNative(nativeSnap.camera, browserCam, 'camera'),
      notifications: nativeSnap.postNotificationsRequired
        ? nativeSnap.notifications === 'granted'
          ? 'granted'
          : readDeniedBeforeFlags().notifications
            ? 'permanently-denied'
            : nativeSnap.notifications
        : browserNotif === 'unsupported'
          ? 'granted'
          : browserNotif,
      batteryOptimizationIgnored: nativeSnap.batteryOptimizationIgnored,
      runtimeInfo,
    };
  }

  return {
    microphone: browserMic,
    camera: browserCam,
    notifications: browserNotif,
    batteryOptimizationIgnored: true,
    runtimeInfo,
  };
}

export function needsCallPermissionPrompt(
  snapshot: CallPermissionsSnapshot,
  mode: 'audio' | 'video'
): boolean {
  if (snapshot.microphone !== 'granted') return true;
  if (mode === 'video' && snapshot.camera !== 'granted') return true;
  if (snapshot.notifications === 'prompt') return true;
  return false;
}

export async function requestMicrophoneAndCameraPermissions(opts: {
  includeCamera: boolean;
}): Promise<{ micGranted: boolean; camGranted: boolean; errorName?: string }> {
  if (androidBridge.isAvailable()) {
    androidBridge.requestCallPermissions(opts.includeCamera);
    await new Promise((r) => setTimeout(r, 350));
  }

  let micGranted = false;
  let camGranted = !opts.includeCamera;
  let errorName: string | undefined;

  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return { micGranted: false, camGranted: false, errorName: 'UnsupportedError' };
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: opts.includeCamera ? { facingMode: { ideal: 'user' } } : false,
    });
    micGranted = stream.getAudioTracks().length > 0;
    camGranted = !opts.includeCamera || stream.getVideoTracks().length > 0;
    stream.getTracks().forEach((t) => t.stop());
    if (micGranted) markPermissionDeniedOnce('microphone', false);
    if (opts.includeCamera && camGranted) markPermissionDeniedOnce('camera', false);
    return { micGranted, camGranted };
  } catch (err) {
    errorName = (err as { name?: string })?.name || 'NotAllowedError';
    if (!opts.includeCamera) {
      markPermissionDeniedOnce('microphone', true);
      return { micGranted: false, camGranted: false, errorName };
    }

    // Retry mic-only if camera failed or was denied separately
    try {
      const audioStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      micGranted = audioStream.getAudioTracks().length > 0;
      audioStream.getTracks().forEach((t) => t.stop());
      if (micGranted) markPermissionDeniedOnce('microphone', false);
      markPermissionDeniedOnce('camera', true);
      return { micGranted, camGranted: false, errorName };
    } catch (audioErr) {
      markPermissionDeniedOnce('microphone', true);
      markPermissionDeniedOnce('camera', true);
      return {
        micGranted: false,
        camGranted: false,
        errorName: (audioErr as { name?: string })?.name || errorName,
      };
    }
  }
}
