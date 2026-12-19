import React from 'react';
import { Heart, Layers, LayoutGrid, MessageCircle, Users } from 'lucide-react';
import { TabId } from '../types';

interface BottomNavProps {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  unreadChats: number;
  pendingReactions: number;
  pendingFriendRequests: number;
  activeLiveCount: number;
  hideMobileNav?: boolean;
}

export const BottomNav: React.FC<BottomNavProps> = ({
  activeTab,
  onSelectTab,
  unreadChats,
  pendingReactions,
  pendingFriendRequests,
  activeLiveCount,
  hideMobileNav = false,
}) => {
  const items: {
    id: TabId;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }[] = [
    { id: 'swipe', label: 'Discover', icon: Layers },
    { id: 'chat', label: 'Chat', icon: MessageCircle, badge: unreadChats },
    { id: 'reactions', label: 'Reactions', icon: Heart, badge: pendingReactions },
    { id: 'friends', label: 'Friends', icon: Users, badge: pendingFriendRequests },
    { id: 'live', label: 'Live', icon: LayoutGrid, badge: activeLiveCount },
  ];

  return (
    <>
      {/* Desktop Left Sidebar Rail */}
      <aside className="hidden lg:flex lg:flex-col lg:w-60 lg:shrink-0 lg:border-r lg:border-white/[0.06] lg:bg-[#0D0E13] lg:p-4 lg:justify-between">
        <div className="space-y-6">
          <div className="px-3 pt-2">
            <span className="font-display text-3xl font-extrabold italic tracking-tight text-white">
              knect
            </span>
          </div>
          <nav className="space-y-1.5" aria-label="Primary navigation">
            {items.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  className={`w-full min-h-[46px] px-3.5 rounded-2xl flex items-center justify-between text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    isActive
                      ? 'bg-white text-zinc-950 font-semibold'
                      : 'text-zinc-400 hover:text-zinc-100 hover:bg-[#171922]'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <Icon className="w-5 h-5 shrink-0" />
                    <span>{item.label}</span>
                  </span>
                  {item.badge !== undefined && item.badge > 0 && (
                    <span
                      className={`font-mono-tabular text-xs font-semibold px-2 py-0.5 rounded-full ${
                        isActive
                          ? 'bg-zinc-950 text-white'
                          : 'bg-[#232632] text-zinc-200'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>
        <div className="px-3 py-2 text-xs text-zinc-500">
          Live video, audio & games ready
        </div>
      </aside>

      {/* Mobile Fixed Bottom Navigation Bar */}
      {!hideMobileNav && (
        <nav
          aria-label="Mobile navigation"
          className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-16 bg-[#0D0E13]/95 backdrop-blur-md border-t border-white/[0.08] grid grid-cols-5 items-center px-1.5"
        >
        {items.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              aria-label={item.label}
              className="relative min-h-[48px] flex flex-col items-center justify-center gap-1 cursor-pointer"
            >
              <div className="relative">
                <Icon
                  className={`w-6 h-6 transition-colors ${
                    isActive ? 'text-white' : 'text-zinc-500'
                  }`}
                />
                {item.badge !== undefined && item.badge > 0 && (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-amber-300 text-zinc-950 font-mono-tabular text-[10px] font-bold flex items-center justify-center">
                    {item.badge > 99 ? '99+' : item.badge}
                  </span>
                )}
              </div>
              {isActive && <span className="w-1 h-1 rounded-full bg-white" />}
            </button>
          );
        })}
        </nav>
      )}
    </>
  );
};
