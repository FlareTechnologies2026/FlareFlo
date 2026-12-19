# Phase 1: Foundation

Read `docs/build/00-overview.md` first. It holds the product, stack, conventions and data model. This phase sets up everything later phases build on. No sales features yet.

## Goal
A deployed-locally Next.js app where a founder can sign in with Google, gets a workspace, sees the FlareFlo app shell with all eight sections (most of them placeholders), and can edit workspace settings. CI runs lint, typecheck and tests.

## Scope

### 1. Repo and tooling
- If the repo is empty, scaffold Next.js (App Router, TypeScript strict, ESLint, Tailwind, `src/` dir). Create a `develop` branch from `main` if it doesn't exist, then work on `phase-01-foundation`.
- Add shadcn/ui (button, input, textarea, card, dialog, toast/sonner, tabs, table, checkbox, badge, dropdown-menu, radio-group).
- Fonts: Archivo through `next/font/google`. Theme tokens in CSS variables: background, ink, muted, line, soft, red `#e4002b`, ok and warn, each with a dark-mode value. Support light and dark via `prefers-color-scheme`.
- Scripts: `dev`, `build`, `start`, `worker`, `lint`, `typecheck`, `test`, `test:e2e`.
- `lib/env.ts` validates env with Zod: `MONGODB_URI`, `AUTH_SECRET`, `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `ENCRYPTION_KEY` (32 bytes, base64), `APP_URL`, `ANTHROPIC_API_KEY` (optional until Phase 2). Write `.env.example`.
- Prettier, with lint-staged and husky optional. Keep it light.
- GitHub Actions `ci.yml`: on PRs to `develop` and `main`, run install, lint, typecheck and test.

### 2. Database
- `server/db/connect.ts`: a cached Mongoose connection, safe for Next.js hot reload.
- Models: `User` (or the Auth.js adapter collections), `Workspace`, `Membership`, `Integration` (skeleton), `AuditLog`. Every workspace-owned model has `workspaceId` indexed.
- `lib/crypto.ts`: `encrypt(plain) → string` and `decrypt(str) → plain` with AES-256-GCM (random IV, auth tag). Unit test a round trip and a tamper check.

### 3. Auth, workspaces and roles
- Auth.js v5 with the Google provider and the MongoDB adapter. For now request only `openid email profile`. Gmail scopes come in Phase 5 through a separate "Connect Gmail" flow, not sign-in.
- On first sign-in, create a `Workspace` (name: "<First name>'s workspace") and an `owner` membership.
- `server/auth/context.ts`: `requireWorkspace()` returns `{ user, workspace, role }` or redirects to sign-in. `requireRole('admin')` throws for members. Use it in every server action from now on.
- Invite flow (simple): owner or admin enters an email address and a role. This creates a pending invite with a token link (show the link to copy, no email sending yet). When someone signs in through the link, they join the workspace. One workspace per user is fine for now, but keep the model ready for several.

### 4. App shell (match `docs/reference/flareflo-prototype.html`)
- Sidebar with the FlareFlo logo and the nav items in this order: Home, Who you sell to, Find buyers, Approve, Replies, Raise money, Meet founders, Settings. The active item is filled black. On mobile the sidebar becomes a horizontal scrolling top bar.
- A "Connected tools" block at the bottom of the sidebar shows Apollo.io, Gmail, Zoho CRM and Claude AI, each with a status dot (Not added, Connected, Reconnect). Read status from `Integration` docs. All show "Not added" for now.
- Routes: `/` (Home), `/ideal-customer`, `/leads`, `/approvals`, `/replies`, `/investors`, `/network`, `/settings`. Each non-home page shows its heading and an "Arrives in Phase N" placeholder card.
- Page header pattern: a red kicker line, a large Archivo heading, a muted subtitle, and an optional action button on the right, with a thick black top rule. Build it as `<PageHeader>`.
- Toasts for success and error (sonner). A confirm dialog component (`useConfirm()`) for later phases.

### 5. Settings page
- Workspace name, "Sign messages as" (senderName), booking link (must start with https://), "When you approve an email" (Save to Gmail drafts / Send right away), daily send cap (number, default 50), optional email footer (textarea; hint: "Your company address and an opt-out line help you stay within anti-spam law").
- Team section: list members with roles, change a role (owner/admin only), remove a member, invite.
- Saving writes an `AuditLog` entry for `settings.updated`.

### 6. Home page (first version)
- Hero headline "You don't need a sales team yet." with a subline, plus a "Do this next" card that points to `/ideal-customer`. The stats come in Phase 9. For now show the three module cards (Get customers, Raise money, Meet founders).

## Out of scope
Any integration (Apollo, Gmail, Zoho, Claude), leads, messages, jobs. Do not install Agenda yet, beyond an empty `worker.ts` that connects to the DB, logs "worker ready", and exits cleanly on SIGTERM.

## Acceptance checklist
- [ ] Fresh clone, then `cp .env.example .env.local`, fill it in, `npm i`, `npm run dev`: the app runs, and Google sign-in works
- [ ] First sign-in creates a workspace with the user as owner, and a second sign-in reuses it
- [ ] A member cannot open owner/admin-only settings (the server action rejects with 403 as well as the UI hiding it)
- [ ] An invite link lets a second Google account join with the chosen role
- [ ] Every page in the nav renders, and the mobile layout has no horizontal overflow at 360px
- [ ] Light and dark mode both readable
- [ ] Encryption helper has unit tests, and CI passes on the PR
- [ ] `docs/build/PROGRESS.md` created with setup steps (Google Cloud OAuth client, Atlas DB name, how to make an `ENCRYPTION_KEY`: `openssl rand -base64 32`)
