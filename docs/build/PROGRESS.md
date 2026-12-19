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

## Phase 3: Apollo leads and scoring

**Built:** Apollo connection in Settings, the Apollo client, lead search, scoring in the background worker, the Find buyers page, adding people by hand.

**Apollo API, checked against docs.apollo.io on 19 December 2026**

| | Confirmed | Different from the brief |
|---|---|---|
| Search | `POST https://api.apollo.io/api/v1/mixed_people/api_search`, 0 credits, up to 100 per page and 500 pages | Parameters go in the query string. **Last names are hidden** (`last_name_obfuscated`, such as "Hu***n"). **There is no city, country, LinkedIn link or company website**, only flags such as `has_email`. |
| Filters | `person_titles[]`, `person_locations[]`, `organization_num_employees_ranges[]` (`"11,50"`), `page`, `per_page` | `q_organization_keyword_tags[]` is **no longer in the docs**. The documented `organization_industries[]` needs Apollo's exact industry names. |
| Find one person | `POST /api/v1/people/match` by `id`, or by name with company or domain. `reveal_personal_emails` is off unless asked for. | 1 credit for an email **or for profile details**. So a person found without an email can still cost a credit. Nothing found costs nothing. Phone numbers cost 8 more; we never ask for them. |
| Key | `x-api-key` header. 401 means a bad key, 403 means the key or plan can't use that call. | There is a health call (`/auth/health`), but it doesn't show whether the key may search. |
| Limits | Per minute, hour and day, by plan. 429 with `retry-after`. | The docs give no status for "out of credits", so we also look for it in the message. |

**Decisions**
- **Names show as "Tim H."** until the email is found, because that is all Apollo gives us. Location stays empty until then too. Claude is told that an empty field means "we don't know".
- **Duplicates** are matched on `apolloId`, or first name, last initial and company. The last initial is needed because "Tim Hunt" added by hand is "Tim H." in Apollo. In rare cases this drops a second Tim H. at the same company.
- **Industries** are still sent as `q_organization_keyword_tags[]`, which the prototype used. If Apollo ignores it, searches are a bit wider. Check this with a real key.
- **Connecting** tests the key with a one-person search, which is free and proves the key can search.
- **The next page** is stored on the Icp with a hash of the search filters. Changing a filter starts again at page 1. Changing another answer, such as "proof", does not. If a page has only people we know, the search looks up to 4 pages further.
- **The unique index on `apolloId`** uses a partial filter, not `sparse`. A sparse index on several fields would allow only one lead without an `apolloId`.
- **Agenda is version 6**, which keeps its MongoDB part in `@agendajs/mongo-backend`. Jobs live in the `agendaJobs` collection.
- **Restarts:** the worker hands its jobs back when it stops. If it is killed, another worker takes over after a minute. Finished batches are saved, so nobody is scored twice. A job is tried 3 times, then the leads show "Press Re-score".
- **Everyone on the team can search and score.** Only an owner or admin can connect Apollo.

**Env vars added:** `APOLLO_BASE_URL` (tests only).

**You now need `npm run worker` running** for scores to appear.

**Not tested yet:** the real Apollo API. Tests use a stand-in built from the docs.

## Phase 4: Messages and approvals

**Built:** message writing in the worker, the approval queue, three review modes, finding an email with Apollo, the Approve page, the waiting count in the menu. **Nothing is sent or saved to Gmail yet.** Approved emails wait as "Approved, waiting for Gmail".

**Decisions**
- **Booking link:** the one in Settings wins, then the ideal-customer answer. Without either, writing doesn't start, because every email must include it.
- **What Claude writes is checked in code** (`tidy` in `customerMessage.ts`): links are removed from the note, the note is cut to 300 characters, lines with emojis go, and a missing booking link is added before the sign-off. A bare name such as "Acme.io" stays in a note, because it is often the company's name.
- **Claude gets first names only**, because Apollo hides last names until the email is found.
- **No double messages:** a lead is claimed by one writing job, and unique indexes allow one message per person per job and one waiting message per person.
- **Credits:** Apollo can charge 1 credit for a person it knows but has no email for. So the question says "No charge if Apollo can't find anything about them", which is a little different from the brief. `ApolloUsage` records what Apollo's price list says each lookup costs. Two clicks on "Find email" ask Apollo once.
- **LinkedIn link:** Apollo gives it only with the email lookup. Until then the card links to a LinkedIn search for the person.
- **Members can approve one message at a time.** The brief only limits bulk approval and review modes to owners and admins. This matters more once approving sends email, so decide before Phase 5.
- **The "first 10" count** includes every approval since the mode last changed, also ones approved with "Approve selected". Picking the mode you already have doesn't reset it.
- **Approving the rest** sends along the number the user said yes to. If more messages arrived meanwhile, nothing is approved and the page asks again.
- **Skipping** puts the person back to "New", so you can write to them again.
- **Do-not-contact** is already checked when typing, finding and approving an address.

**Env vars:** none new.

**Not tested yet:** the real Claude and Apollo APIs. Read a few real messages before relying on the tone.
