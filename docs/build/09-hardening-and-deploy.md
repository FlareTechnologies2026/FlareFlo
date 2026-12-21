# Phase 9: Hardening, home dashboard and deployment

Read `docs/build/00-overview.md` first. Phases 1 to 8 are merged, so all features exist.

## Goal
Make FlareFlo safe and dependable to run for real founders: a security pass, the finished home page, onboarding with sample data, observability, and production deployment on AWS EC2 with GitHub Actions (the same pattern as Flare CRM).

## Scope

### 1. Security review (fix what you find, and list everything in the PR)
- Every server action and route: authenticated, workspace-scoped, role-checked where needed. Write a test that walks all routes as a member of another workspace and expects 403 or 404.
- Rate limits (in Mongo or memory per instance): sign-in, AI calls (per workspace per hour), Apollo search, intro requests.
- Security headers: CSP (allow only self, Google Fonts and the Google OAuth endpoints), HSTS, `X-Frame-Options: DENY`, `Referrer-Policy`.
- No secrets in client bundles (grep the build output for key patterns as a CI step).
- Prompt injection: all third-party text (lead data, replies, deck text) goes into prompts as clearly fenced data, and AI output is validated by Zod and rendered as text. Review every prompt file.
- Dependency audit (`npm audit --production`), with no high or critical issues left unexplained.
- Data deletion: "Delete workspace" (owner) removes all workspace data, revokes Gmail and Zoho tokens, and deletes S3 decks. "Export my data" produces a JSON download.

### 2. Home dashboard (match the prototype hero)
- Left: headline and subline. Right: a vertical red "line" with 4 stops: People found, Waiting for your OK (red when above 0), Messages out, and Replies, with live counts.
- "Do this next" card logic: no ICP, then "Tell FlareFlo who you sell to". No leads, then "Find your first buyers". Waiting messages, then "N messages waiting for your OK". Otherwise "Check your replies".
- The three module cards below.

### 3. Onboarding and sample data
- A new workspace can turn on "Show me an example" to load clearly marked sample leads and one sample message (the prototype's example data: Riya Kapoor at Northwind Labs and so on), with an "Example data" banner and a "Clear examples and start" button. Sample items can never be sent (enforced in the delivery job).
- A short checklist on Home: connect Apollo, connect Gmail, fill in "Who you sell to", find buyers, approve your first message.

### 4. Observability
- Structured logging (pino) with a request id. Never log tokens, email bodies or deck text.
- Error tracking (Sentry, optional by env `SENTRY_DSN`).
- A `/api/health` route (DB ping) for UptimeRobot, plus a worker heartbeat document checked by the health route ("worker last seen < 2 min").
- An admin page (`FLARE_ADMIN_EMAILS`): workspaces, AI usage, sends per day, failed jobs with retry.

### 5. Tests
- Playwright smoke test with mocked integrations (MSW or a fake provider layer behind an env flag): sign in, fill the ICP, find buyers, write messages, approve to drafts, and see it in "done".
- Coverage target: services and prompt post-processing at 80% or more.

### 6. Deployment (AWS EC2, the same approach as Flare CRM)
- `ecosystem.config.js` for PM2 with two apps: `flareflo-web` (`next start -p 3100`) and `flareflo-worker` (`node dist/worker.js`, built with tsup).
- Nginx server block for `flareflo.flaretechnologies.in` (proxy to 3100, gzip, 25 MB body limit) and Certbot TLS. Put the steps in `docs/deploy.md`. DNS is an A record on Hostinger pointing to the Elastic IP.
- GitHub Actions `deploy.yml`: on push to `main`, build, upload the artifact, SSH (restricted deploy user, key in repo secrets), `npm ci --omit=dev`, `pm2 reload ecosystem.config.js`, then hit the health check. A separate `deploy-dev.yml` deploys `develop` to a dev host or port if Flare wants a staging copy.
- Secrets on the server in SSM Parameter Store or a root-only `.env` (document both, recommend SSM). Production Google OAuth client with the production redirect URIs.
- MongoDB Atlas: a separate `flareflo` database and user with least privilege, IP access list including the Elastic IP, and backups enabled.
- Runbook in `docs/runbook.md`: restart, rotate `ENCRYPTION_KEY` (with a re-encrypt script), revoke a leaked Apollo key, pause all sending (global kill switch env `SENDING_DISABLED=true`).

## Acceptance checklist
- [ ] Cross-workspace access test passes for every route
- [ ] CSP doesn't break the app (check the browser console)
- [ ] Example data can't be sent, even by forcing the API
- [ ] Playwright smoke test is green in CI
- [ ] `docs/deploy.md` lets someone deploy from scratch, and a dry run on a fresh EC2 instance works
- [ ] `SENDING_DISABLED=true` stops all sends within one job cycle
- [ ] `PROGRESS.md` has a final "What's live / what's next" section
