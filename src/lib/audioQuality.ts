export interface HdAudioCaptureOptions {
  /** Enable real-time Web Audio voice isolation, rumble/hiss filtering, and adaptive noise suppression. Defaults to true. */
  dspNoiseSuppression?: boolean;
  /** Prefer stereo only when requested; mono (1 channel) maximizes vocal SNR & codec bitrate efficiency. */
  channelCount?: 1 | 2;
}

/**
 * Maximum hardware & browser-level noise suppression constraints (W3C + Voice Isolation + Chromium DSP).
 */
export const MAX_NS_AUDIO_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
  sampleRate: 48000,
  sampleSize: 16,
  channelCount: 1,
};

/**
 * Returns an ordered list of microphone constraint candidates, starting with
 * maximum OS/hardware voice isolation & Google extended DSP down to universal fallbacks.
 */
export function buildMaxNsAudioConstraintCandidates(
  channelCount: 1 | 2 = 1
): Array<MediaTrackConstraints | boolean> {
  const extendedGoogleDsp = [
    { googEchoCancellation: true },
    { googEchoCancellation2: true },
    { googAutoGainControl: true },
    { googAutoGainControl2: true },
    { googNoiseSuppression: true },
    { googNoiseSuppression2: true },
    { googHighpassFilter: true },
    { googTypingNoiseDetection: true },
    { googAudioMirroring: false },
  ] as unknown as MediaTrackConstraintSet[];

  return [
    // 1. Maximum: W3C + OS Voice Isolation + 48kHz HD + Chromium extended DSP
    {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      sampleRate: { ideal: 48000 },
      sampleSize: { ideal: 16 },
      channelCount: { ideal: channelCount },
      voiceIsolation: true,
      advanced: extendedGoogleDsp,
    } as MediaTrackConstraints,
    // 2. W3C 48kHz HD + Chromium extended DSP (for browsers without voiceIsolation key)
    {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      sampleRate: { ideal: 48000 },
      sampleSize: { ideal: 16 },
      channelCount: { ideal: channelCount },
      advanced: extendedGoogleDsp,
    },
    // 3. Clean W3C 48kHz HD + NS/EC/AGC
    {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      sampleRate: 48000,
      channelCount,
    },
    // 4. Universal W3C NS/EC/AGC
    {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
    // 5. Bare fallback
    true,
  ];
}

interface DspTrackMeta {
  rawTrack: MediaStreamTrack;
  getCtxState: () => AudioContextState;
  resumeCtx: () => Promise<AudioContextState>;
}

const rawTrackFallbackMap = new WeakMap<MediaStreamTrack, DspTrackMeta>();
const dspHealthSubscribers = new WeakMap<
  MediaStreamTrack,
  Set<(state: AudioContextState) => void>
>();

function onDspHealthListeners(track: MediaStreamTrack, state: AudioContextState): void {
  const subs = dspHealthSubscribers.get(track);
  if (!subs) return;
  for (const cb of subs) {
    cb(state);
  }
}

export function getRawAudioFallbackTrack(track: MediaStreamTrack | null | undefined): MediaStreamTrack | null {
  if (!track) return null;
  return rawTrackFallbackMap.get(track)?.rawTrack || null;
}

export function isDspAudioSuspended(track: MediaStreamTrack | null | undefined): boolean {
  if (!track) return false;
  const meta = rawTrackFallbackMap.get(track);
  return Boolean(meta && meta.getCtxState() === 'suspended');
}

export async function resumeDspAudioContext(track: MediaStreamTrack | null | undefined): Promise<void> {
  if (!track) return;
  const meta = rawTrackFallbackMap.get(track);
  if (meta) {
    await meta.resumeCtx();
  }
}

export function subscribeDspAudioHealth(
  track: MediaStreamTrack,
  cb: (state: AudioContextState) => void
): () => void {
  let set = dspHealthSubscribers.get(track);
  if (!set) {
    set = new Set();
    dspHealthSubscribers.set(track, set);
  }
  set.add(cb);
  return () => {
    set?.delete(cb);
  };
}

/**
 * Runs a real-time Web Audio Voice Isolation & HD Clarity DSP pipeline on the given raw audio track:
 * 1. 95 Hz high-pass filter (removes AC hum, wind, fan rumble, mic bumps)
 * 2. 250 Hz low-mid mud cut (-2.5 dB, reduces boxy room echo)
 * 3. 3.2 kHz vocal presence clarity boost (+3.5 dB, sharp HD consonants)
 * 4. 8.2 kHz air polish (+1.8 dB) + 15 kHz ultrasonic hiss cut
 * 5. Adaptive speech-band noise gate / expander (tracks ambient room floor & suppresses background noise smoothly)
 * 6. Broadcast vocal compressor + brickwall peak limiter (loud, crisp HD level without clipping)
 *
 * The returned MediaStreamTrack wraps `.stop()` so stopping the processed track also releases
 * the underlying hardware microphone track and closes the AudioContext immediately.
 */
export function enhanceAudioTrackWithStudioNs(rawTrack: MediaStreamTrack): MediaStreamTrack {
  if (typeof window === 'undefined' || rawTrack.kind !== 'audio') {
    return rawTrack;
  }

  try {
    if ('contentHint' in rawTrack) {
      rawTrack.contentHint = 'speech';
    }
  } catch {
    // Ignore unsupported contentHint
  }

  const AudioCtxCtor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtxCtor) return rawTrack;

  let ctx: AudioContext | null = null;
  try {
    ctx = new AudioCtxCtor({ sampleRate: 48000, latencyHint: 'interactive' });
  } catch {
    try {
      ctx = new AudioCtxCtor();
    } catch {
      return rawTrack;
    }
  }

  if (typeof ctx.createMediaStreamDestination !== 'function') {
    void ctx.close().catch(() => {});
    return rawTrack;
  }

  void ctx.resume().catch(() => {});

  const rawSourceStream = new MediaStream([rawTrack]);
  const source = ctx.createMediaStreamSource(rawSourceStream);
  const dest = ctx.createMediaStreamDestination();

  // 1. Sub-bass rumble & fan hum removal
  const highpass = ctx.createBiquadFilter();
  highpass.type = 'highpass';
  highpass.frequency.value = 95;
  highpass.Q.value = 0.85;

  // 2. Boxy room mud reduction
  const lowMidCut = ctx.createBiquadFilter();
  lowMidCut.type = 'peaking';
  lowMidCut.frequency.value = 250;
  lowMidCut.Q.value = 1.1;
  lowMidCut.gain.value = -2.5;

  // 3. HD vocal presence & consonant intelligibility
  const presenceBoost = ctx.createBiquadFilter();
  presenceBoost.type = 'peaking';
  presenceBoost.frequency.value = 3200;
  presenceBoost.Q.value = 1.0;
  presenceBoost.gain.value = 3.5;

  // 4. HD vocal air + high-frequency mic hiss cut
  const airShelf = ctx.createBiquadFilter();
  airShelf.type = 'highshelf';
  airShelf.frequency.value = 8200;
  airShelf.gain.value = 1.8;

  const hissLowpass = ctx.createBiquadFilter();
  hissLowpass.type = 'lowpass';
  hissLowpass.frequency.value = 15000;
  hissLowpass.Q.value = 0.7;

  // 5. Speech-band analyser + adaptive smooth expander gate
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 512;
  analyser.minDecibels = -90;
  analyser.maxDecibels = -10;
  analyser.smoothingTimeConstant = 0.4;

  const noiseGate = ctx.createGain();
  noiseGate.gain.value = 1;

  // 6. Studio vocal compressor + makeup + brickwall peak limiter
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -20;
  compressor.knee.value = 18;
  compressor.ratio.value = 3.0;
  compressor.attack.value = 0.004;
  compressor.release.value = 0.16;

  const makeupGain = ctx.createGain();
  makeupGain.gain.value = 1.24;

  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -1.5;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.001;
  limiter.release.value = 0.04;

  source.connect(highpass);
  highpass.connect(lowMidCut);
  lowMidCut.connect(presenceBoost);
  presenceBoost.connect(airShelf);
  airShelf.connect(hissLowpass);
  hissLowpass.connect(analyser);
  hissLowpass.connect(noiseGate);
  noiseGate.connect(compressor);
  compressor.connect(makeupGain);
  makeupGain.connect(limiter);
  limiter.connect(dest);

  const processedTrack = dest.stream.getAudioTracks()[0];
  if (!processedTrack) {
    void ctx.close().catch(() => {});
    return rawTrack;
  }

  try {
    if ('contentHint' in processedTrack) {
      processedTrack.contentHint = 'speech';
    }
  } catch {
    // Ignore
  }

  const onVisibilityOrFocusResume = () => {
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    if (document.hidden && ctx && ctx.state === 'running') {
      // Never risk leaving the software noise gate attenuated while background timer throttling occurs;
      // hardware NS/EC/AGC remains active continuously on rawTrack.
      noiseGate.gain.setTargetAtTime(1.0, ctx.currentTime, 0.015);
    }
  };
  const onCtxStateChange = () => {
    if (ctx && ctx.state === 'suspended' && rawTrack.readyState === 'live') {
      void ctx.resume().catch(() => {});
    }
    onDspHealthListeners(processedTrack, ctx?.state || 'closed');
  };

  document.addEventListener('visibilitychange', onVisibilityOrFocusResume);
  window.addEventListener('pageshow', onVisibilityOrFocusResume);
  window.addEventListener('focus', onVisibilityOrFocusResume);
  ctx.addEventListener('statechange', onCtxStateChange);

  rawTrackFallbackMap.set(processedTrack, {
    rawTrack,
    getCtxState: () => ctx?.state || 'closed',
    resumeCtx: async () => {
      if (ctx && ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }
      return ctx?.state || 'closed';
    },
  });

  // Adaptive ambient noise gate loop (timer-based so it runs even when app/tab is minimized)
  const sampleRate = ctx.sampleRate || 48000;
  const binHz = sampleRate / analyser.fftSize;
  const speechMinBin = Math.max(1, Math.floor(240 / binHz));
  const speechMaxBin = Math.min(analyser.frequencyBinCount - 1, Math.ceil(4400 / binHz));
  const freqData = new Uint8Array(analyser.frequencyBinCount);
  const timeData = new Uint8Array(analyser.fftSize);
  const dbRange = analyser.maxDecibels - analyser.minDecibels;

  let noiseFloor = 0.0022;
  let holdUntil = 0;
  let gateOpen = true;
  let quietSince = 0;

  const gateTimer = window.setInterval(() => {
    if (!ctx || ctx.state === 'closed' || rawTrack.readyState === 'ended') return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
      return;
    }

    if (!rawTrack.enabled || !processedTrack.enabled) {
      noiseGate.gain.setTargetAtTime(0, ctx.currentTime, 0.012);
      return;
    }

    if (typeof document !== 'undefined' && document.hidden) {
      noiseGate.gain.setTargetAtTime(1.0, ctx.currentTime, 0.02);
      return;
    }

    analyser.getByteFrequencyData(freqData);
    analyser.getByteTimeDomainData(timeData);

    // Measure linear energy specifically in the human vocal band (240 Hz - 4400 Hz)
    let bandEnergy = 0;
    let bandCount = 0;
    for (let i = speechMinBin; i <= speechMaxBin; i += 1) {
      const db = analyser.minDecibels + (freqData[i] / 255) * dbRange;
      const lin = Math.pow(10, db / 20);
      bandEnergy += lin * lin;
      bandCount += 1;
    }
    const speechRms = Math.sqrt(bandEnergy / Math.max(1, bandCount));

    let timeEnergy = 0;
    let timeCount = 0;
    for (let i = 0; i < timeData.length; i += 2) {
      const sample = (timeData[i] - 128) / 128;
      timeEnergy += sample * sample;
      timeCount += 1;
    }
    const timeRms = Math.sqrt(timeEnergy / Math.max(1, timeCount));

    const nowMs = performance.now();
    // Gentle thresholds + generous 520ms hold so soft speech never cuts out or clips syllables
    const openThreshold = Math.max(0.0038, noiseFloor * 2.05);
    const closeThreshold = Math.max(0.0024, noiseFloor * 1.45);
    const isSpeaking = speechRms >= openThreshold || timeRms >= openThreshold * 1.35;

    if (isSpeaking) {
      holdUntil = nowMs + 520;
      quietSince = 0;
      gateOpen = true;
      noiseGate.gain.setTargetAtTime(1.0, ctx.currentTime, 0.008);
      if (speechRms < noiseFloor * 1.15) {
        noiseFloor = Math.max(0.0008, noiseFloor * 0.96 + speechRms * 0.04);
      }
    } else if (nowMs < holdUntil || (gateOpen && speechRms >= closeThreshold)) {
      noiseGate.gain.setTargetAtTime(1.0, ctx.currentTime, 0.015);
    } else {
      if (quietSince === 0) quietSince = nowMs;
      gateOpen = false;
      // Smoothly attenuate room noise (~19 dB) instead of hard-muting so conversation flows naturally
      noiseGate.gain.setTargetAtTime(0.11, ctx.currentTime, 0.08);
      if (nowMs - quietSince > 420) {
        const clampedSample = Math.min(0.03, Math.max(0.0008, speechRms));
        noiseFloor = noiseFloor * 0.94 + clampedSample * 0.06;
      }
    }
  }, 20);

  let cleaned = false;
  const origProcessedStop = processedTrack.stop.bind(processedTrack);
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    document.removeEventListener('visibilitychange', onVisibilityOrFocusResume);
    window.removeEventListener('pageshow', onVisibilityOrFocusResume);
    window.removeEventListener('focus', onVisibilityOrFocusResume);
    ctx?.removeEventListener('statechange', onCtxStateChange);
    rawTrackFallbackMap.delete(processedTrack);
    window.clearInterval(gateTimer);
    try {
      source.disconnect();
      highpass.disconnect();
      lowMidCut.disconnect();
      presenceBoost.disconnect();
      airShelf.disconnect();
      hissLowpass.disconnect();
      noiseGate.disconnect();
      compressor.disconnect();
      makeupGain.disconnect();
      limiter.disconnect();
    } catch {
      // ignore disconnect errors
    }
    if (ctx && ctx.state !== 'closed') {
      void ctx.close().catch(() => {});
    }
    if (rawTrack.readyState !== 'ended') {
      rawTrack.stop();
    }
  };

  processedTrack.stop = () => {
    cleanup();
    origProcessedStop();
  };

  rawTrack.addEventListener('ended', cleanup, { once: true });
  processedTrack.addEventListener('ended', cleanup, { once: true });

  return processedTrack;
}

/**
 * Replaces raw audio tracks on a MediaStream with studio noise-suppressed HD audio tracks
 * while preserving any video tracks intact.
 */
export function enhanceMediaStreamAudio(stream: MediaStream): MediaStream {
  const audioTracks = stream.getAudioTracks();
  if (audioTracks.length === 0) return stream;

  const videoTracks = stream.getVideoTracks();
  const enhancedAudio = audioTracks.map((t) => enhanceAudioTrackWithStudioNs(t));

  // If no DSP replacement occurred, return original stream directly
  if (enhancedAudio.every((t, idx) => t === audioTracks[idx])) {
    return stream;
  }

  return new MediaStream([...enhancedAudio, ...videoTracks]);
}

/**
 * Acquires a microphone-only MediaStream with maximum hardware + Web Audio DSP noise suppression
 * and 48kHz HD vocal clarity.
 */
export async function acquireHdAudioStream(
  opts: HdAudioCaptureOptions = {}
): Promise<MediaStream> {
  const candidates = buildMaxNsAudioConstraintCandidates(opts.channelCount ?? 1);
  let rawStream: MediaStream | null = null;
  let lastErr: unknown = null;

  for (const audioConstraint of candidates) {
    try {
      rawStream = await navigator.mediaDevices.getUserMedia({
        audio: audioConstraint,
        video: false,
      });
      if (rawStream.getAudioTracks().length > 0) break;
    } catch (err) {
      lastErr = err;
      const name = (err as { name?: string })?.name;
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        throw err;
      }
    }
  }

  if (!rawStream) {
    throw lastErr || new Error('Microphone unavailable');
  }

  if (opts.dspNoiseSuppression === false) {
    return rawStream;
  }

  return enhanceMediaStreamAudio(rawStream);
}

/**
 * Picks the best supported HD audio MediaRecorder MIME type (preferring 48kHz Opus).
 */
export function pickHdAudioRecorderMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return undefined;
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/ogg;codecs=opus',
    'audio/mp4;codecs=mp4a.40.2',
    'audio/mp4',
    'audio/webm',
    'audio/ogg',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return undefined;
}

/**
 * Upgrades Opus audio encoding lines in an SDP offer/answer for 48kHz fullband HD clarity,
 * strong packet-loss resilience (in-band FEC), and uninterrupted voice presence.
 */
export function boostAudioSdpOpus(sdp: string, maxBitrateBps = 64000): string {
  if (!sdp || !sdp.includes('m=audio')) return sdp;

  const opusPtMatch = sdp.match(/a=rtpmap:(\d+)\s+opus\/48000/i);
  if (!opusPtMatch) return sdp;
  const pt = opusPtMatch[1];

  const fmtpRegex = new RegExp(`^(a=fmtp:${pt}\\s+)(.+)$`, 'm');
  if (fmtpRegex.test(sdp)) {
    return sdp.replace(fmtpRegex, (_match, prefix: string, params: string) => {
      const additions: string[] = [];
      if (!params.includes('maxaveragebitrate')) additions.push(`maxaveragebitrate=${maxBitrateBps}`);
      if (!params.includes('maxplaybackrate')) additions.push('maxplaybackrate=48000');
      if (!params.includes('sprop-maxcapturerate')) additions.push('sprop-maxcapturerate=48000');
      if (!params.includes('useinbandfec')) additions.push('useinbandfec=1');
      if (!params.includes('usedtx')) additions.push('usedtx=0');
      if (!params.includes('stereo')) additions.push('stereo=0');
      return additions.length > 0 ? `${prefix}${params};${additions.join(';')}` : `${prefix}${params}`;
    });
  }

  return sdp.replace(
    new RegExp(`(a=rtpmap:${pt}\\s+opus\\/48000[^\\r\\n]*)`, 'i'),
    `$1\r\na=fmtp:${pt} minptime=10;useinbandfec=1;usedtx=0;maxaveragebitrate=${maxBitrateBps};maxplaybackrate=48000;sprop-maxcapturerate=48000`
  );
}

/**
 * Configures audio RTCRtpSender encodings to adaptively maintain clear uninterrupted HD voice
 * with top network priority over video traffic.
 */
export function tuneAudioSendersForHD(pc: RTCPeerConnection, maxBitrateBps = 64_000): void {
  for (const sender of pc.getSenders()) {
    if (!sender.track || sender.track.kind !== 'audio') continue;
    try {
      if ('contentHint' in sender.track) {
        sender.track.contentHint = 'speech';
      }
    } catch {
      // ignore
    }

    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      params.encodings[0].maxBitrate = maxBitrateBps;
      (
        params.encodings[0] as RTCRtpEncodingParameters & { networkPriority?: string }
      ).networkPriority = 'high';
      void sender.setParameters(params).catch(() => {
        // Retry with just maxBitrate if browser rejects networkPriority
        try {
          const fallbackParams = sender.getParameters();
          if (!fallbackParams.encodings || fallbackParams.encodings.length === 0) {
            fallbackParams.encodings = [{}];
          }
          fallbackParams.encodings[0].maxBitrate = maxBitrateBps;
          void sender.setParameters(fallbackParams).catch(() => {});
        } catch {
          // ignore
        }
      });
    } catch {
      // Ignore browsers that reject audio setParameters
    }
  }
}
