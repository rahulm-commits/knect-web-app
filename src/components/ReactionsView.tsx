import React, { useState } from 'react';
import { Check, Eye, Heart, Image as ImageIcon, MessageCircle, Quote, X } from 'lucide-react';
import { ReactionRecord } from '../types';

interface ReactionsViewProps {
  incomingReactions: ReactionRecord[];
  sentReactions: ReactionRecord[];
  onRevealOne: (reaction: ReactionRecord) => Promise<void>;
  onRevealAll: () => Promise<void>;
  onAcceptReaction: (reaction: ReactionRecord) => Promise<void>;
  onDismissReaction: (reaction: ReactionRecord) => Promise<void>;
}

export const ReactionsView: React.FC<ReactionsViewProps> = ({
  incomingReactions,
  sentReactions,
  onRevealOne,
  onRevealAll,
  onAcceptReaction,
  onDismissReaction,
}) => {
  const [viewMode, setViewMode] = useState<'received' | 'sent'>('received');
  const [selected, setSelected] = useState<ReactionRecord | null>(null);
  const [revealingAll, setRevealingAll] = useState(false);

  const visibleIncoming = incomingReactions.filter((r) => r.status !== 'dismissed');
  const unrevealedCount = visibleIncoming.filter((r) => !r.revealed).length;
  const activeList = viewMode === 'received' ? visibleIncoming : sentReactions;

  const handleOpenCard = async (item: ReactionRecord) => {
    setSelected(item);
    if (viewMode === 'received' && !item.revealed) {
      await onRevealOne(item);
      setSelected({ ...item, revealed: true });
    }
  };

  const handleRevealAllClick = async () => {
    setRevealingAll(true);
    try {
      await onRevealAll();
    } finally {
      setRevealingAll(false);
    }
  };

  const renderBadgeIcon = (item: ReactionRecord) => {
    if (item.kind === 'added_you') {
      return (
        <span className="w-7 h-7 rounded-full bg-zinc-950 text-amber-300 flex items-center justify-center shrink-0">
          <Heart className="w-3.5 h-3.5 fill-amber-300" />
        </span>
      );
    }
    if (item.kind === 'photo_reaction') {
      return (
        <span className="w-7 h-7 rounded-full bg-zinc-950 text-white flex items-center justify-center shrink-0">
          <ImageIcon className="w-3.5 h-3.5" />
        </span>
      );
    }
    if (item.kind === 'message') {
      return (
        <span className="w-7 h-7 rounded-full bg-zinc-950 text-white flex items-center justify-center shrink-0">
          <Quote className="w-3.5 h-3.5" />
        </span>
      );
    }
    return (
      <span className="w-7 h-7 rounded-full bg-zinc-950 text-pink-400 flex items-center justify-center shrink-0">
        <MessageCircle className="w-3.5 h-3.5" />
      </span>
    );
  };

  return (
    <div className="flex-1 px-4 lg:px-8 py-4 pb-28 lg:pb-12 max-w-6xl w-full mx-auto space-y-5 relative">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-1 p-1 bg-[#161821] rounded-xl">
          <button
            type="button"
            onClick={() => setViewMode('received')}
            className={`min-h-[38px] px-4 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              viewMode === 'received'
                ? 'bg-white text-zinc-950'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            Received ({visibleIncoming.length})
          </button>
          <button
            type="button"
            onClick={() => setViewMode('sent')}
            className={`min-h-[38px] px-4 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              viewMode === 'sent'
                ? 'bg-white text-zinc-950'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            Sent ({sentReactions.length})
          </button>
        </div>

        <p className="text-xs text-zinc-400">
          People can react to your photos even before adding you
        </p>
      </div>

      {activeList.length === 0 ? (
        <div className="bg-[#13151C] border border-white/[0.08] rounded-3xl p-10 text-center space-y-3">
          <Heart className="w-8 h-8 text-amber-300 mx-auto" />
          <h3 className="font-display text-xl font-bold text-white">
            {viewMode === 'received' ? 'No reactions yet' : 'No sent reactions yet'}
          </h3>
          <p className="text-sm text-zinc-400 max-w-md mx-auto">
            {viewMode === 'received'
              ? 'When someone reacts to one of your photos or sends a message from Discover, it appears here.'
              : 'Send a photo reaction or quick message on any Discover card to see it tracked here.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3.5">
          {activeList.map((item) => {
            const isBlurred = viewMode === 'received' && !item.revealed;
            const previewImg = item.fromPhoto || item.targetPhotoUrl;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => void handleOpenCard(item)}
                className="group text-left bg-[#14161D] border border-white/[0.08] rounded-3xl overflow-hidden flex flex-col cursor-pointer hover:border-white/20 transition-colors"
              >
                <div className="relative aspect-[3/3.6] w-full overflow-hidden bg-[#1D202A]">
                  <img
                    src={previewImg}
                    alt={isBlurred ? 'Hidden reaction sender' : item.fromName}
                    referrerPolicy="no-referrer"
                    className={`w-full h-full object-cover transition-all duration-300 ${
                      isBlurred ? 'blur-xl scale-110 brightness-75' : 'group-hover:scale-105'
                    }`}
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent" />

                  {/* Speech bubble callout matching reference screenshot */}
                  <div className="absolute bottom-3 left-2.5 right-2.5">
                    <div className="bg-white text-zinc-950 rounded-2xl px-2.5 py-2 shadow-lg flex items-center gap-2">
                      {item.targetPhotoUrl && item.kind !== 'added_you' ? (
                        <div className="relative w-8 h-8 rounded-lg overflow-hidden shrink-0 bg-zinc-200">
                          <img
                            src={item.targetPhotoUrl}
                            alt="Reacted photo"
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                          <span className="absolute -bottom-0.5 -right-0.5 text-[11px]">
                            {item.emoji}
                          </span>
                        </div>
                      ) : (
                        renderBadgeIcon(item)
                      )}
                      <span className="text-xs font-semibold leading-tight line-clamp-2">
                        {item.message}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="px-3.5 py-3 flex items-center justify-between gap-2">
                  {isBlurred ? (
                    <span className="h-3.5 w-24 rounded-full bg-white/10" />
                  ) : (
                    <span className="text-sm font-semibold text-white truncate">
                      {viewMode === 'received' ? item.fromName : `To user`}
                    </span>
                  )}
                  <span className="text-[11px] font-medium text-zinc-400 shrink-0">
                    {item.status === 'accepted'
                      ? 'Added'
                      : isBlurred
                        ? 'Tap to view'
                        : 'Open'}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Floating Gold "Reveal all" Button */}
      {viewMode === 'received' && unrevealedCount > 0 && (
        <div className="fixed bottom-20 lg:bottom-8 left-1/2 -translate-x-1/2 z-30">
          <button
            type="button"
            disabled={revealingAll}
            onClick={() => void handleRevealAllClick()}
            className="min-h-[50px] px-10 rounded-full bg-[#F4CE59] hover:bg-[#f7d875] text-zinc-950 font-display font-bold text-base shadow-2xl flex items-center gap-2 transition-transform active:scale-95 cursor-pointer whitespace-nowrap"
          >
            <Eye className="w-4 h-4" />
            <span>{revealingAll ? 'Revealing...' : 'Reveal all'}</span>
          </button>
        </div>
      )}

      {/* Reaction Detail Modal */}
      {selected && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-[#13151C] border border-white/10 rounded-3xl overflow-hidden">
            <div className="relative aspect-[4/4.2] bg-[#1C1F29]">
              <img
                src={selected.fromPhoto || selected.targetPhotoUrl}
                alt={selected.fromName}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/25 to-transparent" />
              <button
                type="button"
                onClick={() => setSelected(null)}
                aria-label="Close reaction"
                className="absolute top-3 right-3 min-w-[44px] min-h-[44px] rounded-full bg-black/50 text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
              <div className="absolute bottom-4 left-4 right-4 space-y-2">
                <p className="font-display text-2xl font-bold text-white">
                  {selected.fromName}
                </p>
                <div className="bg-white text-zinc-950 rounded-2xl px-3.5 py-2.5 text-sm font-medium flex items-center gap-2.5">
                  <span>{selected.emoji}</span>
                  <span>{selected.message}</span>
                </div>
              </div>
            </div>

            {viewMode === 'received' && selected.status === 'pending' && (
              <div className="p-4 flex items-center gap-3">
                <button
                  type="button"
                  onClick={async () => {
                    await onDismissReaction(selected);
                    setSelected(null);
                  }}
                  className="flex-1 min-h-[46px] rounded-full bg-[#1D202A] hover:bg-[#272B38] text-zinc-200 font-semibold text-sm cursor-pointer"
                >
                  Dismiss
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await onAcceptReaction(selected);
                    setSelected(null);
                  }}
                  className="flex-1 min-h-[46px] rounded-full bg-white hover:bg-zinc-200 text-zinc-950 font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  <span>Add & Chat</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
