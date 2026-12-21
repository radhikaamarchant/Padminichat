import {
  arrayUnion,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import type { ChatMessage, ChatRoom, MemberEntry, WorkRole } from '../types';
import {
  AVATAR_MAX_LENGTH,
  MESSAGE_MAX_LENGTH,
  MESSAGE_TTL_MS,
  NAME_MAX_LENGTH,
  PREVIEW_MAX_LENGTH,
  ROLE_SHARD_INDEX,
  SHARD_TO_ROLE,
  isExecutiveRole,
  isWorkRole,
  makeDmRoomId,
  makeGroupRoomId,
  makeWorkSlotId,
  pruneExpiredMessages,
  truncatePreview,
} from '../utils/chatLogic';

const ROLE_CACHE_PREFIX = 'padmini_role_cache_v2_';
const ROLE_CACHE_TTL_MS = 3 * 60 * 1000; // 3-min client cache to minimize Spark plan reads

interface FloorCacheRecord {
  fetchedAtMs: number;
  members: Record<string, MemberEntry>;
}

function readFloorCache(floor: number): FloorCacheRecord | null {
  try {
    const raw = localStorage.getItem(`${ROLE_CACHE_PREFIX}${floor}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as FloorCacheRecord;
    if (!parsed || typeof parsed.fetchedAtMs !== 'number' || !parsed.members) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeFloorCache(floor: number, members: Record<string, MemberEntry>): void {
  try {
    const record: FloorCacheRecord = { fetchedAtMs: Date.now(), members };
    localStorage.setItem(`${ROLE_CACHE_PREFIX}${floor}`, JSON.stringify(record));
  } catch {
    // Ignore storage quota issues on constrained mobile browsers
  }
}

export function clearFloorCache(floor?: number): void {
  try {
    if (typeof floor === 'number') {
      localStorage.removeItem(`${ROLE_CACHE_PREFIX}${floor}`);
      return;
    }
    for (let f = 0; f <= 10; f += 1) {
      localStorage.removeItem(`${ROLE_CACHE_PREFIX}${f}`);
    }
  } catch {
    // ignore
  }
}

export function sanitizeAvatar(avatar: string): string {
  if (!avatar) return '';
  if (avatar.length <= AVATAR_MAX_LENGTH) return avatar;
  return '';
}

function coerceRole(rawRole: unknown, floor: number): WorkRole {
  if (typeof rawRole === 'string' && isWorkRole(rawRole)) return rawRole;
  return SHARD_TO_ROLE[floor] ?? 'employee';
}

export async function fetchUserProfile(uid: string): Promise<MemberEntry | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    const d = snap.data();
    const floor = Number(d.floor ?? 4);
    const role = coerceRole(d.role, floor);
    return {
      uid: String(d.userId ?? uid),
      memberId: String(d.memberId),
      name: String(d.name),
      role,
      floor: ROLE_SHARD_INDEX[role],
      table: isExecutiveRole(role) ? 0 : Number(d.table ?? 1),
      avatar: String(d.avatar ?? ''),
      updatedAtMs: d.updatedAt?.toMillis?.() ?? Date.now(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

/**
 * Loads up to 100 members in a role shard (floor_0..floor_4) in ONE Firestore read,
 * cached in localStorage for 3 min.
 */
export async function fetchFloorMembers(
  floor: number,
  forceRefresh = false,
): Promise<Record<string, MemberEntry>> {
  if (!forceRefresh) {
    const cached = readFloorCache(floor);
    if (cached && Date.now() - cached.fetchedAtMs < ROLE_CACHE_TTL_MS) {
      return cached.members;
    }
  }

  const floorDocId = `floor_${floor}`;
  const path = `floors/${floorDocId}`;
  try {
    const snap = await getDoc(doc(db, 'floors', floorDocId));
    if (!snap.exists()) {
      writeFloorCache(floor, {});
      return {};
    }
    const rawMembers = (snap.data().members ?? {}) as Record<string, Partial<MemberEntry>>;
    const members: Record<string, MemberEntry> = {};
    for (const [slotId, entry] of Object.entries(rawMembers)) {
      if (!entry || !entry.uid || !entry.name) continue;
      const entryFloor = Number(entry.floor ?? floor);
      const role = coerceRole(entry.role, entryFloor);
      members[slotId] = {
        uid: String(entry.uid),
        memberId: String(entry.memberId ?? slotId),
        name: String(entry.name),
        role,
        floor: ROLE_SHARD_INDEX[role],
        table: isExecutiveRole(role) ? 0 : Number(entry.table ?? 1),
        avatar: String(entry.avatar ?? ''),
        updatedAtMs: Number(entry.updatedAtMs ?? 0),
      };
    }
    writeFloorCache(floor, members);
    return members;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveUserProfileToFirestore(params: {
  uid: string;
  name: string;
  role: WorkRole;
  table: number;
  avatar: string;
  previousProfile: MemberEntry | null;
}): Promise<MemberEntry> {
  const { uid, previousProfile, role } = params;
  const cleanName = params.name.trim().slice(0, NAME_MAX_LENGTH);
  const floor = ROLE_SHARD_INDEX[role];
  const table = isExecutiveRole(role) ? 0 : params.table;
  const memberId = makeWorkSlotId(role, table);
  const cleanAvatar = sanitizeAvatar(params.avatar);
  const nowMs = Date.now();

  const entry: MemberEntry = {
    uid,
    memberId,
    name: cleanName,
    role,
    floor,
    table,
    avatar: cleanAvatar,
    updatedAtMs: nowMs,
  };

  // 1) Release previous slot if user changed role or table
  if (previousProfile && previousProfile.memberId !== memberId) {
    const oldFloorId = `floor_${previousProfile.floor}`;
    const oldFloorRef = doc(db, 'floors', oldFloorId);
    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(oldFloorRef);
        if (!snap.exists()) return;
        const currentMembers = (snap.data().members ?? {}) as Record<string, MemberEntry>;
        if (currentMembers[previousProfile.memberId]?.uid === uid) {
          tx.update(oldFloorRef, {
            lastSlotId: previousProfile.memberId,
            lastUid: uid,
            [`members.${previousProfile.memberId}`]: deleteField(),
            updatedAt: serverTimestamp(),
          });
        }
      });
      clearFloorCache(previousProfile.floor);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `floors/${oldFloorId}`);
    }
  }

  // 2) Claim/update new role/table slot in transaction
  const newFloorId = `floor_${floor}`;
  const newFloorRef = doc(db, 'floors', newFloorId);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(newFloorRef);
      if (!snap.exists()) {
        tx.set(newFloorRef, {
          floor,
          lastSlotId: memberId,
          lastUid: uid,
          members: { [memberId]: entry },
          updatedAt: serverTimestamp(),
        });
        return;
      }
      const existingMembers = (snap.data().members ?? {}) as Record<string, MemberEntry>;
      const occupant = existingMembers[memberId];
      if (occupant && occupant.uid !== uid) {
        throw new Error(`SLOT_OCCUPIED:${occupant.name}`);
      }
      tx.update(newFloorRef, {
        lastSlotId: memberId,
        lastUid: uid,
        [`members.${memberId}`]: entry,
        updatedAt: serverTimestamp(),
      });
    });
    clearFloorCache(floor);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('SLOT_OCCUPIED:')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `floors/${newFloorId}`);
  }

  // 3) Save user's own profile document
  const userRef = doc(db, 'users', uid);
  try {
    if (previousProfile) {
      await updateDoc(userRef, {
        memberId,
        name: cleanName,
        role,
        floor,
        table,
        avatar: cleanAvatar,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(userRef, {
        userId: uid,
        memberId,
        name: cleanName,
        role,
        floor,
        table,
        avatar: cleanAvatar,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}`);
  }

  return entry;
}

export function subscribeUserRooms(
  uid: string,
  onRooms: (rooms: ChatRoom[]) => void,
  onError: (err: Error) => void,
): Unsubscribe {
  const path = 'rooms';
  const q = query(
    collection(db, path),
    where('participantUids', 'array-contains', uid),
    limit(30),
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const rooms: ChatRoom[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          roomId: String(data.roomId ?? d.id),
          type: data.type === 'group' ? 'group' : 'dm',
          title: String(data.title ?? ''),
          participantIds: Array.isArray(data.participantIds) ? data.participantIds.map(String) : [],
          participantUids: Array.isArray(data.participantUids) ? data.participantUids.map(String) : [],
          createdByUid: String(data.createdByUid ?? ''),
          createdBySlot: String(data.createdBySlot ?? ''),
          lastMessageText: String(data.lastMessageText ?? ''),
          lastMessageSender: String(data.lastMessageSender ?? ''),
          lastMessageAtMs: Number(data.lastMessageAtMs ?? 0),
          readBy: (data.readBy ?? {}) as Record<string, number>,
          createdAtMs: data.createdAt?.toMillis?.() ?? 0,
          updatedAtMs: data.updatedAt?.toMillis?.() ?? 0,
        };
      });
      rooms.sort((a, b) => (b.lastMessageAtMs || b.updatedAtMs || 0) - (a.lastMessageAtMs || a.updatedAtMs || 0));
      onRooms(rooms);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

/**
 * Listens to a SINGLE rolling document per open room (1 read on open + 1 read per incoming message!).
 */
export function subscribeRoomMessages(
  roomId: string,
  onMessages: (messages: ChatMessage[]) => void,
  onError: (err: Error) => void,
): Unsubscribe {
  const path = `roomMessages/${roomId}`;
  return onSnapshot(
    doc(db, 'roomMessages', roomId),
    (snap) => {
      if (!snap.exists()) {
        onMessages([]);
        return;
      }
      const raw = snap.data().messages;
      const list: ChatMessage[] = Array.isArray(raw)
        ? raw.map((m) => ({
            id: String(m.id ?? ''),
            senderSlot: String(m.senderSlot ?? ''),
            senderUid: String(m.senderUid ?? ''),
            senderName: String(m.senderName ?? ''),
            text: String(m.text ?? ''),
            ts: Number(m.ts ?? 0),
          }))
        : [];
      onMessages(pruneExpiredMessages(list, Date.now()));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export async function createOrOpenDmRoom(
  self: MemberEntry,
  other: MemberEntry,
): Promise<ChatRoom> {
  const roomId = makeDmRoomId(self.memberId, other.memberId);
  const path = `rooms/${roomId}`;
  const roomRef = doc(db, 'rooms', roomId);
  try {
    const existing = await getDoc(roomRef);
    if (existing.exists()) {
      const data = existing.data();
      return {
        roomId,
        type: 'dm',
        title: String(data.title ?? ''),
        participantIds: data.participantIds ?? [],
        participantUids: data.participantUids ?? [],
        createdByUid: String(data.createdByUid ?? self.uid),
        createdBySlot: String(data.createdBySlot ?? self.memberId),
        lastMessageText: String(data.lastMessageText ?? ''),
        lastMessageSender: String(data.lastMessageSender ?? ''),
        lastMessageAtMs: Number(data.lastMessageAtMs ?? 0),
        readBy: (data.readBy ?? {}) as Record<string, number>,
      };
    }

    const participantIds = Array.from(new Set([self.memberId, other.memberId]));
    const participantUids = Array.from(new Set([self.uid, other.uid]));
    const nowMs = Date.now();
    await setDoc(roomRef, {
      roomId,
      type: 'dm',
      title: '',
      participantIds,
      participantUids,
      createdByUid: self.uid,
      createdBySlot: self.memberId,
      lastMessageText: '',
      lastMessageSender: '',
      lastMessageAtMs: 0,
      readBy: { [self.memberId]: nowMs },
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await setDoc(doc(db, 'roomMessages', roomId), {
      roomId,
      participantUids,
      messages: [],
      lastSenderUid: self.uid,
      updatedAt: serverTimestamp(),
    });

    return {
      roomId,
      type: 'dm',
      title: '',
      participantIds,
      participantUids,
      createdByUid: self.uid,
      createdBySlot: self.memberId,
      lastMessageText: '',
      lastMessageSender: '',
      lastMessageAtMs: 0,
      readBy: { [self.memberId]: nowMs },
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function createGroupRoom(
  self: MemberEntry,
  title: string,
  members: MemberEntry[],
): Promise<ChatRoom> {
  const roomId = makeGroupRoomId(title);
  const path = `rooms/${roomId}`;
  const cleanTitle = title.trim().slice(0, 80);
  const participantIds = Array.from(new Set([self.memberId, ...members.map((m) => m.memberId)])).slice(0, 50);
  const participantUids = Array.from(new Set([self.uid, ...members.map((m) => m.uid)])).slice(0, 50);
  const nowMs = Date.now();
  try {
    await setDoc(doc(db, 'rooms', roomId), {
      roomId,
      type: 'group',
      title: cleanTitle,
      participantIds,
      participantUids,
      createdByUid: self.uid,
      createdBySlot: self.memberId,
      lastMessageText: '',
      lastMessageSender: '',
      lastMessageAtMs: 0,
      readBy: { [self.memberId]: nowMs },
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await setDoc(doc(db, 'roomMessages', roomId), {
      roomId,
      participantUids,
      messages: [],
      lastSenderUid: self.uid,
      updatedAt: serverTimestamp(),
    });

    return {
      roomId,
      type: 'group',
      title: cleanTitle,
      participantIds,
      participantUids,
      createdByUid: self.uid,
      createdBySlot: self.memberId,
      lastMessageText: '',
      lastMessageSender: '',
      lastMessageAtMs: 0,
      readBy: { [self.memberId]: nowMs },
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

/**
 * Appends message AND strips all expired (>10m) messages inside the SAME single write!
 */
export async function sendRoomMessage(
  room: ChatRoom,
  sender: MemberEntry,
  text: string,
  currentMessages: ChatMessage[],
): Promise<ChatMessage> {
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

  const nextMessages = pruneExpiredMessages([...currentMessages, newMsg], nowMs, MESSAGE_TTL_MS);
  const preview = truncatePreview(cleanText).slice(0, PREVIEW_MAX_LENGTH);

  const streamRef = doc(db, 'roomMessages', room.roomId);
  try {
    await setDoc(streamRef, {
      roomId: room.roomId,
      participantUids: room.participantUids,
      messages: nextMessages,
      lastSenderUid: sender.uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `roomMessages/${room.roomId}`);
  }

  const roomRef = doc(db, 'rooms', room.roomId);
  try {
    await updateDoc(roomRef, {
      lastMessageText: preview,
      lastMessageSender: sender.name.slice(0, NAME_MAX_LENGTH),
      lastMessageAtMs: nowMs,
      [`readBy.${sender.memberId}`]: nowMs,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `rooms/${room.roomId}`);
  }

  return newMsg;
}

export async function clearRoomMessages(room: ChatRoom, self: MemberEntry): Promise<void> {
  try {
    await setDoc(doc(db, 'roomMessages', room.roomId), {
      roomId: room.roomId,
      participantUids: room.participantUids,
      messages: [],
      lastSenderUid: self.uid,
      updatedAt: serverTimestamp(),
    });
    await updateDoc(doc(db, 'rooms', room.roomId), {
      lastMessageText: '',
      lastMessageSender: '',
      lastMessageAtMs: 0,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `roomMessages/${room.roomId}`);
  }
}

export async function markRoomRead(
  roomId: string,
  memberSlot: string,
  seenTs: number,
): Promise<void> {
  const path = `rooms/${roomId}`;
  try {
    await updateDoc(doc(db, 'rooms', roomId), {
      [`readBy.${memberSlot}`]: seenTs,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteGroupRoom(roomId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'roomMessages', roomId));
    await deleteDoc(doc(db, 'rooms', roomId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `rooms/${roomId}`);
  }
}

export async function addMemberToGroup(room: ChatRoom, member: MemberEntry): Promise<void> {
  const path = `rooms/${room.roomId}`;
  const nextIds = Array.from(new Set([...room.participantIds, member.memberId])).slice(0, 50);
  const nextUids = Array.from(new Set([...room.participantUids, member.uid])).slice(0, 50);
  try {
    await updateDoc(doc(db, 'rooms', room.roomId), {
      participantIds: nextIds,
      participantUids: nextUids,
      updatedAt: serverTimestamp(),
    });
    await updateDoc(doc(db, 'roomMessages', room.roomId), {
      participantUids: arrayUnion(member.uid),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
