# Progress

## Setup on a new machine

1. Install Node 22, then run `npm install`.
2. `cp .env.example .env.local`, then fill it in:
   - **`MONGODB_URI`**: in Atlas, create a database user, allow your IP address, and copy the connection string. Put the database name `flareflo` before the `?`. Without a name, MongoDB uses a database called `test`.
   - **`AUTH_SECRET`** and **`ENCRYPTION_KEY`**: run `openssl rand -base64 32` once for each. Don't reuse the same value.
   - **`AUTH_GOOGLE_ID`** and **`AUTH_GOOGLE_SECRET`**: in Google Cloud Console, set up the OAuth consent screen, then go to Credentials > Create credentials > OAuth client ID > Web application. Add the redirect URI `http://localhost:3000/api/auth/callback/google`. While the app is in "Testing", add each person's Google address as a test user.
   - **`APP_URL`**: `http://localhost:3000`
3. `npm run dev`, and `npm run worker` in a second terminal.

Tests need no setup. They download and run a throwaway MongoDB. For browser tests, run `npx playwright install chromium` once, then `npm run test:e2e`.

## Phase 1: Foundation

**Built:** Google sign-in, workspaces, roles, invites, app shell with all eight sections, Settings, first Home page, encryption helper, worker skeleton, CI.

**Decisions**
- **Look:** the prototype uses blue and pastel colours with Bricolage Grotesque and Figtree. The build docs say white, black, red `#e4002b` and Archivo. We followed the docs for colour and font, and the prototype for layout and wording. All colours are variables in `src/app/globals.css`.
- **MongoDB driver:** `@auth/mongodb-adapter` asks for driver v6, which has critical security advisories (one affects `mongodb+srv` addresses, which Atlas uses). `package.json` overrides it to v7.9, the version Mongoose uses. `tests/workspaces.test.ts` covers the adapter calls we rely on. Remove the override once the adapter supports v7.
- **Google tokens from sign-in are not stored.** Nothing needs them, and Auth.js would save them unencrypted.
- **Workspaces are created on the first visit to the app**, not inside the sign-in step. So someone who joins through an invite doesn't also get an empty workspace.
- **Invites** work once, for 7 days, and only for the invited email address. The database keeps a hash of the token, so the link is shown once.
- **Owner:** each workspace has one. The owner can't be removed or given another role.
- **Server actions return `{ ok, status, message }`** (`src/server/action-result.ts`). A member calling an admin action gets `status: 403` in that result. The HTTP status itself is 200, which is how Next.js server actions work.
- **Env** is checked when the web server and worker start, not during `next build`, so builds and CI need no secrets.

**Env vars added:** `MONGODB_URI`, `AUTH_SECRET`, `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `ENCRYPTION_KEY`, `APP_URL`, `ANTHROPIC_API_KEY` (optional).

**Not tested yet**
- A real Google sign-in and a real Atlas database. Browser tests create the session directly and check the request sent to Google.
- The worker's clean exit on SIGTERM. Windows can't send that signal, so check it on Linux.

## Phase 2: Ideal customer and the Claude layer

**Built:** `generateJson` (the only way the app calls Claude), the `icpDraft` prompt, the "Who you sell to" page with autosave and "Fill the rest for me", Claude's status in the sidebar, and AI usage in Settings.

**Decisions**
- **Models:** `claude-sonnet-5-5` for writing and `claude-haiku-5-5` for tagging, both current when this was built.
- **JSON:** uses the API's structured outputs, then checks the answer with Zod. These models reject prefilled answers, so that option in the brief was not used.
- **`maxTokens` defaults to 8,000, not 2,000.** Sonnet 5.5 thinks before it answers, and that counts towards the limit, so 2,000 could cut answers off. It is a ceiling; you pay only for tokens used. Effort is set to `low` to keep replies quick.
- **Retries on 429 and 529** use the SDK's own backoff (3 tries in total), which also follows the API's `retry-after`.
- **`ANTHROPIC_API_KEY` is still optional at startup.** The brief calls it required but also asks for an "Unavailable" status, which could never show if the app refused to start. Calls without a key fail with a plain message.
- **Autosave sends only the answers that changed**, so two open tabs don't overwrite each other's other answers.
- **A booking link is saved only once it is a valid `https://` link.**

**Env vars:** none new. Set `ANTHROPIC_API_KEY` to use Claude.

**Not tested yet:** the real Claude API. Tests use the real SDK against a stand-in server, so check the quality and speed of "Fill the rest for me" with a real key.
