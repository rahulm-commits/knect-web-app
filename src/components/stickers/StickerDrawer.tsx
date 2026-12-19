import React, { useMemo, useState } from 'react';
import {
  Clock,
  FileArchive,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Star,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import {
  ALL_BUILTIN_STICKERS,
  BUILTIN_STICKER_PACKS,
  describeStickerSound,
  playStickerSound,
} from '../../lib/stickers';
import { StickerRecord } from '../../types';

export interface SendStickerInput {
  id: string;
  name: string;
  imageUrl: string;
  audioUrl: string;
}

export interface ToggleFavoriteInput {
  id?: string;
  name: string;
  packName: string;
  imageUrl: string;
  audioUrl: string;
  tags?: string[];
}

interface UnifiedStickerItem {
  id: string;
  name: string;
  packName: string;
  imageUrl: string;
  audioUrl: string;
  tags: string[];
  isOwned: boolean;
  isFavorite: boolean;
  ownedRecord?: StickerRecord;
}

interface StickerDrawerProps {
  currentUserUid: string;
  userStickers: StickerRecord[];
  recentIds: string[];
  onSendSticker: (sticker: SendStickerInput) => Promise<void> | void;
  onToggleFavorite: (sticker: ToggleFavoriteInput) => Promise<void>;
  onDeleteCustomSticker: (sticker: StickerRecord) => Promise<void>;
  onOpenStudio: (initialSticker?: Partial<StickerRecord> | null) => void;
  onOpenImport: () => void;
  onClose: () => void;
}

export const StickerDrawer: React.FC<StickerDrawerProps> = ({
  currentUserUid,
  userStickers,
  recentIds,
  onSendSticker,
  onToggleFavorite,
  onDeleteCustomSticker,
  onOpenStudio,
  onOpenImport,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<string>('recent');
  const [searchQuery, setSearchQuery] = useState('');
  const [manageMode, setManageMode] = useState(false);
  const [playingId, setPlayingId] = useState<string | null>(null);

  const favoriteUrlSet = useMemo(() => {
    const urls = new Set<string>();
    for (const s of userStickers) {
      if (s.isFavorite) urls.add(s.imageUrl);
    }
    return urls;
  }, [userStickers]);

  const customPacks = useMemo(() => {
    const grouped = new Map<string, StickerRecord[]>();
    for (const s of userStickers) {
      if (s.source === 'saved' && s.packName === 'Saved Favorites') continue;
      const key = (s.packName || 'My Stickers').trim() || 'My Stickers';
      const arr = grouped.get(key) || [];
      arr.push(s);
      grouped.set(key, arr);
    }
    return Array.from(grouped.entries()).map(([packName, items]) => ({
      id: `custom:${packName}`,
      packName,
      items,
      thumbUrl: items[0]?.imageUrl || '',
    }));
  }, [userStickers]);

  const myStickersList = useMemo(
    () => userStickers.filter((s) => s.source !== 'saved'),
    [userStickers]
  );

  const favoriteStickersList = useMemo(
    () => userStickers.filter((s) => s.isFavorite),
    [userStickers]
  );

  const allUnifiedById = useMemo(() => {
    const map = new Map<string, UnifiedStickerItem>();
    for (const s of userStickers) {
      map.set(s.id, {
        id: s.id,
        name: s.name,
        packName: s.packName,
        imageUrl: s.imageUrl,
        audioUrl: s.audioUrl || '',
        tags: s.tags || [],
        isOwned: s.ownerUid === currentUserUid,
        isFavorite: Boolean(s.isFavorite),
        ownedRecord: s,
      });
    }
    for (const b of ALL_BUILTIN_STICKERS) {
      if (!map.has(b.id)) {
        map.set(b.id, {
          id: b.id,
          name: b.name,
          packName: b.packName,
          imageUrl: b.imageUrl,
          audioUrl: b.audioUrl || '',
          tags: b.tags || [],
          isOwned: false,
          isFavorite: favoriteUrlSet.has(b.imageUrl),
        });
      }
    }
    return map;
  }, [userStickers, currentUserUid, favoriteUrlSet]);

  const toUnifiedFromOwned = (s: StickerRecord): UnifiedStickerItem => ({
    id: s.id,
    name: s.name,
    packName: s.packName,
    imageUrl: s.imageUrl,
    audioUrl: s.audioUrl || '',
    tags: s.tags || [],
    isOwned: s.ownerUid === currentUserUid,
    isFavorite: Boolean(s.isFavorite),
    ownedRecord: s,
  });

  const displayedStickers = useMemo((): UnifiedStickerItem[] => {
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      const seenImages = new Set<string>();
      const allPool: UnifiedStickerItem[] = [];
      for (const s of userStickers) {
        if (!seenImages.has(s.imageUrl)) {
          seenImages.add(s.imageUrl);
          allPool.push(toUnifiedFromOwned(s));
        }
      }
      for (const b of ALL_BUILTIN_STICKERS) {
        if (!seenImages.has(b.imageUrl)) {
          seenImages.add(b.imageUrl);
          allPool.push({
            id: b.id,
            name: b.name,
            packName: b.packName,
            imageUrl: b.imageUrl,
            audioUrl: b.audioUrl || '',
            tags: b.tags,
            isOwned: false,
            isFavorite: favoriteUrlSet.has(b.imageUrl),
          });
        }
      }
      return allPool.filter(
        (item) =>
          item.name.toLowerCase().includes(q) ||
          item.packName.toLowerCase().includes(q) ||
          item.tags.some((t) => t.toLowerCase().includes(q))
      );
    }

    if (activeTab === 'recent') {
      const resolved: UnifiedStickerItem[] = [];
      const seen = new Set<string>();
      for (const rid of recentIds) {
        const found = allUnifiedById.get(rid);
        if (found && !seen.has(found.imageUrl)) {
          seen.add(found.imageUrl);
          resolved.push(found);
        }
      }
      // Also include recently used Firestore custom stickers if not already in local list
      const byLastUsed = [...userStickers]
        .filter((s) => (s.lastUsedMs || 0) > 0)
        .sort((a, b) => (b.lastUsedMs || 0) - (a.lastUsedMs || 0));
      for (const s of byLastUsed) {
        if (!seen.has(s.imageUrl)) {
          seen.add(s.imageUrl);
          resolved.push(toUnifiedFromOwned(s));
        }
      }
      if (resolved.length === 0) {
        // Seed quick discovery with Sound Vibes + Mood highlights when brand new
        return ALL_BUILTIN_STICKERS.slice(0, 12).map((b) => ({
          id: b.id,
          name: b.name,
          packName: b.packName,
          imageUrl: b.imageUrl,
          audioUrl: b.audioUrl,
          tags: b.tags,
          isOwned: false,
          isFavorite: favoriteUrlSet.has(b.imageUrl),
        }));
      }
      return resolved;
    }

    if (activeTab === 'favorites') {
      return favoriteStickersList.map(toUnifiedFromOwned);
    }

    if (activeTab === 'mine') {
      return myStickersList.map(toUnifiedFromOwned);
    }

    if (activeTab.startsWith('custom:')) {
      const targetPack = activeTab.slice('custom:'.length);
      return userStickers
        .filter((s) => (s.packName || 'My Stickers').trim() === targetPack)
        .map(toUnifiedFromOwned);
    }

    const builtinPack = BUILTIN_STICKER_PACKS.find((p) => p.id === activeTab);
    if (builtinPack) {
      return builtinPack.stickers.map((b) => ({
        id: b.id,
        name: b.name,
        packName: b.packName,
        imageUrl: b.imageUrl,
        audioUrl: b.audioUrl,
        tags: b.tags,
        isOwned: false,
        isFavorite: favoriteUrlSet.has(b.imageUrl),
      }));
    }

    return [];
  }, [
    searchQuery,
    activeTab,
    recentIds,
    allUnifiedById,
    userStickers,
    favoriteStickersList,
    myStickersList,
    favoriteUrlSet,
    currentUserUid,
  ]);

  const handlePreviewSound = (e: React.MouseEvent, item: UnifiedStickerItem) => {
    e.stopPropagation();
    if (!item.audioUrl) return;
    setPlayingId(item.id);
    void playStickerSound(item.audioUrl, () => {
      setPlayingId((cur) => (cur === item.id ? null : cur));
    });
  };

  const handleStickerClick = (item: UnifiedStickerItem) => {
    if (manageMode) {
      onOpenStudio({
        ...(item.ownedRecord || {}),
        name: item.name,
        packName: item.packName,
        imageUrl: item.imageUrl,
        audioUrl: item.audioUrl,
        tags: item.tags,
      });
      return;
    }
    if (item.audioUrl) {
      void playStickerSound(item.audioUrl);
    }
    void onSendSticker({
      id: item.id,
      name: item.name,
      imageUrl: item.imageUrl,
      audioUrl: item.audioUrl,
    });
  };

  return (
    <div className="border-t border-white/[0.08] bg-[#121520] flex flex-col max-h-[340px] shrink-0">
      {/* Top Action & Search Bar */}
      <div className="px-3 pt-2.5 pb-2 flex items-center gap-1.5 border-b border-white/[0.06]">
        <div className="relative flex-1 min-w-0">
          <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search stickers & sounds..."
            className="w-full h-9 pl-8 pr-7 rounded-full bg-[#1B1F2E] border border-white/10 text-xs text-white placeholder:text-zinc-400 focus:outline-none focus:border-violet-500"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear sticker search"
              className="w-6 h-6 rounded-full text-zinc-400 hover:text-white flex items-center justify-center absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => onOpenStudio(null)}
          title="Create custom sticker"
          className="h-9 px-2.5 rounded-full bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Create</span>
        </button>

        <button
          type="button"
          onClick={onOpenImport}
          title="Import WhatsApp .wastickers or images"
          className="h-9 px-2.5 rounded-full bg-[#1C2131] hover:bg-[#252B40] border border-white/10 text-zinc-100 text-xs font-semibold flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
        >
          <FileArchive className="w-3.5 h-3.5 text-emerald-300" />
          <span className="hidden sm:inline">Import</span>
        </button>

        <button
          type="button"
          onClick={() => setManageMode((v) => !v)}
          title={manageMode ? 'Done managing stickers' : 'Edit, favorite or delete stickers'}
          className={`h-9 px-2.5 rounded-full text-xs font-semibold flex items-center gap-1 cursor-pointer shrink-0 transition-colors ${
            manageMode
              ? 'bg-amber-500/20 border border-amber-400/50 text-amber-200'
              : 'bg-[#1C2131] hover:bg-[#252B40] text-zinc-300 border border-white/10'
          }`}
        >
          <Pencil className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close sticker picker"
          className="w-9 h-9 rounded-full bg-[#1C2131] hover:bg-[#252B40] text-zinc-300 hover:text-white flex items-center justify-center cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Category & Pack Tabs */}
      {!searchQuery && (
        <div className="px-3 py-1.5 flex items-center gap-1.5 overflow-x-auto border-b border-white/[0.06] shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('recent')}
            title="Recent stickers"
            className={`h-8 px-2.5 rounded-full text-[11px] font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
              activeTab === 'recent'
                ? 'bg-violet-600/25 text-violet-200 border border-violet-400/40'
                : 'bg-[#1A1E2B] text-zinc-400 hover:text-white border border-transparent'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            <span>Recent</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('favorites')}
            title="Favorite stickers"
            className={`h-8 px-2.5 rounded-full text-[11px] font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
              activeTab === 'favorites'
                ? 'bg-amber-500/20 text-amber-200 border border-amber-400/40'
                : 'bg-[#1A1E2B] text-zinc-400 hover:text-white border border-transparent'
            }`}
          >
            <Star className="w-3.5 h-3.5" />
            <span>Favorites</span>
            {favoriteStickersList.length > 0 && (
              <span className="text-[10px] opacity-80">({favoriteStickersList.length})</span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('mine')}
            title="My custom & imported stickers"
            className={`h-8 px-2.5 rounded-full text-[11px] font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
              activeTab === 'mine'
                ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/40'
                : 'bg-[#1A1E2B] text-zinc-400 hover:text-white border border-transparent'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>My Stickers</span>
            {myStickersList.length > 0 && (
              <span className="text-[10px] opacity-80">({myStickersList.length})</span>
            )}
          </button>

          {customPacks.map((pack) => (
            <button
              key={pack.id}
              type="button"
              onClick={() => setActiveTab(pack.id)}
              className={`h-8 pl-1.5 pr-2.5 rounded-full text-[11px] font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                activeTab === pack.id
                  ? 'bg-violet-600/25 text-white border border-violet-400/40'
                  : 'bg-[#1A1E2B] text-zinc-400 hover:text-white border border-transparent'
              }`}
            >
              {pack.thumbUrl && (
                <img
                  src={pack.thumbUrl}
                  alt={pack.packName}
                  referrerPolicy="no-referrer"
                  className="w-5 h-5 rounded object-contain"
                />
              )}
              <span className="max-w-[100px] truncate">{pack.packName}</span>
            </button>
          ))}

          {BUILTIN_STICKER_PACKS.map((pack) => (
            <button
              key={pack.id}
              type="button"
              onClick={() => setActiveTab(pack.id)}
              className={`h-8 pl-1.5 pr-2.5 rounded-full text-[11px] font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                activeTab === pack.id
                  ? 'bg-violet-600/25 text-white border border-violet-400/40'
                  : 'bg-[#1A1E2B] text-zinc-400 hover:text-white border border-transparent'
              }`}
            >
              <img
                src={pack.iconSvgUrl}
                alt={pack.name}
                referrerPolicy="no-referrer"
                className="w-5 h-5 rounded object-contain"
              />
              <span>{pack.name}</span>
            </button>
          ))}
        </div>
      )}

      {/* Manage Mode Hint */}
      {manageMode && (
        <div className="px-3 py-1 bg-amber-500/10 border-b border-amber-500/20 flex items-center justify-between text-[11px] text-amber-200">
          <span>Tap a sticker to edit/remix, or use star/trash icons.</span>
          <button
            type="button"
            onClick={() => setManageMode(false)}
            className="font-bold underline cursor-pointer"
          >
            Done
          </button>
        </div>
      )}

      {/* Sticker Grid */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3">
        {displayedStickers.length === 0 ? (
          <div className="py-6 flex flex-col items-center justify-center text-center gap-2.5">
            {activeTab === 'favorites' ? (
              <>
                <Star className="w-7 h-7 text-amber-400/70" />
                <p className="text-xs text-zinc-400 max-w-xs">
                  Star stickers you love in chat or in Manage mode to keep them pinned here.
                </p>
              </>
            ) : activeTab === 'mine' ? (
              <>
                <Sparkles className="w-7 h-7 text-violet-400/80" />
                <p className="text-xs text-zinc-400 max-w-xs">
                  Create custom die-cut & sound stickers or import WhatsApp .wastickers packs.
                </p>
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => onOpenStudio(null)}
                    className="h-9 px-3.5 rounded-full bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Create Sticker</span>
                  </button>
                  <button
                    type="button"
                    onClick={onOpenImport}
                    className="h-9 px-3.5 rounded-full bg-[#1E2232] hover:bg-[#282D42] text-zinc-100 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileArchive className="w-3.5 h-3.5 text-emerald-300" />
                    <span>Import Pack</span>
                  </button>
                </div>
              </>
            ) : (
              <p className="text-xs text-zinc-400">No stickers match your search.</p>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-4 sm:grid-cols-6 gap-2.5">
            {displayedStickers.map((item) => {
              const soundLabel = describeStickerSound(item.audioUrl);
              const isPlaying = playingId === item.id;
              return (
                <div
                  key={`${item.id}_${item.imageUrl.slice(-16)}`}
                  className="group relative aspect-square rounded-2xl bg-white/[0.02] hover:bg-white/[0.07] border border-transparent hover:border-white/10 transition-all flex items-center justify-center p-1.5"
                >
                  <button
                    type="button"
                    onClick={() => handleStickerClick(item)}
                    title={
                      soundLabel
                        ? `${item.name} · ${soundLabel}`
                        : item.name
                    }
                    className="w-full h-full flex items-center justify-center cursor-pointer active:scale-95 transition-transform"
                  >
                    <img
                      src={item.imageUrl}
                      alt={item.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain drop-shadow"
                    />
                  </button>

                  {/* Sound Preview Badge */}
                  {item.audioUrl && (
                    <button
                      type="button"
                      onClick={(e) => handlePreviewSound(e, item)}
                      aria-label={`Preview ${item.name} sound`}
                      title={soundLabel || 'Preview sound'}
                      className={`absolute top-1 right-1 w-6 h-6 rounded-full flex items-center justify-center cursor-pointer shadow transition-transform ${
                        isPlaying
                          ? 'bg-emerald-400 text-black scale-110'
                          : 'bg-emerald-500/90 hover:bg-emerald-400 text-white'
                      }`}
                    >
                      <Volume2 className="w-3 h-3" />
                    </button>
                  )}

                  {/* Favorite Star Quick Button */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void onToggleFavorite({
                        id: item.ownedRecord?.id,
                        name: item.name,
                        packName: item.packName,
                        imageUrl: item.imageUrl,
                        audioUrl: item.audioUrl,
                        tags: item.tags,
                      });
                    }}
                    aria-label={item.isFavorite ? 'Remove from favorites' : 'Add to favorites'}
                    className={`absolute top-1 left-1 w-6 h-6 rounded-full flex items-center justify-center cursor-pointer transition-opacity ${
                      item.isFavorite
                        ? 'bg-amber-400 text-black opacity-100 shadow'
                        : manageMode
                          ? 'bg-black/70 text-zinc-300 hover:text-amber-300 opacity-100'
                          : 'bg-black/65 text-zinc-300 hover:text-amber-300 opacity-0 group-hover:opacity-100 focus:opacity-100'
                    }`}
                  >
                    <Star className={`w-3 h-3 ${item.isFavorite ? 'fill-current' : ''}`} />
                  </button>

                  {/* Edit & Delete Controls (Manage Mode or Hover) */}
                  <div
                    className={`absolute bottom-1 right-1 flex items-center gap-1 transition-opacity ${
                      manageMode
                        ? 'opacity-100'
                        : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenStudio({
                          ...(item.ownedRecord || {}),
                          name: item.name,
                          packName: item.packName,
                          imageUrl: item.imageUrl,
                          audioUrl: item.audioUrl,
                          tags: item.tags,
                        });
                      }}
                      aria-label={`Edit or remix ${item.name}`}
                      title="Edit / Remix in Studio"
                      className="w-6 h-6 rounded-full bg-black/75 hover:bg-violet-600 text-white flex items-center justify-center cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" />
                    </button>

                    {item.isOwned && item.ownedRecord && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (item.ownedRecord) {
                            void onDeleteCustomSticker(item.ownedRecord);
                          }
                        }}
                        aria-label={`Delete ${item.name}`}
                        title="Delete sticker"
                        className="w-6 h-6 rounded-full bg-rose-600/90 hover:bg-rose-500 text-white flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
