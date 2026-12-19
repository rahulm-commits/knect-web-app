let audioCtx: AudioContext | null = null;
let mutedFlag = false;
let vibrationEnabledFlag = true;

export function setGameAudioMuted(muted: boolean) {
  mutedFlag = muted;
}

export function setGameVibrationEnabled(enabled: boolean) {
  vibrationEnabledFlag = enabled;
}

export function triggerHaptic(pattern: number | number[]) {
  if (!vibrationEnabledFlag || typeof navigator === 'undefined' || !('vibrate' in navigator)) return;
  try {
    navigator.vibrate(pattern);
  } catch {
    // Ignore restricted haptic APIs
  }
}

function getCtx(): AudioContext | null {
  if (mutedFlag || typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) {
    audioCtx = new Ctor();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function playMoveFx() {
  const ctx = getCtx();
  if (!ctx) return;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(520, ctx.currentTime);
  osc.frequency.exponentialRampToValueAtTime(680, ctx.currentTime + 0.06);
  gain.gain.setValueAtTime(0.06, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.08);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start();
  osc.stop(ctx.currentTime + 0.09);
}

export function playDiceFx() {
  const ctx = getCtx();
  if (!ctx) return;
  [360, 480, 620].forEach((freq, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    const start = ctx.currentTime + i * 0.04;
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.05, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.05);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.06);
  });
}

export function playWinFx() {
  const ctx = getCtx();
  if (!ctx) return;
  [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    const start = ctx.currentTime + i * 0.08;
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.07, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.22);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.24);
  });
}

export function playCarromHitFx(intensity = 0.7) {
  const ctx = getCtx();
  if (!ctx) return;
  const norm = Math.min(1, Math.max(0.15, intensity));
  const now = ctx.currentTime;

  const clickOsc = ctx.createOscillator();
  const clickGain = ctx.createGain();
  clickOsc.type = 'triangle';
  clickOsc.frequency.setValueAtTime(1380 + norm * 320, now);
  clickOsc.frequency.exponentialRampToValueAtTime(340, now + 0.042);
  clickGain.gain.setValueAtTime(norm * 0.11, now);
  clickGain.gain.exponentialRampToValueAtTime(0.001, now + 0.048);
  clickOsc.connect(clickGain);
  clickGain.connect(ctx.destination);
  clickOsc.start(now);
  clickOsc.stop(now + 0.055);

  const bodyOsc = ctx.createOscillator();
  const bodyGain = ctx.createGain();
  bodyOsc.type = 'sine';
  bodyOsc.frequency.setValueAtTime(420, now);
  bodyOsc.frequency.exponentialRampToValueAtTime(145, now + 0.055);
  bodyGain.gain.setValueAtTime(norm * 0.08, now);
  bodyGain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
  bodyOsc.connect(bodyGain);
  bodyGain.connect(ctx.destination);
  bodyOsc.start(now);
  bodyOsc.stop(now + 0.065);
}

export function playCarromPocketFx() {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;

  [
    { freq: 260, endFreq: 135, delay: 0, dur: 0.09, vol: 0.08 },
    { freq: 520, endFreq: 390, delay: 0.045, dur: 0.11, vol: 0.065 },
  ].forEach((tone) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    const start = now + tone.delay;
    osc.frequency.setValueAtTime(tone.freq, start);
    osc.frequency.exponentialRampToValueAtTime(tone.endFreq, start + tone.dur);
    gain.gain.setValueAtTime(tone.vol, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + tone.dur + 0.015);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + tone.dur + 0.02);
  });
}

export function playCarromFoulFx() {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  [240, 175].forEach((freq, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    const start = now + i * 0.09;
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.045, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.12);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.13);
  });
}

export function playCarromTurnFx() {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(660, now);
  osc.frequency.exponentialRampToValueAtTime(880, now + 0.08);
  gain.gain.setValueAtTime(0.05, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.13);
}

export function playCarromRewardFx() {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  [587.33, 783.99, 1174.66].forEach((freq, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    const start = now + i * 0.07;
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.06, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.18);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.2);
  });
}
