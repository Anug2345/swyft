# SWYFT Security Specification & Invariants

## 1. Data Invariants
1. **Strict Account Ownership**: Only an authenticated, email-verified user (`request.auth.uid == userId && request.auth.token.email_verified == true`) may read, list, create, update, or delete their account document, registered devices, or transfer records.
2. **Master Gate Parent Integrity**: Every `devices/{deviceId}` and `transfers/{transferId}` document requires an existing parent `/users/{userId}` document.
3. **Immutable Ownership & Identity**: `uid`, `ownerId`, `deviceId`, `transferId`, and `createdAt` are immutable after creation and must match the path variables and `request.auth.uid`.
4. **Strict Timestamp Integrity**: `createdAt`, `updatedAt`, and `lastSeenAt` must equal `request.time` on creation/update—never client-spoofed timestamps.
5. **Bounded Payloads & Strict Schemas**: Every string has explicit length limits, every array (`attributes`) is bounded (`size() <= 6`), and every `create`/`update` passes `keys().hasAll(...)` / `keys().hasOnly(...)` / `affectedKeys().hasOnly(...)`.
6. **Terminal State Locking**: Once a transfer's `status` transitions to `'archived'`, it cannot be reverted to `'arrived'`.

## 2. Adversarial "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Cross-User Read/List**: User B attempts to list `/users/userA/devices` or `/users/userA/transfers`.
2. **Unverified Email Write**: User A with `email_verified: false` attempts to create `/users/userA`.
3. **Owner Spoofing on Create**: User B attempts to create `/users/userA/devices/dev1` with `ownerId: "userA"`.
4. **Ghost Field Injection (Shadow Update)**: User A creates `/users/userA/devices/dev1` with an extra field `isAdmin: true`.
5. **Oversized ID Poisoning**: User A attempts to create `/users/userA/devices/` with a 300-character document ID or invalid characters `../admin`.
6. **Client-Spoofed Timestamp**: User A attempts to create a transfer with `createdAt` set to a past date instead of `request.time`.
7. **Immutable Owner Mutation**: User A updates `/users/userA/transfers/t1` attempting to change `ownerId` or `createdAt`.
8. **Invalid Role Enum**: User A registers a device with `role: "server_admin"`.
9. **Unbounded Array Attack**: User A creates a transfer with 25 items in `attributes`.
10. **Non-String Array Element**: User A creates a transfer with `attributes: [12345]`.
11. **Terminal State Reversal**: User A updates an `'archived'` transfer back to `status: 'arrived'`.
12. **Orphaned Subcollection Write**: User A attempts to write `/users/userA/transfers/t1` when `/users/userA` does not exist.
