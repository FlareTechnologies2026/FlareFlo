# Phase 3: Apollo connection, lead search and scoring

Read `docs/build/00-overview.md` first. Phases 1 and 2 are merged: auth, workspaces, the ICP page, and `generateJson` for Claude.

## Goal
The founder connects Apollo with an API key, presses "Find buyers now", and gets matching people saved as leads, scored hot, warm or cold by Claude with a one-line reason, in a selectable table.

## Before coding
Open Apollo's current API documentation and confirm:
- the people search endpoint (expected `POST /api/v1/mixed_people/api_search`), its parameters (`person_titles[]`, `person_locations[]`, `organization_num_employees_ranges[]` as `"11,50"`, `q_organization_keyword_tags[]`, `page`, `per_page`), the response shape, and that it uses no credits
- the enrichment endpoint (expected `POST /api/v1/people/match`, by `id` or name plus domain), its credit cost, and the `reveal_personal_emails` flag
- auth (expected `X-Api-Key` header) and rate limits

Write what you confirmed (and any differences) into `PROGRESS.md` before you build.

## Scope

### 1. Connect Apollo (Settings, then "Connected tools")
- An owner/admin pastes an Apollo API key. Test it with a cheap call (a health or "me" endpoint if there is one, or a search with `per_page: 1`). Save it encrypted in `Integration{provider:'apollo'}` with `status: 'connected'`.
- Show "Connected" with a Disconnect button. A 401 from Apollo later sets status `needs_reauth` and the sidebar dot turns red ("Reconnect").

### 2. Apollo client: `server/integrations/apollo.ts`
- `searchPeople(workspaceId, filters, page)` and `matchPerson(workspaceId, {apolloId} | {name, domain, organizationName})`.
- Map the raw person to our `Lead` shape (`personFrom` in the prototype is a good reference). Treat placeholder emails like `email_not_unlocked@domain.com` as no email.
- Map errors to typed errors (`NotConnected`, `NeedsReauth`, `RateLimited`, `QuotaExceeded`, `ProviderError`).
- Unit tests with recorded fixture JSON (create fixtures by hand from the docs; never commit real people's data).

### 3. Lead search: `server/services/leads.ts`
- `findBuyers(workspaceId)`: build filters from the ICP and call `searchPeople` (25 per page). Remember the next page per ICP version (store `searchCursor` on the Icp, reset when the ICP changes) so "Find more buyers" fetches new people.
- Drop people whose company matches any `exclude` entry (case-insensitive contains), and anyone already in the workspace (same `apolloId`, or same name plus company). Also drop anyone whose email or domain is on the workspace's do-not-contact list (field ready now, filled in Phase 6).
- Insert new `Lead{kind:'customer', status:'new'}` docs, then queue scoring.
- Cap stored customer leads at 2,000 per workspace for now. Show a friendly message when it's hit.

### 4. Scoring: `server/ai/prompts/leadScore.ts`
Port from the prototype:
```
Score B2B leads for fit with this ideal customer. Use only the data given; never invent facts.
Ideal customer: sells "<sell>"; industries …; places …; company sizes …; buyer titles …; buying signals: ….
Leads: [{id,title,company,location}]
Return only JSON: {"scores":[{"id":"","score":"hot|warm|cold","why":"one plain sentence, max 16 words"}]}
```
- Batch 25 leads per call. Ignore ids not in the batch, and default an unknown score to `warm`.
- Run scoring as a background job so the HTTP request returns fast. Install Agenda now: `server/jobs/agenda.ts` (shared instance on the Mongo connection), `worker.ts` registers jobs, and the web process only schedules them (`agenda.now('score-leads', {workspaceId, leadIds})`). The UI polls the leads list every 3 s while any lead has `score: null`, or uses a simple server-sent events route if that's cleaner.
- "Re-score" button re-scores all unscored or selected leads.

### 5. Leads page: `/leads` (match the prototype)
- Header: "Find buyers" with a "Find buyers now" button, which becomes "Find more buyers" once leads exist.
- A "Searching for:" chip row built from the ICP (titles, places, sizes) with a "Change" link to `/ideal-customer`.
- Empty state card when there are no leads.
- A table with a checkbox, Person (name and title), Company (name and location), Fit chip, "Why they fit", and Status. Sort hot, then warm, then cold, then unscored. Use server-side pagination at 50 per page.
- Toolbar: "N people · M selected", "Select hot and warm" (only status `new`), Re-score, and "Write messages for N selected" (disabled, with a tooltip "Arrives in Phase 4").
- Filters: fit (all, hot, warm, cold) and status. Text search on name or company.
- Note under the table: "Search uses your Apollo account. Finding someone's email costs 1 Apollo credit, and FlareFlo always asks first."
- Add a lead by hand (name, title, company, LinkedIn URL, email optional) for people found elsewhere.

## Out of scope
Enrichment (revealing emails) is built in Phase 4 with the approval cards. No message writing.

## Acceptance checklist
- [ ] Bad Apollo key is rejected on connect, and a good key shows Connected
- [ ] "Find buyers now" adds up to 25 new leads, and "Find more buyers" adds different people
- [ ] Excluded companies and duplicates never appear
- [ ] Leads get scored in the background within about 30 s, and the page updates without a manual refresh
- [ ] The worker can be restarted mid-scoring without losing jobs
- [ ] Every query is scoped by workspace: a test proves user A can't read user B's leads
- [ ] Apollo client unit tests pass, and `PROGRESS.md` records the confirmed endpoints
