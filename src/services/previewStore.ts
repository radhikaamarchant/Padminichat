import type { ChatMessage, ChatRoom, MemberEntry, WorkRole } from '../types';
import {
  MESSAGE_MAX_LENGTH,
  NAME_MAX_LENGTH,
  PREVIEW_MAX_LENGTH,
  ROLE_SHARD_INDEX,
  isExecutiveRole,
  makeDmRoomId,
  makeGroupRoomId,
  makeWorkSlotId,
  pruneExpiredMessages,
  truncatePreview,
} from '../utils/chatLogic';

const PREVIEW_STORAGE_KEY = 'padmini_preview_state_v2';
const PREVIEW_CHANNEL_NAME = 'padmini_chat_preview_sync_v2';

// Bundled generated studio headshot portraits (zero broken external links!)
export const SAMPLE_AVATARS = {
  priya: '/src/assets/images/avatar_priya_patel_1797883514272.jpg',
  rahul: '/src/assets/images/avatar_rahul_desai_1797883514237.jpg',
  meera: '/src/assets/images/avatar_meera_shah_1797883514278.jpg',
  arjun: '/src/assets/images/avatar_arjun_mehta_1797883513883.jpg',
  kavya: '/src/assets/images/avatar_kavya_joshi_1797883514601.jpg',
};

export interface PreviewState {
  members: Record<string, MemberEntry>;
  rooms: Record<string, ChatRoom>;
  messages: Record<string, ChatMessage[]>;
}

function buildSeedState(nowMs: number): PreviewState {
  const members: Record<string, MemberEntry> = {
    WORK_FOUNDER: {
      uid: 'preview_priya',
      memberId: 'WORK_FOUNDER',
      name: 'Priya Patel',
      role: 'founder',
      floor: ROLE_SHARD_INDEX.founder,
      table: 0,
      avatar: SAMPLE_AVATARS.priya,
      updatedAtMs: nowMs - 600_000,
    },
    WORK_CEO: {
      uid: 'preview_rahul',
      memberId: 'WORK_CEO',
      name: 'Rahul Desai',
      role: 'ceo',
      floor: ROLE_SHARD_INDEX.ceo,
      table: 0,
      avatar: SAMPLE_AVATARS.rahul,
      updatedAtMs: nowMs - 550_000,
    },
    WORK_HR: {
      uid: 'preview_meera',
      memberId: 'WORK_HR',
      name: 'Meera Shah',
      role: 'hr',
      floor: ROLE_SHARD_INDEX.hr,
      table: 0,
      avatar: SAMPLE_AVATARS.meera,
      updatedAtMs: nowMs - 500_000,
    },
    WORK_MANAGER_T15: {
      uid: 'preview_arjun',
      memberId: 'WORK_MANAGER_T15',
      name: 'Arjun Mehta',
      role: 'manager',
      floor: ROLE_SHARD_INDEX.manager,
      table: 15,
      avatar: SAMPLE_AVATARS.arjun,
      updatedAtMs: nowMs - 450_000,
    },
    WORK_EMPLOYEE_T42: {
      uid: 'preview_kavya',
      memberId: 'WORK_EMPLOYEE_T42',
      name: 'Kavya Joshi',
      role: 'employee',
      floor: ROLE_SHARD_INDEX.employee,
      table: 42,
      avatar: SAMPLE_AVATARS.kavya,
      updatedAtMs: nowMs - 400_000,
    },
  };

  const grpId = 'grp_padmini_core';
  const dmId = makeDmRoomId('WORK_FOUNDER', 'WORK_CEO');

  const grpMsgs: ChatMessage[] = [
    {
      id: 'seed_g1',
      senderSlot: 'WORK_CEO',
      senderUid: 'preview_rahul',
      senderName: 'Rahul Desai',
      text: 'આજનું ડિસ્કશન શરૂ કરીએ — બધા ટીમ મેમ્બર પોતાનું અપડેટ શેર કરજો.',
      ts: nowMs - 180_000,
    },
    {
      id: 'seed_g2',
      senderSlot: 'WORK_HR',
      senderUid: 'preview_meera',
      senderName: 'Meera Shah',
      text: 'નવા Manager અને Employee એકાઉન્ટ્સ હવે Work અને Table નંબરથી વેરિફાય થાય છે.',
      ts: nowMs - 120_000,
    },
    {
      id: 'seed_g3',
      senderSlot: 'WORK_MANAGER_T15',
      senderUid: 'preview_arjun',
      senderName: 'Arjun Mehta',
      text: 'Super fast message delivery! બધા messages 10 min માં auto-delete થાય છે.',
      ts: nowMs - 65_000,
    },
  ];

  const dmMsgs: ChatMessage[] = [
    {
      id: 'seed_d1',
      senderSlot: 'WORK_CEO',
      senderUid: 'preview_rahul',
      senderName: 'Rahul Desai',
      text: 'Priya, meeting link send કરશો 2 min માં?',
      ts: nowMs - 95_000,
    },
    {
      id: 'seed_d2',
      senderSlot: 'WORK_FOUNDER',
      senderUid: 'preview_priya',
      senderName: 'Priya Patel',
      text: 'હા, હમણાં જ મોકલું છું.',
      ts: nowMs - 45_000,
    },
  ];

  const rooms: Record<string, ChatRoom> = {
    [grpId]: {
      roomId: grpId,
      type: 'group',
      title: 'Padmini Core Team',
      participantIds: [
        'WORK_FOUNDER',
        'WORK_CEO',
        'WORK_HR',
        'WORK_MANAGER_T15',
        'WORK_EMPLOYEE_T42',
      ],
      participantUids: [
        'preview_priya',
        'preview_rahul',
        'preview_meera',
        'preview_arjun',
        'preview_kavya',
      ],
      createdByUid: 'preview_priya',
      createdBySlot: 'WORK_FOUNDER',
      lastMessageText: truncatePreview(grpMsgs[grpMsgs.length - 1].text),
      lastMessageSender: 'Arjun Mehta',
      lastMessageAtMs: grpMsgs[grpMsgs.length - 1].ts,
      readBy: {
        WORK_FOUNDER: nowMs - 60_000,
        WORK_CEO: grpMsgs[2].ts,
        WORK_HR: grpMsgs[2].ts,
        WORK_MANAGER_T15: grpMsgs[2].ts,
        WORK_EMPLOYEE_T42: grpMsgs[1].ts,
      },
      createdAtMs: nowMs - 300_000,
      updatedAtMs: grpMsgs[2].ts,
    },
    [dmId]: {
      roomId: dmId,
      type: 'dm',
      title: '',
      participantIds: ['WORK_FOUNDER', 'WORK_CEO'],
      participantUids: ['preview_priya', 'preview_rahul'],
      createdByUid: 'preview_priya',
      createdBySlot: 'WORK_FOUNDER',
      lastMessageText: truncatePreview(dmMsgs[dmMsgs.length - 1].text),
      lastMessageSender: 'Priya Patel',
      lastMessageAtMs: dmMsgs[dmMsgs.length - 1].ts,
      readBy: {
        WORK_FOUNDER: dmMsgs[1].ts,
        WORK_CEO: dmMsgs[1].ts,
      },
      createdAtMs: nowMs - 200_000,
      updatedAtMs: dmMsgs[1].ts,
    },
  };

  return {
    members,
    rooms,
    messages: {
      [grpId]: grpMsgs,
      [dmId]: dmMsgs,
    },
  };
}

let channel: BroadcastChannel | null = null;
function getChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  if (!channel) {
    channel = new BroadcastChannel(PREVIEW_CHANNEL_NAME);
  }
  return channel;
}

export function loadPreviewState(): PreviewState {
  const nowMs = Date.now();
  try {
    const raw = localStorage.getItem(PREVIEW_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as PreviewState;
      if (parsed && parsed.members && parsed.rooms && parsed.messages) {
        const prunedMessages: Record<string, ChatMessage[]> = {};
        for (const [roomId, msgs] of Object.entries(parsed.messages)) {
          prunedMessages[roomId] = pruneExpiredMessages(msgs, nowMs);
        }
        return { ...parsed, messages: prunedMessages };
      }
    }
  } catch {
    // ignore corrupted cache
  }
  const seeded = buildSeedState(nowMs);
  savePreviewState(seeded);
  return seeded;
}

export function savePreviewState(state: PreviewState): void {
  try {
    localStorage.setItem(PREVIEW_STORAGE_KEY, JSON.stringify(state));
    getChannel()?.postMessage({ type: 'sync', ts: Date.now() });
  } catch {
    // ignore quota issues
  }
}

export function subscribePreviewSync(onChange: () => void): () => void {
  const ch = getChannel();
  const handleMsg = () => onChange();
  const handleStorage = (e: StorageEvent) => {
    if (e.key === PREVIEW_STORAGE_KEY) onChange();
  };
  ch?.addEventListener('message', handleMsg);
  window.addEventListener('storage', handleStorage);
  return () => {
    ch?.removeEventListener('message', handleMsg);
    window.removeEventListener('storage', handleStorage);
  };
}

export function previewSaveProfile(params: {
  name: string;
  role: WorkRole;
  table: number;
  avatar: string;
  previousProfile: MemberEntry | null;
  isCreateMode?: boolean;
}): MemberEntry {
  const state = loadPreviewState();
  const effectiveTable = isExecutiveRole(params.role) ? 0 : params.table;
  const memberId = makeWorkSlotId(params.role, effectiveTable);
  const existingOccupant = state.members[memberId];

  // Prevent overwriting another account during Create Account or Profile edit
  if (
    params.isCreateMode &&
    existingOccupant &&
    (!params.previousProfile || params.previousProfile.memberId !== memberId)
  ) {
    throw new Error(`SLOT_OCCUPIED:${existingOccupant.name}`);
  }
  if (
    params.previousProfile &&
    params.previousProfile.memberId !== memberId &&
    existingOccupant
  ) {
    throw new Error(`SLOT_OCCUPIED:${existingOccupant.name}`);
  }

  const uid =
    params.previousProfile?.uid ??
    existingOccupant?.uid ??
    `preview_${memberId.toLowerCase()}_${Date.now().toString(36)}`;

  const entry: MemberEntry = {
    uid,
    memberId,
    name: params.name.trim().slice(0, NAME_MAX_LENGTH),
    role: params.role,
    floor: ROLE_SHARD_INDEX[params.role],
    table: effectiveTable,
    avatar: params.avatar,
    updatedAtMs: Date.now(),
  };

  if (params.previousProfile && params.previousProfile.memberId !== memberId) {
    delete state.members[params.previousProfile.memberId];
  }
  state.members[memberId] = entry;

  // Ensure the joined member is part of Padmini Core Team group if it exists
  const coreRoom = state.rooms['grp_padmini_core'];
  if (coreRoom && !coreRoom.participantIds.includes(memberId)) {
    coreRoom.participantIds = Array.from(new Set([...coreRoom.participantIds, memberId])).slice(0, 50);
    coreRoom.participantUids = Array.from(new Set([...coreRoom.participantUids, uid])).slice(0, 50);
  }

  savePreviewState(state);
  return entry;
}

export function previewCreateOrOpenDm(self: MemberEntry, other: MemberEntry): ChatRoom {
  const state = loadPreviewState();
  const roomId = makeDmRoomId(self.memberId, other.memberId);
  if (state.rooms[roomId]) return state.rooms[roomId];
  const nowMs = Date.now();
  const room: ChatRoom = {
    roomId,
    type: 'dm',
    title: '',
    participantIds: Array.from(new Set([self.memberId, other.memberId])),
    participantUids: Array.from(new Set([self.uid, other.uid])),
    createdByUid: self.uid,
    createdBySlot: self.memberId,
    lastMessageText: '',
    lastMessageSender: '',
    lastMessageAtMs: 0,
    readBy: { [self.memberId]: nowMs },
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  };
  state.rooms[roomId] = room;
  state.messages[roomId] = [];
  savePreviewState(state);
  return room;
}

export function previewCreateGroup(
  self: MemberEntry,
  title: string,
  members: MemberEntry[],
): ChatRoom {
  const state = loadPreviewState();
  const roomId = makeGroupRoomId(title);
  const nowMs = Date.now();
  const room: ChatRoom = {
    roomId,
    type: 'group',
    title: title.trim().slice(0, 80),
    participantIds: Array.from(new Set([self.memberId, ...members.map((m) => m.memberId)])).slice(0, 50),
    participantUids: Array.from(new Set([self.uid, ...members.map((m) => m.uid)])).slice(0, 50),
    createdByUid: self.uid,
    createdBySlot: self.memberId,
    lastMessageText: '',
    lastMessageSender: '',
    lastMessageAtMs: 0,
    readBy: { [self.memberId]: nowMs },
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  };
  state.rooms[roomId] = room;
  state.messages[roomId] = [];
  savePreviewState(state);
  return room;
}

export function previewSendMessage(
  roomId: string,
  sender: MemberEntry,
  text: string,
): ChatMessage {
  const state = loadPreviewState();
  const nowMs = Date.now();
  const cleanText = text.trim().slice(0, MESSAGE_MAX_LENGTH);
  const newMsg: ChatMessage = {
    id: `m_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    senderSlot: sender.memberId,
    senderUid: sender.uid,
    senderName: sender.name.slice(0, NAME_MAX_LENGTH),
    text: cleanText,
    ts: nowMs,
  };
  const existing = state.messages[roomId] ?? [];
  state.messages[roomId] = pruneExpiredMessages([...existing, newMsg], nowMs);
  const room = state.rooms[roomId];
  if (room) {
    room.lastMessageText = truncatePreview(cleanText).slice(0, PREVIEW_MAX_LENGTH);
    room.lastMessageSender = sender.name.slice(0, NAME_MAX_LENGTH);
    room.lastMessageAtMs = nowMs;
    room.readBy[sender.memberId] = nowMs;
    room.updatedAtMs = nowMs;
  }
  savePreviewState(state);
  return newMsg;
}

export function previewClearMessages(roomId: string): void {
  const state = loadPreviewState();
  state.messages[roomId] = [];
  const room = state.rooms[roomId];
  if (room) {
    room.lastMessageText = '';
    room.lastMessageSender = '';
    room.lastMessageAtMs = 0;
    room.updatedAtMs = Date.now();
  }
  savePreviewState(state);
}

export function previewMarkRead(roomId: string, memberSlot: string, seenTs: number): void {
  const state = loadPreviewState();
  const room = state.rooms[roomId];
  if (!room) return;
  if ((room.readBy[memberSlot] ?? 0) >= seenTs) return;
  room.readBy[memberSlot] = seenTs;
  room.updatedAtMs = Date.now();
  savePreviewState(state);
}

export function previewDeleteGroup(roomId: string): void {
  const state = loadPreviewState();
  delete state.rooms[roomId];
  delete state.messages[roomId];
  savePreviewState(state);
}

export function previewAddMemberToGroup(roomId: string, member: MemberEntry): void {
  const state = loadPreviewState();
  const room = state.rooms[roomId];
  if (!room) return;
  if (!room.participantIds.includes(member.memberId)) {
    room.participantIds = [...room.participantIds, member.memberId].slice(0, 50);
  }
  if (!room.participantUids.includes(member.uid)) {
    room.participantUids = [...room.participantUids, member.uid].slice(0, 50);
  }
  room.updatedAtMs = Date.now();
  savePreviewState(state);
}
