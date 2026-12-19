import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Eye,
  Film,
  Flag,
  Instagram,
  KeyRound,
  MapPin,
  MessageCircle,
  Phone,
  Play,
  Sparkles,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { formatCompactLastSeen, getTimestampMs } from '../lib/presence';
import { PresenceBadge } from './PresenceStatus';
import { MessageAccessGrantRecord, PublicProfile } from '../types';

interface FullProfileModalProps {
  profile: PublicProfile;
  isOnline?: boolean;
  lastSeenMs?: number | null;
  onClose: () => void;
  onMessage?: (peer: PublicProfile) => void;
  onStartDirectCall?: (peer: PublicProfile, mode: 'video' | 'audio') => void;
  onReportProfile?: (reason: string) => Promise<void> | void;
  messageAccessGrant?: MessageAccessGrantRecord | null;
  onAskMessageAccess?: (peer: PublicProfile) => Promise<void> | void;
  onOpenSharedMessages?: (grant: MessageAccessGrantRecord) => void;
}

export const FullProfileModal: React.FC<FullProfileModalProps> = ({
  profile,
  isOnline = false,
  lastSeenMs,
  onClose,
  onMessage,
  onStartDirectCall,
  onReportProfile,
  messageAccessGrant,
  onAskMessageAccess,
  onOpenSharedMessages,
}) => {
  const photos = useMemo(() => {
    const raw = (profile.photos || []).filter((p) => Boolean(p && p.trim()));
    if (profile.photoUrl && !raw.includes(profile.photoUrl)) {
      return [profile.photoUrl, ...raw];
    }
    return raw.length > 0 ? raw : [profile.photoUrl].filter(Boolean);
  }, [profile.photoUrl, profile.photos]);

  const mediaItems = useMemo(() => {
    const list: { type: 'photo' | 'video'; url: string }[] = photos.map((url) => ({
      type: 'photo',
      url,
    }));
    if (profile.videoUrl && profile.videoUrl.trim()) {
      list.unshift({ type: 'video', url: profile.videoUrl.trim() });
    }
    return list;
  }, [photos, profile.videoUrl]);

  const [photoIdx, setPhotoIdx] = useState(0);
  const [videoMuted, setVideoMuted] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportDone, setReportDone] = useState(false);
  const [askingAccess, setAskingAccess] = useState(false);
  const [accessRequestedLocal, setAccessRequestedLocal] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const touchStartXRef = useRef<number | null>(null);

  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 30000);
    return () => clearInterval(timer);
  }, []);

  const effectiveLastSeenMs = lastSeenMs ?? getTimestampMs(profile.lastSeenAt);
  const lastSeenLabel = !isOnline ? formatCompactLastSeen(effectiveLastSeenMs, nowMs) : null;

  const safeIdx = Math.min(photoIdx, Math.max(0, mediaItems.length - 1));
  const currentMedia = mediaItems[safeIdx] || null;

  const goPrev = () => {
    setPhotoIdx((i) => (i > 0 ? i - 1 : i));
  };

  const goNext = () => {
    setPhotoIdx((i) => (i < mediaItems.length - 1 ? i + 1 : i));
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#090A0F] text-zinc-100 flex flex-col overflow-hidden">
      {/* Top Bar */}
      <header className="h-14 px-3 sm:px-5 border-b border-white/[0.06] bg-[#10121A]/95 backdrop-blur-md flex items-center justify-between gap-3 shrink-0">
        <button
          type="button"
          onClick={onClose}
          aria-label="Back to chat"
          className="min-h-[40px] px-3 rounded-full bg-[#1B1E29] hover:bg-[#252938] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back</span>
        </button>

        <div className="min-w-0 text-center">
          <p className="font-display text-sm font-bold text-white truncate">
            {profile.displayName}
          </p>
          <div className="flex items-center justify-center gap-1.5 text-[11px] text-zinc-400 truncate">
            <span>@{profile.username}</span>
            <span>·</span>
            <PresenceBadge online={isOnline} lastSeenLabel={lastSeenLabel} />
          </div>
        </div>

        {onReportProfile ? (
          <button
            type="button"
            onClick={() => {
              setReportDone(false);
              setReportOpen((v) => !v);
            }}
            aria-label="Report profile"
            title="Report profile"
            className="w-10 h-10 rounded-full bg-[#1B1E29] hover:bg-rose-500/20 text-zinc-300 hover:text-rose-200 flex items-center justify-center cursor-pointer"
          >
            <Flag className="w-4 h-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close profile"
            className="w-10 h-10 rounded-full bg-[#1B1E29] text-zinc-300 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </header>

      {/* Scrollable Body */}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
        <div className="max-w-lg mx-auto w-full pb-28">
          {/* Full Photo Carousel */}
          <div
            onTouchStart={(e) => {
              touchStartXRef.current = e.changedTouches[0]?.clientX ?? null;
            }}
            onTouchEnd={(e) => {
              if (touchStartXRef.current === null) return;
              const endX = e.changedTouches[0]?.clientX ?? touchStartXRef.current;
              const dx = endX - touchStartXRef.current;
              touchStartXRef.current = null;
              if (dx > 48) goPrev();
              else if (dx < -48) goNext();
            }}
            className="relative aspect-[3/4] sm:aspect-[4/4.6] w-full bg-[#151822] overflow-hidden select-none"
          >
            {currentMedia ? (
              currentMedia.type === 'video' ? (
                <>
                  <video
                    key={currentMedia.url}
                    src={currentMedia.url}
                    autoPlay
                    loop
                    playsInline
                    muted={videoMuted}
                    controls
                    className="w-full h-full object-cover bg-black"
                  />
                  <button
                    type="button"
                    onClick={() => setVideoMuted((v) => !v)}
                    aria-label={videoMuted ? 'Unmute video' : 'Mute video'}
                    className="absolute top-6 right-3 z-20 w-9 h-9 rounded-full bg-black/65 hover:bg-black/80 text-white flex items-center justify-center cursor-pointer"
                  >
                    {videoMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                  </button>
                </>
              ) : (
                <img
                  src={currentMedia.url}
                  alt={`${profile.displayName} photo ${safeIdx + 1}`}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              )
            ) : (
              <div className="w-full h-full flex items-center justify-center text-4xl font-bold text-zinc-500">
                {profile.displayName.slice(0, 1).toUpperCase()}
              </div>
            )}

            {/* Top Progress Segments */}
            {mediaItems.length > 1 && (
              <div className="absolute top-3 inset-x-3 z-10 flex items-center gap-1.5">
                {mediaItems.map((_, idx) => (
                  <button
                    key={idx}
                    type="button"
                    aria-label={`View media ${idx + 1}`}
                    onClick={() => setPhotoIdx(idx)}
                    className={`h-1 flex-1 rounded-full transition-colors cursor-pointer ${
                      idx === safeIdx ? 'bg-white' : 'bg-white/35'
                    }`}
                  />
                ))}
              </div>
            )}

            {/* Tap Left / Right Zones (skip for video controls area) */}
            {mediaItems.length > 1 && currentMedia?.type !== 'video' && (
              <>
                <button
                  type="button"
                  onClick={goPrev}
                  aria-label="Previous media"
                  className="absolute inset-y-0 left-0 w-1/3 z-10 flex items-center justify-start pl-2 opacity-0 hover:opacity-100 transition-opacity cursor-pointer"
                >
                  {safeIdx > 0 && (
                    <span className="w-9 h-9 rounded-full bg-black/55 text-white flex items-center justify-center">
                      <ChevronLeft className="w-5 h-5" />
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={goNext}
                  aria-label="Next media"
                  className="absolute inset-y-0 right-0 w-1/3 z-10 flex items-center justify-end pr-2 opacity-0 hover:opacity-100 transition-opacity cursor-pointer"
                >
                  {safeIdx < mediaItems.length - 1 && (
                    <span className="w-9 h-9 rounded-full bg-black/55 text-white flex items-center justify-center">
                      <ChevronRight className="w-5 h-5" />
                    </span>
                  )}
                </button>
              </>
            )}

            {/* Bottom Gradient Title */}
            <div className="pointer-events-none absolute inset-x-0 bottom-0 p-5 bg-gradient-to-t from-[#090A0F] via-[#090A0F]/65 to-transparent">
              <div className="flex items-center gap-2 mb-1">
                {currentMedia?.type === 'video' && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-black/60 border border-white/20 text-white text-[11px] font-bold">
                    <Film className="w-3 h-3 text-violet-300" />
                    Profile Video
                  </span>
                )}
                {profile.isBoosted && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-violet-500/25 border border-violet-400/40 text-violet-200 text-[11px] font-bold">
                    <Sparkles className="w-3 h-3" />
                    Boosted
                  </span>
                )}
              </div>
              <h2 className="font-display text-3xl font-bold text-white leading-tight">
                {profile.displayName}
                {profile.age ? `, ${profile.age}` : ''}
              </h2>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-300 mt-1">
                <span>@{profile.username}</span>
                {profile.location && (
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-zinc-400" />
                    {profile.location}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Media Thumbnails Strip */}
          {mediaItems.length > 1 && (
            <div className="px-4 pt-3 flex items-center gap-2 overflow-x-auto no-scrollbar">
              {mediaItems.map((item, idx) => (
                <button
                  key={`${item.url.slice(0, 32)}_${idx}`}
                  type="button"
                  onClick={() => setPhotoIdx(idx)}
                  className={`relative w-16 h-16 rounded-xl overflow-hidden shrink-0 border-2 transition cursor-pointer ${
                    idx === safeIdx ? 'border-white scale-[1.03]' : 'border-transparent opacity-65 hover:opacity-95'
                  }`}
                >
                  {item.type === 'video' ? (
                    <div className="w-full h-full bg-[#1C2030] flex flex-col items-center justify-center text-white gap-0.5">
                      <Play className="w-5 h-5 fill-white" />
                      <span className="text-[9px] font-bold uppercase tracking-wide">Video</span>
                    </div>
                  ) : (
                    <img
                      src={item.url}
                      alt={`${profile.displayName} thumbnail ${idx + 1}`}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  )}
                </button>
              ))}
            </div>
          )}

          {/* Profile Details */}
          <div className="p-4 sm:p-5 space-y-5">
            {reportOpen && onReportProfile && (
              <div className="rounded-2xl bg-[#151823] border border-rose-500/30 p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold text-white">
                    Report {profile.displayName}
                  </p>
                  <button
                    type="button"
                    onClick={() => setReportOpen(false)}
                    className="text-xs text-zinc-400 hover:text-white cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
                {reportDone ? (
                  <p className="text-xs text-emerald-300">Report sent to moderation.</p>
                ) : (
                  <div className="grid grid-cols-1 gap-1.5">
                    {[
                      'Harassment or abusive behavior',
                      'Fake profile or impersonation',
                      'Inappropriate photos or content',
                    ].map((reason) => (
                      <button
                        key={reason}
                        type="button"
                        onClick={() => {
                          void Promise.resolve(onReportProfile(reason)).then(() => {
                            setReportDone(true);
                            setTimeout(() => setReportOpen(false), 1200);
                          });
                        }}
                        className="w-full px-3 py-2 rounded-xl bg-[#1D2130] hover:bg-rose-500/20 text-left text-xs text-zinc-200 cursor-pointer"
                      >
                        {reason}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="rounded-2xl bg-[#131620] border border-white/[0.07] p-4 space-y-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                About
              </p>
              <p className="text-sm text-zinc-200 leading-relaxed whitespace-pre-wrap">
                {profile.bio || 'No bio added yet.'}
              </p>
            </div>

            {profile.interests.length > 0 && (
              <div className="rounded-2xl bg-[#131620] border border-white/[0.07] p-4 space-y-2.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  Interests
                </p>
                <div className="flex flex-wrap gap-2">
                  {profile.interests.map((tag) => (
                    <span
                      key={tag}
                      className="px-3 py-1.5 rounded-full bg-[#1C2030] border border-white/10 text-xs font-medium text-zinc-100"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {profile.socialPlatform !== 'none' && profile.socialHandle && (
              <div className="rounded-2xl bg-[#131620] border border-white/[0.07] p-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-violet-600/20 text-violet-300 flex items-center justify-center">
                    <Instagram className="w-4 h-4" />
                  </div>
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold">
                      {profile.socialPlatform === 'instagram' ? 'Instagram' : 'Snapchat'}
                    </p>
                    <p className="text-sm font-bold text-white">@{profile.socialHandle}</p>
                  </div>
                </div>
              </div>
            )}

            {!profile.isStarter && (onAskMessageAccess || messageAccessGrant) && (
              <div className="rounded-2xl bg-[#131620] border border-white/[0.07] p-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-violet-600/20 text-violet-300 flex items-center justify-center shrink-0">
                    <KeyRound className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-white">Message View Access</p>
                    <p className="text-[11px] text-zinc-400 truncate">
                      {messageAccessGrant?.status === 'granted'
                        ? 'Read-only view permission active'
                        : messageAccessGrant?.status === 'pending' || accessRequestedLocal
                          ? 'Request pending their approval'
                          : 'Ask permission to view their messages read-only'}
                    </p>
                  </div>
                </div>

                {messageAccessGrant?.status === 'granted' && onOpenSharedMessages ? (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenSharedMessages(messageAccessGrant);
                    }}
                    className="min-h-[36px] px-3.5 rounded-full bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/35 text-emerald-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Open Messages</span>
                  </button>
                ) : messageAccessGrant?.status === 'pending' || accessRequestedLocal ? (
                  <span className="px-3 py-1.5 rounded-full bg-amber-400/15 border border-amber-400/30 text-amber-200 text-[11px] font-semibold shrink-0">
                    Pending
                  </span>
                ) : onAskMessageAccess ? (
                  <button
                    type="button"
                    disabled={askingAccess}
                    onClick={() => {
                      setAskingAccess(true);
                      void Promise.resolve(onAskMessageAccess(profile))
                        .then(() => setAccessRequestedLocal(true))
                        .finally(() => setAskingAccess(false));
                    }}
                    className="min-h-[36px] px-3.5 rounded-full bg-white hover:bg-zinc-200 text-zinc-950 text-xs font-bold cursor-pointer shrink-0 disabled:opacity-50"
                  >
                    {askingAccess ? 'Asking...' : 'Ask Access'}
                  </button>
                ) : null}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Bottom Sticky Action Bar */}
      <div className="sticky bottom-0 z-20 border-t border-white/[0.08] bg-[#10121A]/95 backdrop-blur-md p-3 sm:p-4">
        <div className="max-w-lg mx-auto flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              onClose();
              onMessage?.(profile);
            }}
            className="flex-1 min-h-[44px] rounded-full bg-[#1D212F] hover:bg-[#262B3D] text-white font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer"
          >
            <MessageCircle className="w-4 h-4" />
            <span>Message</span>
          </button>
          {onStartDirectCall && !profile.isStarter && (
            <>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onStartDirectCall(profile, 'audio');
                }}
                aria-label="Audio call"
                className="min-w-[52px] min-h-[44px] px-4 rounded-full bg-[#1D212F] hover:bg-[#262B3D] text-white font-semibold text-sm flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Phone className="w-4 h-4" />
                <span className="hidden sm:inline">Audio</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onStartDirectCall(profile, 'video');
                }}
                aria-label="Video call"
                className="flex-1 min-h-[44px] rounded-full bg-violet-600 hover:bg-violet-500 text-white font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer"
              >
                <Video className="w-4 h-4" />
                <span>Video Call</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
