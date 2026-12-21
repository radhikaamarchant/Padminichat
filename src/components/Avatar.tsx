import { useState } from 'react';
import { Users } from 'lucide-react';
import { getInitials } from '../utils/chatLogic';

interface AvatarProps {
  src?: string;
  name: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl';
  className?: string;
  alt?: string;
}

const SIZE_MAP: Record<NonNullable<AvatarProps['size']>, { h: string; w: string; text: string }> = {
  xs: { h: 'h-4', w: 'w-4', text: 'text-[8px]' },
  sm: { h: 'h-6', w: 'w-6', text: 'text-[10px]' },
  md: { h: 'h-10', w: 'w-10', text: 'text-xs' },
  lg: { h: 'h-12', w: 'w-12', text: 'text-sm' },
  xl: { h: 'h-16', w: 'w-16', text: 'text-lg' },
  '2xl': { h: 'h-24', w: 'w-24', text: 'text-2xl' },
};

function resolveSizeClasses(size: NonNullable<AvatarProps['size']>, className: string): string {
  const def = SIZE_MAP[size];
  const hasBaseH = /(?:^|\s)h-/.test(className);
  const hasBaseW = /(?:^|\s)w-/.test(className);
  const hasBaseText = /(?:^|\s)text-(?:\[|xs|sm|base|lg|xl|2xl|3xl)/.test(className);
  return [hasBaseH ? '' : def.h, hasBaseW ? '' : def.w, hasBaseText ? '' : def.text]
    .filter(Boolean)
    .join(' ');
}

const BG_PALETTE = [
  'bg-[#DCE6F1] text-[#0A66C2]',
  'bg-[#E7F3EF] text-[#057642]',
  'bg-[#F3EADF] text-[#8B5A2B]',
  'bg-[#EAE8F5] text-[#534AB7]',
  'bg-[#F6E8E8] text-[#9E3A3A]',
];

function pickTone(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) % 997;
  }
  return BG_PALETTE[hash % BG_PALETTE.length];
}

export function Avatar({ src, name, size = 'md', className = '', alt }: AvatarProps) {
  const [failed, setFailed] = useState(false);
  const showImage = Boolean(src) && !failed;
  const sizeCls = resolveSizeClasses(size, className);

  if (showImage) {
    return (
      <img
        src={src}
        alt={alt ?? name}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={`${sizeCls} shrink-0 rounded-full border border-[#E0DFDC] bg-white object-cover ${className}`}
      />
    );
  }

  return (
    <div
      role="img"
      aria-label={alt ?? name}
      className={`${sizeCls} ${pickTone(name)} inline-flex shrink-0 items-center justify-center rounded-full border border-[#E0DFDC] font-semibold select-none ${className}`}
    >
      {getInitials(name)}
    </div>
  );
}

interface GroupAvatarProps {
  members: Array<{ name: string; avatar: string }>;
  size?: 'sm' | 'md' | 'lg';
}

export function GroupAvatar({ members, size = 'md' }: GroupAvatarProps) {
  const boxCls =
    size === 'lg'
      ? 'h-10 w-10 sm:h-12 sm:w-12'
      : size === 'sm'
        ? 'h-8 w-8 sm:h-10 sm:w-10'
        : 'h-9 w-9 sm:h-10 sm:w-10';
  const itemCls =
    size === 'lg'
      ? 'h-6 w-6 sm:h-7 sm:w-7 text-[9px] sm:text-[10px]'
      : size === 'sm'
        ? 'h-5 w-5 sm:h-6 sm:w-6 text-[8px] sm:text-[9px]'
        : 'h-[22px] w-[22px] sm:h-6 sm:w-6 text-[8px] sm:text-[10px]';
  if (members.length < 2) {
    return (
      <div
        className={`${boxCls} inline-flex shrink-0 items-center justify-center rounded-full border border-[#E0DFDC] bg-[#E8F3FF] text-[#0A66C2]`}
      >
        <Users className={size === 'sm' ? 'h-4 w-4' : 'h-4 w-4 sm:h-5 sm:w-5'} aria-hidden="true" />
      </div>
    );
  }

  const first = members[0];
  const second = members[1];
  return (
    <div className={`${boxCls} relative shrink-0`}>
      <Avatar
        src={first.avatar}
        name={first.name}
        size="sm"
        className={`absolute top-0 left-0 border-2 border-white ${itemCls}`}
      />
      <Avatar
        src={second.avatar}
        name={second.name}
        size="sm"
        className={`absolute right-0 bottom-0 border-2 border-white ${itemCls}`}
      />
    </div>
  );
}
