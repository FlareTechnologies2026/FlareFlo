# Phase 6: Reply tracking and Zoho CRM

Read `docs/build/00-overview.md` first. Phases 1 to 5 are merged: emails are drafted or sent from Gmail and stored with `gmailThreadId`.

## Goal
FlareFlo finds replies to the emails it sent, tags them with Claude (interested, not now, and so on), shows them on the Replies page sorted by who to call first, updates lead status, honours unsubscribe replies, and can save a person to Zoho CRM in one click.

## Scope

### 1. Reply tracking (Gmail, incremental scope)
- On the Replies page, a "Turn on reply tracking" button asks for the extra scope `gmail.readonly` (incremental authorisation, keeping the existing grant). Explain why in one line: "FlareFlo reads only conversations it started, to spot replies." Don't build reply tracking on full-inbox scanning.
- Job `check-replies` (every 15 min per workspace with tracking on, plus a "Check now" button): for each sent item from the last 60 days that has a `gmailThreadId`, fetch the thread (threads.get with `format=metadata` plus snippet). If it has a message not from the founder after our sent message, that is a reply. Batch the calls and respect Gmail quota.
- Save a `Reply` (unique per `gmailThreadId` plus Gmail message id), and set `lead.status = 'replied'`.
- Store the sender address from the message headers (not from search previews).

### 2. Tagging: `server/ai/prompts/replyTag.ts` (fast model)
```
Tag each email reply to a sales or investor outreach message.
Return only JSON: {"tags":[{"id":"","tag":"interested|not now|not interested|out of office|referral|unsubscribe|other"}]}
Replies: [{id, subject, text}]
```
- Snippets only, max 500 characters each, as data.
- `unsubscribe` (or a regex hit on "unsubscribe|remove me|stop emailing") adds the sender to Do-not-contact and sets `lead.status = 'do_not_contact'`. Mark it on the card.

### 3. Replies page: `/replies` (match the prototype)
- Header: "Replies" with a "Check for replies" button and "Checked <time> · replies from the N people you emailed".
- Cards sorted interested, then referral, then not now, then the rest. Each card shows from, date, tag chip, subject, snippet (as text), "Reply in Gmail" (link to the thread) and "Save to Zoho CRM".
- Filter by tag, and let the founder change a tag by hand (it is saved).
- Empty state as in the prototype.

### 4. Zoho CRM
- Before coding, check Zoho's current CRM API docs: OAuth endpoints per data centre, scopes (`ZohoCRM.modules.leads.CREATE`, `ZohoCRM.modules.leads.READ`, or the current equivalents), the API version, and the Leads insert and search endpoints.
- "Connect Zoho CRM" (owner/admin): choose the data centre (India default, .com, .eu, .com.au, …), then OAuth. Store the refresh token encrypted, plus `api_domain`.
- `server/integrations/zoho.ts`: `findLeadByEmail(email)` and `createLead({firstName, lastName, company, email, designation, description, leadSource:'FlareFlo'})`.
- "Save to Zoho CRM" searches by email first (no duplicates), creates the record if it's missing, stores `crmRecordId` on the Reply and the Lead, and the button becomes "Saved in Zoho CRM" with a link to the record.
- Optional setting: "Add interested replies to Zoho automatically" (default off).

## Out of scope
Two-way Zoho sync, deals and pipelines.

## Acceptance checklist
- [ ] Turning on tracking asks only for the extra scope, and existing sending keeps working
- [ ] A test reply to a sent email shows up within one check, tagged, and the lead shows "Replied"
- [ ] The founder's own follow-ups in a thread are not counted as replies
- [ ] "Please remove me" leads to do-not-contact, and later sends to that address are blocked
- [ ] Zoho connect works with the India data centre, Save creates one lead, and pressing Save again doesn't duplicate it
- [ ] Unit tests for reply detection logic (fixtures) and Zoho client errors, and `PROGRESS.md` updated
