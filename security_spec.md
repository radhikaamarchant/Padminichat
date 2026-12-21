# Security Specification — Padmini Chat

## 1. Data Invariants
1. **Identity & Verified Email**: All live Firestore reads and writes require `request.auth != null && request.auth.token.email_verified == true`.
2. **Owner-Only Profile Mutation**: A user can only read, create, and update `/users/{userId}` where `userId == request.auth.uid`, and `incoming().userId == request.auth.uid`.
3. **Floor Shard Slot Integrity**: `/floors/{floorId}` allows only `floor_0` through `floor_10` (floors 0..10, max 100 tables per floor). Updates require `incoming().lastUid == request.auth.uid` and strictly validate `lastSlotId` pattern `^F([0-9]|10)_T([1-9]|[1-9][0-9]|100)$`. A user can only modify the single slot they claimed in `members.diff(existing().members).affectedKeys().hasOnly([incoming().lastSlotId])`, preventing overwriting another member's entry.
4. **Participant-Gated Rooms**: `/rooms/{roomId}` list queries strictly enforce `request.auth.uid in resource.data.participantUids`. Single-document `get`, `update`, and `delete` require membership in `existing().participantUids`. `createdByUid` and `createdBySlot` and `roomId` and `type` and `createdAt` are immutable after creation.
5. **Master Gate Message Streams**: `/roomMessages/{roomId}` enforces Master Gate via `get(/databases/$(database)/documents/rooms/$(roomId)).data.participantUids` — only current participants of the room can read or write its rolling message stream. `messages` array is strictly capped at `<= 60` items to prevent document bloat / denial-of-wallet.
6. **Server Timestamps Only**: All `createdAt` and `updatedAt` fields must equal `request.time`.
7. **Strict Keys & Size Bounds**: Every create validates `hasAll` + `hasOnly`, every update splits into named actions with `affectedKeys().hasOnly(...)`, every string has a `.size()` limit, and every path ID validates `isValidId()`.

## 2. Dirty Dozen Attack Payloads (Expected: `PERMISSION_DENIED`)
1. **Unauthenticated read** of `/rooms/dm_F0_T1__F1_T2` without auth token.
2. **Unverified email write** to `/users/{uid}` where `email_verified == false`.
3. **Identity spoofing**: Creating `/users/otherUid` with `userId: 'otherUid'` as attacker UID.
4. **Shadow field injection**: Creating `/users/{uid}` with extra field `isAdmin: true`.
5. **Oversized avatar DoS**: Writing `avatar` string of length `> 32000` chars to `/users/{uid}`.
6. **Invalid floor/table**: Writing `floor: 15` or `table: 150` to `/users/{uid}`.
7. **ID poisoning**: Creating `/rooms/../../bad!` with invalid characters or length `> 64`.
8. **Foreign slot hijack**: Updating `/floors/floor_3` to overwrite another member's `members.F3_T10` slot without owning it.
9. **Unauthorized room query**: Listing `/rooms` where caller UID is NOT in `resource.data.participantUids`.
10. **Non-participant message read**: Reading `/roomMessages/{roomId}` when caller is not in the parent room's `participantUids`.
11. **Array bloat / Denial-of-Wallet**: Pushing `61` messages into `/roomMessages/{roomId}.messages`.
12. **Timestamp tampering**: Creating `/rooms/{roomId}` with client-forged `createdAt` timestamp instead of `request.time`.

## 3. Verification Note
Use `eslint` with `@firebase/eslint-plugin-security-rules` to audit `DRAFT_firestore.rules` -> `firestore.rules`, then deploy via `DeployRules` RPC.
