import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Eraser, PenTool, RotateCcw, Trash2, X } from 'lucide-react';
import type { LiveWhiteboardState, WhiteboardPoint, WhiteboardStroke } from '../types';

interface LiveWhiteboardBoardProps {
  whiteboard: LiveWhiteboardState;
  currentUid: string;
  currentDisplayName: string;
  canEdit: boolean;
  onAddStroke: (stroke: WhiteboardStroke) => void;
  onUndo?: () => void;
  onClear?: () => void;
  onStop?: () => void;
  compact?: boolean;
  headerLabel?: string;
}

const PEN_COLORS = ['#111827', '#EF4444', '#2563EB', '#10B981', '#F59E0B', '#8B5CF6'];
const BRUSH_SIZES = [3, 6, 12];

function drawStrokeList(
  ctx: CanvasRenderingContext2D,
  strokes: WhiteboardStroke[],
  width: number,
  height: number
) {
  const scaleBase = Math.min(width / 1280, height / 720);
  for (const stroke of strokes) {
    if (!stroke.points || stroke.points.length === 0) continue;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalCompositeOperation = stroke.tool === 'eraser' ? 'destination-out' : 'source-over';
    ctx.strokeStyle = stroke.tool === 'eraser' ? 'rgba(0,0,0,1)' : stroke.color || '#111827';
    const baseSize = stroke.tool === 'eraser' ? Math.max(stroke.size * 2.4, 16) : stroke.size;
    ctx.lineWidth = Math.max(1.5, baseSize * Math.max(0.45, scaleBase));

    const pts = stroke.points;
    ctx.beginPath();
    if (pts.length === 1) {
      const p0 = pts[0];
      ctx.arc(p0.x * width, p0.y * height, ctx.lineWidth / 2, 0, Math.PI * 2);
      ctx.fillStyle = stroke.tool === 'eraser' ? 'rgba(0,0,0,1)' : stroke.color || '#111827';
      ctx.fill();
    } else {
      ctx.moveTo(pts[0].x * width, pts[0].y * height);
      for (let i = 1; i < pts.length - 1; i++) {
        const midX = ((pts[i].x + pts[i + 1].x) / 2) * width;
        const midY = ((pts[i].y + pts[i + 1].y) / 2) * height;
        ctx.quadraticCurveTo(pts[i].x * width, pts[i].y * height, midX, midY);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last.x * width, last.y * height);
      ctx.stroke();
    }
    ctx.restore();
  }
}

export const LiveWhiteboardBoard: React.FC<LiveWhiteboardBoardProps> = ({
  whiteboard,
  currentUid,
  currentDisplayName,
  canEdit,
  onAddStroke,
  onUndo,
  onClear,
  onStop,
  compact = false,
  headerLabel,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const inkCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [tool, setTool] = useState<'pen' | 'eraser'>('pen');
  const [color, setColor] = useState('#111827');
  const [size, setSize] = useState(5);
  const [draftStroke, setDraftStroke] = useState<WhiteboardStroke | null>(null);
  const draftStrokeRef = useRef<WhiteboardStroke | null>(null);
  const activePointerIdRef = useRef<number | null>(null);

  const renderCanvas = useCallback(
    (overrideDraft?: WhiteboardStroke | null) => {
      const canvas = canvasRef.current;
      const container = containerRef.current;
      if (!canvas || !container) return;

      const rect = container.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.round(rect.width * dpr);
      const targetH = Math.round(rect.height * dpr);

      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      if (!inkCanvasRef.current) {
        inkCanvasRef.current = document.createElement('canvas');
      }
      const inkCanvas = inkCanvasRef.current;
      if (inkCanvas.width !== targetW || inkCanvas.height !== targetH) {
        inkCanvas.width = targetW;
        inkCanvas.height = targetH;
      }

      const inkCtx = inkCanvas.getContext('2d');
      const mainCtx = canvas.getContext('2d');
      if (!inkCtx || !mainCtx) return;

      inkCtx.clearRect(0, 0, targetW, targetH);
      const activeDraft = overrideDraft !== undefined ? overrideDraft : draftStrokeRef.current;
      const allStrokes = activeDraft
        ? [...whiteboard.strokes, activeDraft]
        : whiteboard.strokes;

      drawStrokeList(inkCtx, allStrokes, targetW, targetH);

      mainCtx.clearRect(0, 0, targetW, targetH);
      mainCtx.fillStyle = '#FFFFFF';
      mainCtx.fillRect(0, 0, targetW, targetH);

      // Subtle architectural dot grid on white surface
      mainCtx.fillStyle = 'rgba(15, 23, 42, 0.08)';
      const step = Math.max(18, Math.round(28 * dpr));
      for (let gx = step; gx < targetW; gx += step) {
        for (let gy = step; gy < targetH; gy += step) {
          mainCtx.fillRect(gx, gy, Math.max(1, dpr * 0.9), Math.max(1, dpr * 0.9));
        }
      }

      mainCtx.drawImage(inkCanvas, 0, 0);
    },
    [whiteboard.strokes]
  );

  useEffect(() => {
    renderCanvas();
  }, [renderCanvas, draftStroke]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      renderCanvas();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [renderCanvas]);

  const toNormalizedPoint = (clientX: number, clientY: number): WhiteboardPoint | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!canEdit) return;
    if (activePointerIdRef.current !== null) return;
    const pt = toNormalizedPoint(e.clientX, e.clientY);
    if (!pt) return;
    activePointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    const stroke: WhiteboardStroke = {
      id: `wb_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      uid: currentUid,
      displayName: currentDisplayName,
      tool,
      color,
      size,
      points: [pt],
      createdAt: Date.now(),
    };
    draftStrokeRef.current = stroke;
    setDraftStroke(stroke);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!canEdit || activePointerIdRef.current !== e.pointerId) return;
    const current = draftStrokeRef.current;
    if (!current) return;
    const pt = toNormalizedPoint(e.clientX, e.clientY);
    if (!pt) return;

    const last = current.points[current.points.length - 1];
    if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 0.002) {
      return;
    }

    const nextStroke: WhiteboardStroke = {
      ...current,
      points: [...current.points, pt],
    };
    draftStrokeRef.current = nextStroke;
    renderCanvas(nextStroke);
  };

  const finishStroke = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    activePointerIdRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }

    const completed = draftStrokeRef.current;
    draftStrokeRef.current = null;
    setDraftStroke(null);

    if (completed && completed.points.length > 0) {
      onAddStroke(completed);
    }
  };

  const statusText = useMemo(() => {
    if (headerLabel) return headerLabel;
    return canEdit ? 'Live Whiteboard · Draw & erase together' : 'Live Whiteboard · View only';
  }, [canEdit, headerLabel]);

  return (
    <div className="w-full h-full flex flex-col bg-[#10131C] rounded-2xl overflow-hidden border border-white/15">
      {/* Toolbar */}
      <div
        className={`flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#151926] ${
          compact ? 'px-2.5 py-2' : 'px-3 py-2'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-white/90 truncate">
            <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
            <span className="truncate">{statusText}</span>
          </span>
        </div>

        {canEdit && (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setTool('pen')}
              title="Pen"
              className={`h-7 px-2.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                tool === 'pen'
                  ? 'bg-emerald-500 text-white shadow-sm'
                  : 'bg-white/10 text-gray-300 hover:bg-white/15'
              }`}
            >
              <PenTool className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Pen</span>
            </button>

            <button
              type="button"
              onClick={() => setTool('eraser')}
              title="Eraser"
              className={`h-7 px-2.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                tool === 'eraser'
                  ? 'bg-rose-500 text-white shadow-sm'
                  : 'bg-white/10 text-gray-300 hover:bg-white/15'
              }`}
            >
              <Eraser className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Eraser</span>
            </button>

            <div className="flex items-center gap-1 px-1.5 py-1 rounded-lg bg-black/25">
              {PEN_COLORS.map((swatch) => (
                <button
                  key={swatch}
                  type="button"
                  onClick={() => {
                    setColor(swatch);
                    setTool('pen');
                  }}
                  aria-label={`Color ${swatch}`}
                  className={`w-4 h-4 rounded-full border transition-transform ${
                    tool === 'pen' && color === swatch
                      ? 'border-white scale-110 ring-1 ring-white/80'
                      : 'border-white/30 hover:scale-105'
                  }`}
                  style={{ backgroundColor: swatch }}
                />
              ))}
            </div>

            <div className="flex items-center gap-1 px-1 py-0.5 rounded-lg bg-black/25">
              {BRUSH_SIZES.map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => setSize(sz)}
                  title={`Stroke size ${sz}`}
                  className={`w-6 h-6 rounded-md flex items-center justify-center transition-colors ${
                    size === sz ? 'bg-white/25' : 'hover:bg-white/10'
                  }`}
                >
                  <span
                    className="rounded-full bg-white"
                    style={{
                      width: `${Math.min(12, sz + 2)}px`,
                      height: `${Math.min(12, sz + 2)}px`,
                    }}
                  />
                </button>
              ))}
            </div>

            {onUndo && (
              <button
                type="button"
                onClick={onUndo}
                disabled={whiteboard.strokes.length === 0}
                title="Undo last stroke"
                className="h-7 px-2 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-40 text-white text-[11px] font-semibold inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}

            {onClear && (
              <button
                type="button"
                onClick={onClear}
                disabled={whiteboard.strokes.length === 0}
                title="Clear whiteboard"
                className="h-7 px-2 rounded-lg bg-white/10 hover:bg-rose-500/30 disabled:opacity-40 text-white text-[11px] font-semibold inline-flex items-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Clear</span>
              </button>
            )}

            {onStop && (
              <button
                type="button"
                onClick={onStop}
                title="Close whiteboard"
                className="h-7 px-2.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 text-rose-200 text-[11px] font-semibold inline-flex items-center gap-1 border border-rose-400/30"
              >
                <X className="w-3.5 h-3.5" />
                <span>Stop</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Responsive 16:9 Whiteboard Surface */}
      <div className="flex-1 min-h-0 flex items-center justify-center p-2 bg-[#0B0D14]">
        <div
          ref={containerRef}
          className="relative w-full h-full max-h-full aspect-video rounded-xl overflow-hidden shadow-lg border border-white/10 bg-white"
        >
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={finishStroke}
            onPointerCancel={finishStroke}
            className={`w-full h-full block touch-none ${
              canEdit
                ? tool === 'eraser'
                  ? 'cursor-cell'
                  : 'cursor-crosshair'
                : 'cursor-default'
            }`}
          />
        </div>
      </div>
    </div>
  );
};
