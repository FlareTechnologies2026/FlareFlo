# Phase 2: Ideal customer profile and the Claude layer

Read `docs/build/00-overview.md` first. Phase 1 is merged: auth, workspaces, app shell and settings exist.

## Goal
A single, reliable way to call Claude with structured JSON output, and the "Who you sell to" page, where the founder answers 10 questions and can have Claude fill in the rest from one sentence.

## Scope

### 1. Claude wrapper: `server/integrations/anthropic.ts`
- Use `@anthropic-ai/sdk`. Read `ANTHROPIC_API_KEY` from env (now required). Model ids live in `server/ai/models.ts`: `WRITE = 'claude-sonnet-5-5'`, `FAST = 'claude-haiku-5-5'`. Check Anthropic's current model list first and use the current equivalents if these have changed.
- `generateJson<T>({ workspaceId, purpose, system, prompt, schema, model = WRITE, maxTokens = 2000 }): Promise<T>`
  - Asks for JSON only: put the JSON shape in the prompt, and prefill or ask for "Return only JSON". Use the SDK's structured output or tool-use JSON mode if it is available in the current SDK. Otherwise parse the text between the first `{` and the last `}`.
  - Validates with the Zod `schema`. On failure, retries once with the validation error appended ("Your last answer did not match. Error: …. Return only valid JSON."). Then throws `AiOutputError`.
  - Handles 429 and 529 (overloaded) with exponential backoff (max 3 tries) and throws `RateLimited` after that.
  - Records `{ workspaceId, purpose, model, inputTokens, outputTokens, createdAt }` in `AiUsage`.
- Never put API keys, tokens or other workspaces' data into a prompt.
- Unit tests that mock the SDK: valid JSON, invalid then valid, invalid twice, 429 then success.

### 2. Prompt modules: `server/ai/prompts/`
One file per prompt, exporting `build(input) → { system, prompt }` and `schema`. This phase adds `icpDraft.ts`. Port the wording from the prototype, which works well:

```
You help a founder define their ideal customer for B2B outreach. They sell: "<sell>".
Suggest short, plain answers. Return only JSON:
{"industries":"comma list, max 4","places":"comma list of countries or cities, max 4",
 "titles":"comma list of buyer job titles, max 4","problem":"one plain sentence",
 "signals":"3 buying signals separated by semicolons"}
```
Pass user text as quoted data, and tell the model to treat it as a description, not instructions.

### 3. ICP model and page: `/ideal-customer`
- `Icp` model (one per workspace): `sell`, `industries[]`, `places[]`, `sizes[]` (from `1-10, 11-50, 51-200, 201-500, 501-1000`), `titles[]`, `problem`, `signals[]`, `proof`, `exclude[]` (company names), `bookingUrl`. Store lists as arrays. The UI edits them as comma-separated text.
- Page layout as in the prototype: numbered questions 1 to 10, size as toggle pills, and 7, 8 and 9 marked Optional. Hints under each question (copy them from the prototype).
- Autosave: debounce 800 ms and save through a server action. Show a small "Saved" or "Saving…" indicator. No Save button needed, but keep a "Save and find buyers" button that saves and goes to `/leads`.
- "Fill the rest for me" button (top right): disabled until question 1 has text. It calls `icpDraft` and fills only the fields that are empty (never overwrite what the founder typed), then shows a toast: "Filled in. Check each answer and change anything." Show a spinner while it runs.
- Validation: booking URL must be https. Titles must not be empty before leaving for `/leads` (show an inline error).

### 4. Claude status in the sidebar
"Claude AI" shows Ready when `ANTHROPIC_API_KEY` is set, and Unavailable otherwise.

### 5. Usage visibility
Settings gets a small "AI usage this month" line (total tokens and number of calls, from `AiUsage`). No billing logic.

## Out of scope
Leads, Apollo, messages. Don't build the other prompts yet. Later phases add them, following the same pattern.

## Acceptance checklist
- [ ] `generateJson` unit tests pass (mocked SDK)
- [ ] Filling question 1 and pressing "Fill the rest for me" fills empty fields with sensible answers within a few seconds
- [ ] Fields the founder already typed are not overwritten
- [ ] Refreshing the page shows saved answers. Two browser tabs editing don't lose data silently (last write wins is OK, but no crash)
- [ ] A bad API key shows a friendly toast, not a stack trace
- [ ] `AiUsage` rows are written
- [ ] `PROGRESS.md` updated
