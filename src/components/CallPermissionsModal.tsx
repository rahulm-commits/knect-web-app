import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Camera,
  Check,
  Mic,
  Phone,
  Settings,
  ShieldCheck,
  X,
} from 'lucide-react';
import { androidBridge } from '../lib/androidBridge';
import {
  CallPermissionsSnapshot,
  CallPermissionStatus,
  inspectCallPermissions,
  markPermissionDeniedOnce,
  requestMicrophoneAndCameraPermissions,
} from '../lib/callPermissions';
import { requestCallNotificationPermission } from '../lib/callNotification';

interface CallPermissionsModalProps {
  open: boolean;
  mode: 'audio' | 'video';
  peerName: string;
  actionLabel: string;
  initialSnapshot: CallPermissionsSnapshot | null;
  onClose: () => void;
  onProceed: (resolvedMode: 'audio' | 'video') => void;
}

function statusBadge(status: CallPermissionStatus) {
  if (status === 'granted') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-[11px] font-semibold text-emerald-300">
        <Check className="w-3 h-3" />
        Allowed
      </span>
    );
  }
  if (status === 'permanently-denied' || status === 'denied') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-500/15 border border-rose-400/30 text-[11px] font-semibold text-rose-300">
        Blocked
      </span>
    );
  }
  if (status === 'unsupported') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-700/40 border border-white/10 text-[11px] font-semibold text-zinc-400">
        Unavailable
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/30 text-[11px] font-semibold text-amber-300">
      Required
    </span>
  );
}

export const CallPermissionsModal: React.FC<CallPermissionsModalProps> = ({
  open,
  mode,
  peerName,
  actionLabel,
  initialSnapshot,
  onClose,
  onProceed,
}) => {
  const [snapshot, setSnapshot] = useState<CallPermissionsSnapshot | null>(initialSnapshot);
  const [requesting, setRequesting] = useState(false);
  const [errorNote, setErrorNote] = useState<string | null>(null);

  useEffect(() => {
    setSnapshot(initialSnapshot);
    setErrorNote(null);
  }, [initialSnapshot, open]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const refresh = () => {
      void inspectCallPermissions().then((next) => {
        if (active) setSnapshot(next);
      });
    };
    refresh();
    const unsubNative = androidBridge.subscribePermissionChanges(refresh);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active = false;
      unsubNative();
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [open]);

  if (!open || !snapshot) return null;

  const isVideo = mode === 'video';
  const micBlocked =
    snapshot.microphone === 'denied' || snapshot.microphone === 'permanently-denied';
  const camBlocked =
    isVideo && (snapshot.camera === 'denied' || snapshot.camera === 'permanently-denied');
  const notifBlocked =
    snapshot.notifications === 'denied' || snapshot.notifications === 'permanently-denied';
  const anyPermanentlyBlocked =
    snapshot.microphone === 'permanently-denied' ||
    (isVideo && snapshot.camera === 'permanently-denied');
  const hasAnyBlocked = micBlocked || camBlocked || notifBlocked;

  const canStartAudioOnly = isVideo && snapshot.microphone === 'granted' && snapshot.camera !== 'granted';
  const allRequiredReady =
    snapshot.microphone === 'granted' &&
    (!isVideo || snapshot.camera === 'granted') &&
    snapshot.notifications !== 'prompt';

  const handleGrantAndContinue = async () => {
    setRequesting(true);
    setErrorNote(null);
    try {
      // Only request notifications if still in prompt state
      if (snapshot.notifications === 'prompt') {
        const res = await requestCallNotificationPermission();
        if (res === 'denied') {
          markPermissionDeniedOnce('notifications', true);
        }
      }

      // Only request microphone/camera if at least one required media perm is not granted
      let micOk = snapshot.microphone === 'granted';
      let camOk = !isVideo || snapshot.camera === 'granted';
      if (!micOk || !camOk) {
        const mediaRes = await requestMicrophoneAndCameraPermissions({
          includeCamera: isVideo && !camOk,
        });
        micOk = micOk || mediaRes.micGranted;
        if (isVideo) {
          camOk = camOk || mediaRes.camGranted;
        }
      }

      const fresh = await inspectCallPermissions();
      setSnapshot(fresh);

      if (fresh.microphone === 'granted' && (!isVideo || fresh.camera === 'granted')) {
        onProceed(mode);
        return;
      }

      if (isVideo && fresh.microphone === 'granted' && fresh.camera !== 'granted') {
        setErrorNote(
          'Camera access was not granted. You can enable Camera in settings or continue with Audio Only.'
        );
        return;
      }

      if (fresh.microphone !== 'granted') {
        setErrorNote(
          fresh.runtimeInfo.hasNativeAndroidBridge
            ? 'Microphone access is blocked. Tap "Open Android Settings" below to enable Microphone.'
            : 'Microphone access is blocked by your browser. Enable Microphone for this site to place the call.'
        );
      }
    } finally {
      setRequesting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[110] bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="call-permissions-title"
        onClick={(e) => e.stopPropagation()}
        className="max-w-md w-full bg-[#13151C] border border-white/15 rounded-3xl p-5 sm:p-6 space-y-4 shadow-2xl text-zinc-100"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-violet-600/20 border border-violet-400/30 flex items-center justify-center text-violet-300 shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 id="call-permissions-title" className="font-display text-lg font-bold text-white truncate">
                Call Permissions Needed
              </h3>
              <p className="text-xs text-zinc-400 truncate">
                {actionLabel} with {peerName}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close permissions dialog"
            className="w-9 h-9 rounded-full bg-[#1D202A] hover:bg-[#272C3A] text-zinc-300 flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-zinc-300 leading-relaxed">
          To keep your {isVideo ? 'video & audio' : 'audio'} call clear and active even if you minimize
          or lock your screen, Knect uses these permissions:
        </p>

        <div className="space-y-2.5">
          <div className="p-3 rounded-2xl bg-[#1A1D26] border border-white/10 flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <Mic className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-white">Microphone Access</p>
                <p className="text-[11px] text-zinc-400 leading-snug">
                  Transmits your voice clearly during calls, including while backgrounded.
                </p>
              </div>
            </div>
            {statusBadge(snapshot.microphone)}
          </div>

          {isVideo && (
            <div className="p-3 rounded-2xl bg-[#1A1D26] border border-white/10 flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <Camera className="w-4 h-4 text-sky-400 mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-white">Camera Access</p>
                  <p className="text-[11px] text-zinc-400 leading-snug">
                    Shares your front or rear camera feed during video calls.
                  </p>
                </div>
              </div>
              {statusBadge(snapshot.camera)}
            </div>
          )}

          <div className="p-3 rounded-2xl bg-[#1A1D26] border border-white/10 flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <Bell className="w-4 h-4 text-violet-400 mt-0.5 shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-white">
                  {snapshot.runtimeInfo.hasNativeAndroidBridge
                    ? 'Ongoing Call Service & Notifications'
                    : 'Call Notifications'}
                </p>
                <p className="text-[11px] text-zinc-400 leading-snug">
                  Shows ongoing call timer with Mute, Return, and End buttons when minimized.
                </p>
              </div>
            </div>
            {statusBadge(snapshot.notifications)}
          </div>
        </div>

        {snapshot.runtimeInfo.backgroundLimitationReason && (
          <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-400/25 text-[11px] text-amber-200 leading-relaxed flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
            <span>{snapshot.runtimeInfo.backgroundLimitationReason}</span>
          </div>
        )}

        {(hasAnyBlocked || anyPermanentlyBlocked) && (
          <div className="p-3 rounded-2xl bg-rose-500/10 border border-rose-500/25 text-[11px] text-rose-100 space-y-1.5 leading-relaxed">
            <p className="font-semibold text-rose-200">How to re-enable blocked permissions:</p>
            {snapshot.runtimeInfo.hasNativeAndroidBridge ? (
              <p>
                Open <strong>Android App Settings → Permissions</strong> and allow Microphone
                {isVideo ? ', Camera' : ''}, and Notifications. For uninterrupted locked-screen calls, set{' '}
                <strong>Battery → Unrestricted</strong>.
              </p>
            ) : snapshot.runtimeInfo.os === 'android' ? (
              <p>
                Tap the <strong>site settings / lock icon</strong> in your browser address bar →{' '}
                <strong>Permissions</strong> (or Chrome ⋮ → Settings → Site settings) and set Microphone
                {isVideo ? ', Camera' : ''}, and Notifications to <strong>Allow</strong>.
              </p>
            ) : snapshot.runtimeInfo.os === 'ios' ? (
              <p>
                Open <strong>iOS Settings → Safari</strong> (or installed Knect app) and allow
                Microphone{isVideo ? ' and Camera' : ''}.
              </p>
            ) : (
              <p>
                Click the <strong>lock / tune icon</strong> next to the URL bar in your browser and
                switch Microphone{isVideo ? ', Camera' : ''}, and Notifications to <strong>Allow</strong>.
              </p>
            )}
          </div>
        )}

        {errorNote && (
          <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3 py-2">
            {errorNote}
          </p>
        )}

        <div className="space-y-2 pt-1">
          {allRequiredReady ? (
            <button
              type="button"
              onClick={() => onProceed(mode)}
              className="w-full min-h-[44px] rounded-full bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-bold text-sm flex items-center justify-center gap-2 cursor-pointer"
            >
              <Phone className="w-4 h-4" />
              <span>Start {isVideo ? 'Video' : 'Voice'} Call</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={requesting}
              onClick={() => void handleGrantAndContinue()}
              className="w-full min-h-[44px] rounded-full bg-violet-600 hover:bg-violet-500 disabled:opacity-60 text-white font-bold text-sm flex items-center justify-center gap-2 cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>{requesting ? 'Requesting Permissions...' : 'Allow Permissions & Continue'}</span>
            </button>
          )}

          {canStartAudioOnly && (
            <button
              type="button"
              onClick={() => onProceed('audio')}
              className="w-full min-h-[42px] rounded-full bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/35 text-emerald-200 font-semibold text-xs flex items-center justify-center gap-2 cursor-pointer"
            >
              <Phone className="w-3.5 h-3.5" />
              <span>Continue with Voice Call Only</span>
            </button>
          )}

          {snapshot.runtimeInfo.hasNativeAndroidBridge && (hasAnyBlocked || !snapshot.batteryOptimizationIgnored) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {hasAnyBlocked && (
                <button
                  type="button"
                  onClick={() => androidBridge.openAppSettings()}
                  className="min-h-[40px] px-3 rounded-full bg-[#1D202A] hover:bg-[#282D3B] border border-white/10 text-zinc-100 font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Settings className="w-3.5 h-3.5" />
                  <span>Open Android Settings</span>
                </button>
              )}
              {!snapshot.batteryOptimizationIgnored && (
                <button
                  type="button"
                  onClick={() => androidBridge.requestIgnoreBatteryOptimizations()}
                  className="min-h-[40px] px-3 rounded-full bg-[#1D202A] hover:bg-[#282D3B] border border-white/10 text-zinc-100 font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-amber-300" />
                  <span>Allow Unrestricted Battery</span>
                </button>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[40px] rounded-full bg-[#1D202A] hover:bg-[#272C3A] text-zinc-300 font-semibold text-xs cursor-pointer"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
};
