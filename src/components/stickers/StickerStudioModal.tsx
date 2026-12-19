import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Eraser,
  ImagePlus,
  Mic,
  Paintbrush,
  Play,
  Scissors,
  Send,
  Smile,
  Sparkles,
  Square,
  Trash2,
  Type,
  Undo2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import {
  blobToAudioDataUrl,
  describeStickerSound,
  encodeCanvasToStickerDataUrl,
  MAX_STICKER_AUDIO_CHARS,
  playStickerSound,
  STICKER_SOUND_PRESETS,
  stopStickerSound,
} from '../../lib/stickers';
import { StickerRecord } from '../../types';
import { acquireHdAudioStream, pickHdAudioRecorderMimeType } from '../../lib/audioQuality';

export interface StickerSavePayload {
  id?: string;
  name: string;
  packName: string;
  imageUrl: string;
  audioUrl: string;
  tags: string[];
}

interface StickerStudioModalProps {
  initialSticker?: Partial<StickerRecord> | null;
  canSendToChat?: boolean;
  onSave: (payload: StickerSavePayload, andSend: boolean) => Promise<void>;
  onClose: () => void;
}

type StudioTool = 'erase' | 'draw' | 'text';
type CropShape = 'free' | 'circle' | 'rounded' | 'heart' | 'star';

const DRAW_COLORS = [
  '#FFFFFF',
  '#111827',
  '#EF4444',
  '#F59E0B',
  '#22C55E',
  '#3B82F6',
  '#A855F7',
  '#EC4899',
];

const QUICK_STAMPS = ['😂', '🔥', '❤️', '🥳', '💯', '😎', '👏', '✨', '💀', '👀'];

const CANVAS_SIZE = 512;

function drawShapeClip(ctx: CanvasRenderingContext2D, shape: CropShape, size: number) {
  if (shape === 'free') return;
  ctx.beginPath();
  const c = size / 2;
  const r = size * 0.45;
  if (shape === 'circle') {
    ctx.arc(c, c, r, 0, Math.PI * 2);
  } else if (shape === 'rounded') {
    const pad = size * 0.08;
    const w = size - pad * 2;
    const rad = size * 0.16;
    ctx.moveTo(pad + rad, pad);
    ctx.lineTo(pad + w - rad, pad);
    ctx.quadraticCurveTo(pad + w, pad, pad + w, pad + rad);
    ctx.lineTo(pad + w, pad + w - rad);
    ctx.quadraticCurveTo(pad + w, pad + w, pad + w - rad, pad + w);
    ctx.lineTo(pad + rad, pad + w);
    ctx.quadraticCurveTo(pad, pad + w, pad, pad + w - rad);
    ctx.lineTo(pad, pad + rad);
    ctx.quadraticCurveTo(pad, pad, pad + rad, pad);
  } else if (shape === 'heart') {
    const topY = size * 0.28;
    ctx.moveTo(c, size * 0.86);
    ctx.bezierCurveTo(size * 0.1, size * 0.62, size * 0.08, topY * 0.72, c * 0.56, size * 0.18);
    ctx.bezierCurveTo(size * 0.42, size * 0.14, c, size * 0.25, c, size * 0.34);
    ctx.bezierCurveTo(c, size * 0.25, size * 0.58, size * 0.14, size * 0.72, size * 0.18);
    ctx.bezierCurveTo(size * 0.92, topY * 0.72, size * 0.9, size * 0.62, c, size * 0.86);
  } else if (shape === 'star') {
    const spikes = 5;
    const outer = r;
    const inner = r * 0.46;
    for (let i = 0; i < spikes * 2; i++) {
      const rad = i % 2 === 0 ? outer : inner;
      const angle = (Math.PI / spikes) * i - Math.PI / 2;
      const x = c + Math.cos(angle) * rad;
      const y = c + Math.sin(angle) * rad;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
  }
  ctx.closePath();
}

export const StickerStudioModal: React.FC<StickerStudioModalProps> = ({
  initialSticker,
  canSendToChat = false,
  onSave,
  onClose,
}) => {
  const isEditingOwned = Boolean(initialSticker?.id && initialSticker?.ownerUid);

  const [name, setName] = useState(initialSticker?.name || 'My Sticker');
  const [packName, setPackName] = useState(initialSticker?.packName || 'My Stickers');
  const [audioUrl, setAudioUrl] = useState(initialSticker?.audioUrl || '');
  const [tool, setTool] = useState<StudioTool>('draw');
  const [brushColor, setBrushColor] = useState('#FFFFFF');
  const [brushSize, setBrushSize] = useState(18);
  const [shapeMask, setShapeMask] = useState<CropShape>('free');
  const [outlineWidth, setOutlineWidth] = useState<number>(8);
  const [bgRemoveTolerance, setBgRemoveTolerance] = useState<number>(0);

  const [captionText, setCaptionText] = useState('');
  const [captionColor, setCaptionColor] = useState('#FFFFFF');
  const [captionBg, setCaptionBg] = useState<'pill' | 'outline'>('pill');
  const [captionPos, setCaptionPos] = useState<{ x: number; y: number }>({ x: 0.5, y: 0.82 });

  const [recordingSound, setRecordingSound] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [playingPreview, setPlayingPreview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [canUndo, setCanUndo] = useState(false);

  const baseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const inkCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const displayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const originalSourceCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const undoStackRef = useRef<Array<{ base: ImageData; ink: ImageData }>>([]);

  const pointerActiveRef = useRef(false);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recorderStreamRef = useRef<MediaStream | null>(null);
  const recTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recChunksRef = useRef<Blob[]>([]);

  const ensureLayers = () => {
    if (!baseCanvasRef.current) {
      const c = document.createElement('canvas');
      c.width = CANVAS_SIZE;
      c.height = CANVAS_SIZE;
      baseCanvasRef.current = c;
    }
    if (!inkCanvasRef.current) {
      const c = document.createElement('canvas');
      c.width = CANVAS_SIZE;
      c.height = CANVAS_SIZE;
      inkCanvasRef.current = c;
    }
  };

  const pushUndoSnapshot = () => {
    ensureLayers();
    const bCtx = baseCanvasRef.current?.getContext('2d');
    const iCtx = inkCanvasRef.current?.getContext('2d');
    if (!bCtx || !iCtx) return;
    undoStackRef.current.push({
      base: bCtx.getImageData(0, 0, CANVAS_SIZE, CANVAS_SIZE),
      ink: iCtx.getImageData(0, 0, CANVAS_SIZE, CANVAS_SIZE),
    });
    if (undoStackRef.current.length > 18) {
      undoStackRef.current.shift();
    }
    setCanUndo(true);
  };

  const renderComposite = (targetCanvas?: HTMLCanvasElement | null) => {
    ensureLayers();
    const out = targetCanvas || displayCanvasRef.current;
    if (!out || !baseCanvasRef.current || !inkCanvasRef.current) return;
    const ctx = out.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

    // Combine base + ink onto a temporary cut layer for shape mask + sticker outline
    const cut = document.createElement('canvas');
    cut.width = CANVAS_SIZE;
    cut.height = CANVAS_SIZE;
    const cctx = cut.getContext('2d');
    if (!cctx) return;

    if (shapeMask !== 'free') {
      cctx.save();
      drawShapeClip(cctx, shapeMask, CANVAS_SIZE);
      cctx.clip();
      cctx.drawImage(baseCanvasRef.current, 0, 0);
      cctx.restore();
    } else {
      cctx.drawImage(baseCanvasRef.current, 0, 0);
    }
    cctx.drawImage(inkCanvasRef.current, 0, 0);

    // Die-cut white outline behind opaque content when outlineWidth > 0
    if (outlineWidth > 0) {
      const silhouette = document.createElement('canvas');
      silhouette.width = CANVAS_SIZE;
      silhouette.height = CANVAS_SIZE;
      const sctx = silhouette.getContext('2d');
      if (sctx) {
        sctx.drawImage(cut, 0, 0);
        sctx.globalCompositeOperation = 'source-in';
        sctx.fillStyle = '#FFFFFF';
        sctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

        const steps = 12;
        for (let i = 0; i < steps; i++) {
          const angle = (Math.PI * 2 * i) / steps;
          ctx.drawImage(
            silhouette,
            Math.cos(angle) * outlineWidth,
            Math.sin(angle) * outlineWidth
          );
        }
      }
    }

    ctx.drawImage(cut, 0, 0);

    // Text overlay
    const cleanText = captionText.trim();
    if (cleanText) {
      const cx = captionPos.x * CANVAS_SIZE;
      const cy = captionPos.y * CANVAS_SIZE;
      ctx.save();
      ctx.font = '800 44px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const metrics = ctx.measureText(cleanText);
      const textW = Math.min(CANVAS_SIZE - 48, metrics.width);

      if (captionBg === 'pill') {
        const padX = 22;
        const boxW = textW + padX * 2;
        const boxH = 62;
        const rx = cx - boxW / 2;
        const ry = cy - boxH / 2;
        ctx.fillStyle = 'rgba(12, 14, 22, 0.86)';
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.roundRect(rx, ry, boxW, boxH, 24);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = captionColor;
        ctx.fillText(cleanText, cx, cy + 2, CANVAS_SIZE - 64);
      } else {
        ctx.lineJoin = 'round';
        ctx.strokeStyle = '#09090B';
        ctx.lineWidth = 10;
        ctx.strokeText(cleanText, cx, cy, CANVAS_SIZE - 56);
        ctx.fillStyle = captionColor;
        ctx.fillText(cleanText, cx, cy, CANVAS_SIZE - 56);
      }
      ctx.restore();
    }
  };

  useEffect(() => {
    renderComposite();
  }, [shapeMask, outlineWidth, captionText, captionColor, captionBg, captionPos]);

  useEffect(() => {
    ensureLayers();
    const imgSrc = initialSticker?.imageUrl;
    if (!imgSrc) {
      renderComposite();
      return;
    }

    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (cancelled || !baseCanvasRef.current) return;
      const bCtx = baseCanvasRef.current.getContext('2d');
      if (!bCtx) return;
      bCtx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
      const ratio = Math.min(
        (CANVAS_SIZE * 0.86) / Math.max(1, img.width),
        (CANVAS_SIZE * 0.86) / Math.max(1, img.height)
      );
      const w = img.width * ratio;
      const h = img.height * ratio;
      bCtx.drawImage(img, (CANVAS_SIZE - w) / 2, (CANVAS_SIZE - h) / 2, w, h);

      const copy = document.createElement('canvas');
      copy.width = CANVAS_SIZE;
      copy.height = CANVAS_SIZE;
      copy.getContext('2d')?.drawImage(baseCanvasRef.current, 0, 0);
      originalSourceCanvasRef.current = copy;
      renderComposite();
    };
    img.src = imgSrc;

    return () => {
      cancelled = true;
    };
  }, [initialSticker?.imageUrl]);

  useEffect(() => {
    return () => {
      stopStickerSound();
      if (recTimerRef.current) clearInterval(recTimerRef.current);
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        try {
          recorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      recorderStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const handleUploadSourceImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      ensureLayers();
      pushUndoSnapshot();
      const bCtx = baseCanvasRef.current?.getContext('2d');
      if (!bCtx || !baseCanvasRef.current) return;
      bCtx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
      const pad = 28;
      const avail = CANVAS_SIZE - pad * 2;
      const ratio = Math.min(avail / Math.max(1, img.width), avail / Math.max(1, img.height));
      const w = img.width * ratio;
      const h = img.height * ratio;
      bCtx.drawImage(img, (CANVAS_SIZE - w) / 2, (CANVAS_SIZE - h) / 2, w, h);

      const copy = document.createElement('canvas');
      copy.width = CANVAS_SIZE;
      copy.height = CANVAS_SIZE;
      copy.getContext('2d')?.drawImage(baseCanvasRef.current, 0, 0);
      originalSourceCanvasRef.current = copy;
      setBgRemoveTolerance(0);
      renderComposite();
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      setError('Could not load that image.');
    };
    img.src = url;
  };

  // Edge-flood background removal from originalSourceCanvasRef
  const applyMagicBackgroundCutout = (tolerance: number) => {
    setBgRemoveTolerance(tolerance);
    const src = originalSourceCanvasRef.current;
    const dst = baseCanvasRef.current;
    if (!src || !dst) return;
    const sCtx = src.getContext('2d');
    const dCtx = dst.getContext('2d');
    if (!sCtx || !dCtx) return;

    const imgData = sCtx.getImageData(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    if (tolerance <= 0) {
      dCtx.putImageData(imgData, 0, 0);
      renderComposite();
      return;
    }

    const data = imgData.data;
    // Sample 4 corners to estimate backdrop color(s)
    const samplePts = [
      [4, 4],
      [CANVAS_SIZE - 5, 4],
      [4, CANVAS_SIZE - 5],
      [CANVAS_SIZE - 5, CANVAS_SIZE - 5],
    ];
    const samples: Array<[number, number, number, number]> = samplePts.map(([sx, sy]) => {
      const idx = (sy * CANVAS_SIZE + sx) * 4;
      return [data[idx], data[idx + 1], data[idx + 2], data[idx + 3]];
    });

    const maxDistSq = (tolerance * 2.4) ** 2;
    const visited = new Uint8Array(CANVAS_SIZE * CANVAS_SIZE);
    const queue = new Int32Array(CANVAS_SIZE * CANVAS_SIZE);
    let head = 0;
    let tail = 0;

    const matchesBg = (pxIdx: number) => {
      const off = pxIdx * 4;
      const a = data[off + 3];
      if (a < 20) return true;
      const r = data[off];
      const g = data[off + 1];
      const b = data[off + 2];
      for (const [sr, sg, sb, sa] of samples) {
        if (sa < 20) continue;
        const dr = r - sr;
        const dg = g - sg;
        const db = b - sb;
        if (dr * dr + dg * dg + db * db <= maxDistSq) return true;
      }
      return false;
    };

    const seedPixel = (x: number, y: number) => {
      const idx = y * CANVAS_SIZE + x;
      if (!visited[idx] && matchesBg(idx)) {
        visited[idx] = 1;
        queue[tail++] = idx;
      }
    };

    for (let x = 0; x < CANVAS_SIZE; x += 2) {
      seedPixel(x, 0);
      seedPixel(x, CANVAS_SIZE - 1);
    }
    for (let y = 0; y < CANVAS_SIZE; y += 2) {
      seedPixel(0, y);
      seedPixel(CANVAS_SIZE - 1, y);
    }

    while (head < tail) {
      const cur = queue[head++];
      data[cur * 4 + 3] = 0;
      const cx = cur % CANVAS_SIZE;
      const cy = (cur - cx) / CANVAS_SIZE;

      if (cx > 0) {
        const n = cur - 1;
        if (!visited[n] && matchesBg(n)) {
          visited[n] = 1;
          queue[tail++] = n;
        }
      }
      if (cx + 1 < CANVAS_SIZE) {
        const n = cur + 1;
        if (!visited[n] && matchesBg(n)) {
          visited[n] = 1;
          queue[tail++] = n;
        }
      }
      if (cy > 0) {
        const n = cur - CANVAS_SIZE;
        if (!visited[n] && matchesBg(n)) {
          visited[n] = 1;
          queue[tail++] = n;
        }
      }
      if (cy + 1 < CANVAS_SIZE) {
        const n = cur + CANVAS_SIZE;
        if (!visited[n] && matchesBg(n)) {
          visited[n] = 1;
          queue[tail++] = n;
        }
      }
    }

    dCtx.putImageData(imgData, 0, 0);
    renderComposite();
  };

  const handleUndo = () => {
    const snap = undoStackRef.current.pop();
    if (!snap) return;
    baseCanvasRef.current?.getContext('2d')?.putImageData(snap.base, 0, 0);
    inkCanvasRef.current?.getContext('2d')?.putImageData(snap.ink, 0, 0);
    setCanUndo(undoStackRef.current.length > 0);
    renderComposite();
  };

  const stampEmojiOnInk = (emoji: string) => {
    ensureLayers();
    pushUndoSnapshot();
    const ctx = inkCanvasRef.current?.getContext('2d');
    if (!ctx) return;
    const rx = (0.26 + Math.random() * 0.48) * CANVAS_SIZE;
    const ry = (0.26 + Math.random() * 0.48) * CANVAS_SIZE;
    ctx.save();
    ctx.font = '88px Apple Color Emoji, Segoe UI Emoji, Noto Color Emoji, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(emoji, rx, ry);
    ctx.restore();
    renderComposite();
  };

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * CANVAS_SIZE,
      y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * CANVAS_SIZE,
    };
  };

  const applyStrokeSegment = (from: { x: number; y: number }, to: { x: number; y: number }) => {
    if (tool === 'erase') {
      const bCtx = baseCanvasRef.current?.getContext('2d');
      const iCtx = inkCanvasRef.current?.getContext('2d');
      for (const ctx of [bCtx, iCtx]) {
        if (!ctx) continue;
        ctx.save();
        ctx.globalCompositeOperation = 'destination-out';
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = brushSize * 1.4;
        ctx.beginPath();
        ctx.moveTo(from.x, from.y);
        ctx.lineTo(to.x, to.y);
        ctx.stroke();
        ctx.restore();
      }
      renderComposite();
    } else if (tool === 'draw') {
      const iCtx = inkCanvasRef.current?.getContext('2d');
      if (!iCtx) return;
      iCtx.save();
      iCtx.strokeStyle = brushColor;
      iCtx.lineCap = 'round';
      iCtx.lineJoin = 'round';
      iCtx.lineWidth = brushSize;
      iCtx.beginPath();
      iCtx.moveTo(from.x, from.y);
      iCtx.lineTo(to.x, to.y);
      iCtx.stroke();
      iCtx.restore();
      renderComposite();
    }
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const pt = getCanvasPoint(e);
    pointerActiveRef.current = true;
    lastPtRef.current = pt;

    if (tool === 'text') {
      setCaptionPos({
        x: Math.min(0.88, Math.max(0.12, pt.x / CANVAS_SIZE)),
        y: Math.min(0.9, Math.max(0.1, pt.y / CANVAS_SIZE)),
      });
      return;
    }

    pushUndoSnapshot();
    applyStrokeSegment(pt, { x: pt.x + 0.01, y: pt.y + 0.01 });
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!pointerActiveRef.current) return;
    const pt = getCanvasPoint(e);
    if (tool === 'text') {
      setCaptionPos({
        x: Math.min(0.88, Math.max(0.12, pt.x / CANVAS_SIZE)),
        y: Math.min(0.9, Math.max(0.1, pt.y / CANVAS_SIZE)),
      });
      return;
    }
    const prev = lastPtRef.current || pt;
    applyStrokeSegment(prev, pt);
    lastPtRef.current = pt;
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointerActiveRef.current = false;
    lastPtRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
  };

  const handleUploadSoundFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    if (file.size > 150000) {
      setError('Audio clip must be under 150 KB (about 3-5 seconds) so it syncs in chat.');
      return;
    }
    try {
      const dataUrl = await blobToAudioDataUrl(file);
      if (dataUrl.length > MAX_STICKER_AUDIO_CHARS) {
        setError('Audio file is too large for chat. Try recording a shorter clip here.');
        return;
      }
      setAudioUrl(dataUrl);
    } catch {
      setError('Could not read audio file.');
    }
  };

  const toggleRecordSound = async () => {
    if (recordingSound) {
      if (recTimerRef.current) {
        clearInterval(recTimerRef.current);
        recTimerRef.current = null;
      }
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.stop();
      }
      setRecordingSound(false);
      return;
    }

    setError(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Audio recording is not supported in this browser.');
      return;
    }

    try {
      const stream = await acquireHdAudioStream({ dspNoiseSuppression: true, channelCount: 1 });
      recorderStreamRef.current = stream;
      recChunksRef.current = [];
      const mimeType = pickHdAudioRecorderMimeType();
      let rec: MediaRecorder;
      try {
        rec = new MediaRecorder(stream, {
          ...(mimeType ? { mimeType } : {}),
          audioBitsPerSecond: 128000,
        });
      } catch {
        rec = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      }
      recorderRef.current = rec;

      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) recChunksRef.current.push(ev.data);
      };
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        recorderStreamRef.current = null;
        if (recTimerRef.current) {
          clearInterval(recTimerRef.current);
          recTimerRef.current = null;
        }
        setRecordingSound(false);
        const blob = new Blob(recChunksRef.current, { type: rec.mimeType || 'audio/webm' });
        if (blob.size < 400) return;
        const dataUrl = await blobToAudioDataUrl(blob).catch(() => '');
        if (!dataUrl || dataUrl.length > MAX_STICKER_AUDIO_CHARS) {
          setError('Recorded sound was too long. Keep it under 4 seconds.');
          return;
        }
        setAudioUrl(dataUrl);
      };

      setRecordSeconds(0);
      setRecordingSound(true);
      rec.start(150);
      const started = Date.now();
      recTimerRef.current = setInterval(() => {
        const secs = Math.floor((Date.now() - started) / 1000);
        setRecordSeconds(secs);
        if (secs >= 4 && rec.state === 'recording') {
          rec.stop();
        }
      }, 200);
    } catch {
      setRecordingSound(false);
      setError('Microphone permission blocked. Allow mic access to record sticker sound.');
    }
  };

  const handleSave = async (andSend: boolean) => {
    setError(null);
    const outCanvas = document.createElement('canvas');
    outCanvas.width = CANVAS_SIZE;
    outCanvas.height = CANVAS_SIZE;
    renderComposite(outCanvas);

    // Ensure sticker isn't completely empty
    const outCtx = outCanvas.getContext('2d');
    if (outCtx) {
      const pixels = outCtx.getImageData(0, 0, CANVAS_SIZE, CANVAS_SIZE).data;
      let hasInk = false;
      for (let i = 3; i < pixels.length; i += 16) {
        if (pixels[i] > 15) {
          hasInk = true;
          break;
        }
      }
      if (!hasInk) {
        setError('Add a photo, drawing, emoji, or text to create your sticker.');
        return;
      }
    }

    setSaving(true);
    try {
      const imageUrl = encodeCanvasToStickerDataUrl(outCanvas);
      await onSave(
        {
          id: isEditingOwned ? initialSticker?.id : undefined,
          name: name.trim().slice(0, 60) || 'Custom Sticker',
          packName: packName.trim().slice(0, 48) || 'My Stickers',
          imageUrl,
          audioUrl,
          tags: [
            name.trim().toLowerCase(),
            captionText.trim().toLowerCase(),
            audioUrl ? 'sound' : '',
          ]
            .filter(Boolean)
            .slice(0, 8),
        },
        andSend
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save sticker.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-2xl bg-[#12141C] border border-white/15 rounded-t-3xl sm:rounded-3xl max-h-[94dvh] flex flex-col overflow-hidden shadow-2xl"
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-4 h-4 text-violet-400 shrink-0" />
            <h3 className="font-display text-base font-bold text-white truncate">
              {isEditingOwned ? 'Edit Sticker' : 'Create Sticker'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sticker studio"
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 text-zinc-200 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Studio Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
            {/* Left: Interactive 512x512 Checkerboard Canvas */}
            <div className="space-y-2.5">
              <div
                style={{
                  backgroundImage:
                    'linear-gradient(45deg, #1b1f2b 25%, transparent 25%), linear-gradient(-45deg, #1b1f2b 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #1b1f2b 75%), linear-gradient(-45deg, transparent 75%, #1b1f2b 75%)',
                  backgroundSize: '20px 20px',
                  backgroundPosition: '0 0, 0 10px, 10px -10px, -10px 0px',
                }}
                className="relative w-full aspect-square max-w-[290px] mx-auto rounded-2xl bg-[#131620] border border-white/15 overflow-hidden shadow-inner"
              >
                <canvas
                  ref={displayCanvasRef}
                  width={CANVAS_SIZE}
                  height={CANVAS_SIZE}
                  onPointerDown={handleCanvasPointerDown}
                  onPointerMove={handleCanvasPointerMove}
                  onPointerUp={handleCanvasPointerUp}
                  onPointerCancel={handleCanvasPointerUp}
                  className="w-full h-full touch-none cursor-crosshair block"
                />
                <div className="absolute top-2 right-2 flex items-center gap-1">
                  <button
                    type="button"
                    disabled={!canUndo}
                    onClick={handleUndo}
                    title="Undo stroke"
                    className="w-8 h-8 rounded-full bg-black/70 hover:bg-black text-white flex items-center justify-center disabled:opacity-35 cursor-pointer"
                  >
                    <Undo2 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      pushUndoSnapshot();
                      baseCanvasRef.current?.getContext('2d')?.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
                      inkCanvasRef.current?.getContext('2d')?.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
                      originalSourceCanvasRef.current = null;
                      setBgRemoveTolerance(0);
                      setCaptionText('');
                      renderComposite();
                    }}
                    title="Clear canvas"
                    className="w-8 h-8 rounded-full bg-black/70 hover:bg-rose-600 text-white flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Quick Photo Upload + Emoji Stamps */}
              <div className="flex items-center gap-2">
                <label className="flex-1 min-h-[40px] px-3 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer">
                  <ImagePlus className="w-4 h-4" />
                  <span>Choose Photo</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleUploadSourceImage}
                    className="hidden"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => setOutlineWidth((w) => (w === 0 ? 8 : w === 8 ? 14 : 0))}
                  className={`min-h-[40px] px-3 rounded-xl border text-xs font-semibold cursor-pointer ${
                    outlineWidth > 0
                      ? 'bg-white/15 border-white/30 text-white'
                      : 'bg-[#1A1E2A] border-white/10 text-zinc-400'
                  }`}
                >
                  Outline: {outlineWidth === 0 ? 'Off' : `${outlineWidth}px`}
                </button>
              </div>

              <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-0.5">
                <span className="text-[11px] text-zinc-400 mr-1 flex items-center gap-1 shrink-0">
                  <Smile className="w-3.5 h-3.5" /> Stamps:
                </span>
                {QUICK_STAMPS.map((em) => (
                  <button
                    key={em}
                    type="button"
                    onClick={() => stampEmojiOnInk(em)}
                    className="w-8 h-8 rounded-lg bg-[#1A1E2A] hover:bg-[#252B3C] text-base flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    {em}
                  </button>
                ))}
              </div>
            </div>

            {/* Right: Tools, Cutout, Caption & Sound Sticker Controls */}
            <div className="space-y-3">
              {/* Name & Pack */}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">Sticker Name</label>
                  <input
                    type="text"
                    maxLength={60}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="My Sticker"
                    className="w-full h-9 px-3 rounded-xl bg-[#1A1E2A] border border-white/10 text-xs text-white focus:outline-none focus:border-violet-400"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">Pack</label>
                  <input
                    type="text"
                    maxLength={48}
                    value={packName}
                    onChange={(e) => setPackName(e.target.value)}
                    placeholder="My Stickers"
                    className="w-full h-9 px-3 rounded-xl bg-[#1A1E2A] border border-white/10 text-xs text-white focus:outline-none focus:border-violet-400"
                  />
                </div>
              </div>

              {/* Shape Cutout & Auto Background Remover */}
              <div className="p-3 rounded-2xl bg-[#181B25] border border-white/[0.07] space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                    <Scissors className="w-3.5 h-3.5 text-emerald-400" />
                    Cutout & Shape
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(['free', 'circle', 'rounded', 'heart', 'star'] as CropShape[]).map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setShapeMask(s)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold capitalize cursor-pointer ${
                        shapeMask === s
                          ? 'bg-emerald-500 text-zinc-950'
                          : 'bg-[#222634] text-zinc-300 hover:text-white'
                      }`}
                    >
                      {s === 'free' ? 'Original' : s}
                    </button>
                  ))}
                </div>
                {originalSourceCanvasRef.current && (
                  <div className="space-y-1 pt-0.5">
                    <div className="flex items-center justify-between text-[11px] text-zinc-300">
                      <span>Auto-remove background</span>
                      <span className="font-mono-tabular">{bgRemoveTolerance}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={85}
                      value={bgRemoveTolerance}
                      onChange={(e) => applyMagicBackgroundCutout(Number(e.target.value))}
                      className="w-full accent-emerald-400 cursor-pointer"
                    />
                  </div>
                )}
              </div>

              {/* Brush / Eraser / Text Tool Switcher */}
              <div className="p-3 rounded-2xl bg-[#181B25] border border-white/[0.07] space-y-2.5">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setTool('draw')}
                    className={`flex-1 min-h-[36px] rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                      tool === 'draw' ? 'bg-violet-600 text-white' : 'bg-[#222634] text-zinc-300'
                    }`}
                  >
                    <Paintbrush className="w-3.5 h-3.5" /> Draw
                  </button>
                  <button
                    type="button"
                    onClick={() => setTool('erase')}
                    className={`flex-1 min-h-[36px] rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                      tool === 'erase' ? 'bg-violet-600 text-white' : 'bg-[#222634] text-zinc-300'
                    }`}
                  >
                    <Eraser className="w-3.5 h-3.5" /> Eraser
                  </button>
                  <button
                    type="button"
                    onClick={() => setTool('text')}
                    className={`flex-1 min-h-[36px] rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                      tool === 'text' ? 'bg-violet-600 text-white' : 'bg-[#222634] text-zinc-300'
                    }`}
                  >
                    <Type className="w-3.5 h-3.5" /> Text
                  </button>
                </div>

                {tool === 'text' ? (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        maxLength={26}
                        value={captionText}
                        onChange={(e) => setCaptionText(e.target.value)}
                        placeholder="Add sticker text (drag canvas to move)"
                        className="flex-1 h-9 px-3 rounded-xl bg-[#222634] border border-white/10 text-xs text-white focus:outline-none focus:border-violet-400"
                      />
                      <button
                        type="button"
                        onClick={() => setCaptionBg((b) => (b === 'pill' ? 'outline' : 'pill'))}
                        className="h-9 px-2.5 rounded-xl bg-[#222634] text-[11px] font-semibold text-zinc-200 cursor-pointer shrink-0"
                      >
                        {captionBg === 'pill' ? 'Badge' : 'Outline'}
                      </button>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {DRAW_COLORS.map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => setCaptionColor(c)}
                          style={{ backgroundColor: c }}
                          aria-label={`Text color ${c}`}
                          className={`w-6 h-6 rounded-full cursor-pointer ${
                            captionColor === c ? 'ring-2 ring-violet-400 scale-110' : 'border border-white/25'
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        {tool === 'draw' &&
                          DRAW_COLORS.map((c) => (
                            <button
                              key={c}
                              type="button"
                              onClick={() => setBrushColor(c)}
                              style={{ backgroundColor: c }}
                              aria-label={`Brush color ${c}`}
                              className={`w-6 h-6 rounded-full cursor-pointer ${
                                brushColor === c ? 'ring-2 ring-violet-400 scale-110' : 'border border-white/25'
                              }`}
                            />
                          ))}
                      </div>
                      <span className="text-[11px] text-zinc-400 font-mono-tabular">
                        Size {brushSize}px
                      </span>
                    </div>
                    <input
                      type="range"
                      min={4}
                      max={48}
                      value={brushSize}
                      onChange={(e) => setBrushSize(Number(e.target.value))}
                      className="w-full accent-violet-500 cursor-pointer"
                    />
                  </div>
                )}
              </div>

              {/* Sound Sticker Attachment */}
              <div className="p-3 rounded-2xl bg-[#181B25] border border-white/[0.07] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                    <Volume2 className="w-3.5 h-3.5 text-emerald-400" />
                    Sticker Sound {audioUrl ? `· ${describeStickerSound(audioUrl)}` : '(Silent)'}
                  </span>
                  {audioUrl && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setPlayingPreview(true);
                          void playStickerSound(audioUrl, () => setPlayingPreview(false));
                        }}
                        className="h-7 px-2 rounded-lg bg-emerald-500/20 text-emerald-300 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <Play className="w-3 h-3 fill-current" />
                        <span>{playingPreview ? 'Playing' : 'Test'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          stopStickerSound();
                          setPlayingPreview(false);
                          setAudioUrl('');
                        }}
                        className="h-7 px-2 rounded-lg bg-rose-500/15 text-rose-300 text-[11px] font-semibold cursor-pointer"
                      >
                        Clear
                      </button>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                  {STICKER_SOUND_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        setAudioUrl(preset.audioUrl);
                        setPlayingPreview(true);
                        void playStickerSound(preset.audioUrl, () => setPlayingPreview(false));
                      }}
                      className={`shrink-0 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold cursor-pointer ${
                        audioUrl === preset.audioUrl
                          ? 'bg-emerald-500 text-zinc-950'
                          : 'bg-[#222634] text-zinc-200 hover:bg-[#2C3144]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void toggleRecordSound()}
                    className={`flex-1 min-h-[36px] px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                      recordingSound
                        ? 'bg-rose-600 text-white animate-pulse'
                        : 'bg-[#222634] hover:bg-[#2C3144] text-zinc-200'
                    }`}
                  >
                    {recordingSound ? (
                      <>
                        <Square className="w-3.5 h-3.5 fill-current" />
                        <span>Stop ({recordSeconds}s / 4s)</span>
                      </>
                    ) : (
                      <>
                        <Mic className="w-3.5 h-3.5 text-rose-400" />
                        <span>Record Sound (4s)</span>
                      </>
                    )}
                  </button>

                  <label className="flex-1 min-h-[36px] px-3 rounded-xl bg-[#222634] hover:bg-[#2C3144] text-zinc-200 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer">
                    <Upload className="w-3.5 h-3.5 text-violet-300" />
                    <span>Upload Audio</span>
                    <input
                      type="file"
                      accept="audio/*"
                      onChange={(e) => void handleUploadSoundFile(e)}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>
            </div>
          </div>

          {error && (
            <p className="px-3 py-2 rounded-xl bg-rose-500/15 border border-rose-500/30 text-xs text-rose-200">
              {error}
            </p>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-4 py-3 border-t border-white/[0.08] bg-[#0F1118] flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="min-h-[42px] px-4 rounded-xl bg-[#1D2130] hover:bg-[#262B3D] text-zinc-200 text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave(false)}
            className="min-h-[42px] px-4 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Check className="w-4 h-4" />
            <span>{saving ? 'Saving...' : isEditingOwned ? 'Save Changes' : 'Save Sticker'}</span>
          </button>
          {canSendToChat && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave(true)}
              className="min-h-[42px] px-4 rounded-xl bg-[#25D366] hover:bg-emerald-400 text-zinc-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Save & Send</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
