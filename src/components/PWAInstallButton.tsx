import React, { useState } from 'react';
import { Check, Copy, Download, Share, Smartphone, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'compact' | 'row' | 'banner';
  hideWhenInstalled?: boolean;
  onDismiss?: () => void;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'compact',
  hideWhenInstalled,
  onDismiss,
}) => {
  const { isInstallable, isInstalled, isIOS, isEmbedded, install, downloadShortcut } =
    usePWAInstall();
  const [guideOpen, setGuideOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [downloadedNotice, setDownloadedNotice] = useState(false);

  // Hide compact header button and landing banner (or explicit hideWhenInstalled) once running inside installed app
  if (isInstalled && (hideWhenInstalled ?? variant !== 'row')) {
    return null;
  }

  const handleInstallAction = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (accepted) return;
    }
    setGuideOpen(true);
  };

  const handleDownloadAction = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (accepted) return;
    }
    downloadShortcut();
    setDownloadedNotice(true);
    setTimeout(() => setDownloadedNotice(false), 3000);
    setGuideOpen(true);
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(window.location.origin);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // Ignore clipboard permission denials
    }
  };

  return (
    <>
      {variant === 'compact' && (
        <button
          type="button"
          onClick={() => void handleDownloadAction()}
          aria-label="Download Knect app"
          className="min-h-[40px] sm:min-h-[44px] pl-1.5 pr-3 rounded-full bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer shrink-0 shadow-sm"
        >
          <img
            src="/pwa-192x192.png"
            alt="Knect"
            className="w-6 h-6 rounded-full object-cover shrink-0"
          />
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden sm:inline">Download App</span>
          <span className="sm:hidden">Get App</span>
        </button>
      )}

      {variant === 'row' && (
        <div className="w-full p-3.5 rounded-2xl bg-[#1A1D26] border border-white/10 space-y-3">
          <div className="flex items-center gap-3">
            <img
              src="/pwa-192x192.png"
              alt="Knect App Icon"
              className="w-11 h-11 rounded-2xl object-cover shrink-0 shadow-md ring-1 ring-white/15"
            />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-white">Knect App</p>
              <p className="text-xs text-zinc-400 truncate">
                {isInstalled
                  ? 'Installed on this device'
                  : 'Full-screen live rooms, chat & instant launch'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {isInstalled ? (
              <div className="min-h-[42px] px-3 rounded-xl bg-emerald-500/15 border border-emerald-400/25 text-emerald-300 text-xs font-semibold flex items-center justify-center gap-1.5">
                <Check className="w-4 h-4 shrink-0" />
                <span>Installed</span>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => void handleInstallAction()}
                className="min-h-[42px] px-3 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <Smartphone className="w-4 h-4 shrink-0" />
                <span>Install</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleDownloadAction()}
              className="min-h-[42px] px-3 rounded-xl bg-[#242836] hover:bg-[#2E3344] border border-white/10 text-zinc-100 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4 text-violet-300 shrink-0" />
              <span>Download App</span>
            </button>
          </div>
        </div>
      )}

      {variant === 'banner' && (
        <div className="w-full px-3 sm:px-4 py-2.5 bg-[#13151C]/95 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/pwa-192x192.png"
              alt="Knect App Icon"
              className="w-9 h-9 rounded-xl object-cover shrink-0 ring-1 ring-white/15"
            />
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-semibold text-white truncate">
                Get the Knect App
              </p>
              <p className="text-[11px] text-zinc-400 truncate">
                Install or download for instant full-screen access
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 ml-auto">
            <button
              type="button"
              onClick={() => void handleInstallAction()}
              className="min-h-[36px] px-3 rounded-full bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Smartphone className="w-3.5 h-3.5 shrink-0" />
              <span>Install</span>
            </button>

            <button
              type="button"
              onClick={() => void handleDownloadAction()}
              className="min-h-[36px] px-3 rounded-full bg-[#1F2330] hover:bg-[#2A2F40] border border-white/10 text-zinc-100 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-violet-300 shrink-0" />
              <span>Download App</span>
            </button>

            {onDismiss && (
              <button
                type="button"
                onClick={onDismiss}
                aria-label="Dismiss app download banner"
                className="w-8 h-8 rounded-full bg-[#1D202A] hover:bg-[#282C3A] text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      )}

      {guideOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-sm w-full bg-[#13151C] border border-white/10 rounded-3xl p-6 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <img
                  src="/pwa-192x192.png"
                  alt="Knect App Icon"
                  className="w-11 h-11 rounded-2xl object-cover shrink-0 ring-1 ring-white/15"
                />
                <div className="min-w-0">
                  <h3 className="font-display text-lg font-bold text-white truncate">
                    {isIOS ? 'Install on iPhone / iPad' : 'Get Knect App'}
                  </h3>
                  <p className="text-xs text-zinc-400">
                    {downloadedNotice ? 'Launcher file downloaded' : 'Add Knect to your device'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                aria-label="Close install dialog"
                className="w-9 h-9 rounded-full bg-[#1D202A] text-zinc-200 flex items-center justify-center cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <div className="space-y-2.5 text-sm text-zinc-300">
                <p className="flex items-start gap-2">
                  <span className="font-bold text-white">1.</span>
                  <span>
                    Open this link in <strong>Safari</strong> and tap the{' '}
                    <Share className="w-4 h-4 inline text-violet-300 mx-0.5" />{' '}
                    <strong>Share</strong> button.
                  </span>
                </p>
                <p className="flex items-start gap-2">
                  <span className="font-bold text-white">2.</span>
                  <span>
                    Scroll down and tap <strong>Add to Home Screen</strong>.
                  </span>
                </p>
              </div>
            ) : (
              <div className="space-y-2.5 text-sm text-zinc-300">
                {isEmbedded && (
                  <p className="text-xs text-amber-300 bg-amber-500/10 border border-amber-400/20 rounded-xl px-3 py-2">
                    Open the Knect link directly in Chrome or Edge (outside embedded preview) for one-tap install.
                  </p>
                )}
                <p className="flex items-start gap-2">
                  <span className="font-bold text-white">1.</span>
                  <span>
                    Open Knect in <strong>Chrome</strong> or <strong>Edge</strong>.
                  </span>
                </p>
                <p className="flex items-start gap-2">
                  <span className="font-bold text-white">2.</span>
                  <span>
                    Tap the browser menu (<strong>⋮</strong>) or address bar install icon and select{' '}
                    <strong>Install app</strong> / <strong>Add to Home screen</strong>.
                  </span>
                </p>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  downloadShortcut();
                  setDownloadedNotice(true);
                  setTimeout(() => setDownloadedNotice(false), 3000);
                }}
                className="min-h-[42px] px-3 rounded-full bg-violet-600 hover:bg-violet-500 text-white font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{downloadedNotice ? 'Downloaded!' : 'Download File'}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleCopyUrl()}
                className="min-h-[42px] px-3 rounded-full bg-[#1D202A] hover:bg-[#262A38] text-zinc-100 font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedLink ? 'Link Copied' : 'Copy Link'}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setGuideOpen(false)}
              className="w-full min-h-[44px] rounded-full bg-white hover:bg-zinc-200 text-zinc-950 font-semibold text-sm cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div className="fixed bottom-20 lg:bottom-4 left-4 z-50 flex items-center gap-2 rounded-full bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 shadow-lg">
      <span className="h-2 w-2 rounded-full bg-zinc-950 animate-pulse" />
      <span>Offline — Reconnecting when back online</span>
    </div>
  );
};
