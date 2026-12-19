import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, HelpCircle, Sparkles, User as UserIcon } from 'lucide-react';
import {
  CARROM_BASELINE_MAX_X,
  CARROM_BASELINE_MIN_X,
  CARROM_BOARD_SIZE,
  CARROM_COIN_RADIUS,
  CARROM_MAX_SHOT_SPEED,
  CARROM_POCKETS,
  CARROM_STRIKER_RADIUS,
  findNearestFreeStrikerX,
  getSeatBaseline,
  getStrikerCoords,
  isStrikerSpotFree,
  raycastCarromAim,
  simulateCarromShot,
  type CarromCoin,
  type CarromCoinColor,
  type CarromSimResult,
} from '../../lib/carromPhysics';
import { getBoardTheme, getStrikerSkin } from '../../lib/carromCosmetics';
import {
  playCarromHitFx,
  playCarromPocketFx,
  triggerHaptic,
} from '../../lib/gameAudio';
import { PlatoGameState } from '../../types';

export interface CarromReplayInput {
  nonce: number;
  seat: number;
  strikerX: number;
  vx: number;
  vy: number;
  preShotCoins: CarromCoin[];
}

interface CarromBoardProps {
  game: PlatoGameState;
  currentUid: string;
  onAction: (action: Record<string, unknown>) => void;
  boardThemeId?: string;
  strikerSkinId?: string;
  assignedColors?: ['white' | 'black', 'white' | 'black'] | null;
  hideChrome?: boolean;
  externalStrikerX?: number;
  onExternalStrikerXChange?: (val: number) => void;
  externalPowerPct?: number;
  onAimLockedChange?: (locked: boolean) => void;
  shootTriggerNonce?: number;
  cancelAimNonce?: number;
  replayRequest?: CarromReplayInput | null;
  onAnimatingChange?: (animating: boolean) => void;
}

interface CarromGameData {
  coins?: CarromCoin[];
  preShotCoins?: CarromCoin[] | null;
  lastShot?: {
    seq: number;
    seat: number;
    strikerX: number;
    vx: number;
    vy: number;
  } | null;
  queenOwner?: number | null;
  queenPendingSeat?: number | null;
  pocketedCounts?: [number, number];
  strikerX?: number;
}

interface RenderedBody {
  id: string;
  color: CarromCoinColor;
  x: number;
  y: number;
  angle?: number;
  pocketed: boolean;
  sinkScale?: number;
}

const COMPASS_ANGLES = [0, 45, 90, 135, 180, 225, 270, 315];

const DIAGONAL_ARROWS = [
  { x1: 294, y1: 294, x2: 158, y2: 158, cx: 292, cy: 292, pocketAngle: 225 },
  { x1: 706, y1: 294, x2: 842, y2: 158, cx: 708, cy: 292, pocketAngle: 315 },
  { x1: 294, y1: 706, x2: 158, y2: 842, cx: 292, cy: 708, pocketAngle: 135 },
  { x1: 706, y1: 706, x2: 842, y2: 842, cx: 708, cy: 708, pocketAngle: 45 },
];

const BASELINE_CORNER_RINGS = [
  { x: 207, y: 219 },
  { x: 219, y: 207 },
  { x: 781, y: 207 },
  { x: 793, y: 219 },
  { x: 207, y: 781 },
  { x: 219, y: 793 },
  { x: 781, y: 793 },
  { x: 793, y: 781 },
];

function CoinIcon({
  color,
  size = 'md',
}: {
  color: 'white' | 'black' | 'queen';
  size?: 'sm' | 'md';
}) {
  const dims = size === 'sm' ? 'w-3 h-3' : 'w-4 h-4';
  const inner = size === 'sm' ? 'w-1.5 h-1.5' : 'w-2 h-2';
  const bg =
    color === 'white'
      ? 'bg-gradient-to-br from-[#FFFDF8] to-[#CFBFAA] border-[#B2A18A]'
      : color === 'black'
        ? 'bg-gradient-to-br from-[#3C404A] to-[#0D0E12] border-[#5B606E]'
        : 'bg-gradient-to-br from-[#FF6B65] to-[#A61717] border-[#FF9B95]';
  return (
    <span
      className={`inline-flex items-center justify-center ${dims} rounded-full border ${bg} shadow-sm shrink-0`}
      aria-hidden="true"
    >
      <span className={`${inner} rounded-full border border-white/25`} />
    </span>
  );
}

export const CarromBoard: React.FC<CarromBoardProps> = ({
  game,
  currentUid,
  onAction,
  boardThemeId,
  strikerSkinId,
  assignedColors,
  hideChrome = false,
  externalStrikerX,
  onExternalStrikerXChange,
  externalPowerPct = 72,
  onAimLockedChange,
  shootTriggerNonce = 0,
  cancelAimNonce = 0,
  replayRequest = null,
  onAnimatingChange,
}) => {
  const data = (game.data || {}) as CarromGameData;
  const serverCoins = data.coins || [];
  const totalPlayers = game.players.length === 4 ? 4 : 2;
  const mySeat = game.players.findIndex((p) => p.uid === currentUid);
  const viewerSeat = mySeat >= 0 ? mySeat : 0;
  const viewerRot = getSeatBaseline(viewerSeat, totalPlayers).viewRot;
  const sliderInverted = viewerRot === 90 || viewerRot === 180;
  const isMyTurn = game.status === 'playing' && mySeat === game.turnIndex;

  const theme = useMemo(() => getBoardTheme(boardThemeId), [boardThemeId]);
  const strikerSkin = useMemo(() => getStrikerSkin(strikerSkinId), [strikerSkinId]);
  const uidPrefix = useMemo(
    () => `cb_${game.roomId.replace(/[^a-zA-Z0-9]/g, '').slice(-8)}`,
    [game.roomId]
  );

  const [internalStrikerX, setInternalStrikerX] = useState<number>(data.strikerX ?? 500);
  const strikerX = externalStrikerX !== undefined ? externalStrikerX : internalStrikerX;

  const setStrikerPosition = (valOrFn: number | ((prev: number) => number)) => {
    const nextVal =
      typeof valOrFn === 'function' ? valOrFn(strikerX) : valOrFn;
    if (onExternalStrikerXChange) {
      onExternalStrikerXChange(nextVal);
    } else {
      setInternalStrikerX(nextVal);
    }
  };

  const [animBodies, setAnimBodies] = useState<RenderedBody[] | null>(null);
  const [isAnimating, setIsAnimating] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [callout, setCallout] = useState<string | null>(null);
  const [dragAim, setDragAim] = useState<{
    dx: number;
    dy: number;
    power: number;
  } | null>(null);
  const [lockedAimDir, setLockedAimDir] = useState<{ ux: number; uy: number } | null>(null);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const draggingRef = useRef<'aim' | 'slide' | null>(null);
  const animTimerRef = useRef<number | null>(null);
  const lastSeqRef = useRef<number>(data.lastShot?.seq ?? 0);
  const localOptimisticSeqRef = useRef<number>(0);
  const lastEventRef = useRef<string>(game.lastEvent);
  const lastShootNonceRef = useRef<number>(shootTriggerNonce);
  const lastCancelNonceRef = useRef<number>(cancelAimNonce);
  const lastReplayNonceRef = useRef<number>(replayRequest?.nonce ?? 0);

  useEffect(() => {
    onAnimatingChange?.(isAnimating);
  }, [isAnimating, onAnimatingChange]);

  useEffect(() => {
    onAimLockedChange?.(Boolean(lockedAimDir));
  }, [lockedAimDir, onAimLockedChange]);

  // Clear locked aim when turn changes
  useEffect(() => {
    setLockedAimDir(null);
    setDragAim(null);
  }, [game.turnIndex, game.status]);

  // Cancel aim if external Cancel button pressed
  useEffect(() => {
    if (cancelAimNonce !== lastCancelNonceRef.current) {
      lastCancelNonceRef.current = cancelAimNonce;
      setLockedAimDir(null);
      setDragAim(null);
    }
  }, [cancelAimNonce]);

  // Sync striker baseline position when turn changes or server coins update
  useEffect(() => {
    if (isAnimating) return;
    const activeSeat = game.turnIndex;
    const preferred = typeof data.strikerX === 'number' ? data.strikerX : 500;
    const freeX = findNearestFreeStrikerX(serverCoins, preferred, activeSeat, totalPlayers);
    if (onExternalStrikerXChange) {
      onExternalStrikerXChange(freeX);
    } else {
      setInternalStrikerX(freeX);
    }
  }, [game.turnIndex, data.strikerX, serverCoins.length, isAnimating, totalPlayers]);

  // Show brief shot callout for notable events (when chrome isn't hidden)
  useEffect(() => {
    if (hideChrome) return;
    if (!game.lastEvent || game.lastEvent === lastEventRef.current) return;
    lastEventRef.current = game.lastEvent;
    const msg = game.lastEvent;
    if (/queen|foul|pocketed|cleared|won/i.test(msg)) {
      setCallout(msg);
      const t = window.setTimeout(() => setCallout(null), 2400);
      return () => window.clearTimeout(t);
    }
  }, [game.lastEvent, hideChrome]);

  const playFrames = (sim: CarromSimResult, onDone?: () => void) => {
    if (animTimerRef.current) {
      cancelAnimationFrame(animTimerRef.current);
      animTimerRef.current = null;
    }
    if (!sim.frames.length) {
      onDone?.();
      return;
    }

    setIsAnimating(true);
    let idx = 0;
    let prevPocketed = sim.frames[0].filter((b) => b.pocketed).length;
    let lastHitAudioAt = 0;

    const tick = () => {
      if (idx >= sim.frames.length) {
        setAnimBodies(null);
        setIsAnimating(false);
        animTimerRef.current = null;
        onDone?.();
        return;
      }
      const frame = sim.frames[idx];
      const nowPocketed = frame.filter((b) => b.pocketed).length;
      if (nowPocketed > prevPocketed) {
        playCarromPocketFx();
        triggerHaptic(22);
        prevPocketed = nowPocketed;
      }

      const hitPower = sim.frameHits[idx] || 0;
      const nowMs = performance.now();
      if (hitPower > 0.08 && nowMs - lastHitAudioAt >= 42) {
        playCarromHitFx(hitPower);
        if (hitPower > 0.55) triggerHaptic(10);
        lastHitAudioAt = nowMs;
      }

      setAnimBodies(frame);
      idx += 1;
      animTimerRef.current = requestAnimationFrame(tick);
    };

    animTimerRef.current = requestAnimationFrame(tick);
  };

  // Play remote/bot shots when lastShot.seq advances
  useEffect(() => {
    const seq = data.lastShot?.seq ?? 0;
    if (seq > lastSeqRef.current) {
      lastSeqRef.current = seq;
      if (localOptimisticSeqRef.current > 0) {
        localOptimisticSeqRef.current -= 1;
        return;
      }
      if (data.lastShot && data.preShotCoins) {
        const sim = simulateCarromShot(
          data.preShotCoins,
          data.lastShot.seat,
          {
            strikerX: data.lastShot.strikerX,
            vx: data.lastShot.vx,
            vy: data.lastShot.vy,
          },
          true,
          totalPlayers
        );
        playFrames(sim);
      }
    }
  }, [data.lastShot?.seq, totalPlayers]);

  // Replay requested shot from Shot History
  useEffect(() => {
    if (!replayRequest || replayRequest.nonce === lastReplayNonceRef.current) return;
    lastReplayNonceRef.current = replayRequest.nonce;
    const sim = simulateCarromShot(
      replayRequest.preShotCoins,
      replayRequest.seat,
      {
        strikerX: replayRequest.strikerX,
        vx: replayRequest.vx,
        vy: replayRequest.vy,
      },
      true,
      totalPlayers
    );
    playFrames(sim);
  }, [replayRequest?.nonce, totalPlayers]);

  useEffect(() => {
    return () => {
      if (animTimerRef.current) cancelAnimationFrame(animTimerRef.current);
    };
  }, []);

  const activeSeat = game.turnIndex;
  const activeBaseline = getSeatBaseline(activeSeat, totalPlayers);
  const strikerCoords = getStrikerCoords(activeSeat, strikerX, totalPlayers);
  const spotFree = isStrikerSpotFree(serverCoins, strikerX, activeSeat, totalPlayers);

  const executeShotVector = (ux: number, uy: number, powerNorm: number) => {
    if (!isMyTurn || isAnimating || game.status !== 'playing') return;
    const len = Math.hypot(ux, uy);
    if (len < 1e-4) return;
    const clampedPower = Math.max(0.1, Math.min(1, powerNorm));
    const speed = 6.5 + clampedPower * (CARROM_MAX_SHOT_SPEED - 6.5);
    const vx = Number(((ux / len) * speed).toFixed(2));
    const vy = Number(((uy / len) * speed).toFixed(2));
    const shotX = findNearestFreeStrikerX(serverCoins, strikerX, activeSeat, totalPlayers);

    setDragAim(null);
    setLockedAimDir(null);
    playCarromHitFx(0.35 + clampedPower * 0.45);
    triggerHaptic(18);
    localOptimisticSeqRef.current += 1;

    const sim = simulateCarromShot(
      serverCoins,
      activeSeat,
      { strikerX: shotX, vx, vy },
      true,
      totalPlayers
    );
    playFrames(sim);
    onAction({
      kind: 'shoot',
      strikerX: shotX,
      vx,
      vy,
    });
  };

  // Trigger shot from external Main Shoot button (Strike!)
  useEffect(() => {
    if (shootTriggerNonce === lastShootNonceRef.current) return;
    lastShootNonceRef.current = shootTriggerNonce;
    if (!isMyTurn || isAnimating || game.status !== 'playing') return;

    const dir = lockedAimDir || (() => {
      // Default forward shoot along viewer perspective if player didn't tap aim yet
      const b = getSeatBaseline(activeSeat, totalPlayers);
      if (b.axis === 'x') {
        return { ux: 0, uy: b.fixedCoord > 500 ? -1 : 1 };
      }
      return { ux: b.fixedCoord > 500 ? -1 : 1, uy: 0 };
    })();

    const powerNorm = Math.max(0.1, Math.min(1, externalPowerPct / 100));
    executeShotVector(dir.ux, dir.uy, powerNorm);
  }, [shootTriggerNonce]);

  const toView = (x: number, y: number): { x: number; y: number } => {
    switch (viewerRot) {
      case 90:
        return { x: CARROM_BOARD_SIZE - y, y: x };
      case 180:
        return { x: CARROM_BOARD_SIZE - x, y: CARROM_BOARD_SIZE - y };
      case 270:
        return { x: y, y: CARROM_BOARD_SIZE - x };
      default:
        return { x, y };
    }
  };

  const toCanonical = (vx: number, vy: number): { x: number; y: number } => {
    switch (viewerRot) {
      case 90:
        return { x: vy, y: CARROM_BOARD_SIZE - vx };
      case 180:
        return { x: CARROM_BOARD_SIZE - vx, y: CARROM_BOARD_SIZE - vy };
      case 270:
        return { x: CARROM_BOARD_SIZE - vy, y: vx };
      default:
        return { x: vx, y: vy };
    }
  };

  const rotVec = (ux: number, uy: number): { x: number; y: number } => {
    switch (viewerRot) {
      case 90:
        return { x: -uy, y: ux };
      case 180:
        return { x: -ux, y: -uy };
      case 270:
        return { x: uy, y: -ux };
      default:
        return { x: ux, y: uy };
    }
  };

  const clientToCanonicalSvg = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const vx = ((clientX - rect.left) / rect.width) * CARROM_BOARD_SIZE;
    const vy = ((clientY - rect.top) / rect.height) * CARROM_BOARD_SIZE;
    return toCanonical(vx, vy);
  };

  const visibleCoins: RenderedBody[] = useMemo(() => {
    if (animBodies) return animBodies;
    const list: RenderedBody[] = serverCoins.map((c) => ({
      id: c.id,
      color: c.color,
      x: c.x,
      y: c.y,
      angle: 0,
      pocketed: c.pocketed,
    }));
    if (game.status === 'playing') {
      list.push({
        id: 'striker',
        color: 'striker',
        x: strikerCoords.x,
        y: strikerCoords.y,
        angle: 0,
        pocketed: false,
      });
    }
    return list;
  }, [animBodies, serverCoins, game.status, strikerCoords.x, strikerCoords.y]);

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!isMyTurn || isAnimating || game.status !== 'playing') return;
    const pt = clientToCanonicalSvg(e.clientX, e.clientY);
    if (!pt) return;

    const distToStriker = Math.hypot(pt.x - strikerCoords.x, pt.y - strikerCoords.y);
    const perpDistToBaseline =
      activeBaseline.axis === 'x'
        ? Math.abs(pt.y - activeBaseline.fixedCoord)
        : Math.abs(pt.x - activeBaseline.fixedCoord);
    const alongCoord = activeBaseline.axis === 'x' ? pt.x : pt.y;

    if (distToStriker <= CARROM_STRIKER_RADIUS * 3.1) {
      e.currentTarget.setPointerCapture(e.pointerId);
      draggingRef.current = 'aim';
      setLockedAimDir(null);
      setDragAim({ dx: 0, dy: 0, power: 0 });
    } else if (perpDistToBaseline <= 58) {
      e.currentTarget.setPointerCapture(e.pointerId);
      draggingRef.current = 'slide';
      const nextPos = findNearestFreeStrikerX(serverCoins, alongCoord, activeSeat, totalPlayers);
      setStrikerPosition(nextPos);
    } else {
      // Tap anywhere on board to lock directional aim for Slider + Shoot button
      const dx = pt.x - strikerCoords.x;
      const dy = pt.y - strikerCoords.y;
      const d = Math.hypot(dx, dy);
      if (d > 24) {
        setLockedAimDir({ ux: dx / d, uy: dy / d });
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!draggingRef.current) return;
    const pt = clientToCanonicalSvg(e.clientX, e.clientY);
    if (!pt) return;

    if (draggingRef.current === 'slide') {
      const alongCoord = activeBaseline.axis === 'x' ? pt.x : pt.y;
      const clamped = Math.max(CARROM_BASELINE_MIN_X, Math.min(CARROM_BASELINE_MAX_X, alongCoord));
      setStrikerPosition(clamped);
      return;
    }

    if (draggingRef.current === 'aim') {
      const rawDx = pt.x - strikerCoords.x;
      const rawDy = pt.y - strikerCoords.y;
      const maxPull = 175;
      const dist = Math.hypot(rawDx, rawDy);
      const clampedDist = Math.min(maxPull, dist);
      const scale = dist > 0 ? clampedDist / dist : 0;
      setDragAim({
        dx: rawDx * scale,
        dy: rawDy * scale,
        power: clampedDist / maxPull,
      });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!draggingRef.current) return;
    const mode = draggingRef.current;
    draggingRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore if not captured
    }

    if (mode === 'slide') {
      setStrikerPosition((prev) => findNearestFreeStrikerX(serverCoins, prev, activeSeat, totalPlayers));
      return;
    }

    if (mode === 'aim' && dragAim) {
      const pullDist = Math.hypot(dragAim.dx, dragAim.dy);
      setDragAim(null);
      if (pullDist < 16) return;

      const power = Math.min(1, pullDist / 175);
      const ux = -dragAim.dx / pullDist;
      const uy = -dragAim.dy / pullDist;
      executeShotVector(ux, uy, power);
    }
  };

  const counts = data.pocketedCounts || [0, 0];
  const bottomTeamIdx = viewerSeat % 2;
  const topTeamIdx = bottomTeamIdx === 0 ? 1 : 0;

  const renderTeamHud = (teamIdx: number) => {
    const teamSeats =
      totalPlayers === 4 ? (teamIdx === 0 ? [0, 2] : [1, 3]) : [teamIdx];
    const teamPlayers = teamSeats
      .map((s) => ({ seat: s, player: game.players[s] }))
      .filter((item): item is { seat: number; player: PlatoGameState['players'][number] } =>
        Boolean(item.player)
      );
    if (teamPlayers.length === 0) return null;

    const coinColor: 'white' | 'black' = assignedColors
      ? assignedColors[teamIdx]
      : teamIdx === 0
        ? 'white'
        : 'black';
    const score = counts[teamIdx] ?? 0;
    const hasQueen = data.queenOwner === teamIdx;
    const queenPending =
      data.queenPendingSeat !== null &&
      data.queenPendingSeat !== undefined &&
      data.queenPendingSeat % 2 === teamIdx;
    const activeItem = teamPlayers.find(
      (tp) => game.status === 'playing' && game.turnIndex === tp.seat
    );
    const active = Boolean(activeItem);

    const primaryLabel = teamPlayers
      .map((tp) => `${tp.player.displayName}${tp.player.uid === currentUid ? ' (You)' : ''}`)
      .join(' & ');

    return (
      <div
        className={`w-full max-w-[430px] px-3 py-1.5 rounded-2xl flex items-center justify-between gap-2 transition-colors ${
          active
            ? 'bg-white/12 border border-emerald-400/50 shadow-[0_0_20px_rgba(16,185,129,0.12)]'
            : 'bg-black/30 border border-white/10'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex items-center -space-x-2 shrink-0">
            {teamPlayers.map(({ seat, player }) => {
              const seatActive = game.status === 'playing' && game.turnIndex === seat;
              return (
                <div key={player.uid} className="relative">
                  {player.photoUrl ? (
                    <img
                      src={player.photoUrl}
                      alt={player.displayName}
                      referrerPolicy="no-referrer"
                      className={`w-8 h-8 rounded-full object-cover border ${
                        seatActive ? 'border-emerald-400 ring-2 ring-emerald-400/40' : 'border-white/25'
                      }`}
                    />
                  ) : (
                    <div
                      className={`w-8 h-8 rounded-full bg-[#1C2833] border flex items-center justify-center text-zinc-300 ${
                        seatActive ? 'border-emerald-400 ring-2 ring-emerald-400/40' : 'border-white/20'
                      }`}
                    >
                      <UserIcon className="w-4 h-4" />
                    </div>
                  )}
                  {seatActive && (
                    <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 border-2 border-[#05242B]" />
                  )}
                </div>
              );
            })}
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-white truncate">{primaryLabel}</p>
            <div className="flex items-center gap-1.5 mt-0.5">
              <span className="text-[10px] text-teal-200/80 truncate">
                {queenPending
                  ? 'Cover Queen now!'
                  : activeItem && totalPlayers === 4
                    ? `${activeItem.player.displayName}'s shot`
                    : coinColor === 'white'
                      ? totalPlayers === 4
                        ? 'Team White'
                        : 'White'
                      : totalPlayers === 4
                        ? 'Team Black'
                        : 'Black'}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0 font-mono-tabular">
          <span className="text-sm font-bold text-white">{score}/9</span>
          <CoinIcon color={coinColor} />
          {hasQueen && <CoinIcon color="queen" />}
        </div>
      </div>
    );
  };

  // Raycast aim geometry in view coordinates (supports both drag-back & tap-locked slider aiming)
  const aimGuide = useMemo(() => {
    const start = toView(strikerCoords.x, strikerCoords.y);

    if (dragAim) {
      const pullDist = Math.hypot(dragAim.dx, dragAim.dy);
      const pullView = toView(strikerCoords.x + dragAim.dx, strikerCoords.y + dragAim.dy);
      if (pullDist < 16) {
        return {
          isCancelZone: true as const,
          startX: start.x,
          startY: start.y,
          pullX: pullView.x,
          pullY: pullView.y,
          powerPct: 0,
          powerNorm: 0,
          isDrag: true,
        };
      }
      const ux = -dragAim.dx / pullDist;
      const uy = -dragAim.dy / pullDist;
      return buildAimOverlay(ux, uy, dragAim.power, true, pullView);
    }

    if (lockedAimDir && isMyTurn && !isAnimating) {
      const pNorm = Math.max(0.1, Math.min(1, externalPowerPct / 100));
      return buildAimOverlay(lockedAimDir.ux, lockedAimDir.uy, pNorm, false, null);
    }

    return null;

    function buildAimOverlay(
      ux: number,
      uy: number,
      powerNorm: number,
      isDrag: boolean,
      pullView: { x: number; y: number } | null
    ) {
      const ray = raycastCarromAim(serverCoins, strikerX, activeSeat, ux, uy, totalPlayers);
      const dirView = rotVec(ux, uy);
      const fallbackLen = 180 + powerNorm * 260;
      const ghostView = ray
        ? toView(ray.ghostX, ray.ghostY)
        : { x: start.x + dirView.x * fallbackLen, y: start.y + dirView.y * fallbackLen };

      let targetEndView: { x1: number; y1: number; x2: number; y2: number } | null = null;
      let strikerDeflectView: { x1: number; y1: number; x2: number; y2: number } | null = null;
      let wallBounceView: { x1: number; y1: number; x2: number; y2: number } | null = null;
      let bankTargetView: {
        ghostX: number;
        ghostY: number;
        targetEnd?: { x1: number; y1: number; x2: number; y2: number };
      } | null = null;

      if (ray?.hitType === 'coin' && ray.targetCoin && ray.targetDir) {
        const tcStart = toView(ray.targetCoin.x, ray.targetCoin.y);
        const tDirView = rotVec(ray.targetDir.ux, ray.targetDir.uy);
        const tLen = 65 + powerNorm * 95;
        targetEndView = {
          x1: tcStart.x,
          y1: tcStart.y,
          x2: tcStart.x + tDirView.x * tLen,
          y2: tcStart.y + tDirView.y * tLen,
        };
        if (ray.strikerDeflectDir) {
          const sDirView = rotVec(ray.strikerDeflectDir.ux, ray.strikerDeflectDir.uy);
          strikerDeflectView = {
            x1: ghostView.x,
            y1: ghostView.y,
            x2: ghostView.x + sDirView.x * 58,
            y2: ghostView.y + sDirView.y * 58,
          };
        }
      } else if (ray?.hitType === 'wall' && ray.wallBounceDir) {
        const wDirView = rotVec(ray.wallBounceDir.ux, ray.wallBounceDir.uy);
        const bounceEnd = ray.bankTarget
          ? toView(ray.bankTarget.ghostX, ray.bankTarget.ghostY)
          : { x: ghostView.x + wDirView.x * 110, y: ghostView.y + wDirView.y * 110 };
        wallBounceView = {
          x1: ghostView.x,
          y1: ghostView.y,
          x2: bounceEnd.x,
          y2: bounceEnd.y,
        };
        if (ray.bankTarget?.hitType === 'coin' && ray.bankTarget.targetCoin && ray.bankTarget.targetDir) {
          const btc = toView(ray.bankTarget.targetCoin.x, ray.bankTarget.targetCoin.y);
          const btDir = rotVec(ray.bankTarget.targetDir.ux, ray.bankTarget.targetDir.uy);
          bankTargetView = {
            ghostX: bounceEnd.x,
            ghostY: bounceEnd.y,
            targetEnd: {
              x1: btc.x,
              y1: btc.y,
              x2: btc.x + btDir.x * 75,
              y2: btc.y + btDir.y * 75,
            },
          };
        }
      }

      return {
        isCancelZone: false as const,
        isDrag,
        startX: start.x,
        startY: start.y,
        ghostX: ghostView.x,
        ghostY: ghostView.y,
        hitType: ray?.hitType ?? 'wall',
        targetEndView,
        strikerDeflectView,
        wallBounceView,
        bankTargetView,
        pullX: pullView?.x ?? start.x,
        pullY: pullView?.y ?? start.y,
        powerPct: Math.round(powerNorm * 100),
        powerNorm,
      };
    }
  }, [
    dragAim,
    lockedAimDir,
    externalPowerPct,
    isMyTurn,
    isAnimating,
    strikerCoords.x,
    strikerCoords.y,
    strikerX,
    viewerRot,
    serverCoins,
    activeSeat,
    totalPlayers,
  ]);

  const sliderValue = sliderInverted ? CARROM_BOARD_SIZE - strikerX : strikerX;

  const nudgeStriker = (deltaView: number) => {
    if (!isMyTurn || isAnimating) return;
    const nextView = Math.max(
      CARROM_BASELINE_MIN_X,
      Math.min(CARROM_BASELINE_MAX_X, sliderValue + deltaView)
    );
    const canonical = sliderInverted ? CARROM_BOARD_SIZE - nextView : nextView;
    setStrikerPosition(findNearestFreeStrikerX(serverCoins, canonical, activeSeat, totalPlayers));
  };

  return (
    <div
      className={
        hideChrome
          ? 'w-full flex flex-col items-center relative'
          : 'w-full rounded-2xl p-2.5 sm:p-3.5 flex flex-col items-center gap-2 relative overflow-hidden'
      }
      style={
        hideChrome
          ? undefined
          : {
              background:
                'radial-gradient(circle at 50% 44%, #0B6A76 0%, #052932 58%, #021319 100%)',
            }
      }
    >
      {/* Top Team / Opponent HUD + Rules button (only in Plato Live Room mode) */}
      {!hideChrome && (
        <>
          <div className="w-full max-w-[430px] flex items-center gap-2">
            <div className="flex-1 min-w-0">{renderTeamHud(topTeamIdx)}</div>
            <button
              type="button"
              onClick={() => setHelpOpen((v) => !v)}
              aria-label="Carrom rules"
              title="Carrom rules"
              className="w-10 h-10 rounded-full bg-black/35 hover:bg-black/50 border border-white/15 text-teal-100 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <HelpCircle className="w-4 h-4" />
            </button>
          </div>

          {helpOpen && (
            <div className="w-full max-w-[430px] rounded-2xl bg-[#041E25]/95 border border-teal-300/25 p-3 text-xs text-teal-50 space-y-1 shadow-xl">
              <p className="font-display font-bold text-white flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                <span>Classic Carrom Rules ({totalPlayers === 4 ? '2v2 Teams' : '1v1 Singles'})</span>
              </p>
              <p className="text-teal-100/85">
                • Slide your striker along the bottom baseline, then pull back from the striker to line up the aim guide and release.
              </p>
              <p className="text-teal-100/85">
                • {totalPlayers === 4 ? 'Opposite partners team up (White vs Black). Sink all 9 of your team coins first!' : 'Sink all 9 of your coins first.'} Pocketing your coin grants a bonus turn.
              </p>
              <p className="text-teal-100/85">
                • Red Queen: pocket the Queen and sink one of your coins on the same or immediate next shot to claim it.
              </p>
              <p className="text-teal-100/85">
                • Foul: pocketing the striker returns 1 of your pocketed coins to the center.
              </p>
            </div>
          )}

          {callout && (
            <div className="pointer-events-none absolute top-14 left-1/2 -translate-x-1/2 z-20 px-3.5 py-1.5 rounded-full bg-[#041D24]/95 border border-amber-300/45 text-[11px] font-bold text-amber-100 shadow-lg whitespace-nowrap max-w-[92%] truncate">
              {callout}
            </div>
          )}
        </>
      )}

      {/* Carrom Wooden Board */}
      <div
        className={
          hideChrome
            ? 'w-full max-w-[min(92vw,440px,54dvh)] aspect-square select-none relative'
            : 'w-full max-w-[min(400px,49dvh)] sm:max-w-[min(430px,53dvh)] aspect-square select-none relative'
        }
      >
        <svg
          ref={svgRef}
          viewBox="0 0 1000 1000"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className="w-full h-full touch-none drop-shadow-[0_22px_40px_rgba(0,0,0,0.72)]"
        >
          <defs>
            <linearGradient id={`${uidPrefix}_frame`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor={theme.frameLight} />
              <stop offset="45%" stopColor={theme.frameMid} />
              <stop offset="100%" stopColor={theme.frameDark} />
            </linearGradient>

            <linearGradient id={`${uidPrefix}_corner`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor={theme.cornerLight} />
              <stop offset="55%" stopColor={theme.accentFill} />
              <stop offset="100%" stopColor={theme.cornerDark} />
            </linearGradient>

            <radialGradient id={`${uidPrefix}_bed`} cx="50%" cy="48%" r="68%">
              <stop offset="0%" stopColor={theme.bedCenter} />
              <stop offset="58%" stopColor={theme.bedMid} />
              <stop offset="100%" stopColor={theme.bedEdge} />
            </radialGradient>

            <filter id={`${uidPrefix}_grain`} x="0%" y="0%" width="100%" height="100%">
              <feTurbulence
                type="fractalNoise"
                baseFrequency="0.014 0.14"
                numOctaves="3"
                seed="7"
                result="noise"
              />
              <feColorMatrix
                type="matrix"
                values="0 0 0 0 0.42  0 0 0 0 0.24  0 0 0 0 0.10  0 0 0 0.085 0"
                in="noise"
              />
            </filter>

            <linearGradient id={`${uidPrefix}_shTop`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={theme.frameDark} stopOpacity="0.46" />
              <stop offset="100%" stopColor={theme.frameDark} stopOpacity="0" />
            </linearGradient>
            <linearGradient id={`${uidPrefix}_shBot`} x1="0" y1="1" x2="0" y2="0">
              <stop offset="0%" stopColor={theme.frameDark} stopOpacity="0.46" />
              <stop offset="100%" stopColor={theme.frameDark} stopOpacity="0" />
            </linearGradient>
            <linearGradient id={`${uidPrefix}_shLeft`} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor={theme.frameDark} stopOpacity="0.46" />
              <stop offset="100%" stopColor={theme.frameDark} stopOpacity="0" />
            </linearGradient>
            <linearGradient id={`${uidPrefix}_shRight`} x1="1" y1="0" x2="0" y2="0">
              <stop offset="0%" stopColor={theme.frameDark} stopOpacity="0.46" />
              <stop offset="100%" stopColor={theme.frameDark} stopOpacity="0" />
            </linearGradient>

            <pattern id={`${uidPrefix}_net`} width="11" height="11" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <path d="M 0 0 L 0 11 M 0 0 L 11 0" stroke="#4D3728" strokeWidth="1.35" opacity="0.62" />
            </pattern>

            <radialGradient id={`${uidPrefix}_whiteCoin`} cx="34%" cy="30%" r="70%">
              <stop offset="0%" stopColor="#FFFFFF" />
              <stop offset="55%" stopColor="#F4EBD9" />
              <stop offset="88%" stopColor="#D6C4AA" />
              <stop offset="100%" stopColor="#B8A283" />
            </radialGradient>
            <radialGradient id={`${uidPrefix}_blackCoin`} cx="34%" cy="30%" r="70%">
              <stop offset="0%" stopColor="#585E6B" />
              <stop offset="38%" stopColor="#252830" />
              <stop offset="80%" stopColor="#101216" />
              <stop offset="100%" stopColor="#060709" />
            </radialGradient>
            <radialGradient id={`${uidPrefix}_queenCoin`} cx="34%" cy="30%" r="70%">
              <stop offset="0%" stopColor="#FF8982" />
              <stop offset="48%" stopColor="#DC3434" />
              <stop offset="88%" stopColor="#9A1414" />
              <stop offset="100%" stopColor="#6D0A0A" />
            </radialGradient>
            <radialGradient id={`${uidPrefix}_striker`} cx="34%" cy="30%" r="70%">
              <stop offset="0%" stopColor={strikerSkin.gradStart} />
              <stop offset="58%" stopColor={strikerSkin.gradMid} />
              <stop offset="100%" stopColor={strikerSkin.gradEdge} />
            </radialGradient>

            <clipPath id={`${uidPrefix}_clip`}>
              <rect x="78" y="78" width="844" height="844" rx="40" />
            </clipPath>
          </defs>

          {/* Outer Frame */}
          <rect
            x="6"
            y="6"
            width="988"
            height="988"
            rx="94"
            fill={`url(#${uidPrefix}_frame)`}
            stroke={theme.frameLight}
            strokeWidth="4"
          />
          <rect
            x="16"
            y="16"
            width="968"
            height="968"
            rx="84"
            fill="none"
            stroke={theme.cornerLight}
            strokeWidth="1.8"
            opacity="0.25"
          />

          {/* Four Corner Caps */}
          <g>
            <path
              d="M 10 156 L 10 92 Q 10 10 92 10 L 156 10 L 156 76 L 116 76 Q 76 76 76 116 L 76 156 Z"
              fill={`url(#${uidPrefix}_corner)`}
              stroke={theme.frameDark}
              strokeWidth="2"
            />
            <path
              d="M 844 10 L 908 10 Q 990 10 990 92 L 990 156 L 924 156 L 924 116 Q 924 76 884 76 L 844 76 Z"
              fill={`url(#${uidPrefix}_corner)`}
              stroke={theme.frameDark}
              strokeWidth="2"
            />
            <path
              d="M 10 844 L 10 908 Q 10 990 92 990 L 156 990 L 156 924 L 116 924 Q 76 924 76 884 L 76 844 Z"
              fill={`url(#${uidPrefix}_corner)`}
              stroke={theme.frameDark}
              strokeWidth="2"
            />
            <path
              d="M 844 990 L 908 990 Q 990 990 990 908 L 990 844 L 924 844 L 924 884 Q 924 924 884 924 L 844 924 Z"
              fill={`url(#${uidPrefix}_corner)`}
              stroke={theme.frameDark}
              strokeWidth="2"
            />
          </g>

          {/* Playing Surface */}
          <rect x="72" y="72" width="856" height="856" rx="46" fill={theme.frameDark} />
          <g clipPath={`url(#${uidPrefix}_clip)`}>
            <rect x="78" y="78" width="844" height="844" fill={`url(#${uidPrefix}_bed)`} />
            <rect x="78" y="78" width="844" height="844" filter={`url(#${uidPrefix}_grain)`} />
            <g opacity="0.1" stroke={theme.lineStroke} strokeWidth="1.6" fill="none">
              <path d="M 78 165 Q 500 148 922 172" />
              <path d="M 78 285 Q 480 302 922 280" />
              <path d="M 78 425 Q 520 408 922 432" />
              <path d="M 78 575 Q 480 592 922 570" />
              <path d="M 78 715 Q 520 698 922 720" />
              <path d="M 78 835 Q 500 852 922 830" />
            </g>
            <rect x="78" y="78" width="844" height="22" fill={`url(#${uidPrefix}_shTop)`} />
            <rect x="78" y="900" width="844" height="22" fill={`url(#${uidPrefix}_shBot)`} />
            <rect x="78" y="78" width="22" height="844" fill={`url(#${uidPrefix}_shLeft)`} />
            <rect x="900" y="78" width="22" height="844" fill={`url(#${uidPrefix}_shRight)`} />
          </g>
          <rect
            x="78"
            y="78"
            width="844"
            height="844"
            rx="40"
            fill="none"
            stroke={theme.pocketStroke}
            strokeWidth="3.5"
          />

          {/* 4 Corner Pockets */}
          {CARROM_POCKETS.map((p, idx) => (
            <g key={idx}>
              <circle cx={p.x} cy={p.y} r="41" fill="#170B05" />
              <circle cx={p.x} cy={p.y} r="36.5" fill="#070709" />
              <circle cx={p.x} cy={p.y} r="35.5" fill={`url(#${uidPrefix}_net)`} />
              <circle
                cx={p.x}
                cy={p.y}
                r="36.5"
                fill="none"
                stroke={theme.pocketStroke}
                strokeWidth="2.5"
              />
            </g>
          ))}

          {/* Center 8-Point Compass Rosette */}
          <g transform="translate(500, 500)">
            <circle r="103" fill="none" stroke={theme.lineStroke} strokeWidth="2.6" />
            <circle r="88" fill="none" stroke={theme.lineStroke} strokeWidth="1.7" />
            <circle r="25" fill="none" stroke={theme.lineStroke} strokeWidth="2" />
            {COMPASS_ANGLES.map((deg, idx) => {
              const isCardinal = idx % 2 === 0;
              const outerR = isCardinal ? 103 : 85;
              return (
                <g key={deg} transform={`rotate(${deg})`}>
                  <polygon
                    points={`0,-${outerR} 14,-23 0,0`}
                    fill={theme.compassPrimary}
                    stroke={theme.lineStroke}
                    strokeWidth="1.6"
                  />
                  <polygon
                    points={`0,-${outerR} -14,-23 0,0`}
                    fill={theme.compassSecondary}
                    stroke={theme.lineStroke}
                    strokeWidth="1.6"
                  />
                </g>
              );
            })}
            <circle r="21" fill={theme.compassPrimary} stroke={theme.lineStroke} strokeWidth="2.2" />
            <circle r="15" fill="none" stroke={theme.compassSecondary} strokeWidth="1" opacity="0.55" />
          </g>

          {/* 4 Diagonal Foul Lines */}
          {DIAGONAL_ARROWS.map((d, i) => (
            <g key={i} stroke={theme.lineStroke} strokeWidth="2" fill="none">
              <line x1={d.x1} y1={d.y1} x2={d.x2} y2={d.y2} />
              <g transform={`translate(${d.x2}, ${d.y2}) rotate(${d.pocketAngle})`}>
                <path
                  d="M -13 -6.5 L 0 0 L -13 6.5"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </g>
              <g transform={`translate(${d.cx}, ${d.cy}) rotate(${d.pocketAngle})`}>
                <path
                  d="M -19.8 19.8 A 28 28 0 1 1 19.8 19.8"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
                <path
                  d="M 13 21.5 L 20.5 19.5 L 18 12"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </g>
            </g>
          ))}

          {/* Twin Corner Rings */}
          {BASELINE_CORNER_RINGS.map((ring, idx) => (
            <circle
              key={idx}
              cx={ring.x}
              cy={ring.y}
              r="7.2"
              fill="none"
              stroke={theme.lineStroke}
              strokeWidth="1.7"
            />
          ))}

          {/* 4 Baseline Shooting Tracks */}
          {[
            { x1: 236, y1: 810, x2: 764, y2: 810, horiz: true, outerSign: 1 },
            { x1: 236, y1: 190, x2: 764, y2: 190, horiz: true, outerSign: -1 },
            { x1: 190, y1: 236, x2: 190, y2: 764, horiz: false, outerSign: -1 },
            { x1: 810, y1: 236, x2: 810, y2: 764, horiz: false, outerSign: 1 },
          ].map((b, i) => (
            <g key={i}>
              {b.horiz ? (
                <>
                  <line
                    x1={b.x1}
                    y1={b.y1 + b.outerSign * 18}
                    x2={b.x2}
                    y2={b.y2 + b.outerSign * 18}
                    stroke={theme.lineStroke}
                    strokeWidth="2.8"
                  />
                  <line
                    x1={b.x1}
                    y1={b.y1 - b.outerSign * 18}
                    x2={b.x2}
                    y2={b.y2 - b.outerSign * 18}
                    stroke={theme.lineStroke}
                    strokeWidth="1.5"
                  />
                </>
              ) : (
                <>
                  <line
                    x1={b.x1 + b.outerSign * 18}
                    y1={b.y1}
                    x2={b.x2 + b.outerSign * 18}
                    y2={b.y2}
                    stroke={theme.lineStroke}
                    strokeWidth="2.8"
                  />
                  <line
                    x1={b.x1 - b.outerSign * 18}
                    y1={b.y1}
                    x2={b.x2 - b.outerSign * 18}
                    y2={b.y2}
                    stroke={theme.lineStroke}
                    strokeWidth="1.5"
                  />
                </>
              )}
              <circle cx={b.x1} cy={b.y1} r="22" fill={theme.accentFill} stroke={theme.lineStroke} strokeWidth="2.2" />
              <circle cx={b.x1} cy={b.y1} r="15.5" fill="none" stroke={theme.lineStroke} strokeWidth="1.2" />
              <circle cx={b.x2} cy={b.y2} r="22" fill={theme.accentFill} stroke={theme.lineStroke} strokeWidth="2.2" />
              <circle cx={b.x2} cy={b.y2} r="15.5" fill="none" stroke={theme.lineStroke} strokeWidth="1.2" />
            </g>
          ))}

          {/* Active shooter baseline indicator */}
          {game.status === 'playing' && !isAnimating && (() => {
            const p1 =
              activeBaseline.axis === 'x'
                ? toView(CARROM_BASELINE_MIN_X, activeBaseline.fixedCoord)
                : toView(activeBaseline.fixedCoord, CARROM_BASELINE_MIN_X);
            const p2 =
              activeBaseline.axis === 'x'
                ? toView(CARROM_BASELINE_MAX_X, activeBaseline.fixedCoord)
                : toView(activeBaseline.fixedCoord, CARROM_BASELINE_MAX_X);
            return (
              <line
                x1={p1.x}
                y1={p1.y}
                x2={p2.x}
                y2={p2.y}
                stroke={isMyTurn ? '#34D399' : '#FBBF24'}
                strokeWidth="6"
                strokeLinecap="round"
                opacity={isMyTurn ? 0.42 : 0.28}
                pointerEvents="none"
              />
            );
          })()}

          {/* Aiming Raycast Guide, Bank Rebound, & Power Ring Overlay */}
          {aimGuide && (
            <g pointerEvents="none">
              {aimGuide.isCancelZone ? (
                <circle
                  cx={aimGuide.startX}
                  cy={aimGuide.startY}
                  r={CARROM_STRIKER_RADIUS + 14}
                  fill="none"
                  stroke="#FFFFFF"
                  strokeWidth="2.5"
                  strokeDasharray="6 6"
                  opacity="0.55"
                />
              ) : (
                <>
                  <circle
                    cx={aimGuide.startX}
                    cy={aimGuide.startY}
                    r={CARROM_STRIKER_RADIUS + 14 + aimGuide.powerNorm * 44}
                    fill="none"
                    stroke={
                      aimGuide.powerNorm > 0.78
                        ? '#EF4444'
                        : aimGuide.powerNorm > 0.45
                          ? '#F59E0B'
                          : '#10B981'
                    }
                    strokeWidth="3.5"
                    strokeDasharray="10 6"
                    opacity="0.9"
                  />

                  <line
                    x1={aimGuide.startX}
                    y1={aimGuide.startY}
                    x2={aimGuide.ghostX}
                    y2={aimGuide.ghostY}
                    stroke="#FFFFFF"
                    strokeWidth="3.5"
                    strokeLinecap="round"
                    strokeDasharray="7 8"
                    opacity="0.95"
                  />

                  <circle
                    cx={aimGuide.ghostX}
                    cy={aimGuide.ghostY}
                    r={CARROM_STRIKER_RADIUS}
                    fill="rgba(255,255,255,0.14)"
                    stroke="#FFFFFF"
                    strokeWidth="2.5"
                    strokeDasharray="6 5"
                    opacity="0.88"
                  />

                  {aimGuide.targetEndView && (
                    <line
                      x1={aimGuide.targetEndView.x1}
                      y1={aimGuide.targetEndView.y1}
                      x2={aimGuide.targetEndView.x2}
                      y2={aimGuide.targetEndView.y2}
                      stroke="#34D399"
                      strokeWidth="4.2"
                      strokeLinecap="round"
                      opacity="0.95"
                    />
                  )}

                  {aimGuide.strikerDeflectView && (
                    <line
                      x1={aimGuide.strikerDeflectView.x1}
                      y1={aimGuide.strikerDeflectView.y1}
                      x2={aimGuide.strikerDeflectView.x2}
                      y2={aimGuide.strikerDeflectView.y2}
                      stroke="#FDE68A"
                      strokeWidth="2.4"
                      strokeDasharray="4 6"
                      strokeLinecap="round"
                      opacity="0.72"
                    />
                  )}

                  {aimGuide.wallBounceView && (
                    <line
                      x1={aimGuide.wallBounceView.x1}
                      y1={aimGuide.wallBounceView.y1}
                      x2={aimGuide.wallBounceView.x2}
                      y2={aimGuide.wallBounceView.y2}
                      stroke="#FFFFFF"
                      strokeWidth="2.8"
                      strokeDasharray="5 7"
                      strokeLinecap="round"
                      opacity="0.76"
                    />
                  )}

                  {aimGuide.bankTargetView?.targetEnd && (
                    <>
                      <circle
                        cx={aimGuide.bankTargetView.ghostX}
                        cy={aimGuide.bankTargetView.ghostY}
                        r={CARROM_STRIKER_RADIUS * 0.85}
                        fill="none"
                        stroke="#34D399"
                        strokeWidth="2"
                        strokeDasharray="4 4"
                        opacity="0.75"
                      />
                      <line
                        x1={aimGuide.bankTargetView.targetEnd.x1}
                        y1={aimGuide.bankTargetView.targetEnd.y1}
                        x2={aimGuide.bankTargetView.targetEnd.x2}
                        y2={aimGuide.bankTargetView.targetEnd.y2}
                        stroke="#34D399"
                        strokeWidth="3.6"
                        strokeLinecap="round"
                        opacity="0.9"
                      />
                    </>
                  )}

                  {aimGuide.isDrag && (
                    <>
                      <line
                        x1={aimGuide.startX}
                        y1={aimGuide.startY}
                        x2={aimGuide.pullX}
                        y2={aimGuide.pullY}
                        stroke="#F59E0B"
                        strokeWidth="3.2"
                        opacity="0.88"
                      />
                      <circle cx={aimGuide.pullX} cy={aimGuide.pullY} r="10" fill="#F59E0B" opacity="0.96" />
                    </>
                  )}
                </>
              )}
            </g>
          )}

          {/* Coins & Striker (with realistic spin, shadows, thickness rings, and sink shrink) */}
          {visibleCoins.map((b) => {
            const sinkScale = b.sinkScale ?? 1;
            if (b.pocketed && (!b.sinkScale || b.sinkScale <= 0)) return null;
            const pos = toView(b.x, b.y);
            const isStriker = b.color === 'striker';
            const r = isStriker ? CARROM_STRIKER_RADIUS : CARROM_COIN_RADIUS;
            const fillUrl =
              b.color === 'white'
                ? `url(#${uidPrefix}_whiteCoin)`
                : b.color === 'black'
                  ? `url(#${uidPrefix}_blackCoin)`
                  : b.color === 'queen'
                    ? `url(#${uidPrefix}_queenCoin)`
                    : `url(#${uidPrefix}_striker)`;
            const ringStroke =
              b.color === 'white'
                ? '#AE997D'
                : b.color === 'black'
                  ? '#5B6170'
                  : b.color === 'queen'
                    ? '#FFA199'
                    : strikerSkin.rimStroke;

            return (
              <g
                key={b.id}
                transform={`translate(${pos.x}, ${pos.y}) scale(${sinkScale})`}
                opacity={b.pocketed ? sinkScale : 1}
              >
                {!b.pocketed && <circle cx="2" cy="4.5" r={r} fill="rgba(0,0,0,0.36)" />}
                {isStriker && isMyTurn && !isAnimating && (
                  <circle
                    r={r + 6.5}
                    fill="none"
                    stroke={spotFree ? '#34D399' : '#FB7185'}
                    strokeWidth="3.2"
                    opacity="0.88"
                  />
                )}
                <g transform={`rotate(${b.angle || 0})`}>
                  <circle r={r} fill={fillUrl} stroke={ringStroke} strokeWidth="2.1" />
                  <circle r={r * 0.72} fill="none" stroke={ringStroke} strokeWidth="1.2" opacity="0.72" />
                  <circle r={r * 0.4} fill="none" stroke={ringStroke} strokeWidth="1.2" opacity="0.68" />
                  {/* Subtle radial spin notch on coins */}
                  {!isStriker && (
                    <circle cx={r * 0.56} cy={0} r={1.6} fill={ringStroke} opacity="0.55" />
                  )}
                  <path
                    d={`M ${-r * 0.58} ${-r * 0.28} A ${r * 0.68} ${r * 0.68} 0 0 1 ${r * 0.15} ${-r * 0.65}`}
                    fill="none"
                    stroke="#FFFFFF"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    opacity={b.color === 'black' ? 0.28 : 0.45}
                  />
                  {isStriker && (
                    <>
                      {strikerSkin.pattern === 'lotus' ? (
                        <g fill={strikerSkin.emblemFill} opacity="0.92">
                          <ellipse cx="0" cy="-7" rx="3.2" ry="7" />
                          <ellipse cx="7" cy="0" rx="7" ry="3.2" />
                          <ellipse cx="0" cy="7" rx="3.2" ry="7" />
                          <ellipse cx="-7" cy="0" rx="7" ry="3.2" />
                        </g>
                      ) : strikerSkin.pattern === 'bolt' ? (
                        <polygon
                          points="2,-11 -5,1 1,1 -2,11 6,-1 0,-1"
                          fill={strikerSkin.emblemFill}
                          opacity="0.95"
                        />
                      ) : strikerSkin.pattern === 'crown' ? (
                        <polygon
                          points="-9,6 -9,-4 -4,1 0,-7 4,1 9,-4 9,6"
                          fill={strikerSkin.emblemFill}
                          opacity="0.94"
                        />
                      ) : strikerSkin.pattern === 'compass' ? (
                        <polygon
                          points="0,-12 3.2,-3.2 12,0 3.2,3.2 0,12 -3.2,3.2 -12,0 -3.2,-3.2"
                          fill={strikerSkin.emblemFill}
                          opacity="0.94"
                        />
                      ) : (
                        <polygon
                          points="0,-10 2.5,-2.5 10,0 2.5,2.5 0,10 -2.5,2.5 -10,0 -2.5,-2.5"
                          fill={strikerSkin.emblemFill}
                          opacity="0.92"
                        />
                      )}
                      <circle r={r * 0.14} fill={strikerSkin.coreFill} />
                    </>
                  )}
                </g>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Baseline Striker Position Slider & Bottom HUD (when not hidden by CarromArenaMatch) */}
      {!hideChrome && (
        <>
          <div className="w-full max-w-[430px] px-2.5 py-1.5 rounded-2xl bg-black/35 border border-white/10 flex items-center gap-2">
            <button
              type="button"
              onClick={() => nudgeStriker(-22)}
              disabled={!isMyTurn || isAnimating}
              aria-label="Nudge striker left"
              className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/18 disabled:opacity-35 text-white flex items-center justify-center shrink-0 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <div className="flex-1 flex flex-col gap-0.5 min-w-0">
              <div className="flex items-center justify-between text-[10px] font-semibold px-0.5">
                <span className="text-teal-100/85 truncate">
                  {isAnimating
                    ? 'Shot in play...'
                    : isMyTurn
                      ? aimGuide
                        ? aimGuide.isCancelZone
                          ? 'Pull further or release to cancel'
                          : `Power ${aimGuide.powerPct}% · Release to shoot`
                        : 'Slide striker · Pull back to aim'
                      : `Waiting for ${game.players[activeSeat]?.displayName || 'player'}...`}
                </span>
              </div>
              <input
                type="range"
                min={CARROM_BASELINE_MIN_X}
                max={CARROM_BASELINE_MAX_X}
                step={2}
                disabled={!isMyTurn || isAnimating}
                value={sliderValue}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  const canonical = sliderInverted ? CARROM_BOARD_SIZE - val : val;
                  setStrikerPosition(canonical);
                }}
                aria-label="Position striker along baseline"
                className="w-full accent-amber-400 cursor-pointer disabled:opacity-45"
              />
            </div>

            <button
              type="button"
              onClick={() => nudgeStriker(22)}
              disabled={!isMyTurn || isAnimating}
              aria-label="Nudge striker right"
              className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/18 disabled:opacity-35 text-white flex items-center justify-center shrink-0 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {renderTeamHud(bottomTeamIdx)}
        </>
      )}
    </div>
  );
};
