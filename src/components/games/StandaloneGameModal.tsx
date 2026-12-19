import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  Link2,
  MessageCircle,
  Send,
  UserPlus,
  X,
} from 'lucide-react';
import {
  PlatoGameId,
  PublicProfile,
  RoomChatMessage,
  StandaloneGameSessionInfo,
} from '../../types';
import { PlatoGamePickerModal, PlatoGameStage } from './PlatoGameStage';

interface StandaloneGameModalProps {
  session: StandaloneGameSessionInfo;
  currentUser: PublicProfile;
  chatMessages: RoomChatMessage[];
  friendsProfiles: PublicProfile[];
  errorMessage?: string | null;
  onClearError?: () => void;
  onInviteFriend: (friendUid: string) => void;
  onSwitchGame: (gameId: PlatoGameId, maxPlayers?: number) => void;
  onJoinSeat: () => void;
  onAssignPlayer: (targetUid: string) => void;
  onRemovePlayer: (targetUid: string) => void;
  onAddBot: (count?: number | 'fill') => void;
  onSetMaxPlayers: (maxPlayers: number) => void;
  onBeginGame: () => void;
  onAction: (action: Record<string, unknown>) => void;
  onResetGame: () => void;
  onSendChat: (text: string) => void;
  onLeave: () => void;
}

export const StandaloneGameModal: React.FC<StandaloneGameModalProps> = ({
  session,
  currentUser,
  chatMessages,
  friendsProfiles,
  errorMessage,
  onClearError,
  onInviteFriend,
  onSwitchGame,
  onJoinSeat,
  onAssignPlayer,
  onRemovePlayer,
  onAddBot,
  onSetMaxPlayers,
  onBeginGame,
  onAction,
  onResetGame,
  onSendChat,
  onLeave,
}) => {
  const isHost = session.hostUid === currentUser.uid;
  const [chatOpen, setChatOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [invitedUids, setInvitedUids] = useState<string[]>([]);
  const [copiedLabel, setCopiedLabel] = useState<string | null>(null);
  const [chatInput, setChatInput] = useState('');
  const [seenChatCount, setSeenChatCount] = useState(chatMessages.length);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (chatOpen) {
      setSeenChatCount(chatMessages.length);
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [chatOpen, chatMessages.length]);

  const unreadChatCount = chatOpen
    ? 0
    : Math.max(0, chatMessages.length - seenChatCount);

  const shareUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}?game=${encodeURIComponent(
          session.sessionId
        )}&code=${encodeURIComponent(session.code)}`
      : '';

  const copyText = (value: string, label: string) => {
    void navigator.clipboard?.writeText(value).then(() => {
      setCopiedLabel(label);
      setTimeout(() => setCopiedLabel(null), 2000);
    });
  };

  const handleChatSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = chatInput.trim();
    if (!clean) return;
    onSendChat(clean);
    setChatInput('');
  };

  return (
    <div className="fixed inset-0 z-50 h-[100dvh] w-screen overflow-hidden bg-[#090A0F] text-zinc-100 flex flex-col">
      {/* Top Bar */}
      <header className="h-14 px-3 sm:px-5 border-b border-white/[0.08] bg-[#10121A] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onLeave}
            aria-label="Exit game"
            className="h-9 px-3 rounded-full bg-[#1C202D] hover:bg-[#262B3C] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Leave</span>
          </button>

          <button
            type="button"
            onClick={() => copyText(session.code, 'code')}
            title="Copy table code"
            className="h-9 px-3 rounded-full bg-[#171B26] border border-white/10 hover:border-white/25 text-xs font-mono-tabular font-bold text-zinc-200 flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <span>#{session.code}</span>
            {copiedLabel === 'code' ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5 text-zinc-400" />
            )}
          </button>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setChatOpen(false);
              setInviteOpen((v) => !v);
            }}
            className={`h-9 px-3 rounded-full text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
              inviteOpen
                ? 'bg-white text-zinc-950'
                : 'bg-[#1C202D] hover:bg-[#262B3C] text-emerald-300'
            }`}
          >
            <UserPlus className="w-4 h-4" />
            <span>Invite</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setInviteOpen(false);
              setChatOpen((v) => !v);
            }}
            className={`relative h-9 px-3 rounded-full text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
              chatOpen
                ? 'bg-violet-600 text-white'
                : 'bg-[#1C202D] hover:bg-[#262B3C] text-white'
            }`}
          >
            <MessageCircle className="w-4 h-4" />
            <span>Chat</span>
            {unreadChatCount > 0 && (
              <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center">
                {unreadChatCount > 9 ? '9+' : unreadChatCount}
              </span>
            )}
          </button>
        </div>
      </header>

      {errorMessage && (
        <div className="px-4 py-2 bg-rose-500/15 border-b border-rose-500/30 text-xs text-rose-200 flex items-center justify-between gap-2 shrink-0">
          <span className="truncate">{errorMessage}</span>
          {onClearError && (
            <button
              type="button"
              onClick={onClearError}
              className="text-rose-200 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Main Game + Side Chat Area */}
      <div className="flex-1 min-h-0 flex relative overflow-hidden p-2 sm:p-3 gap-3">
        <div data-plato-board className="flex-1 min-w-0 min-h-0 flex flex-col">
          <PlatoGameStage
            game={session.game}
            currentUid={currentUser.uid}
            isHost={isHost}
            roomParticipants={session.participants}
            isStandalone
            tableCode={session.code}
            chatUnreadCount={unreadChatCount}
            onOpenChat={() => {
              setInviteOpen(false);
              setChatOpen((v) => !v);
            }}
            onOpenInvite={() => {
              setChatOpen(false);
              setInviteOpen(true);
            }}
            onJoinSeat={onJoinSeat}
            onAssignPlayer={onAssignPlayer}
            onRemovePlayer={onRemovePlayer}
            onAddBot={onAddBot}
            onSetMaxPlayers={onSetMaxPlayers}
            onBeginGame={onBeginGame}
            onAction={onAction}
            onResetGame={onResetGame}
            onCloseGame={onLeave}
            onOpenPicker={() => setPickerOpen(true)}
          />
        </div>

        {/* Dedicated In-Game Chat Drawer */}
        {chatOpen && (
          <aside className="fixed inset-y-0 right-0 top-14 z-40 w-[86vw] max-w-sm lg:static lg:inset-auto lg:w-80 bg-[#121520] border-l lg:border border-white/12 lg:rounded-2xl shadow-2xl flex flex-col overflow-hidden shrink-0">
            <div className="px-3.5 py-2.5 border-b border-white/[0.08] flex items-center justify-between shrink-0">
              <div>
                <p className="font-display text-sm font-bold text-white">Game Chat</p>
                <p className="text-[11px] text-zinc-400">
                  Only players in this game (#{session.code})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setChatOpen(false)}
                aria-label="Close game chat"
                className="w-8 h-8 rounded-full bg-[#1C202E] text-zinc-300 hover:text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2.5">
              {chatMessages.length === 0 ? (
                <p className="text-xs text-zinc-400 text-center py-8">
                  No messages yet. Say hi to your table!
                </p>
              ) : (
                chatMessages.map((m) => {
                  const isMe = m.uid === currentUser.uid;
                  return (
                    <div
                      key={m.id}
                      className={`flex items-start gap-2 ${isMe ? 'flex-row-reverse text-right' : ''}`}
                    >
                      <img
                        src={m.photoUrl || currentUser.photoUrl}
                        alt={m.displayName}
                        referrerPolicy="no-referrer"
                        className="w-7 h-7 rounded-full object-cover shrink-0 mt-0.5"
                      />
                      <div
                        className={`max-w-[78%] px-3 py-2 rounded-2xl text-xs leading-snug ${
                          isMe
                            ? 'bg-violet-600 text-white rounded-tr-sm'
                            : 'bg-[#1B1F2D] text-zinc-100 rounded-tl-sm'
                        }`}
                      >
                        <p className="text-[10px] font-bold opacity-80 mb-0.5">
                          {isMe ? 'You' : m.displayName}
                        </p>
                        <p className="break-words">{m.text}</p>
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={chatEndRef} />
            </div>

            <form
              onSubmit={handleChatSubmit}
              className="p-2.5 border-t border-white/[0.08] bg-[#0E111A] flex items-center gap-2 shrink-0"
            >
              <input
                type="text"
                maxLength={300}
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Message players..."
                className="flex-1 min-w-0 min-h-[40px] px-3.5 rounded-full bg-[#191D2B] border border-white/10 text-xs text-white placeholder:text-zinc-400 focus:outline-none focus:border-violet-500"
              />
              <button
                type="submit"
                disabled={!chatInput.trim()}
                aria-label="Send game message"
                className="w-10 h-10 rounded-full bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-white flex items-center justify-center shrink-0 cursor-pointer"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </aside>
        )}
      </div>

      {/* Invite Friends Modal */}
      {inviteOpen && (
        <div
          onClick={() => setInviteOpen(false)}
          className="fixed inset-0 z-[55] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md bg-[#131620] border border-white/12 rounded-t-3xl sm:rounded-3xl p-5 space-y-4 max-h-[82dvh] flex flex-col shadow-2xl"
          >
            <div className="flex items-center justify-between shrink-0">
              <div>
                <h3 className="font-display text-lg font-bold text-white">Invite Friends</h3>
                <p className="text-xs text-zinc-400">
                  Play together without starting a live stream
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInviteOpen(false)}
                aria-label="Close invite modal"
                className="w-9 h-9 rounded-full bg-[#1E2230] text-zinc-300 hover:text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-2xl bg-[#191D2A] border border-white/10 flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <p className="text-[11px] text-zinc-400">Table Code</p>
                <p className="font-mono-tabular text-base font-bold text-white tracking-wider">
                  #{session.code}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => copyText(session.code, 'modal_code')}
                  className="h-9 px-3 rounded-full bg-[#24293A] hover:bg-[#2F354A] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedLabel === 'modal_code' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedLabel === 'modal_code' ? 'Copied' : 'Code'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => copyText(shareUrl, 'modal_link')}
                  className="h-9 px-3 rounded-full bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedLabel === 'modal_link' ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Link2 className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedLabel === 'modal_link' ? 'Copied Link' : 'Copy Link'}</span>
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto space-y-2 pr-0.5">
              {friendsProfiles.length === 0 ? (
                <p className="text-xs text-zinc-400 text-center py-6">
                  Add friends first or share the table code / link above!
                </p>
              ) : (
                friendsProfiles.map((f) => {
                  const alreadyInGame = session.participants.some((p) => p.uid === f.uid);
                  const sent = invitedUids.includes(f.uid);
                  return (
                    <div
                      key={f.uid}
                      className="p-2.5 rounded-2xl bg-[#181C28] flex items-center justify-between gap-2"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <img
                          src={f.photoUrl}
                          alt={f.displayName}
                          referrerPolicy="no-referrer"
                          className="w-9 h-9 rounded-full object-cover shrink-0"
                        />
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-white truncate">{f.displayName}</p>
                          <p className="text-[10px] text-zinc-400 truncate">@{f.username}</p>
                        </div>
                      </div>
                      {alreadyInGame ? (
                        <span className="text-[11px] font-semibold text-emerald-400 shrink-0">
                          Joined
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={sent}
                          onClick={() => {
                            onInviteFriend(f.uid);
                            setInvitedUids((prev) => [...prev, f.uid]);
                          }}
                          className={`min-h-[34px] px-3 rounded-full text-xs font-semibold cursor-pointer shrink-0 ${
                            sent
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'bg-white text-zinc-950 hover:bg-zinc-200'
                          }`}
                        >
                          {sent ? 'Invited' : 'Invite'}
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      <PlatoGamePickerModal
        open={pickerOpen}
        activeGameId={session.game.gameId}
        isHost={isHost}
        currentUid={currentUser.uid}
        roomParticipants={session.participants}
        onSelectGame={(gameId, _playerUids, maxPlayers) => {
          onSwitchGame(gameId, maxPlayers);
        }}
        onClose={() => setPickerOpen(false)}
      />
    </div>
  );
};
