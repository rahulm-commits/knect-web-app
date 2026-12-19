import React from 'react';

interface AdministrationLogoProps {
  variant?: 'compact' | 'full';
  subtitle?: string;
}

export const AdministrationLogo: React.FC<AdministrationLogoProps> = ({
  variant = 'full',
  subtitle = 'Administration & Oversight',
}) => {
  const iconSize = variant === 'compact' ? 'w-5 h-5' : 'w-9 h-9';

  return (
    <div className="inline-flex items-center gap-2.5 min-w-0 select-none">
      <svg
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className={`${iconSize} shrink-0 drop-shadow-[0_2px_8px_rgba(245,158,11,0.28)]`}
      >
        <defs>
          <linearGradient id="knectAdminBg" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#161A28" />
            <stop offset="100%" stopColor="#090B10" />
          </linearGradient>
          <linearGradient id="knectAdminRing" x1="10" y1="10" x2="54" y2="54" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#8B5CF6" />
            <stop offset="52%" stopColor="#EC4899" />
            <stop offset="100%" stopColor="#F59E0B" />
          </linearGradient>
          <linearGradient id="knectAdminShield" x1="36" y1="34" x2="60" y2="60" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FCD34D" />
            <stop offset="100%" stopColor="#D97706" />
          </linearGradient>
        </defs>

        <rect width="64" height="64" rx="16" fill="url(#knectAdminBg)" />
        <rect
          x="1"
          y="1"
          width="62"
          height="62"
          rx="15"
          stroke="#F59E0B"
          strokeOpacity="0.35"
          strokeWidth="1.5"
        />

        <circle cx="30" cy="30" r="19" fill="url(#knectAdminRing)" fillOpacity="0.16" />
        <circle cx="30" cy="30" r="17.5" stroke="url(#knectAdminRing)" strokeWidth="3" />

        <path
          d="M23.5 20V40M23.5 31L35.5 21M28.5 27L37 40"
          stroke="#FFFFFF"
          strokeWidth="4.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Administration Crest Shield Overlay */}
        <path
          d="M49 34.5L57.5 38.2V45.4C57.5 51.4 53.7 56.6 49 58.6C44.3 56.6 40.5 51.4 40.5 45.4V38.2L49 34.5Z"
          fill="url(#knectAdminShield)"
          stroke="#0B0C10"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path
          d="M45.8 46.2L48.1 48.5L52.4 44"
          stroke="#111319"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>

      {variant === 'full' && (
        <div className="min-w-0 leading-tight">
          <div className="flex items-center gap-1.5">
            <span className="font-display text-sm sm:text-base font-extrabold italic tracking-tight text-white">
              knect
            </span>
            <span className="px-1.5 py-0.5 rounded bg-amber-400/15 border border-amber-400/35 text-[10px] font-bold uppercase tracking-wider text-amber-300">
              Admin
            </span>
          </div>
          {subtitle && (
            <p className="text-[11px] text-zinc-400 truncate">{subtitle}</p>
          )}
        </div>
      )}
    </div>
  );
};
