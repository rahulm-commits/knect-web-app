import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Film,
  Heart,
  Home,
  MoreVertical,
  Rocket,
  RotateCcw,
  Send,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { PublicProfile, ReactionKind } from '../types';
import { PresenceBadge } from './PresenceStatus';

interface SwipeViewProps {
  profiles: PublicProfile[];
  onlineUids: string[];
  onSwipePass: (target: PublicProfile) => Promise<void>;
  onSwipeLike: (target: PublicProfile) => Promise<void>;
  onSendReaction: (
    target: PublicProfile,
    opts: { kind: ReactionKind; message: string; emoji: string; targetPhotoUrl: string }
  ) => Promise<void>;
  onResetPasses: () => void;
  filterOpen: boolean;
  onCloseFilter: () => void;
  isProfileHidden?: boolean;
  onToggleProfileVisibility?: () => Promise<void> | void;
}

export const SwipeView: React.FC<SwipeViewProps> = ({
  profiles,
  onlineUids,
  onSwipePass,
  onSwipeLike,
  onSendReaction,
  onResetPasses,
  filterOpen,
  onCloseFilter,
  isProfileHidden = false,
  onToggleProfileVisibility,
}) => {
  const [minAge, setMinAge] = useState(18);
  const [maxAge, setMaxAge] = useState(45);
  const [interestFilter, setInterestFilter] = useState('');
  const [photoIndex, setPhotoIndex] = useState(0);
  const [videoMuted, setVideoMuted] = useState(true);
  const [messageText, setMessageText] = useState('');
  const [sendingReaction, setSendingReaction] = useState(false);
  const [showBioDrawer, setShowBioDrawer] = useState(false);
  const [feedbackToast, setFeedbackToast] = useState<string | null>(null);
  const [dragOffset, setDragOffset] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [exitAnim, setExitAnim] = useState<{
    uid: string;
    direction: 'left' | 'right';
  } | null>(null);
  const [locallyDismissedUids, setLocallyDismissedUids] = useState<Set<string>>(() => new Set());
  const exitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gestureRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    rectLeft: number;
    rectTop: number;
    rectWidth: number;
    rectHeight: number;
    lockedHorizontal: boolean;
    maxMove: number;
  } | null>(null);

  const filteredProfiles = profiles.filter((p) => {
    if (locallyDismissedUids.has(p.uid)) return false;
    if (p.age < minAge || p.age > maxAge) return false;
    if (interestFilter.trim()) {
      const q = interestFilter.trim().toLowerCase();
      const matchBio = p.bio.toLowerCase().includes(q);
      const matchLoc = p.location.toLowerCase().includes(q);
      const matchInt = p.interests.some((i) => i.toLowerCase().includes(q));
      if (!matchBio && !matchLoc && !matchInt) return false;
    }
    return true;
  });

  const current = filteredProfiles[0] || null;
  const nextProfile = filteredProfiles[1] || null;
  const currentPhotos = current
    ? current.photos.length > 0
      ? current.photos
      : [current.photoUrl]
    : [];
  const currentMediaItems: { type: 'photo' | 'video'; url: string }[] = current
    ? [
        ...(current.videoUrl ? [{ type: 'video' as const, url: current.videoUrl }] : []),
        ...currentPhotos.map((url) => ({ type: 'photo' as const, url })),
      ]
    : [];
  const activeMedia =
    currentMediaItems[photoIndex % Math.max(1, currentMediaItems.length)] || null;
  const activePhoto =
    (activeMedia?.type === 'photo' ? activeMedia.url : currentPhotos[0]) || '';
  const nextPhoto = nextProfile
    ? nextProfile.photos[0] || nextProfile.photoUrl
    : '';

  useEffect(() => {
    setLocallyDismissedUids((prev) => {
      if (prev.size === 0) return prev;
      const present = new Set(profiles.map((p) => p.uid));
      let changed = false;
      const next = new Set<string>();
      prev.forEach((uid) => {
        if (present.has(uid)) next.add(uid);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [profiles]);

  useEffect(() => {
    setPhotoIndex(0);
    setShowBioDrawer(false);
    setDragOffset(0);
    setIsDragging(false);
    gestureRef.current = null;
  }, [current?.uid]);

  useEffect(() => {
    return () => {
      if (exitTimerRef.current) clearTimeout(exitTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (!current || exitAnim) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (e.key === 'ArrowLeft') triggerSwipeExit('left');
      if (e.key === 'ArrowRight') triggerSwipeExit('right');
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  });

  const showToast = (msg: string) => {
    setFeedbackToast(msg);
    setTimeout(() => setFeedbackToast(null), 2200);
  };

  const triggerSwipeExit = (direction: 'left' | 'right') => {
    if (!current || exitAnim) return;
    const target = current;
    gestureRef.current = null;
    setIsDragging(false);
    setDragOffset(0);
    setExitAnim({ uid: target.uid, direction });

    if (exitTimerRef.current) clearTimeout(exitTimerRef.current);
    exitTimerRef.current = setTimeout(() => {
      setLocallyDismissedUids((prev) => {
        const next = new Set(prev);
        next.add(target.uid);
        return next;
      });
      setExitAnim(null);
      if (direction === 'right') {
        void onSwipeLike(target);
        showToast(`Added ${target.displayName}`);
      } else {
        void onSwipePass(target);
      }
    }, 310);
  };

  const handlePass = () => {
    triggerSwipeExit('left');
  };

  const handleLike = () => {
    triggerSwipeExit('right');
  };

  const handleQuickReaction = async (kind: ReactionKind, msg: string, emoji: string) => {
    if (!current || sendingReaction) return;
    setSendingReaction(true);
    try {
      await onSendReaction(current, {
        kind,
        message: msg,
        emoji,
        targetPhotoUrl: activePhoto || current.photoUrl,
      });
      setMessageText('');
      showToast(`Reaction sent to ${current.displayName}`);
    } finally {
      setSendingReaction(false);
    }
  };

  const handleSendMessageSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = messageText.trim();
    if (!clean || !current) return;
    await handleQuickReaction('message', clean, '💬');
  };

  const isExitingCurrent = Boolean(current && exitAnim?.uid === current.uid);
  const exitDir = isExitingCurrent ? exitAnim?.direction : null;
  const dragProgress = exitDir ? 1 : Math.min(1, Math.abs(dragOffset) / 170);

  const cardStyle: React.CSSProperties =
    exitDir === 'right'
      ? {
          transform: 'translate3d(135%, -14px, 0) rotate(18deg)',
          opacity: 0.95,
          transition: 'transform 310ms cubic-bezier(0.22, 1, 0.36, 1), opacity 310ms ease-out',
        }
      : exitDir === 'left'
        ? {
            transform: 'translate3d(-115%, 24px, 0) rotate(-14deg) scale(0.84)',
            opacity: 0,
            transition:
              'transform 310ms cubic-bezier(0.22, 1, 0.36, 1), opacity 270ms ease-out',
          }
        : {
            transform: `translate3d(${dragOffset}px, ${Math.abs(dragOffset) * -0.04}px, 0) rotate(${dragOffset * 0.045}deg) scale(${
              dragOffset < 0 ? Math.max(0.92, 1 - Math.abs(dragOffset) / 2200) : 1
            })`,
            opacity: dragOffset < 0 ? Math.max(0.42, 1 - Math.abs(dragOffset) / 360) : 1,
            transition: isDragging
              ? 'none'
              : 'transform 240ms cubic-bezier(0.16, 1, 0.3, 1), opacity 240ms ease-out',
          };

  const showStamp = isExitingCurrent || Math.abs(dragOffset) > 35;
  const isRightStamp = exitDir ? exitDir === 'right' : dragOffset > 0;
  const stampOpacity = exitDir ? 1 : Math.min(1, Math.max(0, (Math.abs(dragOffset) - 35) / 85));

  return (
    <div className="flex-1 flex flex-col items-center justify-center px-3 sm:px-6 py-4 pb-24 lg:pb-8 relative overflow-x-hidden">
      {feedbackToast && (
        <div className="fixed top-18 left-1/2 -translate-x-1/2 z-50 px-5 py-2.5 rounded-full bg-white text-zinc-950 font-semibold text-sm shadow-xl">
          {feedbackToast}
        </div>
      )}

      {onToggleProfileVisibility && (
        <div className="w-full max-w-[430px] lg:max-w-5xl flex items-center justify-end mb-2.5">
          <button
            type="button"
            onClick={() => void onToggleProfileVisibility()}
            className={`min-h-[36px] px-3.5 rounded-full border text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer ${
              isProfileHidden
                ? 'bg-amber-400/15 border-amber-300/45 text-amber-200 hover:bg-amber-400/25'
                : 'bg-[#151822] border-white/10 text-zinc-300 hover:bg-[#1E2230] hover:text-white'
            }`}
          >
            {isProfileHidden ? (
              <>
                <EyeOff className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                <span>Profile Hidden in Swipe · Tap to Show</span>
              </>
            ) : (
              <>
                <Eye className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>Hide my profile in Swipe</span>
              </>
            )}
          </button>
        </div>
      )}

      {!current ? (
        <div className="max-w-md w-full bg-[#14161D] border border-white/10 rounded-3xl p-8 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-[#1E212C] mx-auto flex items-center justify-center">
            <Sparkles className="w-7 h-7 text-amber-300" />
          </div>
          <h2 className="font-display text-2xl font-bold text-white">
            You&apos;ve seen everyone nearby
          </h2>
          <p className="text-sm text-zinc-400">
            Check back soon for newly joined members, adjust your age/interest filter, or review profiles you passed on.
          </p>
          <div className="flex items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                setLocallyDismissedUids(new Set());
                onResetPasses();
              }}
              className="min-h-[44px] px-5 rounded-full bg-white text-zinc-950 font-semibold text-sm flex items-center gap-2 hover:bg-zinc-200 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Review profiles</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-6 items-center justify-center">
          {/* Primary Swipe Card Stack */}
          <div className="lg:col-span-7 flex flex-col items-center">
            <div className="relative w-full max-w-[430px] h-[calc(100dvh-13.5rem)] min-h-[470px] max-h-[690px]">
              {/* Next Profile Preview Card Underneath */}
              {nextProfile && (
                <div
                  aria-hidden="true"
                  style={{
                    transform: `scale(${0.94 + dragProgress * 0.06}) translateY(${(1 - dragProgress) * 10}px)`,
                    opacity: 0.65 + dragProgress * 0.35,
                    transition: isDragging
                      ? 'none'
                      : 'transform 300ms cubic-bezier(0.22, 1, 0.36, 1), opacity 300ms ease-out',
                  }}
                  className="pointer-events-none absolute inset-0 rounded-[28px] overflow-hidden bg-[#161820] border border-white/10 shadow-xl"
                >
                  <img
                    src={nextPhoto}
                    alt=""
                    referrerPolicy="no-referrer"
                    draggable={false}
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/50 to-transparent pt-20 pb-5 px-4">
                    <h2 className="font-display text-3xl font-bold text-white tracking-tight">
                      {nextProfile.displayName}{' '}
                      <span className="font-normal text-white/90">{nextProfile.age}</span>
                    </h2>
                  </div>
                </div>
              )}

              {/* Active Interactive Card */}
              <div
                key={current.uid}
                onPointerDown={(e) => {
                  if (exitAnim) return;
                  if (e.button !== 0 && e.pointerType === 'mouse') return;
                  const el = e.target as HTMLElement | null;
                  if (el?.closest('button, input, textarea, a, form')) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  gestureRef.current = {
                    pointerId: e.pointerId,
                    startX: e.clientX,
                    startY: e.clientY,
                    lastX: e.clientX,
                    rectLeft: rect.left,
                    rectTop: rect.top,
                    rectWidth: rect.width,
                    rectHeight: rect.height,
                    lockedHorizontal: false,
                    maxMove: 0,
                  };
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  } catch {
                    // ignore unsupported pointer capture
                  }
                }}
                onPointerMove={(e) => {
                  const g = gestureRef.current;
                  if (!g || g.pointerId !== e.pointerId) return;
                  const dx = e.clientX - g.startX;
                  const dy = e.clientY - g.startY;
                  g.lastX = e.clientX;
                  g.maxMove = Math.max(g.maxMove, Math.hypot(dx, dy));

                  if (!g.lockedHorizontal) {
                    if (Math.abs(dx) > 10 && Math.abs(dx) >= Math.abs(dy) * 0.8) {
                      g.lockedHorizontal = true;
                      setIsDragging(true);
                    } else if (Math.abs(dy) > 18 && Math.abs(dy) > Math.abs(dx) * 1.4) {
                      gestureRef.current = null;
                      setIsDragging(false);
                      setDragOffset(0);
                      return;
                    }
                  }

                  if (g.lockedHorizontal) {
                    setDragOffset(dx);
                  }
                }}
                onPointerUp={(e) => {
                  const g = gestureRef.current;
                  if (!g || g.pointerId !== e.pointerId) return;
                  gestureRef.current = null;
                  if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
                    try {
                      e.currentTarget.releasePointerCapture(e.pointerId);
                    } catch {
                      // ignore
                    }
                  }

                  const finalDx = e.clientX - g.startX;
                  setIsDragging(false);

                  if (g.lockedHorizontal) {
                    if (finalDx > 80) {
                      handleLike();
                    } else if (finalDx < -80) {
                      handlePass();
                    } else {
                      setDragOffset(0);
                    }
                    return;
                  }

                  setDragOffset(0);
                  if (g.maxMove < 10 && currentMediaItems.length > 1) {
                    const relY = e.clientY - g.rectTop;
                    const relX = e.clientX - g.rectLeft;
                    if (relY < g.rectHeight * 0.68) {
                      if (relX < g.rectWidth * 0.5) {
                        setPhotoIndex(
                          (prev) => (prev - 1 + currentMediaItems.length) % currentMediaItems.length
                        );
                      } else {
                        setPhotoIndex((prev) => (prev + 1) % currentMediaItems.length);
                      }
                    }
                  }
                }}
                onPointerCancel={(e) => {
                  const g = gestureRef.current;
                  if (g && g.pointerId === e.pointerId) {
                    const finalDx = g.lastX - g.startX;
                    const wasLocked = g.lockedHorizontal;
                    gestureRef.current = null;
                    setIsDragging(false);
                    if (wasLocked) {
                      if (finalDx > 80) handleLike();
                      else if (finalDx < -80) handlePass();
                      else setDragOffset(0);
                    } else {
                      setDragOffset(0);
                    }
                  }
                }}
                style={cardStyle}
                className="relative w-full h-full rounded-[28px] overflow-hidden bg-[#161820] border border-white/10 shadow-2xl select-none touch-none will-change-transform"
              >
                {activeMedia?.type === 'video' ? (
                  <video
                    key={activeMedia.url}
                    src={activeMedia.url}
                    autoPlay
                    loop
                    playsInline
                    muted={videoMuted}
                    className="w-full h-full object-cover pointer-events-none bg-black"
                  />
                ) : (
                  <img
                    src={activePhoto}
                    alt={current.displayName}
                    referrerPolicy="no-referrer"
                    draggable={false}
                    className="w-full h-full object-cover pointer-events-none"
                  />
                )}

              {/* Multi-media Story Progress Bars */}
              <div className="absolute top-3 left-3 right-3 z-20 flex items-center gap-1.5">
                {currentMediaItems.map((_, idx) => (
                  <button
                    key={idx}
                    type="button"
                    aria-label={`Slide ${idx + 1}`}
                    onClick={() => setPhotoIndex(idx)}
                    className={`h-1 flex-1 rounded-full transition-colors cursor-pointer ${
                      idx === photoIndex % Math.max(1, currentMediaItems.length)
                        ? 'bg-white'
                        : 'bg-white/35 hover:bg-white/60'
                    }`}
                  />
                ))}
              </div>

              {/* Video badge + sound toggle */}
              {activeMedia?.type === 'video' && (
                <div className="absolute top-6 left-3 z-20 flex items-center gap-1.5">
                  <span className="px-2.5 py-1 rounded-full bg-black/55 backdrop-blur-sm text-white text-[11px] font-semibold flex items-center gap-1">
                    <Film className="w-3.5 h-3.5 text-violet-300" />
                    Video
                  </span>
                  <button
                    type="button"
                    onClick={() => setVideoMuted((v) => !v)}
                    aria-label={videoMuted ? 'Unmute video' : 'Mute video'}
                    className="w-9 h-9 rounded-full bg-black/55 backdrop-blur-sm text-white flex items-center justify-center hover:bg-black/75 cursor-pointer"
                  >
                    {videoMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                  </button>
                </div>
              )}

              {/* Top-right 3-dot bio trigger */}
              <button
                type="button"
                onClick={() => setShowBioDrawer((v) => !v)}
                aria-label="View profile details"
                className="absolute top-6 right-3 z-20 min-w-[44px] min-h-[44px] rounded-full bg-black/35 backdrop-blur-sm text-white flex items-center justify-center hover:bg-black/55 cursor-pointer"
              >
                <MoreVertical className="w-5 h-5" />
              </button>

              {/* Swipe Direction Visual Indicator */}
              {showStamp && (
                <div
                  style={{ opacity: stampOpacity }}
                  className={`absolute top-16 z-20 px-4 py-1.5 rounded-xl border-2 font-display font-bold text-lg tracking-wide shadow-lg ${
                    isRightStamp
                      ? 'left-5 border-emerald-400 text-emerald-300 bg-black/55 -rotate-6'
                      : 'right-5 border-rose-400 text-rose-300 bg-black/55 rotate-6'
                  }`}
                >
                  {isRightStamp ? 'ADD' : 'PASS'}
                </div>
              )}

              {/* Bottom Contrast Scrim & Profile Overlay */}
              <div className="absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/95 via-black/65 to-transparent pt-20 pb-4 px-4 space-y-3">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h2 className="font-display text-3xl font-bold text-white tracking-tight">
                      {current.displayName}{' '}
                      <span className="font-normal text-white/90">{current.age}</span>
                    </h2>
                    <PresenceBadge
                      online={onlineUids.includes(current.uid)}
                      textSizeClass="text-xs"
                    />
                  </div>

                  {current.location && (
                    <div className="flex items-center gap-1.5 text-sm text-zinc-200">
                      <Home className="w-3.5 h-3.5 text-zinc-300 shrink-0" />
                      <span>{current.location}</span>
                    </div>
                  )}

                  {current.socialHandle && current.socialPlatform !== 'none' && (
                    <button
                      type="button"
                      onClick={() =>
                        void handleQuickReaction(
                          'social_share',
                          `Requested your ${current.socialPlatform} (${current.socialHandle})`,
                          '✨'
                        )
                      }
                      className="inline-flex items-center gap-2 min-h-[34px] px-3 py-1 rounded-xl bg-gradient-to-r from-pink-500 via-rose-500 to-amber-500 text-white text-xs font-semibold hover:brightness-110 transition cursor-pointer"
                    >
                      <span className="capitalize">{current.socialPlatform}</span>
                      <span>{current.socialHandle}</span>
                      <span>+</span>
                    </button>
                  )}
                </div>

                {/* Send a Message / Reaction Without Adding */}
                <form
                  onSubmit={handleSendMessageSubmit}
                  className="flex items-center gap-2"
                >
                  <div className="flex-1 relative">
                    <input
                      type="text"
                      maxLength={200}
                      value={messageText}
                      onChange={(e) => setMessageText(e.target.value)}
                      placeholder="Send a message"
                      className="w-full min-h-[46px] pl-4 pr-11 rounded-full bg-black/55 backdrop-blur-md border border-white/20 text-sm text-white placeholder:text-zinc-300 focus:outline-none focus:border-violet-400"
                    />
                    {messageText.trim() && (
                      <button
                        type="submit"
                        disabled={sendingReaction}
                        aria-label="Send message reaction"
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-white text-zinc-950 flex items-center justify-center hover:bg-zinc-200 cursor-pointer"
                      >
                        <Send className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={sendingReaction}
                    onClick={() =>
                      void handleQuickReaction('photo_reaction', 'Reacted to your photo', '🔥')
                    }
                    aria-label="Send instant photo reaction"
                    className="w-12 h-12 rounded-full bg-violet-600 hover:bg-violet-500 text-white flex items-center justify-center shadow-lg shrink-0 cursor-pointer transition-colors"
                  >
                    <Rocket className="w-5 h-5" />
                  </button>
                </form>
              </div>

              {/* Bio Drawer Overlay */}
              {showBioDrawer && (
                <div className="absolute inset-0 z-30 bg-[#12141B]/95 backdrop-blur-md p-6 flex flex-col justify-between">
                  <div className="space-y-4 overflow-y-auto">
                    <div className="flex items-center justify-between">
                      <h3 className="font-display text-2xl font-bold text-white">
                        {current.displayName}, {current.age}
                      </h3>
                      <button
                        type="button"
                        onClick={() => setShowBioDrawer(false)}
                        className="min-w-[44px] min-h-[44px] rounded-full bg-[#212430] text-white flex items-center justify-center cursor-pointer"
                      >
                        <X className="w-5 h-5" />
                      </button>
                    </div>
                    <p className="text-sm text-zinc-300 leading-relaxed">
                      {current.bio || 'No bio added yet.'}
                    </p>
                    {current.interests.length > 0 && (
                      <div className="space-y-2">
                        <p className="text-xs font-medium text-zinc-400">Interests</p>
                        <div className="flex flex-wrap gap-2">
                          {current.interests.map((tag) => (
                            <span
                              key={tag}
                              className="px-3 py-1 rounded-full bg-[#1E212C] text-xs text-zinc-200"
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowBioDrawer(false)}
                    className="w-full min-h-[44px] rounded-full bg-white text-zinc-950 font-semibold text-sm cursor-pointer"
                  >
                    Back to card
                  </button>
                </div>
              )}
            </div>
            </div>

            {/* Pass / Add Controls */}
            <div className="flex items-center justify-center gap-5 pt-4">
              <button
                type="button"
                disabled={Boolean(exitAnim)}
                onClick={handlePass}
                aria-label="Pass"
                className="w-14 h-14 rounded-full bg-[#191B23] hover:bg-[#252834] border border-white/10 text-zinc-200 flex items-center justify-center transition-transform active:scale-95 disabled:opacity-50 cursor-pointer"
              >
                <X className="w-6 h-6" />
              </button>
              <button
                type="button"
                onClick={() =>
                  void handleQuickReaction('message', 'Wanna be friends?', '👋')
                }
                disabled={sendingReaction || Boolean(exitAnim)}
                className="min-h-[48px] px-5 rounded-full bg-[#191B23] hover:bg-[#252834] border border-white/10 text-zinc-100 text-sm font-semibold flex items-center gap-2 transition-transform active:scale-95 disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                <span>Wave</span>
              </button>
              <button
                type="button"
                disabled={Boolean(exitAnim)}
                onClick={handleLike}
                aria-label="Add friend"
                className="w-14 h-14 rounded-full bg-white hover:bg-zinc-200 text-zinc-950 flex items-center justify-center shadow-lg transition-transform active:scale-95 disabled:opacity-50 cursor-pointer"
              >
                <Heart className="w-6 h-6 fill-zinc-950" />
              </button>
            </div>
          </div>

          {/* Desktop Side Context Panel (keeps 1440px viewports rich & balanced) */}
          <div className="hidden lg:flex lg:col-span-5 flex-col gap-4 bg-[#13151C] border border-white/[0.08] rounded-3xl p-6">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display text-xl font-bold text-white">
                  About {current.displayName}
                </h3>
                <p className="text-xs text-zinc-400">
                  @{current.username} · {current.location || 'Worldwide'}
                </p>
              </div>
              {currentMediaItems.length > 1 && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setPhotoIndex(
                        (prev) => (prev - 1 + currentMediaItems.length) % currentMediaItems.length
                      )
                    }
                    className="w-9 h-9 rounded-full bg-[#1D202A] hover:bg-[#272B38] text-zinc-200 flex items-center justify-center cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPhotoIndex((prev) => (prev + 1) % currentMediaItems.length)}
                    className="w-9 h-9 rounded-full bg-[#1D202A] hover:bg-[#272B38] text-zinc-200 flex items-center justify-center cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>

            <p className="text-sm text-zinc-300 leading-relaxed">
              {current.bio || 'Always open to meeting new people and hopping on live calls.'}
            </p>

            {current.interests.length > 0 && (
              <div className="space-y-2 pt-1">
                <p className="text-xs font-medium text-zinc-400">Shared vibes</p>
                <div className="flex flex-wrap gap-2">
                  {current.interests.map((tag) => (
                    <span
                      key={tag}
                      className="px-3 py-1 rounded-full bg-[#1C1F2A] text-xs font-medium text-zinc-200"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="border-t border-white/[0.08] pt-4 space-y-2.5">
              <p className="text-xs font-medium text-zinc-400">
                Quick photo reaction (sends without adding)
              </p>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { label: 'Wanna be friends?', emoji: '👋' },
                  { label: 'Love this photo!', emoji: '🔥' },
                  { label: 'Let’s go live later', emoji: '🎙️' },
                  { label: 'Say hi!', emoji: '✨' },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    disabled={sendingReaction}
                    onClick={() =>
                      void handleQuickReaction('photo_reaction', preset.label, preset.emoji)
                    }
                    className="min-h-[42px] px-3 py-2 rounded-2xl bg-[#1A1D26] hover:bg-[#242836] text-left text-xs font-medium text-zinc-200 flex items-center gap-2 transition-colors cursor-pointer"
                  >
                    <span>{preset.emoji}</span>
                    <span className="truncate">{preset.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <p className="text-xs text-zinc-500 pt-1">
              Tip: Use keyboard Left / Right arrow keys to pass or add.
            </p>
          </div>
        </div>
      )}

      {/* Filter Modal */}
      {filterOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-sm w-full bg-[#13151C] border border-white/10 rounded-3xl p-6 space-y-5">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-xl font-bold text-white">Discovery Filter</h3>
              <button
                type="button"
                onClick={onCloseFilter}
                className="min-w-[44px] min-h-[44px] rounded-full bg-[#1D202A] text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between text-sm">
                <span className="text-zinc-300">Age range</span>
                <span className="font-mono-tabular font-semibold text-white">
                  {minAge} – {maxAge}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs text-zinc-400">Min age</span>
                  <input
                    type="number"
                    min={18}
                    max={maxAge}
                    value={minAge}
                    onChange={(e) => setMinAge(Math.max(18, Number(e.target.value)))}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#1A1D26] border border-white/10 text-sm text-white"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-zinc-400">Max age</span>
                  <input
                    type="number"
                    min={minAge}
                    max={99}
                    value={maxAge}
                    onChange={(e) => setMaxAge(Math.min(99, Number(e.target.value)))}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#1A1D26] border border-white/10 text-sm text-white"
                  />
                </label>
              </div>
            </div>

            <label className="block space-y-1.5">
              <span className="text-xs text-zinc-400">Interest or city keyword</span>
              <input
                type="text"
                value={interestFilter}
                onChange={(e) => setInterestFilter(e.target.value)}
                placeholder="e.g. Music, London, Gaming"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#1A1D26] border border-white/10 text-sm text-white"
              />
            </label>

            {onToggleProfileVisibility && (
              <button
                type="button"
                onClick={() => void onToggleProfileVisibility()}
                className={`w-full min-h-[46px] px-4 rounded-2xl border flex items-center justify-between text-xs font-semibold transition-colors cursor-pointer ${
                  isProfileHidden
                    ? 'bg-amber-400/15 border-amber-300/40 text-amber-200'
                    : 'bg-[#1A1D26] border-white/10 text-zinc-200 hover:bg-[#222634]'
                }`}
              >
                <span className="flex items-center gap-2">
                  {isProfileHidden ? (
                    <EyeOff className="w-4 h-4 text-amber-300" />
                  ) : (
                    <Eye className="w-4 h-4 text-emerald-400" />
                  )}
                  <span>Hide my profile in Swipe</span>
                </span>
                <span className="text-[11px] font-bold">
                  {isProfileHidden ? 'HIDDEN' : 'VISIBLE'}
                </span>
              </button>
            )}

            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => {
                  setMinAge(18);
                  setMaxAge(45);
                  setInterestFilter('');
                  onCloseFilter();
                }}
                className="flex-1 min-h-[44px] rounded-full bg-[#1E212C] text-zinc-200 font-semibold text-sm cursor-pointer"
              >
                Reset
              </button>
              <button
                type="button"
                onClick={onCloseFilter}
                className="flex-1 min-h-[44px] rounded-full bg-white text-zinc-950 font-semibold text-sm cursor-pointer"
              >
                Apply
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
