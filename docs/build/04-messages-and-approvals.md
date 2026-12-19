# Phase 4: Message writing and the approval queue (no sending yet)

Read `docs/build/00-overview.md` first. Phases 1 to 3 are merged: leads exist and are scored, Agenda runs in the worker, and `generateJson` exists.

## Goal
The founder selects leads, Claude writes a LinkedIn note and an email for each, and the messages land in the Approve page. There the founder edits, finds emails (Apollo credit, with confirmation), skips, and approves. Approval in this phase only records the decision (`approved` state). Phase 5 plugs in Gmail. Review modes work, and are designed so Phase 5 only has to add the "deliver" step.

## Scope

### 1. Message writing prompt: `server/ai/prompts/customerMessage.ts`
Port from the prototype, which is proven wording:
```
You write outreach for <senderName>, whose company: <icp.sell>
Problem they solve: <icp.problem>. Proof (use only if it fits; if "none", never mention results): <icp.proof or 'none'>.
Booking link: <bookingUrl>.
For each lead write:
- note: a LinkedIn connection note. Warm, specific to the person, no pitch, no links, under 260 characters.
- subject: an email subject, max 6 words.
- body: a plain-text email under 110 words. Line 1: something specific about their company or role, using only
  the facts given (never invent numbers, news or events). Then the problem as it applies to them. Then exactly
  "I thought it's best to be direct." Then "I genuinely think we can help with <their problem>, and I already have
  a plan." Then ask for a 20-minute call at the booking link. Sign off with "<first name of sender>".
Plain words, short sentences, no buzzwords, no emojis.
Leads: [{id,name,title,company,location,why_they_fit}]
Return only JSON: {"messages":[{"id":"","note":"","subject":"","body":""}]}
```
- Batches of 8. Each batch is saved as it completes, so a failure in batch 3 keeps batches 1 and 2.
- Post-check every output: trim the note to 300 characters max (warn if over), strip any links from the note, make sure the booking link is in the body, and drop lines with emojis.
- Store the template as workspace-editable "voice" settings later (add to BACKLOG, don't build it).

### 2. Queue service: `server/services/queue.ts`
- `writeMessages(workspaceId, leadIds)` schedules the `write-messages` job, which creates one `QueueItem{status:'waiting'}` per lead and sets `lead.status = 'queued'`. Skip leads already queued.
- `approve(workspaceId, userId, itemId)`, `approveMany(...)`, `skip(...)` and `updateDraft(...)` (subject, body, note, to). Every state change is an atomic `findOneAndUpdate` filtered on the expected current status.
- In this phase approve sets `status: 'approved_pending_delivery'` for items with an email, or `approved_linkedin` for items without one (customers only). Investor items without an email cannot be approved (enforce on the server). Phase 5 turns `approved_pending_delivery` into a Gmail job.
- `AuditLog` entries for approve, skip, bulk approve and mode change.
- Approval counter per workspace per kind (`customer`, `investor`), counting real approvals since the review mode was last changed. Used by "first 10" mode.

### 3. Review modes (owner/admin only to change; enforce on the server)
- `review`: every message is approved one by one, or by selecting several and pressing "Approve selected" (with a confirm dialog).
- `first10`: until 10 messages of that kind are approved by hand, a banner reads "Approve N more by hand. After that you can handle the rest in one go." After 10, it reads "You've approved 10. Handle the other N with an email in one go." with a button that confirms and then approves all waiting items that have an email.
- `auto` ("Skip review"): after a writing job finishes, the founder sees one confirmation: "Skip review is on. Save N drafts / send N now?" On yes, every new item with an email is approved. Items without an email wait for their LinkedIn note. Store who confirmed.
- Customers and investors have separate modes. Default for investors is `review`, with the hint "We recommend reviewing every investor email."

### 4. Find email (enrichment)
- On a card with no email: "Find their email (1 Apollo credit)" opens a confirm dialog ("This uses 1 Apollo credit. No charge if Apollo can't find it."). It then calls `matchPerson` and saves the email to both the queue item and the lead (or the investor lead). Record credit usage in an `ApolloUsage` log.
- Or type an address (validate the format).

### 5. Approve page: `/approvals` (match the prototype)
- Tabs: "Customers · N" and "Investors · N" (waiting counts).
- The review-mode card with the 3-way segmented control.
- Message cards: checkbox (admins), initials avatar, name, title and company, fit chip and kind chip, "Why: …".
  - LinkedIn note textarea with a live `n/300` counter (red over 300), a Copy note button (clipboard, with a select-text fallback) and an "Open their LinkedIn" link.
  - Email: subject input, body textarea, and the "to" address or the Find email row.
  - Actions: Skip, and Approve. The label depends on settings and state: "Approve and save to Gmail", "Approve and send", "Approve (LinkedIn only)", or a disabled "Add an email to approve" for investors.
- Edits autosave (debounced) with the same saving indicator as Phase 2.
- "Show done (N)" toggles a list of handled items with their status chips.
- The sidebar "Approve" item shows a red badge with the total waiting count.
- On `/leads`, the "Write messages for N selected" button is now enabled. Once the job finishes, go to `/approvals` on the Customers tab.

## Out of scope
Actually creating Gmail drafts or sending. Investor message generation (Phase 7 reuses this queue).

## Acceptance checklist
- [ ] Selecting 20 leads writes 20 cards. Killing the worker mid-way and restarting finishes the rest without duplicates
- [ ] Notes are always 300 characters or fewer and contain no links, and bodies contain the booking link
- [ ] Double-clicking Approve creates one approval (test it)
- [ ] A member cannot change review modes or bulk-approve (403 from the server)
- [ ] "first10" banner logic follows the counter for each kind separately
- [ ] Find email asks first, and a no-email result shows a friendly message and spends no credit (as far as Apollo reports)
- [ ] Unit tests for queue state transitions, and `PROGRESS.md` updated
