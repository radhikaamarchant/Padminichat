import type { ChatAttachment, ChatMessage, ChatRoom, PadminiUser, SeenReceiptInfo } from '../types';

export const PHONE_REGEX = /^[6-9]\d{9}$/;
export const NAME_MIN_LENGTH = 2;
export const NAME_MAX_LENGTH = 60;
export const GROUP_TITLE_MAX_LENGTH = 80;
export const MESSAGE_MAX_LENGTH = 2000;
export const STATUS_TEXT_MAX_LENGTH = 220;
export const ABOUT_MAX_LENGTH = 100;
export const AVATAR_MAX_LENGTH = 60000;
export const STATUS_IMAGE_MAX_LENGTH = 220000;
export const FILE_UPLOAD_MAX_BYTES = 10 * 1024 * 1024; // 10 MB

export const STATUS_BG_COLORS = [
  '#008069',
  '#005C4B',
  '#128C7E',
  '#1D4ED8',
  '#6D28D9',
  '#BE185D',
  '#B45309',
  '#1F2937',
];

export const ALLOWED_ATTACHMENT_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/zip',
]);

export function sanitizeFileName(raw: string): string {
  const base = raw.split(/[/\\]/).pop() ?? 'file';
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'file';
  return cleaned.length <= 120 ? cleaned : cleaned.slice(0, 120);
}

export function classifyAttachmentKind(mimeType: string, filename: string): 'image' | 'pdf' | 'file' {
  const mime = mimeType.toLowerCase();
  if (mime.startsWith('image/')) return 'image';
  if (mime === 'application/pdf' || filename.toLowerCase().endsWith('.pdf')) return 'pdf';
  return 'file';
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatAttachmentPreview(attachment: ChatAttachment, caption = ''): string {
  const trimmed = caption.trim();
  if (attachment.kind === 'image') {
    return trimmed ? `Photo · ${truncatePreview(trimmed, 80)}` : 'Photo';
  }
  if (attachment.kind === 'pdf') {
    return `PDF · ${truncatePreview(attachment.name, 80)}`;
  }
  return `File · ${truncatePreview(attachment.name, 80)}`;
}

export function formatPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 10) {
    return `${digits.slice(0, 5)} ${digits.slice(5)}`;
  }
  return phone;
}

export function normalizeDigits(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, 10);
}

export function isValidPhone(phone: string): boolean {
  return PHONE_REGEX.test(phone.trim());
}

export function isValidImageUrl(url: string, maxLen: number = AVATAR_MAX_LENGTH): boolean {
  if (!url) return true;
  if (url.length > maxLen) return false;
  if (url.startsWith('/src/assets/images/') && !url.includes('..')) return true;
  return /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(url);
}

export function validateMemberName(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed.length < NAME_MIN_LENGTH) return 'Name must be at least 2 characters.';
  if (trimmed.length > NAME_MAX_LENGTH) return `Name must be ${NAME_MAX_LENGTH} characters or less.`;
  return null;
}

export function validateGroupTitle(title: string): string | null {
  const trimmed = title.trim();
  if (trimmed.length < 2) return 'Group name must be at least 2 characters.';
  if (trimmed.length > GROUP_TITLE_MAX_LENGTH) return `Group name must be ${GROUP_TITLE_MAX_LENGTH} characters or less.`;
  return null;
}

export function validateMessageText(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed.length === 0) return 'Type a message to send.';
  if (trimmed.length > MESSAGE_MAX_LENGTH) return `Message exceeds ${MESSAGE_MAX_LENGTH} characters.`;
  return null;
}

export function truncatePreview(text: string, maxLen = 120): string {
  const compact = text.replace(/\s+/g, ' ').trim();
  if (compact.length <= maxLen) return compact;
  return compact.slice(0, maxLen - 1) + '…';
}

export function makeDmRoomId(userA: string, userB: string): string {
  const [first, second] = [userA, userB].sort();
  return `dm_${first}__${second}`;
}

export function makeGroupRoomId(seed: string): string {
  const clean = seed.replace(/[^a-zA-Z0-9]/g, '').slice(0, 12);
  return `grp_${clean || 'chat'}_${Date.now().toString(36)}`;
}

export function formatMessageClock(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function formatChatListTime(ts: number, nowMs: number = Date.now()): string {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date(nowMs);
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) return formatMessageClock(ts);

  const yesterday = new Date(nowMs - 86_400_000);
  const isYesterday =
    d.getFullYear() === yesterday.getFullYear() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getDate() === yesterday.getDate();
  if (isYesterday) return 'Yesterday';

  return d.toLocaleDateString([], { day: '2-digit', month: 'short' });
}

export function formatStatusTime(ts: number, nowMs: number = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return formatChatListTime(ts, nowMs);
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'PC';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function getRoomDisplayInfo(
  room: ChatRoom,
  selfId: string,
  userMap: Record<string, PadminiUser>,
): { title: string; subtitle: string; primaryAvatar: string; otherUser: PadminiUser | null } {
  if (room.type === 'group') {
    const names = room.participantIds
      .map((id) => (id === selfId ? 'You' : userMap[id]?.name?.split(' ')[0] ?? ''))
      .filter(Boolean)
      .slice(0, 4);
    return {
      title: room.title || 'Group Chat',
      subtitle: names.length > 0 ? names.join(', ') : `${room.participantIds.length} members`,
      primaryAvatar: '',
      otherUser: null,
    };
  }

  const otherId = room.participantIds.find((id) => id !== selfId) ?? selfId;
  const other = userMap[otherId] ?? null;
  if (other) {
    return {
      title: other.name,
      subtitle: formatPhone(other.phone),
      primaryAvatar: other.avatar,
      otherUser: other,
    };
  }
  return {
    title: 'Padmini User',
    subtitle: '',
    primaryAvatar: '',
    otherUser: null,
  };
}

export function isRoomUnread(room: ChatRoom, selfId: string): boolean {
  if (!room.lastMessageAtMs) return false;
  const myRead = room.readBy[selfId] ?? 0;
  return room.lastMessageAtMs > myRead;
}

export function isMessageReadByAll(
  msg: ChatMessage,
  room: ChatRoom,
  selfId: string,
): boolean {
  const others = room.participantIds.filter((id) => id !== selfId);
  if (others.length === 0) return false;
  return others.every((id) => (room.readBy[id] ?? 0) >= msg.ts);
}

export function getSeenByMessageMap(
  messages: ChatMessage[],
  readBy: Record<string, number>,
  selfId: string,
  userMap: Record<string, PadminiUser>,
  participantIds: string[],
): Record<string, SeenReceiptInfo[]> {
  const result: Record<string, SeenReceiptInfo[]> = {};
  if (messages.length === 0) return result;

  const participantSet = new Set(participantIds);
  for (const [userId, seenTs] of Object.entries(readBy)) {
    if (userId === selfId) continue;
    if (!participantSet.has(userId)) continue;
    if (typeof seenTs !== 'number' || seenTs <= 0) continue;

    let targetMsg: ChatMessage | null = null;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].ts <= seenTs) {
        targetMsg = messages[i];
        break;
      }
    }
    if (!targetMsg) continue;

    const info = userMap[userId];
    if (!info) continue;
    const entry: SeenReceiptInfo = {
      userId,
      name: info.name,
      avatar: info.avatar,
      phone: info.phone,
      seenAtMs: seenTs,
    };

    if (!result[targetMsg.id]) {
      result[targetMsg.id] = [];
    }
    result[targetMsg.id].push(entry);
  }

  return result;
}

export function matchesUserQuery(user: PadminiUser, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return false;
  const digits = q.replace(/\D/g, '');
  if (user.name.toLowerCase().includes(q)) return true;
  if (digits.length >= 3 && user.phone.includes(digits)) return true;
  return false;
}

export function clampCropOffset(
  offsetX: number,
  offsetY: number,
  renderedWidth: number,
  renderedHeight: number,
  cropSize: number,
): { x: number; y: number } {
  const maxX = Math.max(0, (renderedWidth - cropSize) / 2);
  const maxY = Math.max(0, (renderedHeight - cropSize) / 2);
  return {
    x: Math.max(-maxX, Math.min(maxX, offsetX)) || 0,
    y: Math.max(-maxY, Math.min(maxY, offsetY)) || 0,
  };
}

export function computeBaseCoverScale(
  naturalWidth: number,
  naturalHeight: number,
  cropSize: number,
): number {
  if (naturalWidth <= 0 || naturalHeight <= 0 || cropSize <= 0) return 1;
  return Math.max(cropSize / naturalWidth, cropSize / naturalHeight);
}
