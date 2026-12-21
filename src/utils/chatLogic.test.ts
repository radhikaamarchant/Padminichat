import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MESSAGE_TTL_MS,
  MAX_ACTIVE_MESSAGES,
  clampCropOffset,
  computeBaseCoverScale,
  formatMemberLocation,
  formatMemberLocationLong,
  formatRemainingTime,
  formatRoleLabel,
  getInitials,
  getSeenByMessageMap,
  isExecutiveRole,
  isValidTableForRole,
  makeDmRoomId,
  makeWorkSlotId,
  parseSlotId,
  pruneExpiredMessages,
  validateGroupTitle,
  validateMemberName,
  validateMessageText,
} from './chatLogic';
import type { ChatMessage, MemberEntry } from '../types';

test('work role labels, executive no-table rules, and slot IDs', () => {
  assert.equal(formatRoleLabel('founder'), 'Founder');
  assert.equal(formatRoleLabel('ceo'), 'CEO');
  assert.equal(formatRoleLabel('hr'), 'HR');
  assert.equal(formatRoleLabel('manager'), 'Manager');
  assert.equal(formatRoleLabel('employee'), 'Employee');

  assert.equal(isExecutiveRole('founder'), true);
  assert.equal(isExecutiveRole('ceo'), true);
  assert.equal(isExecutiveRole('hr'), true);
  assert.equal(isExecutiveRole('manager'), false);
  assert.equal(isExecutiveRole('employee'), false);

  assert.equal(isValidTableForRole('founder', 0), true);
  assert.equal(isValidTableForRole('founder', 12), false);
  assert.equal(isValidTableForRole('ceo', 0), true);
  assert.equal(isValidTableForRole('hr', 0), true);
  assert.equal(isValidTableForRole('manager', 0), false);
  assert.equal(isValidTableForRole('manager', 1), true);
  assert.equal(isValidTableForRole('employee', 100), true);
  assert.equal(isValidTableForRole('employee', 101), false);

  assert.equal(makeWorkSlotId('founder', 0), 'WORK_FOUNDER');
  assert.equal(makeWorkSlotId('ceo', 5), 'WORK_CEO');
  assert.equal(makeWorkSlotId('hr', 9), 'WORK_HR');
  assert.equal(makeWorkSlotId('manager', 15), 'WORK_MANAGER_T15');
  assert.equal(makeWorkSlotId('employee', 42), 'WORK_EMPLOYEE_T42');

  assert.equal(formatMemberLocation('founder', 0), 'Founder');
  assert.equal(formatMemberLocation('ceo', 0), 'CEO');
  assert.equal(formatMemberLocation('manager', 15), 'Manager · T15');
  assert.equal(formatMemberLocationLong('employee', 42), 'Employee · Table 42');

  assert.deepEqual(parseSlotId('WORK_FOUNDER'), { role: 'founder', floor: 0, table: 0 });
  assert.deepEqual(parseSlotId('WORK_CEO'), { role: 'ceo', floor: 1, table: 0 });
  assert.deepEqual(parseSlotId('WORK_HR'), { role: 'hr', floor: 2, table: 0 });
  assert.deepEqual(parseSlotId('WORK_MANAGER_T15'), { role: 'manager', floor: 3, table: 15 });
  assert.deepEqual(parseSlotId('WORK_EMPLOYEE_T100'), { role: 'employee', floor: 4, table: 100 });
  assert.deepEqual(parseSlotId('F0_T1'), { role: 'employee', floor: 0, table: 1 });
  assert.equal(parseSlotId('WORK_EMPLOYEE_T101'), null);
  assert.equal(parseSlotId('WORK_INTERN'), null);
});

test('DM room IDs are deterministic regardless of participant order', () => {
  const id1 = makeDmRoomId('WORK_FOUNDER', 'WORK_MANAGER_T15');
  const id2 = makeDmRoomId('WORK_MANAGER_T15', 'WORK_FOUNDER');
  assert.equal(id1, id2);
  assert.equal(id1, 'dm_WORK_FOUNDER__WORK_MANAGER_T15');
});

test('pruneExpiredMessages deletes messages older than 10 minutes and caps at 60', () => {
  const now = 1_700_000_000_000;
  const expired: ChatMessage = {
    id: 'm_old',
    senderSlot: 'WORK_CEO',
    senderUid: 'u1',
    senderName: 'Old',
    text: 'Expired message',
    ts: now - MESSAGE_TTL_MS - 1,
  };
  const exactBoundary: ChatMessage = {
    id: 'm_eq',
    senderSlot: 'WORK_CEO',
    senderUid: 'u1',
    senderName: 'Boundary',
    text: 'Exact 10m',
    ts: now - MESSAGE_TTL_MS,
  };
  const active: ChatMessage = {
    id: 'm_new',
    senderSlot: 'WORK_HR',
    senderUid: 'u2',
    senderName: 'New',
    text: 'Still live',
    ts: now - 30_000,
  };

  const pruned = pruneExpiredMessages([expired, exactBoundary, active], now);
  assert.equal(pruned.length, 1);
  assert.equal(pruned[0].id, 'm_new');

  const burst: ChatMessage[] = Array.from({ length: 75 }, (_, i) => ({
    id: `m_${i}`,
    senderSlot: 'WORK_EMPLOYEE_T1',
    senderUid: 'u1',
    senderName: 'Burst',
    text: `msg ${i}`,
    ts: now - 10_000 + i,
  }));
  const capped = pruneExpiredMessages(burst, now);
  assert.equal(capped.length, MAX_ACTIVE_MESSAGES);
  assert.equal(capped[0].id, 'm_15');
  assert.equal(capped[capped.length - 1].id, 'm_74');
});

test('formatRemainingTime formats countdown cleanly', () => {
  const now = 1_000_000;
  assert.equal(formatRemainingTime(now - MESSAGE_TTL_MS + 45_000, now), '45s');
  assert.equal(formatRemainingTime(now - MESSAGE_TTL_MS + 125_000, now), '2m 05s');
  assert.equal(formatRemainingTime(now - MESSAGE_TTL_MS, now), '0s');
});

test('getSeenByMessageMap places each viewer avatar only on their latest read message', () => {
  const messages: ChatMessage[] = [
    { id: 'm1', senderSlot: 'WORK_FOUNDER', senderUid: 'u1', senderName: 'Me', text: 'Hi', ts: 1000 },
    { id: 'm2', senderSlot: 'WORK_FOUNDER', senderUid: 'u1', senderName: 'Me', text: 'Update?', ts: 2000 },
    { id: 'm3', senderSlot: 'WORK_FOUNDER', senderUid: 'u1', senderName: 'Me', text: 'Ready', ts: 3000 },
  ];
  const memberMap: Record<string, MemberEntry> = {
    WORK_FOUNDER: { uid: 'u1', memberId: 'WORK_FOUNDER', name: 'Me', role: 'founder', floor: 0, table: 0, avatar: '', updatedAtMs: 0 },
    WORK_CEO: { uid: 'u2', memberId: 'WORK_CEO', name: 'Priya', role: 'ceo', floor: 1, table: 0, avatar: 'p.jpg', updatedAtMs: 0 },
    WORK_MANAGER_T9: { uid: 'u3', memberId: 'WORK_MANAGER_T9', name: 'Rahul', role: 'manager', floor: 3, table: 9, avatar: 'r.jpg', updatedAtMs: 0 },
  };
  const seen = getSeenByMessageMap(
    messages,
    { WORK_FOUNDER: 3000, WORK_CEO: 2500, WORK_MANAGER_T9: 3000 },
    'WORK_FOUNDER',
    memberMap,
    ['WORK_FOUNDER', 'WORK_CEO', 'WORK_MANAGER_T9'],
  );
  assert.equal(seen['m1'], undefined);
  assert.equal(seen['m2']?.length, 1);
  assert.equal(seen['m2']?.[0].name, 'Priya');
  assert.equal(seen['m3']?.length, 1);
  assert.equal(seen['m3']?.[0].name, 'Rahul');
});

test('validation helpers enforce blueprint bounds', () => {
  assert.notEqual(validateMemberName('A'), null);
  assert.equal(validateMemberName('Priya Patel'), null);
  assert.notEqual(validateGroupTitle(' '), null);
  assert.equal(validateGroupTitle('Leadership Sync'), null);
  assert.notEqual(validateMessageText('   '), null);
  assert.notEqual(validateMessageText('x'.repeat(1001)), null);
  assert.equal(validateMessageText('Hello team!'), null);
  assert.equal(getInitials('Priya Patel'), 'PP');
  assert.equal(getInitials('Meera'), 'ME');
});

test('crop math clamps offsets and covers crop frame', () => {
  const scale = computeBaseCoverScale(800, 400, 240);
  assert.equal(scale, 0.6); // height fills 240
  const clamped = clampCropOffset(500, -500, 480, 240, 240);
  assert.deepEqual(clamped, { x: 120, y: 0 });
});
