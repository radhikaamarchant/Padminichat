# Security Specification — Padmini Chat (Cross-Device Real-Time Firestore)

## Important Design Note
Per explicit user requirement, Padmini Chat does **not** use Google Sign-In, Gmail, or passwords. Users join with a globally unique auto-generated 10-digit Padmini number (locked atomically via `/padminiPhones/{phone}`). Because `request.auth` is intentionally null for this flow, rules cannot verify a Firebase Auth UID; instead, rules strictly enforce schema blueprints, ID/phone regex hardening, immutable identity fields, bounded queries, and size limits to prevent malformed writes, shadow fields, duplicate numbers, and document bloat.

## 1. Data Invariants
1. **Default-Deny Safety Net**: Any unmatched path is denied (`allow read, write: if false;`).
2. **Global Phone Uniqueness**: `/padminiPhones/{phone}` is create-only and immutable (`allow update, delete: if false;`), matching `^[6-9][0-9]{9}$`. Signup executes inside a Firestore transaction so two devices can never claim the same 10-digit number.
3. **Immutable Identity Fields**: In `/padminiUsers/{userId}`, `id`, `phone`, and `createdAtMs` cannot change on update. Only `name`, `avatar`, `about`, `updatedAtMs`, and `lastSeenAtMs` can be modified.
4. **Participant-Bounded Rooms**: `/padminiRooms/{roomId}` restricts `participantIds` to `1..100` items and `readBy` to `<= 100` entries. `roomId`, `type`, `createdById`, and `createdAtMs` are immutable.
5. **Immutable Messages**: `/padminiRooms/{roomId}/messages/{messageId}` messages cannot be edited (`allow update: if false;`), have strict size bounds (`text <= 2000`), and verify the parent room exists on create.
6. **Status Validation**: `/padminiStatuses/{statusId}` only allows `kind` in `['text', 'image']`, caps `imageUrl <= 220000`, `text <= 220`, `viewerIds <= 200`, and only permits updating `viewerIds`.
7. **Chunked File Safety**: `/padminiFiles/{fileId}` enforces `sizeBytes <= 10485760` (10 MB), `chunkCount` in `1..32`, and `/chunks/{chunkId}` enforces `data.size() <= 450000` (well under Firestore's 1 MiB doc limit) with immutable chunks (`allow update: if false;`).
8. **Bounded List Queries**: Every `allow list` enforces `request.query.limit <= MAX`.

## 2. Dirty Dozen Attack Payloads (Expected: `PERMISSION_DENIED`)
1. Writing to an unknown collection `/arbitrary/doc`.
2. Creating `/padminiPhones/12345` (invalid 10-digit pattern).
3. Updating or deleting an existing `/padminiPhones/9000100001` lock.
4. Creating `/padminiUsers/{id}` with shadow field `isAdmin: true`.
5. Changing `phone` or `createdAtMs` during a `/padminiUsers/{id}` update.
6. Uploading an oversized avatar (`> 60000` chars) to `/padminiUsers/{id}`.
7. ID poisoning: creating `/padminiRooms/bad$$id!` with invalid characters.
8. Adding `101` users to `participantIds` in `/padminiRooms/{roomId}`.
9. Creating a message in a non-existent room `/padminiRooms/missing_room/messages/m1`.
10. Modifying an existing chat message (`update`).
11. Injecting a `> 450000` char chunk into `/padminiFiles/{id}/chunks/0`.
12. Unbounded `list` query on `/padminiUsers` without `limit <= 200`.

## 3. Hardening Recommendation
Because this app intentionally omits Gmail/Google/password authentication by user request, anyone with the deployed URL can join and view directory/status/room data permitted by these rules. If the app is later shared broadly outside a trusted team, enable Firebase Auth (e.g., Phone Auth or Custom Tokens) and gate every rule on `request.auth != null`.
