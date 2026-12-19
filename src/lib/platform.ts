export type AppRuntimeEnvironment =
  | 'android-native'
  | 'android-twa'
  | 'android-webview'
  | 'pwa-standalone'
  | 'browser';

export type DevicePlatformOs = 'android' | 'ios' | 'desktop';

export interface RuntimeEnvironmentInfo {
  runtime: AppRuntimeEnvironment;
  os: DevicePlatformOs;
  isStandalonePwa: boolean;
  isEmbeddedIframe: boolean;
  hasNativeAndroidBridge: boolean;
  supportsReliableBackgroundCalls: boolean;
  supportsDocumentPip: boolean;
  supportsVideoPip: boolean;
  backgroundLimitationReason: string | null;
}

declare global {
  interface Window {
    KnectAndroidBridge?: {
      startCallService?: (payloadJson: string) => void;
      updateCallService?: (payloadJson: string) => void;
      stopCallService?: (callId: string) => void;
      getPermissionStateJson?: () => string;
      requestCallPermissions?: (includeCamera: boolean) => void;
      openAppSettings?: () => void;
      requestBatteryOptimizationExemption?: () => void;
      isNativeWrapper?: () => boolean;
      getAppVersion?: () => string;
    };
  }
}

export function isNativeAndroidBridgeAvailable(): boolean {
  if (typeof window === 'undefined') return false;
  const bridge = window.KnectAndroidBridge;
  if (!bridge) return false;
  if (typeof bridge.isNativeWrapper === 'function') {
    try {
      return Boolean(bridge.isNativeWrapper());
    } catch {
      return false;
    }
  }
  return typeof bridge.startCallService === 'function';
}

export function detectDeviceOs(): DevicePlatformOs {
  if (typeof navigator === 'undefined') return 'desktop';
  const ua = navigator.userAgent.toLowerCase();
  if (/iphone|ipad|ipod/.test(ua)) return 'ios';
  if (/android/.test(ua)) return 'android';
  return 'desktop';
}

export function detectRuntimeEnvironment(): RuntimeEnvironmentInfo {
  if (typeof window === 'undefined') {
    return {
      runtime: 'browser',
      os: 'desktop',
      isStandalonePwa: false,
      isEmbeddedIframe: false,
      hasNativeAndroidBridge: false,
      supportsReliableBackgroundCalls: true,
      supportsDocumentPip: false,
      supportsVideoPip: false,
      backgroundLimitationReason: null,
    };
  }

  const os = detectDeviceOs();
  const ua = navigator.userAgent.toLowerCase();
  const hasNativeAndroidBridge = isNativeAndroidBridgeAvailable();
  const isTwaReferrer = document.referrer.startsWith('android-app://');
  const isStandalonePwa =
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true ||
    isTwaReferrer;

  // Generic Android WebView heuristic: Chrome Android with "; wv)" or Version/x.x without standalone browser token
  const isAndroidWebView =
    os === 'android' && (/\bwv\b/.test(ua) || (ua.includes('version/') && ua.includes('chrome/')));

  let runtime: AppRuntimeEnvironment = 'browser';
  if (hasNativeAndroidBridge) {
    runtime = 'android-native';
  } else if (isTwaReferrer) {
    runtime = 'android-twa';
  } else if (isAndroidWebView) {
    runtime = 'android-webview';
  } else if (isStandalonePwa) {
    runtime = 'pwa-standalone';
  }

  let isEmbeddedIframe = false;
  try {
    isEmbeddedIframe = window.self !== window.top;
  } catch {
    isEmbeddedIframe = true;
  }

  const supportsDocumentPip = Boolean(
    (window as unknown as { documentPictureInPicture?: { requestWindow?: unknown } })
      .documentPictureInPicture?.requestWindow
  );
  const supportsVideoPip =
    typeof document !== 'undefined' && Boolean(document.pictureInPictureEnabled);

  let supportsReliableBackgroundCalls = true;
  let backgroundLimitationReason: string | null = null;

  if (runtime === 'android-native') {
    supportsReliableBackgroundCalls = true;
    backgroundLimitationReason = null;
  } else if (os === 'android') {
    supportsReliableBackgroundCalls = false;
    backgroundLimitationReason =
      'Android browsers and installed PWAs do not run an OS Foreground Service on their own, so Android may suspend background microphone capture or timers during extended screen lock or app switching. The Knect Android wrapper app provides a full Foreground Service.';
  } else if (os === 'ios') {
    supportsReliableBackgroundCalls = false;
    backgroundLimitationReason =
      'iOS Safari/PWAs allow brief WebRTC audio via active media focus, but iOS can suspend web audio capture if the screen remains locked or backgrounded without a native CallKit layer.';
  }

  return {
    runtime,
    os,
    isStandalonePwa,
    isEmbeddedIframe,
    hasNativeAndroidBridge,
    supportsReliableBackgroundCalls,
    supportsDocumentPip,
    supportsVideoPip,
    backgroundLimitationReason,
  };
}
