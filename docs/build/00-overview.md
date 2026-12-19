# FlareFlo: build overview (read this before every phase)

This is the shared context for building FlareFlo as a real web application. It is split into phases (`01-…` to `09-…`). Each phase is a separate Claude Code session: you run one, review and merge it, then start the next. Every phase prompt begins by telling Claude Code to read this file first.

> **How to use these files**
> 1. Create the repo (or let Phase 1 do it) and copy this whole folder into it as `docs/build/`.
> 2. Copy the working prototype `flareflo/index.html` into the repo as `docs/reference/flareflo-prototype.html`. It is the UX reference for every screen.
> 3. For each phase, start a fresh Claude Code session in the repo and paste: `Read docs/build/00-overview.md, then carry out docs/build/0N-<name>.md.`
> 4. Review the PR, try it on the dev deployment, merge into `develop`, then run the next phase.

---

## 1. What FlareFlo is

FlareFlo is "a sales team in a box" for early-stage B2B founders. One login replaces a sales hire, a lead database, an outreach tool, an investor CRM and a networking club.

The core loop:
1. The founder describes their **ideal customer** in 10 short answers (with AI help).
2. FlareFlo **finds matching people** (Apollo.io) and Claude **scores** each one (hot, warm or cold) with a one-line reason.
3. Claude **writes** a LinkedIn connection note and a cold email for each selected lead, in the founder's voice.
4. The founder **approves** messages (edit first if they want). Approved emails become Gmail drafts or are sent from the founder's own Gmail. LinkedIn notes are copied and sent by hand.
5. **Replies** are pulled from Gmail, tagged by Claude (interested, not now, and so on), and can be pushed to **Zoho CRM**.

Two more modules use the same machinery:
- **Raise money:** upload a pitch deck (PDF) for Claude's feedback, find investors (Apollo), write and approve investor emails.
- **Meet founders:** a private founders' club with one seat per business category per city, profiles, and 1:1 requests.

### Product rules that must hold everywhere
- **Nothing is sent without the founder's OK.** The review modes ("Review every message", "Review first 10, then the rest at once", "Skip review") change how much the founder reviews. Every send still traces back to an explicit action by an authorised user.
- **Claude never invents facts** about a lead or investor. No made-up news, numbers, funding rounds or portfolio companies. Prompts only pass the data we have, and say so.
- **Apollo credits cost money.** Revealing an email (enrichment) always asks the user first and states the cost.
- **LinkedIn is never automated.** We only generate the note, copy it, and link to the profile. LinkedIn's terms forbid automation.
- Plain, friendly UI copy. Short sentences. No jargon.

## 2. Tech stack (decided, keep consistent across phases)

Chosen to match how Flare already runs Flare CRM: Node.js, MongoDB Atlas, an AWS EC2 server and GitHub Actions deploys.

| Area | Choice |
|---|---|
| Language | TypeScript everywhere, `strict: true` |
| Web app | Next.js (App Router), React Server Components with Server Actions and Route Handlers |
| UI | Tailwind CSS and shadcn/ui. Look: white, black and signal red `#e4002b`, Archivo font, like the prototype |
| Database | MongoDB Atlas with Mongoose |
| Auth | Auth.js (NextAuth v5) with Google sign-in, sessions stored in MongoDB |
| Background jobs | Agenda (MongoDB-backed job queue), run in a separate worker process (`npm run worker`) |
| AI | Anthropic TypeScript SDK (`@anthropic-ai/sdk`). Default model `claude-sonnet-5-5` for writing and scoring, `claude-haiku-5-5` for tagging. Put model ids in config. Check the current model list before you start. |
| Lead data | Apollo.io REST API, using the workspace's own API key |
| Email | Gmail API through the founder's Google account (OAuth) |
| CRM | Zoho CRM REST API (OAuth, multi data-centre, Flare uses `.in`) |
| Transactional email (system notices) | Amazon SES, already set up for flaretechnologies.in |
| Validation | Zod for every input boundary: forms, API bodies, and AI JSON outputs |
| Tests | Vitest (unit), Playwright (a few end-to-end smoke tests) |
| Hosting | AWS EC2 (Ubuntu) with PM2 (web and worker), Nginx, deploys through GitHub Actions. Same pattern as Flare CRM. |

If the repo already contains a different choice for one of these, stop and ask before switching.

## 3. Architecture conventions

```
src/
  app/                 # Next.js routes. (app)/ = signed-in area, (marketing)/ = public
  components/          # UI components (shadcn in components/ui)
  server/
    db/                # mongoose connection + models/
    services/          # business logic, one file per domain (leads.ts, queue.ts, …)
    integrations/      # apollo.ts, gmail.ts, zoho.ts, anthropic.ts: thin, typed API clients
    ai/prompts/        # one file per prompt, exporting a builder fn + Zod output schema
    jobs/              # Agenda job definitions
    auth/              # Auth.js config, role checks
  lib/                 # shared utils (crypto, errors, env)
worker.ts              # starts Agenda and registers jobs
```

- **Multi-tenant from day one.** Every document belongs to a `workspaceId`. Every query filters by it. Write a helper (`requireWorkspace()`) that returns `{ user, workspace, role }` and use it in every server action and route.
- **Roles:** `owner`, `admin` and `member`. Only owner and admin can change review modes, connect integrations or bulk-approve. Members can draft and edit.
- **Secrets at rest:** OAuth refresh tokens and API keys are encrypted with AES-256-GCM using `ENCRYPTION_KEY` from env (`lib/crypto.ts`). Never send them to the client. Never log them.
- **Integration errors** map to typed errors (`NotConnected`, `NeedsReauth`, `RateLimited`, `QuotaExceeded`, `ProviderError`). The UI shows a plain sentence and a fix link, like the prototype's `mcpMsg`.
- **AI calls** go through one wrapper, `server/integrations/anthropic.ts`. It takes `{ prompt, schema, model?, maxTokens? }`, asks for JSON only, parses and validates with Zod, retries once on invalid JSON, and logs token usage per workspace in an `ai_usage` collection.
- **All external text is untrusted.** Lead names, email snippets, deck text and AI output are rendered as text, never as HTML.
- **Idempotency:** sending an email is guarded. A queue item moves `waiting → sending → sent|drafted|failed` with an atomic `findOneAndUpdate` on status, so a double click or a retried job can never send twice.
- Env vars are validated at boot with Zod (`lib/env.ts`), and `.env.example` is kept up to date.

## 4. Core data model (Phase 1 creates the skeleton; later phases fill in fields)

- `User`: Auth.js user, plus `defaultWorkspaceId`
- `Workspace`: `name`, `ownerId`, `settings { senderName, bookingUrl, onApprove: 'draft'|'send', customerReviewMode, investorReviewMode, dailySendCap, emailFooter }`
- `Membership`: `workspaceId`, `userId`, `role`
- `Integration`: `workspaceId`, `userId?`, `provider: 'apollo'|'gmail'|'zoho'`, `status`, `encryptedSecret`, `meta` (email address, Zoho data centre, scopes)
- `Icp` (one per workspace): the 10 answers
- `Lead`: `workspaceId`, `kind: 'customer'|'investor'`, `source: 'apollo'|'manual'`, `apolloId`, `name`, `title`, `company`, `domain`, `location`, `linkedinUrl`, `email`, `emailStatus`, `score` (hot/warm/cold or strong/good/maybe), `why`, `status` (`new|queued|drafted|contacted|linkedin|replied|do_not_contact`), timestamps. Unique index on `{workspaceId, kind, apolloId}` (sparse).
- `QueueItem` (message): `workspaceId`, `leadId`, `kind`, `linkedinNote`, `subject`, `body`, `to`, `status` (`waiting|sending|sent|drafted|approved_linkedin|skipped|failed`), `approvedBy`, `approvedAt`, `gmailMessageId`, `gmailThreadId`, `gmailDraftId`, `error`
- `Reply`: `workspaceId`, `leadId?`, `gmailThreadId`, `from`, `subject`, `snippet`, `receivedAt`, `tag`, `crmRecordId?`
- `Deck`: `workspaceId`, file reference, extracted text, feedback
- `RaiseProfile` (one per workspace): company, what, sector, stage, raising, basedIn, investorLocations, cheque, investorType, traction
- `FounderProfile`, `SeatClaim`, `IntroRequest`: Phase 8
- `AiUsage`, `AuditLog` (who approved, sent or changed modes, and when)

## 5. Known external constraints (read before the integration phases)

- **Gmail API scopes.** Sending and drafts need `gmail.compose` (sensitive). Reading replies needs `gmail.readonly` (restricted). Restricted scopes need Google's OAuth verification and a yearly security assessment (CASA) before outside users can connect. Until then the app works for up to 100 test users added in Google Cloud Console. Build for this: ask for `gmail.compose` when Gmail is first connected, and ask for `gmail.readonly` only when the user turns on reply tracking (incremental authorisation).
- **Gmail limits.** Personal accounts can send about 500 a day, Workspace accounts about 2,000. Use a per-workspace `dailySendCap` (default 50) and space sends out (default one every 20 to 60 seconds, with random jitter) to protect the founder's sender reputation.
- **Cold email compliance (CAN-SPAM, GDPR and so on).** Add an optional footer (company postal address and an opt-out line). If anyone replies "unsubscribe" or "remove me", set the lead to `do_not_contact` and block future sends to that address across the workspace.
- **Apollo.** People search (`/api/v1/mixed_people/api_search`) does not use credits and does not return emails. Enrichment (`/api/v1/people/match`) uses credits. Use the API key in the `X-Api-Key` header. Verify endpoints and parameters against Apollo's current API docs before coding. Do not trust these notes over the docs.
- **Zoho CRM.** OAuth with a data-centre-specific accounts domain (`accounts.zoho.in` for India, `.com`, `.eu`, and so on). Store the `api_domain` returned with the token. Use the current API version (check the docs).
- **LinkedIn.** No API use and no browser automation. Copy the note and open the profile only.

## 6. Ways of working (every phase)

- Work on a branch named `phase-0N-<short-name>` made from `develop`. Open a PR into `develop` at the end. Never push to `main`.
- Before writing code, read the parts of the repo the phase touches and post a short plan. Then build.
- Keep the scope to the phase. If you find something that belongs to a later phase, add it to `docs/build/BACKLOG.md` instead of building it.
- Each phase ends with:
  - `npm run lint`, `npm run typecheck` and `npm test` all passing
  - the phase's acceptance checklist ticked off in the PR description, with notes on anything not done
  - `docs/build/PROGRESS.md` updated with what was built, decisions made, and any env vars added
- Never commit secrets. New env vars go in `.env.example` with a comment.
- When an external API's real behaviour differs from these docs, follow the real API and write down the difference in `PROGRESS.md`.

## 7. Phase list

| # | File | Delivers |
|---|---|---|
| 1 | `01-foundation.md` | Repo, auth, workspaces and roles, app shell, settings, DB, CI |
| 2 | `02-ideal-customer-and-ai.md` | Claude wrapper, ideal-customer form, "Fill the rest for me" |
| 3 | `03-apollo-leads.md` | Apollo connection, lead search, scoring, leads table |
| 4 | `04-messages-and-approvals.md` | Message writing, approval queue, review modes (no sending yet) |
| 5 | `05-gmail-sending.md` | Gmail connect, drafts and sends through jobs, caps, compliance |
| 6 | `06-replies-and-zoho.md` | Reply tracking and tagging, Zoho CRM push |
| 7 | `07-raise-money.md` | Deck upload and review, investor search, investor emails |
| 8 | `08-founder-network.md` | Founder profiles, enforced seats, private 1:1 requests |
| 9 | `09-hardening-and-deploy.md` | Security pass, tests, home dashboard polish, EC2 deploy |

Phases 1 to 5 give a usable product, an outreach tool that drafts into Gmail. You can stop after Phase 5, use it, and adjust the later phases.
