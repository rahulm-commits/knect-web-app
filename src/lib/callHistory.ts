const activatedOverlayIds = new Set<string>();
let navTrapActivated = false;
let programmaticBackPending = 0;
let exitingApp = false;

interface KnectHistoryState {
  knectBase?: boolean;
  knectNav?: boolean;
  knectOverlayKind?: 'call' | 'live';
  knectOverlayId?: string;
  knectDepth?: number;
}

function isUserActivated(): boolean {
  if (typeof navigator === 'undefined') return false;
  return Boolean(
    (navigator as Navigator & { userActivation?: { isActive?: boolean } }).userActivation?.isActive
  );
}

function getBaseUrlWithoutHash(): string {
  return window.location.pathname + window.location.search;
}

export function isExitingApp(): boolean {
  return exitingApp;
}

export function cancelAppExit(): void {
  exitingApp = false;
  ensureAppBackTrap(true);
}

export function exitAppHistory(onStillOpen?: () => void): void {
  if (typeof window === 'undefined') return;
  exitingApp = true;
  const st = window.history.state as KnectHistoryState | null;
  const curDepth = typeof st?.knectDepth === 'number' && st.knectDepth >= 0 ? st.knectDepth : 1;
  const hasPriorEntry = window.history.length > curDepth + 1;

  if (hasPriorEntry) {
    window.history.go(-(curDepth + 1));
  } else if (curDepth > 0) {
    window.history.go(-curDepth);
  }

  try {
    window.close();
  } catch {
    // Ignore browser close restrictions on user-opened tabs
  }

  if (onStillOpen) {
    setTimeout(() => {
      if (
        exitingApp &&
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible'
      ) {
        onStillOpen();
      }
    }, 280);
  }
}

export function isOverlayHistoryActive(id: string): boolean {
  if (typeof window === 'undefined') return false;
  const st = window.history.state as KnectHistoryState | null;
  return st?.knectOverlayId === id;
}

export function hasAnyOverlayHistoryActive(): boolean {
  if (typeof window === 'undefined') return false;
  const st = window.history.state as KnectHistoryState | null;
  return Boolean(st?.knectOverlayId);
}

export function initAppBackGuard(): void {
  if (typeof window === 'undefined' || exitingApp) return;
  const st = window.history.state as KnectHistoryState | null;

  if (st?.knectOverlayId || st?.knectNav) return;

  const baseUrl = getBaseUrlWithoutHash();
  window.history.replaceState({ knectBase: true, knectDepth: 0 }, '', baseUrl);
  window.history.pushState({ knectNav: true, knectDepth: 1 }, '', baseUrl);
  navTrapActivated = isUserActivated();
}

export function ensureAppBackTrap(forcePush = false): void {
  if (typeof window === 'undefined' || exitingApp) return;
  const st = window.history.state as KnectHistoryState | null;
  const curDepth = typeof st?.knectDepth === 'number' && st.knectDepth >= 0 ? st.knectDepth : 0;
  const activated = isUserActivated();

  if (st?.knectOverlayId && st.knectOverlayKind) {
    if (activated && !activatedOverlayIds.has(st.knectOverlayId)) {
      const hash = st.knectOverlayKind === 'call' ? '#call' : '#live';
      window.history.replaceState(
        { knectNav: true, knectDepth: curDepth },
        '',
        getBaseUrlWithoutHash()
      );
      window.history.pushState(
        {
          knectOverlayKind: st.knectOverlayKind,
          knectOverlayId: st.knectOverlayId,
          knectDepth: curDepth + 1,
        },
        '',
        hash
      );
      activatedOverlayIds.add(st.knectOverlayId);
      navTrapActivated = true;
    }
    return;
  }

  const baseUrl = getBaseUrlWithoutHash();

  if (st?.knectNav) {
    if (!forcePush && (!activated || navTrapActivated)) return;
    window.history.replaceState({ knectBase: true, knectDepth: curDepth }, '', baseUrl);
    window.history.pushState({ knectNav: true, knectDepth: curDepth + 1 }, '', baseUrl);
    navTrapActivated = activated;
    return;
  }

  if (st?.knectBase) {
    window.history.pushState({ knectNav: true, knectDepth: curDepth + 1 }, '', baseUrl);
    navTrapActivated = activated;
    return;
  }

  window.history.replaceState({ knectBase: true, knectDepth: 0 }, '', baseUrl);
  window.history.pushState({ knectNav: true, knectDepth: 1 }, '', baseUrl);
  navTrapActivated = activated;
}

export function pushOverlayHistory(kind: 'call' | 'live', id: string): void {
  if (typeof window === 'undefined' || exitingApp) return;
  const hash = kind === 'call' ? '#call' : '#live';
  const activated = isUserActivated();

  if (isOverlayHistoryActive(id)) {
    if (activated && !activatedOverlayIds.has(id)) {
      const st = window.history.state as KnectHistoryState | null;
      const curDepth = typeof st?.knectDepth === 'number' ? st.knectDepth : 1;
      window.history.replaceState(
        { knectNav: true, knectDepth: curDepth },
        '',
        getBaseUrlWithoutHash()
      );
      window.history.pushState(
        { knectOverlayKind: kind, knectOverlayId: id, knectDepth: curDepth + 1 },
        '',
        hash
      );
      activatedOverlayIds.add(id);
    }
    return;
  }

  let st = window.history.state as KnectHistoryState | null;
  if (!st?.knectNav) {
    ensureAppBackTrap();
    st = window.history.state as KnectHistoryState | null;
  }

  const curDepth = typeof st?.knectDepth === 'number' ? st.knectDepth : 1;
  window.history.pushState(
    { knectOverlayKind: kind, knectOverlayId: id, knectDepth: curDepth + 1 },
    '',
    hash
  );
  if (activated) {
    activatedOverlayIds.add(id);
  }
}

export function adoptOverlayHistory(kind: 'call' | 'live', pendingId: string, finalId: string): void {
  if (typeof window === 'undefined' || exitingApp) return;
  const hash = kind === 'call' ? '#call' : '#live';
  const st = window.history.state as KnectHistoryState | null;
  if (st?.knectOverlayId === pendingId) {
    window.history.replaceState(
      { knectOverlayKind: kind, knectOverlayId: finalId, knectDepth: st.knectDepth ?? 2 },
      '',
      hash
    );
    if (activatedOverlayIds.has(pendingId)) {
      activatedOverlayIds.delete(pendingId);
      activatedOverlayIds.add(finalId);
    }
    return;
  }
  pushOverlayHistory(kind, finalId);
}

export function ensureOverlayHistoryActivated(kind: 'call' | 'live', id: string): void {
  if (typeof window === 'undefined' || exitingApp) return;
  if (!isUserActivated() || activatedOverlayIds.has(id)) return;

  const hash = kind === 'call' ? '#call' : '#live';
  let st = window.history.state as KnectHistoryState | null;
  if (isOverlayHistoryActive(id)) {
    const curDepth = typeof st?.knectDepth === 'number' ? st.knectDepth : 1;
    window.history.replaceState(
      { knectNav: true, knectDepth: curDepth },
      '',
      getBaseUrlWithoutHash()
    );
  } else {
    ensureAppBackTrap();
    st = window.history.state as KnectHistoryState | null;
  }
  const curDepth = typeof st?.knectDepth === 'number' ? st.knectDepth : 1;
  window.history.pushState(
    { knectOverlayKind: kind, knectOverlayId: id, knectDepth: curDepth + 1 },
    '',
    hash
  );
  activatedOverlayIds.add(id);
  navTrapActivated = true;
}

export function consumeProgrammaticBack(): boolean {
  if (programmaticBackPending > 0) {
    programmaticBackPending -= 1;
    return true;
  }
  return false;
}

export function popOverlayHistoryIfActive(id: string): void {
  if (typeof window === 'undefined' || exitingApp) return;
  activatedOverlayIds.delete(id);
  if (isOverlayHistoryActive(id)) {
    programmaticBackPending += 1;
    setTimeout(() => {
      if (programmaticBackPending > 0) programmaticBackPending -= 1;
    }, 600);
    window.history.back();
  }
}

export function clearOverlayHistoryOnUnmount(id: string): void {
  if (typeof window === 'undefined' || exitingApp) return;
  activatedOverlayIds.delete(id);
  if (isOverlayHistoryActive(id)) {
    const st = window.history.state as KnectHistoryState | null;
    window.history.replaceState(
      { knectNav: true, knectDepth: st?.knectDepth ?? 1 },
      '',
      getBaseUrlWithoutHash()
    );
  }
}
