import {
  CARROM_BASELINE_MAX_X,
  CARROM_BASELINE_MIN_X,
  CARROM_MAX_SHOT_SPEED,
  computeCarromBotShot,
  createInitialCarromCoins,
  findCenterFreePosition,
  findNearestFreeStrikerX,
  simulateCarromShot,
  type CarromCoin,
} from '../src/lib/carromPhysics.ts';
import type {
  AdminCarromTableSnapshot,
  AdminFeedEvent,
  CarromArenaPlayer,
  CarromDifficulty,
  CarromInvite,
  CarromMatchState,
  CarromMode,
  CarromRuleset,
  CarromShotRecord,
  CarromSpectator,
  CarromTableSummary,
  RoomChatMessage,
} from '../src/types.ts';

export interface CarromUserIdentity {
  uid: string;
  displayName: string;
  username: string;
  photoUrl: string;
  mmr?: number;
  strikerId?: string;
  boardId?: string;
}

interface InternalMatch {
  state: CarromMatchState;
  shotLockUntil: number;
  consecutiveTimeouts: Record<string, number>;
  botTimer: ReturnType<typeof setTimeout> | null;
  disconnectTimers: Map<string, ReturnType<typeof setTimeout>>;
}

interface QueueEntry {
  user: CarromUserIdentity;
  ruleset: CarromRuleset;
  maxPlayers: 2 | 4;
  enqueuedAt: number;
}

export interface CarromArenaTransport {
  sendToUser: (uid: string, payload: unknown) => void;
  broadcastAll: (payload: unknown) => void;
  onActivity?: (event: AdminFeedEvent) => void;
}

const BOT_POOL = [
  { name: 'Aarav', photo: 'https://api.dicebear.com/9.x/avataaars/svg?seed=AaravCarrom' },
  { name: 'Zara', photo: 'https://api.dicebear.com/9.x/avataaars/svg?seed=ZaraCarrom' },
  { name: 'Kabir', photo: 'https://api.dicebear.com/9.x/avataaars/svg?seed=KabirCarrom' },
  { name: 'Maya', photo: 'https://api.dicebear.com/9.x/avataaars/svg?seed=MayaCarrom' },
];

const TURN_DURATION_SEC = 28;
const DISCONNECT_GRACE_MS = 30000;

export class CarromArenaManager {
  private matches = new Map<string, InternalMatch>();
  private codeToMatchId = new Map<string, string>();
  private userActiveMatch = new Map<string, string>();
  private userSpectatingMatch = new Map<string, string>();
  private queue: QueueEntry[] = [];
  private ticker: ReturnType<typeof setInterval> | null = null;
  private transport: CarromArenaTransport;

  constructor(transport: CarromArenaTransport, startTicker = true) {
    this.transport = transport;
    if (startTicker) {
      this.ticker = setInterval(() => this.tick(), 1000);
    }
  }

  destroy() {
    if (this.ticker) {
      clearInterval(this.ticker);
      this.ticker = null;
    }
    for (const m of this.matches.values()) {
      if (m.botTimer) clearTimeout(m.botTimer);
      for (const t of m.disconnectTimers.values()) clearTimeout(t);
    }
  }

  private generateCode(): string {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    for (let attempt = 0; attempt < 25; attempt++) {
      let code = '';
      for (let i = 0; i < 6; i++) {
        code += chars[Math.floor(Math.random() * chars.length)];
      }
      if (!this.codeToMatchId.has(code)) return code;
    }
    return Math.random().toString(36).slice(2, 8).toUpperCase();
  }

  private makeBotPlayer(seat: number, usedNames: Set<string>): CarromArenaPlayer {
    const candidate =
      BOT_POOL.find((b) => !usedNames.has(b.name)) ||
      BOT_POOL[seat % BOT_POOL.length];
    usedNames.add(candidate.name);
    return {
      uid: `bot_carrom_${seat}_${Math.random().toString(36).slice(2, 6)}`,
      displayName: `${candidate.name} (Bot)`,
      username: candidate.name.toLowerCase(),
      photoUrl: candidate.photo,
      isBot: true,
      seat,
      team: (seat % 2) as 0 | 1,
      ready: true,
      online: true,
      mmr: 1050,
      strikerId: 'ivory_star',
      boardId: 'classic_birch',
    };
  }

  private broadcastMatch(match: InternalMatch) {
    const recipients = new Set<string>();
    for (const p of match.state.players) {
      if (!p.isBot) recipients.add(p.uid);
    }
    for (const s of match.state.spectators) {
      recipients.add(s.uid);
    }
    const payload = { type: 'carrom:state', match: match.state };
    for (const uid of recipients) {
      this.transport.sendToUser(uid, payload);
    }
  }

  public getPublicTables(): CarromTableSummary[] {
    const list: CarromTableSummary[] = [];
    for (const m of this.matches.values()) {
      if (m.state.mode === 'private' && m.state.status === 'lobby') continue;
      if (m.state.status === 'finished') continue;
      const host = m.state.players.find((p) => p.uid === m.state.hostUid) || m.state.players[0];
      list.push({
        matchId: m.state.matchId,
        code: m.state.code,
        mode: m.state.mode,
        ruleset: m.state.ruleset,
        status: m.state.status,
        maxPlayers: m.state.maxPlayers,
        playerCount: m.state.players.length,
        spectatorCount: m.state.spectators.length,
        hostName: host?.displayName || 'Player',
        players: m.state.players.map((p) => ({
          displayName: p.displayName,
          photoUrl: p.photoUrl,
          isBot: p.isBot,
        })),
      });
    }
    return list;
  }

  public broadcastTables() {
    this.transport.broadcastAll({ type: 'carrom:tables', tables: this.getPublicTables() });
  }

  public getAdminSnapshot(): { matches: AdminCarromTableSnapshot[]; queueCount: number } {
    const matches: AdminCarromTableSnapshot[] = [];
    for (const m of this.matches.values()) {
      const s = m.state;
      matches.push({
        matchId: s.matchId,
        code: s.code,
        hostUid: s.hostUid,
        mode: s.mode,
        ruleset: s.ruleset,
        status: s.status,
        maxPlayers: s.maxPlayers,
        players: s.players,
        spectators: s.spectators,
        pocketedCounts: s.pocketedCounts,
        lastEvent: s.lastEvent,
        chat: s.chat,
        shotsCount: s.shotHistory.length,
        startedAt: s.startedAt,
      });
    }
    return { matches, queueCount: this.queue.length };
  }

  public adminPostNotice(matchId: string, text: string): boolean {
    const m = this.matches.get(matchId);
    if (!m) return false;
    const clean = text.trim().slice(0, 240);
    if (!clean) return false;
    const msg: RoomChatMessage = {
      id: `mod_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      uid: 'moderator',
      displayName: 'Moderator Notice',
      photoUrl: '',
      text: clean,
      createdAt: Date.now(),
    };
    m.state.chat = [...m.state.chat.slice(-49), msg];
    m.state.lastEvent = `Moderator: ${clean}`;
    m.state.lastNoticeKind = 'foul';
    this.broadcastMatch(m);
    this.transport.onActivity?.({
      id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      kind: 'moderation',
      channelId: matchId,
      channelTitle: `Carrom ${m.state.code}`,
      uid: 'moderator',
      displayName: 'Moderator',
      text: clean,
      createdAt: Date.now(),
    });
    return true;
  }

  public adminCloseMatch(matchId: string, reason = 'Closed by moderator'): boolean {
    const m = this.matches.get(matchId);
    if (!m) return false;
    if (m.botTimer) {
      clearTimeout(m.botTimer);
      m.botTimer = null;
    }
    for (const t of m.disconnectTimers.values()) clearTimeout(t);
    m.disconnectTimers.clear();

    const notifyUids = new Set<string>();
    for (const p of m.state.players) {
      if (!p.isBot) {
        notifyUids.add(p.uid);
        this.userActiveMatch.delete(p.uid);
      }
    }
    for (const s of m.state.spectators) {
      notifyUids.add(s.uid);
      this.userSpectatingMatch.delete(s.uid);
    }

    const code = m.state.code;
    this.codeToMatchId.delete(code);
    this.matches.delete(matchId);

    for (const uid of notifyUids) {
      this.transport.sendToUser(uid, { type: 'carrom:state', match: null });
      this.transport.sendToUser(uid, { type: 'carrom:error', error: reason });
    }
    this.broadcastTables();
    this.transport.onActivity?.({
      id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      kind: 'moderation',
      channelId: matchId,
      channelTitle: `Carrom ${code}`,
      uid: 'moderator',
      displayName: 'Moderator',
      text: `Closed Carrom table (${reason})`,
      createdAt: Date.now(),
    });
    return true;
  }

  public adminKickUser(uid: string, reason = 'Removed by moderator'): boolean {
    this.leaveQueue(uid, true);
    const hadActive = this.userActiveMatch.has(uid) || this.userSpectatingMatch.has(uid);
    if (!hadActive) return false;
    this.leaveMatch(uid);
    this.transport.sendToUser(uid, { type: 'carrom:state', match: null });
    this.transport.sendToUser(uid, { type: 'carrom:error', error: reason });
    return true;
  }

  public getMatchForUser(uid: string): CarromMatchState | null {
    const activeId = this.userActiveMatch.get(uid) || this.userSpectatingMatch.get(uid);
    if (!activeId) return null;
    return this.matches.get(activeId)?.state || null;
  }

  public handleUserConnected(uid: string) {
    const matchId = this.userActiveMatch.get(uid);
    if (matchId) {
      const m = this.matches.get(matchId);
      if (m) {
        const timer = m.disconnectTimers.get(uid);
        if (timer) {
          clearTimeout(timer);
          m.disconnectTimers.delete(uid);
        }
        const player = m.state.players.find((p) => p.uid === uid);
        if (player) {
          player.online = true;
          m.state.lastEvent = `${player.displayName} reconnected`;
          m.state.lastNoticeKind = 'normal';
        }
        this.broadcastMatch(m);
      }
    }
    const specId = this.userSpectatingMatch.get(uid);
    if (specId) {
      const m = this.matches.get(specId);
      if (m) {
        this.transport.sendToUser(uid, { type: 'carrom:state', match: m.state });
      }
    }
    this.transport.sendToUser(uid, { type: 'carrom:tables', tables: this.getPublicTables() });
  }

  public handleUserDisconnected(uid: string) {
    this.leaveQueue(uid, true);

    const specId = this.userSpectatingMatch.get(uid);
    if (specId) {
      this.leaveMatch(uid);
    }

    const matchId = this.userActiveMatch.get(uid);
    if (!matchId) return;
    const m = this.matches.get(matchId);
    if (!m) return;

    const player = m.state.players.find((p) => p.uid === uid);
    if (!player) return;

    player.online = false;
    m.state.lastEvent = `${player.displayName} connection interrupted (30s to reconnect)...`;
    m.state.lastNoticeKind = 'normal';
    this.broadcastMatch(m);

    if (m.disconnectTimers.has(uid)) {
      clearTimeout(m.disconnectTimers.get(uid)!);
    }
    const timer = setTimeout(() => {
      m.disconnectTimers.delete(uid);
      if (!this.matches.has(matchId)) return;
      const target = m.state.players.find((p) => p.uid === uid);
      if (!target || target.online) return;

      if (m.state.status === 'lobby') {
        this.leaveMatch(uid);
        return;
      }

      if (m.state.status === 'playing') {
        // Opponent wins if disconnected beyond grace period
        const winTeam = (target.team === 0 ? 1 : 0) as 0 | 1;
        this.finishMatch(
          m,
          winTeam,
          `${target.displayName} disconnected — opponent wins by forfeit!`
        );
      }
    }, DISCONNECT_GRACE_MS);

    m.disconnectTimers.set(uid, timer);
  }

  private createMatchInternal(opts: {
    mode: CarromMode;
    ruleset: CarromRuleset;
    difficulty: CarromDifficulty;
    maxPlayers: 2 | 4;
    host: CarromUserIdentity;
    initialPlayers: CarromUserIdentity[];
    autoStart: boolean;
    fillBots?: boolean;
  }): InternalMatch {
    const matchId = `crm_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const code = this.generateCode();
    const players: CarromArenaPlayer[] = [];
    const usedNames = new Set<string>();

    opts.initialPlayers.slice(0, opts.maxPlayers).forEach((u, idx) => {
      usedNames.add(u.displayName);
      this.leaveMatch(u.uid);
      players.push({
        uid: u.uid,
        displayName: u.displayName,
        username: u.username,
        photoUrl: u.photoUrl,
        isBot: false,
        seat: idx,
        team: (idx % 2) as 0 | 1,
        ready: opts.autoStart || u.uid === opts.host.uid,
        online: true,
        mmr: u.mmr ?? 1000,
        strikerId: u.strikerId || 'ivory_star',
        boardId: u.boardId || 'classic_birch',
      });
    });

    if (opts.fillBots) {
      while (players.length < opts.maxPlayers) {
        players.push(this.makeBotPlayer(players.length, usedNames));
      }
    }

    const coins = createInitialCarromCoins();
    const turnSec = opts.mode === 'practice' ? 0 : TURN_DURATION_SEC;

    const state: CarromMatchState = {
      matchId,
      code,
      hostUid: opts.host.uid,
      mode: opts.mode,
      ruleset: opts.ruleset,
      difficulty: opts.difficulty,
      maxPlayers: opts.maxPlayers,
      status: opts.autoStart ? 'playing' : 'lobby',
      players,
      spectators: [],
      turnIndex: 0,
      turnDeadlineAt: opts.autoStart && turnSec > 0 ? Date.now() + turnSec * 1000 : null,
      turnDurationSec: turnSec,
      coins,
      preShotCoins: null,
      assignedColors: null,
      pocketedCounts: [0, 0],
      dueCoins: [0, 0],
      queenOwner: null,
      queenPendingSeat: null,
      strikerX: 500,
      lastShot: null,
      shotHistory: [],
      chat: [],
      rematchVotes: [],
      winnerTeam: null,
      winnerUid: null,
      winnerName: null,
      pointsAwarded: [0, 0],
      lastEvent: opts.autoStart
        ? `${players[0]?.displayName || 'Player'} breaks — first pocket assigns colors!`
        : `Room ${code} created · Waiting for players`,
      lastNoticeKind: 'normal',
      startedAt: opts.autoStart ? Date.now() : null,
      endedAt: null,
    };

    const internal: InternalMatch = {
      state,
      shotLockUntil: 0,
      consecutiveTimeouts: {},
      botTimer: null,
      disconnectTimers: new Map(),
    };

    this.matches.set(matchId, internal);
    this.codeToMatchId.set(code, matchId);
    for (const p of players) {
      if (!p.isBot) this.userActiveMatch.set(p.uid, matchId);
    }

    this.broadcastMatch(internal);
    this.broadcastTables();
    this.scheduleBotIfNeeded(internal);
    this.transport.onActivity?.({
      id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      kind: 'carrom_lifecycle',
      channelId: matchId,
      channelTitle: `Carrom ${code} (${opts.mode})`,
      isPrivate: opts.mode === 'private',
      uid: opts.host.uid,
      displayName: opts.host.displayName,
      text: `Opened ${opts.mode} table (${opts.maxPlayers}P ${opts.ruleset})`,
      createdAt: Date.now(),
    });
    return internal;
  }

  public startPractice(
    user: CarromUserIdentity,
    opts: { difficulty?: CarromDifficulty; ruleset?: CarromRuleset; maxPlayers?: 2 | 4 }
  ) {
    this.leaveQueue(user.uid, true);
    return this.createMatchInternal({
      mode: 'practice',
      ruleset: opts.ruleset === 'casual' ? 'casual' : 'official',
      difficulty:
        opts.difficulty === 'easy' || opts.difficulty === 'hard'
          ? opts.difficulty
          : 'medium',
      maxPlayers: opts.maxPlayers === 4 ? 4 : 2,
      host: user,
      initialPlayers: [user],
      autoStart: true,
      fillBots: true,
    }).state;
  }

  public createPrivateOrDoublesRoom(
    user: CarromUserIdentity,
    opts: { mode?: CarromMode; ruleset?: CarromRuleset; maxPlayers?: 2 | 4; difficulty?: CarromDifficulty }
  ) {
    this.leaveQueue(user.uid, true);
    const maxPlayers = opts.mode === 'doubles' || opts.maxPlayers === 4 ? 4 : 2;
    const mode: CarromMode =
      opts.mode === 'doubles' || opts.mode === 'friends' ? opts.mode : 'private';
    return this.createMatchInternal({
      mode,
      ruleset: opts.ruleset === 'casual' ? 'casual' : 'official',
      difficulty: opts.difficulty || 'medium',
      maxPlayers,
      host: user,
      initialPlayers: [user],
      autoStart: false,
      fillBots: false,
    }).state;
  }

  public joinByCode(user: CarromUserIdentity, rawCode: string): { ok: boolean; error?: string; match?: CarromMatchState } {
    const code = rawCode.trim().toUpperCase();
    const matchId = this.codeToMatchId.get(code);
    if (!matchId) {
      this.transport.sendToUser(user.uid, {
        type: 'carrom:error',
        error: `No Carrom room found with code "${code}".`,
      });
      return { ok: false, error: 'Room not found' };
    }
    return this.joinMatch(user, matchId);
  }

  public joinMatch(user: CarromUserIdentity, matchId: string): { ok: boolean; error?: string; match?: CarromMatchState } {
    const m = this.matches.get(matchId);
    if (!m) {
      this.transport.sendToUser(user.uid, {
        type: 'carrom:error',
        error: 'That Carrom table is no longer active.',
      });
      return { ok: false, error: 'Match not found' };
    }

    // Reconnect if already seated
    const existing = m.state.players.find((p) => p.uid === user.uid);
    if (existing) {
      existing.online = true;
      this.userActiveMatch.set(user.uid, matchId);
      this.broadcastMatch(m);
      return { ok: true, match: m.state };
    }

    if (m.state.status !== 'lobby') {
      // Join as spectator if match already running
      return this.spectateMatch(user, matchId);
    }

    if (m.state.players.length >= m.state.maxPlayers) {
      this.transport.sendToUser(user.uid, {
        type: 'carrom:error',
        error: 'Table is full — joining as spectator.',
      });
      return this.spectateMatch(user, matchId);
    }

    this.leaveQueue(user.uid, true);
    this.leaveMatch(user.uid);

    const seat = m.state.players.length;
    m.state.players.push({
      uid: user.uid,
      displayName: user.displayName,
      username: user.username,
      photoUrl: user.photoUrl,
      isBot: false,
      seat,
      team: (seat % 2) as 0 | 1,
      ready: false,
      online: true,
      mmr: user.mmr ?? 1000,
      strikerId: user.strikerId || 'ivory_star',
      boardId: user.boardId || 'classic_birch',
    });
    this.userActiveMatch.set(user.uid, matchId);
    m.state.lastEvent = `${user.displayName} joined table ${m.state.code}`;
    m.state.lastNoticeKind = 'normal';

    this.broadcastMatch(m);
    this.broadcastTables();
    return { ok: true, match: m.state };
  }

  public spectateMatch(user: CarromUserIdentity, matchId: string): { ok: boolean; error?: string; match?: CarromMatchState } {
    const m = this.matches.get(matchId);
    if (!m) {
      this.transport.sendToUser(user.uid, { type: 'carrom:error', error: 'Match ended.' });
      return { ok: false, error: 'Match not found' };
    }
    this.leaveMatch(user.uid);
    if (!m.state.spectators.some((s) => s.uid === user.uid)) {
      const spec: CarromSpectator = {
        uid: user.uid,
        displayName: user.displayName,
        photoUrl: user.photoUrl,
      };
      m.state.spectators.push(spec);
    }
    this.userSpectatingMatch.set(user.uid, matchId);
    this.broadcastMatch(m);
    this.broadcastTables();
    return { ok: true, match: m.state };
  }

  public toggleReady(uid: string, ready?: boolean) {
    const matchId = this.userActiveMatch.get(uid);
    if (!matchId) return;
    const m = this.matches.get(matchId);
    if (!m || m.state.status !== 'lobby') return;
    const p = m.state.players.find((pl) => pl.uid === uid);
    if (!p) return;
    p.ready = ready !== undefined ? ready : !p.ready;
    m.state.lastEvent = p.ready ? `${p.displayName} is ready` : `${p.displayName} is not ready`;
    m.state.lastNoticeKind = 'normal';
    this.broadcastMatch(m);
  }

  public addBotToLobby(uid: string) {
    const matchId = this.userActiveMatch.get(uid);
    if (!matchId) return;
    const m = this.matches.get(matchId);
    if (!m || m.state.status !== 'lobby') return;
    if (m.state.hostUid !== uid) return;
    if (m.state.players.length >= m.state.maxPlayers) return;

    const usedNames = new Set(m.state.players.map((p) => p.displayName.replace(' (Bot)', '')));
    const bot = this.makeBotPlayer(m.state.players.length, usedNames);
    m.state.players.push(bot);
    m.state.lastEvent = `${bot.displayName} took Seat ${bot.seat + 1}`;
    this.broadcastMatch(m);
    this.broadcastTables();
  }

  public startLobbyMatch(uid: string): boolean {
    const matchId = this.userActiveMatch.get(uid);
    if (!matchId) return false;
    const m = this.matches.get(matchId);
    if (!m || m.state.status !== 'lobby') return false;
    if (m.state.hostUid !== uid) return false;

    const humans = m.state.players.filter((p) => !p.isBot);
    if (humans.some((h) => h.uid !== uid && !h.ready)) {
      this.transport.sendToUser(uid, {
        type: 'carrom:error',
        error: 'Waiting for all seated players to tap Ready.',
      });
      return false;
    }

    const usedNames = new Set(m.state.players.map((p) => p.displayName.replace(' (Bot)', '')));
    while (m.state.players.length < m.state.maxPlayers) {
      m.state.players.push(this.makeBotPlayer(m.state.players.length, usedNames));
    }

    m.state.status = 'playing';
    m.state.coins = createInitialCarromCoins();
    m.state.preShotCoins = null;
    m.state.assignedColors = null;
    m.state.pocketedCounts = [0, 0];
    m.state.dueCoins = [0, 0];
    m.state.queenOwner = null;
    m.state.queenPendingSeat = null;
    m.state.turnIndex = 0;
    m.state.strikerX = 500;
    m.state.startedAt = Date.now();
    m.state.turnDurationSec = TURN_DURATION_SEC;
    m.state.turnDeadlineAt = Date.now() + TURN_DURATION_SEC * 1000;
    m.state.lastEvent = `${m.state.players[0].displayName} breaks — first pocket assigns colors!`;
    m.state.lastNoticeKind = 'normal';

    this.broadcastMatch(m);
    this.broadcastTables();
    this.scheduleBotIfNeeded(m);
    return true;
  }

  public enqueueQuickMatch(
    user: CarromUserIdentity,
    opts: { ruleset?: CarromRuleset; maxPlayers?: 2 | 4 }
  ) {
    const ruleset: CarromRuleset = opts.ruleset === 'casual' ? 'casual' : 'official';
    const maxPlayers: 2 | 4 = opts.maxPlayers === 4 ? 4 : 2;
    this.leaveQueue(user.uid, true);

    this.queue.push({
      user,
      ruleset,
      maxPlayers,
      enqueuedAt: Date.now(),
    });
    this.transport.sendToUser(user.uid, {
      type: 'carrom:queue-status',
      queued: true,
      ruleset,
      maxPlayers,
      position: this.queue.length,
    });

    this.tryMatchmaking();
  }

  public leaveQueue(uid: string, silent = false) {
    const prevLen = this.queue.length;
    this.queue = this.queue.filter((q) => q.user.uid !== uid);
    if (!silent && this.queue.length !== prevLen) {
      this.transport.sendToUser(uid, {
        type: 'carrom:queue-status',
        queued: false,
      });
    }
  }

  public startQueueWithBot(uid: string) {
    const idx = this.queue.findIndex((q) => q.user.uid === uid);
    if (idx === -1) return null;
    const entry = this.queue[idx];
    this.queue.splice(idx, 1);
    this.transport.sendToUser(uid, { type: 'carrom:queue-status', queued: false });

    return this.createMatchInternal({
      mode: entry.maxPlayers === 4 ? 'doubles' : 'quick_1v1',
      ruleset: entry.ruleset,
      difficulty: 'medium',
      maxPlayers: entry.maxPlayers,
      host: entry.user,
      initialPlayers: [entry.user],
      autoStart: true,
      fillBots: true,
    }).state;
  }

  private tryMatchmaking() {
    const now = Date.now();
    // Try grouping compatible entries
    for (let i = 0; i < this.queue.length; i++) {
      const anchor = this.queue[i];
      if (!anchor) continue;
      const waitSec = (now - anchor.enqueuedAt) / 1000;
      const mmrTolerance = 160 + Math.floor(waitSec / 4) * 120;
      const anchorMmr = anchor.user.mmr ?? 1000;

      const compatible = [anchor];
      for (let j = i + 1; j < this.queue.length && compatible.length < anchor.maxPlayers; j++) {
        const cand = this.queue[j];
        if (!cand) continue;
        if (cand.ruleset !== anchor.ruleset || cand.maxPlayers !== anchor.maxPlayers) continue;
        const candMmr = cand.user.mmr ?? 1000;
        if (Math.abs(candMmr - anchorMmr) <= mmrTolerance) {
          compatible.push(cand);
        }
      }

      if (compatible.length === anchor.maxPlayers) {
        const matchedUids = new Set(compatible.map((c) => c.user.uid));
        this.queue = this.queue.filter((q) => !matchedUids.has(q.user.uid));
        for (const c of compatible) {
          this.transport.sendToUser(c.user.uid, { type: 'carrom:queue-status', queued: false });
        }
        this.createMatchInternal({
          mode: anchor.maxPlayers === 4 ? 'doubles' : 'quick_1v1',
          ruleset: anchor.ruleset,
          difficulty: 'medium',
          maxPlayers: anchor.maxPlayers,
          host: compatible[0].user,
          initialPlayers: compatible.map((c) => c.user),
          autoStart: true,
          fillBots: false,
        });
        return;
      }
    }
  }

  public sendFriendInvite(
    fromUser: CarromUserIdentity,
    toUid: string,
    opts: { ruleset?: CarromRuleset; maxPlayers?: 2 | 4 }
  ) {
    let matchId = this.userActiveMatch.get(fromUser.uid);
    let m = matchId ? this.matches.get(matchId) : undefined;
    if (!m || m.state.status !== 'lobby') {
      const created = this.createPrivateOrDoublesRoom(fromUser, {
        mode: opts.maxPlayers === 4 ? 'doubles' : 'friends',
        ruleset: opts.ruleset || 'official',
        maxPlayers: opts.maxPlayers === 4 ? 4 : 2,
      });
      matchId = created.matchId;
      m = this.matches.get(matchId);
    }
    if (!m) return;

    const invite: CarromInvite = {
      matchId: m.state.matchId,
      code: m.state.code,
      mode: m.state.mode,
      ruleset: m.state.ruleset,
      fromUid: fromUser.uid,
      fromName: fromUser.displayName,
      fromPhoto: fromUser.photoUrl,
    };
    this.transport.sendToUser(toUid, { type: 'carrom:invite', invite });
  }

  public leaveMatch(uid: string) {
    const specId = this.userSpectatingMatch.get(uid);
    if (specId) {
      this.userSpectatingMatch.delete(uid);
      const m = this.matches.get(specId);
      if (m) {
        m.state.spectators = m.state.spectators.filter((s) => s.uid !== uid);
        this.broadcastMatch(m);
        this.broadcastTables();
      }
    }

    const matchId = this.userActiveMatch.get(uid);
    if (!matchId) return;
    this.userActiveMatch.delete(uid);

    const m = this.matches.get(matchId);
    if (!m) return;

    const timer = m.disconnectTimers.get(uid);
    if (timer) {
      clearTimeout(timer);
      m.disconnectTimers.delete(uid);
    }

    const leavingPlayer = m.state.players.find((p) => p.uid === uid);

    if (m.state.status === 'playing' && leavingPlayer) {
      const winTeam = (leavingPlayer.team === 0 ? 1 : 0) as 0 | 1;
      this.finishMatch(
        m,
        winTeam,
        `${leavingPlayer.displayName} forfeited the match.`
      );
      return;
    }

    m.state.players = m.state.players.filter((p) => p.uid !== uid);
    m.state.players.forEach((p, idx) => {
      p.seat = idx;
      p.team = (idx % 2) as 0 | 1;
    });

    const remainingHumans = m.state.players.filter((p) => !p.isBot);
    if (remainingHumans.length === 0) {
      if (m.botTimer) clearTimeout(m.botTimer);
      this.codeToMatchId.delete(m.state.code);
      this.matches.delete(matchId);
      this.broadcastTables();
      return;
    }

    if (m.state.hostUid === uid) {
      m.state.hostUid = remainingHumans[0].uid;
    }
    m.state.lastEvent = leavingPlayer ? `${leavingPlayer.displayName} left the table` : 'Player left';
    this.broadcastMatch(m);
    this.broadcastTables();
  }

  public forfeitMatch(uid: string) {
    const matchId = this.userActiveMatch.get(uid);
    if (!matchId) return;
    const m = this.matches.get(matchId);
    if (!m || m.state.status !== 'playing') return;
    const player = m.state.players.find((p) => p.uid === uid);
    if (!player) return;
    const winTeam = (player.team === 0 ? 1 : 0) as 0 | 1;
    this.finishMatch(m, winTeam, `${player.displayName} resigned the match.`);
  }

  public shoot(
    uid: string,
    payload: { strikerX: number; vx: number; vy: number }
  ): boolean {
    const matchId = this.userActiveMatch.get(uid);
    if (!matchId) return false;
    const m = this.matches.get(matchId);
    if (!m) return false;
    return this.executeShotInternal(m, uid, payload);
  }

  private executeShotInternal(
    m: InternalMatch,
    actorUid: string,
    payload: { strikerX: number; vx: number; vy: number }
  ): boolean {
    const state = m.state;
    if (state.status !== 'playing') return false;

    const now = Date.now();
    // Anti-double-shot guard while previous shot animation is resolving
    if (now < m.shotLockUntil) {
      return false;
    }

    const actorSeat = state.players.findIndex((p) => p.uid === actorUid);
    if (actorSeat < 0 || actorSeat !== state.turnIndex) {
      return false;
    }
    const actor = state.players[actorSeat];
    if (!actor) return false;

    const rawX = Number(payload.strikerX);
    const rawVx = Number(payload.vx);
    const rawVy = Number(payload.vy);
    if (!Number.isFinite(rawX) || !Number.isFinite(rawVx) || !Number.isFinite(rawVy)) {
      return false;
    }
    const rawSpeed = Math.hypot(rawVx, rawVy);
    if (rawSpeed < 2) return false;

    // Server-side speed clamping against tampering
    const speedScale = rawSpeed > CARROM_MAX_SHOT_SPEED ? CARROM_MAX_SHOT_SPEED / rawSpeed : 1;
    const vx = Number((rawVx * speedScale).toFixed(2));
    const vy = Number((rawVy * speedScale).toFixed(2));

    const totalPlayers = state.maxPlayers;
    const clampedX = Math.max(CARROM_BASELINE_MIN_X, Math.min(CARROM_BASELINE_MAX_X, rawX));
    const strikerX = findNearestFreeStrikerX(state.coins, clampedX, actorSeat, totalPlayers);

    const preShotCoins: CarromCoin[] = state.coins.map((c) => ({ ...c }));
    const sim = simulateCarromShot(
      state.coins,
      actorSeat,
      { strikerX, vx, vy },
      true,
      totalPlayers,
      { detectJumps: true }
    );

    const seq = (state.lastShot?.seq || 0) + 1;
    state.preShotCoins = preShotCoins;
    state.coins = sim.coins;
    state.lastShot = {
      seq,
      seat: actorSeat,
      strikerX,
      vx,
      vy,
    };

    m.consecutiveTimeouts[actor.uid] = 0;

    // Lock just long enough for client playback (max 2.4s)
    const animMs = Math.min(2400, Math.max(380, sim.frames.length * 16));
    m.shotLockUntil = now + animMs;

    const returnOneCoinToCenter = (color: 'white' | 'black' | 'queen'): boolean => {
      const target = state.coins.find((coin) => coin.color === color && coin.pocketed);
      if (!target) return false;
      const pos = findCenterFreePosition(state.coins);
      target.pocketed = false;
      target.x = pos.x;
      target.y = pos.y;
      return true;
    };

    // Return any coins that jumped off the board back to center
    let jumpedNotice = '';
    if (sim.jumpedCoins.length > 0) {
      for (const jc of sim.jumpedCoins) {
        const target = state.coins.find((coin) => coin.id === jc.id);
        if (target) {
          const pos = findCenterFreePosition(state.coins);
          target.pocketed = false;
          target.x = pos.x;
          target.y = pos.y;
        }
      }
      jumpedNotice = ` (${sim.jumpedCoins.length} jumped coin returned to center)`;
    }

    const myTeam = actor.team;
    const oppTeam = (myTeam === 0 ? 1 : 0) as 0 | 1;

    // Auto-assign colors on first legal white/black coin pocketed
    let justAssignedMsg = '';
    if (!state.assignedColors && !sim.strikerPocketed) {
      const firstColored = sim.pocketedThisShot.find(
        (p) => p.color === 'white' || p.color === 'black'
      );
      if (firstColored) {
        const mine = firstColored.color as 'white' | 'black';
        const theirs = mine === 'white' ? 'black' : 'white';
        state.assignedColors =
          myTeam === 0 ? [mine, theirs] : [theirs, mine];
        justAssignedMsg = ` · ${actor.displayName} takes ${mine.toUpperCase()}!`;
      }
    }

    const myColor: 'white' | 'black' | null = state.assignedColors
      ? state.assignedColors[myTeam]
      : null;

    const myPocketed = myColor
      ? sim.pocketedThisShot.filter((c) => c.color === myColor)
      : [];
    const oppPocketed = myColor
      ? sim.pocketedThisShot.filter((c) => c.color !== myColor && c.color !== 'queen')
      : [];
    const queenPocketed = sim.pocketedThisShot.some((c) => c.color === 'queen');
    const queenOnBoardBefore = preShotCoins.some((c) => c.color === 'queen' && !c.pocketed);

    let eventMsg = `${actor.displayName} took a shot`;
    let noticeKind: CarromMatchState['lastNoticeKind'] = 'normal';
    let foulReason: string | null = null;
    let keepTurn = false;

    if (sim.strikerPocketed) {
      noticeKind = 'foul';
      foulReason = 'Striker pocketed';
      if (queenPocketed || state.queenPendingSeat === actorSeat) {
        returnOneCoinToCenter('queen');
        state.queenPendingSeat = null;
      }
      if (myColor) {
        const returned = returnOneCoinToCenter(myColor);
        if (!returned) {
          state.dueCoins[myTeam] += 1;
        }
        eventMsg = returned
          ? `${actor.displayName} pocketed the striker — foul! 1 ${myColor} coin returned`
          : `${actor.displayName} pocketed the striker — foul! 1 due coin added`;
      } else {
        state.dueCoins[myTeam] += 1;
        eventMsg = `${actor.displayName} pocketed the striker — foul! Turn passes`;
      }
      keepTurn = false;
    } else {
      // Pay back any previously owed due coins when sinking own coins
      while (state.dueCoins[myTeam] > 0 && myColor) {
        const pocketedCountNow = state.coins.filter(
          (c) => c.color === myColor && c.pocketed
        ).length;
        if (pocketedCountNow > 0 && returnOneCoinToCenter(myColor)) {
          state.dueCoins[myTeam] -= 1;
        } else {
          break;
        }
      }

      // Check Official Last-Coin-Before-Queen foul:
      // Cannot sink your 9th coin if Queen is still sitting uncovered on board
      const myRemainingAfter = myColor
        ? state.coins.filter((c) => c.color === myColor && !c.pocketed).length
        : 9;
      if (
        state.ruleset === 'official' &&
        myColor &&
        myRemainingAfter === 0 &&
        myPocketed.length > 0 &&
        queenOnBoardBefore &&
        !queenPocketed &&
        state.queenOwner === null &&
        state.queenPendingSeat === null
      ) {
        // Official rule violation: return the 9th coin + 1 penalty coin
        returnOneCoinToCenter(myColor);
        returnOneCoinToCenter(myColor);
        noticeKind = 'foul';
        foulReason = 'Pocketed final coin before Queen';
        keepTurn = false;
        eventMsg = `${actor.displayName} sank last coin while Queen was still on board — Official foul!`;
      } else {
        let coveredQueenMsg = '';
        if (state.queenPendingSeat === actorSeat) {
          if (myPocketed.length > 0) {
            state.queenOwner = myTeam;
            state.queenPendingSeat = null;
            coveredQueenMsg = ' & covered the Queen!';
            noticeKind = 'queen';
          } else {
            returnOneCoinToCenter('queen');
            state.queenPendingSeat = null;
            coveredQueenMsg = ' — Queen returned to center';
          }
        }

        if (queenPocketed) {
          if (myPocketed.length > 0 && myColor) {
            state.queenOwner = myTeam;
            state.queenPendingSeat = null;
            coveredQueenMsg = ' & covered the Queen!';
            noticeKind = 'queen';
          } else {
            state.queenPendingSeat = actorSeat;
            coveredQueenMsg = ' — pocketed Queen! Sink your coin next to cover';
            noticeKind = 'queen';
          }
        }

        if (myPocketed.length > 0 || queenPocketed) {
          keepTurn = true;
          if (noticeKind === 'normal') noticeKind = 'sink';
          if (queenPocketed && myPocketed.length === 0) {
            eventMsg = `${actor.displayName}${coveredQueenMsg.trim()}`;
          } else {
            eventMsg = `${actor.displayName} pocketed ${myPocketed.length} ${myColor} coin${myPocketed.length > 1 ? 's' : ''}${coveredQueenMsg}${justAssignedMsg}`;
          }
        } else {
          keepTurn = false;
          if (oppPocketed.length > 0) {
            eventMsg = `${actor.displayName} sank opponent's coin${coveredQueenMsg}`;
          } else if (coveredQueenMsg) {
            eventMsg = `${actor.displayName}${coveredQueenMsg}`;
          } else {
            eventMsg = `${actor.displayName} missed`;
          }
        }
      }
    }

    eventMsg += jumpedNotice;

    // Recompute team pocket counts
    const c0Color = state.assignedColors ? state.assignedColors[0] : 'white';
    const c1Color = state.assignedColors ? state.assignedColors[1] : 'black';
    const team0Pocketed = state.coins.filter((c) => c.color === c0Color && c.pocketed).length;
    const team1Pocketed = state.coins.filter((c) => c.color === c1Color && c.pocketed).length;
    state.pocketedCounts = [team0Pocketed, team1Pocketed];

    const shotRec: CarromShotRecord = {
      seq,
      seat: actorSeat,
      uid: actor.uid,
      displayName: actor.displayName,
      strikerX,
      vx,
      vy,
      preShotCoins,
      pocketedColors: sim.pocketedThisShot.map((p) => p.color),
      strikerPocketed: sim.strikerPocketed,
      foulReason,
      summary: eventMsg,
      timestamp: now,
    };
    state.shotHistory = [...state.shotHistory.slice(-23), shotRec];

    // Check board completion
    if (state.assignedColors && (team0Pocketed >= 9 || team1Pocketed >= 9)) {
      if (state.queenPendingSeat !== null) {
        returnOneCoinToCenter('queen');
        state.queenPendingSeat = null;
      }
      const winnerTeam: 0 | 1 =
        team0Pocketed >= 9 && team1Pocketed >= 9
          ? state.queenOwner !== null
            ? ((state.queenOwner % 2) as 0 | 1)
            : myTeam
          : team0Pocketed >= 9
            ? 0
            : 1;
      const loserTeam = (winnerTeam === 0 ? 1 : 0) as 0 | 1;
      const remainingOpp = state.coins.filter(
        (c) => c.color === (winnerTeam === 0 ? c1Color : c0Color) && !c.pocketed
      ).length;
      const queenBonus = state.queenOwner === winnerTeam ? 3 : 0;
      const winPts = remainingOpp + queenBonus;
      state.pointsAwarded = winnerTeam === 0 ? [winPts, 0] : [0, winPts];
      this.finishMatch(
        m,
        winnerTeam,
        `cleared the board for ${winPts} pts!${queenBonus ? ' (includes +3 Queen)' : ''}`,
        true
      );
      void oppTeam;
      return true;
    }

    if (!keepTurn) {
      state.turnIndex = (actorSeat + 1) % totalPlayers;
    }
    state.strikerX = findNearestFreeStrikerX(state.coins, 500, state.turnIndex, totalPlayers);
    state.lastEvent = eventMsg;
    state.lastNoticeKind = noticeKind;
    state.turnDeadlineAt =
      state.turnDurationSec > 0 ? Date.now() + state.turnDurationSec * 1000 : null;

    this.broadcastMatch(m);
    this.scheduleBotIfNeeded(m);
    return true;
  }

  private finishMatch(
    m: InternalMatch,
    winnerTeam: 0 | 1,
    reasonSuffix: string,
    prefixWinnerName = false
  ) {
    if (m.botTimer) {
      clearTimeout(m.botTimer);
      m.botTimer = null;
    }
    const state = m.state;
    const teamPlayers = state.players.filter((p) => p.team === winnerTeam);
    const primary = teamPlayers[0] || state.players[0];
    const winnerName =
      teamPlayers.length > 1
        ? teamPlayers.map((p) => p.displayName).join(' & ')
        : primary?.displayName || 'Winner';

    state.status = 'finished';
    state.winnerTeam = winnerTeam;
    state.winnerUid = primary?.uid || null;
    state.winnerName = winnerName;
    state.turnDeadlineAt = null;
    state.endedAt = Date.now();
    state.lastNoticeKind = 'win';
    state.lastEvent = prefixWinnerName
      ? `${winnerName} ${reasonSuffix}`
      : reasonSuffix;

    this.broadcastMatch(m);
    this.broadcastTables();
  }

  private scheduleBotIfNeeded(m: InternalMatch) {
    if (m.botTimer) {
      clearTimeout(m.botTimer);
      m.botTimer = null;
    }
    if (m.state.status !== 'playing') return;
    const active = m.state.players[m.state.turnIndex];
    if (!active || !active.isBot) return;

    const now = Date.now();
    const waitAfterAnim = Math.max(0, m.shotLockUntil - now);
    const thinkMs =
      m.state.difficulty === 'easy'
        ? 1100
        : m.state.difficulty === 'hard'
          ? 1450
          : 1250;

    m.botTimer = setTimeout(() => {
      m.botTimer = null;
      if (!this.matches.has(m.state.matchId)) return;
      if (m.state.status !== 'playing') return;
      const current = m.state.players[m.state.turnIndex];
      if (!current || current.uid !== active.uid) return;

      const shot = computeCarromBotShot(
        m.state.coins,
        current.seat,
        m.state.difficulty,
        m.state.queenPendingSeat,
        m.state.assignedColors,
        m.state.maxPlayers
      );
      if (shot) {
        this.executeShotInternal(m, current.uid, shot);
      }
    }, waitAfterAnim + thinkMs);
  }

  public addChatMessage(uid: string, text: string) {
    const matchId = this.userActiveMatch.get(uid) || this.userSpectatingMatch.get(uid);
    if (!matchId) return;
    const m = this.matches.get(matchId);
    if (!m) return;

    const sender =
      m.state.players.find((p) => p.uid === uid) ||
      m.state.spectators.find((s) => s.uid === uid);
    if (!sender) return;

    const clean = text.trim().slice(0, 240);
    if (!clean) return;

    const msg: RoomChatMessage = {
      id: `cc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      uid,
      displayName: sender.displayName,
      photoUrl: sender.photoUrl,
      text: clean,
      createdAt: Date.now(),
    };
    m.state.chat = [...m.state.chat.slice(-49), msg];
    this.broadcastMatch(m);
    this.transport.onActivity?.({
      id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      kind: 'carrom_chat',
      channelId: matchId,
      channelTitle: `Carrom ${m.state.code}`,
      isPrivate: m.state.mode === 'private',
      uid,
      displayName: sender.displayName,
      text: clean,
      createdAt: msg.createdAt,
    });
  }

  public sendReaction(uid: string, emoji: string) {
    const matchId = this.userActiveMatch.get(uid) || this.userSpectatingMatch.get(uid);
    if (!matchId) return;
    const m = this.matches.get(matchId);
    if (!m) return;
    const sender =
      m.state.players.find((p) => p.uid === uid) ||
      m.state.spectators.find((s) => s.uid === uid);
    if (!sender) return;

    const cleanEmoji = emoji.trim().slice(0, 12);
    if (!cleanEmoji) return;

    const payload = {
      type: 'carrom:reaction',
      matchId,
      id: `cre_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      uid,
      displayName: sender.displayName,
      emoji: cleanEmoji,
    };
    for (const p of m.state.players) {
      if (!p.isBot) this.transport.sendToUser(p.uid, payload);
    }
    for (const s of m.state.spectators) {
      this.transport.sendToUser(s.uid, payload);
    }
  }

  public voteRematch(uid: string) {
    const matchId = this.userActiveMatch.get(uid);
    if (!matchId) return;
    const m = this.matches.get(matchId);
    if (!m || m.state.status !== 'finished') return;

    if (!m.state.rematchVotes.includes(uid)) {
      m.state.rematchVotes.push(uid);
    }

    const humanPlayers = m.state.players.filter((p) => !p.isBot);
    const allHumansReady = humanPlayers.every((h) => m.state.rematchVotes.includes(h.uid));

    if (!allHumansReady) {
      this.broadcastMatch(m);
      return;
    }

    // Rotate starting seat fairly on rematch
    const nextStarter = (m.state.turnIndex + 1) % m.state.maxPlayers;
    m.state.status = 'playing';
    m.state.coins = createInitialCarromCoins();
    m.state.preShotCoins = null;
    m.state.assignedColors = null;
    m.state.pocketedCounts = [0, 0];
    m.state.dueCoins = [0, 0];
    m.state.queenOwner = null;
    m.state.queenPendingSeat = null;
    m.state.strikerX = 500;
    m.state.lastShot = null;
    m.state.shotHistory = [];
    m.state.rematchVotes = [];
    m.state.winnerTeam = null;
    m.state.winnerUid = null;
    m.state.winnerName = null;
    m.state.pointsAwarded = [0, 0];
    m.state.turnIndex = nextStarter;
    m.state.startedAt = Date.now();
    m.state.endedAt = null;
    m.state.turnDeadlineAt =
      m.state.turnDurationSec > 0 ? Date.now() + m.state.turnDurationSec * 1000 : null;
    m.state.lastEvent = `Rematch started! ${m.state.players[nextStarter]?.displayName || 'Player'} breaks`;
    m.state.lastNoticeKind = 'normal';
    m.consecutiveTimeouts = {};

    this.broadcastMatch(m);
    this.broadcastTables();
    this.scheduleBotIfNeeded(m);
  }

  private tick() {
    const now = Date.now();
    this.tryMatchmaking();

    for (const m of this.matches.values()) {
      const state = m.state;
      if (state.status !== 'playing' || !state.turnDeadlineAt) continue;
      if (now < state.turnDeadlineAt) continue;

      const active = state.players[state.turnIndex];
      if (!active) continue;

      const count = (m.consecutiveTimeouts[active.uid] || 0) + 1;
      m.consecutiveTimeouts[active.uid] = count;

      if (count >= 2 && !active.isBot) {
        const winTeam = (active.team === 0 ? 1 : 0) as 0 | 1;
        this.finishMatch(
          m,
          winTeam,
          `${active.displayName} timed out twice — opponent wins!`
        );
        continue;
      }

      // Return pending Queen if player timed out while needing to cover
      if (state.queenPendingSeat === active.seat) {
        const q = state.coins.find((c) => c.color === 'queen' && c.pocketed);
        if (q) {
          const pos = findCenterFreePosition(state.coins);
          q.pocketed = false;
          q.x = pos.x;
          q.y = pos.y;
        }
        state.queenPendingSeat = null;
      }

      state.turnIndex = (state.turnIndex + 1) % state.maxPlayers;
      state.strikerX = findNearestFreeStrikerX(
        state.coins,
        500,
        state.turnIndex,
        state.maxPlayers
      );
      state.turnDeadlineAt = now + state.turnDurationSec * 1000;
      state.lastEvent = `${active.displayName}'s turn timed out — turn passes`;
      state.lastNoticeKind = 'foul';
      this.broadcastMatch(m);
      this.scheduleBotIfNeeded(m);
    }
  }
}
