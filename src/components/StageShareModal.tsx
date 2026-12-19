import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Eraser,
  ExternalLink,
  Film,
  Image as ImageIcon,
  MonitorUp,
  PenTool,
  Smartphone,
  Type,
  X,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export interface StageShareResult {
  stream: MediaStream;
  label: string;
  cleanup: () => void;
}

export type ScreenCaptureIssue =
  | 'unsupported'
  | 'permission_denied'
  | 'embedded_blocked'
  | 'gesture_required'
  | null;

export function isEmbeddedContext(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function isInAppWebView(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent.toLowerCase();
  return /fbav|fban|instagram|line\/|whatsapp|micromessenger|tiktok|snapchat|; wv\)|\bwv\b/.test(
    ua
  );
}

export function canUseNativeScreenShare(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (typeof navigator.mediaDevices?.getDisplayMedia === 'function') return true;
  const legacyNav = navigator as unknown as {
    getDisplayMedia?: (opts: MediaStreamConstraints) => Promise<MediaStream>;
  };
  return typeof legacyNav.getDisplayMedia === 'function';
}

export function classifyScreenShareError(err: unknown): Exclude<ScreenCaptureIssue, null> {
  const name = (err as { name?: string })?.name;
  if (name === 'SecurityError' || (isEmbeddedContext() && name === 'NotAllowedError')) {
    return 'embedded_blocked';
  }
  if (name === 'NotAllowedError' || name === 'AbortError') {
    return 'permission_denied';
  }
  if (name === 'InvalidStateError') {
    return 'gesture_required';
  }
  return 'unsupported';
}

export async function requestNativeDisplayMedia(): Promise<MediaStream> {
  if (typeof navigator.mediaDevices?.getDisplayMedia === 'function') {
    const attempts: DisplayMediaStreamOptions[] = [
      {
        video: {
          displaySurface: 'monitor',
          width: { ideal: 3840 },
          height: { ideal: 2160 },
          frameRate: { ideal: 30, max: 60 },
        },
        audio: true,
        surfaceSwitching: 'include',
        monitorTypeSurfaces: 'include',
        selfBrowserSurface: 'exclude',
      } as DisplayMediaStreamOptions,
      {
        video: {
          displaySurface: 'monitor',
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          frameRate: { ideal: 30 },
        },
        audio: true,
        surfaceSwitching: 'include',
        monitorTypeSurfaces: 'include',
        selfBrowserSurface: 'exclude',
      } as DisplayMediaStreamOptions,
      {
        video: {
          width: { ideal: 3840 },
          height: { ideal: 2160 },
          frameRate: { ideal: 30 },
        },
        audio: true,
        surfaceSwitching: 'include',
        monitorTypeSurfaces: 'include',
      } as DisplayMediaStreamOptions,
      {
        video: { frameRate: { ideal: 30 } },
        audio: true,
      },
      { video: true, audio: true },
      { video: true },
    ];

    let lastErr: unknown = null;
    for (const constraints of attempts) {
      try {
        return await navigator.mediaDevices.getDisplayMedia(constraints);
      } catch (err) {
        lastErr = err;
        const name = (err as { name?: string })?.name;
        if (
          name === 'NotAllowedError' ||
          name === 'AbortError' ||
          name === 'SecurityError' ||
          name === 'InvalidStateError'
        ) {
          throw err;
        }
      }
    }
    throw lastErr || new DOMException('Display capture unavailable', 'NotSupportedError');
  }

  const legacyNav = navigator as unknown as {
    getDisplayMedia?: (opts: MediaStreamConstraints) => Promise<MediaStream>;
  };
  if (typeof legacyNav.getDisplayMedia === 'function') {
    try {
      return await legacyNav.getDisplayMedia({ video: true, audio: true });
    } catch (err) {
      const name = (err as { name?: string })?.name;
      if (
        name === 'NotAllowedError' ||
        name === 'AbortError' ||
        name === 'SecurityError' ||
        name === 'InvalidStateError'
      ) {
        throw err;
      }
      return await legacyNav.getDisplayMedia({ video: true });
    }
  }
  throw new DOMException('Display capture unavailable', 'NotSupportedError');
}

interface StageShareModalProps {
  open: boolean;
  initialIssue?: ScreenCaptureIssue;
  onClose: () => void;
  onStartStream: (result: StageShareResult) => void;
  onStartInteractiveWhiteboard?: () => void;
}

const INK_COLORS = ['#FFFFFF', '#F43F5E', '#38BDF8', '#FACC15', '#34D399'];

export const StageShareModal: React.FC<StageShareModalProps> = ({
  open,
  initialIssue = null,
  onClose,
  onStartStream,
  onStartInteractiveWhiteboard,
}) => {
  const [tab, setTab] = useState<'menu' | 'board' | 'slides' | 'note'>('menu');
  const [inkColor, setInkColor] = useState('#FFFFFF');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [captureIssue, setCaptureIssue] = useState<ScreenCaptureIssue>(initialIssue);
  const [requestingCapture, setRequestingCapture] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [downloadedLauncher, setDownloadedLauncher] = useState(false);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [slideImages, setSlideImages] = useState<{ url: string; name: string }[]>([]);
  const [slideIdx, setSlideIdx] = useState(0);

  const boardCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);

  const { isInstallable, isInstalled, isIOS, isEmbedded, install, downloadShortcut } =
    usePWAInstall();
  const nativeSupported = canUseNativeScreenShare();
  const inAppBrowser = isInAppWebView();

  useEffect(() => {
    if (!open) {
      setTab('menu');
      setErrorMsg(null);
      setRequestingCapture(false);
      setCopiedLink(false);
      setDownloadedLauncher(false);
      return;
    }
    setCaptureIssue(initialIssue ?? (nativeSupported ? null : 'unsupported'));
  }, [open, initialIssue, nativeSupported]);

  useEffect(() => {
    if (!open || tab !== 'board') return;
    const canvas = boardCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#0F131D';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }, [open, tab]);

  if (!open) return null;

  const currentHref = typeof window !== 'undefined' ? window.location.href : '/';

  const getBoardCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = boardCanvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const handleNativeCapture = async () => {
    if (requestingCapture) return;
    setErrorMsg(null);
    setRequestingCapture(true);
    try {
      const stream = await requestNativeDisplayMedia();
      onStartStream({
        stream,
        label: 'Screen',
        cleanup: () => {
          stream.getTracks().forEach((t) => t.stop());
        },
      });
      onClose();
    } catch (err) {
      const issue = classifyScreenShareError(err);
      setCaptureIssue(issue);
      if (issue === 'permission_denied') {
        setErrorMsg(
          'Screen share permission was declined or blocked. Tap again to allow, or check your browser site permissions.'
        );
      } else if (issue === 'embedded_blocked') {
        setErrorMsg(
          'This embedded or in-app browser blocked screen sharing. Open Knect in your main browser or install the app below.'
        );
      } else {
        setErrorMsg(
          'Live screen capture is unavailable in this browser view. Open in Chrome/Edge, install Knect, or share media below.'
        );
      }
    } finally {
      setRequestingCapture(false);
    }
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(currentHref);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      setErrorMsg('Could not copy link automatically. Copy the page address from your browser.');
    }
  };

  const handleInstallOrDownload = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (accepted) return;
    }
    downloadShortcut();
    setDownloadedLauncher(true);
    setTimeout(() => setDownloadedLauncher(false), 3000);
  };

  const handleVideoFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);

    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.src = url;
    video.loop = true;
    video.playsInline = true;
    video.muted = false;

    const canvas = document.createElement('canvas');
    canvas.width = 1920;
    canvas.height = 1080;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      URL.revokeObjectURL(url);
      return;
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    let rafId = 0;
    let audioCtx: AudioContext | null = null;
    let cleaned = false;

    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      cancelAnimationFrame(rafId);
      video.pause();
      video.src = '';
      URL.revokeObjectURL(url);
      if (audioCtx) {
        audioCtx.close().catch(() => {});
      }
    };

    video.onloadedmetadata = async () => {
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        const maxDim = 3840;
        const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
        canvas.width = Math.max(360, Math.round(video.videoWidth * scale));
        canvas.height = Math.max(360, Math.round(video.videoHeight * scale));
      }
      try {
        await video.play();
      } catch {
        video.muted = true;
        await video.play().catch(() => {});
      }

      const drawLoop = () => {
        if (cleaned) return;
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        if (video.videoWidth > 0 && video.videoHeight > 0) {
          const scale = Math.min(
            canvas.width / video.videoWidth,
            canvas.height / video.videoHeight
          );
          const w = video.videoWidth * scale;
          const h = video.videoHeight * scale;
          ctx.drawImage(video, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
        }
        rafId = requestAnimationFrame(drawLoop);
      };
      drawLoop();

      const outStream = canvas.captureStream(30);
      try {
        const AudioCtor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioCtor) {
          audioCtx = new AudioCtor();
          const source = audioCtx.createMediaElementSource(video);
          const dest = audioCtx.createMediaStreamDestination();
          source.connect(dest);
          source.connect(audioCtx.destination);
          dest.stream.getAudioTracks().forEach((t) => outStream.addTrack(t));
        }
      } catch {
        // video-only fallback
      }

      onStartStream({
        stream: outStream,
        label: `Video Clip (${file.name})`,
        cleanup,
      });
      onClose();
    };

    video.onerror = () => {
      cleanup();
      setErrorMsg('Could not play that video format.');
    };
  };

  const handleImageFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setErrorMsg(null);

    if (files.length === 1) {
      const file = files[0];
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = 1920;
        canvas.height = 1080;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(url);
          return;
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';

        const paint = () => {
          ctx.fillStyle = '#0B0D14';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          const scale = Math.min(canvas.width / img.width, canvas.height / img.height);
          const w = img.width * scale;
          const h = img.height * scale;
          ctx.drawImage(img, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
        };
        paint();
        const interval = setInterval(paint, 1000);
        const stream = canvas.captureStream(15);

        onStartStream({
          stream,
          label: `Photo (${file.name})`,
          cleanup: () => {
            clearInterval(interval);
            URL.revokeObjectURL(url);
          },
        });
        onClose();
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        setErrorMsg('Could not load that image.');
      };
      img.src = url;
      return;
    }

    const items = files.map((f) => ({
      url: URL.createObjectURL(f),
      name: f.name,
    }));
    setSlideImages(items);
    setSlideIdx(0);
    setTab('slides');
  };

  const handleStartSlideshow = () => {
    if (slideImages.length === 0) return;
    const loadedImgs = slideImages.map((item) => {
      const img = new Image();
      img.src = item.url;
      return img;
    });
    const canvas = document.createElement('canvas');
    canvas.width = 1920;
    canvas.height = 1080;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    let current = slideIdx;
    const paint = () => {
      const img = loadedImgs[current];
      ctx.fillStyle = '#0B0D14';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      if (img && img.complete && img.naturalWidth > 0) {
        const scale = Math.min(canvas.width / img.naturalWidth, canvas.height / img.naturalHeight);
        const w = img.naturalWidth * scale;
        const h = img.naturalHeight * scale;
        ctx.drawImage(img, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
      }
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(18, canvas.height - 44, 90, 28);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 14px sans-serif';
      ctx.fillText(`Slide ${current + 1}/${loadedImgs.length}`, 30, canvas.height - 25);
    };
    paint();
    const paintInterval = setInterval(paint, 1000);
    const cycleInterval = setInterval(() => {
      current = (current + 1) % loadedImgs.length;
      paint();
    }, 4500);
    const stream = canvas.captureStream(15);

    onStartStream({
      stream,
      label: `Slides (${slideImages.length} photos)`,
      cleanup: () => {
        clearInterval(paintInterval);
        clearInterval(cycleInterval);
        slideImages.forEach((s) => URL.revokeObjectURL(s.url));
      },
    });
    onClose();
  };

  const handleStartNoteSlide = (e: React.FormEvent) => {
    e.preventDefault();
    const heading = noteTitle.trim() || 'Live Stage Note';
    const body = noteBody.trim();
    if (!body) {
      setErrorMsg('Enter text or notes to broadcast.');
      return;
    }

    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const paint = () => {
      const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
      grad.addColorStop(0, '#131624');
      grad.addColorStop(1, '#090A0F');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      ctx.fillStyle = '#A78BFA';
      ctx.font = 'bold 38px sans-serif';
      ctx.fillText(heading.slice(0, 48), 72, 130);

      ctx.fillStyle = '#F4F4F5';
      ctx.font = '28px sans-serif';
      const words = body.split(/\s+/);
      let line = '';
      let y = 210;
      for (const w of words) {
        const test = line ? `${line} ${w}` : w;
        if (ctx.measureText(test).width > canvas.width - 144) {
          ctx.fillText(line, 72, y);
          line = w;
          y += 42;
          if (y > canvas.height - 72) break;
        } else {
          line = test;
        }
      }
      if (line && y <= canvas.height - 72) {
        ctx.fillText(line, 72, y);
      }
    };
    paint();
    const interval = setInterval(paint, 1000);
    const stream = canvas.captureStream(15);

    onStartStream({
      stream,
      label: heading,
      cleanup: () => clearInterval(interval),
    });
    onClose();
  };

  const handleStartWhiteboard = () => {
    const canvas = boardCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const interval = setInterval(() => {
      if (ctx) {
        ctx.fillStyle = '#0F131D';
        ctx.fillRect(0, 0, 2, 2);
      }
    }, 500);
    const stream = canvas.captureStream(30);
    onStartStream({
      stream,
      label: 'Live Whiteboard',
      cleanup: () => clearInterval(interval),
    });
    onClose();
  };

  const showBrowserAppCard =
    captureIssue !== null || !nativeSupported || inAppBrowser || isEmbedded;

  return (
    <div className="fixed inset-0 z-[70] bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-md max-h-[90dvh] overflow-y-auto bg-[#131620] border border-white/15 rounded-t-3xl sm:rounded-3xl p-5 space-y-4 shadow-2xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-2xl bg-violet-600/25 text-violet-300 flex items-center justify-center">
              <MonitorUp className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-display text-base font-bold text-white">Share to Stage</h3>
              <p className="text-[11px] text-zinc-400">
                Stream your screen, screenshots, video, or whiteboard live
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share sheet"
            className="w-9 h-9 rounded-full bg-[#1E2230] text-zinc-300 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {errorMsg && (
          <p className="text-xs text-rose-300 bg-rose-500/15 border border-rose-400/25 rounded-xl px-3 py-2">
            {errorMsg}
          </p>
        )}

        {tab === 'menu' && (
          <div className="space-y-2.5">
            {nativeSupported && (
              <button
                type="button"
                disabled={requestingCapture}
                onClick={() => void handleNativeCapture()}
                className="w-full min-h-[54px] px-4 rounded-2xl bg-violet-600 hover:bg-violet-500 disabled:opacity-70 text-white font-semibold text-sm flex items-center gap-3 cursor-pointer"
              >
                <MonitorUp className="w-5 h-5 shrink-0" />
                <div className="min-w-0 text-left">
                  <p className="font-display font-bold leading-tight">
                    {requestingCapture
                      ? 'Asking Screen Permission...'
                      : captureIssue === 'permission_denied'
                        ? 'Ask Screen Share Permission Again'
                        : 'Share Whole Screen / Window / Tab'}
                  </p>
                  <p className="text-[11px] text-violet-100/85">
                    {captureIssue === 'permission_denied'
                      ? 'Tap to prompt browser screen permission (choose Entire Screen in picker)'
                      : 'Choose Entire Screen, an app Window, or a browser Tab'}
                  </p>
                </div>
              </button>
            )}

            {showBrowserAppCard && (
              <div className="rounded-2xl bg-[#181C29] border border-amber-400/25 p-3.5 space-y-2.5">
                <div className="space-y-1">
                  <p className="text-xs font-bold text-amber-200">
                    {!nativeSupported
                      ? isInstalled && isIOS
                        ? 'iPhone / iPad Screen Capture Limit'
                        : inAppBrowser || isEmbedded
                          ? 'In-App Browser Blocked Screen Share'
                          : 'Browser Screen Share Not Available Here'
                      : captureIssue === 'embedded_blocked'
                        ? 'Embedded Window Blocked Screen Share'
                        : captureIssue === 'permission_denied'
                          ? 'Screen Share Permission Blocked or Dismissed'
                          : 'Use Installed App or Full Browser for Screen Share'}
                  </p>
                  <p className="text-[11px] leading-relaxed text-zinc-300">
                    {isInstalled && !nativeSupported && isIOS
                      ? 'iOS Safari web apps restrict live OS screen broadcast. You can share a screen recording video, screenshots, or whiteboard right below.'
                      : !nativeSupported || inAppBrowser || isEmbedded
                        ? isIOS
                          ? 'Open Knect directly in Safari or Chrome, or share a screen recording, screenshots, or whiteboard below.'
                          : 'In-app browsers often block live screen capture. Open Knect in Chrome/Edge or install the Knect App for full screen sharing, or share media below.'
                        : 'Allow screen recording/capture in your browser site settings, or install the Knect App for standalone full-screen sharing.'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {!isInstalled && isInstallable && (
                    <button
                      type="button"
                      onClick={() => void handleInstallOrDownload()}
                      className="min-h-[38px] px-3 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Smartphone className="w-3.5 h-3.5" />
                      <span>Install Knect App</span>
                    </button>
                  )}

                  {!isInstalled && !isInstallable && !isIOS && (
                    <button
                      type="button"
                      onClick={() => void handleInstallOrDownload()}
                      className="min-h-[38px] px-3 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{downloadedLauncher ? 'App File Saved' : 'Download Knect App'}</span>
                    </button>
                  )}

                  {(isEmbedded || inAppBrowser || !nativeSupported) && (
                    <a
                      href={currentHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[38px] px-3 rounded-xl bg-[#24293B] hover:bg-[#2E344B] border border-white/10 text-zinc-100 text-xs font-semibold flex items-center gap-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5 text-sky-300" />
                      <span>Open in Browser</span>
                    </a>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleCopyUrl()}
                    className="min-h-[38px] px-3 rounded-xl bg-[#24293B] hover:bg-[#2E344B] border border-white/10 text-zinc-100 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedLink ? (
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 text-zinc-300" />
                    )}
                    <span>{copiedLink ? 'Link Copied' : 'Copy App Link'}</span>
                  </button>
                </div>
              </div>
            )}

            <label className="w-full min-h-[54px] px-4 rounded-2xl bg-white hover:bg-zinc-200 text-zinc-950 font-semibold text-sm flex items-center gap-3 cursor-pointer">
              <Film className="w-5 h-5 shrink-0" />
              <div className="min-w-0 text-left">
                <p className="font-display font-bold leading-tight">Share Screen Recording / Video</p>
                <p className="text-[11px] text-zinc-600">Streams video & sound live to stage</p>
              </div>
              <input
                type="file"
                accept="video/*"
                onChange={handleVideoFile}
                className="hidden"
              />
            </label>

            <label className="w-full min-h-[54px] px-4 rounded-2xl bg-[#1A1E2B] hover:bg-[#242A3B] border border-white/10 text-white font-semibold text-sm flex items-center gap-3 cursor-pointer">
              <ImageIcon className="w-5 h-5 text-sky-300 shrink-0" />
              <div className="min-w-0 text-left">
                <p className="font-display font-bold leading-tight">Share Screenshots / Photo Slides</p>
                <p className="text-[11px] text-zinc-400">Pick 1 or multiple screenshots to display</p>
              </div>
              <input
                type="file"
                accept="image/*"
                multiple
                onChange={handleImageFiles}
                className="hidden"
              />
            </label>

            <button
              type="button"
              onClick={() => setTab('note')}
              className="w-full min-h-[54px] px-4 rounded-2xl bg-[#1A1E2B] hover:bg-[#242A3B] border border-white/10 text-white font-semibold text-sm flex items-center gap-3 cursor-pointer"
            >
              <Type className="w-5 h-5 text-amber-300 shrink-0" />
              <div className="min-w-0 text-left">
                <p className="font-display font-bold leading-tight">Share Live Text / Slide</p>
                <p className="text-[11px] text-zinc-400">Broadcast notes or announcements on stage</p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                if (onStartInteractiveWhiteboard) {
                  onStartInteractiveWhiteboard();
                  onClose();
                } else {
                  setTab('board');
                }
              }}
              className="w-full min-h-[54px] px-4 rounded-2xl bg-[#1A1E2B] hover:bg-[#242A3B] border border-white/10 text-white font-semibold text-sm flex items-center gap-3 cursor-pointer"
            >
              <PenTool className="w-5 h-5 text-emerald-300 shrink-0" />
              <div className="min-w-0 text-left">
                <p className="font-display font-bold leading-tight">Share Interactive Whiteboard</p>
                <p className="text-[11px] text-zinc-400">Draw, erase &amp; collaborate live on stage</p>
              </div>
            </button>
          </div>
        )}

        {tab === 'slides' && (
          <div className="space-y-3">
            <div className="relative aspect-video rounded-2xl overflow-hidden bg-black border border-white/10">
              {slideImages[slideIdx] && (
                <img
                  src={slideImages[slideIdx].url}
                  alt={slideImages[slideIdx].name}
                  className="w-full h-full object-contain"
                />
              )}
              <div className="absolute bottom-2 left-2 px-2.5 py-1 rounded-full bg-black/75 text-xs font-semibold text-white">
                {slideIdx + 1} / {slideImages.length}
              </div>
              <div className="absolute bottom-2 right-2 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setSlideIdx((i) => (i - 1 + slideImages.length) % slideImages.length)
                  }
                  className="w-8 h-8 rounded-full bg-black/75 text-white flex items-center justify-center cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setSlideIdx((i) => (i + 1) % slideImages.length)}
                  className="w-8 h-8 rounded-full bg-black/75 text-white flex items-center justify-center cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  slideImages.forEach((s) => URL.revokeObjectURL(s.url));
                  setSlideImages([]);
                  setTab('menu');
                }}
                className="flex-1 min-h-[44px] rounded-full bg-[#1E2230] text-zinc-200 text-xs font-semibold cursor-pointer"
              >
                Back
              </button>
              <button
                type="button"
                onClick={handleStartSlideshow}
                className="flex-1 min-h-[44px] rounded-full bg-white text-zinc-950 text-xs font-bold cursor-pointer"
              >
                Stream Slides Live
              </button>
            </div>
          </div>
        )}

        {tab === 'note' && (
          <form onSubmit={handleStartNoteSlide} className="space-y-3">
            <input
              type="text"
              maxLength={48}
              value={noteTitle}
              onChange={(e) => setNoteTitle(e.target.value)}
              placeholder="Heading (e.g. Topic or Rules)"
              className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#1A1E2B] border border-white/10 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-violet-500"
            />
            <textarea
              rows={4}
              maxLength={320}
              value={noteBody}
              onChange={(e) => setNoteBody(e.target.value)}
              placeholder="Write anything to display full-screen on the stage..."
              className="w-full p-3.5 rounded-xl bg-[#1A1E2B] border border-white/10 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-violet-500 resize-none"
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setTab('menu')}
                className="flex-1 min-h-[44px] rounded-full bg-[#1E2230] text-zinc-200 text-xs font-semibold cursor-pointer"
              >
                Back
              </button>
              <button
                type="submit"
                className="flex-1 min-h-[44px] rounded-full bg-white text-zinc-950 text-xs font-bold cursor-pointer"
              >
                Share Slide Live
              </button>
            </div>
          </form>
        )}

        {tab === 'board' && (
          <div className="space-y-3">
            <canvas
              ref={boardCanvasRef}
              width={960}
              height={540}
              onPointerDown={(e) => {
                drawingRef.current = true;
                lastPtRef.current = getBoardCoords(e);
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                if (!drawingRef.current || !lastPtRef.current) return;
                const canvas = boardCanvasRef.current;
                const ctx = canvas?.getContext('2d');
                if (!canvas || !ctx) return;
                const pt = getBoardCoords(e);
                ctx.strokeStyle = inkColor;
                ctx.lineWidth = 6;
                ctx.lineCap = 'round';
                ctx.beginPath();
                ctx.moveTo(lastPtRef.current.x, lastPtRef.current.y);
                ctx.lineTo(pt.x, pt.y);
                ctx.stroke();
                lastPtRef.current = pt;
              }}
              onPointerUp={() => {
                drawingRef.current = false;
                lastPtRef.current = null;
              }}
              className="w-full aspect-video rounded-2xl border border-white/15 bg-[#0F131D] touch-none cursor-crosshair"
            />

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {INK_COLORS.map((col) => (
                  <button
                    key={col}
                    type="button"
                    onClick={() => setInkColor(col)}
                    style={{ backgroundColor: col }}
                    aria-label={`Select color ${col}`}
                    className={`w-7 h-7 rounded-full border-2 cursor-pointer ${
                      inkColor === col ? 'border-white scale-110' : 'border-transparent'
                    }`}
                  />
                ))}
              </div>
              <button
                type="button"
                onClick={() => {
                  const canvas = boardCanvasRef.current;
                  const ctx = canvas?.getContext('2d');
                  if (canvas && ctx) {
                    ctx.fillStyle = '#0F131D';
                    ctx.fillRect(0, 0, canvas.width, canvas.height);
                  }
                }}
                className="px-3 py-1.5 rounded-full bg-[#1E2230] text-xs text-zinc-200 flex items-center gap-1 cursor-pointer"
              >
                <Eraser className="w-3.5 h-3.5" />
                <span>Clear</span>
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setTab('menu')}
                className="flex-1 min-h-[44px] rounded-full bg-[#1E2230] text-zinc-200 text-xs font-semibold cursor-pointer"
              >
                Back
              </button>
              <button
                type="button"
                onClick={handleStartWhiteboard}
                className="flex-1 min-h-[44px] rounded-full bg-white text-zinc-950 text-xs font-bold cursor-pointer"
              >
                Share Sketch Live
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
