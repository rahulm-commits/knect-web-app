import { isNativeAndroidBridgeAvailable } from './platform';

export type NativeCallNotificationAction = 'return' | 'mute' | 'unmute' | 'end';

export interface NativeCallServicePayload {
  callId: string;
  peerName: string;
  mode: 'video' | 'audio';
  statusLabel: string;
  muted: boolean;
  connectedAtMs: number;
}

export interface NativePermissionSnapshot {
  available: boolean;
  microphone: 'granted' | 'denied' | 'prompt';
  camera: 'granted' | 'denied' | 'prompt';
  notifications: 'granted' | 'denied' | 'prompt';
  batteryOptimizationIgnored: boolean;
  postNotificationsRequired: boolean;
}

export type NativeCallActionListener = (payload: {
  callId: string;
  action: NativeCallNotificationAction;
}) => void;

export type NativePermissionChangeListener = (snapshot: NativePermissionSnapshot) => void;

export const androidBridge = {
  isAvailable(): boolean {
    return isNativeAndroidBridgeAvailable();
  },

  startCallForegroundService(payload: NativeCallServicePayload): boolean {
    if (!isNativeAndroidBridgeAvailable()) return false;
    try {
      window.KnectAndroidBridge?.startCallService?.(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  },

  updateCallForegroundService(payload: NativeCallServicePayload): boolean {
    if (!isNativeAndroidBridgeAvailable()) return false;
    try {
      window.KnectAndroidBridge?.updateCallService?.(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  },

  stopCallForegroundService(callId: string): boolean {
    if (!isNativeAndroidBridgeAvailable()) return false;
    try {
      window.KnectAndroidBridge?.stopCallService?.(callId);
      return true;
    } catch {
      return false;
    }
  },

  getPermissionState(): NativePermissionSnapshot | null {
    if (!isNativeAndroidBridgeAvailable()) return null;
    try {
      const raw = window.KnectAndroidBridge?.getPermissionStateJson?.();
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<NativePermissionSnapshot>;
      return {
        available: true,
        microphone: parsed.microphone || 'prompt',
        camera: parsed.camera || 'prompt',
        notifications: parsed.notifications || 'prompt',
        batteryOptimizationIgnored: Boolean(parsed.batteryOptimizationIgnored),
        postNotificationsRequired: Boolean(parsed.postNotificationsRequired),
      };
    } catch {
      return null;
    }
  },

  requestCallPermissions(includeCamera: boolean): boolean {
    if (!isNativeAndroidBridgeAvailable()) return false;
    try {
      window.KnectAndroidBridge?.requestCallPermissions?.(includeCamera);
      return true;
    } catch {
      return false;
    }
  },

  openAppSettings(): boolean {
    if (!isNativeAndroidBridgeAvailable()) return false;
    try {
      window.KnectAndroidBridge?.openAppSettings?.();
      return true;
    } catch {
      return false;
    }
  },

  requestIgnoreBatteryOptimizations(): boolean {
    if (!isNativeAndroidBridgeAvailable()) return false;
    try {
      window.KnectAndroidBridge?.requestBatteryOptimizationExemption?.();
      return true;
    } catch {
      return false;
    }
  },

  subscribeCallActions(listener: NativeCallActionListener): () => void {
    if (typeof window === 'undefined') return () => {};
    const handler = (ev: Event) => {
      const detail = (ev as CustomEvent<{ callId?: string; action?: string }>).detail;
      if (!detail?.action) return;
      const act = detail.action as NativeCallNotificationAction;
      if (act === 'return' || act === 'mute' || act === 'unmute' || act === 'end') {
        listener({ callId: String(detail.callId || ''), action: act });
      }
    };
    window.addEventListener('knect:native-call-action', handler);
    return () => window.removeEventListener('knect:native-call-action', handler);
  },

  subscribePermissionChanges(listener: NativePermissionChangeListener): () => void {
    if (typeof window === 'undefined') return () => {};
    const handler = (ev: Event) => {
      const detail = (ev as CustomEvent<NativePermissionSnapshot>).detail;
      if (detail) listener(detail);
    };
    window.addEventListener('knect:native-permissions-updated', handler);
    return () => window.removeEventListener('knect:native-permissions-updated', handler);
  },
};
