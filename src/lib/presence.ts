import { PublicProfile } from '../types';

export function getTimestampMs(ts: unknown): number | null {
  if (!ts) return null;
  if (typeof ts === 'number' && Number.isFinite(ts) && ts > 0) {
    return ts < 1e12 ? ts * 1000 : ts;
  }
  if (ts instanceof Date) {
    const ms = ts.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof ts === 'object') {
    const typed = ts as { toMillis?: () => number; seconds?: number };
    if (typeof typed.toMillis === 'function') {
      const ms = typed.toMillis();
      return Number.isFinite(ms) ? ms : null;
    }
    if (typeof typed.seconds === 'number' && Number.isFinite(typed.seconds)) {
      return typed.seconds * 1000;
    }
  }
  return null;
}

export function resolveLastSeenMs(
  uid: string,
  lastSeenByUid?: Record<string, number>,
  profile?: PublicProfile | null,
  extraActivityMs?: number | null
): number | null {
  const candidates: number[] = [];
  const wsMs =
    lastSeenByUid && typeof lastSeenByUid[uid] === 'number'
      ? getTimestampMs(lastSeenByUid[uid])
      : null;
  if (wsMs) candidates.push(wsMs);

  if (!profile?.isStarter) {
    const profileLastSeenMs = getTimestampMs(profile?.lastSeenAt);
    const profileUpdatedMs = getTimestampMs(profile?.updatedAt);
    if (profileLastSeenMs) candidates.push(profileLastSeenMs);
    if (profileUpdatedMs) candidates.push(profileUpdatedMs);
    const extraMs = getTimestampMs(extraActivityMs);
    if (extraMs) candidates.push(extraMs);
  }

  if (candidates.length === 0) return null;
  return Math.max(...candidates);
}

export function formatCompactLastSeen(
  lastSeenMs: number | null | undefined,
  nowMs = Date.now()
): string | null {
  if (!lastSeenMs || !Number.isFinite(lastSeenMs)) return null;
  const diffMin = Math.max(1, Math.floor((nowMs - lastSeenMs) / 60000));
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 30) return `${diffDays}d`;
  return `${Math.floor(diffDays / 30)}mo`;
}
