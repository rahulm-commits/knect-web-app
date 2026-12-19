import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  BookmarkCheck,
  Check,
  CheckCheck,
  CheckCircle2,
  Clock,
  Eye,
  Gamepad2,
  Lock,
  MessageSquare,
  MicOff,
  PenTool,
  Phone,
  Radio,
  RefreshCw,
  Search,
  Send,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  UserX,
  VolumeX,
  X,
} from 'lucide-react';
import { AdministrationLogo } from './AdministrationLogo';
import { PresenceDot } from '../PresenceStatus';
import {
  appendModerationLog,
  ArchivedDeletedMessageEntry,
  CarromReportListItem,
  deleteDirectMessage,
  deleteReaction,
  fetchAdminOverviewApi,
  fetchAdminReports,
  fetchAdminsList,
  fetchAllConversations,
  fetchAllPublicProfiles,
  fetchConversationMessages,
  fetchDeletedMessagesArchive,
  fetchModerationBans,
  fetchModerationLogs,
  fetchRecentReactions,
  grantAdminRole,
  postAdminActionApi,
  revokeAdminRole,
  setModerationBan,
  subscribeAllConversations,
  subscribeConversationMessages,
  updateModerationReportStatus,
} from '../../lib/moderationStore';
import { isBootstrapAdminEmail } from '../../lib/adminConfig';
import { getTimestampMs } from '../../lib/presence';
import { LiveWhiteboardBoard } from '../LiveWhiteboardBoard';
import {
  AdminCallTranscriptRecord,
  AdminOverviewPayload,
  AdminRoleDoc,
  ConversationRecord,
  MessageRecord,
  ModerationBanDoc,
  ModerationLogDoc,
  ModerationReportDoc,
  PublicProfile,
  ReactionRecord,
  WhiteboardStroke,
} from '../../types';

type AdminSubTab = 'live' | 'messages' | 'reports' | 'users' | 'audit';
type FeedFilter = 'all' | 'room_chat' | 'carrom_chat' | 'call_chat' | 'report' | 'moderation';

interface AdminConsoleModalProps {
  adminUid: string;
  adminEmail: string;
  allKnownProfiles: Map<string, PublicProfile>;
  liveOverview: AdminOverviewPayload | null;
  wsAdminError: string | null;
  getIdToken: () => Promise<string | null>;
  onSubscribeAdmin: (idToken: string) => void;
  onUnsubscribeAdmin: () => void;
  onOverviewUpdated: (overview: AdminOverviewPayload) => void;
  onClose: () => void;
}

function formatTimeMs(ms?: number | null): string {
  if (!ms) return '—';
  return new Date(ms).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatFirestoreTs(ts: unknown): string {
  if (!ts || typeof ts !== 'object') return 'Just now';
  const obj = ts as { toMillis?: () => number; seconds?: number };
  const ms =
    typeof obj.toMillis === 'function'
      ? obj.toMillis()
      : typeof obj.seconds === 'number'
      ? obj.seconds * 1000
      : 0;
  if (!ms) return 'Just now';
  return new Date(ms).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const AdminConsoleModal: React.FC<AdminConsoleModalProps> = ({
  adminUid,
  adminEmail,
  allKnownProfiles,
  liveOverview,
  wsAdminError,
  getIdToken,
  onSubscribeAdmin,
  onUnsubscribeAdmin,
  onOverviewUpdated,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<AdminSubTab>('live');
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  // Live overview & feed state
  const [restOverview, setRestOverview] = useState<AdminOverviewPayload | null>(null);
  const [feedFilter, setFeedFilter] = useState<FeedFilter>('all');
  const [roomNoticeDrafts, setRoomNoticeDrafts] = useState<Record<string, string>>({});
  const [roomInviteTargets, setRoomInviteTargets] = useState<Record<string, string>>({});
  const [activeWbRoomId, setActiveWbRoomId] = useState<string | null>(null);
  const [carromNoticeDrafts, setCarromNoticeDrafts] = useState<Record<string, string>>({});
  const [callNoticeDrafts, setCallNoticeDrafts] = useState<Record<string, string>>({});

  // Message oversight state
  const [conversations, setConversations] = useState<ConversationRecord[]>([]);
  const [selectedConvoId, setSelectedConvoId] = useState<string | null>(null);
  const [convoMessages, setConvoMessages] = useState<MessageRecord[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [messageViewMode, setMessageViewMode] = useState<'threads' | 'call_temp' | 'deleted_archive'>('threads');
  const [selectedCallTranscriptId, setSelectedCallTranscriptId] = useState<string | null>(null);
  const [callTempFilter, setCallTempFilter] = useState<'all' | 'live' | 'ended'>('all');
  const [callTempSearch, setCallTempSearch] = useState('');
  const [threadMsgFilter, setThreadMsgFilter] = useState<'all' | 'deleted'>('all');
  const [convoSearch, setConvoSearch] = useState('');
  const [deletedArchive, setDeletedArchive] = useState<ArchivedDeletedMessageEntry[]>([]);
  const [deletedArchiveLoading, setDeletedArchiveLoading] = useState(false);
  const [reactions, setReactions] = useState<ReactionRecord[]>([]);

  // Reports state
  const [reportsFilter, setReportsFilter] = useState<'open' | 'all'>('open');
  const [moderationReports, setModerationReports] = useState<ModerationReportDoc[]>([]);
  const [carromReports, setCarromReports] = useState<CarromReportListItem[]>([]);
  const [resolutionNotes, setResolutionNotes] = useState<Record<string, string>>({});

  // Users, Bans & Admins state
  const [directoryProfiles, setDirectoryProfiles] = useState<PublicProfile[]>([]);
  const [bans, setBans] = useState<ModerationBanDoc[]>([]);
  const [adminsList, setAdminsList] = useState<AdminRoleDoc[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [banReasonDraft, setBanReasonDraft] = useState('');
  const [banTargetUser, setBanTargetUser] = useState<{
    uid: string;
    displayName: string;
  } | null>(null);
  const [newModUid, setNewModUid] = useState('');
  const [newModEmail, setNewModEmail] = useState('');
  const [newModName, setNewModName] = useState('');

  // Audit logs
  const [auditLogs, setAuditLogs] = useState<ModerationLogDoc[]>([]);

  const overview = liveOverview || restOverview;

  const profileLookup = useMemo(() => {
    const map = new Map<string, PublicProfile>(allKnownProfiles);
    for (const p of directoryProfiles) {
      map.set(p.uid, p);
    }
    return map;
  }, [allKnownProfiles, directoryProfiles]);

  const resolveUserLabel = useCallback(
    (uid: string) => {
      if (!uid || uid === 'system' || uid === 'reported_content') return uid || 'System';
      const found = profileLookup.get(uid);
      if (found) return `${found.displayName} (@${found.username})`;
      const online = overview?.onlineUsers.find((u) => u.uid === uid);
      if (online) return `${online.displayName} (@${online.username})`;
      return uid.slice(0, 12);
    },
    [profileLookup, overview?.onlineUsers]
  );

  const showSuccess = (msg: string) => {
    setBannerError(null);
    setBannerSuccess(msg);
    setTimeout(() => {
      setBannerSuccess((cur) => (cur === msg ? null : cur));
    }, 3500);
  };

  const loadDeletedArchive = useCallback(async (convos: ConversationRecord[]) => {
    setDeletedArchiveLoading(true);
    try {
      const entries = await fetchDeletedMessagesArchive(convos);
      setDeletedArchive(entries);
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : 'Failed to scan deleted messages archive'
      );
    } finally {
      setDeletedArchiveLoading(false);
    }
  }, []);

  const refreshAll = useCallback(async () => {
    setLoading(true);
    setBannerError(null);
    const errors: string[] = [];

    const [
      ovRes,
      reportsRes,
      convosRes,
      reactsRes,
      profilesRes,
      banListRes,
      modsRes,
      logsRes,
    ] = await Promise.allSettled([
      fetchAdminOverviewApi(),
      fetchAdminReports(),
      fetchAllConversations(),
      fetchRecentReactions(),
      fetchAllPublicProfiles(),
      fetchModerationBans(),
      fetchAdminsList(),
      fetchModerationLogs(),
    ]);

    if (ovRes.status === 'fulfilled') {
      setRestOverview(ovRes.value);
      onOverviewUpdated(ovRes.value);
    } else {
      errors.push(
        ovRes.reason instanceof Error
          ? ovRes.reason.message
          : 'Could not load live server overview'
      );
    }

    if (reportsRes.status === 'fulfilled') {
      setModerationReports(reportsRes.value.moderationReports);
      setCarromReports(reportsRes.value.carromReports);
    } else {
      errors.push('Could not load safety reports');
    }

    if (convosRes.status === 'fulfilled') {
      setConversations(convosRes.value);
      if (convosRes.value.length > 0) {
        setSelectedConvoId((cur) => cur || convosRes.value[0].id);
      }
      if (messageViewMode === 'deleted_archive') {
        void loadDeletedArchive(convosRes.value);
      }
    } else {
      errors.push('Could not load direct conversations');
    }

    if (reactsRes.status === 'fulfilled') {
      setReactions(reactsRes.value);
    }
    if (profilesRes.status === 'fulfilled') {
      setDirectoryProfiles(profilesRes.value);
    }
    if (banListRes.status === 'fulfilled') {
      setBans(banListRes.value);
    }
    if (modsRes.status === 'fulfilled') {
      setAdminsList(modsRes.value);
    }
    if (logsRes.status === 'fulfilled') {
      setAuditLogs(logsRes.value);
    }

    if (selectedConvoId) {
      fetchConversationMessages(selectedConvoId)
        .then(setConvoMessages)
        .catch(() => {});
    }

    if (errors.length > 0) {
      setBannerError(errors.join(' · '));
    }
    setLoading(false);
  }, [onOverviewUpdated, selectedConvoId, messageViewMode, loadDeletedArchive]);

  useEffect(() => {
    let active = true;
    void getIdToken().then((token) => {
      if (active && token) {
        onSubscribeAdmin(token);
      }
    });
    void refreshAll();
    const unsubConvos = subscribeAllConversations(
      (list) => {
        setConversations(list);
        if (list.length > 0) {
          setSelectedConvoId((cur) => cur || list[0].id);
        }
      },
      (err) => {
        setBannerError(err instanceof Error ? err.message : 'Could not sync conversations');
      }
    );
    return () => {
      active = false;
      unsubConvos();
      onUnsubscribeAdmin();
    };
  }, []);

  useEffect(() => {
    if (!selectedConvoId) {
      setConvoMessages([]);
      return;
    }
    setMessagesLoading(true);
    const unsub = subscribeConversationMessages(
      selectedConvoId,
      (msgs) => {
        setConvoMessages(msgs);
        setMessagesLoading(false);
      },
      (err) => {
        setBannerError(
          err instanceof Error ? err.message : 'Failed to load conversation messages'
        );
        setMessagesLoading(false);
      }
    );
    return () => {
      unsub();
    };
  }, [selectedConvoId]);

  useEffect(() => {
    if (activeTab === 'messages' && messageViewMode === 'deleted_archive' && conversations.length > 0) {
      void loadDeletedArchive(conversations);
    }
  }, [activeTab, messageViewMode, conversations, loadDeletedArchive]);

  const runServerAction = async (
    key: string,
    payload: Record<string, unknown>,
    audit: {
      action: string;
      targetType: ModerationLogDoc['targetType'];
      targetId: string;
      details: string;
    },
    successMsg: string
  ) => {
    setBusyKey(key);
    setBannerError(null);
    try {
      const res = await postAdminActionApi(payload);
      setRestOverview(res.overview);
      onOverviewUpdated(res.overview);
      await appendModerationLog({
        adminUid,
        adminEmail,
        ...audit,
      });
      const updatedLogs = await fetchModerationLogs();
      setAuditLogs(updatedLogs);
      showSuccess(successMsg);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusyKey(null);
    }
  };

  const handleConfirmBan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!banTargetUser) return;
    const reason = banReasonDraft.trim() || 'Violated community safety guidelines';
    setBusyKey(`ban_${banTargetUser.uid}`);
    setBannerError(null);
    try {
      await setModerationBan({
        targetUid: banTargetUser.uid,
        displayName: banTargetUser.displayName,
        status: 'banned',
        reason,
        adminUid,
        adminEmail,
      });
      const res = await postAdminActionApi({
        action: 'user:ban',
        targetUid: banTargetUser.uid,
        reason,
      }).catch(() => null);
      if (res?.overview) {
        setRestOverview(res.overview);
        onOverviewUpdated(res.overview);
      }
      await appendModerationLog({
        adminUid,
        adminEmail,
        action: 'user:ban',
        targetType: 'user',
        targetId: banTargetUser.uid,
        details: `Suspended ${banTargetUser.displayName}: ${reason}`,
      });
      const [banList, logs] = await Promise.all([fetchModerationBans(), fetchModerationLogs()]);
      setBans(banList);
      setAuditLogs(logs);
      showSuccess(`Suspended ${banTargetUser.displayName}`);
      setBanTargetUser(null);
      setBanReasonDraft('');
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Could not suspend user');
    } finally {
      setBusyKey(null);
    }
  };

  const handleUnbanUser = async (targetUid: string, displayName: string) => {
    setBusyKey(`unban_${targetUid}`);
    setBannerError(null);
    try {
      await setModerationBan({
        targetUid,
        displayName,
        status: 'active',
        reason: 'Suspension lifted',
        adminUid,
        adminEmail,
      });
      const res = await postAdminActionApi({
        action: 'user:unban',
        targetUid,
      }).catch(() => null);
      if (res?.overview) {
        setRestOverview(res.overview);
        onOverviewUpdated(res.overview);
      }
      await appendModerationLog({
        adminUid,
        adminEmail,
        action: 'user:unban',
        targetType: 'user',
        targetId: targetUid,
        details: `Restored account access for ${displayName}`,
      });
      const [banList, logs] = await Promise.all([fetchModerationBans(), fetchModerationLogs()]);
      setBans(banList);
      setAuditLogs(logs);
      showSuccess(`Restored ${displayName}`);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Could not restore account');
    } finally {
      setBusyKey(null);
    }
  };

  const handleUpdateReport = async (
    report: ModerationReportDoc,
    nextStatus: 'resolved' | 'dismissed'
  ) => {
    if (!report.id) return;
    const note = resolutionNotes[report.id] || `Marked ${nextStatus} by moderator`;
    setBusyKey(`rep_${report.id}`);
    setBannerError(null);
    try {
      await updateModerationReportStatus(report.id, nextStatus, adminUid, note);
      await appendModerationLog({
        adminUid,
        adminEmail,
        action: `report:${nextStatus}`,
        targetType: 'report',
        targetId: report.id,
        details: `${report.category} report against ${report.targetUid}: ${note}`,
      });
      const [repRes, logs] = await Promise.all([fetchAdminReports(), fetchModerationLogs()]);
      setModerationReports(repRes.moderationReports);
      setCarromReports(repRes.carromReports);
      setAuditLogs(logs);
      showSuccess(`Report marked ${nextStatus}`);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to update report');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteDirectMessage = async (msg: MessageRecord) => {
    setBusyKey(`msg_${msg.id}`);
    setBannerError(null);
    try {
      const preservedText = msg.archivedText ?? msg.text ?? '';
      const preservedMedia = msg.archivedMediaUrl ?? msg.mediaUrl ?? '';
      await deleteDirectMessage(msg, adminUid);
      setConvoMessages((prev) =>
        prev.map((m) =>
          m.id === msg.id
            ? {
                ...m,
                text: '',
                mediaUrl: '',
                archivedText: preservedText,
                archivedMediaUrl: preservedMedia,
                deletedForEveryone: true,
                deletedByAdmin: true,
                deletedByUid: adminUid,
              }
            : m
        )
      );
      await appendModerationLog({
        adminUid,
        adminEmail,
        action: 'message:delete',
        targetType: 'message',
        targetId: `${msg.conversationId}/${msg.id}`,
        details: `Removed DM from ${msg.senderId}: "${(preservedText || '[media]').slice(0, 100)}"`,
      });
      setAuditLogs(await fetchModerationLogs());
      showSuccess('Message hidden from users and preserved in admin archive');
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to remove message');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteReaction = async (reaction: ReactionRecord) => {
    setBusyKey(`react_${reaction.id}`);
    setBannerError(null);
    try {
      await deleteReaction(reaction.id);
      setReactions((prev) => prev.filter((r) => r.id !== reaction.id));
      await appendModerationLog({
        adminUid,
        adminEmail,
        action: 'reaction:delete',
        targetType: 'reaction',
        targetId: reaction.id,
        details: `Removed reaction from ${reaction.fromUid} -> ${reaction.toUid}`,
      });
      setAuditLogs(await fetchModerationLogs());
      showSuccess('Reaction deleted');
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to delete reaction');
    } finally {
      setBusyKey(null);
    }
  };

  const handleGrantModerator = async (e: React.FormEvent) => {
    e.preventDefault();
    const uid = newModUid.trim();
    const email = newModEmail.trim().toLowerCase();
    const name = newModName.trim() || 'Moderator';
    if (!uid || !email) return;
    setBusyKey('grant_mod');
    setBannerError(null);
    try {
      await grantAdminRole({
        targetUid: uid,
        email,
        displayName: name,
        grantedByUid: adminUid,
      });
      await appendModerationLog({
        adminUid,
        adminEmail,
        action: 'admin:grant',
        targetType: 'admin',
        targetId: uid,
        details: `Granted Firestore moderator access to ${email}`,
      });
      const [mods, logs] = await Promise.all([fetchAdminsList(), fetchModerationLogs()]);
      setAdminsList(mods);
      setAuditLogs(logs);
      setNewModUid('');
      setNewModEmail('');
      setNewModName('');
      showSuccess(`Granted moderator access to ${email}`);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Could not grant moderator role');
    } finally {
      setBusyKey(null);
    }
  };

  const handleRevokeModerator = async (role: AdminRoleDoc) => {
    setBusyKey(`revoke_${role.uid}`);
    setBannerError(null);
    try {
      await revokeAdminRole(role.uid);
      await appendModerationLog({
        adminUid,
        adminEmail,
        action: 'admin:revoke',
        targetType: 'admin',
        targetId: role.uid,
        details: `Revoked moderator role from ${role.email}`,
      });
      const [mods, logs] = await Promise.all([fetchAdminsList(), fetchModerationLogs()]);
      setAdminsList(mods);
      setAuditLogs(logs);
      showSuccess(`Revoked moderator access for ${role.email}`);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Could not revoke moderator role');
    } finally {
      setBusyKey(null);
    }
  };

  const openReportsCount = useMemo(
    () =>
      moderationReports.filter((r) => r.status === 'open').length + carromReports.length,
    [moderationReports, carromReports]
  );

  const filteredFeed = useMemo(() => {
    const items = overview?.feed || [];
    if (feedFilter === 'all') return items;
    if (feedFilter === 'call_chat') {
      return items.filter((item) => item.kind === 'call_chat' || item.kind === 'call_lifecycle');
    }
    return items.filter((item) => item.kind === feedFilter);
  }, [overview?.feed, feedFilter]);

  const banMap = useMemo(() => {
    const map = new Map<string, ModerationBanDoc>();
    for (const b of bans) {
      map.set(b.uid, b);
    }
    return map;
  }, [bans]);

  const combinedUsers = useMemo(() => {
    const map = new Map<
      string,
      {
        uid: string;
        displayName: string;
        username: string;
        photoUrl: string;
        online: boolean;
        muted: boolean;
        bannedReason: string | null;
      }
    >();

    for (const p of directoryProfiles) {
      const ban = banMap.get(p.uid);
      const serverBanReason = overview?.bannedUids[p.uid];
      map.set(p.uid, {
        uid: p.uid,
        displayName: p.displayName,
        username: p.username,
        photoUrl: p.photoUrl,
        online: Boolean(overview?.onlineUsers.some((u) => u.uid === p.uid)),
        muted: Boolean(overview?.mutedUids.includes(p.uid)),
        bannedReason:
          ban?.status === 'banned' ? ban.reason : serverBanReason || null,
      });
    }

    for (const u of overview?.onlineUsers || []) {
      if (!map.has(u.uid)) {
        const ban = banMap.get(u.uid);
        map.set(u.uid, {
          uid: u.uid,
          displayName: u.displayName,
          username: u.username,
          photoUrl: u.photoUrl,
          online: true,
          muted: u.muted,
          bannedReason:
            ban?.status === 'banned'
              ? ban.reason
              : u.banned
              ? overview?.bannedUids[u.uid] || 'Suspended'
              : null,
        });
      }
    }

    const q = userSearch.trim().toLowerCase();
    return Array.from(map.values())
      .filter((u) => {
        if (!q) return true;
        return (
          u.displayName.toLowerCase().includes(q) ||
          u.username.toLowerCase().includes(q) ||
          u.uid.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => Number(b.online) - Number(a.online));
  }, [directoryProfiles, overview, banMap, userSearch]);

  const filteredModerationReports = useMemo(() => {
    if (reportsFilter === 'all') return moderationReports;
    return moderationReports.filter((r) => r.status === 'open');
  }, [moderationReports, reportsFilter]);

  return (
    <div className="fixed inset-0 z-50 bg-[#0B0C10] text-zinc-100 flex flex-col">
      {/* Top Bar */}
      <header className="h-14 px-4 lg:px-6 border-b border-white/[0.08] bg-[#101218] flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <AdministrationLogo
            variant="full"
            subtitle={`Moderation Console · ${adminEmail}`}
          />
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void refreshAll()}
            disabled={loading}
            className="h-9 px-3 rounded-lg bg-[#191C26] hover:bg-[#232735] border border-white/[0.08] text-xs font-semibold text-zinc-100 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close console"
            className="h-9 px-3 rounded-lg bg-white text-zinc-950 hover:bg-zinc-200 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
            <span>Exit</span>
          </button>
        </div>
      </header>

      {/* Sub-Nav Bar */}
      <nav className="px-4 lg:px-6 py-2 border-b border-white/[0.06] bg-[#0D0F14] flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
        {(
          [
            {
              id: 'live',
              label: 'Overview & Live',
              count:
                (overview?.liveRooms.length || 0) +
                (overview?.carromMatches.length || 0) +
                (overview?.activeCalls?.length || 0),
            },
            { id: 'messages', label: 'Message Oversight', count: conversations.length },
            { id: 'reports', label: 'Reports Queue', count: openReportsCount },
            { id: 'users', label: 'Users & Bans', count: combinedUsers.length },
            { id: 'audit', label: 'Audit Log', count: auditLogs.length },
          ] as Array<{ id: AdminSubTab; label: string; count: number }>
        ).map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`h-9 px-3.5 rounded-lg text-xs font-semibold flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                active
                  ? 'bg-[#212533] text-white border border-white/15'
                  : 'text-zinc-400 hover:text-white hover:bg-[#161922] border border-transparent'
              }`}
            >
              <span>{tab.label}</span>
              <span className="font-mono-tabular text-[11px] text-zinc-400">
                {tab.count}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Banners */}
      {(bannerError || wsAdminError || bannerSuccess) && (
        <div className="px-4 lg:px-6 pt-3 shrink-0">
          {bannerError || wsAdminError ? (
            <div className="px-3.5 py-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200 flex items-center justify-between gap-3">
              <span>{bannerError || wsAdminError}</span>
              <button
                type="button"
                onClick={() => setBannerError(null)}
                className="text-rose-300 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <div className="px-3.5 py-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{bannerSuccess}</span>
            </div>
          )}
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 min-h-0 overflow-y-auto px-4 lg:px-6 py-4 space-y-5">
        {activeTab === 'live' && (
          <>
            {/* KPI Strip */}
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
              <div className="p-4 rounded-xl bg-[#13151C] border border-white/[0.08]">
                <p className="text-[11px] font-medium text-zinc-400">Online Users</p>
                <p className="mt-1 font-mono-tabular text-2xl font-bold text-white">
                  {overview?.onlineUsers.length ?? 0}
                </p>
              </div>
              <div className="p-4 rounded-xl bg-[#13151C] border border-white/[0.08]">
                <p className="text-[11px] font-medium text-zinc-400">Active Live Rooms</p>
                <p className="mt-1 font-mono-tabular text-2xl font-bold text-white">
                  {overview?.liveRooms.length ?? 0}
                </p>
              </div>
              <div className="p-4 rounded-xl bg-[#13151C] border border-white/[0.08]">
                <p className="text-[11px] font-medium text-zinc-400">Active 1:1 Calls</p>
                <p className="mt-1 font-mono-tabular text-2xl font-bold text-emerald-300">
                  {overview?.activeCalls?.length ?? 0}
                </p>
              </div>
              <div className="p-4 rounded-xl bg-[#13151C] border border-white/[0.08]">
                <p className="text-[11px] font-medium text-zinc-400">Active Carrom Tables</p>
                <p className="mt-1 font-mono-tabular text-2xl font-bold text-white">
                  {overview?.carromMatches.length ?? 0}
                </p>
              </div>
              <div className="p-4 rounded-xl bg-[#13151C] border border-white/[0.08]">
                <p className="text-[11px] font-medium text-zinc-400">Open Safety Reports</p>
                <p className="mt-1 font-mono-tabular text-2xl font-bold text-amber-300">
                  {openReportsCount}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
              {/* Left Column: Active Live Rooms + Active 1:1 Calls + Carrom Tables */}
              <div className="xl:col-span-7 space-y-5">
                {/* Active Direct Calls & Temporary Call Chat */}
                <section className="rounded-xl bg-[#13151C] border border-white/[0.08] overflow-hidden">
                  <div className="px-4 py-3 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Phone className="w-4 h-4 text-emerald-400" />
                      <h2 className="font-display text-sm font-bold text-white">
                        Active 1:1 Calls &amp; Temp Chat ({overview?.activeCalls?.length ?? 0})
                      </h2>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] text-zinc-400 hidden sm:inline">
                        Live temp messages
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTab('messages');
                          setMessageViewMode('call_temp');
                        }}
                        className="h-7 px-2.5 rounded-lg bg-[#1C202E] hover:bg-[#252A3C] border border-white/10 text-[11px] font-semibold text-zinc-200 flex items-center gap-1.5 cursor-pointer"
                      >
                        <Clock className="w-3 h-3 text-violet-300" />
                        <span>
                          Call Chat Archive ({(overview?.activeCalls?.length || 0) + (overview?.callTranscripts?.length || 0)})
                        </span>
                      </button>
                    </div>
                  </div>

                  {!overview || !overview.activeCalls || overview.activeCalls.length === 0 ? (
                    <div className="p-6 text-center text-xs text-zinc-400">
                      No active 1-on-1 audio or video calls right now.
                    </div>
                  ) : (
                    <div className="divide-y divide-white/[0.06]">
                      {overview.activeCalls.map((call) => {
                        const draft = callNoticeDrafts[call.callId] || '';
                        return (
                          <div key={call.callId} className="p-4 space-y-3">
                            <div className="flex flex-wrap items-start justify-between gap-3">
                              <div className="min-w-0">
                                <p className="text-sm font-bold text-white truncate">
                                  {call.callerName} ↔ {call.calleeName}
                                </p>
                                <p className="text-[11px] text-zinc-400 font-mono-tabular mt-0.5">
                                  {call.mode.toUpperCase()} · {call.status === 'active' ? 'In Call' : 'Ringing'} · Started {formatTimeMs(call.startedAt)}
                                </p>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  disabled={busyKey === `call_end_${call.callId}`}
                                  onClick={() =>
                                    void runServerAction(
                                      `call_end_${call.callId}`,
                                      {
                                        action: 'call:end',
                                        callId: call.callId,
                                        reason: 'Ended by moderator',
                                      },
                                      {
                                        action: 'call:end',
                                        targetType: 'room',
                                        targetId: call.callId,
                                        details: `Terminated 1:1 ${call.mode} call between ${call.callerName} and ${call.calleeName}`,
                                      },
                                      `Ended call between ${call.callerName} & ${call.calleeName}`
                                    )
                                  }
                                  className="h-8 px-3 rounded-lg bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/35 text-rose-200 text-xs font-semibold whitespace-nowrap cursor-pointer disabled:opacity-50"
                                >
                                  End Call
                                </button>
                              </div>
                            </div>

                            {/* Participants quick moderation */}
                            <div className="flex flex-wrap items-center gap-2">
                              {[
                                { uid: call.callerUid, name: call.callerName, role: 'Caller' },
                                { uid: call.calleeUid, name: call.calleeName, role: 'Callee' },
                              ].map((party) => {
                                const isMuted = Boolean(overview.mutedUids.includes(party.uid));
                                return (
                                  <div
                                    key={party.uid}
                                    className="px-2.5 py-1.5 rounded-lg bg-[#0F1117] border border-white/[0.06] flex items-center gap-2 text-xs"
                                  >
                                    <span className="text-zinc-400 text-[10px]">{party.role}:</span>
                                    <span className="font-semibold text-white truncate max-w-[120px]">
                                      {party.name}
                                    </span>
                                    <button
                                      type="button"
                                      disabled={busyKey === `cmute_${party.uid}`}
                                      onClick={() =>
                                        void runServerAction(
                                          `cmute_${party.uid}`,
                                          { action: 'user:global-mute', targetUid: party.uid, muted: !isMuted },
                                          {
                                            action: isMuted ? 'user:global-unmute' : 'user:global-mute',
                                            targetType: 'user',
                                            targetId: party.uid,
                                            details: `${isMuted ? 'Unmuted' : 'Muted'} ${party.name} during 1:1 call`,
                                          },
                                          `${isMuted ? 'Unmuted' : 'Muted'} ${party.name}`
                                        )
                                      }
                                      className={`h-6 px-2 rounded text-[10px] font-semibold cursor-pointer ${
                                        isMuted
                                          ? 'bg-emerald-500/20 text-emerald-200'
                                          : 'bg-[#1D2130] text-zinc-200'
                                      }`}
                                    >
                                      {isMuted ? 'Unmute Chat' : 'Mute Chat'}
                                    </button>
                                  </div>
                                );
                              })}
                            </div>

                            {/* Temporary in-call chat messages */}
                            <div className="rounded-lg bg-[#0F1117] border border-white/[0.06] p-2.5 max-h-48 overflow-y-auto space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <p className="text-[10px] font-semibold text-zinc-400 uppercase tracking-wider inline-flex items-center gap-1">
                                  <Clock className="w-3 h-3 text-violet-300" />
                                  <span>Temporary Call Chat ({call.chat.length})</span>
                                </p>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedCallTranscriptId(call.callId);
                                    setActiveTab('messages');
                                    setMessageViewMode('call_temp');
                                  }}
                                  className="text-[10px] font-semibold text-violet-300 hover:text-violet-200 cursor-pointer"
                                >
                                  Inspect full transcript →
                                </button>
                              </div>
                              {call.chat.length === 0 ? (
                                <p className="text-[11px] text-zinc-500">
                                  No temporary messages yet — live messages will appear here immediately.
                                </p>
                              ) : (
                                call.chat.map((m) => (
                                  <div
                                    key={m.id}
                                    className="flex items-start justify-between gap-2 text-xs text-zinc-200"
                                  >
                                    <p className="min-w-0 break-words">
                                      <span className="font-mono-tabular text-[10px] text-zinc-500 mr-1.5">
                                        {formatTimeMs(m.createdAt)}
                                      </span>
                                      <span className="font-semibold text-white">{m.displayName}: </span>
                                      <span>{m.text}</span>
                                    </p>
                                    <span className="inline-flex items-center gap-1 shrink-0 text-[10px] text-zinc-400 mt-0.5">
                                      {m.keptPermanent ? (
                                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 font-semibold">
                                          <BookmarkCheck className="w-2.5 h-2.5" />
                                          <span>Kept</span>
                                        </span>
                                      ) : (
                                        <Clock className="w-2.5 h-2.5 text-violet-300" aria-label="Temporary" />
                                      )}
                                      {m.uid !== 'moderator' &&
                                        (m.seenAt ? (
                                          <CheckCheck className="w-3 h-3 text-[#4ADE80]" />
                                        ) : m.deliveredAt ? (
                                          <CheckCheck className="w-3 h-3 text-zinc-300" />
                                        ) : (
                                          <Check className="w-3 h-3 text-zinc-500" />
                                        ))}
                                    </span>
                                  </div>
                                ))
                              )}
                            </div>

                            {/* Send Moderator Notice into Call Chat */}
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                if (!draft.trim()) return;
                                void runServerAction(
                                  `cann_call_${call.callId}`,
                                  { action: 'call:announce', callId: call.callId, text: draft.trim() },
                                  {
                                    action: 'call:announce',
                                    targetType: 'room',
                                    targetId: call.callId,
                                    details: `Posted moderator notice in 1:1 call: "${draft.trim()}"`,
                                  },
                                  'Moderator notice sent to call chat'
                                ).then(() => {
                                  setCallNoticeDrafts((prev) => ({
                                    ...prev,
                                    [call.callId]: '',
                                  }));
                                });
                              }}
                              className="flex items-center gap-2"
                            >
                              <input
                                type="text"
                                maxLength={240}
                                value={draft}
                                onChange={(e) =>
                                  setCallNoticeDrafts((prev) => ({
                                    ...prev,
                                    [call.callId]: e.target.value,
                                  }))
                                }
                                placeholder="Send moderator notice into call chat..."
                                className="flex-1 min-w-0 h-8 px-3 rounded-lg bg-[#0F1117] border border-white/10 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-emerald-400"
                              />
                              <button
                                type="submit"
                                disabled={!draft.trim() || busyKey === `cann_call_${call.callId}`}
                                className="h-8 px-3 rounded-lg bg-emerald-400 text-zinc-950 font-semibold text-xs flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40"
                              >
                                <Send className="w-3 h-3" />
                                <span>Send Notice</span>
                              </button>
                            </form>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
                {/* Active Live Rooms */}
                <section className="rounded-xl bg-[#13151C] border border-white/[0.08] overflow-hidden">
                  <div className="px-4 py-3 border-b border-white/[0.06] flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Radio className="w-4 h-4 text-rose-400" />
                      <h2 className="font-display text-sm font-bold text-white">
                        Live Rooms ({overview?.liveRooms.length ?? 0})
                      </h2>
                    </div>
                    <span className="text-[11px] text-zinc-400">
                      Includes public & private rooms
                    </span>
                  </div>

                  {!overview || overview.liveRooms.length === 0 ? (
                    <div className="p-6 text-center text-xs text-zinc-400">
                      No active live rooms right now.
                    </div>
                  ) : (
                    <div className="divide-y divide-white/[0.06]">
                      {overview.liveRooms.map((room) => {
                        const draft = roomNoticeDrafts[room.id] || '';
                        return (
                          <div key={room.id} className="p-4 space-y-3">
                            <div className="flex flex-wrap items-start justify-between gap-3">
                              <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                  <span className="text-sm font-bold text-white truncate">
                                    {room.title}
                                  </span>
                                  {room.isPrivate && (
                                    <Lock className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                                  )}
                                </div>
                                <p className="text-[11px] text-zinc-400 font-mono-tabular mt-0.5">
                                  {room.isPrivate ? `Private (${room.accessCode})` : 'Public'} · {room.mode} · {room.participantCount} in room · Started {formatTimeMs(room.createdAt)}
                                  {room.game ? ` · Game: ${room.game.gameId} (${room.game.status})` : ''}
                                </p>
                              </div>

                              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={async () => {
                                    if (!room.whiteboard?.active) {
                                      await postAdminActionApi({
                                        action: 'room:wb-start',
                                        roomId: room.id,
                                      })
                                        .then((res) => {
                                          setRestOverview(res.overview);
                                          onOverviewUpdated(res.overview);
                                        })
                                        .catch(() => {});
                                    }
                                    setActiveWbRoomId(room.id);
                                  }}
                                  className={`h-8 px-3 rounded-lg border text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                                    room.whiteboard?.active
                                      ? 'bg-emerald-500/20 hover:bg-emerald-500/30 border-emerald-400/40 text-emerald-200'
                                      : 'bg-[#1B1F2B] hover:bg-[#242938] border-white/10 text-zinc-200'
                                  }`}
                                >
                                  <PenTool className="w-3.5 h-3.5" />
                                  <span>{room.whiteboard?.active ? 'Edit Board' : 'Whiteboard'}</span>
                                </button>

                                <button
                                  type="button"
                                  disabled={busyKey === `end_${room.id}`}
                                  onClick={() =>
                                    void runServerAction(
                                      `end_${room.id}`,
                                      { action: 'room:end', roomId: room.id, reason: 'Closed by moderator' },
                                      {
                                        action: 'room:end',
                                        targetType: 'room',
                                        targetId: room.id,
                                        details: `Terminated live room "${room.title}"`,
                                      },
                                      `Terminated room "${room.title}"`
                                    )
                                  }
                                  className="h-8 px-3 rounded-lg bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/35 text-rose-200 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                                >
                                  Terminate Room
                                </button>
                              </div>
                            </div>

                            {/* Participants */}
                            <div className="space-y-1.5">
                              <p className="text-[11px] font-semibold text-zinc-400">
                                Participants
                              </p>
                              <div className="divide-y divide-white/[0.04] rounded-lg border border-white/[0.06] bg-[#0F1117]">
                                {room.participants.map((p) => (
                                  <div
                                    key={p.uid}
                                    className="px-3 py-2 flex items-center justify-between gap-2"
                                  >
                                    <div className="min-w-0">
                                      <p className="text-xs font-semibold text-white truncate">
                                        {p.displayName}{' '}
                                        <span className="text-zinc-400 font-normal">
                                          @{p.username} · {p.role}
                                          {p.uid === room.hostUid ? ' · host' : ''}
                                          {p.camOn ? ' · cam' : ''}
                                          {p.micOn ? ' · mic' : ' · muted'}
                                        </span>
                                      </p>
                                    </div>
                                    <div className="flex items-center gap-1.5 shrink-0">
                                      <button
                                        type="button"
                                        title={p.micOn ? 'Mute mic' : 'Unmute mic'}
                                        disabled={busyKey === `mute_${room.id}_${p.uid}`}
                                        onClick={() =>
                                          void runServerAction(
                                            `mute_${room.id}_${p.uid}`,
                                            {
                                              action: 'room:mute',
                                              roomId: room.id,
                                              targetUid: p.uid,
                                              muted: p.micOn,
                                            },
                                            {
                                              action: 'room:mute',
                                              targetType: 'user',
                                              targetId: p.uid,
                                              details: `${p.micOn ? 'Muted' : 'Unmuted'} ${p.displayName} in "${room.title}"`,
                                            },
                                            `${p.micOn ? 'Muted' : 'Unmuted'} ${p.displayName}`
                                          )
                                        }
                                        className="h-7 px-2 rounded bg-[#1A1D27] hover:bg-[#252938] text-[11px] text-zinc-200 flex items-center gap-1 cursor-pointer"
                                      >
                                        <MicOff className="w-3 h-3" />
                                        <span>{p.micOn ? 'Mute' : 'Unmute'}</span>
                                      </button>
                                      {p.role === 'stage' && (
                                        <button
                                          type="button"
                                          disabled={busyKey === `watch_${room.id}_${p.uid}`}
                                          onClick={() =>
                                            void runServerAction(
                                              `watch_${room.id}_${p.uid}`,
                                              {
                                                action: 'room:move-watcher',
                                                roomId: room.id,
                                                targetUid: p.uid,
                                              },
                                              {
                                                action: 'room:move-watcher',
                                                targetType: 'user',
                                                targetId: p.uid,
                                                details: `Moved ${p.displayName} off stage in "${room.title}"`,
                                              },
                                              `Moved ${p.displayName} to watchers`
                                            )
                                          }
                                          className="h-7 px-2 rounded bg-[#1A1D27] hover:bg-[#252938] text-[11px] text-zinc-200 flex items-center gap-1 cursor-pointer"
                                        >
                                          <Eye className="w-3 h-3" />
                                          <span>Watch</span>
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        disabled={busyKey === `kick_${room.id}_${p.uid}`}
                                        onClick={() =>
                                          void runServerAction(
                                            `kick_${room.id}_${p.uid}`,
                                            {
                                              action: 'room:kick',
                                              roomId: room.id,
                                              targetUid: p.uid,
                                              reason: 'Removed by moderator',
                                            },
                                            {
                                              action: 'room:kick',
                                              targetType: 'user',
                                              targetId: p.uid,
                                              details: `Kicked ${p.displayName} from "${room.title}"`,
                                            },
                                            `Kicked ${p.displayName}`
                                          )
                                        }
                                        className="h-7 px-2 rounded bg-rose-600/20 hover:bg-rose-600/35 text-[11px] text-rose-200 flex items-center gap-1 cursor-pointer"
                                      >
                                        <UserX className="w-3 h-3" />
                                        <span>Kick</span>
                                      </button>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>

                            {/* Recent Room Chat */}
                            <div className="space-y-1.5">
                              <p className="text-[11px] font-semibold text-zinc-400">
                                Recent Chat ({room.chat.length})
                              </p>
                              <div className="max-h-32 overflow-y-auto rounded-lg border border-white/[0.06] bg-[#0F1117] px-3 py-2 space-y-1">
                                {room.chat.length === 0 ? (
                                  <p className="text-[11px] text-zinc-500">No chat messages yet</p>
                                ) : (
                                  room.chat.slice(-20).map((m) => (
                                    <p key={m.id} className="text-xs leading-snug">
                                      <span className="font-mono-tabular text-[10px] text-zinc-500 mr-1.5">
                                        {formatTimeMs(m.createdAt)}
                                      </span>
                                      <span className="font-semibold text-zinc-200 mr-1.5">
                                        {m.displayName}:
                                      </span>
                                      <span className="text-zinc-300 break-words">{m.text}</span>
                                    </p>
                                  ))
                                )}
                              </div>
                            </div>

                            {/* Send Moderator Notice */}
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                if (!draft.trim()) return;
                                void runServerAction(
                                  `ann_${room.id}`,
                                  { action: 'room:announce', roomId: room.id, text: draft.trim() },
                                  {
                                    action: 'room:announce',
                                    targetType: 'room',
                                    targetId: room.id,
                                    details: `Notice in "${room.title}": ${draft.trim()}`,
                                  },
                                  `Sent notice to "${room.title}"`
                                ).then(() => {
                                  setRoomNoticeDrafts((prev) => ({ ...prev, [room.id]: '' }));
                                });
                              }}
                              className="flex items-center gap-2"
                            >
                              <input
                                type="text"
                                maxLength={240}
                                value={draft}
                                onChange={(e) =>
                                  setRoomNoticeDrafts((prev) => ({
                                    ...prev,
                                    [room.id]: e.target.value,
                                  }))
                                }
                                placeholder="Send moderator notice to this room..."
                                className="flex-1 min-w-0 h-8 px-3 rounded-lg bg-[#0F1117] border border-white/10 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-400"
                              />
                              <button
                                type="submit"
                                disabled={!draft.trim() || busyKey === `ann_${room.id}`}
                                className="h-8 px-3 rounded-lg bg-amber-400 text-zinc-950 font-semibold text-xs flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40"
                              >
                                <Send className="w-3 h-3" />
                                <span>Send Notice</span>
                              </button>
                            </form>

                            {/* Moderator Invite User to Room */}
                            {(() => {
                              const inviteTarget = roomInviteTargets[room.id] || '';
                              const invitableUsers = combinedUsers.filter(
                                (u) => !room.participants.some((p) => p.uid === u.uid) && !u.bannedReason
                              );
                              return (
                                <div className="flex items-center gap-2">
                                  <select
                                    value={inviteTarget}
                                    onChange={(e) =>
                                      setRoomInviteTargets((prev) => ({
                                        ...prev,
                                        [room.id]: e.target.value,
                                      }))
                                    }
                                    className="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-[#0F1117] border border-white/10 text-xs text-white focus:outline-none focus:border-emerald-400"
                                  >
                                    <option value="">Select user to invite to this live...</option>
                                    {invitableUsers.map((u) => (
                                      <option key={u.uid} value={u.uid}>
                                        {u.displayName} (@{u.username}){u.online ? ' · Online' : ''}
                                      </option>
                                    ))}
                                  </select>
                                  <button
                                    type="button"
                                    disabled={!inviteTarget || busyKey === `inv_${room.id}`}
                                    onClick={() => {
                                      const u = invitableUsers.find((x) => x.uid === inviteTarget);
                                      void runServerAction(
                                        `inv_${room.id}`,
                                        { action: 'room:invite', roomId: room.id, targetUid: inviteTarget },
                                        {
                                          action: 'room:invite',
                                          targetType: 'room',
                                          targetId: room.id,
                                          details: `Invited ${u?.displayName || inviteTarget} to "${room.title}"`,
                                        },
                                        `Invited ${u?.displayName || 'user'} to "${room.title}"`
                                      ).then(() => {
                                        setRoomInviteTargets((prev) => ({ ...prev, [room.id]: '' }));
                                      });
                                    }}
                                    className="h-8 px-3 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-400/35 text-emerald-200 font-semibold text-xs flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40"
                                  >
                                    <UserPlus className="w-3 h-3" />
                                    <span>Invite</span>
                                  </button>
                                </div>
                              );
                            })()}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* Active Carrom Tables */}
                <section className="rounded-xl bg-[#13151C] border border-white/[0.08] overflow-hidden">
                  <div className="px-4 py-3 border-b border-white/[0.06] flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Gamepad2 className="w-4 h-4 text-emerald-400" />
                      <h2 className="font-display text-sm font-bold text-white">
                        Carrom Arena Tables ({overview?.carromMatches.length ?? 0})
                      </h2>
                    </div>
                    <span className="text-[11px] font-mono-tabular text-zinc-400">
                      Queue: {overview?.queueCount ?? 0} waiting
                    </span>
                  </div>

                  {!overview || overview.carromMatches.length === 0 ? (
                    <div className="p-6 text-center text-xs text-zinc-400">
                      No active Carrom matches right now.
                    </div>
                  ) : (
                    <div className="divide-y divide-white/[0.06]">
                      {overview.carromMatches.map((table) => {
                        const draft = carromNoticeDrafts[table.matchId] || '';
                        return (
                          <div key={table.matchId} className="p-4 space-y-3">
                            <div className="flex flex-wrap items-start justify-between gap-3">
                              <div className="min-w-0">
                                <p className="text-sm font-bold text-white">
                                  Table #{table.code}{' '}
                                  <span className="text-zinc-400 font-normal text-xs">
                                    · {table.mode} · {table.ruleset} · {table.status}
                                  </span>
                                </p>
                                <p className="text-[11px] text-zinc-400 font-mono-tabular mt-0.5">
                                  Score {table.pocketedCounts[0]}-{table.pocketedCounts[1]} · {table.shotsCount} shots · {table.players.length}/{table.maxPlayers} players · {table.spectators.length} spectators
                                </p>
                                <p className="text-[11px] text-zinc-300 mt-1">
                                  Players: {table.players.map((p) => `${p.displayName}${p.isBot ? ' (Bot)' : ''}`).join(', ')}
                                </p>
                              </div>
                              <button
                                type="button"
                                disabled={busyKey === `close_carrom_${table.matchId}`}
                                onClick={() =>
                                  void runServerAction(
                                    `close_carrom_${table.matchId}`,
                                    { action: 'carrom:close', matchId: table.matchId, reason: 'Closed by moderator' },
                                    {
                                      action: 'carrom:close',
                                      targetType: 'carrom',
                                      targetId: table.matchId,
                                      details: `Closed Carrom table #${table.code}`,
                                    },
                                    `Closed Carrom table #${table.code}`
                                  )
                                }
                                className="h-8 px-3 rounded-lg bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/35 text-rose-200 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                              >
                                Force Close
                              </button>
                            </div>

                            <div className="max-h-28 overflow-y-auto rounded-lg border border-white/[0.06] bg-[#0F1117] px-3 py-2 space-y-1">
                              {table.chat.length === 0 ? (
                                <p className="text-[11px] text-zinc-500">No table chat messages</p>
                              ) : (
                                table.chat.slice(-15).map((m) => (
                                  <p key={m.id} className="text-xs leading-snug">
                                    <span className="font-mono-tabular text-[10px] text-zinc-500 mr-1.5">
                                      {formatTimeMs(m.createdAt)}
                                    </span>
                                    <span className="font-semibold text-zinc-200 mr-1.5">
                                      {m.displayName}:
                                    </span>
                                    <span className="text-zinc-300 break-words">{m.text}</span>
                                  </p>
                                ))
                              )}
                            </div>

                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                if (!draft.trim()) return;
                                void runServerAction(
                                  `cann_${table.matchId}`,
                                  { action: 'carrom:announce', matchId: table.matchId, text: draft.trim() },
                                  {
                                    action: 'carrom:announce',
                                    targetType: 'carrom',
                                    targetId: table.matchId,
                                    details: `Notice on #${table.code}: ${draft.trim()}`,
                                  },
                                  `Sent notice to table #${table.code}`
                                ).then(() => {
                                  setCarromNoticeDrafts((prev) => ({
                                    ...prev,
                                    [table.matchId]: '',
                                  }));
                                });
                              }}
                              className="flex items-center gap-2"
                            >
                              <input
                                type="text"
                                maxLength={240}
                                value={draft}
                                onChange={(e) =>
                                  setCarromNoticeDrafts((prev) => ({
                                    ...prev,
                                    [table.matchId]: e.target.value,
                                  }))
                                }
                                placeholder="Send moderator notice to Carrom table..."
                                className="flex-1 min-w-0 h-8 px-3 rounded-lg bg-[#0F1117] border border-white/10 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-emerald-400"
                              />
                              <button
                                type="submit"
                                disabled={!draft.trim() || busyKey === `cann_${table.matchId}`}
                                className="h-8 px-3 rounded-lg bg-emerald-400 text-zinc-950 font-semibold text-xs flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40"
                              >
                                <Send className="w-3 h-3" />
                                <span>Send Notice</span>
                              </button>
                            </form>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>

              {/* Right Column: Live Activity & Chat Stream */}
              <section className="xl:col-span-5 rounded-xl bg-[#13151C] border border-white/[0.08] flex flex-col max-h-[760px] overflow-hidden">
                <div className="px-4 py-3 border-b border-white/[0.06] space-y-2.5 shrink-0">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <MessageSquare className="w-4 h-4 text-sky-400" />
                      <h2 className="font-display text-sm font-bold text-white">
                        Live Activity & Chat Feed
                      </h2>
                    </div>
                    <span className="font-mono-tabular text-[11px] text-zinc-400">
                      {filteredFeed.length} events
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                    {(
                      [
                        { id: 'all', label: 'All' },
                        { id: 'call_chat', label: 'Calls & Call Chat' },
                        { id: 'room_chat', label: 'Live Chat' },
                        { id: 'carrom_chat', label: 'Carrom Chat' },
                        { id: 'report', label: 'Reports' },
                        { id: 'moderation', label: 'Moderation' },
                      ] as Array<{ id: FeedFilter; label: string }>
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setFeedFilter(f.id)}
                        className={`h-7 px-2.5 rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                          feedFilter === f.id
                            ? 'bg-white text-zinc-950'
                            : 'bg-[#191C26] text-zinc-300 hover:bg-[#232736]'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-white/[0.05]">
                  {filteredFeed.length === 0 ? (
                    <div className="p-8 text-center text-xs text-zinc-400">
                      Live messages, room events, and reports will stream here in real time.
                    </div>
                  ) : (
                    filteredFeed.map((ev) => (
                      <div key={ev.id} className="px-4 py-2.5 space-y-1">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-semibold text-zinc-300 truncate">
                            {ev.channelTitle}
                            {ev.isPrivate ? ' (Private)' : ''} ·{' '}
                            <span className="text-zinc-400 font-normal">
                              {ev.kind.replace('_', ' ')}
                            </span>
                          </span>
                          <span className="font-mono-tabular text-zinc-500 shrink-0">
                            {formatTimeMs(ev.createdAt)}
                          </span>
                        </div>
                        <p className="text-xs text-zinc-100 leading-snug break-words">
                          <span className="font-bold text-white mr-1.5">{ev.displayName}:</span>
                          {ev.text}
                        </p>
                      </div>
                    ))
                  )}
                </div>
              </section>
            </div>
          </>
        )}

        {activeTab === 'messages' && (() => {
          const callTranscriptRows: AdminCallTranscriptRecord[] = [];
          const seenCallIds = new Set<string>();
          for (const c of overview?.activeCalls || []) {
            seenCallIds.add(c.callId);
            callTranscriptRows.push({
              callId: c.callId,
              callerUid: c.callerUid,
              callerName: c.callerName,
              callerPhoto: c.callerPhoto,
              calleeUid: c.calleeUid,
              calleeName: c.calleeName,
              calleePhoto: c.calleePhoto,
              mode: c.mode,
              status: c.status,
              startedAt: c.startedAt,
              acceptedAt: c.acceptedAt,
              endedAt: null,
              chat: c.chat,
            });
          }
          for (const c of overview?.callTranscripts || []) {
            if (seenCallIds.has(c.callId)) continue;
            seenCallIds.add(c.callId);
            callTranscriptRows.push(c);
          }
          callTranscriptRows.sort(
            (a, b) => (b.endedAt || b.startedAt) - (a.endedAt || a.startedAt)
          );

          const callSearchLower = callTempSearch.trim().toLowerCase();
          const filteredCallTranscripts = callTranscriptRows.filter((c) => {
            if (callTempFilter === 'live' && c.status === 'ended') return false;
            if (callTempFilter === 'ended' && c.status !== 'ended') return false;
            if (!callSearchLower) return true;
            return (
              c.callerName.toLowerCase().includes(callSearchLower) ||
              c.calleeName.toLowerCase().includes(callSearchLower) ||
              c.callerUid.toLowerCase().includes(callSearchLower) ||
              c.calleeUid.toLowerCase().includes(callSearchLower) ||
              c.chat.some((m) => m.text.toLowerCase().includes(callSearchLower))
            );
          });

          const activeSelectedCall =
            filteredCallTranscripts.find((c) => c.callId === selectedCallTranscriptId) ||
            filteredCallTranscripts[0] ||
            null;

          return (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMessageViewMode('threads')}
                  className={`h-8 px-3 rounded-lg text-xs font-semibold cursor-pointer ${
                    messageViewMode === 'threads'
                      ? 'bg-white text-zinc-950'
                      : 'bg-[#191C26] text-zinc-300 hover:bg-[#232736]'
                  }`}
                >
                  Conversation Threads ({conversations.length})
                </button>
                <button
                  type="button"
                  onClick={() => setMessageViewMode('call_temp')}
                  className={`h-8 px-3 rounded-lg text-xs font-semibold cursor-pointer flex items-center gap-1.5 ${
                    messageViewMode === 'call_temp'
                      ? 'bg-violet-500 text-white'
                      : 'bg-[#191C26] text-violet-200 hover:bg-violet-500/20'
                  }`}
                >
                  <Clock className="w-3.5 h-3.5" />
                  <span>Temporary Call Chats ({callTranscriptRows.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMessageViewMode('deleted_archive')}
                  className={`h-8 px-3 rounded-lg text-xs font-semibold cursor-pointer flex items-center gap-1.5 ${
                    messageViewMode === 'deleted_archive'
                      ? 'bg-rose-500 text-white'
                      : 'bg-[#191C26] text-rose-200 hover:bg-rose-500/20'
                  }`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>
                    All Deleted Messages
                    {deletedArchive.length > 0 ? ` (${deletedArchive.length})` : ''}
                  </span>
                </button>
              </div>

              {messageViewMode === 'deleted_archive' && (
                <button
                  type="button"
                  disabled={deletedArchiveLoading}
                  onClick={() => void loadDeletedArchive(conversations)}
                  className="h-8 px-3 rounded-lg bg-[#191C26] hover:bg-[#232736] text-xs font-semibold text-zinc-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${deletedArchiveLoading ? 'animate-spin' : ''}`} />
                  <span>Rescan Deleted</span>
                </button>
              )}
            </div>

            {messageViewMode === 'call_temp' ? (
              <section className="rounded-xl bg-[#13151C] border border-white/[0.08] overflow-hidden flex flex-col min-h-[480px] max-h-[720px]">
                <div className="px-4 py-3 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Phone className="w-4 h-4 text-violet-300" />
                    <div>
                      <h2 className="font-display text-sm font-bold text-white">
                        Temporary In-Call Chats ({filteredCallTranscripts.length})
                      </h2>
                      <p className="text-[11px] text-zinc-400">
                        Live &amp; ended 1:1 call messages — auto-deleted for users on hangup, retained here for admin oversight
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={callTempSearch}
                      onChange={(e) => setCallTempSearch(e.target.value)}
                      placeholder="Filter caller or message..."
                      className="h-7 w-44 px-2.5 rounded-lg bg-[#0F1117] border border-white/10 text-[11px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/30"
                    />
                    <div className="flex items-center gap-1">
                      {(
                        [
                          { id: 'all', label: 'All' },
                          { id: 'live', label: 'Live Now' },
                          { id: 'ended', label: 'Ended Calls' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setCallTempFilter(opt.id)}
                          className={`h-7 px-2.5 rounded text-[11px] font-semibold cursor-pointer ${
                            callTempFilter === opt.id
                              ? 'bg-white text-zinc-950'
                              : 'bg-[#191C26] text-zinc-300 hover:bg-[#232736]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex-1 min-h-0 grid grid-cols-1 sm:grid-cols-12">
                  <div className="sm:col-span-5 border-b sm:border-b-0 sm:border-r border-white/[0.06] overflow-y-auto divide-y divide-white/[0.05]">
                    {filteredCallTranscripts.length === 0 ? (
                      <p className="p-6 text-xs text-zinc-400 text-center">
                        No live or recent call transcripts match this filter.
                      </p>
                    ) : (
                      filteredCallTranscripts.map((c) => {
                        const isSelected = activeSelectedCall?.callId === c.callId;
                        const isLive = c.status !== 'ended';
                        const keptCount = c.chat.filter((m) => m.keptPermanent).length;
                        const lastMsg = c.chat.length > 0 ? c.chat[c.chat.length - 1] : null;
                        return (
                          <button
                            key={c.callId}
                            type="button"
                            onClick={() => setSelectedCallTranscriptId(c.callId)}
                            className={`w-full p-3 text-left transition-colors cursor-pointer space-y-1 ${
                              isSelected ? 'bg-[#1D212E]' : 'hover:bg-[#171A24]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-xs font-bold text-white truncate">
                                {c.callerName} ↔ {c.calleeName}
                              </p>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase shrink-0 ${
                                  isLive
                                    ? 'bg-emerald-500/20 border border-emerald-400/40 text-emerald-300'
                                    : 'bg-zinc-700/40 border border-white/10 text-zinc-300'
                                }`}
                              >
                                {isLive ? 'Live' : 'Ended'}
                              </span>
                            </div>
                            <p className="text-[11px] text-zinc-400 truncate">
                              {lastMsg ? `${lastMsg.displayName}: ${lastMsg.text}` : 'No temporary messages sent'}
                            </p>
                            <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-zinc-500 font-mono-tabular">
                              <span>{c.mode.toUpperCase()}</span>
                              <span>· {formatTimeMs(c.endedAt || c.startedAt)}</span>
                              <span>· {c.chat.length} msg{c.chat.length === 1 ? '' : 's'}</span>
                              {keptCount > 0 && (
                                <span className="text-emerald-300 font-semibold">
                                  · {keptCount} kept
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>

                  <div className="sm:col-span-7 flex flex-col min-h-0 bg-[#0F1117]">
                    {!activeSelectedCall ? (
                      <p className="text-xs text-zinc-500 text-center py-12">
                        Select a call on the left to inspect its temporary call messages.
                      </p>
                    ) : (
                      <>
                        <div className="px-4 py-2.5 border-b border-white/[0.06] bg-[#141722] flex flex-wrap items-center justify-between gap-2 shrink-0">
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-white truncate">
                              {activeSelectedCall.callerName} ↔ {activeSelectedCall.calleeName}
                            </p>
                            <p className="text-[11px] text-zinc-400 font-mono-tabular">
                              {activeSelectedCall.mode.toUpperCase()} · Started{' '}
                              {formatTimeMs(activeSelectedCall.startedAt)}
                              {activeSelectedCall.endedAt
                                ? ` · Ended ${formatTimeMs(activeSelectedCall.endedAt)}${
                                    activeSelectedCall.endReason ? ` (${activeSelectedCall.endReason})` : ''
                                  }`
                                : ' · Call active'}
                            </p>
                          </div>
                          {activeSelectedCall.status !== 'ended' && (
                            <button
                              type="button"
                              disabled={busyKey === `call_end_${activeSelectedCall.callId}`}
                              onClick={() =>
                                void runServerAction(
                                  `call_end_${activeSelectedCall.callId}`,
                                  {
                                    action: 'call:end',
                                    callId: activeSelectedCall.callId,
                                    reason: 'Ended by moderator',
                                  },
                                  {
                                    action: 'call:end',
                                    targetType: 'room',
                                    targetId: activeSelectedCall.callId,
                                    details: `Terminated 1:1 ${activeSelectedCall.mode} call between ${activeSelectedCall.callerName} and ${activeSelectedCall.calleeName}`,
                                  },
                                  `Ended call between ${activeSelectedCall.callerName} & ${activeSelectedCall.calleeName}`
                                )
                              }
                              className="h-7 px-2.5 rounded-lg bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/35 text-rose-200 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                            >
                              End Call
                            </button>
                          )}
                        </div>

                        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2">
                          {activeSelectedCall.chat.length === 0 ? (
                            <p className="text-xs text-zinc-500 text-center py-10">
                              No temporary messages were sent in this call.
                            </p>
                          ) : (
                            activeSelectedCall.chat.map((tm) => {
                              const isMod = tm.uid === 'moderator';
                              return (
                                <div
                                  key={tm.id}
                                  className={`p-2.5 rounded-lg border space-y-1 ${
                                    isMod
                                      ? 'bg-amber-500/10 border-amber-400/30'
                                      : tm.keptPermanent
                                        ? 'bg-[#151A26] border-emerald-400/35'
                                        : 'bg-[#151822] border-dashed border-violet-400/30'
                                  }`}
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      <span className="text-[11px] font-bold text-white truncate">
                                        {tm.displayName}
                                      </span>
                                      <span className="text-[10px] font-mono-tabular text-zinc-400">
                                        {formatTimeMs(tm.createdAt)}
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-1.5 shrink-0">
                                      {tm.keptPermanent ? (
                                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/30 text-[10px] font-semibold text-emerald-300 inline-flex items-center gap-1">
                                          <BookmarkCheck className="w-3 h-3" />
                                          <span>
                                            Kept{tm.keptByUid ? ` by ${resolveUserLabel(tm.keptByUid)}` : ''}
                                          </span>
                                        </span>
                                      ) : !isMod ? (
                                        <span className="px-1.5 py-0.5 rounded bg-violet-500/15 border border-violet-400/30 text-[10px] font-semibold text-violet-200 inline-flex items-center gap-1">
                                          <Clock className="w-2.5 h-2.5" />
                                          <span>Temporary</span>
                                        </span>
                                      ) : null}
                                      {!isMod &&
                                        (tm.seenAt ? (
                                          <CheckCheck className="w-3.5 h-3.5 text-[#4ADE80]" aria-label="Seen" />
                                        ) : tm.deliveredAt ? (
                                          <CheckCheck className="w-3.5 h-3.5 text-zinc-300" aria-label="Delivered" />
                                        ) : (
                                          <Check className="w-3.5 h-3.5 text-zinc-500" aria-label="Sent" />
                                        ))}
                                    </div>
                                  </div>
                                  <p className="text-xs text-zinc-100 break-words">{tm.text}</p>
                                </div>
                              );
                            })
                          )}
                        </div>

                        {activeSelectedCall.status !== 'ended' && (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              const draft = (callNoticeDrafts[activeSelectedCall.callId] || '').trim();
                              if (!draft) return;
                              void runServerAction(
                                `cann_call_${activeSelectedCall.callId}`,
                                {
                                  action: 'call:announce',
                                  callId: activeSelectedCall.callId,
                                  text: draft,
                                },
                                {
                                  action: 'call:announce',
                                  targetType: 'room',
                                  targetId: activeSelectedCall.callId,
                                  details: `Posted moderator notice in 1:1 call: "${draft}"`,
                                },
                                'Moderator notice sent to call chat'
                              ).then(() => {
                                setCallNoticeDrafts((prev) => ({
                                  ...prev,
                                  [activeSelectedCall.callId]: '',
                                }));
                              });
                            }}
                            className="p-3 border-t border-white/[0.06] bg-[#12141C] flex items-center gap-2 shrink-0"
                          >
                            <input
                              type="text"
                              maxLength={240}
                              value={callNoticeDrafts[activeSelectedCall.callId] || ''}
                              onChange={(e) =>
                                setCallNoticeDrafts((prev) => ({
                                  ...prev,
                                  [activeSelectedCall.callId]: e.target.value,
                                }))
                              }
                              placeholder="Send moderator notice into live call chat..."
                              className="flex-1 min-w-0 h-8 px-3 rounded-lg bg-[#0F1117] border border-white/10 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-emerald-400"
                            />
                            <button
                              type="submit"
                              disabled={
                                !(callNoticeDrafts[activeSelectedCall.callId] || '').trim() ||
                                busyKey === `cann_call_${activeSelectedCall.callId}`
                              }
                              className="h-8 px-3 rounded-lg bg-emerald-400 text-zinc-950 font-semibold text-xs flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40"
                            >
                              <Send className="w-3 h-3" />
                              <span>Send Notice</span>
                            </button>
                          </form>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </section>
            ) : messageViewMode === 'deleted_archive' ? (
              <section className="rounded-xl bg-[#13151C] border border-white/[0.08] overflow-hidden">
                <div className="px-4 py-3 border-b border-white/[0.06] flex items-center justify-between">
                  <div>
                    <h2 className="font-display text-sm font-bold text-white">
                      Deleted Messages &amp; Cleared Conversations Archive ({deletedArchive.length})
                    </h2>
                    <p className="text-[11px] text-zinc-400">
                      Includes Delete for me, Delete for everyone, Moderator removals, and messages cleared when a user deleted a conversation.
                    </p>
                  </div>
                </div>

                {deletedArchiveLoading ? (
                  <p className="p-8 text-center text-xs text-zinc-400">
                    Scanning conversations for deleted messages...
                  </p>
                ) : deletedArchive.length === 0 ? (
                  <p className="p-8 text-center text-xs text-zinc-400">
                    No deleted or hidden messages found across direct conversations.
                  </p>
                ) : (
                  <div className="divide-y divide-white/[0.06] max-h-[680px] overflow-y-auto">
                    {deletedArchive.map(({ conversation, message: msg, reasons }) => {
                      const displayText = msg.archivedText || msg.text;
                      const displayMedia = msg.archivedMediaUrl || msg.mediaUrl;
                      const convoTitle = conversation.participants.map(resolveUserLabel).join(' ↔ ');
                      return (
                        <div
                          key={`${conversation.id}_${msg.id}`}
                          className="p-4 flex flex-wrap items-start justify-between gap-3 hover:bg-[#171A24]"
                        >
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-bold text-white">
                                {resolveUserLabel(msg.senderId)}
                              </span>
                              <span className="text-[11px] text-zinc-400">
                                in {convoTitle}
                              </span>
                              <span className="text-[11px] font-mono-tabular text-zinc-500">
                                · Sent {formatFirestoreTs(msg.createdAt)}
                                {msg.deletedAt ? ` · Deleted ${formatFirestoreTs(msg.deletedAt)}` : ''}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              {reasons.map((r) => (
                                <span
                                  key={r}
                                  className="px-2 py-0.5 rounded bg-rose-500/15 border border-rose-500/30 text-[10px] font-semibold text-rose-200"
                                >
                                  {r}
                                </span>
                              ))}
                              {msg.deletedByUid && (
                                <span className="px-2 py-0.5 rounded bg-white/[0.06] text-[10px] text-zinc-300">
                                  Actor: {resolveUserLabel(msg.deletedByUid)}
                                </span>
                              )}
                            </div>

                            {displayMedia &&
                              (displayMedia.startsWith('data:audio/') ? (
                                <audio controls src={displayMedia} className="w-full max-w-xs h-9" />
                              ) : (
                                <img
                                  src={displayMedia}
                                  alt="Archived deleted attachment"
                                  referrerPolicy="no-referrer"
                                  className="max-h-36 rounded object-cover"
                                />
                              ))}

                            {displayText ? (
                              <p className="text-xs text-zinc-100 break-words bg-[#0F1117] border border-white/[0.06] rounded-lg px-3 py-2">
                                {displayText}
                              </p>
                            ) : !displayMedia ? (
                              <p className="text-[11px] italic text-zinc-500">
                                Deleted prior to content archiving
                              </p>
                            ) : null}
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              setSelectedConvoId(conversation.id);
                              setMessageViewMode('threads');
                            }}
                            className="h-8 px-3 rounded-lg bg-[#1C202E] hover:bg-[#252A3C] text-xs font-semibold text-zinc-200 shrink-0 cursor-pointer"
                          >
                            Open Thread
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                {/* DM Conversations & Messages */}
                <section className="lg:col-span-7 rounded-xl bg-[#13151C] border border-white/[0.08] overflow-hidden flex flex-col min-h-[480px] max-h-[720px]">
                  {(() => {
                    const selectedConvo =
                      conversations.find((c) => c.id === selectedConvoId) || null;
                    const clearedMapMs: Record<string, number> = {};
                    if (selectedConvo?.clearedAtByUid) {
                      for (const [uid, ts] of Object.entries(selectedConvo.clearedAtByUid)) {
                        const ms = getTimestampMs(ts);
                        if (ms) clearedMapMs[uid] = ms;
                      }
                    }
                    const isMsgDeletedOrCleared = (m: MessageRecord) => {
                      if (m.deletedForEveryone || m.deletedByAdmin) return true;
                      if (m.hiddenForUids && m.hiddenForUids.length > 0) return true;
                      const mMs = getTimestampMs(m.createdAt);
                      if (mMs && Object.values(clearedMapMs).some((cMs) => mMs <= cMs)) return true;
                      return false;
                    };
                    const deletedInConvoCount = convoMessages.filter(isMsgDeletedOrCleared).length;
                    const shownMessages =
                      threadMsgFilter === 'deleted'
                        ? convoMessages.filter(isMsgDeletedOrCleared)
                        : convoMessages;
                    const q = convoSearch.trim().toLowerCase();
                    const filteredConversations = conversations.filter((c) => {
                      if (!q) return true;
                      const label = c.participants.map(resolveUserLabel).join(' ').toLowerCase();
                      return (
                        label.includes(q) ||
                        (c.lastMessage || '').toLowerCase().includes(q) ||
                        c.id.toLowerCase().includes(q)
                      );
                    });

                    return (
                      <>
                        <div className="px-4 py-3 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
                          <h2 className="font-display text-sm font-bold text-white">
                            Direct Conversations ({conversations.length})
                          </h2>
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={convoSearch}
                              onChange={(e) => setConvoSearch(e.target.value)}
                              placeholder="Filter participant..."
                              className="h-7 w-40 px-2.5 rounded-lg bg-[#0F1117] border border-white/10 text-[11px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/30"
                            />
                            {selectedConvoId && (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => setThreadMsgFilter('all')}
                                  className={`h-7 px-2 rounded text-[11px] font-semibold cursor-pointer ${
                                    threadMsgFilter === 'all'
                                      ? 'bg-white text-zinc-950'
                                      : 'bg-[#191C26] text-zinc-300'
                                  }`}
                                >
                                  All ({convoMessages.length})
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setThreadMsgFilter('deleted')}
                                  className={`h-7 px-2 rounded text-[11px] font-semibold cursor-pointer ${
                                    threadMsgFilter === 'deleted'
                                      ? 'bg-rose-500 text-white'
                                      : 'bg-[#191C26] text-rose-200'
                                  }`}
                                >
                                  Deleted ({deletedInConvoCount})
                                </button>
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="flex-1 min-h-0 grid grid-cols-1 sm:grid-cols-12">
                          <div className="sm:col-span-5 border-b sm:border-b-0 sm:border-r border-white/[0.06] overflow-y-auto divide-y divide-white/[0.05]">
                            {filteredConversations.length === 0 ? (
                              <p className="p-4 text-xs text-zinc-400">
                                No direct conversations found.
                              </p>
                            ) : (
                              filteredConversations.map((c) => {
                                const active = selectedConvoId === c.id;
                                const names = c.participants.map(resolveUserLabel).join(' ↔ ');
                                const deletedByUids = Array.from(
                                  new Set([
                                    ...(c.hiddenForUids || []),
                                    ...Object.keys(c.clearedAtByUid || {}),
                                  ])
                                );
                                return (
                                  <button
                                    key={c.id}
                                    type="button"
                                    onClick={() => setSelectedConvoId(c.id)}
                                    className={`w-full p-3 text-left transition-colors cursor-pointer ${
                                      active ? 'bg-[#1D212E]' : 'hover:bg-[#171A24]'
                                    }`}
                                  >
                                    <p className="text-xs font-bold text-white truncate">{names}</p>
                                    <p className="text-[11px] text-zinc-400 truncate mt-0.5">
                                      {c.lastMessage || 'No messages'}
                                    </p>
                                    <div className="flex flex-wrap items-center gap-1.5 mt-1">
                                      <span className="text-[10px] font-mono-tabular text-zinc-500">
                                        {formatFirestoreTs(c.updatedAt)}
                                      </span>
                                      {deletedByUids.length > 0 && (
                                        <span className="px-1.5 py-0.5 rounded bg-rose-500/15 border border-rose-500/30 text-[10px] font-semibold text-rose-200">
                                          Deleted by{' '}
                                          {deletedByUids.map(resolveUserLabel).join(', ')}
                                        </span>
                                      )}
                                    </div>
                                  </button>
                                );
                              })
                            )}
                          </div>

                          <div className="sm:col-span-7 overflow-y-auto p-3 space-y-2.5 bg-[#0F1117]">
                            {!selectedConvoId ? (
                              <p className="text-xs text-zinc-500 text-center py-10">
                                Select a conversation on the left to inspect its messages.
                              </p>
                            ) : messagesLoading ? (
                              <p className="text-xs text-zinc-400 text-center py-10">
                                Loading messages...
                              </p>
                            ) : shownMessages.length === 0 ? (
                              <p className="text-xs text-zinc-500 text-center py-10">
                                {threadMsgFilter === 'deleted'
                                  ? 'No deleted messages in this conversation.'
                                  : 'No messages in this conversation.'}
                              </p>
                            ) : (
                              shownMessages.map((msg) => {
                                const displayText = msg.archivedText || msg.text;
                                const displayMedia = msg.archivedMediaUrl || msg.mediaUrl;
                                const hiddenBy = msg.hiddenForUids || [];
                                const msgMs = getTimestampMs(msg.createdAt);
                                const clearedByUsers = Object.entries(clearedMapMs)
                                  .filter(([, cMs]) => Boolean(msgMs && msgMs <= cMs))
                                  .map(([uid]) => uid);
                                const isDeleted = isMsgDeletedOrCleared(msg);

                                return (
                                  <div
                                    key={msg.id}
                                    className={`p-2.5 rounded-lg border flex items-start justify-between gap-2 ${
                                      isDeleted
                                        ? 'bg-[#1B1319] border-rose-500/25'
                                        : 'bg-[#151822] border-white/[0.06]'
                                    }`}
                                  >
                                    <div className="min-w-0 space-y-1.5">
                                      <p className="text-[11px] text-zinc-400">
                                        <span className="font-semibold text-zinc-200">
                                          {resolveUserLabel(msg.senderId)}
                                        </span>{' '}
                                        · {formatFirestoreTs(msg.createdAt)}
                                      </p>

                                      <div className="flex flex-wrap items-center gap-1">
                                        {msg.deletedByAdmin && (
                                          <span className="px-1.5 py-0.5 rounded bg-rose-500/20 border border-rose-500/40 text-[10px] font-semibold text-rose-200">
                                            Removed by Moderator
                                          </span>
                                        )}
                                        {msg.deletedForEveryone && !msg.deletedByAdmin && (
                                          <span className="px-1.5 py-0.5 rounded bg-rose-500/15 border border-rose-500/30 text-[10px] font-semibold text-rose-200">
                                            Deleted for everyone
                                            {msg.deletedByUid
                                              ? ` by ${resolveUserLabel(msg.deletedByUid)}`
                                              : ''}
                                          </span>
                                        )}
                                        {hiddenBy.length > 0 && (
                                          <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-[10px] font-semibold text-amber-200">
                                            Deleted for me by{' '}
                                            {hiddenBy.map(resolveUserLabel).join(', ')}
                                          </span>
                                        )}
                                        {clearedByUsers.length > 0 && (
                                          <span className="px-1.5 py-0.5 rounded bg-violet-500/15 border border-violet-500/30 text-[10px] font-semibold text-violet-200">
                                            Cleared convo ({clearedByUsers.map(resolveUserLabel).join(', ')})
                                          </span>
                                        )}
                                        {msg.callEvent && (
                                          <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 text-[10px] font-semibold text-sky-200">
                                            Call log
                                          </span>
                                        )}
                                      </div>

                                      {displayMedia &&
                                        (displayMedia.startsWith('data:audio/') ? (
                                          <audio
                                            controls
                                            src={displayMedia}
                                            className="w-full max-w-xs h-9"
                                          />
                                        ) : (
                                          <img
                                            src={displayMedia}
                                            alt="Shared attachment"
                                            referrerPolicy="no-referrer"
                                            className="max-h-36 rounded object-cover"
                                          />
                                        ))}

                                      {displayText ? (
                                        <p className="text-xs text-zinc-100 break-words">
                                          {displayText}
                                        </p>
                                      ) : msg.deletedForEveryone && !displayMedia ? (
                                        <p className="text-[11px] italic text-zinc-500">
                                          Deleted prior to content archiving
                                        </p>
                                      ) : null}
                                    </div>

                                    {!msg.deletedForEveryone && (
                                      <button
                                        type="button"
                                        disabled={busyKey === `msg_${msg.id}`}
                                        onClick={() => void handleDeleteDirectMessage(msg)}
                                        title="Hide message from users (preserved in admin archive)"
                                        className="h-7 px-2 rounded bg-rose-600/20 hover:bg-rose-600/35 text-rose-200 text-[11px] flex items-center gap-1 shrink-0 cursor-pointer"
                                      >
                                        <Trash2 className="w-3 h-3" />
                                        <span>Delete</span>
                                      </button>
                                    )}
                                  </div>
                                );
                              })
                            )}
                          </div>
                        </div>
                      </>
                    );
                  })()}
                </section>

                {/* Pre-Match Reactions */}
                <section className="lg:col-span-5 rounded-xl bg-[#13151C] border border-white/[0.08] overflow-hidden flex flex-col max-h-[720px]">
              <div className="px-4 py-3 border-b border-white/[0.06] flex items-center justify-between">
                <h2 className="font-display text-sm font-bold text-white">
                  Recent Reactions & Notes ({reactions.length})
                </h2>
              </div>
              <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-white/[0.06]">
                {reactions.length === 0 ? (
                  <p className="p-6 text-xs text-zinc-400 text-center">No recent reactions.</p>
                ) : (
                  reactions.map((r) => (
                    <div key={r.id} className="p-3.5 flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <p className="text-xs font-semibold text-white truncate">
                          {r.fromName} → {resolveUserLabel(r.toUid)}
                        </p>
                        <p className="text-[11px] text-zinc-400">
                          {r.kind} · {r.status} · {formatFirestoreTs(r.createdAt)}
                        </p>
                        <p className="text-xs text-zinc-200 break-words">
                          {r.emoji ? `${r.emoji} ` : ''}
                          {r.message}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={busyKey === `react_${r.id}`}
                        onClick={() => void handleDeleteReaction(r)}
                        className="h-7 px-2 rounded bg-rose-600/20 hover:bg-rose-600/35 text-rose-200 text-[11px] flex items-center gap-1 shrink-0 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Remove</span>
                      </button>
                    </div>
                  ))
                )}
              </div>
            </section>
              </div>
            )}
          </div>
          );
        })()}

        {activeTab === 'reports' && (
          <div className="space-y-5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-300" />
                <h2 className="font-display text-sm font-bold text-white">
                  Safety Reports Queue
                </h2>
              </div>
              <div className="flex items-center gap-1.5">
                {(['open', 'all'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setReportsFilter(f)}
                    className={`h-8 px-3 rounded-lg text-xs font-semibold capitalize cursor-pointer ${
                      reportsFilter === f
                        ? 'bg-white text-zinc-950'
                        : 'bg-[#191C26] text-zinc-300 hover:bg-[#232736]'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>

            <section className="rounded-xl bg-[#13151C] border border-white/[0.08] overflow-hidden">
              <div className="px-4 py-3 border-b border-white/[0.06]">
                <h3 className="text-xs font-bold text-zinc-200">
                  General Reports ({filteredModerationReports.length})
                </h3>
              </div>
              {filteredModerationReports.length === 0 ? (
                <p className="p-6 text-center text-xs text-zinc-400">
                  No {reportsFilter === 'open' ? 'open ' : ''}reports in queue.
                </p>
              ) : (
                <div className="divide-y divide-white/[0.06]">
                  {filteredModerationReports.map((rep) => {
                    const id = rep.id || '';
                    return (
                      <div key={id} className="p-4 space-y-3">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 space-y-0.5">
                            <p className="text-xs font-bold text-white">
                              [{rep.category.toUpperCase()}] {resolveUserLabel(rep.reporterUid)} reported{' '}
                              {resolveUserLabel(rep.targetUid)}
                            </p>
                            <p className="text-[11px] text-zinc-400">
                              Context: {rep.contextSummary || rep.contextId} · Status: {rep.status} ·{' '}
                              {formatFirestoreTs(rep.createdAt)}
                            </p>
                          </div>
                          {rep.targetUid !== 'system' && rep.targetUid !== 'reported_content' && (
                            <button
                              type="button"
                              onClick={() => {
                                setBanTargetUser({
                                  uid: rep.targetUid,
                                  displayName: resolveUserLabel(rep.targetUid),
                                });
                                setBanReasonDraft(rep.reason);
                              }}
                              className="h-7 px-2.5 rounded bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/30 text-rose-200 text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              <Ban className="w-3 h-3" />
                              <span>Suspend Target</span>
                            </button>
                          )}
                        </div>

                        <p className="text-xs text-zinc-200 bg-[#0F1117] border border-white/[0.06] rounded-lg px-3 py-2">
                          Reason: {rep.reason}
                        </p>

                        {rep.status === 'open' ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="text"
                              maxLength={300}
                              value={resolutionNotes[id] || ''}
                              onChange={(e) =>
                                setResolutionNotes((prev) => ({ ...prev, [id]: e.target.value }))
                              }
                              placeholder="Resolution note (optional)..."
                              className="flex-1 min-w-[200px] h-8 px-3 rounded-lg bg-[#0F1117] border border-white/10 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/30"
                            />
                            <button
                              type="button"
                              disabled={busyKey === `rep_${id}`}
                              onClick={() => void handleUpdateReport(rep, 'resolved')}
                              className="h-8 px-3 rounded-lg bg-emerald-400 text-zinc-950 font-semibold text-xs whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              Resolve
                            </button>
                            <button
                              type="button"
                              disabled={busyKey === `rep_${id}`}
                              onClick={() => void handleUpdateReport(rep, 'dismissed')}
                              className="h-8 px-3 rounded-lg bg-[#1E222E] text-zinc-200 hover:bg-[#282D3D] font-semibold text-xs whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              Dismiss
                            </button>
                          </div>
                        ) : (
                          <p className="text-[11px] text-zinc-400">
                            Reviewed by {resolveUserLabel(rep.reviewedByUid)} · Note: {rep.resolutionNote || '—'}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Carrom Reports */}
            <section className="rounded-xl bg-[#13151C] border border-white/[0.08] overflow-hidden">
              <div className="px-4 py-3 border-b border-white/[0.06]">
                <h3 className="text-xs font-bold text-zinc-200">
                  Carrom Arena Reports ({carromReports.length})
                </h3>
              </div>
              {carromReports.length === 0 ? (
                <p className="p-6 text-center text-xs text-zinc-400">No Carrom reports filed.</p>
              ) : (
                <div className="divide-y divide-white/[0.06]">
                  {carromReports.map((cr) => (
                    <div
                      key={cr.id}
                      className="p-4 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-xs font-bold text-white">
                          {resolveUserLabel(cr.reporterUid)} reported {resolveUserLabel(cr.targetUid)}
                        </p>
                        <p className="text-[11px] text-zinc-400">
                          Match: {cr.matchId} · {cr.reason} · {formatFirestoreTs(cr.createdAt)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setBanTargetUser({
                            uid: cr.targetUid,
                            displayName: resolveUserLabel(cr.targetUid),
                          });
                          setBanReasonDraft(cr.reason);
                        }}
                        className="h-7 px-2.5 rounded bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/30 text-rose-200 text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Ban className="w-3 h-3" />
                        <span>Suspend Target</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {activeTab === 'users' && (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            {/* Users Directory */}
            <section className="xl:col-span-8 rounded-xl bg-[#13151C] border border-white/[0.08] overflow-hidden">
              <div className="px-4 py-3 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-display text-sm font-bold text-white">
                  Accounts Directory ({combinedUsers.length})
                </h2>
                <div className="relative w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    placeholder="Search name, @handle, UID..."
                    className="w-full h-8 pl-8 pr-3 rounded-lg bg-[#0F1117] border border-white/10 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/30"
                  />
                </div>
              </div>

              <div className="divide-y divide-white/[0.06] max-h-[620px] overflow-y-auto">
                {combinedUsers.map((u) => {
                  const isSelf = u.uid === adminUid;
                  return (
                    <div
                      key={u.uid}
                      className="px-4 py-3 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-full overflow-hidden bg-[#1D202A] shrink-0">
                          {u.photoUrl && (
                            <img
                              src={u.photoUrl}
                              alt={u.displayName}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-white truncate inline-flex items-center gap-1.5">
                            <PresenceDot online={u.online} />
                            <span>{u.displayName}</span>
                            <span className="font-normal text-zinc-400">@{u.username}</span>
                            {isSelf && (
                              <span className="text-amber-300 font-semibold"> · You</span>
                            )}
                          </p>
                          <p className="text-[11px] font-mono-tabular text-zinc-500 truncate">
                            {u.uid}
                            {u.muted ? ' · Chat Muted' : ''}
                            {u.bannedReason ? ` · Suspended: ${u.bannedReason}` : ''}
                          </p>
                        </div>
                      </div>

                      {!isSelf && (
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          {adminsList.some((a) => a.uid === u.uid) ? (
                            <span className="h-8 px-2.5 rounded-lg bg-amber-400/15 border border-amber-400/35 text-amber-300 text-xs font-semibold flex items-center gap-1">
                              <ShieldCheck className="w-3.5 h-3.5" />
                              <span>Admin</span>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setNewModUid(u.uid);
                                setNewModName(u.displayName);
                                setNewModEmail('');
                              }}
                              title="Pre-fill UID & Name in Grant Moderator Access form"
                              className="h-8 px-2.5 rounded-lg bg-[#1B1F2B] hover:bg-amber-400/20 text-amber-200 text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              <Shield className="w-3.5 h-3.5" />
                              <span>Select for Admin</span>
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={busyKey === `gmute_${u.uid}`}
                            onClick={() =>
                              void runServerAction(
                                `gmute_${u.uid}`,
                                {
                                  action: 'user:global-mute',
                                  targetUid: u.uid,
                                  muted: !u.muted,
                                },
                                {
                                  action: 'user:global-mute',
                                  targetType: 'user',
                                  targetId: u.uid,
                                  details: `${u.muted ? 'Unmuted' : 'Muted'} ${u.displayName} in room/game chats`,
                                },
                                u.muted
                                  ? `Unmuted ${u.displayName}`
                                  : `Muted ${u.displayName} in room chats`
                              )
                            }
                            className={`h-8 px-2.5 rounded-lg text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer ${
                              u.muted
                                ? 'bg-amber-400 text-zinc-950'
                                : 'bg-[#1B1F2B] hover:bg-[#262B3C] text-zinc-200'
                            }`}
                          >
                            <VolumeX className="w-3.5 h-3.5" />
                            <span>{u.muted ? 'Unmute' : 'Mute Chat'}</span>
                          </button>

                          {u.bannedReason ? (
                            <button
                              type="button"
                              disabled={busyKey === `unban_${u.uid}`}
                              onClick={() => void handleUnbanUser(u.uid, u.displayName)}
                              className="h-8 px-2.5 rounded-lg bg-emerald-400/20 hover:bg-emerald-400/35 border border-emerald-400/35 text-emerald-200 text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              <UserCheck className="w-3.5 h-3.5" />
                              <span>Restore</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setBanTargetUser({ uid: u.uid, displayName: u.displayName });
                                setBanReasonDraft('');
                              }}
                              className="h-8 px-2.5 rounded-lg bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/30 text-rose-200 text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              <Ban className="w-3.5 h-3.5" />
                              <span>Suspend</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Moderator Role Management */}
            <section className="xl:col-span-4 rounded-xl bg-[#13151C] border border-white/[0.08] p-4 space-y-4 self-start">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-300" />
                <h2 className="font-display text-sm font-bold text-white">
                  Moderators & Admins
                </h2>
              </div>

              <p className="text-[11px] text-zinc-400 leading-relaxed">
                Owner accounts are verified automatically. Granting Firestore access here lets trusted team members review reports, messages, and suspensions.
              </p>

              <form onSubmit={(e) => void handleGrantModerator(e)} className="space-y-2">
                <input
                  type="text"
                  value={newModUid}
                  onChange={(e) => setNewModUid(e.target.value)}
                  placeholder="User UID"
                  className="w-full h-8 px-3 rounded-lg bg-[#0F1117] border border-white/10 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/30"
                />
                <input
                  type="email"
                  value={newModEmail}
                  onChange={(e) => setNewModEmail(e.target.value)}
                  placeholder="Verified Google Email"
                  className="w-full h-8 px-3 rounded-lg bg-[#0F1117] border border-white/10 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/30"
                />
                <input
                  type="text"
                  value={newModName}
                  onChange={(e) => setNewModName(e.target.value)}
                  placeholder="Display Name"
                  className="w-full h-8 px-3 rounded-lg bg-[#0F1117] border border-white/10 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/30"
                />
                <button
                  type="submit"
                  disabled={!newModUid.trim() || !newModEmail.trim() || busyKey === 'grant_mod'}
                  className="w-full h-9 rounded-lg bg-white text-zinc-950 font-semibold text-xs hover:bg-zinc-200 disabled:opacity-40 cursor-pointer"
                >
                  Grant Moderator Access
                </button>
              </form>

              <div className="pt-2 border-t border-white/[0.06] space-y-2">
                <p className="text-[11px] font-semibold text-zinc-400">
                  Delegated Moderators ({adminsList.length})
                </p>
                {adminsList.length === 0 ? (
                  <p className="text-xs text-zinc-500">No delegated moderators yet.</p>
                ) : (
                  <div className="space-y-1.5">
                    {adminsList.map((role) => (
                      <div
                        key={role.uid}
                        className="p-2.5 rounded-lg bg-[#0F1117] border border-white/[0.06] flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-white truncate">
                            {role.displayName}
                          </p>
                          <p className="text-[11px] text-zinc-400 truncate">{role.email}</p>
                        </div>
                        {!isBootstrapAdminEmail(role.email) && (
                          <button
                            type="button"
                            disabled={busyKey === `revoke_${role.uid}`}
                            onClick={() => void handleRevokeModerator(role)}
                            className="h-7 px-2 rounded bg-rose-600/20 hover:bg-rose-600/35 text-rose-200 text-[11px] shrink-0 cursor-pointer"
                          >
                            Revoke
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          </div>
        )}

        {activeTab === 'audit' && (
          <section className="rounded-xl bg-[#13151C] border border-white/[0.08] overflow-hidden">
            <div className="px-4 py-3 border-b border-white/[0.06] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Shield className="w-4 h-4 text-zinc-300" />
                <h2 className="font-display text-sm font-bold text-white">
                  Immutable Moderation Audit Log ({auditLogs.length})
                </h2>
              </div>
            </div>

            {auditLogs.length === 0 ? (
              <p className="p-8 text-center text-xs text-zinc-400">
                No moderation actions recorded yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-white/[0.06] text-[11px] text-zinc-400">
                      <th className="py-2.5 px-4 font-semibold">Timestamp</th>
                      <th className="py-2.5 px-4 font-semibold">Moderator</th>
                      <th className="py-2.5 px-4 font-semibold">Action</th>
                      <th className="py-2.5 px-4 font-semibold">Target</th>
                      <th className="py-2.5 px-4 font-semibold">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05] text-xs">
                    {auditLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-[#171A24]">
                        <td className="py-2.5 px-4 font-mono-tabular text-zinc-400 whitespace-nowrap">
                          {formatFirestoreTs(log.createdAt)}
                        </td>
                        <td className="py-2.5 px-4 text-zinc-200 whitespace-nowrap">
                          {log.adminEmail}
                        </td>
                        <td className="py-2.5 px-4 font-mono-tabular text-amber-300 whitespace-nowrap">
                          {log.action}
                        </td>
                        <td className="py-2.5 px-4 font-mono-tabular text-zinc-400 whitespace-nowrap">
                          {log.targetType}:{log.targetId.slice(0, 18)}
                        </td>
                        <td className="py-2.5 px-4 text-zinc-200">{log.details}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </main>

      {/* Suspend User Modal */}
      {banTargetUser && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleConfirmBan(e)}
            className="max-w-md w-full rounded-2xl bg-[#13151C] border border-white/15 p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-base font-bold text-white">
                Suspend {banTargetUser.displayName}
              </h3>
              <button
                type="button"
                onClick={() => setBanTargetUser(null)}
                className="text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-zinc-400">
              This will immediately disconnect the user from Live rooms and Carrom Arena and block app access until restored.
            </p>
            <input
              type="text"
              required
              minLength={2}
              maxLength={300}
              value={banReasonDraft}
              onChange={(e) => setBanReasonDraft(e.target.value)}
              placeholder="Reason for suspension..."
              className="w-full h-10 px-3 rounded-lg bg-[#0B0C10] border border-white/15 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-rose-400"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setBanTargetUser(null)}
                className="h-9 px-4 rounded-lg bg-[#1F2330] text-xs font-semibold text-zinc-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyKey === `ban_${banTargetUser.uid}`}
                className="h-9 px-4 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
              >
                Confirm Suspension
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Moderator Live Whiteboard Collaboration Modal */}
      {activeWbRoomId && (() => {
        const wbRoom = overview?.liveRooms.find((r) => r.id === activeWbRoomId);
        if (!wbRoom) return null;
        const wbState = wbRoom.whiteboard || { active: true, startedByUid: adminUid, strokes: [] };
        const sendWbAction = async (payload: Record<string, unknown>) => {
          try {
            const res = await postAdminActionApi(payload);
            setRestOverview(res.overview);
            onOverviewUpdated(res.overview);
          } catch (err) {
            setBannerError(err instanceof Error ? err.message : 'Whiteboard sync failed');
          }
        };
        return (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6">
            <div className="w-full max-w-4xl h-[78dvh] bg-[#13151C] border border-white/15 rounded-2xl overflow-hidden flex flex-col shadow-2xl">
              <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
                <div className="min-w-0">
                  <h3 className="font-display text-sm font-bold text-white truncate">
                    Live Whiteboard · {wbRoom.title}
                  </h3>
                  <p className="text-[11px] text-zinc-400">
                    Draw, erase, or clear in real time alongside stage participants
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveWbRoomId(null)}
                  className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 min-h-0 p-2">
                <LiveWhiteboardBoard
                  whiteboard={wbState}
                  currentUid={adminUid}
                  currentDisplayName="Moderator"
                  canEdit
                  headerLabel={`Moderator Board · ${wbRoom.title}`}
                  onAddStroke={(stroke: WhiteboardStroke) =>
                    void sendWbAction({ action: 'room:wb-stroke', roomId: wbRoom.id, stroke })
                  }
                  onUndo={() => void sendWbAction({ action: 'room:wb-undo', roomId: wbRoom.id })}
                  onClear={() => void sendWbAction({ action: 'room:wb-clear', roomId: wbRoom.id })}
                  onStop={() => {
                    void sendWbAction({ action: 'room:wb-stop', roomId: wbRoom.id });
                    setActiveWbRoomId(null);
                  }}
                />
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
