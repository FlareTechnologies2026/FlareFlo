# Phase 8: Meet founders (the founders' club)

Read `docs/build/00-overview.md` first. Phases 1 to 7 are merged.

## Goal
A private founders' club across **all** FlareFlo workspaces. Founders create a profile card. Each business category in each city has exactly one seat, enforced by the database. Members browse other founders and ask for a 1:1 with a short note that only the two of them can see. The recipient gets an email notice.

## Design decisions (already made)
- The club spans workspaces: a founder on workspace A can meet a founder on workspace B. So these collections are global and keyed by `userId`, not `workspaceId`. Access rules must be explicit.
- **Seats are enforced by a unique index**, not by checking in the UI. The prototype only checked in the browser, so two people could claim the same seat at once.
- Intro notes are **private** to sender and recipient. The prototype let every member read every request.

## Scope

### 1. Models
- `FounderProfile{userId (unique), name, company, city, category, offer, ask, bookingUrl, linkedinUrl?, visible: boolean, createdAt, updatedAt}`
- `SeatClaim{seatKey (unique), userId (unique), category, city, claimedAt}`. `seatKey = normalise(category) + '|' + normalise(city)`, where `normalise` lowercases, trims, collapses spaces, and strips punctuation and simple plurals ("agencies" becomes "agency").
- `IntroRequest{fromUserId, toUserId, note (≤400), status: 'pending'|'accepted'|'declined', createdAt, respondedAt}`, with a unique index on pending `{fromUserId, toUserId}` so there's only one open request per pair.

### 2. Seat logic (`server/services/network.ts`)
- Joining or changing category or city tries to insert a `SeatClaim` in a transaction with the profile update. On a duplicate key error: "The '<category>' seat in <city> is taken. Pick a more specific category." Offer 3 Claude-suggested, more specific categories (prompt `seatAlternatives.ts`, fast model, using the founder's company description).
- Changing category releases the old seat in the same transaction.
- Leaving the club deletes the profile and frees the seat.
- Admin tool (env `FLARE_ADMIN_EMAILS`): list seats, and free a seat by hand (logged).

### 3. Intro requests
- "Ask for a 1:1" (only for founders who hold a seat) opens a dialog with a prefilled note: "Hi <first name>, I'd love 20 minutes to swap notes on <category>." Rate limit: 10 requests a day per founder.
- The recipient gets an email through Amazon SES (from `FlareFlo <club@flaretechnologies.in>`): "<Name> from <company> would like a 1:1. Note: … Reply in FlareFlo: <link>". Add `SES_FROM` to env. Use the existing SES setup and its configuration set.
- The recipient sees "1:1 requests for you" with Accept (shows the requester's booking link and LinkedIn) or Decline (silent to the requester, so it just stays pending for them, then expires after 30 days).
- Only sender and recipient can read a request (server checks plus a test).

### 4. Page: `/network` (match the prototype)
- Left: "Join the club" or "Your founder card" form, with seat status ("You hold the <category> seat in <city>").
- Right: incoming requests card, then "Founders in the club" (cards with initials, name, company, category and city, "Helps with" and "Looking for", and an "Ask for a 1:1" button). Filters for city and category, and search.
- Empty state: "Nobody else has joined yet. Invite founders you know." with a copyable invite link to sign up.

### 5. Privacy
- Profiles are visible only to signed-in club members. A "Hide my card" toggle sets `visible:false`, which keeps the seat but removes the card from the list.
- Never expose email addresses between founders. Contact happens through booking links and the accepted-intro flow.

## Acceptance checklist
- [ ] Two founders claiming the same seat at the same moment: exactly one succeeds (test with parallel inserts)
- [ ] Category normalisation unit tests ("B2B Marketing Agencies" equals "b2b marketing agency")
- [ ] A third user cannot read an intro request between two others (API test)
- [ ] Recipient gets the SES email, and Accept reveals the booking link
- [ ] Leaving frees the seat, so someone else can claim it
- [ ] `PROGRESS.md` updated (SES sender, admin emails)
