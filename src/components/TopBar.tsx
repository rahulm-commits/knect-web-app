import React from 'react';
import { Search, SlidersHorizontal, User as UserIcon } from 'lucide-react';
import { PublicProfile, TabId } from '../types';
import { AdministrationLogo } from './admin/AdministrationLogo';
import { PWAInstallButton } from './PWAInstallButton';

interface TopBarProps {
  activeTab: TabId;
  coins: number;
  profile: PublicProfile;
  isAdmin?: boolean;
  onOpenAdmin?: () => void;
  onOpenFilter?: () => void;
  onOpenSearch: () => void;
  onOpenCoins: () => void;
  onOpenProfile: () => void;
}

const TAB_TITLES: Record<TabId, string> = {
  swipe: 'knect',
  chat: 'Chat',
  reactions: 'Reactions',
  friends: 'Friends',
  live: 'Live',
};

export const TopBar: React.FC<TopBarProps> = ({
  activeTab,
  coins,
  profile,
  isAdmin,
  onOpenAdmin,
  onOpenFilter,
  onOpenSearch,
  onOpenCoins,
  onOpenProfile,
}) => {
  const showFilter = activeTab === 'swipe';

  return (
    <header className="sticky top-0 z-30 h-14 px-4 lg:px-6 bg-[#0B0C10]/90 backdrop-blur-md border-b border-white/[0.06] flex items-center justify-between gap-4">
      <div className="flex items-center gap-3 min-w-0">
        <span
          className={`font-display font-extrabold tracking-tight text-white whitespace-nowrap shrink-0 ${
            activeTab === 'swipe' ? 'text-2xl italic' : 'text-2xl'
          }`}
        >
          {TAB_TITLES[activeTab]}
        </span>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {isAdmin && onOpenAdmin && (
          <button
            type="button"
            onClick={onOpenAdmin}
            aria-label="Open moderation console"
            className="min-h-[44px] pl-2 pr-3 rounded-full bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/35 text-amber-200 text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <AdministrationLogo variant="compact" />
            <span className="hidden sm:inline">Admin</span>
          </button>
        )}
        <PWAInstallButton variant="compact" />
        {showFilter && onOpenFilter && (
          <button
            type="button"
            onClick={onOpenFilter}
            aria-label="Filter discovery"
            className="min-w-[44px] min-h-[44px] rounded-full bg-[#191B22] hover:bg-[#232630] text-zinc-100 flex items-center justify-center transition-colors cursor-pointer"
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>
        )}

        {activeTab !== 'swipe' && activeTab !== 'chat' && (
          <button
            type="button"
            onClick={onOpenSearch}
            aria-label="Search people and live rooms"
            className="min-w-[44px] min-h-[44px] sm:px-3.5 rounded-full bg-[#191B22] hover:bg-[#232630] text-zinc-100 flex items-center justify-center gap-2 transition-colors cursor-pointer shrink-0"
          >
            <Search className="w-4 h-4" />
            <span className="hidden sm:inline text-xs font-medium text-zinc-300">Search</span>
          </button>
        )}

        <button
          type="button"
          onClick={onOpenCoins}
          aria-label="Boost coins balance"
          className="min-h-[44px] px-3.5 rounded-full bg-[#191B22] hover:bg-[#232630] text-zinc-100 flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <span className="w-5 h-5 rounded-full bg-amber-400 text-zinc-950 font-display font-extrabold text-[11px] flex items-center justify-center">
            k
          </span>
          <span className="font-mono-tabular text-sm font-semibold">{coins}</span>
        </button>

        <button
          type="button"
          onClick={onOpenProfile}
          aria-label="Open profile settings"
          className="min-w-[44px] min-h-[44px] rounded-full bg-[#191B22] hover:bg-[#232630] p-1 flex items-center justify-center transition-colors cursor-pointer overflow-hidden"
        >
          {profile.photoUrl ? (
            <img
              src={profile.photoUrl}
              alt={profile.displayName}
              referrerPolicy="no-referrer"
              className="w-9 h-9 rounded-full object-cover"
            />
          ) : (
            <UserIcon className="w-5 h-5 text-zinc-200" />
          )}
        </button>
      </div>
    </header>
  );
};
