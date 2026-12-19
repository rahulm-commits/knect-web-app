import React from 'react';

interface PresenceDotProps {
  online: boolean;
  title?: string;
  className?: string;
}

export const PresenceDot: React.FC<PresenceDotProps> = ({
  online,
  title,
  className = '',
}) => (
  <span
    title={title ?? (online ? 'Online' : 'Offline')}
    aria-hidden={!title ? true : undefined}
    className={`inline-block w-2.5 h-2.5 rounded-full shrink-0 ${
      online
        ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]'
        : 'bg-black border border-emerald-300/75'
    } ${className}`}
  />
);

interface PresenceBadgeProps {
  online: boolean;
  lastSeenLabel?: string | null;
  className?: string;
  textSizeClass?: string;
}

export const PresenceBadge: React.FC<PresenceBadgeProps> = ({
  online,
  lastSeenLabel,
  className = '',
  textSizeClass = 'text-[11px]',
}) => (
  <span
    className={`inline-flex items-center gap-1.5 font-medium leading-tight shrink-0 ${
      online ? 'text-emerald-400' : 'text-zinc-400'
    } ${textSizeClass} ${className}`}
  >
    <PresenceDot online={online} />
    <span>{online ? 'Online' : lastSeenLabel || 'Offline'}</span>
  </span>
);
