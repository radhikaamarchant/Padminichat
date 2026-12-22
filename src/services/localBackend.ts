import type {
  ChatAttachment,
  ChatMessage,
  ChatRoom,
  InitialSyncPayload,
  PadminiUser,
  UserStatus,
} from '../types';
import {
  ABOUT_MAX_LENGTH,
  ALLOWED_ATTACHMENT_MIMES,
  AVATAR_MAX_LENGTH,
  FILE_UPLOAD_MAX_BYTES,
  GROUP_TITLE_MAX_LENGTH,
  MESSAGE_MAX_LENGTH,
  NAME_MAX_LENGTH,
  NAME_MIN_LENGTH,
  PHONE_REGEX,
  STATUS_BG_COLORS,
  STATUS_IMAGE_MAX_LENGTH,
  STATUS_TEXT_MAX_LENGTH,
  classifyAttachmentKind,
  formatAttachmentPreview,
  isValidImageUrl,
  makeDmRoomId,
  sanitizeFileName,
  truncatePreview,
} from '../utils/chatLogic';
import type { ServerEvent } from './api';

const DB_KEY = 'padmini_chat_local_db_v1';
const ACTIVE_UID_KEY = 'padmini_chat_active_uid_v1';
const IDB_NAME = 'padmini_chat_files_v1';
const IDB_STORE = 'files';
const CHANNEL_NAME = 'padmini_chat_realtime_v1';

interface LocalOtpChallenge {
  challengeId: string;
  phone: string;
  otp: string;
  verified: boolean;
  verifiedToken: string;
  expiresAtMs: number;
}

interface LocalDbState {
  users: Record<string, PadminiUser>;
  rooms: Record<string, ChatRoom>;
  messagesByRoom: Record<string, ChatMessage[]>;
  statuses: UserStatus[];
  fileMeta: Record<string, { fileId: string; roomId: string; mimeType: string; name: string }>;
}

const otpChallenges = new Map<string, LocalOtpChallenge>();
const reservedPhones = new Map<string, number>();
const statusColorSet = new Set(STATUS_BG_COLORS);

let channel: BroadcastChannel | null = null;
const localListeners = new Set<(event: ServerEvent) => void>();

function getChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  if (!channel) {
    channel = new BroadcastChannel(CHANNEL_NAME);
    channel.addEventListener('message', (evt) => {
      const data = evt.data as ServerEvent;
      if (data && typeof data.type === 'string') {
        for (const fn of localListeners) fn(data);
      }
    });
  }
  return channel;
}

function emitEvent(event: ServerEvent): void {
  for (const fn of localListeners) fn(event);
  try {
    getChannel()?.postMessage(event);
  } catch {
    // Ignore channel errors
  }
}

function randomHex(bytes: number): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

function randomInt(min: number, maxExclusive: number): number {
  const range = maxExclusive - min;
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return min + (arr[0] % range);
}

function readDb(): LocalDbState {
  try {
    const raw = localStorage.getItem(DB_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as LocalDbState;
      if (parsed && parsed.users && parsed.rooms && parsed.messagesByRoom) {
        return {
          users: parsed.users,
          rooms: parsed.rooms,
          messagesByRoom: parsed.messagesByRoom,
          statuses: Array.isArray(parsed.statuses) ? parsed.statuses : [],
          fileMeta: parsed.fileMeta && typeof parsed.fileMeta === 'object' ? parsed.fileMeta : {},
        };
      }
    }
  } catch {
    // Fall through to clean state
  }
  return {
    users: {},
    rooms: {},
    messagesByRoom: {},
    statuses: [],
    fileMeta: {},
  };
}

function writeDb(state: LocalDbState): void {
  try {
    localStorage.setItem(DB_KEY, JSON.stringify(state));
  } catch {
    throw new Error('Browser storage is full. Please clear some old chats.');
  }
}

function getActiveUserId(): string {
  try {
    return localStorage.getItem(ACTIVE_UID_KEY) || '';
  } catch {
    return '';
  }
}

function setActiveUserId(uid: string): void {
  try {
    if (uid) localStorage.setItem(ACTIVE_UID_KEY, uid);
    else localStorage.removeItem(ACTIVE_UID_KEY);
  } catch {
    // Ignore storage restriction
  }
}

function requireActiveUser(db: LocalDbState): PadminiUser {
  const uid = getActiveUserId();
  const user = db.users[uid];
  if (!user) throw new Error('Please login to continue.');
  return user;
}

// ---------- IndexedDB for Photo / PDF / File Blobs ----------
function openFileDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) {
        req.result.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Could not open file storage.'));
  });
}

async function putBlob(fileId: string, blob: Blob): Promise<void> {
  const idb = await openFileDb();
  await new Promise<void>((resolve, reject) => {
    const tx = idb.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(blob, fileId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Could not store file.'));
  });
  idb.close();
}

async function getBlob(fileId: string): Promise<Blob | null> {
  const idb = await openFileDb();
  const result = await new Promise<Blob | null>((resolve, reject) => {
    const tx = idb.transaction(IDB_STORE, 'readonly');
    const req = tx.objectStore(IDB_STORE).get(fileId);
    req.onsuccess = () => resolve((req.result as Blob | undefined) ?? null);
    req.onerror = () => reject(req.error ?? new Error('Could not read file.'));
  });
  idb.close();
  return result;
}

async function deleteBlob(fileId: string): Promise<void> {
  try {
    const idb = await openFileDb();
    await new Promise<void>((resolve) => {
      const tx = idb.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(fileId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    idb.close();
  } catch {
    // Ignore cleanup errors
  }
}

function pruneLocks(): void {
  const now = Date.now();
  for (const [phone, expiry] of reservedPhones.entries()) {
    if (expiry < now) reservedPhones.delete(phone);
  }
  for (const [id, ch] of otpChallenges.entries()) {
    if (ch.expiresAtMs < now) otpChallenges.delete(id);
  }
}

function base64ToBlob(dataBase64: string, mimeType: string): Blob {
  const stripped = dataBase64.includes(',') ? dataBase64.split(',').pop() || '' : dataBase64;
  const binStr = atob(stripped);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i += 1) {
    bytes[i] = binStr.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

// ---------- Local Backend Operations ----------
export function localGetMe(): { user: PadminiUser } | null {
  const db = readDb();
  const uid = getActiveUserId();
  const user = db.users[uid];
  return user ? { user } : null;
}

export function localGenerateNumber(): { phone: string } {
  pruneLocks();
  const db = readDb();
  const used = new Set<string>();
  for (const u of Object.values(db.users)) used.add(u.phone);
  for (const p of reservedPhones.keys()) used.add(p);
  for (const ch of otpChallenges.values()) used.add(ch.phone);

  for (let i = 0; i < 200; i += 1) {
    const first = randomInt(6, 10);
    const rest = String(randomInt(0, 1_000_000_000)).padStart(9, '0');
    const candidate = `${first}${rest}`;
    if (PHONE_REGEX.test(candidate) && !used.has(candidate)) {
      reservedPhones.set(candidate, Date.now() + 15 * 60_000);
      return { phone: candidate };
    }
  }
  const fallback = `9${String(randomInt(100_000_000, 999_999_999))}`;
  reservedPhones.set(fallback, Date.now() + 15 * 60_000);
  return { phone: fallback };
}

export function localRequestOtp(phone: string): { challengeId: string; phone: string; autoOtp: string } {
  pruneLocks();
  const rawPhone = phone.replace(/\D/g, '');
  if (!PHONE_REGEX.test(rawPhone)) {
    throw new Error('Please generate a valid 10-digit Padmini number.');
  }
  const db = readDb();
  if (Object.values(db.users).some((u) => u.phone === rawPhone)) {
    throw new Error('That number is already taken. Please generate a new unique number.');
  }
  const challengeId = `otp_${randomHex(8)}`;
  const otp = String(randomInt(100000, 999999));
  reservedPhones.set(rawPhone, Date.now() + 15 * 60_000);
  otpChallenges.set(challengeId, {
    challengeId,
    phone: rawPhone,
    otp,
    verified: false,
    verifiedToken: '',
    expiresAtMs: Date.now() + 5 * 60_000,
  });
  return { challengeId, phone: rawPhone, autoOtp: otp };
}

export function localVerifyOtp(challengeId: string, otp: string): { verifiedToken: string; phone: string } {
  const ch = otpChallenges.get(challengeId);
  if (!ch || ch.expiresAtMs < Date.now()) {
    throw new Error('OTP expired. Please request a new number.');
  }
  if (ch.otp !== otp.replace(/\D/g, '')) {
    throw new Error('Invalid OTP code.');
  }
  ch.verified = true;
  ch.verifiedToken = randomHex(16);
  return { verifiedToken: ch.verifiedToken, phone: ch.phone };
}

export function localCreateAccount(payload: {
  verifiedToken: string;
  name: string;
  avatar: string;
  about?: string;
}): { user: PadminiUser; sessionToken: string } {
  const name = payload.name.trim();
  const about = (payload.about || '').trim().slice(0, ABOUT_MAX_LENGTH) || 'Hey there! I am using Padmini Chat.';
  if (name.length < NAME_MIN_LENGTH || name.length > NAME_MAX_LENGTH) {
    throw new Error('Name must be between 2 and 60 characters.');
  }
  if (!isValidImageUrl(payload.avatar, AVATAR_MAX_LENGTH)) {
    throw new Error('Invalid profile image format or size.');
  }

  let matched: LocalOtpChallenge | null = null;
  for (const ch of otpChallenges.values()) {
    if (ch.verified && ch.verifiedToken === payload.verifiedToken && ch.expiresAtMs >= Date.now()) {
      matched = ch;
      break;
    }
  }
  if (!matched) {
    throw new Error('OTP verification expired. Please restart signup.');
  }
  otpChallenges.delete(matched.challengeId);
  reservedPhones.delete(matched.phone);

  const db = readDb();
  if (Object.values(db.users).some((u) => u.phone === matched.phone)) {
    throw new Error('That 10-digit number is already registered. Please generate a new one.');
  }

  const nowMs = Date.now();
  const userId = `u_${randomHex(6)}`;
  const user: PadminiUser = {
    id: userId,
    phone: matched.phone,
    name,
    avatar: payload.avatar || '',
    about,
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  };
  db.users[userId] = user;

  let teamGroup = db.rooms['grp_padmini_team'];
  if (!teamGroup) {
    teamGroup = {
      roomId: 'grp_padmini_team',
      type: 'group',
      title: 'Padmini Team Group',
      participantIds: [userId],
      createdById: userId,
      lastMessageText: '',
      lastMessageSender: '',
      lastMessageAtMs: 0,
      readBy: { [userId]: nowMs },
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    };
    db.rooms['grp_padmini_team'] = teamGroup;
    db.messagesByRoom['grp_padmini_team'] = [];
  } else if (!teamGroup.participantIds.includes(userId)) {
    teamGroup.participantIds = [...teamGroup.participantIds, userId];
    teamGroup.updatedAtMs = nowMs;
  }

  writeDb(db);
  setActiveUserId(userId);
  emitEvent({ type: 'user:joined', user });
  emitEvent({ type: 'room:updated', room: teamGroup });
  return { user, sessionToken: '' };
}

export function localLookupAccounts(query: string): { users: PadminiUser[] } {
  const raw = query.trim();
  if (!raw) return { users: [] };
  const qLower = raw.toLowerCase();
  const qDigits = raw.replace(/\D/g, '');
  const db = readDb();
  const users = Object.values(db.users)
    .filter((u) => {
      if (qDigits.length >= 3 && u.phone.includes(qDigits)) return true;
      return u.name.toLowerCase().includes(qLower);
    })
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, 12);
  return { users };
}

export function localLoginWithAgree(userId: string): { user: PadminiUser; sessionToken: string } {
  const db = readDb();
  const user = db.users[userId];
  if (!user) throw new Error('Account not found.');
  setActiveUserId(user.id);
  return { user, sessionToken: '' };
}

export function localLogout(): void {
  setActiveUserId('');
}

export function localFetchSync(): InitialSyncPayload {
  const db = readDb();
  const self = requireActiveUser(db);
  const users = Object.values(db.users).sort((a, b) => a.name.localeCompare(b.name));
  const rooms = Object.values(db.rooms)
    .filter((r) => r.participantIds.includes(self.id))
    .sort((a, b) => (b.lastMessageAtMs || b.updatedAtMs) - (a.lastMessageAtMs || a.updatedAtMs));
  const messagesByRoom: Record<string, ChatMessage[]> = {};
  for (const r of rooms) {
    messagesByRoom[r.roomId] = db.messagesByRoom[r.roomId] ?? [];
  }
  const statuses = [...db.statuses].sort((a, b) => b.createdAtMs - a.createdAtMs);
  return {
    self,
    users,
    rooms,
    messagesByRoom,
    statuses,
    onlineUserIds: [self.id],
  };
}

export function localUpdateProfile(payload: {
  name: string;
  avatar: string;
  about: string;
}): { user: PadminiUser } {
  const db = readDb();
  const self = requireActiveUser(db);
  const nextName = payload.name.trim();
  if (nextName.length < NAME_MIN_LENGTH || nextName.length > NAME_MAX_LENGTH) {
    throw new Error('Name must be between 2 and 60 characters.');
  }
  if (!isValidImageUrl(payload.avatar, AVATAR_MAX_LENGTH)) {
    throw new Error('Invalid profile image format or size.');
  }
  self.name = nextName;
  self.avatar = payload.avatar;
  self.about = payload.about.trim().slice(0, ABOUT_MAX_LENGTH) || 'Hey there! I am using Padmini Chat.';
  self.updatedAtMs = Date.now();
  writeDb(db);
  emitEvent({ type: 'user:updated', user: self });
  return { user: self };
}

export function localOpenDm(otherUserId: string): { room: ChatRoom; messages: ChatMessage[] } {
  const db = readDb();
  const self = requireActiveUser(db);
  const other = db.users[otherUserId];
  if (!other || other.id === self.id) {
    throw new Error('Please select a valid user to chat with.');
  }
  const roomId = makeDmRoomId(self.id, other.id);
  let room = db.rooms[roomId];
  if (!room) {
    const nowMs = Date.now();
    room = {
      roomId,
      type: 'dm',
      title: '',
      participantIds: [self.id, other.id],
      createdById: self.id,
      lastMessageText: '',
      lastMessageSender: '',
      lastMessageAtMs: 0,
      readBy: { [self.id]: nowMs },
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    };
    db.rooms[roomId] = room;
    db.messagesByRoom[roomId] = [];
    writeDb(db);
    emitEvent({ type: 'room:updated', room });
  }
  return { room, messages: db.messagesByRoom[roomId] ?? [] };
}

export function localCreateGroup(
  title: string,
  participantIds: string[],
): { room: ChatRoom; messages: ChatMessage[] } {
  const db = readDb();
  const self = requireActiveUser(db);
  const trimmed = title.trim();
  if (trimmed.length < 2 || trimmed.length > GROUP_TITLE_MAX_LENGTH) {
    throw new Error('Group name must be between 2 and 80 characters.');
  }
  const validIds = Array.from(
    new Set([self.id, ...participantIds.filter((id) => Boolean(db.users[id]))]),
  ).slice(0, 100);
  if (validIds.length < 2) {
    throw new Error('Select at least 1 other member for a group.');
  }
  const nowMs = Date.now();
  const roomId = `grp_${randomHex(6)}`;
  const room: ChatRoom = {
    roomId,
    type: 'group',
    title: trimmed,
    participantIds: validIds,
    createdById: self.id,
    lastMessageText: '',
    lastMessageSender: '',
    lastMessageAtMs: 0,
    readBy: { [self.id]: nowMs },
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  };
  db.rooms[roomId] = room;
  db.messagesByRoom[roomId] = [];
  writeDb(db);
  emitEvent({ type: 'room:updated', room });
  return { room, messages: [] };
}

export function localSendMessage(roomId: string, text: string): { message: ChatMessage; room: ChatRoom } {
  const db = readDb();
  const self = requireActiveUser(db);
  const room = db.rooms[roomId];
  if (!room || !room.participantIds.includes(self.id)) {
    throw new Error('Conversation not found.');
  }
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > MESSAGE_MAX_LENGTH) {
    throw new Error(`Message must be 1 to ${MESSAGE_MAX_LENGTH} characters.`);
  }
  const nowMs = Date.now();
  const message: ChatMessage = {
    id: `m_${nowMs.toString(36)}_${randomHex(3)}`,
    roomId,
    senderId: self.id,
    senderName: self.name,
    text: trimmed,
    ts: nowMs,
  };
  if (!db.messagesByRoom[roomId]) db.messagesByRoom[roomId] = [];
  db.messagesByRoom[roomId].push(message);
  room.lastMessageText = truncatePreview(trimmed, 120);
  room.lastMessageSender = self.name;
  room.lastMessageAtMs = nowMs;
  room.readBy[self.id] = nowMs;
  room.updatedAtMs = nowMs;
  writeDb(db);
  emitEvent({ type: 'message:new', roomId, message, room });
  return { message, room };
}

export async function localUploadAttachment(
  roomId: string,
  payload: { name: string; mimeType: string; dataBase64: string; caption?: string },
): Promise<{ message: ChatMessage; room: ChatRoom }> {
  const db = readDb();
  const self = requireActiveUser(db);
  const room = db.rooms[roomId];
  if (!room || !room.participantIds.includes(self.id)) {
    throw new Error('Conversation not found.');
  }
  const mimeType = payload.mimeType.trim().toLowerCase();
  if (!ALLOWED_ATTACHMENT_MIMES.has(mimeType)) {
    throw new Error('Unsupported file type.');
  }
  const blob = base64ToBlob(payload.dataBase64, mimeType);
  if (blob.size === 0 || blob.size > FILE_UPLOAD_MAX_BYTES) {
    throw new Error('File size must be under 10 MB.');
  }
  const fileId = `f_${Date.now().toString(36)}_${randomHex(5)}`;
  const safeName = sanitizeFileName(payload.name);
  await putBlob(fileId, blob);

  const kind = classifyAttachmentKind(mimeType, safeName);
  const caption = (payload.caption || '').trim().slice(0, MESSAGE_MAX_LENGTH);
  const nowMs = Date.now();
  const attachment: ChatAttachment = {
    fileId,
    kind,
    name: safeName,
    mimeType,
    sizeBytes: blob.size,
    url: `local-file://${fileId}`,
  };
  const message: ChatMessage = {
    id: `m_${nowMs.toString(36)}_${randomHex(3)}`,
    roomId,
    senderId: self.id,
    senderName: self.name,
    text: caption,
    ts: nowMs,
    attachment,
  };
  db.fileMeta[fileId] = { fileId, roomId, mimeType, name: safeName };
  if (!db.messagesByRoom[roomId]) db.messagesByRoom[roomId] = [];
  db.messagesByRoom[roomId].push(message);
  room.lastMessageText = formatAttachmentPreview(attachment, caption);
  room.lastMessageSender = self.name;
  room.lastMessageAtMs = nowMs;
  room.readBy[self.id] = nowMs;
  room.updatedAtMs = nowMs;
  writeDb(db);
  emitEvent({ type: 'message:new', roomId, message, room });
  return { message, room };
}

export async function localFetchFileBlob(url: string): Promise<Blob> {
  const fileId = url.replace('local-file://', '');
  const blob = await getBlob(fileId);
  if (!blob) throw new Error('File not found in browser storage.');
  return blob;
}

export function localMarkRoomRead(roomId: string, seenAtMs: number): { room: ChatRoom } {
  const db = readDb();
  const self = requireActiveUser(db);
  const room = db.rooms[roomId];
  if (!room || !room.participantIds.includes(self.id)) {
    throw new Error('Conversation not found.');
  }
  if ((room.readBy[self.id] ?? 0) < seenAtMs) {
    room.readBy[self.id] = seenAtMs;
    room.updatedAtMs = Date.now();
    writeDb(db);
    emitEvent({ type: 'room:read', roomId, userId: self.id, seenAtMs });
  }
  return { room };
}

export async function localClearRoom(roomId: string): Promise<{ room: ChatRoom }> {
  const db = readDb();
  const self = requireActiveUser(db);
  const room = db.rooms[roomId];
  if (!room || !room.participantIds.includes(self.id)) {
    throw new Error('Conversation not found.');
  }
  for (const m of db.messagesByRoom[roomId] ?? []) {
    if (m.attachment?.fileId) {
      delete db.fileMeta[m.attachment.fileId];
      await deleteBlob(m.attachment.fileId);
    }
  }
  db.messagesByRoom[roomId] = [];
  room.lastMessageText = '';
  room.lastMessageSender = '';
  room.lastMessageAtMs = 0;
  room.updatedAtMs = Date.now();
  writeDb(db);
  emitEvent({ type: 'room:cleared', roomId, room });
  return { room };
}

export function localAddGroupMember(roomId: string, userId: string): { room: ChatRoom } {
  const db = readDb();
  const self = requireActiveUser(db);
  const room = db.rooms[roomId];
  if (!room || room.type !== 'group' || !room.participantIds.includes(self.id)) {
    throw new Error('Group not found.');
  }
  if (!db.users[userId]) throw new Error('User not found.');
  if (!room.participantIds.includes(userId)) {
    room.participantIds = [...room.participantIds, userId];
    room.updatedAtMs = Date.now();
    writeDb(db);
    emitEvent({ type: 'room:updated', room });
  }
  return { room };
}

export async function localDeleteGroup(roomId: string): Promise<{ ok: boolean }> {
  const db = readDb();
  const self = requireActiveUser(db);
  const room = db.rooms[roomId];
  if (!room || room.type !== 'group' || room.createdById !== self.id) {
    throw new Error('Only the group creator can delete this group.');
  }
  for (const m of db.messagesByRoom[roomId] ?? []) {
    if (m.attachment?.fileId) {
      delete db.fileMeta[m.attachment.fileId];
      await deleteBlob(m.attachment.fileId);
    }
  }
  delete db.rooms[roomId];
  delete db.messagesByRoom[roomId];
  writeDb(db);
  emitEvent({ type: 'room:deleted', roomId });
  return { ok: true };
}

export function localPostStatus(payload: {
  kind: 'text' | 'image';
  text?: string;
  bgColor?: string;
  imageUrl?: string;
}): { status: UserStatus } {
  const db = readDb();
  const self = requireActiveUser(db);
  const kind = payload.kind === 'image' ? 'image' : 'text';
  const text = (payload.text || '').trim().slice(0, STATUS_TEXT_MAX_LENGTH);
  const bgColor = payload.bgColor && statusColorSet.has(payload.bgColor) ? payload.bgColor : '#008069';
  const imageUrl = payload.imageUrl || '';

  if (kind === 'text' && !text) throw new Error('Write something for your status.');
  if (kind === 'image' && (!imageUrl || !isValidImageUrl(imageUrl, STATUS_IMAGE_MAX_LENGTH))) {
    throw new Error('Please select a valid photo for your status.');
  }

  const status: UserStatus = {
    id: `st_${Date.now().toString(36)}_${randomHex(3)}`,
    userId: self.id,
    kind,
    text,
    bgColor,
    imageUrl: kind === 'image' ? imageUrl : '',
    createdAtMs: Date.now(),
    viewerIds: [],
  };
  db.statuses.unshift(status);
  if (db.statuses.length > 200) db.statuses.length = 200;
  writeDb(db);
  emitEvent({ type: 'status:new', status });
  return { status };
}

export function localViewStatus(statusId: string): { status: UserStatus } {
  const db = readDb();
  const self = requireActiveUser(db);
  const status = db.statuses.find((s) => s.id === statusId);
  if (!status) throw new Error('Status not found.');
  if (status.userId !== self.id && !status.viewerIds.includes(self.id)) {
    status.viewerIds.push(self.id);
    writeDb(db);
    emitEvent({ type: 'status:viewed', statusId, viewerId: self.id });
  }
  return { status };
}

export function localDeleteStatus(statusId: string): { ok: boolean } {
  const db = readDb();
  const self = requireActiveUser(db);
  const idx = db.statuses.findIndex((s) => s.id === statusId);
  if (idx === -1) throw new Error('Status not found.');
  if (db.statuses[idx].userId !== self.id) {
    throw new Error('You can only delete your own status.');
  }
  db.statuses.splice(idx, 1);
  writeDb(db);
  emitEvent({ type: 'status:deleted', statusId });
  return { ok: true };
}

export function localConnectEvents(
  onEvent: (event: ServerEvent) => void,
  onStatusChange?: (connected: boolean) => void,
): () => void {
  localListeners.add(onEvent);
  getChannel();
  onStatusChange?.(true);
  const uid = getActiveUserId();
  if (uid) {
    onEvent({ type: 'auth:ok', userId: uid, onlineUserIds: [uid] });
  }
  return () => {
    localListeners.delete(onEvent);
    onStatusChange?.(false);
  };
}
