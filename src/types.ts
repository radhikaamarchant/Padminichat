export type AppTab = 'chats' | 'status' | 'people' | 'profile';
export type RoomFilter = 'all' | 'dm' | 'group';

export interface PadminiUser {
  id: string;
  phone: string; // unique 10-digit auto-generated Padmini number (e.g. "9000148293")
  name: string;
  avatar: string; // compact data URL or bundled asset path
  about: string; // short WhatsApp-style bio/about line
  createdAtMs: number;
  updatedAtMs: number;
  online?: boolean;
}

export interface ChatAttachment {
  fileId: string;
  kind: 'image' | 'pdf' | 'file';
  name: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
}

export interface ChatMessage {
  id: string;
  roomId: string;
  senderId: string;
  senderName: string;
  text: string;
  ts: number;
  attachment?: ChatAttachment | null;
}

export interface ChatRoom {
  roomId: string;
  type: 'dm' | 'group';
  title: string;
  participantIds: string[];
  createdById: string;
  lastMessageText: string;
  lastMessageSender: string;
  lastMessageAtMs: number;
  readBy: Record<string, number>; // userId -> latest read message timestamp
  createdAtMs: number;
  updatedAtMs: number;
}

export interface UserStatus {
  id: string;
  userId: string;
  kind: 'text' | 'image';
  text: string;
  bgColor: string;
  imageUrl: string;
  createdAtMs: number;
  viewerIds: string[]; // users who viewed this status
}

export interface SeenReceiptInfo {
  userId: string;
  name: string;
  avatar: string;
  phone: string;
  seenAtMs: number;
}

export interface InitialSyncPayload {
  self: PadminiUser;
  users: PadminiUser[];
  rooms: ChatRoom[];
  messagesByRoom: Record<string, ChatMessage[]>;
  statuses: UserStatus[];
  onlineUserIds: string[];
}
