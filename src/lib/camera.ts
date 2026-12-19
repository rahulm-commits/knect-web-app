import { buildHdVideoConstraintCandidates, prepareHighResVideoTrack } from './videoQuality';

export type CameraFacing = 'user' | 'environment';

export interface CameraSwitchResult {
  stream: MediaStream;
  track: MediaStreamTrack;
  facing: CameraFacing;
}

function matchesFacingLabel(label: string, targetFacing: CameraFacing): boolean {
  const lower = label.toLowerCase();
  if (targetFacing === 'environment') {
    return /back|rear|environment|world|main|wide|ultra/.test(lower);
  }
  return /front|user|selfie|facetime/.test(lower);
}

/**
 * Acquires a camera stream for the requested facing direction without
 * flipping mirror state prematurely. Handles Android/iOS single-sensor locks
 * where the existing video track must be stopped before opening the rear/front lens.
 */
export async function acquireCameraStreamForFacing(
  targetFacing: CameraFacing,
  currentDeviceId?: string,
  onReleaseCurrentTrack?: () => void
): Promise<CameraSwitchResult | null> {
  if (!navigator.mediaDevices?.getUserMedia) return null;

  const tryConstraints = async (
    video: MediaTrackConstraints
  ): Promise<MediaStream | null> => {
    const attempts = buildHdVideoConstraintCandidates(video);
    for (const candidate of attempts) {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: candidate, audio: false });
        const tracks = s.getVideoTracks();
        if (tracks.length > 0) {
          tracks.forEach((t) => prepareHighResVideoTrack(t, 'camera'));
          return s;
        }
      } catch {
        // try next fallback constraint
      }
    }
    return null;
  };

  // 1. Try exact facingMode while keeping existing preview uninterrupted
  let stream = await tryConstraints({ facingMode: { exact: targetFacing } });
  if (stream) {
    const track = stream.getVideoTracks()[0];
    return { stream, track, facing: targetFacing };
  }

  // 2. Enumerate cameras to inspect available video inputs & try distinct deviceId first
  let allVideoInputs: MediaDeviceInfo[] = [];
  if (navigator.mediaDevices.enumerateDevices) {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      allVideoInputs = devices.filter((d) => d.kind === 'videoinput');
    } catch {
      allVideoInputs = [];
    }
  }

  const preferredDevice =
    allVideoInputs.length > 1
      ? allVideoInputs.find(
          (d) => d.deviceId !== currentDeviceId && matchesFacingLabel(d.label, targetFacing)
        ) ||
        allVideoInputs.find((d) => d.deviceId !== currentDeviceId) ||
        allVideoInputs[allVideoInputs.length - 1]
      : undefined;

  if (preferredDevice?.deviceId) {
    stream = await tryConstraints({ deviceId: { exact: preferredDevice.deviceId } });
    if (stream) {
      const track = stream.getVideoTracks()[0];
      return { stream, track, facing: targetFacing };
    }
  }

  // 3. Release current camera hardware lock (required on many Android WebViews/Chrome)
  onReleaseCurrentTrack?.();

  stream = await tryConstraints({ facingMode: { exact: targetFacing } });
  if (stream) {
    const track = stream.getVideoTracks()[0];
    return { stream, track, facing: targetFacing };
  }

  if (preferredDevice?.deviceId) {
    stream = await tryConstraints({ deviceId: { exact: preferredDevice.deviceId } });
    if (stream) {
      const track = stream.getVideoTracks()[0];
      return { stream, track, facing: targetFacing };
    }
  }

  // 4. Final fallback: ideal facingMode
  stream = await tryConstraints({ facingMode: { ideal: targetFacing } });
  if (stream) {
    const track = stream.getVideoTracks()[0];
    const reported = track.getSettings?.().facingMode;
    const resolvedFacing: CameraFacing =
      reported === 'environment' || reported === 'user' ? reported : targetFacing;
    return { stream, track, facing: resolvedFacing };
  }

  return null;
}
