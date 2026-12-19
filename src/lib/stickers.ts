export const MAX_STICKER_IMAGE_CHARS = 200000;
export const MAX_STICKER_AUDIO_CHARS = 200000;

export interface StickerSoundPreset {
  id: string;
  label: string;
  audioUrl: string;
  durationMs: number;
}

export interface BuiltinStickerItem {
  id: string;
  name: string;
  packId: string;
  packName: string;
  imageUrl: string;
  audioUrl: string;
  tags: string[];
}

export interface BuiltinStickerPack {
  id: string;
  name: string;
  iconSvgUrl: string;
  stickers: BuiltinStickerItem[];
}

export const STICKER_SOUND_PRESETS: StickerSoundPreset[] = [
  { id: 'pop', label: 'Muah Kiss', audioUrl: 'preset:pop', durationMs: 580 },
  { id: 'tada', label: 'Celebration', audioUrl: 'preset:tada', durationMs: 1150 },
  { id: 'airhorn', label: 'Hype Horn', audioUrl: 'preset:airhorn', durationMs: 1150 },
  { id: 'rimshot', label: 'Ba-Dum-Tss', audioUrl: 'preset:rimshot', durationMs: 1050 },
  { id: 'applause', label: 'Clap Cheer', audioUrl: 'preset:applause', durationMs: 1350 },
  { id: 'laugh', label: 'Haha Laugh', audioUrl: 'preset:laugh', durationMs: 1050 },
  { id: 'wow', label: 'Mind Blown', audioUrl: 'preset:wow', durationMs: 1150 },
  { id: 'sad', label: 'Womp Womp', audioUrl: 'preset:sad', durationMs: 1400 },
];

let stickerAudioCtx: AudioContext | null = null;
let activeHtmlAudio: HTMLAudioElement | null = null;
let activePlayTimer: ReturnType<typeof setTimeout> | null = null;

function getStickerAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (stickerAudioCtx && stickerAudioCtx.state !== 'closed') return stickerAudioCtx;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  stickerAudioCtx = new Ctor();
  return stickerAudioCtx;
}

export function stopStickerSound(): void {
  if (activePlayTimer) {
    clearTimeout(activePlayTimer);
    activePlayTimer = null;
  }
  if (activeHtmlAudio) {
    try {
      activeHtmlAudio.pause();
      activeHtmlAudio.currentTime = 0;
    } catch {
      // ignore
    }
    activeHtmlAudio = null;
  }
}

function playPresetSound(presetId: string): number {
  const ctx = getStickerAudioContext();
  if (!ctx) return 0;

  const run = () => {
    if (ctx.state !== 'running') return;
    const now = ctx.currentTime;

    const note = (
      freqStart: number,
      freqEnd: number,
      delaySec: number,
      durSec: number,
      gainVal: number,
      type: OscillatorType = 'sine',
      filterOpts?: { kind: BiquadFilterType; freqStart: number; freqEnd?: number; q?: number }
    ) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(Math.max(20, freqStart), now + delaySec);
      if (freqEnd !== freqStart) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + delaySec + durSec);
      }
      g.gain.setValueAtTime(0.0001, now + delaySec);
      g.gain.linearRampToValueAtTime(gainVal, now + delaySec + Math.min(0.018, durSec * 0.25));
      g.gain.exponentialRampToValueAtTime(0.0001, now + delaySec + durSec);

      if (filterOpts) {
        const filter = ctx.createBiquadFilter();
        filter.type = filterOpts.kind;
        filter.Q.setValueAtTime(filterOpts.q ?? 1.5, now + delaySec);
        filter.frequency.setValueAtTime(filterOpts.freqStart, now + delaySec);
        if (filterOpts.freqEnd && filterOpts.freqEnd !== filterOpts.freqStart) {
          filter.frequency.exponentialRampToValueAtTime(
            Math.max(40, filterOpts.freqEnd),
            now + delaySec + durSec
          );
        }
        osc.connect(filter);
        filter.connect(g);
      } else {
        osc.connect(g);
      }
      g.connect(ctx.destination);
      osc.start(now + delaySec);
      osc.stop(now + delaySec + durSec + 0.03);
    };

    const noiseBurst = (
      delaySec: number,
      durSec: number,
      filterHz: number,
      gainVal: number,
      q = 1.4,
      filterType: BiquadFilterType = 'bandpass',
      sweepEndHz?: number
    ) => {
      const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * durSec));
      const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < sampleCount; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const filter = ctx.createBiquadFilter();
      filter.type = filterType;
      filter.Q.setValueAtTime(q, now + delaySec);
      filter.frequency.setValueAtTime(filterHz, now + delaySec);
      if (sweepEndHz && sweepEndHz !== filterHz) {
        filter.frequency.exponentialRampToValueAtTime(
          Math.max(60, sweepEndHz),
          now + delaySec + durSec
        );
      }
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now + delaySec);
      g.gain.linearRampToValueAtTime(gainVal, now + delaySec + Math.min(0.006, durSec * 0.2));
      g.gain.exponentialRampToValueAtTime(0.0001, now + delaySec + durSec);
      src.connect(filter);
      filter.connect(g);
      g.connect(ctx.destination);
      src.start(now + delaySec);
      src.stop(now + delaySec + durSec + 0.02);
    };

    switch (presetId) {
      case 'pop':
        // Realistic "mm-MUAH!" kiss: lip suction draw -> wet smack pop -> breathy release
        noiseBurst(0, 0.11, 1400, 0.09, 3.0, 'bandpass', 2400);
        note(240, 420, 0.01, 0.1, 0.05, 'sine');
        // Wet lip smooch smack transient
        noiseBurst(0.115, 0.038, 2350, 0.44, 5.5, 'bandpass', 1500);
        note(1580, 310, 0.115, 0.06, 0.28, 'sine');
        // Soft airy "muaaah" tail
        noiseBurst(0.155, 0.19, 3100, 0.16, 1.8, 'bandpass', 1900);
        note(640, 460, 0.155, 0.16, 0.07, 'sine');
        break;
      case 'tada':
        // Confetti popper burst + triumphant celebration fanfare chord
        noiseBurst(0, 0.09, 1800, 0.34, 1.2, 'bandpass', 700);
        note(190, 68, 0, 0.09, 0.24, 'sine');
        note(523.25, 523.25, 0.06, 0.13, 0.12, 'sawtooth', { kind: 'lowpass', freqStart: 2500 });
        note(659.25, 659.25, 0.17, 0.13, 0.12, 'sawtooth', { kind: 'lowpass', freqStart: 2700 });
        note(783.99, 783.99, 0.28, 0.14, 0.13, 'sawtooth', { kind: 'lowpass', freqStart: 2900 });
        note(523.25, 523.25, 0.4, 0.62, 0.09, 'triangle');
        note(659.25, 659.25, 0.4, 0.62, 0.09, 'triangle');
        note(783.99, 783.99, 0.4, 0.62, 0.09, 'triangle');
        note(1046.5, 1046.5, 0.4, 0.66, 0.15, 'sawtooth', {
          kind: 'lowpass',
          freqStart: 3200,
          freqEnd: 1400,
        });
        break;
      case 'airhorn':
        // Authentic stadium / DJ triple airhorn ("ba-ba-BAAAAB!")
        for (const offset of [0, 0.15, 0.31]) {
          const dur = offset === 0.31 ? 0.72 : 0.11;
          for (const freq of [349.23, 440, 523.25]) {
            note(freq, freq * 0.992, offset, dur, 0.08, 'sawtooth', {
              kind: 'lowpass',
              freqStart: 2900,
              freqEnd: 1700,
              q: 2.2,
            });
            note(freq * 1.007, freq, offset, dur, 0.06, 'sawtooth', {
              kind: 'lowpass',
              freqStart: 2600,
              freqEnd: 1500,
            });
          }
        }
        break;
      case 'rimshot':
        // Comedy "Ba-Dum-Tss!": snare hit -> tom -> metallic hi-hat crash shimmer
        note(205, 118, 0, 0.095, 0.24, 'sine');
        noiseBurst(0, 0.09, 2600, 0.24, 1.4, 'highpass');
        note(170, 74, 0.17, 0.12, 0.26, 'sine');
        noiseBurst(0.17, 0.06, 1200, 0.16, 1.5, 'bandpass');
        // Metallic cymbal shimmer (inharmonic oscillators + crisp highpass hiss)
        for (const f of [820, 1216, 1476, 2088, 2160, 3140]) {
          note(f, f, 0.35, 0.52, 0.032, 'square', { kind: 'highpass', freqStart: 4800 });
        }
        noiseBurst(0.35, 0.62, 6200, 0.24, 0.9, 'highpass');
        break;
      case 'applause': {
        // Layered human hand-claps (zero tonal synth beeps)
        const clapCount = 24;
        for (let i = 0; i < clapCount; i++) {
          const jitter = ((i * 37) % 19) * 0.0022;
          const t = i * 0.048 + jitter;
          const env = i < 4 ? 0.65 + i * 0.1 : i > 17 ? Math.max(0.25, 1 - (i - 17) * 0.12) : 1;
          const center = 1150 + ((i * 290) % 1150);
          noiseBurst(t, 0.028, center, 0.22 * env, 2.2, 'bandpass');
          noiseBurst(t + 0.011, 0.024, center + 380, 0.15 * env, 2.0, 'bandpass');
        }
        break;
      }
      case 'laugh': {
        // Playful rhythmic "Ha-ha-ha-ha-ha!" vocal formant bursts
        const haNotes = [
          { t: 0.0, f0: 255, f1: 175, dur: 0.13 },
          { t: 0.17, f0: 240, f1: 165, dur: 0.13 },
          { t: 0.34, f0: 225, f1: 155, dur: 0.13 },
          { t: 0.51, f0: 210, f1: 145, dur: 0.13 },
          { t: 0.69, f0: 275, f1: 165, dur: 0.22 },
        ];
        for (const h of haNotes) {
          note(h.f0, h.f1, h.t, h.dur, 0.22, 'sawtooth', {
            kind: 'bandpass',
            freqStart: 880,
            freqEnd: 720,
            q: 3.4,
          });
          note(h.f0 * 2, h.f1 * 2, h.t, h.dur, 0.09, 'triangle', {
            kind: 'bandpass',
            freqStart: 1350,
            q: 2.5,
          });
          noiseBurst(h.t, h.dur * 0.75, 1600, 0.1, 2.0, 'bandpass');
        }
        break;
      }
      case 'wow':
        // Vocal "Whoooa!" rise + cosmic mind-blown sub-bass explosion
        note(175, 420, 0, 0.26, 0.18, 'sawtooth', {
          kind: 'bandpass',
          freqStart: 700,
          freqEnd: 1550,
          q: 3.0,
        });
        note(420, 310, 0.24, 0.22, 0.15, 'sawtooth', {
          kind: 'bandpass',
          freqStart: 1450,
          freqEnd: 820,
          q: 2.5,
        });
        // Deep mind-blown boom
        note(130, 32, 0.36, 0.68, 0.3, 'sine');
        noiseBurst(0.36, 0.72, 3400, 0.28, 0.9, 'lowpass', 180);
        break;
      case 'sad':
        // Muted brass sad trombone: "Wah-wah-wah-waaaah..."
        note(293.66, 285, 0.0, 0.26, 0.16, 'sawtooth', {
          kind: 'lowpass',
          freqStart: 1150,
          freqEnd: 650,
          q: 2.2,
        });
        note(277.18, 268, 0.29, 0.26, 0.16, 'sawtooth', {
          kind: 'lowpass',
          freqStart: 1080,
          freqEnd: 600,
          q: 2.2,
        });
        note(261.63, 252, 0.58, 0.26, 0.16, 'sawtooth', {
          kind: 'lowpass',
          freqStart: 1000,
          freqEnd: 560,
          q: 2.2,
        });
        note(246.94, 188, 0.87, 0.5, 0.18, 'sawtooth', {
          kind: 'lowpass',
          freqStart: 980,
          freqEnd: 420,
          q: 2.5,
        });
        break;
      default:
        note(520, 780, 0, 0.2, 0.16, 'sine');
        break;
    }
  };

  if (ctx.state === 'suspended') {
    void ctx.resume().then(run).catch(() => {});
  } else {
    run();
  }

  const found = STICKER_SOUND_PRESETS.find((p) => p.id === presetId);
  return found?.durationMs ?? 900;
}

export async function playStickerSound(
  audioUrl?: string,
  onEnded?: () => void
): Promise<boolean> {
  if (!audioUrl) return false;
  stopStickerSound();

  if (audioUrl.startsWith('preset:')) {
    const presetId = audioUrl.slice('preset:'.length);
    const dur = playPresetSound(presetId);
    if (onEnded) {
      activePlayTimer = setTimeout(() => {
        activePlayTimer = null;
        onEnded();
      }, dur);
    }
    return true;
  }

  if (typeof Audio === 'undefined') return false;
  try {
    const el = new Audio(audioUrl);
    el.volume = 1;
    activeHtmlAudio = el;
    el.onended = () => {
      if (activeHtmlAudio === el) activeHtmlAudio = null;
      onEnded?.();
    };
    el.onerror = () => {
      if (activeHtmlAudio === el) activeHtmlAudio = null;
      onEnded?.();
    };
    await el.play();
    return true;
  } catch {
    activeHtmlAudio = null;
    onEnded?.();
    return false;
  }
}

export function describeStickerSound(audioUrl?: string): string | null {
  if (!audioUrl) return null;
  if (audioUrl.startsWith('preset:')) {
    const id = audioUrl.slice('preset:'.length);
    return STICKER_SOUND_PRESETS.find((p) => p.id === id)?.label || 'Sound SFX';
  }
  return 'Custom Sound';
}

function makeStickerSvgDataUrl(opts: {
  bgStart: string;
  bgEnd: string;
  emoji: string;
  banner?: string;
  accent?: string;
  hasSound?: boolean;
}): string {
  const banner = opts.banner
    ? `<g transform="translate(128, 198)">
         <rect x="-86" y="-20" width="172" height="36" rx="18" fill="${opts.accent || '#111827'}" stroke="#FFFFFF" stroke-width="5"/>
         <text x="0" y="5" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-weight="900" font-size="20" fill="#FFFFFF" letter-spacing="1">${opts.banner}</text>
       </g>`
    : '';

  const soundBadge = opts.hasSound
    ? `<g transform="translate(212, 46)">
         <circle cx="0" cy="0" r="22" fill="#10B981" stroke="#FFFFFF" stroke-width="4"/>
         <path d="M-8 -4 L-3 -4 L4 -10 L4 10 L-3 4 L-8 4 Z" fill="#FFFFFF"/>
         <path d="M8 -5 Q12 0 8 5" fill="none" stroke="#FFFFFF" stroke-width="3" stroke-linecap="round"/>
       </g>`
    : '';

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${opts.bgStart}"/>
        <stop offset="100%" stop-color="${opts.bgEnd}"/>
      </linearGradient>
    </defs>
    <circle cx="128" cy="128" r="102" fill="url(#g)" stroke="#FFFFFF" stroke-width="10"/>
    <text x="128" y="148" text-anchor="middle" font-size="110" font-family="Apple Color Emoji, Segoe UI Emoji, Noto Color Emoji, sans-serif">${opts.emoji}</text>
    ${banner}
    ${soundBadge}
  </svg>`;

  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export const BUILTIN_STICKER_PACKS: BuiltinStickerPack[] = [
  {
    id: 'sound_vibes',
    name: 'Sound Vibes',
    iconSvgUrl: makeStickerSvgDataUrl({
      bgStart: '#10B981',
      bgEnd: '#059669',
      emoji: '🔊',
      hasSound: true,
    }),
    stickers: [
      {
        id: 'builtin_sound_airhorn',
        name: 'Hype Horn',
        packId: 'sound_vibes',
        packName: 'Sound Vibes',
        imageUrl: makeStickerSvgDataUrl({
          bgStart: '#F97316',
          bgEnd: '#DC2626',
          emoji: '📣',
          banner: 'HYPE!',
          accent: '#18181B',
          hasSound: true,
        }),
        audioUrl: 'preset:airhorn',
        tags: ['horn', 'hype', 'party', 'sound'],
      },
      {
        id: 'builtin_sound_pop',
        name: 'Muah Kiss',
        packId: 'sound_vibes',
        packName: 'Sound Vibes',
        imageUrl: makeStickerSvgDataUrl({
          bgStart: '#EC4899',
          bgEnd: '#BE185D',
          emoji: '😘',
          banner: 'MUAH!',
          accent: '#831843',
          hasSound: true,
        }),
        audioUrl: 'preset:pop',
        tags: ['kiss', 'love', 'muah', 'pop'],
      },
      {
        id: 'builtin_sound_tada',
        name: 'GG Party',
        packId: 'sound_vibes',
        packName: 'Sound Vibes',
        imageUrl: makeStickerSvgDataUrl({
          bgStart: '#8B5CF6',
          bgEnd: '#4F46E5',
          emoji: '🥳',
          banner: 'LETS GO',
          accent: '#312E81',
          hasSound: true,
        }),
        audioUrl: 'preset:tada',
        tags: ['party', 'gg', 'win', 'celebrate'],
      },
      {
        id: 'builtin_sound_rimshot',
        name: 'Ba-Dum-Tss',
        packId: 'sound_vibes',
        packName: 'Sound Vibes',
        imageUrl: makeStickerSvgDataUrl({
          bgStart: '#F59E0B',
          bgEnd: '#D97706',
          emoji: '🥁',
          banner: 'BADUM TSS',
          accent: '#451A03',
          hasSound: true,
        }),
        audioUrl: 'preset:rimshot',
        tags: ['drum', 'joke', 'rimshot', 'funny'],
      },
      {
        id: 'builtin_sound_applause',
        name: 'Clap Clap',
        packId: 'sound_vibes',
        packName: 'Sound Vibes',
        imageUrl: makeStickerSvgDataUrl({
          bgStart: '#14B8A6',
          bgEnd: '#0F766E',
          emoji: '👏',
          banner: 'BRAVO!',
          accent: '#134E4A',
          hasSound: true,
        }),
        audioUrl: 'preset:applause',
        tags: ['clap', 'bravo', 'applause'],
      },
      {
        id: 'builtin_sound_laugh',
        name: 'Haha LOL',
        packId: 'sound_vibes',
        packName: 'Sound Vibes',
        imageUrl: makeStickerSvgDataUrl({
          bgStart: '#EAB308',
          bgEnd: '#CA8A04',
          emoji: '😂',
          banner: 'HAHAHA',
          accent: '#713F12',
          hasSound: true,
        }),
        audioUrl: 'preset:laugh',
        tags: ['lol', 'haha', 'laugh', 'funny'],
      },
      {
        id: 'builtin_sound_wow',
        name: 'Mind Blown',
        packId: 'sound_vibes',
        packName: 'Sound Vibes',
        imageUrl: makeStickerSvgDataUrl({
          bgStart: '#06B6D4',
          bgEnd: '#2563EB',
          emoji: '🤯',
          banner: 'WHOA!',
          accent: '#1E3A8A',
          hasSound: true,
        }),
        audioUrl: 'preset:wow',
        tags: ['wow', 'shock', 'whoa'],
      },
      {
        id: 'builtin_sound_sad',
        name: 'Womp Womp',
        packId: 'sound_vibes',
        packName: 'Sound Vibes',
        imageUrl: makeStickerSvgDataUrl({
          bgStart: '#64748B',
          bgEnd: '#334155',
          emoji: '🫠',
          banner: 'OOF...',
          accent: '#0F172A',
          hasSound: true,
        }),
        audioUrl: 'preset:sad',
        tags: ['oof', 'sad', 'fail', 'womp'],
      },
    ],
  },
  {
    id: 'mood_reactions',
    name: 'Mood Pack',
    iconSvgUrl: makeStickerSvgDataUrl({
      bgStart: '#8B5CF6',
      bgEnd: '#6D28D9',
      emoji: '🔥',
    }),
    stickers: [
      {
        id: 'builtin_mood_fire',
        name: 'On Fire',
        packId: 'mood_reactions',
        packName: 'Mood Pack',
        imageUrl: makeStickerSvgDataUrl({
          bgStart: '#FB923C',
          bgEnd: '#EA580C',
          emoji: '🔥',
          banner: 'LIT!',
          accent: '#7C2D12',
        }),
        audioUrl: '',
        tags: ['fire', 'lit', 'hot'],
      },
      {
        id: 'builtin_mood_love',
        name: 'Heart Eyes',
        packId: 'mood_reactions',
        packName: 'Mood Pack',
        imageUrl: makeStickerSvgDataUrl({
          bgStart: '#F43F5E',
          bgEnd: '#E11D48',
          emoji: '😍',
          banner: 'LOVE IT',
          accent: '#881337',
        }),
        audioUrl: '',
        tags: ['love', 'heart', 'cute'],
      },
      {
        id: 'builtin_mood_100',
        name: '100 Percent',
        packId: 'mood_reactions',
        packName: 'Mood Pack',
        imageUrl: makeStickerSvgDataUrl({
          bgStart: '#22C55E',
          bgEnd: '#15803D',
          emoji: '💯',
          banner: 'FACTS',
          accent: '#14532D',
        }),
        audioUrl: '',
        tags: ['100', 'facts', 'real'],
      },
      {
        id: 'builtin_mood_cool',
        name: 'Chill Vibes',
        packId: 'mood_reactions',
        packName: 'Mood Pack',
        imageUrl: makeStickerSvgDataUrl({
          bgStart: '#3B82F6',
          bgEnd: '#1D4ED8',
          emoji: '😎',
          banner: 'CHILL',
          accent: '#1E3A8A',
        }),
        audioUrl: '',
        tags: ['cool', 'chill', 'swag'],
      },
      {
        id: 'builtin_mood_coffee',
        name: 'Morning Brew',
        packId: 'mood_reactions',
        packName: 'Mood Pack',
        imageUrl: makeStickerSvgDataUrl({
          bgStart: '#A16207',
          bgEnd: '#713F12',
          emoji: '☕',
          banner: 'GM!',
          accent: '#422006',
        }),
        audioUrl: '',
        tags: ['coffee', 'gm', 'morning'],
      },
      {
        id: 'builtin_mood_mic',
        name: 'Mic Drop',
        packId: 'mood_reactions',
        packName: 'Mood Pack',
        imageUrl: makeStickerSvgDataUrl({
          bgStart: '#A855F7',
          bgEnd: '#7E22CE',
          emoji: '🎤',
          banner: 'DROP',
          accent: '#3B0764',
        }),
        audioUrl: '',
        tags: ['mic', 'drop', 'boom'],
      },
      {
        id: 'builtin_mood_peace',
        name: 'Peace Out',
        packId: 'mood_reactions',
        packName: 'Mood Pack',
        imageUrl: makeStickerSvgDataUrl({
          bgStart: '#0EA5E9',
          bgEnd: '#0369A1',
          emoji: '✌️',
          banner: 'PEACE',
          accent: '#0C4A6E',
        }),
        audioUrl: '',
        tags: ['peace', 'bye', 'hi'],
      },
      {
        id: 'builtin_mood_sleepy',
        name: 'Goodnight',
        packId: 'mood_reactions',
        packName: 'Mood Pack',
        imageUrl: makeStickerSvgDataUrl({
          bgStart: '#4338CA',
          bgEnd: '#1E1B4B',
          emoji: '😴',
          banner: 'NIGHTY',
          accent: '#0F172A',
        }),
        audioUrl: '',
        tags: ['sleep', 'gn', 'night'],
      },
    ],
  },
];

export const ALL_BUILTIN_STICKERS: BuiltinStickerItem[] = BUILTIN_STICKER_PACKS.flatMap(
  (p) => p.stickers
);

export function loadRecentStickerIds(uid: string): string[] {
  if (typeof localStorage === 'undefined' || !uid) return [];
  try {
    const raw = localStorage.getItem(`knect_recent_stickers_${uid}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function saveRecentStickerId(uid: string, stickerId: string): string[] {
  const existing = loadRecentStickerIds(uid).filter((id) => id !== stickerId);
  const next = [stickerId, ...existing].slice(0, 24);
  if (typeof localStorage !== 'undefined' && uid) {
    try {
      localStorage.setItem(`knect_recent_stickers_${uid}`, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  }
  return next;
}

export async function encodeBlobToStickerDataUrl(
  blob: Blob,
  sizePx = 512,
  maxChars = MAX_STICKER_IMAGE_CHARS
): Promise<string> {
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode sticker image'));
      el.src = objectUrl;
    });

    const canvas = document.createElement('canvas');
    canvas.width = sizePx;
    canvas.height = sizePx;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');

    ctx.clearRect(0, 0, sizePx, sizePx);
    const ratio = Math.min(sizePx / Math.max(1, img.width), sizePx / Math.max(1, img.height));
    const drawW = img.width * ratio;
    const drawH = img.height * ratio;
    const dx = (sizePx - drawW) / 2;
    const dy = (sizePx - drawH) / 2;
    ctx.drawImage(img, dx, dy, drawW, drawH);

    return encodeCanvasToStickerDataUrl(canvas, maxChars);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function encodeCanvasToStickerDataUrl(
  canvas: HTMLCanvasElement,
  maxChars = MAX_STICKER_IMAGE_CHARS
): string {
  const formats: Array<{ mime: string; qualities: number[] }> = [
    { mime: 'image/webp', qualities: [0.88, 0.76, 0.62, 0.48] },
    { mime: 'image/png', qualities: [1] },
  ];

  for (const fmt of formats) {
    for (const q of fmt.qualities) {
      const dataUrl = canvas.toDataURL(fmt.mime, q);
      if (dataUrl.startsWith(`data:${fmt.mime}`) && dataUrl.length <= maxChars) {
        return dataUrl;
      }
    }
  }

  // Last resort: downscale to 384px WebP
  const small = document.createElement('canvas');
  small.width = 384;
  small.height = 384;
  const sctx = small.getContext('2d');
  if (sctx) {
    sctx.drawImage(canvas, 0, 0, 384, 384);
    const down = small.toDataURL('image/webp', 0.65);
    if (down.length <= maxChars) return down;
    return small.toDataURL('image/png');
  }

  return canvas.toDataURL('image/webp', 0.5);
}

export function blobToAudioDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read audio clip'));
      }
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read audio clip'));
    reader.readAsDataURL(blob);
  });
}

export interface ParsedImportSticker {
  id: string;
  name: string;
  imageUrl: string;
  audioUrl: string;
  selected: boolean;
}

export interface ParsedImportBundle {
  packName: string;
  items: ParsedImportSticker[];
  skippedCount: number;
}

async function inflateRawBytes(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('ZIP decompression is not supported in this browser.');
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  void writer.write(copy).then(() => writer.close());
  const buf = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(buf);
}

function guessMimeFromExt(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.ogg')) return 'audio/ogg';
  if (lower.endsWith('.m4a')) return 'audio/mp4';
  if (lower.endsWith('.webm')) return 'audio/webm';
  return 'application/octet-stream';
}

function cleanStickerTitle(rawName: string): string {
  const base = rawName.split('/').pop() || rawName;
  const noExt = base.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  if (!noExt) return 'Sticker';
  return noExt.slice(0, 48);
}

export async function parseZipStickerPack(file: File): Promise<ParsedImportBundle> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  // Locate End of Central Directory (0x06054b50) scanning backward up to 65KB
  let eocdOffset = -1;
  const minOffset = Math.max(0, bytes.length - 65558);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Could not open archive. Make sure it is a valid .wastickers or .zip pack.');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  let cdOffset = view.getUint32(eocdOffset + 16, true);
  const decoder = new TextDecoder('utf-8');

  let packName = cleanStickerTitle(file.name) || 'WhatsApp Pack';
  const imageFiles: Array<{ baseKey: string; filename: string; bytes: Uint8Array }> = [];
  const audioByBaseKey = new Map<string, string>();
  let skippedCount = 0;

  for (let idx = 0; idx < totalEntries && cdOffset + 46 <= bytes.length; idx++) {
    if (view.getUint32(cdOffset, true) !== 0x02014b50) break;
    const method = view.getUint16(cdOffset + 10, true);
    const compressedSize = view.getUint32(cdOffset + 20, true);
    const nameLen = view.getUint16(cdOffset + 28, true);
    const extraLen = view.getUint16(cdOffset + 30, true);
    const commentLen = view.getUint16(cdOffset + 32, true);
    const localHeaderOffset = view.getUint32(cdOffset + 42, true);

    const filename = decoder.decode(bytes.subarray(cdOffset + 46, cdOffset + 46 + nameLen));
    cdOffset += 46 + nameLen + extraLen + commentLen;

    if (filename.endsWith('/') || filename.startsWith('__MACOSX/')) continue;
    if (localHeaderOffset + 30 > bytes.length) continue;
    if (view.getUint32(localHeaderOffset, true) !== 0x04034b50) continue;

    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const compressedSlice = bytes.subarray(dataStart, dataStart + compressedSize);

    let entryBytes: Uint8Array;
    try {
      if (method === 0) {
        entryBytes = compressedSlice;
      } else if (method === 8) {
        entryBytes = await inflateRawBytes(compressedSlice);
      } else {
        skippedCount += 1;
        continue;
      }
    } catch {
      skippedCount += 1;
      continue;
    }

    const lower = filename.toLowerCase();
    if (lower.endsWith('title.txt')) {
      const t = decoder.decode(entryBytes).trim();
      if (t) packName = t.slice(0, 48);
      continue;
    }
    if (lower.endsWith('contents.json') || lower.endsWith('metadata.json')) {
      try {
        const meta = JSON.parse(decoder.decode(entryBytes)) as {
          name?: string;
          title?: string;
          sticker_packs?: Array<{ name?: string }>;
        };
        const candidate = meta.sticker_packs?.[0]?.name || meta.name || meta.title;
        if (candidate && typeof candidate === 'string') {
          packName = candidate.trim().slice(0, 48);
        }
      } catch {
        // ignore malformed metadata json
      }
      continue;
    }

    const baseKey = (filename.split('/').pop() || filename).replace(/\.[^.]+$/, '').toLowerCase();

    if (/\.(webp|png|jpe?g|gif)$/i.test(lower)) {
      if (baseKey === 'tray' && entryBytes.byteLength < 12000) {
        continue;
      }
      imageFiles.push({ baseKey, filename, bytes: entryBytes });
    } else if (/\.(mp3|wav|ogg|m4a|webm)$/i.test(lower)) {
      const mime = guessMimeFromExt(lower);
      const copy = new Uint8Array(entryBytes.byteLength);
      copy.set(entryBytes);
      const audioDataUrl = await blobToAudioDataUrl(new Blob([copy], { type: mime })).catch(() => '');
      if (audioDataUrl && audioDataUrl.length <= MAX_STICKER_AUDIO_CHARS) {
        audioByBaseKey.set(baseKey, audioDataUrl);
      }
    }
  }

  const items: ParsedImportSticker[] = [];
  for (const imgEntry of imageFiles.slice(0, 30)) {
    try {
      const mime = guessMimeFromExt(imgEntry.filename);
      const copy = new Uint8Array(imgEntry.bytes.byteLength);
      copy.set(imgEntry.bytes);
      const imageUrl = await encodeBlobToStickerDataUrl(new Blob([copy], { type: mime }));
      items.push({
        id: `imp_${Date.now()}_${items.length}_${Math.random().toString(36).slice(2, 6)}`,
        name: cleanStickerTitle(imgEntry.filename),
        imageUrl,
        audioUrl: audioByBaseKey.get(imgEntry.baseKey) || '',
        selected: true,
      });
    } catch {
      skippedCount += 1;
    }
  }

  return { packName, items, skippedCount };
}
