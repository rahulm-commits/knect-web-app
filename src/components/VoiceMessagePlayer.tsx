import React, { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';

export const WAVEFORM_BAR_COUNT = 28;

export function formatVoiceClock(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return '0:00';
  const secs = Math.floor(totalSeconds);
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function isAudioMediaUrl(url?: string): boolean {
  return Boolean(url && url.startsWith('data:audio/'));
}

function fallbackPeaksFromSeed(seedStr: string, count = WAVEFORM_BAR_COUNT): number[] {
  let hash = 2166136261;
  for (let i = 0; i < Math.min(seedStr.length, 160); i++) {
    hash ^= seedStr.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const peaks: number[] = [];
  for (let i = 0; i < count; i++) {
    hash ^= (i + 1) * 31;
    hash = Math.imul(hash, 16777619);
    const val = ((hash >>> 0) % 72) + 20;
    peaks.push(val / 100);
  }
  return peaks;
}

interface DecodedWaveform {
  peaks: number[];
  duration: number;
}

const decodedWaveformCache = new Map<string, DecodedWaveform>();
let sharedDecodeCtx: AudioContext | null = null;

function getSharedDecodeContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (sharedDecodeCtx && sharedDecodeCtx.state !== 'closed') return sharedDecodeCtx;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    sharedDecodeCtx = new Ctor();
    return sharedDecodeCtx;
  } catch {
    return null;
  }
}

async function decodeWaveformFromDataUrl(src: string): Promise<DecodedWaveform | null> {
  const cached = decodedWaveformCache.get(src);
  if (cached) return cached;

  const ctx = getSharedDecodeContext();
  if (!ctx) return null;

  try {
    const commaIdx = src.indexOf(',');
    if (commaIdx === -1) return null;
    const base64 = src.slice(commaIdx + 1);
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const buffer = await ctx.decodeAudioData(bytes.buffer.slice(0));
    const channel = buffer.getChannelData(0);
    const peaks: number[] = [];
    const blockSize = Math.max(1, Math.floor(channel.length / WAVEFORM_BAR_COUNT));
    let maxPeak = 0.01;

    for (let i = 0; i < WAVEFORM_BAR_COUNT; i++) {
      const start = i * blockSize;
      const end = Math.min(channel.length, start + blockSize);
      let peak = 0;
      const stride = Math.max(1, Math.floor((end - start) / 48));
      for (let j = start; j < end; j += stride) {
        const abs = Math.abs(channel[j]);
        if (abs > peak) peak = abs;
      }
      if (peak > maxPeak) maxPeak = peak;
      peaks.push(peak);
    }

    const normalized = peaks.map((p) =>
      Math.min(1, Math.max(0.18, Math.pow(p / maxPeak, 0.72)))
    );
    const result: DecodedWaveform = {
      peaks: normalized,
      duration: Number.isFinite(buffer.duration) ? buffer.duration : 0,
    };
    decodedWaveformCache.set(src, result);
    return result;
  } catch {
    return null;
  }
}

export const VoiceMessagePlayer: React.FC<{ src: string; isMine: boolean }> = ({
  src,
  isMine,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<1 | 1.5 | 2>(1);
  const [peaks, setPeaks] = useState<number[]>(() => fallbackPeaksFromSeed(src));

  useEffect(() => {
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setPlaybackRate(1);
    setPeaks(fallbackPeaksFromSeed(src));

    let cancelled = false;
    void decodeWaveformFromDataUrl(src).then((res) => {
      if (cancelled || !res) return;
      setPeaks(res.peaks);
      if (res.duration > 0) {
        setDuration(res.duration);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [src]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el) return;
    if (playing) {
      el.pause();
      setPlaying(false);
    } else {
      el.playbackRate = playbackRate;
      el.play()
        .then(() => setPlaying(true))
        .catch(() => setPlaying(false));
    }
  };

  const handleSeekByFraction = (fraction: number) => {
    const el = audioRef.current;
    const total = Number.isFinite(duration) && duration > 0 ? duration : el?.duration || 0;
    if (!el || !Number.isFinite(total) || total <= 0) return;
    const clamped = Math.min(1, Math.max(0, fraction));
    el.currentTime = clamped * total;
    setCurrentTime(el.currentTime);
  };

  const cycleSpeed = () => {
    setPlaybackRate((prev) => (prev === 1 ? 1.5 : prev === 1.5 ? 2 : 1));
  };

  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const progress = safeDuration > 0 ? Math.min(1, currentTime / safeDuration) : 0;
  const displayTime =
    playing || currentTime > 0
      ? formatVoiceClock(safeDuration > 0 ? Math.max(0, safeDuration - currentTime) : currentTime)
      : formatVoiceClock(safeDuration);

  return (
    <div className="flex items-center gap-2.5 min-w-[220px] sm:min-w-[250px] py-0.5 select-none">
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onDurationChange={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onTimeUpdate={(e) => {
          setCurrentTime(e.currentTarget.currentTime);
        }}
        onEnded={() => {
          setPlaying(false);
          setCurrentTime(0);
        }}
      />

      <button
        type="button"
        onClick={togglePlay}
        aria-label={playing ? 'Pause voice message' : 'Play voice message'}
        className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 cursor-pointer active:scale-95 transition-transform ${
          isMine
            ? 'bg-white text-violet-700 hover:bg-zinc-100'
            : 'bg-violet-500 text-white hover:bg-violet-400'
        }`}
      >
        {playing ? (
          <Pause className="w-4 h-4 fill-current" />
        ) : (
          <Play className="w-4 h-4 ml-0.5 fill-current" />
        )}
      </button>

      <div className="flex-1 min-w-0 flex flex-col gap-1">
        <div
          role="slider"
          tabIndex={0}
          aria-label="Voice message waveform"
          aria-valuemin={0}
          aria-valuemax={Math.round(safeDuration || 1)}
          aria-valuenow={Math.round(currentTime)}
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const frac = (e.clientX - rect.left) / Math.max(1, rect.width);
            handleSeekByFraction(frac);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') handleSeekByFraction(progress + 0.1);
            if (e.key === 'ArrowLeft') handleSeekByFraction(progress - 0.1);
          }}
          className="h-7 flex items-center gap-[2.5px] cursor-pointer"
        >
          {peaks.map((amp, idx) => {
            const barFrac = (idx + 0.5) / peaks.length;
            const active = barFrac <= progress;
            return (
              <span
                key={idx}
                style={{ height: `${Math.round(amp * 100)}%` }}
                className={`flex-1 min-w-[2px] rounded-full transition-colors duration-100 ${
                  active
                    ? isMine
                      ? 'bg-white'
                      : 'bg-violet-400'
                    : isMine
                      ? 'bg-white/35'
                      : 'bg-white/20'
                }`}
              />
            );
          })}
        </div>

        <div className="flex items-center justify-between text-[11px] font-mono-tabular leading-none">
          <span className={isMine ? 'text-white/85' : 'text-zinc-400'}>{displayTime}</span>
          <button
            type="button"
            onClick={cycleSpeed}
            aria-label={`Playback speed ${playbackRate}x`}
            className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold cursor-pointer transition-colors ${
              isMine
                ? 'bg-white/20 hover:bg-white/30 text-white'
                : 'bg-white/10 hover:bg-white/20 text-zinc-200'
            }`}
          >
            {playbackRate}x
          </button>
        </div>
      </div>
    </div>
  );
};
