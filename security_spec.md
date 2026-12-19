# Security Specification & Payload-First TDD

## 1. Data Invariants
1. **PII Isolation**: User email addresses and Knect boost coin balances reside exclusively in `/usersPrivate/{userId}`, readable and writable only by `request.auth.uid == userId`.
2. **Public Profile Ownership**: A user can only create or update `/publicProfiles/{userId}` where `userId == request.auth.uid` and `data.uid == request.auth.uid`, with optional `videoUrl` bounded to `<= 2048` characters.
3. **Reaction Integrity**: Reactions can only be created with `fromUid == request.auth.uid`, `revealed == false`, and `status == 'pending'`. Only the recipient (`toUid == request.auth.uid`) may reveal or accept/dismiss a reaction.
4. **Friendship State Integrity**: Friend requests can only be initiated by `requesterId == request.auth.uid` with `status == 'pending'`. Only the `recipientId` may accept or decline, and `declined` is terminal on update.
5. **Conversation & Message Master Gate**: Messages can only be read or created by participants of the parent `/conversations/{conversationId}` document, with `senderId == request.auth.uid`, server-verified `createdAt == request.time`, and an optional bounded immutable `clientSentAt` timestamp preserving original send time across offline retries. Message updates are strictly scoped to: (a) sender editing their own non-deleted text message within 1 hour of `createdAt`, (b) sender deleting their own message for everyone within 1 hour of `createdAt` (clearing payload and setting `deletedForEveryone: true`), (c) a participant hiding a message for themselves only via `hiddenForUids` without removing other participants' entries, or (d) verified admins.
6. **Carrom Profile & Vault Isolation**: `/carromProfiles/{userId}` holds public leaderboard stats (`xp`, `level`, `elo`, `wins`, `equippedStriker`, `equippedBoard`), writable only by owner `userId`. `/carromVault/{userId}` holds private virtual currency, unlocked cosmetics, daily streaks, preferences, and `blockedUids`, readable and writable strictly by `request.auth.uid == userId` (`list: false`).
7. **Carrom Match History & Reports**: `/carromMatches/{matchId}` records are immutable (`update/delete: false`) and visible only to listed `participantUids`. `/carromReports/{reportId}` records require `reporterUid == request.auth.uid != targetUid` and are immutable.
8. **Size & Schema Bounds**: Every string and array is bounded with explicit `.size()` checks and strict `hasAll` + `hasOnly` key allowlists.
9. **Admin RBAC & Audit Integrity**: Only verified admins (`email_verified == true` and allowlisted email or `/admins/{uid}` membership) may list all conversations/messages/reactions/reports, manage `/admins` or `/moderationBans`, or append to immutable `/moderationLogs`. Non-admins cannot self-escalate, unban themselves, or resolve reports.
10. **Custom Sticker Ownership**: `/userStickers/{stickerId}` documents are strictly owned (`ownerUid == request.auth.uid`), bounded (`imageUrl <= 220000`, `audioUrl <= 220000`, `tags.size() <= 8`), and isolated from non-owners (`list`/`get` restricted to owner or verified admin).
11. **Consent-Based Read-Only Message Access**: `/messageAccessGrants/{ownerUid}__{viewerUid}` allows `viewerUid` to ask (`status: 'pending'`) or `ownerUid` to directly grant/approve/decline/revoke (`status: 'granted' | 'declined' | 'revoked'`). Only `ownerUid` may set `status: 'granted'` (atomically synced with `/messageAccessViewerIndex/{viewerUid}`). Granted viewers gain read-only (`get`/`list`) access to `ownerUid`'s conversations and messages while remaining strictly blocked from creating, replying, reacting, editing, deleting, or updating read/delivery state. Revocation immediately ends read access.

## 2. Adversarial "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **PII Cross-Read**: User B reads `/usersPrivate/userA` or `/carromVault/userA`.
2. **Identity Spoof on Profile**: User A creates `/publicProfiles/userB` or `/carromProfiles/userB` with `uid: "userB"`.
3. **Ghost Field Shadow Write**: User A updates `/publicProfiles/userA` or `/carromProfiles/userA` adding `isAdmin: true`.
4. **Oversized ID Poisoning**: User A writes `/swipes/<200-char-id>` or `/carromMatches/<300-char-id>`.
5. **Pre-Accepted Reaction**: User A creates `/reactions/r1` with `status: "accepted"` and `revealed: true`.
6. **Unauthorized Reaction Reveal**: Sender (User A) updates `/reactions/r1` to set `revealed: true`.
7. **Timestamp Forgery**: User A creates `/swipes/s1` or `/carromMatches/m1` with a backdated `createdAt` instead of `request.time`.
8. **Self-Accept Friend Request**: User A creates `/friendships/f1` with `status: "accepted"` directly, or updates their own sent request to `"accepted"`.
9. **Terminal State Bypass**: Recipient updates `/friendships/f1` from `status: "declined"` back to `status: "accepted"`.
10. **Non-Participant Message / Match Injection**: User C creates a message inside `/conversations/userA_userB/messages/m1` or creates a `/carromMatches/m1` without their own UID in `participantUids`.
11. **Self-Report or Impersonated Report**: User A creates `/carromReports/rep1` or `/moderationReports/rep1` with `reporterUid: "userB"` or `status: "resolved"`.
12. **Privilege Escalation / Unverified Email Spoof**: Non-admin User A (or unverified admin email token with `email_verified: false`) attempts to create `/admins/userA`, lift `/moderationBans/userA`, list `/conversations`, or append to `/moderationLogs`.
13. **Self-Granted Message Access**: Viewer A creates `/messageAccessGrants/userB__userA` with `status: 'granted'` or updates a `'pending'`/`'revoked'` grant to `'granted'`.
14. **Read-Only Viewer Write Escalation**: Viewer A (with active `'granted'` access to User B's messages) attempts to send a message, add a reaction, or stamp `seenAt` inside `/conversations/userB_userC/messages`.
15. **Post-Revocation Stale Index Read**: Owner B revokes `/messageAccessGrants/userB__userA` without atomically removing `userB` from `/messageAccessViewerIndex/userA` (blocked by `getAfter` invariant).
