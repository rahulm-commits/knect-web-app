import {
  acquireHdAudioStream,
  boostAudioSdpOpus,
  buildMaxNsAudioConstraintCandidates,
  enhanceMediaStreamAudio,
  MAX_NS_AUDIO_CONSTRAINTS,
  tuneAudioSendersForHD,
} from './audioQuality';

export interface VideoCaptureOptions {
  video?: boolean;
  audio?: boolean;
  facingMode?: 'user' | 'environment';
  deviceId?: string;
}

export type VideoResolutionTier = '1080p' | '720p' | '480p' | '360p';

export interface AdaptiveCallMetrics {
  rttMs: number | null;
  lossFrac: number;
  availableOutgoingBitrate: number | null;
  bandwidthLimited: boolean;
}

export interface AdaptiveQualityProfile {
  tier: VideoResolutionTier;
  cameraMaxBitrate: number;
  screenMaxBitrate: number;
  maxFramerate: number;
  targetShortSide: number;
  degradationPreference: 'balanced' | 'maintain-framerate';
  videoPriority: 'medium' | 'low';
  audioMaxBitrate: number;
}

export const ADAPTIVE_QUALITY_PROFILES: Record<VideoResolutionTier, AdaptiveQualityProfile> = {
  '1080p': {
    tier: '1080p',
    cameraMaxBitrate: 2_800_000,
    screenMaxBitrate: 4_000_000,
    maxFramerate: 30,
    targetShortSide: 1080,
    degradationPreference: 'balanced',
    videoPriority: 'medium',
    audioMaxBitrate: 64_000,
  },
  '720p': {
    tier: '720p',
    cameraMaxBitrate: 1_350_000,
    screenMaxBitrate: 2_200_000,
    maxFramerate: 30,
    targetShortSide: 720,
    degradationPreference: 'balanced',
    videoPriority: 'medium',
    audioMaxBitrate: 48_000,
  },
  '480p': {
    tier: '480p',
    cameraMaxBitrate: 620_000,
    screenMaxBitrate: 1_100_000,
    maxFramerate: 24,
    targetShortSide: 480,
    degradationPreference: 'maintain-framerate',
    videoPriority: 'low',
    audioMaxBitrate: 36_000,
  },
  '360p': {
    tier: '360p',
    cameraMaxBitrate: 260_000,
    screenMaxBitrate: 550_000,
    maxFramerate: 15,
    targetShortSide: 360,
    degradationPreference: 'maintain-framerate',
    videoPriority: 'low',
    audioMaxBitrate: 26_000,
  },
};

export const DEFAULT_RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun3.l.google.com:19302' },
    { urls: 'stun:stun4.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ],
  iceCandidatePoolSize: 6,
};

const TIER_ORDER: VideoResolutionTier[] = ['1080p', '720p', '480p', '360p'];

const HIGH_RES_VIDEO_TIERS: Array<Pick<MediaTrackConstraints, 'width' | 'height' | 'frameRate'>> = [
  // 1. 1080p Full HD (Crisp high quality cap)
  {
    width: { min: 1280, ideal: 1920 },
    height: { min: 720, ideal: 1080 },
    frameRate: { ideal: 30, max: 30 },
  },
  // 2. 720p HD
  {
    width: { min: 640, ideal: 1280 },
    height: { min: 480, ideal: 720 },
    frameRate: { ideal: 30, max: 30 },
  },
  // 3. 480p SD
  {
    width: { ideal: 854 },
    height: { ideal: 480 },
    frameRate: { ideal: 24, max: 30 },
  },
  // 4. 360p Safe Fallback
  {
    width: { ideal: 640 },
    height: { ideal: 360 },
    frameRate: { ideal: 24 },
  },
];

export const CLEAN_AUDIO_CONSTRAINTS: MediaTrackConstraints = MAX_NS_AUDIO_CONSTRAINTS;

/**
 * Builds an ordered constraint ladder targeting crisp 1080p Full HD (1920x1080 @ 30fps)
 * with rapid fallbacks down to 720p -> 480p -> 360p -> hardware default.
 */
export function buildHdVideoConstraintCandidates(
  base: MediaTrackConstraints = {}
): MediaTrackConstraints[] {
  return [
    ...HIGH_RES_VIDEO_TIERS.map((tier) => ({ ...base, ...tier })),
    ...(Object.keys(base).length > 0 ? [base] : []),
    {
      width: { ideal: 1920 },
      height: { ideal: 1080 },
      frameRate: { ideal: 30 },
    },
  ];
}

/** @deprecated Alias kept for compatibility */
export const build4kVideoConstraintCandidates = buildHdVideoConstraintCandidates;

/**
 * Applies smooth motion/detail hints and caps camera capture cleanly at 1080p.
 */
export function prepareHighResVideoTrack(
  track: MediaStreamTrack | null | undefined,
  kind: 'camera' | 'screen' = 'camera'
): void {
  if (!track || track.kind !== 'video') return;
  try {
    if ('contentHint' in track) {
      track.contentHint = kind === 'screen' ? 'detail' : 'motion';
    }
  } catch {
    // Ignore unsupported contentHint
  }

  if (kind === 'camera' && typeof track.applyConstraints === 'function') {
    const settings = track.getSettings?.();
    const curW = settings?.width || 0;
    const curH = settings?.height || 0;
    if (curW > 1920 || curH > 1920 || (curW > 0 && curW < 1280 && curH < 720)) {
      void track
        .applyConstraints({
          width: { ideal: 1920, max: 1920 },
          height: { ideal: 1080, max: 1920 },
          frameRate: { ideal: 30, max: 30 },
        })
        .catch(() => {});
    }
  }
}

function matchesFacingDeviceLabel(
  label: string,
  facing: 'user' | 'environment'
): boolean {
  const lower = label.toLowerCase();
  if (facing === 'environment') {
    return /back|rear|environment|world|main|wide|ultra/.test(lower);
  }
  return /front|user|selfie|facetime|integrated|webcam/.test(lower);
}

async function findCameraDeviceIdForFacing(
  facing: 'user' | 'environment',
  excludeDeviceId?: string
): Promise<string | undefined> {
  if (!navigator.mediaDevices?.enumerateDevices) return undefined;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const videoInputs = devices.filter((d) => d.kind === 'videoinput' && d.deviceId);
    if (videoInputs.length === 0) return undefined;
    const directMatch = videoInputs.find(
      (d) => d.deviceId !== excludeDeviceId && matchesFacingDeviceLabel(d.label, facing)
    );
    if (directMatch) return directMatch.deviceId;
    if (facing === 'user' && videoInputs.length > 1) {
      const nonBack = videoInputs.find(
        (d) =>
          d.deviceId !== excludeDeviceId &&
          !/back|rear|environment|world/.test(d.label.toLowerCase())
      );
      if (nonBack) return nonBack.deviceId;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/**
 * Acquires crisp 1080p camera (+ optional noise-suppressed HD audio) supported by the device,
 * strictly enforcing the requested facingMode (defaulting to front camera 'user' on calls).
 */
export async function acquireHighQualityMediaStream(
  opts: VideoCaptureOptions
): Promise<MediaStream> {
  const wantAudio = opts.audio !== false;
  const wantVideo = opts.video !== false;

  if (!wantVideo) {
    if (!wantAudio) {
      return new MediaStream();
    }
    return acquireHdAudioStream();
  }

  const maxNsAudioConstraint = wantAudio
    ? buildMaxNsAudioConstraintCandidates(1)[0]
    : false;
  let lastErr: unknown = null;

  const tryWithBaseVideo = async (
    baseVideo: MediaTrackConstraints
  ): Promise<MediaStream | null> => {
    const videoCandidates = buildHdVideoConstraintCandidates(baseVideo);
    for (const videoConstraint of videoCandidates) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraint,
          audio: maxNsAudioConstraint,
        });
        stream.getVideoTracks().forEach((t) => prepareHighResVideoTrack(t, 'camera'));
        return wantAudio ? enhanceMediaStreamAudio(stream) : stream;
      } catch (err) {
        lastErr = err;
        const name = (err as { name?: string })?.name;
        if (name === 'NotAllowedError' || name === 'SecurityError') {
          throw err;
        }
      }
    }

    if (wantAudio) {
      const audioFallbacks: Array<MediaTrackConstraints | boolean> = [
        CLEAN_AUDIO_CONSTRAINTS,
        { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        true,
      ];
      for (const audioFallback of audioFallbacks) {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({
            video: {
              ...baseVideo,
              width: { ideal: 1920 },
              height: { ideal: 1080 },
              frameRate: { ideal: 30 },
            },
            audio: audioFallback,
          });
          stream.getVideoTracks().forEach((t) => prepareHighResVideoTrack(t, 'camera'));
          return enhanceMediaStreamAudio(stream);
        } catch {
          // try next fallback
        }
      }
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: Object.keys(baseVideo).length > 0 ? baseVideo : true,
        audio: wantAudio,
      });
      stream.getVideoTracks().forEach((t) => prepareHighResVideoTrack(t, 'camera'));
      return wantAudio ? enhanceMediaStreamAudio(stream) : stream;
    } catch (err) {
      lastErr = err;
      return null;
    }
  };

  if (opts.deviceId) {
    const exactDevStream = await tryWithBaseVideo({ deviceId: { exact: opts.deviceId } });
    if (exactDevStream) return exactDevStream;
  } else if (opts.facingMode) {
    // 1. Strictly enforce requested facingMode (e.g. front camera 'user') across all HD tiers
    const exactFacingStream = await tryWithBaseVideo({
      facingMode: { exact: opts.facingMode },
    });
    if (exactFacingStream) return exactFacingStream;

    // 2. Match explicit front/rear deviceId when browser exposes labels
    const matchedDeviceId = await findCameraDeviceIdForFacing(opts.facingMode);
    if (matchedDeviceId) {
      const matchedStream = await tryWithBaseVideo({ deviceId: { exact: matchedDeviceId } });
      if (matchedStream) return matchedStream;
    }

    // 3. Ideal facingMode fallback (and verify post-permission in case labels were hidden pre-grant)
    const idealStream = await tryWithBaseVideo({
      facingMode: { ideal: opts.facingMode },
    });
    if (idealStream) {
      const vidTrack = idealStream.getVideoTracks()[0];
      const settings = vidTrack?.getSettings?.();
      if (settings?.facingMode && settings.facingMode !== opts.facingMode) {
        const betterId = await findCameraDeviceIdForFacing(opts.facingMode, settings.deviceId);
        if (betterId) {
          vidTrack?.stop();
          const corrected = await tryWithBaseVideo({
            deviceId: { exact: betterId },
          });
          if (corrected) {
            idealStream.getTracks().forEach((t) => t.stop());
            return corrected;
          }
        }
      }
      return idealStream;
    }
  }

  const finalFallback = await tryWithBaseVideo({});
  if (finalFallback) return finalFallback;
  throw lastErr || new Error('Camera unavailable');
}

/** @deprecated Alias kept for compatibility */
export const acquire4kMediaStream = acquireHighQualityMediaStream;

const codecConfiguredPcs = new WeakSet<RTCPeerConnection>();

/**
 * Prefers stable hardware/scalable video codecs (VP9 -> H264 -> VP8 -> AV1)
 * while keeping associated RTX retransmission codecs adjacent so packet recovery works properly.
 */
export function preferHighResVideoCodecs(pc: RTCPeerConnection): void {
  if (codecConfiguredPcs.has(pc)) return;
  if (typeof RTCRtpSender === 'undefined' || typeof RTCRtpSender.getCapabilities !== 'function') {
    return;
  }
  const caps = RTCRtpSender.getCapabilities('video');
  if (!caps?.codecs?.length) return;

  const rankMime = (mimeType: string): number => {
    const m = mimeType.toLowerCase();
    if (m === 'video/vp9') return 0;
    if (m === 'video/h264') return 1;
    if (m === 'video/vp8') return 2;
    if (m === 'video/av1') return 3;
    if (m === 'video/h265' || m === 'video/hevc') return 4;
    return 5;
  };

  const primaryCodecs = caps.codecs.filter((c) => rankMime(c.mimeType) < 5);
  const auxCodecs = caps.codecs.filter((c) => rankMime(c.mimeType) === 5);
  primaryCodecs.sort((a, b) => rankMime(a.mimeType) - rankMime(b.mimeType));
  const sortedCodecs = [...primaryCodecs, ...auxCodecs];

  let applied = false;
  for (const transceiver of pc.getTransceivers()) {
    const kind = transceiver.sender?.track?.kind || transceiver.receiver?.track?.kind;
    if (kind && kind !== 'video') continue;
    if (typeof transceiver.setCodecPreferences === 'function') {
      try {
        transceiver.setCodecPreferences(sortedCodecs);
        applied = true;
      } catch {
        // Ignore unsupported codec lists
      }
    }
  }
  if (applied) {
    codecConfiguredPcs.add(pc);
  }
}

/**
 * Configures RTCRtpSender video & audio encodings for crisp 1080p HD (with adaptive downscaling
 * down to 720p/480p/360p) while guaranteeing audio always keeps highest network priority.
 */
export function tuneVideoSendersForHD(
  pc: RTCPeerConnection,
  screenTrackIds: Set<string> = new Set(),
  tier: VideoResolutionTier = '1080p'
): void {
  const profile = ADAPTIVE_QUALITY_PROFILES[tier];
  preferHighResVideoCodecs(pc);
  tuneAudioSendersForHD(pc, profile.audioMaxBitrate);

  for (const sender of pc.getSenders()) {
    if (!sender.track || sender.track.kind !== 'video') continue;
    const isScreen = screenTrackIds.has(sender.track.id);
    prepareHighResVideoTrack(sender.track, isScreen ? 'screen' : 'camera');

    const settings = sender.track.getSettings?.();
    const rawShort = Math.min(settings?.width || 0, settings?.height || 0);
    const computedScaleDown =
      !isScreen && rawShort > 0 && rawShort > profile.targetShortSide
        ? Math.max(1, Math.min(4, Number((rawShort / profile.targetShortSide).toFixed(2))))
        : isScreen
          ? 1
          : profile.tier === '360p'
            ? 2
            : profile.tier === '480p'
              ? 1.5
              : 1;

    const applyParams = async (includeExtras: boolean) => {
      try {
        const params = sender.getParameters();
        if (!params.encodings || params.encodings.length === 0) {
          params.encodings = [{}];
        }
        params.encodings[0].maxBitrate = isScreen
          ? profile.screenMaxBitrate
          : profile.cameraMaxBitrate;
        params.encodings[0].maxFramerate = profile.maxFramerate;
        params.encodings[0].scaleResolutionDownBy = computedScaleDown;
        if (includeExtras) {
          (
            params.encodings[0] as RTCRtpEncodingParameters & { networkPriority?: string }
          ).networkPriority = isScreen ? 'medium' : profile.videoPriority;
          (
            params as RTCRtpSendParameters & { degradationPreference?: string }
          ).degradationPreference = profile.degradationPreference;
        }
        await sender.setParameters(params);
      } catch {
        if (includeExtras) {
          await applyParams(false);
        }
      }
    };

    void applyParams(true);
  }
}

/** @deprecated Alias kept for compatibility */
export const tuneVideoSendersFor4K = tuneVideoSendersForHD;

/**
 * Computes the next adaptive quality tier from live WebRTC stats with hysteresis
 * so slow networks step down quickly to preserve audio & continuity, and recover smoothly.
 */
export function evaluateAdaptiveQualityTier(
  currentTier: VideoResolutionTier,
  metrics: AdaptiveCallMetrics,
  healthyStreak: number
): { nextTier: VideoResolutionTier; nextHealthyStreak: number } {
  const { rttMs, lossFrac, availableOutgoingBitrate, bandwidthLimited } = metrics;

  const isSevereCongestion =
    lossFrac >= 0.07 ||
    (rttMs !== null && rttMs >= 340) ||
    (availableOutgoingBitrate !== null && availableOutgoingBitrate < 480_000);

  if (isSevereCongestion) {
    return { nextTier: '360p', nextHealthyStreak: 0 };
  }

  const isModerateCongestion =
    lossFrac >= 0.035 ||
    (rttMs !== null && rttMs >= 210) ||
    (availableOutgoingBitrate !== null && availableOutgoingBitrate < 950_000);

  if (isModerateCongestion) {
    const idx = TIER_ORDER.indexOf(currentTier);
    const targetIdx = Math.max(idx, TIER_ORDER.indexOf('480p'));
    return { nextTier: TIER_ORDER[targetIdx], nextHealthyStreak: 0 };
  }

  const isMildCongestion =
    bandwidthLimited ||
    lossFrac >= 0.015 ||
    (rttMs !== null && rttMs >= 145) ||
    (availableOutgoingBitrate !== null && availableOutgoingBitrate < 1_900_000);

  if (isMildCongestion) {
    const idx = TIER_ORDER.indexOf(currentTier);
    const nextIdx = idx < TIER_ORDER.length - 1 && (bandwidthLimited || lossFrac >= 0.02)
      ? Math.max(idx + 1, TIER_ORDER.indexOf('720p'))
      : Math.max(idx, TIER_ORDER.indexOf('720p'));
    return { nextTier: TIER_ORDER[Math.min(TIER_ORDER.length - 1, nextIdx)], nextHealthyStreak: 0 };
  }

  // Healthy network check before stepping up one tier
  const hasRoomToStepUp =
    (rttMs === null || rttMs <= 125) &&
    lossFrac <= 0.01 &&
    !bandwidthLimited &&
    (availableOutgoingBitrate === null || availableOutgoingBitrate >= 1_500_000);

  const curIdx = TIER_ORDER.indexOf(currentTier);
  if (curIdx > 0 && hasRoomToStepUp) {
    const nextStreak = healthyStreak + 1;
    if (nextStreak >= 3) {
      const targetTier = TIER_ORDER[curIdx - 1];
      if (
        targetTier === '1080p' &&
        availableOutgoingBitrate !== null &&
        availableOutgoingBitrate < 2_400_000
      ) {
        return { nextTier: currentTier, nextHealthyStreak: nextStreak };
      }
      return { nextTier: targetTier, nextHealthyStreak: 0 };
    }
    return { nextTier: currentTier, nextHealthyStreak: nextStreak };
  }

  return { nextTier: currentTier, nextHealthyStreak: 0 };
}

/**
 * Collects live WebRTC congestion metrics from a PeerConnection.
 */
export async function collectAdaptiveCallMetrics(
  pc: RTCPeerConnection
): Promise<AdaptiveCallMetrics> {
  const stats = await pc.getStats();
  let rttSec: number | null = null;
  let lossFrac = 0;
  let availableOutgoingBitrate: number | null = null;
  let bandwidthLimited = false;

  stats.forEach((report) => {
    if (report.type === 'candidate-pair') {
      const pair = report as unknown as {
        state?: string;
        nominated?: boolean;
        currentRoundTripTime?: number;
        availableOutgoingBitrate?: number;
      };
      if (pair.state === 'succeeded' || pair.nominated) {
        if (typeof pair.currentRoundTripTime === 'number') {
          rttSec = pair.currentRoundTripTime;
        }
        if (typeof pair.availableOutgoingBitrate === 'number' && pair.availableOutgoingBitrate > 0) {
          availableOutgoingBitrate = pair.availableOutgoingBitrate;
        }
      }
    } else if (report.type === 'remote-inbound-rtp') {
      const remoteIn = report as unknown as {
        fractionLost?: number;
        roundTripTime?: number;
      };
      if (typeof remoteIn.fractionLost === 'number') {
        lossFrac = Math.max(lossFrac, remoteIn.fractionLost);
      }
      if (rttSec === null && typeof remoteIn.roundTripTime === 'number') {
        rttSec = remoteIn.roundTripTime;
      }
    } else if (report.type === 'outbound-rtp' && report.kind === 'video') {
      const outRtp = report as unknown as { qualityLimitationReason?: string };
      if (outRtp.qualityLimitationReason === 'bandwidth') {
        bandwidthLimited = true;
      }
    }
  });

  return {
    rttMs: rttSec !== null ? Math.max(1, Math.round(rttSec * 1000)) : null,
    lossFrac,
    availableOutgoingBitrate,
    bandwidthLimited,
  };
}

/**
 * Tunes video and Opus audio SDP bitrate hints safely:
 * - Only annotates primary video codec fmtp lines (never RTX/RED/ULPFEC `apt=` lines)
 * - Allows graceful scaling from 120 kbps on slow links up to 3.2 Mbps (1080p)
 * - Keeps Opus audio with in-band FEC and 64 kbps maxaveragebitrate
 */
export function boostVideoSdpBitrate(sdp: string, maxKbps = 3200, startKbps = 900): string {
  const audioBoosted = boostAudioSdpOpus(sdp, 64000);
  if (!audioBoosted || !audioBoosted.includes('m=video')) return audioBoosted;

  const sections = audioBoosted.split('\r\nm=');
  const updated = sections.map((section, idx) => {
    const full = idx === 0 ? section : `m=${section}`;
    if (!full.startsWith('m=video')) return full;

    const lines = full.split('\r\n');

    // Collect payload types belonging strictly to real video codecs (skip rtx, red, ulpfec, flexfec)
    const videoCodecPts = new Set<string>();
    for (const line of lines) {
      const match = line.match(/^a=rtpmap:(\d+)\s+([a-zA-Z0-9_-]+)\/90000/i);
      if (match) {
        const pt = match[1];
        const codec = match[2].toLowerCase();
        if (codec !== 'rtx' && codec !== 'red' && codec !== 'ulpfec' && codec !== 'flexfec-03') {
          videoCodecPts.add(pt);
        }
      }
    }

    const filtered = lines.filter((line) => !line.startsWith('b=AS:') && !line.startsWith('b=TIAS:'));
    const out: string[] = [];

    for (let i = 0; i < filtered.length; i += 1) {
      let line = filtered[i];
      if (line.startsWith('c=IN')) {
        out.push(line);
        out.push(`b=AS:${maxKbps}`);
        continue;
      }
      const fmtpMatch = line.match(/^a=fmtp:(\d+)\s+/);
      if (
        fmtpMatch &&
        videoCodecPts.has(fmtpMatch[1]) &&
        !line.includes('x-google-max-bitrate') &&
        !line.includes('x-google-start-bitrate')
      ) {
        line = `${line};x-google-min-bitrate=120;x-google-start-bitrate=${startKbps};x-google-max-bitrate=${maxKbps}`;
      }
      out.push(line);
    }

    if (!out.some((l) => l.startsWith('b=AS:'))) {
      out.splice(1, 0, `b=AS:${maxKbps}`);
    }
    return out.join('\r\n');
  });

  return updated.join('\r\nm=');
}

/**
 * Classifies an active MediaStream's video resolution into 1080p / 720p / 480p / 360p.
 */
export function classifyStreamResolutionTier(
  stream: MediaStream | null | undefined
): VideoResolutionTier {
  const track = stream?.getVideoTracks().find((t) => t.readyState === 'live');
  if (!track) return '720p';
  const settings = track.getSettings?.();
  const w = settings?.width || 0;
  const h = settings?.height || 0;
  const longSide = Math.max(w, h);
  const shortSide = Math.min(w, h);

  if (longSide >= 1800 || shortSide >= 1000) return '1080p';
  if (longSide >= 1150 || shortSide >= 680) return '720p';
  if (longSide >= 750 || shortSide >= 440) return '480p';
  return '360p';
}
