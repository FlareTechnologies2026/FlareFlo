# Phase 5: Gmail connection, drafts and sending

Read `docs/build/00-overview.md` first, especially section 5 (Gmail scopes, limits and compliance). Phases 1 to 4 are merged: approvals produce `approved_pending_delivery` queue items.

## Goal
The founder connects their Gmail. Approved emails become Gmail drafts or are sent from their account by a background job that respects a daily cap and spaces sends out. Nothing can be sent twice. Opt-outs are respected.

## Before coding
Check the current Gmail API docs for `users.drafts.create`, `users.messages.send` (raw RFC 2822, base64url) and `users.threads.list`, and for Google's rules on sensitive and restricted scopes. Record anything that differs from section 5 in `PROGRESS.md`.

## Scope

### 1. Connect Gmail (separate from sign-in)
- "Connect Gmail" in Settings and on the Approve page when not connected. It starts an OAuth flow (Google OAuth 2.0 with `access_type=offline`, `prompt=consent`, `include_granted_scopes=true`) asking only for `https://www.googleapis.com/auth/gmail.compose` plus `openid email`.
- Store the refresh token encrypted in `Integration{provider:'gmail', userId}`, along with the connected address and the granted scopes. Gmail is connected **per user**: each person sends from their own mailbox. The workspace setting picks whose mailbox sends by default (the owner's).
- Handle `invalid_grant` by setting `needs_reauth`, so the UI shows "Reconnect Gmail".
- Disconnect revokes the token at Google and deletes it.
- Note in the UI while the Google app is unverified: "While FlareFlo is in testing, your Google account must be on our test list."

### 2. Gmail client: `server/integrations/gmail.ts`
- `createDraft({to, subject, body, from})`, `sendMessage(...)`, and later `listThreads(query)`.
- Build MIME with a well-tested library (for example `mimetext` or nodemailer's `MailComposer`), not by hand. Plain text body, UTF-8, proper `Subject` encoding for non-ASCII.
- Append the workspace email footer if one is set (blank line, `--`, footer).
- Return `{ id, threadId, draftId?, viewUrl }`, where `viewUrl` is `https://mail.google.com/mail/u/0/#all/<threadId>` (drafts: `#drafts`).

### 3. Delivery job: `deliver-message`
- When an item becomes `approved_pending_delivery`, schedule `deliver-message` for it.
- The job atomically moves the item `approved_pending_delivery → sending` (skips if the status changed). It checks the do-not-contact list, then creates a draft or sends according to `workspace.settings.onApprove` at approval time (store it on the item when approving). It then sets `drafted` or `sent` with the Gmail ids and `viewUrl`, and sets the lead status to `drafted` or `contacted`.
- On failure: `failed` with a readable `error`, and a "Retry" button on the card in "Show done". Don't retry auth errors automatically. Retry 5xx and rate limits up to 3 times with backoff.
- **Pacing (sends only; drafts can go right away):** a per-workspace rolling 24 h counter, capped at `dailySendCap`. Items over the cap wait for the next window. Space sends one every 20 to 60 s with random jitter (one sending job at a time per workspace, using an Agenda concurrency of 1 keyed by workspace or a Mongo lock). Show "Sending N of M · next in ~40s" and "Daily limit reached, the rest go out tomorrow" on the Approve page.
- A "Pause sending" toggle on the Approve page stops new sends immediately, and queued items wait.

### 4. Do-not-contact
- `DoNotContact{workspaceId, email?, domain?, reason, createdAt}`. Manage it in Settings (add, remove, CSV paste).
- Checked at lead search (Phase 3 hook), at writing, at approval and at delivery.

### 5. UI changes
- Approve buttons now really draft or send. The single-item approve shows a toast "Saved to your Gmail drafts for <name>." or "Sent to <name>.", with an "Open in Gmail" link.
- Bulk approve shows progress and ends with "N of M approved" (red if some failed).
- Settings "When you approve an email": changing to "Send right away" shows a confirm dialog that explains it sends immediately from your Gmail.
- The sidebar Gmail dot reflects the real status.

## Out of scope
Reading replies (Phase 6 adds the `gmail.readonly` scope incrementally).

## Acceptance checklist
- [ ] Connect, Disconnect and Reconnect Gmail all work, and the token is encrypted in the DB
- [ ] Approve with "drafts" creates a correct draft (check To, Subject and UTF-8 text in Gmail)
- [ ] Approve with "send" sends, respects the daily cap, and spaces out bulk sends
- [ ] Killing the worker mid-batch and restarting never sends a duplicate (prove it with a test of the atomic status transition)
- [ ] Do-not-contact blocks delivery even for already-approved items
- [ ] Revoked Google access shows "Reconnect Gmail" and doesn't loop retries
- [ ] Footer is appended when set, and `PROGRESS.md` lists the Google Cloud setup (OAuth consent screen, scopes, test users)
