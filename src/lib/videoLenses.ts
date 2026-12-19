export type LensId =
  | 'none'
  | 'elegance'
  | 'glow'
  | 'warm'
  | 'cool'
  | 'vivid'
  | 'soft'
  | 'noir'
  | 'cyber'
  | 'vhs'
  | 'shades'
  | 'crown'
  | 'hearts';

export interface LensOption {
  id: LensId;
  label: string;
  subtitle?: string;
  emoji: string;
}

export const LENS_OPTIONS: LensOption[] = [
  { id: 'none', label: 'Off', emoji: '🚫' },
  { id: 'elegance', label: 'Elegance', subtitle: 'by K Tanay', emoji: '💎' },
  { id: 'glow', label: 'Glow', emoji: '✨' },
  { id: 'warm', label: 'Warm', emoji: '☀️' },
  { id: 'cool', label: 'Cool', emoji: '❄️' },
  { id: 'vivid', label: 'Vivid', emoji: '🎨' },
  { id: 'soft', label: 'Soft', emoji: '🫧' },
  { id: 'noir', label: 'Noir', emoji: '🎞️' },
  { id: 'shades', label: 'Shades', emoji: '🕶️' },
  { id: 'crown', label: 'Crown', emoji: '👑' },
  { id: 'hearts', label: 'Hearts', emoji: '💖' },
  { id: 'cyber', label: 'Cyber', emoji: '⚡' },
  { id: 'vhs', label: 'Retro', emoji: '📼' },
];

export function getLensPreviewCssFilter(lens: LensId): string {
  switch (lens) {
    case 'elegance':
      return 'brightness(1.1) contrast(1.04) saturate(1.14) sepia(0.06)';
    case 'glow':
      return 'brightness(1.08) saturate(1.22) contrast(1.03)';
    case 'noir':
      return 'grayscale(1) contrast(1.32) brightness(1.04)';
    case 'cyber':
      return 'saturate(1.45) contrast(1.18) hue-rotate(14deg)';
    case 'vhs':
      return 'sepia(0.28) saturate(1.15) contrast(1.1)';
    case 'hearts':
      return 'brightness(1.06) saturate(1.18)';
    case 'crown':
      return 'brightness(1.07) saturate(1.15)';
    default:
      return 'none';
  }
}

export interface LensPipeline {
  track: MediaStreamTrack;
  setLens: (lens: LensId) => void;
  setSourceStream: (stream: MediaStream) => void;
  destroy: () => void;
}

export function createLensPipeline(
  initialStream: MediaStream,
  initialLens: LensId
): LensPipeline | null {
  if (typeof document === 'undefined') return null;

  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.autoplay = true;
  video.srcObject = initialStream;
  video.play().catch(() => {});

  const canvas = document.createElement('canvas');
  canvas.width = 720;
  canvas.height = 960;
  const ctx = canvas.getContext('2d');
  if (!ctx || typeof canvas.captureStream !== 'function') {
    return null;
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const bloomCanvas = document.createElement('canvas');
  bloomCanvas.width = 240;
  bloomCanvas.height = 320;
  const bloomCtx = bloomCanvas.getContext('2d');

  let currentLens: LensId = initialLens;
  let tick = 0;

  const drawSparkle = (cx: number, cy: number, r: number, alpha: number) => {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = '#fff9f2';
    ctx.beginPath();
    ctx.moveTo(cx, cy - r);
    ctx.quadraticCurveTo(cx + r * 0.18, cy - r * 0.18, cx + r, cy);
    ctx.quadraticCurveTo(cx + r * 0.18, cy + r * 0.18, cx, cy + r);
    ctx.quadraticCurveTo(cx - r * 0.18, cy + r * 0.18, cx - r, cy);
    ctx.quadraticCurveTo(cx - r * 0.18, cy - r * 0.18, cx, cy - r);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };

  const drawFrame = () => {
    tick += 1;
    if (video.videoWidth > 0 && video.videoHeight > 0) {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const maxLongSide = 1920;
      const maxShortSide = 1080;
      const longSide = Math.max(vw, vh);
      const shortSide = Math.min(vw, vh);
      const scale = Math.min(1, maxLongSide / longSide, maxShortSide / shortSide);
      const targetW = Math.max(2, Math.round((vw * scale) / 2) * 2);
      const targetH = Math.max(2, Math.round((vh * scale) / 2) * 2);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
    }

    const w = canvas.width;
    const h = canvas.height;

    ctx.save();
    if (currentLens === 'elegance') {
      ctx.filter = 'brightness(1.1) contrast(1.04) saturate(1.14) sepia(0.06)';
    } else if (currentLens === 'glow') {
      ctx.filter = 'brightness(1.08) saturate(1.22) contrast(1.03)';
    } else if (currentLens === 'warm') {
      ctx.filter = 'sepia(0.16) saturate(1.24) brightness(1.05) contrast(1.04)';
    } else if (currentLens === 'cool') {
      ctx.filter = 'hue-rotate(-10deg) saturate(1.12) brightness(1.04) contrast(1.05)';
    } else if (currentLens === 'vivid') {
      ctx.filter = 'saturate(1.42) contrast(1.14) brightness(1.05)';
    } else if (currentLens === 'soft') {
      ctx.filter = 'brightness(1.1) contrast(0.95) saturate(1.08)';
    } else if (currentLens === 'noir') {
      ctx.filter = 'grayscale(1) contrast(1.32) brightness(1.04)';
    } else if (currentLens === 'cyber') {
      ctx.filter = 'saturate(1.45) contrast(1.18) hue-rotate(14deg)';
    } else if (currentLens === 'vhs') {
      ctx.filter = 'sepia(0.28) saturate(1.15) contrast(1.1)';
    } else if (currentLens === 'hearts') {
      ctx.filter = 'brightness(1.06) saturate(1.18)';
    } else if (currentLens === 'crown') {
      ctx.filter = 'brightness(1.07) saturate(1.15)';
    } else {
      ctx.filter = 'none';
    }

    if (video.readyState >= 2) {
      ctx.drawImage(video, 0, 0, w, h);
    } else {
      ctx.fillStyle = '#13151C';
      ctx.fillRect(0, 0, w, h);
    }
    ctx.restore();

    if (currentLens === 'elegance') {
      // Elegance by K Tanay: soft porcelain beauty bloom, warm rose-champagne radiance & subtle editorial glints
      if (bloomCtx && video.readyState >= 2) {
        const bw = Math.max(120, Math.round(w * 0.35));
        const bh = Math.max(160, Math.round(h * 0.35));
        if (bloomCanvas.width !== bw || bloomCanvas.height !== bh) {
          bloomCanvas.width = bw;
          bloomCanvas.height = bh;
        }
        bloomCtx.save();
        bloomCtx.filter = 'blur(5px) brightness(1.15) saturate(1.16)';
        bloomCtx.drawImage(video, 0, 0, bw, bh);
        bloomCtx.restore();

        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        ctx.globalAlpha = 0.24;
        ctx.drawImage(bloomCanvas, 0, 0, w, h);
        ctx.restore();
      }

      // Luminous center lift & soft warm-peach editorial vignette
      const grad = ctx.createRadialGradient(w * 0.5, h * 0.44, w * 0.14, w * 0.5, h * 0.5, w * 0.85);
      grad.addColorStop(0, 'rgba(255, 236, 224, 0.12)');
      grad.addColorStop(0.55, 'rgba(248, 206, 214, 0.05)');
      grad.addColorStop(1, 'rgba(24, 14, 28, 0.22)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      // Delicate corner star glints
      const spots = [
        { x: w * 0.14, y: h * 0.2, phase: 0, size: w * 0.024 },
        { x: w * 0.86, y: h * 0.24, phase: 1.8, size: w * 0.02 },
        { x: w * 0.18, y: h * 0.78, phase: 3.1, size: w * 0.018 },
        { x: w * 0.84, y: h * 0.74, phase: 4.5, size: w * 0.022 },
      ];
      for (const s of spots) {
        const pulse = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(tick * 0.06 + s.phase));
        drawSparkle(s.x, s.y, s.size, pulse);
      }
    } else if (currentLens === 'glow') {
      const grad = ctx.createRadialGradient(w / 2, h / 2, w * 0.25, w / 2, h / 2, w * 0.78);
      grad.addColorStop(0, 'rgba(255, 215, 160, 0.06)');
      grad.addColorStop(1, 'rgba(255, 130, 175, 0.24)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    } else if (currentLens === 'warm') {
      ctx.fillStyle = 'rgba(251, 146, 60, 0.08)';
      ctx.fillRect(0, 0, w, h);
    } else if (currentLens === 'cool') {
      ctx.fillStyle = 'rgba(56, 189, 248, 0.09)';
      ctx.fillRect(0, 0, w, h);
    } else if (currentLens === 'soft') {
      const grad = ctx.createRadialGradient(w / 2, h / 2, w * 0.2, w / 2, h / 2, w * 0.85);
      grad.addColorStop(0, 'rgba(255, 255, 255, 0.05)');
      grad.addColorStop(1, 'rgba(226, 232, 240, 0.14)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    } else if (currentLens === 'cyber') {
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, 'rgba(0, 245, 255, 0.16)');
      grad.addColorStop(1, 'rgba(236, 72, 153, 0.22)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
      for (let y = 0; y < h; y += 6) {
        ctx.fillRect(0, y, w, 1);
      }
    } else if (currentLens === 'vhs') {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
      for (let y = (tick * 2) % 8; y < h; y += 8) {
        ctx.fillRect(0, y, w, 1);
      }
      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.arc(28, 30, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 18px monospace';
      ctx.fillText('REC', 44, 36);
      const now = new Date();
      ctx.font = '16px monospace';
      ctx.fillText(now.toTimeString().slice(0, 8), 24, h - 24);
    } else if (currentLens === 'shades') {
      const cx = w * 0.5;
      const cy = h * 0.38;
      const lensW = w * 0.17;
      const lensH = w * 0.1;
      const gap = w * 0.03;

      ctx.save();
      ctx.fillStyle = '#09090b';
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = Math.max(3, w * 0.008);

      const drawLens = (x: number, y: number) => {
        ctx.beginPath();
        ctx.roundRect(x, y, lensW, lensH, lensH * 0.35);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = 'rgba(255,255,255,0.28)';
        ctx.beginPath();
        ctx.moveTo(x + lensW * 0.18, y + lensH * 0.15);
        ctx.lineTo(x + lensW * 0.42, y + lensH * 0.15);
        ctx.lineTo(x + lensW * 0.24, y + lensH * 0.78);
        ctx.lineTo(x + lensW * 0.08, y + lensH * 0.78);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#09090b';
      };

      drawLens(cx - gap - lensW, cy - lensH / 2);
      drawLens(cx + gap, cy - lensH / 2);

      ctx.beginPath();
      ctx.moveTo(cx - gap, cy - lensH * 0.15);
      ctx.lineTo(cx + gap, cy - lensH * 0.15);
      ctx.stroke();
      ctx.restore();
    } else if (currentLens === 'crown') {
      const cx = w * 0.5;
      const topY = h * 0.16;
      const crownW = w * 0.28;
      const crownH = w * 0.14;

      ctx.save();
      ctx.fillStyle = '#facc15';
      ctx.strokeStyle = '#fef08a';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(cx - crownW / 2, topY + crownH);
      ctx.lineTo(cx - crownW * 0.44, topY + crownH * 0.2);
      ctx.lineTo(cx - crownW * 0.2, topY + crownH * 0.55);
      ctx.lineTo(cx, topY);
      ctx.lineTo(cx + crownW * 0.2, topY + crownH * 0.55);
      ctx.lineTo(cx + crownW * 0.44, topY + crownH * 0.2);
      ctx.lineTo(cx + crownW / 2, topY + crownH);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      for (let i = 0; i < 6; i += 1) {
        const angle = (tick * 0.05) + (i * Math.PI) / 3;
        const sx = cx + Math.cos(angle) * (w * 0.22);
        const sy = topY + crownH * 0.5 + Math.sin(angle * 2) * 14;
        ctx.fillStyle = i % 2 === 0 ? '#fef08a' : '#ffffff';
        ctx.beginPath();
        ctx.arc(sx, sy, 4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    } else if (currentLens === 'hearts') {
      ctx.save();
      ctx.font = `${Math.round(w * 0.065)}px sans-serif`;
      for (let i = 0; i < 7; i += 1) {
        const hx = ((i * 0.15 + 0.08) * w) + Math.sin(tick * 0.07 + i) * 14;
        const hy = h - ((tick * 3 + i * 130) % (h + 60));
        ctx.globalAlpha = 0.85;
        ctx.fillText(i % 2 === 0 ? '💖' : '✨', hx, hy);
      }
      ctx.restore();
    }
  };

  let lastHiddenDrawAt = 0;
  const intervalId = window.setInterval(() => {
    if (typeof document !== 'undefined' && document.hidden) {
      const now = Date.now();
      if (now - lastHiddenDrawAt < 1000) return;
      lastHiddenDrawAt = now;
    }
    drawFrame();
  }, 33);
  const outputStream = canvas.captureStream(30);
  const track = outputStream.getVideoTracks()[0];

  const onVis = () => {
    if (document.visibilityState === 'visible') {
      void video.play().catch(() => {});
      drawFrame();
    }
  };
  document.addEventListener('visibilitychange', onVis);

  return {
    track,
    setLens: (lens: LensId) => {
      currentLens = lens;
    },
    setSourceStream: (stream: MediaStream) => {
      video.srcObject = stream;
      video.play().catch(() => {});
    },
    destroy: () => {
      document.removeEventListener('visibilitychange', onVis);
      window.clearInterval(intervalId);
      track.stop();
      video.pause();
      video.srcObject = null;
    },
  };
}
