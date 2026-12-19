import React, { useState } from 'react';
import {
  Check,
  FileArchive,
  ImagePlus,
  Play,
  Volume2,
  X,
} from 'lucide-react';
import {
  blobToAudioDataUrl,
  describeStickerSound,
  encodeBlobToStickerDataUrl,
  MAX_STICKER_AUDIO_CHARS,
  ParsedImportSticker,
  parseZipStickerPack,
  playStickerSound,
  STICKER_SOUND_PRESETS,
} from '../../lib/stickers';

interface StickerImportModalProps {
  onImportStickers: (
    packName: string,
    items: Array<{ name: string; imageUrl: string; audioUrl: string }>
  ) => Promise<void>;
  onClose: () => void;
}

export const StickerImportModal: React.FC<StickerImportModalProps> = ({
  onImportStickers,
  onClose,
}) => {
  const [packName, setPackName] = useState('WhatsApp Pack');
  const [items, setItems] = useState<ParsedImportSticker[]>([]);
  const [globalSoundUrl, setGlobalSoundUrl] = useState('');
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoNote, setInfoNote] = useState<string | null>(null);

  const handleSelectFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    setError(null);
    setInfoNote(null);
    setParsing(true);

    try {
      const nextItems: ParsedImportSticker[] = [];
      let detectedPack = packName;
      let skipped = 0;

      for (const file of files) {
        const lower = file.name.toLowerCase();
        if (lower.endsWith('.wastickers') || lower.endsWith('.zip')) {
          const bundle = await parseZipStickerPack(file);
          detectedPack = bundle.packName || detectedPack;
          nextItems.push(...bundle.items);
          skipped += bundle.skippedCount;
        } else if (/\.(webp|png|jpe?g|gif)$/i.test(lower)) {
          try {
            const imageUrl = await encodeBlobToStickerDataUrl(file);
            nextItems.push({
              id: `imp_${Date.now()}_${nextItems.length}_${Math.random().toString(36).slice(2, 6)}`,
              name: file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 48) || 'Sticker',
              imageUrl,
              audioUrl: '',
              selected: true,
            });
          } catch {
            skipped += 1;
          }
        } else {
          skipped += 1;
        }
      }

      if (nextItems.length === 0) {
        setError('No readable stickers found. Select .wastickers packs or .webp / .png / .jpg files.');
      } else {
        setPackName(detectedPack);
        setItems((prev) => [...prev, ...nextItems].slice(0, 30));
        if (skipped > 0) {
          setInfoNote(`Loaded ${nextItems.length} sticker(s); skipped ${skipped} unsupported file(s).`);
        } else {
          setInfoNote(`Ready to import ${nextItems.length} sticker(s).`);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not unpack sticker files.');
    } finally {
      setParsing(false);
    }
  };

  const handleAttachCustomAudio = async (
    targetId: string,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    if (file.size > 150000) {
      setError('Audio clip must be under 150 KB.');
      return;
    }
    try {
      const dataUrl = await blobToAudioDataUrl(file);
      if (dataUrl.length > MAX_STICKER_AUDIO_CHARS) {
        setError('Audio file too large.');
        return;
      }
      setItems((prev) =>
        prev.map((it) => (it.id === targetId ? { ...it, audioUrl: dataUrl } : it))
      );
    } catch {
      setError('Could not load audio clip.');
    }
  };

  const selectedItems = items.filter((it) => it.selected);

  const handleConfirmImport = async () => {
    if (selectedItems.length === 0) return;
    setError(null);
    setImporting(true);
    try {
      await onImportStickers(
        packName.trim().slice(0, 48) || 'WhatsApp Pack',
        selectedItems.map((it) => ({
          name: it.name.trim().slice(0, 60) || 'Sticker',
          imageUrl: it.imageUrl,
          audioUrl: it.audioUrl || globalSoundUrl || '',
        }))
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import stickers.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-xl bg-[#12141C] border border-white/15 rounded-t-3xl sm:rounded-3xl max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl"
      >
        <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h3 className="font-display text-base font-bold text-white truncate">
              Import Stickers from WhatsApp / Files
            </h3>
            <p className="text-[11px] text-zinc-400 truncate">
              Supports .wastickers, .zip packs, .webp, .png, .jpg, and .gif
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sticker importer"
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 text-zinc-200 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
          {/* File Drop / Picker Buttons */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <label className="min-h-[54px] px-3.5 py-2.5 rounded-2xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/35 text-emerald-100 flex items-center gap-3 cursor-pointer">
              <FileArchive className="w-5 h-5 text-emerald-400 shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-bold truncate">Import .wastickers / .zip</p>
                <p className="text-[11px] text-emerald-200/75 truncate">
                  Unpacks full WhatsApp sticker packs
                </p>
              </div>
              <input
                type="file"
                accept=".wastickers,.zip,application/zip"
                onChange={(e) => void handleSelectFiles(e)}
                className="hidden"
              />
            </label>

            <label className="min-h-[54px] px-3.5 py-2.5 rounded-2xl bg-violet-500/15 hover:bg-violet-500/25 border border-violet-400/35 text-violet-100 flex items-center gap-3 cursor-pointer">
              <ImagePlus className="w-5 h-5 text-violet-300 shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-bold truncate">Import .webp / .png Images</p>
                <p className="text-[11px] text-violet-200/75 truncate">
                  Pick from WhatsApp Stickers folder
                </p>
              </div>
              <input
                type="file"
                multiple
                accept="image/webp,image/png,image/jpeg,image/gif,.webp"
                onChange={(e) => void handleSelectFiles(e)}
                className="hidden"
              />
            </label>
          </div>

          {parsing && (
            <p className="text-xs text-violet-300 text-center py-4">
              Unpacking and optimizing stickers...
            </p>
          )}

          {items.length > 0 && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">Pack Name</label>
                  <input
                    type="text"
                    maxLength={48}
                    value={packName}
                    onChange={(e) => setPackName(e.target.value)}
                    className="w-full h-9 px-3 rounded-xl bg-[#1A1E2A] border border-white/10 text-xs text-white focus:outline-none focus:border-violet-400"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">
                    Default Sound (Optional)
                  </label>
                  <select
                    value={globalSoundUrl}
                    onChange={(e) => {
                      const val = e.target.value;
                      setGlobalSoundUrl(val);
                      if (val) void playStickerSound(val);
                    }}
                    className="w-full h-9 px-3 rounded-xl bg-[#1A1E2A] border border-white/10 text-xs text-white focus:outline-none focus:border-violet-400"
                  >
                    <option value="">No default sound (Silent)</option>
                    {STICKER_SOUND_PRESETS.map((p) => (
                      <option key={p.id} value={p.audioUrl}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {items.map((it) => {
                  const effectiveSound = it.audioUrl || globalSoundUrl;
                  return (
                    <div
                      key={it.id}
                      className={`p-2 rounded-2xl border flex flex-col gap-1.5 ${
                        it.selected
                          ? 'bg-[#191D29] border-emerald-400/45'
                          : 'bg-[#141720] border-white/10 opacity-55'
                      }`}
                    >
                      <div className="relative aspect-square rounded-xl bg-[#101218] flex items-center justify-center p-1.5 overflow-hidden">
                        <img
                          src={it.imageUrl}
                          alt={it.name}
                          className="w-full h-full object-contain"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setItems((prev) =>
                              prev.map((x) =>
                                x.id === it.id ? { ...x, selected: !x.selected } : x
                              )
                            )
                          }
                          aria-label={it.selected ? 'Deselect sticker' : 'Select sticker'}
                          className={`absolute top-1.5 right-1.5 w-6 h-6 rounded-full flex items-center justify-center cursor-pointer ${
                            it.selected
                              ? 'bg-[#25D366] text-zinc-950'
                              : 'bg-black/60 text-zinc-400 border border-white/25'
                          }`}
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <input
                        type="text"
                        maxLength={60}
                        value={it.name}
                        onChange={(e) => {
                          const val = e.target.value;
                          setItems((prev) =>
                            prev.map((x) => (x.id === it.id ? { ...x, name: val } : x))
                          );
                        }}
                        className="w-full h-7 px-2 rounded-lg bg-black/30 border border-white/10 text-[11px] text-white focus:outline-none"
                      />

                      <div className="flex items-center justify-between gap-1">
                        <label className="flex-1 h-7 px-2 rounded-lg bg-[#232839] hover:bg-[#2D3348] text-[10px] font-semibold text-zinc-200 flex items-center justify-center gap-1 cursor-pointer truncate">
                          <Volume2 className="w-3 h-3 text-emerald-400 shrink-0" />
                          <span className="truncate">
                            {effectiveSound ? describeStickerSound(effectiveSound) : '+ Sound'}
                          </span>
                          <input
                            type="file"
                            accept="audio/*"
                            onChange={(e) => void handleAttachCustomAudio(it.id, e)}
                            className="hidden"
                          />
                        </label>
                        {effectiveSound && (
                          <button
                            type="button"
                            onClick={() => void playStickerSound(effectiveSound)}
                            aria-label="Preview sticker sound"
                            className="w-7 h-7 rounded-lg bg-emerald-500/20 text-emerald-300 flex items-center justify-center cursor-pointer shrink-0"
                          >
                            <Play className="w-3 h-3 fill-current" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {infoNote && <p className="text-xs text-emerald-300">{infoNote}</p>}
          {error && (
            <p className="px-3 py-2 rounded-xl bg-rose-500/15 border border-rose-500/30 text-xs text-rose-200">
              {error}
            </p>
          )}
        </div>

        <div className="px-4 py-3 border-t border-white/[0.08] bg-[#0F1118] flex items-center justify-between gap-2 shrink-0">
          <span className="text-xs text-zinc-400 font-mono-tabular">
            {selectedItems.length} selected
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={importing}
              onClick={onClose}
              className="min-h-[40px] px-4 rounded-xl bg-[#1D2130] hover:bg-[#262B3D] text-zinc-200 text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={importing || selectedItems.length === 0}
              onClick={() => void handleConfirmImport()}
              className="min-h-[40px] px-4 rounded-xl bg-[#25D366] hover:bg-emerald-400 text-zinc-950 text-xs font-bold cursor-pointer disabled:opacity-45"
            >
              {importing
                ? 'Importing...'
                : `Import ${selectedItems.length} Sticker${selectedItems.length === 1 ? '' : 's'}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
