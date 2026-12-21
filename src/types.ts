export type AppMode = 'chat' | 'member';
export type BackendMode = 'firebase' | 'preview';
export type RoomFilter = 'all' | 'dm' | 'group';
export type WorkRole = 'founder' | 'ceo' | 'hr' | 'manager' | 'employee';
export type LoginTab = 'login' | 'create';

export interface MemberEntry {
  uid: string;
  memberId: string; // e.g. WORK_FOUNDER, WORK_CEO, WORK_HR, WORK_MANAGER_T15, WORK_EMPLOYEE_T42
  name: string;
  role: WorkRole;
  floor: number; // internal directory shard index (0=founder, 1=ceo, 2=hr, 3=manager, 4=employee)
  table: number; // 0 for Founder/CEO/HR (no table), 1..100 for Manager/Employee
  avatar: string; // compact data URL or bundled asset path
  updatedAtMs: number;
}

export interface ChatMessage {
  id: string;
  senderSlot: string;
  senderUid: string;
  senderName: string;
  text: string;
  ts: number; // epoch ms
}

export interface ChatRoom {
  roomId: string;
  type: 'dm' | 'group';
  title: string;
  participantIds: string[];
  participantUids: string[];
  createdByUid: string;
  createdBySlot: string;
  lastMessageText: string;
  lastMessageSender: string;
  lastMessageAtMs: number;
  readBy: Record<string, number>;
  createdAtMs?: number;
  updatedAtMs?: number;
}

export interface SeenReceiptInfo {
  memberId: string;
  name: string;
  avatar: string;
  role: WorkRole;
  floor: number;
  table: number;
  seenAtMs: number;
}
