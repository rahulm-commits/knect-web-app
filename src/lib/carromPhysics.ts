export type CarromCoinColor = 'white' | 'black' | 'queen' | 'striker';

export interface CarromCoin {
  id: string;
  color: 'white' | 'black' | 'queen';
  x: number;
  y: number;
  pocketed: boolean;
}

export interface CarromShotInput {
  strikerX: number;
  vx: number;
  vy: number;
}

export interface CarromFrameBody {
  id: string;
  color: CarromCoinColor;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  angVel: number;
  radius: number;
  mass: number;
  pocketed: boolean;
  jumped?: boolean;
  pocketTargetX?: number;
  pocketTargetY?: number;
  sinkFramesLeft?: number;
}

export interface CarromFrameSnapshotBody {
  id: string;
  color: CarromCoinColor;
  x: number;
  y: number;
  angle?: number;
  pocketed: boolean;
  sinkScale?: number;
}

export interface CarromSimResult {
  coins: CarromCoin[];
  pocketedThisShot: Array<{ id: string; color: 'white' | 'black' | 'queen' }>;
  jumpedCoins: Array<{ id: string; color: 'white' | 'black' | 'queen' }>;
  strikerPocketed: boolean;
  hitCount: number;
  frames: CarromFrameSnapshotBody[][];
  frameHits: number[];
}

export interface CarromAimRaycast {
  ghostX: number;
  ghostY: number;
  hitType: 'coin' | 'wall' | 'pocket';
  targetCoin?: { id: string; color: 'white' | 'black' | 'queen'; x: number; y: number };
  targetDir?: { ux: number; uy: number };
  strikerDeflectDir?: { ux: number; uy: number };
  wallBounceDir?: { ux: number; uy: number };
  bankTarget?: {
    ghostX: number;
    ghostY: number;
    hitType: 'coin' | 'wall' | 'pocket';
    targetCoin?: { id: string; color: 'white' | 'black' | 'queen'; x: number; y: number };
    targetDir?: { ux: number; uy: number };
  };
}

export const CARROM_BOARD_SIZE = 1000;
export const CARROM_PLAY_MIN = 78;
export const CARROM_PLAY_MAX = 922;
export const CARROM_COIN_RADIUS = 20;
export const CARROM_STRIKER_RADIUS = 27;
export const CARROM_POCKET_RADIUS = 36;
export const CARROM_BASELINE_MIN_X = 236;
export const CARROM_BASELINE_MAX_X = 764;
export const CARROM_SEAT0_Y = 810; // Bottom
export const CARROM_SEAT1_Y = 190; // Top
export const CARROM_MAX_SHOT_SPEED = 39;

export const CARROM_POCKETS: ReadonlyArray<{ x: number; y: number }> = [
  { x: 112, y: 112 },
  { x: 888, y: 112 },
  { x: 112, y: 888 },
  { x: 888, y: 888 },
];

export function createInitialCarromCoins(): CarromCoin[] {
  const cx = 500;
  const cy = 500;
  const gap = CARROM_COIN_RADIUS * 2 + 1.4; // ~41.4
  const coins: CarromCoin[] = [
    { id: 'q_0', color: 'queen', x: cx, y: cy, pocketed: false },
  ];

  let wIdx = 0;
  let bIdx = 0;

  // Inner ring: 6 coins alternating white & black
  for (let i = 0; i < 6; i++) {
    const angle = (i * Math.PI) / 3 - Math.PI / 2;
    const isWhite = i % 2 === 0;
    const id = isWhite ? `w_${wIdx++}` : `b_${bIdx++}`;
    coins.push({
      id,
      color: isWhite ? 'white' : 'black',
      x: Number((cx + Math.cos(angle) * gap).toFixed(2)),
      y: Number((cy + Math.sin(angle) * gap).toFixed(2)),
      pocketed: false,
    });
  }

  // Outer ring: 12 coins forming traditional Y-shaped white symmetry (9 white, 9 black)
  for (let i = 0; i < 12; i++) {
    const angle = (i * Math.PI) / 6 - Math.PI / 2;
    const isCorner = i % 2 === 0;
    const dist = isCorner ? gap * 2 : gap * Math.sqrt(3);
    const color: 'white' | 'black' =
      (isCorner && i % 4 === 0) || (!isCorner && (i - 1) % 4 === 0) ? 'white' : 'black';
    const id = color === 'white' ? `w_${wIdx++}` : `b_${bIdx++}`;
    coins.push({
      id,
      color,
      x: Number((cx + Math.cos(angle) * dist).toFixed(2)),
      y: Number((cy + Math.sin(angle) * dist).toFixed(2)),
      pocketed: false,
    });
  }

  return coins;
}

export interface CarromSeatBaseline {
  axis: 'x' | 'y';
  fixedCoord: number;
  viewRot: 0 | 90 | 180 | 270;
}

export function getSeatBaseline(seat: number, totalPlayers = 2): CarromSeatBaseline {
  if (totalPlayers === 4) {
    switch (seat) {
      case 1:
        return { axis: 'y', fixedCoord: 190, viewRot: 270 }; // Left
      case 2:
        return { axis: 'x', fixedCoord: 190, viewRot: 180 }; // Top
      case 3:
        return { axis: 'y', fixedCoord: 810, viewRot: 90 }; // Right
      default:
        return { axis: 'x', fixedCoord: 810, viewRot: 0 }; // Bottom
    }
  }
  return seat === 1
    ? { axis: 'x', fixedCoord: 190, viewRot: 180 }
    : { axis: 'x', fixedCoord: 810, viewRot: 0 };
}

export function getStrikerCoords(
  seat: number,
  strikerPos: number,
  totalPlayers = 2
): { x: number; y: number } {
  const b = getSeatBaseline(seat, totalPlayers);
  const clamped = Math.max(CARROM_BASELINE_MIN_X, Math.min(CARROM_BASELINE_MAX_X, strikerPos));
  return b.axis === 'x'
    ? { x: clamped, y: b.fixedCoord }
    : { x: b.fixedCoord, y: clamped };
}

export function getBaselineY(seat: number): number {
  return seat === 0 ? CARROM_SEAT0_Y : CARROM_SEAT1_Y;
}

export function isStrikerSpotFree(
  coins: CarromCoin[],
  strikerPos: number,
  seat: number,
  totalPlayers = 2
): boolean {
  const { x: sx, y: sy } = getStrikerCoords(seat, strikerPos, totalPlayers);
  const minDist = CARROM_COIN_RADIUS + CARROM_STRIKER_RADIUS - 1;
  for (const c of coins) {
    if (c.pocketed) continue;
    const dx = c.x - sx;
    const dy = c.y - sy;
    if (dx * dx + dy * dy < minDist * minDist) return false;
  }
  return true;
}

export function findNearestFreeStrikerX(
  coins: CarromCoin[],
  preferredPos: number,
  seat: number,
  totalPlayers = 2
): number {
  const clamped = Math.max(CARROM_BASELINE_MIN_X, Math.min(CARROM_BASELINE_MAX_X, preferredPos));
  if (isStrikerSpotFree(coins, clamped, seat, totalPlayers)) return clamped;
  for (let offset = 6; offset <= 530; offset += 6) {
    const right = clamped + offset;
    if (right <= CARROM_BASELINE_MAX_X && isStrikerSpotFree(coins, right, seat, totalPlayers)) return right;
    const left = clamped - offset;
    if (left >= CARROM_BASELINE_MIN_X && isStrikerSpotFree(coins, left, seat, totalPlayers)) return left;
  }
  return clamped;
}

export function findCenterFreePosition(coins: CarromCoin[]): { x: number; y: number } {
  const cx = 500;
  const cy = 500;
  const minDist = CARROM_COIN_RADIUS * 2 + 2;
  const isClear = (x: number, y: number) =>
    coins.every((c) => c.pocketed || (c.x - x) ** 2 + (c.y - y) ** 2 >= minDist * minDist);

  if (isClear(cx, cy)) return { x: cx, y: cy };
  for (let r = 24; r <= 240; r += 14) {
    for (let a = 0; a < 16; a++) {
      const ang = (a * Math.PI * 2) / 16;
      const nx = cx + Math.cos(ang) * r;
      const ny = cy + Math.sin(ang) * r;
      if (isClear(nx, ny)) {
        return { x: Number(nx.toFixed(2)), y: Number(ny.toFixed(2)) };
      }
    }
  }
  return { x: cx, y: cy };
}

function raycastFromPoint(
  coins: CarromCoin[],
  sx: number,
  sy: number,
  dx: number,
  dy: number,
  minT = 0
): {
  ghostX: number;
  ghostY: number;
  hitType: 'coin' | 'wall' | 'pocket';
  targetCoin?: CarromCoin;
  wallNormal?: { nx: number; ny: number };
} | null {
  let bestT = Infinity;
  let hitType: 'coin' | 'wall' | 'pocket' = 'wall';
  let hitCoin: CarromCoin | null = null;
  let wallNormal: { nx: number; ny: number } | null = null;

  // 1. Check pocket captures first along striker path
  const pocketR = CARROM_POCKET_RADIUS - CARROM_STRIKER_RADIUS * 0.12;
  for (const p of CARROM_POCKETS) {
    const ocx = sx - p.x;
    const ocy = sy - p.y;
    const b = ocx * dx + ocy * dy;
    const cVal = ocx * ocx + ocy * ocy - pocketR * pocketR;
    const disc = b * b - cVal;
    if (disc >= 0) {
      const t = -b - Math.sqrt(disc);
      if (t > Math.max(1, minT) && t < bestT) {
        bestT = t;
        hitType = 'pocket';
        hitCoin = null;
      }
    }
  }

  // 2. Check cushion wall intersections
  const minW = CARROM_PLAY_MIN + CARROM_STRIKER_RADIUS;
  const maxW = CARROM_PLAY_MAX - CARROM_STRIKER_RADIUS;
  if (dx < -1e-5) {
    const t = (minW - sx) / dx;
    if (t > minT && t < bestT) {
      bestT = t;
      hitType = 'wall';
      wallNormal = { nx: 1, ny: 0 };
      hitCoin = null;
    }
  } else if (dx > 1e-5) {
    const t = (maxW - sx) / dx;
    if (t > minT && t < bestT) {
      bestT = t;
      hitType = 'wall';
      wallNormal = { nx: -1, ny: 0 };
      hitCoin = null;
    }
  }
  if (dy < -1e-5) {
    const t = (minW - sy) / dy;
    if (t > minT && t < bestT) {
      bestT = t;
      hitType = 'wall';
      wallNormal = { nx: 0, ny: 1 };
      hitCoin = null;
    }
  } else if (dy > 1e-5) {
    const t = (maxW - sy) / dy;
    if (t > minT && t < bestT) {
      bestT = t;
      hitType = 'wall';
      wallNormal = { nx: 0, ny: -1 };
      hitCoin = null;
    }
  }

  // 3. Check swept-circle collisions against all active coins
  const combinedR = CARROM_STRIKER_RADIUS + CARROM_COIN_RADIUS;
  for (const coin of coins) {
    if (coin.pocketed) continue;
    const ocx = sx - coin.x;
    const ocy = sy - coin.y;
    const b = ocx * dx + ocy * dy;
    const cVal = ocx * ocx + ocy * ocy - combinedR * combinedR;
    const disc = b * b - cVal;
    if (disc >= 0) {
      const t = -b - Math.sqrt(disc);
      if (t >= minT && t < bestT) {
        bestT = t;
        hitType = 'coin';
        hitCoin = coin;
        wallNormal = null;
      }
    }
  }

  if (!Number.isFinite(bestT)) return null;

  return {
    ghostX: sx + dx * bestT,
    ghostY: sy + dy * bestT,
    hitType,
    targetCoin: hitCoin ?? undefined,
    wallNormal: wallNormal ?? undefined,
  };
}

export function raycastCarromAim(
  coins: CarromCoin[],
  strikerPos: number,
  seat: number,
  ux: number,
  uy: number,
  totalPlayers = 2
): CarromAimRaycast | null {
  const len = Math.hypot(ux, uy);
  if (len < 1e-5) return null;
  const dx = ux / len;
  const dy = uy / len;
  const { x: sx, y: sy } = getStrikerCoords(seat, strikerPos, totalPlayers);

  const primary = raycastFromPoint(coins, sx, sy, dx, dy, 0);
  if (!primary) return null;

  const { ghostX, ghostY, hitType, targetCoin, wallNormal } = primary;

  if (hitType === 'coin' && targetCoin) {
    const nxRaw = targetCoin.x - ghostX;
    const nyRaw = targetCoin.y - ghostY;
    const nLen = Math.hypot(nxRaw, nyRaw) || 1;
    const tux = nxRaw / nLen;
    const tuy = nyRaw / nLen;

    const strikerMass = 2.2;
    const coinMass = 1.0;
    const restitution = 0.88;
    const vDotN = dx * tux + dy * tuy;
    const impulseFactor = ((1 + restitution) * vDotN) / (1 + strikerMass / coinMass);
    const sdx = dx - impulseFactor * tux;
    const sdy = dy - impulseFactor * tuy;
    const sLen = Math.hypot(sdx, sdy);

    return {
      ghostX,
      ghostY,
      hitType: 'coin',
      targetCoin: {
        id: targetCoin.id,
        color: targetCoin.color,
        x: targetCoin.x,
        y: targetCoin.y,
      },
      targetDir: { ux: tux, uy: tuy },
      strikerDeflectDir:
        sLen > 0.08 ? { ux: sdx / sLen, uy: sdy / sLen } : undefined,
    };
  }

  if (hitType === 'wall' && wallNormal) {
    const dot = dx * wallNormal.nx + dy * wallNormal.ny;
    const rdx = dx - 2 * dot * wallNormal.nx;
    const rdy = dy - 2 * dot * wallNormal.ny;
    const rLen = Math.hypot(rdx, rdy) || 1;
    const bux = rdx / rLen;
    const buy = rdy / rLen;

    // Secondary rebound raycast for accurate bank shots
    const bounced = raycastFromPoint(coins, ghostX, ghostY, bux, buy, 2);
    let bankTarget: CarromAimRaycast['bankTarget'];
    if (bounced) {
      if (bounced.hitType === 'coin' && bounced.targetCoin) {
        const bnx = bounced.targetCoin.x - bounced.ghostX;
        const bny = bounced.targetCoin.y - bounced.ghostY;
        const bnLen = Math.hypot(bnx, bny) || 1;
        bankTarget = {
          ghostX: bounced.ghostX,
          ghostY: bounced.ghostY,
          hitType: 'coin',
          targetCoin: {
            id: bounced.targetCoin.id,
            color: bounced.targetCoin.color,
            x: bounced.targetCoin.x,
            y: bounced.targetCoin.y,
          },
          targetDir: { ux: bnx / bnLen, uy: bny / bnLen },
        };
      } else {
        bankTarget = {
          ghostX: bounced.ghostX,
          ghostY: bounced.ghostY,
          hitType: bounced.hitType,
        };
      }
    }

    return {
      ghostX,
      ghostY,
      hitType: 'wall',
      wallBounceDir: { ux: bux, uy: buy },
      bankTarget,
    };
  }

  return {
    ghostX,
    ghostY,
    hitType,
  };
}

export interface CarromSimOptions {
  detectJumps?: boolean;
}

export function simulateCarromShot(
  initialCoins: CarromCoin[],
  seat: number,
  shot: CarromShotInput,
  recordFrames = false,
  totalPlayers = 2,
  options: CarromSimOptions = {}
): CarromSimResult {
  const { x: strikerX, y: strikerY } = getStrikerCoords(seat, shot.strikerX, totalPlayers);
  const speed = Math.hypot(shot.vx, shot.vy);
  const scale = speed > CARROM_MAX_SHOT_SPEED ? CARROM_MAX_SHOT_SPEED / speed : 1;

  const bodies: CarromFrameBody[] = initialCoins.map((c, idx) => ({
    id: c.id,
    color: c.color,
    x: c.x,
    y: c.y,
    vx: 0,
    vy: 0,
    angle: (idx * 37) % 360,
    angVel: 0,
    radius: CARROM_COIN_RADIUS,
    mass: 1,
    pocketed: c.pocketed,
  }));

  const striker: CarromFrameBody = {
    id: 'striker',
    color: 'striker',
    x: strikerX,
    y: strikerY,
    vx: shot.vx * scale,
    vy: shot.vy * scale,
    angle: 0,
    angVel: (Math.random() - 0.5) * 4,
    radius: CARROM_STRIKER_RADIUS,
    mass: 2.2,
    pocketed: false,
  };
  bodies.push(striker);

  const pocketedThisShot: Array<{ id: string; color: 'white' | 'black' | 'queen' }> = [];
  const jumpedCoins: Array<{ id: string; color: 'white' | 'black' | 'queen' }> = [];
  let strikerPocketed = false;
  let hitCount = 0;

  const SINK_TOTAL_FRAMES = 7;
  const frames: CarromFrameSnapshotBody[][] = [];
  const frameHits: number[] = [];

  const snapshotFrame = (hitIntensity: number) => {
    frames.push(
      bodies.map((b) => {
        const sinkScale =
          b.pocketed && b.sinkFramesLeft && b.sinkFramesLeft > 0
            ? Number((b.sinkFramesLeft / SINK_TOTAL_FRAMES).toFixed(2))
            : undefined;
        return {
          id: b.id,
          color: b.color,
          x: Math.round(b.x * 10) / 10,
          y: Math.round(b.y * 10) / 10,
          angle: Math.round(b.angle),
          pocketed: b.pocketed,
          ...(sinkScale !== undefined ? { sinkScale } : {}),
        };
      })
    );
    frameHits.push(Number(hitIntensity.toFixed(2)));
  };

  if (recordFrames) snapshotFrame(0);

  const MAX_STEPS = 290;
  const SUBSTEPS = 6;
  const FRICTION = 0.985;
  const LOW_SPEED_DRAG = 0.032;
  const RESTITUTION = 0.88;
  const WALL_RESTITUTION = 0.83;
  const STOP_SPEED = 0.22;
  const detectJumps = options.detectJumps !== false;

  for (let step = 0; step < MAX_STEPS; step++) {
    let stepMaxImpact = 0;

    // Advance sink animation toward pocket center for newly pocketed bodies
    for (const b of bodies) {
      if (b.pocketed && b.sinkFramesLeft && b.sinkFramesLeft > 0) {
        if (b.pocketTargetX !== undefined && b.pocketTargetY !== undefined) {
          b.x += (b.pocketTargetX - b.x) * 0.42;
          b.y += (b.pocketTargetY - b.y) * 0.42;
        }
        b.angle = (b.angle + b.angVel * 0.6) % 360;
        b.sinkFramesLeft -= 1;
      }
    }

    for (let sub = 0; sub < SUBSTEPS; sub++) {
      const dt = 1 / SUBSTEPS;

      for (const b of bodies) {
        if (b.pocketed) continue;
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        b.angle = (b.angle + b.angVel * dt) % 360;

        // Check pocket capture before wall bounce
        let captured = false;
        for (const p of CARROM_POCKETS) {
          const dx = b.x - p.x;
          const dy = b.y - p.y;
          const captureR = CARROM_POCKET_RADIUS - b.radius * 0.12;
          if (dx * dx + dy * dy <= captureR * captureR) {
            b.pocketed = true;
            b.vx = 0;
            b.vy = 0;
            b.pocketTargetX = p.x;
            b.pocketTargetY = p.y;
            b.sinkFramesLeft = SINK_TOTAL_FRAMES;
            captured = true;
            if (b.color === 'striker') {
              strikerPocketed = true;
            } else {
              pocketedThisShot.push({ id: b.id, color: b.color });
            }
            break;
          }
        }
        if (captured) continue;

        // Cushion / wall collisions & optional extreme corner jump detection
        const minC = CARROM_PLAY_MIN + b.radius;
        const maxC = CARROM_PLAY_MAX - b.radius;
        let hitWall = false;
        let wallImpactSpeed = 0;

        if (b.x < minC) {
          wallImpactSpeed = Math.max(wallImpactSpeed, Math.abs(b.vx));
          b.x = minC;
          stepMaxImpact = Math.max(stepMaxImpact, Math.min(1, Math.abs(b.vx) / 22));
          b.angVel += b.vy * 0.18;
          b.vx = Math.abs(b.vx) * WALL_RESTITUTION;
          hitWall = true;
        } else if (b.x > maxC) {
          wallImpactSpeed = Math.max(wallImpactSpeed, Math.abs(b.vx));
          b.x = maxC;
          stepMaxImpact = Math.max(stepMaxImpact, Math.min(1, Math.abs(b.vx) / 22));
          b.angVel -= b.vy * 0.18;
          b.vx = -Math.abs(b.vx) * WALL_RESTITUTION;
          hitWall = true;
        }
        if (b.y < minC) {
          wallImpactSpeed = Math.max(wallImpactSpeed, Math.abs(b.vy));
          b.y = minC;
          stepMaxImpact = Math.max(stepMaxImpact, Math.min(1, Math.abs(b.vy) / 22));
          b.angVel -= b.vx * 0.18;
          b.vy = Math.abs(b.vy) * WALL_RESTITUTION;
          hitWall = true;
        } else if (b.y > maxC) {
          wallImpactSpeed = Math.max(wallImpactSpeed, Math.abs(b.vy));
          b.y = maxC;
          stepMaxImpact = Math.max(stepMaxImpact, Math.min(1, Math.abs(b.vy) / 22));
          b.angVel += b.vx * 0.18;
          b.vy = -Math.abs(b.vy) * WALL_RESTITUTION;
          hitWall = true;
        }

        // Rare extreme-velocity rim jump (never happens on normal bank shots; only >35 speed straight slams)
        if (detectJumps && hitWall && b.color !== 'striker' && wallImpactSpeed > 35.5) {
          b.pocketed = true;
          b.jumped = true;
          b.vx = 0;
          b.vy = 0;
          b.pocketTargetX = b.x < 500 ? CARROM_PLAY_MIN - 28 : CARROM_PLAY_MAX + 28;
          b.pocketTargetY = b.y < 500 ? CARROM_PLAY_MIN - 28 : CARROM_PLAY_MAX + 28;
          b.sinkFramesLeft = SINK_TOTAL_FRAMES;
          jumpedCoins.push({ id: b.id, color: b.color });
        }
      }

      // Pairwise elastic collisions with tangential spin coupling
      for (let i = 0; i < bodies.length; i++) {
        const a = bodies[i];
        if (a.pocketed) continue;
        for (let j = i + 1; j < bodies.length; j++) {
          const b = bodies[j];
          if (b.pocketed) continue;

          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const minDist = a.radius + b.radius;
          const distSq = dx * dx + dy * dy;
          if (distSq >= minDist * minDist) continue;

          const dist = Math.sqrt(distSq) || 0.001;
          const nx = dx / dist;
          const ny = dy / dist;

          // Separate overlap proportionally by inverse mass
          const invMassA = 1 / a.mass;
          const invMassB = 1 / b.mass;
          const invMassSum = invMassA + invMassB;
          const overlap = minDist - dist;
          a.x -= nx * overlap * (invMassA / invMassSum);
          a.y -= ny * overlap * (invMassA / invMassSum);
          b.x += nx * overlap * (invMassB / invMassSum);
          b.y += ny * overlap * (invMassB / invMassSum);

          const rvx = b.vx - a.vx;
          const rvy = b.vy - a.vy;
          const velAlongNormal = rvx * nx + rvy * ny;
          if (velAlongNormal > 0) continue;

          const impulse = (-(1 + RESTITUTION) * velAlongNormal) / invMassSum;
          a.vx -= impulse * invMassA * nx;
          a.vy -= impulse * invMassA * ny;
          b.vx += impulse * invMassB * nx;
          b.vy += impulse * invMassB * ny;

          // Tangential glide/spin exchange on glancing blows
          const tx = -ny;
          const ty = nx;
          const velAlongTangent = rvx * tx + rvy * ty;
          a.angVel = Math.max(-28, Math.min(28, a.angVel + velAlongTangent * 0.42));
          b.angVel = Math.max(-28, Math.min(28, b.angVel - velAlongTangent * 0.42));

          hitCount++;
          stepMaxImpact = Math.max(stepMaxImpact, Math.min(1, Math.abs(velAlongNormal) / 24));
        }
      }
    }

    // Apply per-frame boric-powder glide friction and angular spin decay
    let moving = false;
    for (const b of bodies) {
      if (b.pocketed) {
        if (b.sinkFramesLeft && b.sinkFramesLeft > 0) moving = true;
        continue;
      }
      b.vx *= FRICTION;
      b.vy *= FRICTION;
      b.angVel *= 0.94;
      const spd = Math.hypot(b.vx, b.vy);
      if (spd <= STOP_SPEED) {
        b.vx = 0;
        b.vy = 0;
        b.angVel = 0;
      } else {
        if (spd < 3.2) {
          const factor = Math.max(0, (spd - LOW_SPEED_DRAG) / spd);
          b.vx *= factor;
          b.vy *= factor;
        }
        moving = true;
      }
    }

    if (recordFrames) snapshotFrame(stepMaxImpact);
    if (!moving) break;
  }

  // Final overlap cleanup pass so resting coins never sit overlapping
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < bodies.length; i++) {
      const a = bodies[i];
      if (a.pocketed || a.color === 'striker') continue;
      for (let j = i + 1; j < bodies.length; j++) {
        const b = bodies[j];
        if (b.pocketed || b.color === 'striker') continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const minDist = a.radius + b.radius;
        const dist = Math.hypot(dx, dy);
        if (dist > 0.001 && dist < minDist) {
          const push = (minDist - dist) * 0.5;
          const nx = dx / dist;
          const ny = dy / dist;
          a.x = Math.max(CARROM_PLAY_MIN + a.radius, Math.min(CARROM_PLAY_MAX - a.radius, a.x - nx * push));
          a.y = Math.max(CARROM_PLAY_MIN + a.radius, Math.min(CARROM_PLAY_MAX - a.radius, a.y - ny * push));
          b.x = Math.max(CARROM_PLAY_MIN + b.radius, Math.min(CARROM_PLAY_MAX - b.radius, b.x + nx * push));
          b.y = Math.max(CARROM_PLAY_MIN + b.radius, Math.min(CARROM_PLAY_MAX - b.radius, b.y + ny * push));
        }
      }
    }
  }

  const finalCoins: CarromCoin[] = bodies
    .filter((b): b is CarromFrameBody & { color: 'white' | 'black' | 'queen' } => b.color !== 'striker')
    .map((b) => ({
      id: b.id,
      color: b.color,
      x: Number(b.x.toFixed(2)),
      y: Number(b.y.toFixed(2)),
      pocketed: b.pocketed,
    }));

  return {
    coins: finalCoins,
    pocketedThisShot,
    jumpedCoins,
    strikerPocketed,
    hitCount,
    frames,
    frameHits,
  };
}

function segmentMinDistSq(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  px: number,
  py: number
): number {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const c1 = wx * vx + wy * vy;
  if (c1 <= 0) return wx * wx + wy * wy;
  const c2 = vx * vx + vy * vy;
  if (c2 <= c1) return (px - bx) ** 2 + (py - by) ** 2;
  const b = c1 / c2;
  const pbx = ax + b * vx;
  const pby = ay + b * vy;
  return (px - pbx) ** 2 + (py - pby) ** 2;
}

export type CarromBotDifficulty = 'easy' | 'medium' | 'hard';

export function computeCarromBotShot(
  coins: CarromCoin[],
  seat: number,
  difficulty: CarromBotDifficulty = 'medium',
  queenPendingSeat: number | null = null,
  assignedColors: ['white' | 'black', 'white' | 'black'] | null = null,
  totalPlayers = 2
): { strikerX: number; vx: number; vy: number } | null {
  const team = seat % 2;
  const assignedColor = assignedColors ? assignedColors[team] : null;

  const targets = coins.filter((c) => {
    if (c.pocketed) return false;
    if (queenPendingSeat === seat) {
      return assignedColor ? c.color === assignedColor : c.color !== 'queen';
    }
    if (!assignedColor) return c.color === 'white' || c.color === 'black' || c.color === 'queen';
    return c.color === assignedColor || c.color === 'queen';
  });

  if (targets.length === 0) return null;

  const strikerXs = [250, 315, 380, 445, 500, 555, 620, 685, 750].filter((x) =>
    isStrikerSpotFree(coins, x, seat, totalPlayers)
  );
  if (strikerXs.length === 0) {
    strikerXs.push(findNearestFreeStrikerX(coins, 500, seat, totalPlayers));
  }

  const candidates: Array<{ strikerX: number; vx: number; vy: number; heuristic: number }> = [];

  for (const target of targets) {
    for (const pocket of CARROM_POCKETS) {
      const pdx = pocket.x - target.x;
      const pdy = pocket.y - target.y;
      const pDist = Math.hypot(pdx, pdy);
      if (pDist < 1) continue;
      const pux = pdx / pDist;
      const puy = pdy / pDist;

      const ghostX = target.x - pux * (CARROM_COIN_RADIUS + CARROM_STRIKER_RADIUS);
      const ghostY = target.y - puy * (CARROM_COIN_RADIUS + CARROM_STRIKER_RADIUS);

      for (const posCoord of strikerXs) {
        const { x: sx, y: sy } = getStrikerCoords(seat, posCoord, totalPlayers);
        const sdx = ghostX - sx;
        const sdy = ghostY - sy;
        const sDist = Math.hypot(sdx, sdy);
        if (sDist < 20) continue;
        const sux = sdx / sDist;
        const suy = sdy / sDist;

        const dot = sux * pux + suy * puy;
        if (dot < 0.25) continue;

        let blockedCount = 0;
        const blockRadiusSq1 = (CARROM_STRIKER_RADIUS + CARROM_COIN_RADIUS - 2) ** 2;
        const blockRadiusSq2 = (CARROM_COIN_RADIUS * 2 - 2) ** 2;
        for (const other of coins) {
          if (other.pocketed || other.id === target.id) continue;
          if (segmentMinDistSq(sx, sy, ghostX, ghostY, other.x, other.y) < blockRadiusSq1) {
            blockedCount += 1;
          }
          if (segmentMinDistSq(target.x, target.y, pocket.x, pocket.y, other.x, other.y) < blockRadiusSq2) {
            blockedCount += 1;
          }
        }

        const queenBonus = target.color === 'queen' ? 14 : 0;
        const heuristic = dot * 100 + queenBonus - pDist * 0.06 - sDist * 0.03 - blockedCount * 95;
        const speed = Math.min(34, Math.max(18, 16 + (sDist + pDist) * 0.018));
        candidates.push({
          strikerX: posCoord,
          vx: sux * speed,
          vy: suy * speed,
          heuristic,
        });
      }
    }
  }

  candidates.sort((a, b) => b.heuristic - a.heuristic);

  // Hard AI simulates the top 8 candidate shots to pick a verified pocketing / foul-free strike
  if (difficulty === 'hard' && candidates.length > 0) {
    let bestReal: { strikerX: number; vx: number; vy: number; evalScore: number } | null = null;
    const pool = candidates.slice(0, 8);
    for (const cand of pool) {
      const sim = simulateCarromShot(
        coins,
        seat,
        { strikerX: cand.strikerX, vx: cand.vx, vy: cand.vy },
        false,
        totalPlayers,
        { detectJumps: false }
      );
      let evalScore = cand.heuristic * 0.15;
      if (sim.strikerPocketed) evalScore -= 240;
      for (const p of sim.pocketedThisShot) {
        if (p.color === 'queen') {
          evalScore += 85;
        } else if (!assignedColor || p.color === assignedColor) {
          evalScore += 120;
        } else {
          evalScore -= 70;
        }
      }
      if (!bestReal || evalScore > bestReal.evalScore) {
        bestReal = { strikerX: cand.strikerX, vx: cand.vx, vy: cand.vy, evalScore };
      }
    }
    if (bestReal) {
      return {
        strikerX: bestReal.strikerX,
        vx: Number(bestReal.vx.toFixed(2)),
        vy: Number(bestReal.vy.toFixed(2)),
      };
    }
  }

  if (candidates.length > 0) {
    const pickIdx =
      difficulty === 'easy'
        ? Math.min(candidates.length - 1, Math.floor(Math.random() * Math.min(4, candidates.length)))
        : 0;
    const chosen = candidates[pickIdx];
    const jitterMax = difficulty === 'easy' ? 0.14 : 0.035;
    const jitter = (Math.random() - 0.5) * jitterMax;
    const cosJ = Math.cos(jitter);
    const sinJ = Math.sin(jitter);
    const speedScale = difficulty === 'easy' ? 0.85 + Math.random() * 0.3 : 1;
    const vx = (chosen.vx * cosJ - chosen.vy * sinJ) * speedScale;
    const vy = (chosen.vx * sinJ + chosen.vy * cosJ) * speedScale;
    return {
      strikerX: chosen.strikerX,
      vx: Number(vx.toFixed(2)),
      vy: Number(vy.toFixed(2)),
    };
  }

  // Fallback break / direct shot toward center cluster
  const fallbackPos = strikerXs[Math.floor(strikerXs.length / 2)] ?? 500;
  const { x: sx, y: sy } = getStrikerCoords(seat, fallbackPos, totalPlayers);
  const t = targets[0];
  const ang = Math.atan2(t.y - sy, t.x - sx) + (difficulty === 'easy' ? (Math.random() - 0.5) * 0.22 : 0);
  const clampedPos = Math.max(CARROM_BASELINE_MIN_X, Math.min(CARROM_BASELINE_MAX_X, fallbackPos));
  return {
    strikerX: clampedPos,
    vx: Number((Math.cos(ang) * 30).toFixed(2)),
    vy: Number((Math.sin(ang) * 30).toFixed(2)),
  };
}
