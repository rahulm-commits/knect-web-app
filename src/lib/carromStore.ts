import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  CARROM_BOARD_THEMES,
  CARROM_STRIKER_SKINS,
  DAILY_REWARD_AMOUNTS,
  getCarromLevelFromXp,
} from './carromCosmetics';
import { db, handleFirestoreError, OperationType } from './firebase';
import type {
  CarromMatchHistoryDoc,
  CarromMatchState,
  CarromProfileDoc,
  CarromVaultDoc,
  PublicProfile,
} from '../types';

function todayDateKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function sanitizeId(raw: string, fallback = 'unknown'): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned.length >= 1 ? cleaned : fallback;
}

export async function ensureCarromAccount(user: PublicProfile): Promise<{
  profile: CarromProfileDoc;
  vault: CarromVaultDoc;
}> {
  const profilePath = `carromProfiles/${user.uid}`;
  const vaultPath = `carromVault/${user.uid}`;

  let profileData: CarromProfileDoc | null = null;
  let vaultData: CarromVaultDoc | null = null;

  try {
    const profSnap = await getDoc(doc(db, 'carromProfiles', user.uid));
    if (profSnap.exists()) {
      profileData = profSnap.data() as CarromProfileDoc;
    } else {
      const initialProfile: CarromProfileDoc = {
        uid: user.uid,
        displayName: (user.displayName || 'Player').slice(0, 60),
        username: (user.username || 'player').slice(0, 32),
        photoUrl: (user.photoUrl || '').slice(0, 350000),
        xp: 0,
        level: 1,
        elo: 1000,
        wins: 0,
        losses: 0,
        matchesPlayed: 0,
        coinsPocketed: 0,
        queensCovered: 0,
        winStreak: 0,
        bestStreak: 0,
        equippedStriker: 'ivory_star',
        equippedBoard: 'classic_birch',
        badges: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(doc(db, 'carromProfiles', user.uid), initialProfile);
      profileData = { ...initialProfile };
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, profilePath);
  }

  try {
    const vaultSnap = await getDoc(doc(db, 'carromVault', user.uid));
    if (vaultSnap.exists()) {
      vaultData = vaultSnap.data() as CarromVaultDoc;
    } else {
      const initialVault: CarromVaultDoc = {
        uid: user.uid,
        virtualCoins: 250,
        unlockedStrikers: ['ivory_star'],
        unlockedBoards: ['classic_birch'],
        lastDailyClaimDate: '',
        dailyStreak: 0,
        blockedUids: [],
        soundEnabled: true,
        vibrationEnabled: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(doc(db, 'carromVault', user.uid), initialVault);
      vaultData = { ...initialVault };
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, vaultPath);
  }

  return { profile: profileData!, vault: vaultData! };
}

export async function claimDailyCarromReward(
  uid: string,
  vault: CarromVaultDoc
): Promise<{ vault: CarromVaultDoc; rewardCoins: number } | null> {
  const today = todayDateKey();
  if (vault.lastDailyClaimDate === today) return null;

  const nextStreak = vault.dailyStreak + 1;
  const rewardCoins =
    DAILY_REWARD_AMOUNTS[(nextStreak - 1) % DAILY_REWARD_AMOUNTS.length];
  const nextCoins = Math.min(5000000, vault.virtualCoins + rewardCoins);

  try {
    await updateDoc(doc(db, 'carromVault', uid), {
      virtualCoins: nextCoins,
      lastDailyClaimDate: today,
      dailyStreak: Math.min(3650, nextStreak),
      updatedAt: serverTimestamp(),
    });
    return {
      rewardCoins,
      vault: {
        ...vault,
        virtualCoins: nextCoins,
        lastDailyClaimDate: today,
        dailyStreak: Math.min(3650, nextStreak),
      },
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `carromVault/${uid}`);
  }
}

export async function buyCarromCosmetic(
  uid: string,
  kind: 'striker' | 'board',
  itemId: string,
  vault: CarromVaultDoc,
  profile: CarromProfileDoc
): Promise<{ vault: CarromVaultDoc; profile: CarromProfileDoc }> {
  const catalog = kind === 'striker' ? CARROM_STRIKER_SKINS : CARROM_BOARD_THEMES;
  const item = catalog.find((c) => c.id === itemId);
  if (!item) throw new Error('Cosmetic item not found');

  const alreadyOwned =
    kind === 'striker'
      ? vault.unlockedStrikers.includes(itemId)
      : vault.unlockedBoards.includes(itemId);

  if (alreadyOwned) {
    return equipCarromCosmetic(uid, kind, itemId, vault, profile);
  }

  if (vault.virtualCoins < item.price) {
    throw new Error(`Need ${item.price} Carrom Coins to unlock ${item.name}`);
  }

  const nextCoins = vault.virtualCoins - item.price;
  const nextStrikers =
    kind === 'striker'
      ? Array.from(new Set([...vault.unlockedStrikers, itemId])).slice(0, 20)
      : vault.unlockedStrikers;
  const nextBoards =
    kind === 'board'
      ? Array.from(new Set([...vault.unlockedBoards, itemId])).slice(0, 20)
      : vault.unlockedBoards;

  try {
    await updateDoc(doc(db, 'carromVault', uid), {
      virtualCoins: nextCoins,
      unlockedStrikers: nextStrikers,
      unlockedBoards: nextBoards,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `carromVault/${uid}`);
  }

  const nextBadges = Array.from(new Set([...profile.badges, 'fashionista'])).slice(0, 16);
  const nextProfile: CarromProfileDoc = {
    ...profile,
    equippedStriker: kind === 'striker' ? itemId : profile.equippedStriker,
    equippedBoard: kind === 'board' ? itemId : profile.equippedBoard,
    badges: nextBadges,
  };

  try {
    await updateDoc(doc(db, 'carromProfiles', uid), {
      equippedStriker: nextProfile.equippedStriker,
      equippedBoard: nextProfile.equippedBoard,
      badges: nextBadges,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `carromProfiles/${uid}`);
  }

  return {
    vault: {
      ...vault,
      virtualCoins: nextCoins,
      unlockedStrikers: nextStrikers,
      unlockedBoards: nextBoards,
    },
    profile: nextProfile,
  };
}

export async function equipCarromCosmetic(
  uid: string,
  kind: 'striker' | 'board',
  itemId: string,
  vault: CarromVaultDoc,
  profile: CarromProfileDoc
): Promise<{ vault: CarromVaultDoc; profile: CarromProfileDoc }> {
  const nextProfile: CarromProfileDoc = {
    ...profile,
    equippedStriker: kind === 'striker' ? itemId : profile.equippedStriker,
    equippedBoard: kind === 'board' ? itemId : profile.equippedBoard,
  };
  try {
    await updateDoc(doc(db, 'carromProfiles', uid), {
      equippedStriker: nextProfile.equippedStriker,
      equippedBoard: nextProfile.equippedBoard,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `carromProfiles/${uid}`);
  }
  return { vault, profile: nextProfile };
}

export async function saveCarromPreferences(
  uid: string,
  patch: { soundEnabled?: boolean; vibrationEnabled?: boolean },
  vault: CarromVaultDoc
): Promise<CarromVaultDoc> {
  const next: CarromVaultDoc = {
    ...vault,
    soundEnabled: patch.soundEnabled ?? vault.soundEnabled,
    vibrationEnabled: patch.vibrationEnabled ?? vault.vibrationEnabled,
  };
  try {
    await updateDoc(doc(db, 'carromVault', uid), {
      soundEnabled: next.soundEnabled,
      vibrationEnabled: next.vibrationEnabled,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `carromVault/${uid}`);
  }
  return next;
}

export async function recordCarromMatchOutcome(
  uid: string,
  match: CarromMatchState,
  currentProfile: CarromProfileDoc,
  currentVault: CarromVaultDoc
): Promise<{
  profile: CarromProfileDoc;
  vault: CarromVaultDoc;
  coinsEarned: number;
  xpEarned: number;
}> {
  const myPlayer = match.players.find((p) => p.uid === uid);
  if (!myPlayer) {
    return { profile: currentProfile, vault: currentVault, coinsEarned: 0, xpEarned: 0 };
  }

  const didWin = match.winnerTeam === myPlayer.team;
  const myTeamPocketed = match.pocketedCounts[myPlayer.team] ?? 0;
  const coveredQueen = match.queenOwner === myPlayer.team ? 1 : 0;
  const isPractice = match.mode === 'practice';

  const xpEarned = didWin ? (isPractice ? 45 : 95) : isPractice ? 18 : 35;
  const coinsEarned = didWin ? (isPractice ? 40 : 100) : isPractice ? 15 : 25;
  const eloDelta = isPractice ? 0 : didWin ? 24 : -14;

  const nextXp = Math.min(10000000, currentProfile.xp + xpEarned);
  const { level } = getCarromLevelFromXp(nextXp);
  const nextElo = Math.max(100, Math.min(5000, currentProfile.elo + eloDelta));
  const nextWins = currentProfile.wins + (didWin ? 1 : 0);
  const nextLosses = currentProfile.losses + (didWin ? 0 : 1);
  const nextMatches = currentProfile.matchesPlayed + 1;
  const nextCoinsPocketed = currentProfile.coinsPocketed + myTeamPocketed;
  const nextQueens = currentProfile.queensCovered + coveredQueen;
  const nextWinStreak = didWin ? currentProfile.winStreak + 1 : 0;
  const nextBestStreak = Math.max(currentProfile.bestStreak, nextWinStreak);

  const badgeSet = new Set(currentProfile.badges);
  if (nextWins >= 1) badgeSet.add('first_win');
  if (nextQueens >= 3) badgeSet.add('queen_slayer');
  if (nextBestStreak >= 3) badgeSet.add('streak_3');
  if (nextCoinsPocketed >= 50) badgeSet.add('collector_50');
  if (nextMatches >= 10) badgeSet.add('veteran_10');
  const nextBadges = Array.from(badgeSet).slice(0, 16);

  const nextProfile: CarromProfileDoc = {
    ...currentProfile,
    xp: nextXp,
    level,
    elo: nextElo,
    wins: nextWins,
    losses: nextLosses,
    matchesPlayed: nextMatches,
    coinsPocketed: nextCoinsPocketed,
    queensCovered: nextQueens,
    winStreak: nextWinStreak,
    bestStreak: nextBestStreak,
    badges: nextBadges,
  };

  const nextVirtualCoins = Math.min(5000000, currentVault.virtualCoins + coinsEarned);
  const nextVault: CarromVaultDoc = {
    ...currentVault,
    virtualCoins: nextVirtualCoins,
  };

  try {
    await updateDoc(doc(db, 'carromProfiles', uid), {
      xp: nextProfile.xp,
      level: nextProfile.level,
      elo: nextProfile.elo,
      wins: nextProfile.wins,
      losses: nextProfile.losses,
      matchesPlayed: nextProfile.matchesPlayed,
      coinsPocketed: nextProfile.coinsPocketed,
      queensCovered: nextProfile.queensCovered,
      winStreak: nextProfile.winStreak,
      bestStreak: nextProfile.bestStreak,
      badges: nextProfile.badges,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `carromProfiles/${uid}`);
  }

  try {
    await updateDoc(doc(db, 'carromVault', uid), {
      virtualCoins: nextVirtualCoins,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `carromVault/${uid}`);
  }

  // Write immutable match log entry scoped per participant-match doc
  const safeMatchDocId = sanitizeId(`${match.matchId}_${uid}`);
  const durationSec =
    match.startedAt && match.endedAt
      ? Math.max(0, Math.min(86400, Math.round((match.endedAt - match.startedAt) / 1000)))
      : 0;
  const participantUids = Array.from(
    new Set([uid, ...match.players.map((p) => sanitizeId(p.uid))])
  ).slice(0, 4);

  try {
    const existingLog = await getDoc(doc(db, 'carromMatches', safeMatchDocId));
    if (!existingLog.exists()) {
      await setDoc(doc(db, 'carromMatches', safeMatchDocId), {
        matchId: safeMatchDocId,
        mode: match.mode,
        ruleset: match.ruleset,
        participantUids,
        winnerUid: sanitizeId(match.winnerUid || uid),
        winnerName: (match.winnerName || 'Winner').slice(0, 120),
        shotsCount: Math.min(1000, match.shotHistory.length),
        durationSec,
        summary: (match.lastEvent || 'Carrom match completed').slice(0, 240),
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `carromMatches/${safeMatchDocId}`);
  }

  return { profile: nextProfile, vault: nextVault, coinsEarned, xpEarned };
}

export async function fetchCarromLeaderboard(maxRows = 25): Promise<CarromProfileDoc[]> {
  try {
    const q = query(
      collection(db, 'carromProfiles'),
      orderBy('elo', 'desc'),
      limit(maxRows)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as CarromProfileDoc);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'carromProfiles');
  }
}

export async function fetchCarromMatchHistory(uid: string): Promise<CarromMatchHistoryDoc[]> {
  try {
    const q = query(
      collection(db, 'carromMatches'),
      where('participantUids', 'array-contains', uid),
      orderBy('createdAt', 'desc'),
      limit(20)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as CarromMatchHistoryDoc),
    }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'carromMatches');
  }
}

export async function toggleBlockCarromUser(
  uid: string,
  targetUid: string,
  vault: CarromVaultDoc
): Promise<CarromVaultDoc> {
  const alreadyBlocked = vault.blockedUids.includes(targetUid);
  const nextBlocked = alreadyBlocked
    ? vault.blockedUids.filter((id) => id !== targetUid)
    : Array.from(new Set([...vault.blockedUids, targetUid])).slice(0, 200);

  try {
    await updateDoc(doc(db, 'carromVault', uid), {
      blockedUids: nextBlocked,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `carromVault/${uid}`);
  }
  return { ...vault, blockedUids: nextBlocked };
}

export async function submitCarromReport(
  reporterUid: string,
  targetUid: string,
  matchId: string,
  reason: string
): Promise<void> {
  const reportId = sanitizeId(`rep_${Date.now()}_${reporterUid.slice(0, 12)}`);
  const cleanReason = reason.trim().slice(0, 240) || 'Unsportsmanlike conduct';
  try {
    await setDoc(doc(db, 'carromReports', reportId), {
      reporterUid: sanitizeId(reporterUid),
      targetUid: sanitizeId(targetUid),
      matchId: sanitizeId(matchId),
      reason: cleanReason.length >= 2 ? cleanReason : 'Conduct report',
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `carromReports/${reportId}`);
  }
}
