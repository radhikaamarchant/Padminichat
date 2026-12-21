import type { ChatMessage, ChatRoom, MemberEntry, SeenReceiptInfo, WorkRole } from '../types';

// Constants synchronized verbatim with firebase-blueprint.json & firestore.rules
export const WORK_ROLES: WorkRole[] = ['founder', 'ceo', 'hr', 'manager', 'employee'];
export const EXECUTIVE_ROLES: WorkRole[] = ['founder', 'ceo', 'hr'];

export const ROLE_LABELS: Record<WorkRole, string> = {
  founder: 'Founder',
  ceo: 'CEO',
  hr: 'HR',
  manager: 'Manager',
  employee: 'Employee',
};

// Maps each WorkRole to a single sharded Firestore directory document (floor_0 .. floor_4)
// so Spark-plan reads remain 1 read per role directory.
export const ROLE_SHARD_INDEX: Record<WorkRole, number> = {
  founder: 0,
  ceo: 1,
  hr: 2,
  manager: 3,
  employee: 4,
};

export const SHARD_TO_ROLE: Record<number, WorkRole> = {
  0: 'founder',
  1: 'ceo',
  2: 'hr',
  3: 'manager',
  4: 'employee',
};

export const MIN_FLOOR = 0;
export const MAX_FLOOR = 10;
export const MIN_TABLE = 1;
export const MAX_TABLE = 100;
export const FLOORS: number[] = [0, 1, 2, 3, 4];
export const TABLES: number[] = Array.from({ length: MAX_TABLE }, (_, i) => i + 1);

export const NAME_MIN_LENGTH = 2;
export const NAME_MAX_LENGTH = 60;
export const GROUP_TITLE_MAX_LENGTH = 80;
export const MESSAGE_MAX_LENGTH = 1000;
export const PREVIEW_MAX_LENGTH = 160;
export const AVATAR_MAX_LENGTH = 32000;
export const MAX_ACTIVE_MESSAGES = 60;
export const MAX_PARTICIPANTS = 50;

// 10-minute ephemeral message lifetime (600,000 ms)
export const MESSAGE_TTL_MS = 10 * 60 * 1000;

export const SLOT_ID_REGEX =
  /^(WORK_(FOUNDER|CEO|HR)|WORK_(MANAGER|EMPLOYEE)_T([1-9]|[1-9][0-9]|100)|F([0-9]|10)_T([1-9]|[1-9][0-9]|100))$/;
export const ROOM_ID_REGEX = /^[a-zA-Z0-9_\-]{4,64}$/;

export function isWorkRole(value: string): value is WorkRole {
  return WORK_ROLES.includes(value as WorkRole);
}

export function isExecutiveRole(role: WorkRole): boolean {
  return role === 'founder' || role === 'ceo' || role === 'hr';
}

export function roleRequiresTable(role: WorkRole): boolean {
  return !isExecutiveRole(role);
}

export function getRoleShardIndex(role: WorkRole): number {
  return ROLE_SHARD_INDEX[role];
}

export function formatRoleLabel(role: WorkRole): string {
  return ROLE_LABELS[role] ?? 'Employee';
}

export function formatFloorLabel(floor: number): string {
  const role = SHARD_TO_ROLE[floor];
  return role ? formatRoleLabel(role) : floor === 0 ? 'G' : String(floor);
}

export function formatFloorFull(floor: number): string {
  const role = SHARD_TO_ROLE[floor];
  return role ? formatRoleLabel(role) : floor === 0 ? 'G Floor' : `Floor ${floor}`;
}

export function formatMemberLocation(roleOrFloor: WorkRole | number, table: number): string {
  if (typeof roleOrFloor === 'string') {
    if (isExecutiveRole(roleOrFloor) || table <= 0) {
      return formatRoleLabel(roleOrFloor);
    }
    return `${formatRoleLabel(roleOrFloor)} · T${table}`;
  }
  const role = SHARD_TO_ROLE[roleOrFloor];
  if (role) {
    return isExecutiveRole(role) || table <= 0
      ? formatRoleLabel(role)
      : `${formatRoleLabel(role)} · T${table}`;
  }
  return `${formatFloorLabel(roleOrFloor)} · T${table}`;
}

export function formatMemberLocationLong(roleOrFloor: WorkRole | number, table: number): string {
  if (typeof roleOrFloor === 'string') {
    if (isExecutiveRole(roleOrFloor) || table <= 0) {
      return formatRoleLabel(roleOrFloor);
    }
    return `${formatRoleLabel(roleOrFloor)} · Table ${table}`;
  }
  const role = SHARD_TO_ROLE[roleOrFloor];
  if (role) {
    return isExecutiveRole(role) || table <= 0
      ? formatRoleLabel(role)
      : `${formatRoleLabel(role)} · Table ${table}`;
  }
  return `${formatFloorFull(roleOrFloor)} · Table ${table}`;
}

export function makeWorkSlotId(role: WorkRole, table: number): string {
  if (isExecutiveRole(role)) {
    return `WORK_${role.toUpperCase()}`;
  }
  return `WORK_${role.toUpperCase()}_T${table}`;
}

export function makeSlotId(floor: number, table: number): string {
  const role = SHARD_TO_ROLE[floor];
  if (role) return makeWorkSlotId(role, table);
  return `F${floor}_T${table}`;
}

export function parseSlotId(slotId: string): { role: WorkRole; floor: number; table: number } | null {
  if (!SLOT_ID_REGEX.test(slotId)) return null;

  const execMatch = /^WORK_(FOUNDER|CEO|HR)$/.exec(slotId);
  if (execMatch) {
    const role = execMatch[1].toLowerCase() as WorkRole;
    return { role, floor: ROLE_SHARD_INDEX[role], table: 0 };
  }

  const staffMatch = /^WORK_(MANAGER|EMPLOYEE)_T(\d+)$/.exec(slotId);
  if (staffMatch) {
    const role = staffMatch[1].toLowerCase() as WorkRole;
    const table = Number(staffMatch[2]);
    if (!isValidTable(table)) return null;
    return { role, floor: ROLE_SHARD_INDEX[role], table };
  }

  const legacyMatch = /^F(\d+)_T(\d+)$/.exec(slotId);
  if (legacyMatch) {
    const floor = Number(legacyMatch[1]);
    const table = Number(legacyMatch[2]);
    if (!isValidFloor(floor) || !isValidTable(table)) return null;
    return { role: 'employee', floor, table };
  }

  return null;
}

export function isValidFloor(floor: number): boolean {
  return Number.isInteger(floor) && floor >= MIN_FLOOR && floor <= MAX_FLOOR;
}

export function isValidTable(table: number): boolean {
  return Number.isInteger(table) && table >= MIN_TABLE && table <= MAX_TABLE;
}

export function isValidTableForRole(role: WorkRole, table: number): boolean {
  if (isExecutiveRole(role)) return table === 0;
  return isValidTable(table);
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
  if (trimmed.length === 0) return 'Enter a message to send.';
  if (trimmed.length > MESSAGE_MAX_LENGTH) return `Message exceeds ${MESSAGE_MAX_LENGTH} characters.`;
  return null;
}

export function truncatePreview(text: string): string {
  const compact = text.replace(/\s+/g, ' ').trim();
  if (compact.length <= PREVIEW_MAX_LENGTH) return compact;
  return compact.slice(0, PREVIEW_MAX_LENGTH - 1) + '…';
}

export function makeDmRoomId(slotA: string, slotB: string): string {
  const [first, second] = [slotA, slotB].sort();
  return `dm_${first}__${second}`;
}

export function makeGroupRoomId(seed: string): string {
  const clean = seed.replace(/[^a-zA-Z0-9]/g, '').slice(0, 12);
  return `grp_${clean || 'team'}_${Date.now().toString(36)}`;
}

/**
 * Strips messages older than MESSAGE_TTL_MS (10 minutes) and caps to MAX_ACTIVE_MESSAGES (60).
 * Called on every send (free automatic cleanup with zero extra Firestore delete writes!)
 * and on the client timer for immediate visual removal.
 */
export function pruneExpiredMessages(
  messages: ChatMessage[],
  nowMs: number,
  ttlMs: number = MESSAGE_TTL_MS,
  maxMessages: number = MAX_ACTIVE_MESSAGES,
): ChatMessage[] {
  const cutoff = nowMs - ttlMs;
  const active = messages.filter((m) => typeof m.ts === 'number' && m.ts > cutoff);
  if (active.length <= maxMessages) return active;
  return active.slice(active.length - maxMessages);
}

export function isRoomPreviewActive(room: ChatRoom, nowMs: number, ttlMs: number = MESSAGE_TTL_MS): boolean {
  return room.lastMessageAtMs > 0 && nowMs - room.lastMessageAtMs < ttlMs;
}

export function formatRemainingTime(messageTs: number, nowMs: number, ttlMs: number = MESSAGE_TTL_MS): string {
  const remainingMs = messageTs + ttlMs - nowMs;
  if (remainingMs <= 0) return '0s';
  const totalSec = Math.ceil(remainingMs / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return secs === 0 ? `${mins}m` : `${mins}m ${secs.toString().padStart(2, '0')}s`;
}

export function formatMessageClock(ts: number): string {
  const date = new Date(ts);
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function formatRelativeTime(ts: number, nowMs: number): string {
  if (!ts || nowMs - ts >= MESSAGE_TTL_MS) return '';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return 'now';
  const diffMin = Math.floor(diffSec / 60);
  return `${diffMin}m`;
}

/**
 * Computes which message ID displays each member's "Seen" avatar.
 * Each other participant appears once — beneath the latest visible message they have read.
 */
export function getSeenByMessageMap(
  messages: ChatMessage[],
  readBy: Record<string, number>,
  selfSlot: string,
  memberMap: Record<string, MemberEntry>,
  participantIds: string[],
): Record<string, SeenReceiptInfo[]> {
  const result: Record<string, SeenReceiptInfo[]> = {};
  if (messages.length === 0) return result;

  const participantSet = new Set(participantIds);
  for (const [slotId, seenTs] of Object.entries(readBy)) {
    if (slotId === selfSlot) continue;
    if (!participantSet.has(slotId)) continue;
    if (typeof seenTs !== 'number' || seenTs <= 0) continue;

    // Find the latest message whose ts <= seenTs
    let targetMsg: ChatMessage | null = null;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].ts <= seenTs) {
        targetMsg = messages[i];
        break;
      }
    }
    if (!targetMsg) continue;

    const info = memberMap[slotId];
    const parsed = parseSlotId(slotId);
    const role: WorkRole = info?.role ?? parsed?.role ?? 'employee';
    const entry: SeenReceiptInfo = {
      memberId: slotId,
      name: info?.name ?? formatRoleLabel(role),
      avatar: info?.avatar ?? '',
      role,
      floor: info?.floor ?? parsed?.floor ?? ROLE_SHARD_INDEX[role],
      table: info?.table ?? parsed?.table ?? 0,
      seenAtMs: seenTs,
    };

    if (!result[targetMsg.id]) {
      result[targetMsg.id] = [];
    }
    result[targetMsg.id].push(entry);
  }

  return result;
}

export function getRoomDisplayInfo(
  room: ChatRoom,
  selfSlot: string,
  memberMap: Record<string, MemberEntry>,
): { title: string; subtitle: string; primaryAvatar: string; primaryMember: MemberEntry | null } {
  if (room.type === 'group') {
    return {
      title: room.title || 'Team Group',
      subtitle: `${room.participantIds.length} members`,
      primaryAvatar: '',
      primaryMember: null,
    };
  }

  const otherSlot = room.participantIds.find((id) => id !== selfSlot) ?? selfSlot;
  const other = memberMap[otherSlot] ?? null;
  if (other) {
    return {
      title: other.name,
      subtitle: formatMemberLocationLong(other.role, other.table),
      primaryAvatar: other.avatar,
      primaryMember: other,
    };
  }

  const parsed = parseSlotId(otherSlot);
  if (parsed) {
    return {
      title: isExecutiveRole(parsed.role) ? formatRoleLabel(parsed.role) : `${formatRoleLabel(parsed.role)} · Table ${parsed.table}`,
      subtitle: formatMemberLocationLong(parsed.role, parsed.table),
      primaryAvatar: '',
      primaryMember: null,
    };
  }

  return {
    title: otherSlot,
    subtitle: 'Team member',
    primaryAvatar: '',
    primaryMember: null,
  };
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'PC';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function isRoomUnread(room: ChatRoom, selfSlot: string, nowMs: number): boolean {
  if (!isRoomPreviewActive(room, nowMs)) return false;
  const myRead = room.readBy[selfSlot] ?? 0;
  return room.lastMessageAtMs > myRead;
}

/**
 * Clamps image pan offsets inside the square crop frame so no blank corners ever show.
 */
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
