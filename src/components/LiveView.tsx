import React, { useEffect, useRef, useState } from 'react';
import {
  Gamepad2,
  Globe,
  Lock,
  Mic,
  MicOff,
  MonitorUp,
  Radio,
  RefreshCw,
  Sparkles,
  Users,
  Video,
  VideoOff,
  X,
  Zap,
} from 'lucide-react';
import { acquireCameraStreamForFacing, CameraFacing } from '../lib/camera';
import { getLensPreviewCssFilter, LENS_OPTIONS, LensId } from '../lib/videoLenses';
import { LiveRoomInfo, PlatoGameId, PublicProfile } from '../types';
import { getPlatoGameMeta, PLATO_GAMES_CATALOG } from './games/catalog';

interface LiveViewProps {
  currentUser: PublicProfile;
  coins: number;
  liveRooms: LiveRoomInfo[];
  friendsProfiles: PublicProfile[];
  onStartLive: (opts: {
    title: string;
    isBoosted: boolean;
    isPrivate: boolean;
    camOn: boolean;
    micOn: boolean;
    lens: LensId;
  }) => void;
  onJoinLive: (room: LiveRoomInfo) => void;
  onPlayPlatoGame: (gameId: PlatoGameId) => void;
  onJoinGameCode?: (code: string) => void;
}

export const LiveView: React.FC<LiveViewProps> = ({
  currentUser,
  coins,
  liveRooms,
  friendsProfiles: _friendsProfiles,
  onStartLive,
  onJoinLive,
  onPlayPlatoGame,
  onJoinGameCode,
}) => {
  const [goLiveOpen, setGoLiveOpen] = useState(false);
  const [joinCodeOpen, setJoinCodeOpen] = useState(false);
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [roomTitle, setRoomTitle] = useState('');
  const [boostRoom, setBoostRoom] = useState(false);
  const [isPrivate, setIsPrivate] = useState(false);
  const [camOn, setCamOn] = useState(true);
  const [micOn, setMicOn] = useState(true);
  const [facingMode, setFacingMode] = useState<CameraFacing>('user');
  const [appliedFacingMode, setAppliedFacingMode] = useState<CameraFacing>('user');
  const [selectedLens, setSelectedLens] = useState<LensId>('none');
  const [previewNotice, setPreviewNotice] = useState<string | null>(null);
  const [hasPreviewStream, setHasPreviewStream] = useState(false);

  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const previewStreamRef = useRef<MediaStream | null>(null);

  const stopPreviewStream = () => {
    if (previewStreamRef.current) {
      previewStreamRef.current.getTracks().forEach((t) => t.stop());
      previewStreamRef.current = null;
    }
    if (previewVideoRef.current) {
      previewVideoRef.current.srcObject = null;
    }
    setHasPreviewStream(false);
  };

  useEffect(() => {
    if (!goLiveOpen || !camOn) {
      stopPreviewStream();
      return;
    }

    let cancelled = false;
    setPreviewNotice(null);

    const startCameraPreview = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setPreviewNotice('Camera is not supported in this browser.');
        return;
      }
      const currentTrack = previewStreamRef.current?.getVideoTracks()[0];
      const currentDeviceId = currentTrack?.getSettings?.().deviceId;
      const result = await acquireCameraStreamForFacing(
        facingMode,
        currentDeviceId,
        stopPreviewStream
      );
      if (cancelled) {
        result?.stream.getTracks().forEach((t) => t.stop());
        return;
      }
      if (!result) {
        stopPreviewStream();
        setPreviewNotice('Camera permission blocked or unavailable.');
        return;
      }
      stopPreviewStream();
      previewStreamRef.current = result.stream;
      setAppliedFacingMode(result.facing);
      setHasPreviewStream(true);
      if (previewVideoRef.current) {
        previewVideoRef.current.srcObject = result.stream;
        previewVideoRef.current.play().catch(() => {});
      }
    };

    void startCameraPreview();

    return () => {
      cancelled = true;
      stopPreviewStream();
    };
  }, [goLiveOpen, camOn, facingMode]);

  useEffect(() => {
    const el = previewVideoRef.current;
    if (el && previewStreamRef.current && hasPreviewStream) {
      el.srcObject = previewStreamRef.current;
      el.play().catch(() => {});
    }
  }, [hasPreviewStream]);

  const openGoLive = () => {
    setCamOn(true);
    setMicOn(true);
    setIsPrivate(false);
    setPreviewNotice(null);
    setGoLiveOpen(true);
  };

  const closeGoLive = () => {
    stopPreviewStream();
    setGoLiveOpen(false);
  };

  const activeHosts = liveRooms.map((r) => ({
    room: r,
    host: r.participants.find((p) => p.uid === r.hostUid) || r.participants[0],
  }));

  const handleLaunch = (e: React.FormEvent) => {
    e.preventDefault();
    const title = roomTitle.trim() || `${currentUser.displayName}'s Live`;
    stopPreviewStream();
    setGoLiveOpen(false);
    setRoomTitle('');
    onStartLive({
      title,
      isBoosted: isPrivate ? false : boostRoom,
      isPrivate,
      camOn,
      micOn,
      lens: selectedLens,
    });
  };

  return (
    <div className="flex-1 px-4 lg:px-8 py-4 pb-28 lg:pb-12 max-w-6xl w-full mx-auto space-y-6 relative">
      {/* Active Live Hosts Ring Row (only shown when live rooms exist) */}
      {activeHosts.length > 0 && (
        <div className="flex items-center gap-4 overflow-x-auto no-scrollbar pb-1">
          {activeHosts.map(({ room, host }) => {
            if (!host) return null;
            return (
              <button
                key={room.id}
                type="button"
                onClick={() => onJoinLive(room)}
                className="flex flex-col items-center gap-1.5 shrink-0 cursor-pointer group"
              >
                <div className="w-[70px] h-[70px] rounded-full p-[2.5px] bg-gradient-to-tr from-rose-500 via-amber-400 to-rose-500">
                  <div className="w-full h-full rounded-full overflow-hidden bg-[#151821] border-2 border-[#0B0C10]">
                    <img
                      src={host.photoUrl || currentUser.photoUrl}
                      alt={host.displayName}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                    />
                  </div>
                </div>
                <span className="text-xs font-medium text-zinc-200 max-w-[74px] truncate">
                  {host.displayName}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Plato Games Arcade */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Gamepad2 className="w-4 h-4 text-violet-300" />
            <h2 className="font-display text-sm font-bold text-white">
              Plato Games · Bot &amp; Friends
            </h2>
          </div>
          <div className="flex items-center gap-2">
            {onJoinGameCode && (
              <button
                type="button"
                onClick={() => setJoinCodeOpen((v) => !v)}
                className="px-2.5 py-1 rounded-full bg-[#191D2A] hover:bg-[#23283A] border border-white/10 text-[11px] font-semibold text-violet-200 cursor-pointer"
              >
                {joinCodeOpen ? 'Close' : 'Join Code'}
              </button>
            )}
            <span className="font-mono-tabular text-xs text-zinc-400">
              {PLATO_GAMES_CATALOG.length} games
            </span>
          </div>
        </div>

        {joinCodeOpen && onJoinGameCode && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const clean = joinCodeInput.trim().toUpperCase();
              if (!clean) return;
              onJoinGameCode(clean);
              setJoinCodeInput('');
              setJoinCodeOpen(false);
            }}
            className="flex items-center gap-2 bg-[#141722] border border-white/10 rounded-2xl p-2"
          >
            <input
              type="text"
              maxLength={8}
              value={joinCodeInput}
              onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
              placeholder="Enter 6-character table code..."
              className="flex-1 min-w-0 bg-transparent px-2.5 py-1.5 text-xs font-mono uppercase text-white placeholder:text-zinc-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!joinCodeInput.trim()}
              className="px-3.5 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-white text-xs font-semibold cursor-pointer shrink-0"
            >
              Join Table
            </button>
          </form>
        )}

        <div className="flex items-stretch gap-2.5 overflow-x-auto no-scrollbar pb-1">
          {PLATO_GAMES_CATALOG.map((game) => (
            <button
              key={game.id}
              type="button"
              onClick={() => onPlayPlatoGame(game.id)}
              className={`w-[148px] shrink-0 text-left rounded-2xl p-3 bg-gradient-to-br ${game.accentBg} bg-[#141722] border border-white/10 hover:border-white/25 transition-colors flex flex-col justify-between gap-2 cursor-pointer`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-xl leading-none">{game.badgeIcon}</span>
                <span className="text-[10px] font-medium text-zinc-300">{game.playersLabel}</span>
              </div>
              <div className="space-y-0.5">
                <p className="font-display text-sm font-bold text-white truncate">{game.name}</p>
                <p className="text-[11px] text-zinc-300 line-clamp-2 leading-snug">
                  {game.tagline}
                </p>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Single All Lives Section Header */}
      <div className="flex items-center justify-between gap-3">
        <span className="font-display text-sm font-bold text-white px-3.5 py-1.5 rounded-xl bg-[#151720]">
          All Lives
        </span>
        <span className="font-mono-tabular text-xs text-zinc-400">
          {liveRooms.length} live now
        </span>
      </div>

      {/* Live Rooms Grid */}
      {liveRooms.length === 0 ? (
        <div className="bg-[#13151C] border border-white/[0.08] rounded-3xl p-8 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-[#1D202A] mx-auto flex items-center justify-center">
            <Radio className="w-6 h-6 text-rose-400" />
          </div>
          <div className="space-y-1">
            <h3 className="font-display text-xl font-bold text-white">
              No live streams yet
            </h3>
            <p className="text-sm text-zinc-400 max-w-md mx-auto">
              Tap Go live below to stream video, share your screen, or invite friends to play Plato games.
            </p>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3.5">
          {liveRooms.map((room) => {
            const stageParticipants = room.participants.filter((p) => p.role === 'stage');
            const displayPool =
              stageParticipants.length > 0 ? stageParticipants : room.participants;
            const visibleTiles = displayPool.slice(0, 4);
            const overflowCount = Math.max(0, room.participants.length - 4);
            const tileGridClass =
              visibleTiles.length <= 1
                ? 'grid-cols-1'
                : visibleTiles.length === 2
                  ? 'grid-cols-2'
                  : 'grid-cols-2 grid-rows-2';

            return (
              <button
                key={room.id}
                type="button"
                onClick={() => onJoinLive(room)}
                className="group text-left bg-[#161820] border border-white/[0.08] hover:border-white/20 rounded-3xl p-2.5 flex flex-col gap-2.5 transition-colors cursor-pointer"
              >
                {/* Participant Collage */}
                <div
                  className={`relative aspect-[3/3.4] w-full rounded-2xl overflow-hidden bg-[#1D202B] grid gap-0.5 ${tileGridClass}`}
                >
                  {visibleTiles.map((p, idx) => {
                    const isFourthWithOverflow = idx === 3 && overflowCount > 0;
                    return (
                      <div key={p.uid} className="relative w-full h-full overflow-hidden bg-[#222532]">
                        {p.photoUrl ? (
                          <img
                            src={p.photoUrl}
                            alt={p.displayName}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-lg font-bold text-white">
                            {p.displayName.slice(0, 1)}
                          </div>
                        )}
                        {isFourthWithOverflow && (
                          <div className="absolute inset-0 bg-black/60 flex items-center justify-center">
                            <span className="font-display text-xl font-bold text-white">
                              +{overflowCount + 1}
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })}

                  <div className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-rose-500/90 text-white flex items-center gap-1 text-[10px] font-bold tracking-wide">
                    {room.participants.some((p) => p.screenSharing) && (
                      <MonitorUp className="w-3 h-3" />
                    )}
                    <span>LIVE</span>
                  </div>

                  {room.game && (
                    <div className="absolute bottom-2 left-2 px-2 py-0.5 rounded-full bg-black/75 backdrop-blur-sm text-white flex items-center gap-1 text-[10px] font-semibold">
                      <span>{getPlatoGameMeta(room.game.gameId).badgeIcon}</span>
                      <span>{getPlatoGameMeta(room.game.gameId).name}</span>
                    </div>
                  )}
                </div>

                {/* Title & Count Footer */}
                <div className="px-1 pb-0.5 space-y-1">
                  <p className="font-display text-sm font-bold text-white truncate">
                    {room.title}
                  </p>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 font-mono-tabular text-xs font-semibold text-zinc-400">
                      <Users className="w-3.5 h-3.5" />
                      <span>{room.participantCount}</span>
                    </span>
                    {room.isBoosted && (
                      <span className="font-display text-xs font-extrabold italic tracking-wide text-[#FF5B4A]">
                        BOOSTED
                      </span>
                    )}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Floating Crisp White "Go live" CTA */}
      <div className="fixed bottom-20 lg:bottom-8 left-1/2 -translate-x-1/2 z-30">
        <button
          type="button"
          onClick={openGoLive}
          className="min-h-[52px] px-12 rounded-full bg-white hover:bg-zinc-200 text-zinc-950 font-display font-bold text-base shadow-2xl transition-transform active:scale-95 cursor-pointer whitespace-nowrap"
        >
          Go live
        </button>
      </div>

      {/* Full-Screen Go Live Preview Overlay */}
      {goLiveOpen && (
        <div className="fixed inset-0 z-50 bg-[#0B0C10] overflow-hidden flex flex-col justify-between">
          {/* Full-Bleed Camera Preview or Camera-Off State */}
          {camOn && hasPreviewStream ? (
            <video
              ref={previewVideoRef}
              autoPlay
              playsInline
              muted
              style={{
                filter:
                  selectedLens === 'none' ? undefined : getLensPreviewCssFilter(selectedLens),
              }}
              className={`absolute inset-0 w-full h-full object-cover transition-[filter] duration-200 ${
                appliedFacingMode === 'user' ? 'scale-x-[-1]' : ''
              }`}
            />
          ) : (
            <div className="absolute inset-0 bg-[#0E1017] flex flex-col items-center justify-center gap-4 px-6 text-center">
              <div className="w-28 h-28 rounded-full overflow-hidden ring-4 ring-white/10 bg-[#1B1E28]">
                <img
                  src={currentUser.photoUrl}
                  alt={currentUser.displayName}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="space-y-1">
                <p className="font-display text-lg font-bold text-white">
                  {camOn ? 'Opening camera...' : 'Camera is off'}
                </p>
                {previewNotice && (
                  <p className="text-xs text-rose-300 max-w-xs">{previewNotice}</p>
                )}
              </div>
            </div>
          )}

          {/* Subtle Top & Bottom Vignettes for Legibility */}
          <div className="pointer-events-none absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-black/75 via-black/30 to-transparent" />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-72 bg-gradient-to-t from-black/90 via-black/55 to-transparent" />

          {/* Top Bar */}
          <div className="relative z-10 flex items-center justify-between px-4 pt-5 pb-3">
            <button
              type="button"
              onClick={closeGoLive}
              aria-label="Close Go Live"
              className="w-11 h-11 rounded-full bg-black/50 backdrop-blur-md border border-white/15 text-white flex items-center justify-center hover:bg-black/70 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setIsPrivate((v) => !v)}
                className={`min-h-[40px] px-3.5 rounded-full backdrop-blur-md border flex items-center gap-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  isPrivate
                    ? 'bg-amber-400 text-zinc-950 border-amber-300'
                    : 'bg-black/50 border-white/15 text-zinc-200 hover:bg-black/70'
                }`}
              >
                {isPrivate ? (
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <Globe className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{isPrivate ? 'Private' : 'Public'}</span>
              </button>

              {!isPrivate && (
                <button
                  type="button"
                  onClick={() => setBoostRoom((v) => !v)}
                  className={`min-h-[40px] px-3.5 rounded-full backdrop-blur-md border flex items-center gap-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                    boostRoom
                      ? 'bg-rose-500/80 border-rose-300/60 text-white'
                      : 'bg-black/50 border-white/15 text-zinc-200 hover:bg-black/70'
                  }`}
                >
                  <Zap className="w-3.5 h-3.5 text-[#FF5B4A]" />
                  <span>{boostRoom ? 'Boosted' : coins > 0 ? 'Boost' : 'Free Boost'}</span>
                </button>
              )}

              {camOn && (
                <button
                  type="button"
                  onClick={() =>
                    setFacingMode((prev) => (prev === 'user' ? 'environment' : 'user'))
                  }
                  aria-label="Switch Camera"
                  className="w-11 h-11 rounded-full bg-black/50 backdrop-blur-md border border-white/15 text-white flex items-center justify-center hover:bg-black/70 cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {/* Bottom Title + Camera / Mic Controls + Start Live */}
          <form
            onSubmit={handleLaunch}
            className="relative z-10 w-full max-w-lg mx-auto px-4 pb-8 pt-4 space-y-3.5"
          >
            {isPrivate && (
              <div className="px-3.5 py-2 rounded-2xl bg-black/55 backdrop-blur-md border border-amber-300/35 text-xs text-amber-200 flex items-center gap-2">
                <Lock className="w-3.5 h-3.5 shrink-0 text-amber-300" />
                <span>Private live — streaming enabled. Only invited friends or link holders can join.</span>
              </div>
            )}

            <input
              type="text"
              maxLength={80}
              value={roomTitle}
              onChange={(e) => setRoomTitle(e.target.value)}
              placeholder={`Enter title (${currentUser.displayName}'s Live)`}
              className="w-full min-h-[48px] px-4 rounded-2xl bg-black/55 backdrop-blur-md border border-white/20 text-sm text-white placeholder:text-zinc-300/80 focus:outline-none focus:border-white"
            />

            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-zinc-200">
                <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                <span>Camera Filters</span>
              </div>
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
                {LENS_OPTIONS.map((lens) => {
                  const active = selectedLens === lens.id;
                  return (
                    <button
                      key={lens.id}
                      type="button"
                      onClick={() => setSelectedLens(lens.id)}
                      className={`shrink-0 min-h-[40px] px-3 py-1 rounded-2xl text-xs font-semibold flex items-center gap-1.5 border backdrop-blur-md transition-colors cursor-pointer ${
                        active
                          ? 'bg-white text-zinc-950 border-white'
                          : 'bg-black/55 text-zinc-100 border-white/15 hover:bg-black/75'
                      }`}
                    >
                      <span className="text-sm leading-none">{lens.emoji}</span>
                      <span className="flex flex-col items-start leading-tight text-left">
                        <span>{lens.label}</span>
                        {lens.subtitle && (
                          <span
                            className={`text-[9px] font-medium ${
                              active ? 'text-zinc-600' : 'text-zinc-300/80'
                            }`}
                          >
                            {lens.subtitle}
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setCamOn((v) => !v)}
                className={`flex-1 min-h-[52px] px-3 rounded-2xl backdrop-blur-md border flex items-center justify-center gap-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                  camOn
                    ? 'bg-black/55 border-white/20 text-white hover:bg-black/75'
                    : 'bg-rose-500/85 border-rose-300/50 text-white'
                }`}
              >
                {camOn ? <Video className="w-4 h-4 shrink-0" /> : <VideoOff className="w-4 h-4 shrink-0" />}
                <span>{camOn ? 'Turn off camera' : 'Turn on camera'}</span>
              </button>

              <button
                type="button"
                onClick={() => setMicOn((v) => !v)}
                className={`flex-1 min-h-[52px] px-3 rounded-2xl backdrop-blur-md border flex items-center justify-center gap-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                  micOn
                    ? 'bg-black/55 border-white/20 text-white hover:bg-black/75'
                    : 'bg-rose-500/85 border-rose-300/50 text-white'
                }`}
              >
                {micOn ? <Mic className="w-4 h-4 shrink-0" /> : <MicOff className="w-4 h-4 shrink-0" />}
                <span>{micOn ? 'Turn off mic' : 'Turn on mic'}</span>
              </button>
            </div>

            <button
              type="submit"
              className="w-full min-h-[54px] rounded-full bg-white hover:bg-zinc-200 text-zinc-950 font-display font-bold text-base shadow-2xl transition-transform active:scale-[0.98] cursor-pointer"
            >
              Start Live
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
