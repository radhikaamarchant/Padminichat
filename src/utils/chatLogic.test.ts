import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampCropOffset,
  classifyAttachmentKind,
  computeBaseCoverScale,
  formatAttachmentPreview,
  formatChatListTime,
  formatFileSize,
  formatPhone,
  formatStatusTime,
  getInitials,
  getRoomDisplayInfo,
  getSeenByMessageMap,
  isMessageReadByAll,
  isRoomUnread,
  isValidImageUrl,
  isValidPhone,
  makeDmRoomId,
  matchesUserQuery,
  normalizeDigits,
  sanitizeFileName,
  truncatePreview,
  validateGroupTitle,
  validateMemberName,
  validateMessageText,
} from './chatLogic.ts';
import type { ChatMessage, ChatRoom, PadminiUser } from '../types.ts';

const alice: PadminiUser = {
  id: 'u_alice',
  phone: '9000100001',
  name: 'Priya Patel',
  avatar: '/src/assets/images/avatar_priya_patel_1797883514272.jpg',
  about: 'Hello',
  createdAtMs: 1000,
  updatedAtMs: 1000,
};

const bob: PadminiUser = {
  id: 'u_bob',
  phone: '9000100002',
  name: 'Rahul Desai',
  avatar: '',
  about: 'Busy',
  createdAtMs: 1000,
  updatedAtMs: 1000,
};

test('phone formatting and validation', () => {
  assert.equal(formatPhone('9000148293'), '90001 48293');
  assert.equal(normalizeDigits('900-01 48293 extra'), '9000148293');
  assert.equal(isValidPhone('9000148293'), true);
  assert.equal(isValidPhone('1234567890'), false);
  assert.equal(isValidPhone('90001'), false);
});

test('image URL allowlist blocks unsafe schemes', () => {
  assert.equal(isValidImageUrl(''), true);
  assert.equal(isValidImageUrl('/src/assets/images/avatar_priya.jpg'), true);
  assert.equal(isValidImageUrl('/src/assets/images/../secret.txt'), false);
  assert.equal(isValidImageUrl('data:image/jpeg;base64,AAAA'), true);
  assert.equal(isValidImageUrl('javascript:alert(1)'), false);
});

test('input validation helpers', () => {
  assert.equal(validateMemberName('A'), 'Name must be at least 2 characters.');
  assert.equal(validateMemberName('Priya'), null);
  assert.equal(validateGroupTitle(' '), 'Group name must be at least 2 characters.');
  assert.equal(validateGroupTitle('Team Chat'), null);
  assert.equal(validateMessageText(''), 'Type a message to send.');
  assert.equal(validateMessageText('Hello!'), null);
  assert.equal(truncatePreview('Hello    world', 20), 'Hello world');
});

test('deterministic DM room IDs', () => {
  assert.equal(makeDmRoomId('u_bob', 'u_alice'), makeDmRoomId('u_alice', 'u_bob'));
});

test('time formatters for status and chat list', () => {
  const now = new Date('2026-12-21T12:00:00Z').getTime();
  assert.equal(formatStatusTime(now - 20_000, now), 'Just now');
  assert.equal(formatStatusTime(now - 5 * 60_000, now), '5m ago');
  assert.equal(formatStatusTime(now - 2 * 3600_000, now), '2h ago');
  assert.equal(formatChatListTime(now - 86_400_000, now), 'Yesterday');
  assert.equal(getInitials('Priya Patel'), 'PP');
  assert.equal(getInitials('Meera'), 'ME');
});

test('room display info, unread, double-tick read, and seen avatars', () => {
  const userMap = { [alice.id]: alice, [bob.id]: bob };
  const dmRoom: ChatRoom = {
    roomId: makeDmRoomId(alice.id, bob.id),
    type: 'dm',
    title: '',
    participantIds: [alice.id, bob.id],
    createdById: alice.id,
    lastMessageText: 'Hi',
    lastMessageSender: 'Priya Patel',
    lastMessageAtMs: 5000,
    readBy: { [alice.id]: 5000, [bob.id]: 4000 },
    createdAtMs: 1000,
    updatedAtMs: 5000,
  };
  assert.equal(getRoomDisplayInfo(dmRoom, alice.id, userMap).title, 'Rahul Desai');
  assert.equal(isRoomUnread(dmRoom, bob.id), true);
  assert.equal(isRoomUnread(dmRoom, alice.id), false);

  const msgs: ChatMessage[] = [
    { id: 'm1', roomId: dmRoom.roomId, senderId: alice.id, senderName: 'Priya Patel', text: 'One', ts: 4000 },
    { id: 'm2', roomId: dmRoom.roomId, senderId: alice.id, senderName: 'Priya Patel', text: 'Two', ts: 5000 },
  ];
  assert.equal(isMessageReadByAll(msgs[0], dmRoom, alice.id), true);
  assert.equal(isMessageReadByAll(msgs[1], dmRoom, alice.id), false);

  const seenMap = getSeenByMessageMap(msgs, dmRoom.readBy, alice.id, userMap, dmRoom.participantIds);
  assert.equal(seenMap['m1']?.length, 1);
  assert.equal(seenMap['m1']?.[0].name, 'Rahul Desai');
  assert.equal(seenMap['m2'], undefined);
});

test('user lookup matching by name or phone', () => {
  assert.equal(matchesUserQuery(alice, 'priya'), true);
  assert.equal(matchesUserQuery(alice, '90001'), true);
  assert.equal(matchesUserQuery(alice, 'rahul'), false);
});

test('image crop math stays clamped cleanly without negative zero', () => {
  assert.equal(computeBaseCoverScale(1000, 500, 260), 0.52);
  const clamped = clampCropOffset(500, -500, 300, 300, 260);
  assert.equal(clamped.x, 20);
  assert.equal(clamped.y, -20);
  const zero = clampCropOffset(-0, 0, 260, 260, 260);
  assert.equal(Object.is(zero.x, 0), true);
});

test('attachment sanitization, kind classification, and previews', () => {
  assert.equal(sanitizeFileName('../../evil/report:final?.pdf'), 'report_final_.pdf');
  assert.equal(classifyAttachmentKind('image/jpeg', 'photo.jpg'), 'image');
  assert.equal(classifyAttachmentKind('application/pdf', 'doc.pdf'), 'pdf');
  assert.equal(classifyAttachmentKind('text/plain', 'notes.txt'), 'file');
  assert.equal(formatFileSize(512), '512 B');
  assert.equal(formatFileSize(2048), '2.0 KB');
  assert.equal(formatFileSize(2 * 1024 * 1024), '2.0 MB');
  assert.equal(
    formatAttachmentPreview({
      fileId: 'f1',
      kind: 'pdf',
      name: 'invoice.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 1024,
      url: '/api/files/f1',
    }),
    'PDF · invoice.pdf',
  );
});
