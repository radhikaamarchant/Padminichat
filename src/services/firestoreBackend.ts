import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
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
import { db, handleFirestoreError, OperationType, testFirestoreConnection } from './firebase';
import type { ServerEvent } from './api';

const ACTIVE_UID_KEY = 'padmini_chat_active_uid_v1';
const CACHE_IDB_NAME = 'padmini_chat_file_cache_v1';
const CACHE_IDB_STORE = 'files';

const USERS_COL = 'padminiUsers';
const PHONES_COL = 'padminiPhones';
const ROOMS_COL = 'padminiRooms';
const STATUSES_COL = 'padminiStatuses';
const FILES_COL = 'padminiFiles';
const TEAM_GROUP_ID = 'grp_padmini_team';
const CHUNK_CHAR_SIZE = 440_000; // Safely below 450,000 rule limit & 1 MiB doc limit
const ONLINE_WINDOW_MS = 150_000;
const HEARTBEAT_INTERVAL_MS = 60_000;

interface FirestoreUserDoc extends PadminiUser {
  lastSeenAtMs: number;
}

interface OtpChallenge {
  challengeId: string;
  phone: string;
  otp: string;
  verified: boolean;
  verifiedToken: string;
  expiresAtMs: number;
}

const otpChallenges = new Map<string, OtpChallenge>();
const statusColorSet = new Set(STATUS_BG_COLORS);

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
    // Ignore storage quota / privacy mode restrictions
  }
}

function stripUserDoc(raw: FirestoreUserDoc): PadminiUser {
  return {
    id: raw.id,
    phone: raw.phone,
    name: raw.name,
    avatar: raw.avatar || '',
    about: raw.about || 'Hey there! I am using Padmini Chat.',
    createdAtMs: raw.createdAtMs,
    updatedAtMs: raw.updatedAtMs,
  };
}

function isUserOnline(raw: Partial<FirestoreUserDoc>, nowMs: number, selfId?: string): boolean {
  if (selfId && raw.id === selfId) return true;
  if (typeof raw.lastSeenAtMs !== 'number') return false;
  return nowMs - raw.lastSeenAtMs <= ONLINE_WINDOW_MS;
}

function sortRooms(rooms: ChatRoom[]): ChatRoom[] {
  return [...rooms].sort(
    (a, b) => (b.lastMessageAtMs || b.updatedAtMs) - (a.lastMessageAtMs || a.updatedAtMs),
  );
}

function normalizeMessage(raw: ChatMessage): ChatMessage {
  return {
    id: raw.id,
    roomId: raw.roomId,
    senderId: raw.senderId,
    senderName: raw.senderName,
    text: raw.text || '',
    ts: raw.ts,
    attachment: raw.attachment ?? null,
  };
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

function stripDataUrlPrefix(dataBase64: string): string {
  return dataBase64.includes(',') ? dataBase64.split(',').pop() || '' : dataBase64;
}

function estimateBase64Bytes(cleanBase64: string): number {
  const len = cleanBase64.length;
  if (len === 0) return 0;
  const padding = cleanBase64.endsWith('==') ? 2 : cleanBase64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((len * 3) / 4) - padding);
}

// ---------- IndexedDB Local Cache for Downloaded Attachments (0 repeat reads!) ----------
function openFileCache(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(CACHE_IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(CACHE_IDB_STORE)) {
        req.result.createObjectStore(CACHE_IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Could not open file cache.'));
  });
}

async function getCachedBlob(fileId: string): Promise<Blob | null> {
  try {
    const idb = await openFileCache();
    const blob = await new Promise<Blob | null>((resolve) => {
      const tx = idb.transaction(CACHE_IDB_STORE, 'readonly');
      const req = tx.objectStore(CACHE_IDB_STORE).get(fileId);
      req.onsuccess = () => resolve((req.result as Blob | undefined) ?? null);
      req.onerror = () => resolve(null);
    });
    idb.close();
    return blob;
  } catch {
    return null;
  }
}

async function setCachedBlob(fileId: string, blob: Blob): Promise<void> {
  try {
    const idb = await openFileCache();
    await new Promise<void>((resolve) => {
      const tx = idb.transaction(CACHE_IDB_STORE, 'readwrite');
      tx.objectStore(CACHE_IDB_STORE).put(blob, fileId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    idb.close();
  } catch {
    // Ignore cache write failures
  }
}

async function deleteCachedBlob(fileId: string): Promise<void> {
  try {
    const idb = await openFileCache();
    await new Promise<void>((resolve) => {
      const tx = idb.transaction(CACHE_IDB_STORE, 'readwrite');
      tx.objectStore(CACHE_IDB_STORE).delete(fileId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    idb.close();
  } catch {
    // Ignore cache delete failures
  }
}

function requireActiveUid(): string {
  const uid = getActiveUserId();
  if (!uid) throw new Error('Please login to continue.');
  return uid;
}

async function requireActiveUserDoc(): Promise<FirestoreUserDoc> {
  const uid = requireActiveUid();
  const path = `${USERS_COL}/${uid}`;
  try {
    const snap = await getDoc(doc(db, USERS_COL, uid));
    if (!snap.exists()) {
      setActiveUserId('');
      throw new Error('Please login to continue.');
    }
    return snap.data() as FirestoreUserDoc;
  } catch (err) {
    if (err instanceof Error && err.message === 'Please login to continue.') throw err;
    handleFirestoreError(err, OperationType.GET, path);
  }
}

// ---------- Auth ----------
export async function fsGetMe(): Promise<{ user: PadminiUser } | null> {
  void testFirestoreConnection();
  const uid = getActiveUserId();
  if (!uid) return null;
  try {
    const snap = await getDoc(doc(db, USERS_COL, uid));
    if (!snap.exists()) {
      setActiveUserId('');
      return null;
    }
    return { user: stripUserDoc(snap.data() as FirestoreUserDoc) };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `${USERS_COL}/${uid}`);
  }
}

export async function fsGenerateNumber(): Promise<{ phone: string }> {
  void testFirestoreConnection();
  for (let i = 0; i < 25; i += 1) {
    const first = randomInt(6, 10);
    const rest = String(randomInt(0, 1_000_000_000)).padStart(9, '0');
    const candidate = `${first}${rest}`;
    if (!PHONE_REGEX.test(candidate)) continue;
    try {
      const snap = await getDoc(doc(db, PHONES_COL, candidate));
      if (!snap.exists()) {
        return { phone: candidate };
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `${PHONES_COL}/${candidate}`);
    }
  }
  throw new Error('Could not generate a unique number right now. Please tap Generate New Number.');
}

export async function fsRequestOtp(
  phone: string,
): Promise<{ challengeId: string; phone: string; autoOtp: string }> {
  const rawPhone = phone.replace(/\D/g, '');
  if (!PHONE_REGEX.test(rawPhone)) {
    throw new Error('Please generate a valid 10-digit Padmini number.');
  }
  try {
    const lockSnap = await getDoc(doc(db, PHONES_COL, rawPhone));
    if (lockSnap.exists()) {
      throw new Error('That number is already taken. Please generate a new unique number.');
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('already taken')) throw err;
    handleFirestoreError(err, OperationType.GET, `${PHONES_COL}/${rawPhone}`);
  }

  const now = Date.now();
  for (const [id, ch] of otpChallenges.entries()) {
    if (ch.expiresAtMs < now) otpChallenges.delete(id);
  }
  const challengeId = `otp_${randomHex(8)}`;
  const otp = String(randomInt(100000, 999999));
  otpChallenges.set(challengeId, {
    challengeId,
    phone: rawPhone,
    otp,
    verified: false,
    verifiedToken: '',
    expiresAtMs: now + 5 * 60_000,
  });
  return { challengeId, phone: rawPhone, autoOtp: otp };
}

export async function fsVerifyOtp(
  challengeId: string,
  otp: string,
): Promise<{ verifiedToken: string; phone: string }> {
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

export async function fsCreateAccount(payload: {
  verifiedToken: string;
  name: string;
  avatar: string;
  about?: string;
}): Promise<{ user: PadminiUser; sessionToken: string }> {
  const name = payload.name.trim();
  const about =
    (payload.about || '').trim().slice(0, ABOUT_MAX_LENGTH) || 'Hey there! I am using Padmini Chat.';
  if (name.length < NAME_MIN_LENGTH || name.length > NAME_MAX_LENGTH) {
    throw new Error('Name must be between 2 and 60 characters.');
  }
  if (!isValidImageUrl(payload.avatar, AVATAR_MAX_LENGTH)) {
    throw new Error('Invalid profile image format or size.');
  }

  let matched: OtpChallenge | null = null;
  for (const ch of otpChallenges.values()) {
    if (ch.verified && ch.verifiedToken === payload.verifiedToken && ch.expiresAtMs >= Date.now()) {
      matched = ch;
      break;
    }
  }
  if (!matched) {
    throw new Error('OTP verification expired. Please restart signup.');
  }

  const phone = matched.phone;
  const userId = `u_${randomHex(6)}`;
  const nowMs = Date.now();
  const userDoc: FirestoreUserDoc = {
    id: userId,
    phone,
    name,
    avatar: payload.avatar || '',
    about,
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
    lastSeenAtMs: nowMs,
  };

  try {
    await runTransaction(db, async (tx) => {
      const phoneRef = doc(db, PHONES_COL, phone);
      const userRef = doc(db, USERS_COL, userId);
      const teamRef = doc(db, ROOMS_COL, TEAM_GROUP_ID);

      const [phoneSnap, teamSnap] = await Promise.all([tx.get(phoneRef), tx.get(teamRef)]);
      if (phoneSnap.exists()) {
        throw new Error('PHONE_TAKEN');
      }

      tx.set(phoneRef, {
        phone,
        userId,
        createdAtMs: nowMs,
      });

      tx.set(userRef, userDoc);

      if (!teamSnap.exists()) {
        const teamRoom: ChatRoom = {
          roomId: TEAM_GROUP_ID,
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
        tx.set(teamRef, teamRoom);
      } else {
        const existingRoom = teamSnap.data() as ChatRoom;
        const currentIds = Array.isArray(existingRoom.participantIds)
          ? existingRoom.participantIds
          : [];
        if (!currentIds.includes(userId) && currentIds.length < 100) {
          tx.update(teamRef, {
            participantIds: [...currentIds, userId],
            updatedAtMs: nowMs,
          });
        }
      }
    });
  } catch (err) {
    if (err instanceof Error && err.message === 'PHONE_TAKEN') {
      throw new Error('That 10-digit number was just taken by someone else. Please generate a new one.');
    }
    handleFirestoreError(err, OperationType.WRITE, `${USERS_COL}/${userId}`);
  }

  otpChallenges.delete(matched.challengeId);
  setActiveUserId(userId);
  return { user: stripUserDoc(userDoc), sessionToken: '' };
}

export async function fsLookupAccounts(queryStr: string): Promise<{ users: PadminiUser[] }> {
  const raw = queryStr.trim();
  if (!raw) return { users: [] };
  const qLower = raw.toLowerCase();
  const qDigits = raw.replace(/\D/g, '');
  try {
    const snap = await getDocs(query(collection(db, USERS_COL), limit(200)));
    const matches = snap.docs
      .map((d) => stripUserDoc(d.data() as FirestoreUserDoc))
      .filter((u) => {
        if (qDigits.length >= 3 && u.phone.includes(qDigits)) return true;
        return u.name.toLowerCase().includes(qLower);
      })
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, 12);
    return { users: matches };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, USERS_COL);
  }
}

export async function fsLoginWithAgree(
  userId: string,
): Promise<{ user: PadminiUser; sessionToken: string }> {
  const path = `${USERS_COL}/${userId}`;
  try {
    const ref = doc(db, USERS_COL, userId);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      throw new Error('Account not found.');
    }
    const nowMs = Date.now();
    await updateDoc(ref, { lastSeenAtMs: nowMs });
    setActiveUserId(userId);
    return { user: stripUserDoc(snap.data() as FirestoreUserDoc), sessionToken: '' };
  } catch (err) {
    if (err instanceof Error && err.message === 'Account not found.') throw err;
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export function fsLogout(): void {
  setActiveUserId('');
}

// ---------- Initial Sync ----------
export async function fsFetchSync(): Promise<InitialSyncPayload> {
  const selfDoc = await requireActiveUserDoc();
  const selfId = selfDoc.id;
  const nowMs = Date.now();

  try {
    const [usersSnap, roomsSnap, statusesSnap] = await Promise.all([
      getDocs(query(collection(db, USERS_COL), limit(200))),
      getDocs(
        query(collection(db, ROOMS_COL), where('participantIds', 'array-contains', selfId), limit(100)),
      ),
      getDocs(query(collection(db, STATUSES_COL), orderBy('createdAtMs', 'desc'), limit(100))),
    ]);

    const userDocs = usersSnap.docs.map((d) => d.data() as FirestoreUserDoc);
    const users = userDocs.map(stripUserDoc).sort((a, b) => a.name.localeCompare(b.name));
    const onlineUserIds = userDocs
      .filter((u) => isUserOnline(u, nowMs, selfId))
      .map((u) => u.id);
    const rooms = sortRooms(roomsSnap.docs.map((d) => d.data() as ChatRoom));
    const statuses = statusesSnap.docs.map((d) => d.data() as UserStatus);

    return {
      self: stripUserDoc(selfDoc),
      users,
      rooms,
      messagesByRoom: {},
      statuses,
      onlineUserIds,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'initial-sync');
  }
}

export async function fsUpdateProfile(payload: {
  name: string;
  avatar: string;
  about: string;
}): Promise<{ user: PadminiUser }> {
  const self = await requireActiveUserDoc();
  const nextName = payload.name.trim();
  if (nextName.length < NAME_MIN_LENGTH || nextName.length > NAME_MAX_LENGTH) {
    throw new Error('Name must be between 2 and 60 characters.');
  }
  if (!isValidImageUrl(payload.avatar, AVATAR_MAX_LENGTH)) {
    throw new Error('Invalid profile image format or size.');
  }
  const nextAbout =
    payload.about.trim().slice(0, ABOUT_MAX_LENGTH) || 'Hey there! I am using Padmini Chat.';
  const nowMs = Date.now();
  const path = `${USERS_COL}/${self.id}`;
  try {
    await updateDoc(doc(db, USERS_COL, self.id), {
      name: nextName,
      avatar: payload.avatar || '',
      about: nextAbout,
      updatedAtMs: nowMs,
      lastSeenAtMs: nowMs,
    });
    return {
      user: stripUserDoc({
        ...self,
        name: nextName,
        avatar: payload.avatar || '',
        about: nextAbout,
        updatedAtMs: nowMs,
        lastSeenAtMs: nowMs,
      }),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// ---------- Rooms & Messages ----------
async function fetchRoomMessagesOnce(roomId: string): Promise<ChatMessage[]> {
  const colPath = `${ROOMS_COL}/${roomId}/messages`;
  try {
    const snap = await getDocs(
      query(collection(db, ROOMS_COL, roomId, 'messages'), orderBy('ts', 'desc'), limit(200)),
    );
    return snap.docs.map((d) => normalizeMessage(d.data() as ChatMessage)).reverse();
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, colPath);
  }
}

export async function fsOpenDm(
  otherUserId: string,
): Promise<{ room: ChatRoom; messages: ChatMessage[] }> {
  const selfId = requireActiveUid();
  if (!otherUserId || otherUserId === selfId) {
    throw new Error('Please select a valid user to chat with.');
  }
  const roomId = makeDmRoomId(selfId, otherUserId);
  const ref = doc(db, ROOMS_COL, roomId);
  try {
    const otherSnap = await getDoc(doc(db, USERS_COL, otherUserId));
    if (!otherSnap.exists()) {
      throw new Error('User not found.');
    }
    const snap = await getDoc(ref);
    let room: ChatRoom;
    if (!snap.exists()) {
      const nowMs = Date.now();
      room = {
        roomId,
        type: 'dm',
        title: '',
        participantIds: [selfId, otherUserId].sort(),
        createdById: selfId,
        lastMessageText: '',
        lastMessageSender: '',
        lastMessageAtMs: 0,
        readBy: { [selfId]: nowMs },
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
      };
      await setDoc(ref, room);
    } else {
      room = snap.data() as ChatRoom;
    }
    const messages = await fetchRoomMessagesOnce(roomId);
    return { room, messages };
  } catch (err) {
    if (err instanceof Error && err.message === 'User not found.') throw err;
    handleFirestoreError(err, OperationType.WRITE, `${ROOMS_COL}/${roomId}`);
  }
}

export async function fsCreateGroup(
  title: string,
  participantIds: string[],
): Promise<{ room: ChatRoom; messages: ChatMessage[] }> {
  const selfId = requireActiveUid();
  const trimmed = title.trim();
  if (trimmed.length < 2 || trimmed.length > GROUP_TITLE_MAX_LENGTH) {
    throw new Error('Group name must be between 2 and 80 characters.');
  }
  const validIds = Array.from(new Set([selfId, ...participantIds.filter(Boolean)])).slice(0, 100);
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
    createdById: selfId,
    lastMessageText: '',
    lastMessageSender: '',
    lastMessageAtMs: 0,
    readBy: { [selfId]: nowMs },
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  };
  try {
    await setDoc(doc(db, ROOMS_COL, roomId), room);
    return { room, messages: [] };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `${ROOMS_COL}/${roomId}`);
  }
}

export async function fsSendMessage(
  roomId: string,
  text: string,
): Promise<{ message: ChatMessage; room: ChatRoom }> {
  const self = await requireActiveUserDoc();
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > MESSAGE_MAX_LENGTH) {
    throw new Error(`Message must be 1 to ${MESSAGE_MAX_LENGTH} characters.`);
  }

  const roomRef = doc(db, ROOMS_COL, roomId);
  const nowMs = Date.now();
  const message: ChatMessage = {
    id: `m_${nowMs.toString(36)}_${randomHex(3)}`,
    roomId,
    senderId: self.id,
    senderName: self.name,
    text: trimmed,
    ts: nowMs,
    attachment: null,
  };

  try {
    const roomSnap = await getDoc(roomRef);
    if (!roomSnap.exists()) {
      throw new Error('Conversation not found.');
    }
    const existingRoom = roomSnap.data() as ChatRoom;
    const nextReadBy = { ...(existingRoom.readBy || {}), [self.id]: nowMs };
    const nextRoom: ChatRoom = {
      ...existingRoom,
      lastMessageText: truncatePreview(trimmed, 120),
      lastMessageSender: self.name,
      lastMessageAtMs: nowMs,
      readBy: nextReadBy,
      updatedAtMs: nowMs,
    };

    const batch = writeBatch(db);
    batch.set(doc(db, ROOMS_COL, roomId, 'messages', message.id), message);
    batch.update(roomRef, {
      lastMessageText: nextRoom.lastMessageText,
      lastMessageSender: nextRoom.lastMessageSender,
      lastMessageAtMs: nextRoom.lastMessageAtMs,
      readBy: nextRoom.readBy,
      updatedAtMs: nextRoom.updatedAtMs,
    });
    await batch.commit();
    return { message, room: nextRoom };
  } catch (err) {
    if (err instanceof Error && err.message === 'Conversation not found.') throw err;
    handleFirestoreError(err, OperationType.WRITE, `${ROOMS_COL}/${roomId}/messages/${message.id}`);
  }
}

export async function fsUploadAttachment(
  roomId: string,
  payload: { name: string; mimeType: string; dataBase64: string; caption?: string },
): Promise<{ message: ChatMessage; room: ChatRoom }> {
  const self = await requireActiveUserDoc();
  const mimeType = payload.mimeType.trim().toLowerCase();
  if (!ALLOWED_ATTACHMENT_MIMES.has(mimeType)) {
    throw new Error('Unsupported file type.');
  }

  const cleanBase64 = stripDataUrlPrefix(payload.dataBase64);
  const sizeBytes = estimateBase64Bytes(cleanBase64);
  if (sizeBytes === 0 || sizeBytes > FILE_UPLOAD_MAX_BYTES) {
    throw new Error('File size must be under 10 MB.');
  }

  const chunks: string[] = [];
  for (let i = 0; i < cleanBase64.length; i += CHUNK_CHAR_SIZE) {
    chunks.push(cleanBase64.slice(i, i + CHUNK_CHAR_SIZE));
  }
  if (chunks.length === 0 || chunks.length > 32) {
    throw new Error('File size is too large to share.');
  }

  const safeName = sanitizeFileName(payload.name);
  const kind = classifyAttachmentKind(mimeType, safeName);
  const caption = (payload.caption || '').trim().slice(0, MESSAGE_MAX_LENGTH);
  const nowMs = Date.now();
  const fileId = `f_${nowMs.toString(36)}_${randomHex(5)}`;

  const roomRef = doc(db, ROOMS_COL, roomId);
  try {
    const roomSnap = await getDoc(roomRef);
    if (!roomSnap.exists()) {
      throw new Error('Conversation not found.');
    }
    const existingRoom = roomSnap.data() as ChatRoom;

    // 1. Write metadata doc FIRST so chunk rule `exists(/padminiFiles/{fileId})` passes!
    await setDoc(doc(db, FILES_COL, fileId), {
      fileId,
      roomId,
      name: safeName,
      mimeType,
      sizeBytes,
      chunkCount: chunks.length,
      createdAtMs: nowMs,
    });

    // 2. Write immutable base64 chunks in small batches
    for (let start = 0; start < chunks.length; start += 8) {
      const batch = writeBatch(db);
      const end = Math.min(chunks.length, start + 8);
      for (let i = start; i < end; i += 1) {
        batch.set(doc(db, FILES_COL, fileId, 'chunks', String(i)), {
          index: i,
          data: chunks[i],
        });
      }
      await batch.commit();
    }

    // Warm local cache immediately so sender never re-downloads their own upload!
    await setCachedBlob(fileId, base64ToBlob(cleanBase64, mimeType));

    const attachment: ChatAttachment = {
      fileId,
      kind,
      name: safeName,
      mimeType,
      sizeBytes,
      url: `firestore-file://${fileId}`,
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

    const nextReadBy = { ...(existingRoom.readBy || {}), [self.id]: nowMs };
    const nextRoom: ChatRoom = {
      ...existingRoom,
      lastMessageText: formatAttachmentPreview(attachment, caption),
      lastMessageSender: self.name,
      lastMessageAtMs: nowMs,
      readBy: nextReadBy,
      updatedAtMs: nowMs,
    };

    const msgBatch = writeBatch(db);
    msgBatch.set(doc(db, ROOMS_COL, roomId, 'messages', message.id), message);
    msgBatch.update(roomRef, {
      lastMessageText: nextRoom.lastMessageText,
      lastMessageSender: nextRoom.lastMessageSender,
      lastMessageAtMs: nextRoom.lastMessageAtMs,
      readBy: nextRoom.readBy,
      updatedAtMs: nextRoom.updatedAtMs,
    });
    await msgBatch.commit();

    return { message, room: nextRoom };
  } catch (err) {
    if (err instanceof Error && err.message === 'Conversation not found.') throw err;
    handleFirestoreError(err, OperationType.WRITE, `${FILES_COL}/${fileId}`);
  }
}

export async function fsFetchFileBlob(url: string): Promise<Blob> {
  const fileId = url.replace('firestore-file://', '');
  if (!fileId) throw new Error('Invalid file link.');

  const cached = await getCachedBlob(fileId);
  if (cached) return cached;

  try {
    const metaSnap = await getDoc(doc(db, FILES_COL, fileId));
    if (!metaSnap.exists()) {
      throw new Error('File not found.');
    }
    const meta = metaSnap.data() as { mimeType: string; chunkCount: number };
    const chunksSnap = await getDocs(query(collection(db, FILES_COL, fileId, 'chunks'), limit(32)));
    const ordered = chunksSnap.docs
      .map((d) => d.data() as { index: number; data: string })
      .sort((a, b) => a.index - b.index);
    const fullBase64 = ordered.map((c) => c.data).join('');
    if (!fullBase64) throw new Error('File content unavailable.');
    const blob = base64ToBlob(fullBase64, meta.mimeType || 'application/octet-stream');
    await setCachedBlob(fileId, blob);
    return blob;
  } catch (err) {
    if (err instanceof Error && err.message === 'File not found.') throw err;
    handleFirestoreError(err, OperationType.GET, `${FILES_COL}/${fileId}`);
  }
}

export async function fsMarkRoomRead(roomId: string, seenAtMs: number): Promise<{ room: ChatRoom }> {
  const selfId = requireActiveUid();
  const roomRef = doc(db, ROOMS_COL, roomId);
  try {
    const snap = await getDoc(roomRef);
    if (!snap.exists()) throw new Error('Conversation not found.');
    const room = snap.data() as ChatRoom;
    if ((room.readBy?.[selfId] ?? 0) >= seenAtMs) {
      return { room };
    }
    const nextReadBy = { ...(room.readBy || {}), [selfId]: seenAtMs };
    const updatedAtMs = Date.now();
    await updateDoc(roomRef, { readBy: nextReadBy, updatedAtMs });
    return { room: { ...room, readBy: nextReadBy, updatedAtMs } };
  } catch (err) {
    if (err instanceof Error && err.message === 'Conversation not found.') throw err;
    handleFirestoreError(err, OperationType.UPDATE, `${ROOMS_COL}/${roomId}`);
  }
}

async function deleteFileDocs(fileId: string): Promise<void> {
  try {
    const chunksSnap = await getDocs(query(collection(db, FILES_COL, fileId, 'chunks'), limit(32)));
    const batch = writeBatch(db);
    for (const d of chunksSnap.docs) batch.delete(d.ref);
    batch.delete(doc(db, FILES_COL, fileId));
    await batch.commit();
    await deleteCachedBlob(fileId);
  } catch {
    // Best-effort cleanup
  }
}

export async function fsClearRoom(roomId: string): Promise<{ room: ChatRoom }> {
  requireActiveUid();
  const roomRef = doc(db, ROOMS_COL, roomId);
  try {
    const roomSnap = await getDoc(roomRef);
    if (!roomSnap.exists()) throw new Error('Conversation not found.');
    const existingRoom = roomSnap.data() as ChatRoom;

    const msgsSnap = await getDocs(
      query(collection(db, ROOMS_COL, roomId, 'messages'), orderBy('ts', 'desc'), limit(250)),
    );
    const fileIdsToDelete: string[] = [];
    for (let i = 0; i < msgsSnap.docs.length; i += 200) {
      const batch = writeBatch(db);
      for (const d of msgsSnap.docs.slice(i, i + 200)) {
        const m = d.data() as ChatMessage;
        if (m.attachment?.fileId) fileIdsToDelete.push(m.attachment.fileId);
        batch.delete(d.ref);
      }
      await batch.commit();
    }

    const updatedAtMs = Date.now();
    await updateDoc(roomRef, {
      lastMessageText: '',
      lastMessageSender: '',
      lastMessageAtMs: 0,
      updatedAtMs,
    });

    for (const fid of fileIdsToDelete) {
      void deleteFileDocs(fid);
    }

    return {
      room: {
        ...existingRoom,
        lastMessageText: '',
        lastMessageSender: '',
        lastMessageAtMs: 0,
        updatedAtMs,
      },
    };
  } catch (err) {
    if (err instanceof Error && err.message === 'Conversation not found.') throw err;
    handleFirestoreError(err, OperationType.DELETE, `${ROOMS_COL}/${roomId}`);
  }
}

export async function fsAddGroupMember(roomId: string, userId: string): Promise<{ room: ChatRoom }> {
  requireActiveUid();
  const roomRef = doc(db, ROOMS_COL, roomId);
  try {
    const [roomSnap, userSnap] = await Promise.all([
      getDoc(roomRef),
      getDoc(doc(db, USERS_COL, userId)),
    ]);
    if (!roomSnap.exists()) throw new Error('Group not found.');
    if (!userSnap.exists()) throw new Error('User not found.');
    const room = roomSnap.data() as ChatRoom;
    if (room.type !== 'group') throw new Error('Group not found.');
    if (room.participantIds.includes(userId)) return { room };
    if (room.participantIds.length >= 100) {
      throw new Error('This group has reached the 100 member limit.');
    }
    const nextIds = [...room.participantIds, userId];
    const updatedAtMs = Date.now();
    await updateDoc(roomRef, { participantIds: nextIds, updatedAtMs });
    return { room: { ...room, participantIds: nextIds, updatedAtMs } };
  } catch (err) {
    if (err instanceof Error && /not found|limit/i.test(err.message)) throw err;
    handleFirestoreError(err, OperationType.UPDATE, `${ROOMS_COL}/${roomId}`);
  }
}

export async function fsDeleteGroup(roomId: string): Promise<{ ok: boolean }> {
  const selfId = requireActiveUid();
  const roomRef = doc(db, ROOMS_COL, roomId);
  try {
    const roomSnap = await getDoc(roomRef);
    if (!roomSnap.exists()) throw new Error('Group not found.');
    const room = roomSnap.data() as ChatRoom;
    if (room.type !== 'group' || room.createdById !== selfId) {
      throw new Error('Only the group creator can delete this group.');
    }
    const msgsSnap = await getDocs(
      query(collection(db, ROOMS_COL, roomId, 'messages'), orderBy('ts', 'desc'), limit(250)),
    );
    const fileIdsToDelete: string[] = [];
    for (let i = 0; i < msgsSnap.docs.length; i += 200) {
      const batch = writeBatch(db);
      for (const d of msgsSnap.docs.slice(i, i + 200)) {
        const m = d.data() as ChatMessage;
        if (m.attachment?.fileId) fileIdsToDelete.push(m.attachment.fileId);
        batch.delete(d.ref);
      }
      await batch.commit();
    }
    await deleteDoc(roomRef);
    for (const fid of fileIdsToDelete) {
      void deleteFileDocs(fid);
    }
    return { ok: true };
  } catch (err) {
    if (err instanceof Error && /Only the group creator|not found/i.test(err.message)) throw err;
    handleFirestoreError(err, OperationType.DELETE, `${ROOMS_COL}/${roomId}`);
  }
}

// ---------- Status ----------
export async function fsPostStatus(payload: {
  kind: 'text' | 'image';
  text?: string;
  bgColor?: string;
  imageUrl?: string;
}): Promise<{ status: UserStatus }> {
  const selfId = requireActiveUid();
  const kind = payload.kind === 'image' ? 'image' : 'text';
  const text = (payload.text || '').trim().slice(0, STATUS_TEXT_MAX_LENGTH);
  const bgColor = payload.bgColor && statusColorSet.has(payload.bgColor) ? payload.bgColor : '#008069';
  const imageUrl = kind === 'image' ? payload.imageUrl || '' : '';

  if (kind === 'text' && !text) throw new Error('Write something for your status.');
  if (kind === 'image' && (!imageUrl || !isValidImageUrl(imageUrl, STATUS_IMAGE_MAX_LENGTH))) {
    throw new Error('Please select a valid photo for your status.');
  }

  const status: UserStatus = {
    id: `st_${Date.now().toString(36)}_${randomHex(3)}`,
    userId: selfId,
    kind,
    text,
    bgColor,
    imageUrl,
    createdAtMs: Date.now(),
    viewerIds: [],
  };
  try {
    await setDoc(doc(db, STATUSES_COL, status.id), status);
    return { status };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `${STATUSES_COL}/${status.id}`);
  }
}

export async function fsViewStatus(statusId: string): Promise<{ status: UserStatus }> {
  const selfId = requireActiveUid();
  const ref = doc(db, STATUSES_COL, statusId);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error('Status not found.');
    const status = snap.data() as UserStatus;
    if (status.userId !== selfId && !status.viewerIds.includes(selfId) && status.viewerIds.length < 200) {
      const nextViewerIds = [...status.viewerIds, selfId];
      await updateDoc(ref, { viewerIds: nextViewerIds });
      return { status: { ...status, viewerIds: nextViewerIds } };
    }
    return { status };
  } catch (err) {
    if (err instanceof Error && err.message === 'Status not found.') throw err;
    handleFirestoreError(err, OperationType.UPDATE, `${STATUSES_COL}/${statusId}`);
  }
}

export async function fsDeleteStatus(statusId: string): Promise<{ ok: boolean }> {
  const selfId = requireActiveUid();
  const ref = doc(db, STATUSES_COL, statusId);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error('Status not found.');
    const status = snap.data() as UserStatus;
    if (status.userId !== selfId) {
      throw new Error('You can only delete your own status.');
    }
    await deleteDoc(ref);
    return { ok: true };
  } catch (err) {
    if (err instanceof Error && /not found|only delete/i.test(err.message)) throw err;
    handleFirestoreError(err, OperationType.DELETE, `${STATUSES_COL}/${statusId}`);
  }
}

// ---------- Real-Time Subscriptions ----------
export function fsSubscribeLive(
  onEvent: (event: ServerEvent) => void,
  onStatusChange?: (connected: boolean) => void,
): () => void {
  const selfId = getActiveUserId();
  if (!selfId) return () => {};

  const unsubs: Unsubscribe[] = [];
  onStatusChange?.(true);

  // 1. Live Users & Presence Directory
  const usersQuery = query(collection(db, USERS_COL), limit(200));
  unsubs.push(
    onSnapshot(
      usersQuery,
      (snap) => {
        const nowMs = Date.now();
        const docs = snap.docs.map((d) => d.data() as FirestoreUserDoc);
        const users = docs.map(stripUserDoc).sort((a, b) => a.name.localeCompare(b.name));
        const onlineUserIds = docs
          .filter((u) => isUserOnline(u, nowMs, selfId))
          .map((u) => u.id);
        onEvent({ type: 'users:sync', users, onlineUserIds });
      },
      (error) => {
        console.error('Firestore users listener error:', error.message);
        onStatusChange?.(false);
      },
    ),
  );

  // 2. Live Rooms (DMs & Groups containing current user)
  const roomsQuery = query(
    collection(db, ROOMS_COL),
    where('participantIds', 'array-contains', selfId),
    limit(100),
  );
  unsubs.push(
    onSnapshot(
      roomsQuery,
      (snap) => {
        const rooms = sortRooms(snap.docs.map((d) => d.data() as ChatRoom));
        onEvent({ type: 'rooms:sync', rooms });
      },
      (error) => {
        console.error('Firestore rooms listener error:', error.message);
        onStatusChange?.(false);
      },
    ),
  );

  // 3. Live Statuses
  const statusesQuery = query(
    collection(db, STATUSES_COL),
    orderBy('createdAtMs', 'desc'),
    limit(100),
  );
  unsubs.push(
    onSnapshot(
      statusesQuery,
      (snap) => {
        const statuses = snap.docs.map((d) => d.data() as UserStatus);
        onEvent({ type: 'statuses:sync', statuses });
      },
      (error) => {
        console.error('Firestore statuses listener error:', error.message);
        onStatusChange?.(false);
      },
    ),
  );

  // 4. Throttled presence heartbeat (only when tab visible; ~1 write/min)
  const beat = () => {
    if (document.visibilityState !== 'visible') return;
    void updateDoc(doc(db, USERS_COL, selfId), { lastSeenAtMs: Date.now() }).catch(() => {});
  };
  beat();
  const heartbeatTimer = window.setInterval(beat, HEARTBEAT_INTERVAL_MS);
  const onVisibility = () => {
    if (document.visibilityState === 'visible') beat();
  };
  document.addEventListener('visibilitychange', onVisibility);

  return () => {
    window.clearInterval(heartbeatTimer);
    document.removeEventListener('visibilitychange', onVisibility);
    for (const u of unsubs) u();
    onStatusChange?.(false);
  };
}

export function fsSubscribeRoomMessages(
  roomId: string,
  onMessages: (roomId: string, messages: ChatMessage[]) => void,
): () => void {
  if (!roomId) return () => {};
  const q = query(
    collection(db, ROOMS_COL, roomId, 'messages'),
    orderBy('ts', 'desc'),
    limit(200),
  );
  return onSnapshot(
    q,
    (snap) => {
      const messages = snap.docs
        .map((d) => normalizeMessage(d.data() as ChatMessage))
        .reverse();
      onMessages(roomId, messages);
    },
    (error) => {
      console.error('Firestore messages listener error:', error.message);
    },
  );
}
