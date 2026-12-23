# Progress

## Setup on a new machine

1. Install Node 22, then run `npm install`.
2. `cp .env.example .env.local`, then fill it in:
   - **`MONGODB_URI`**: in Atlas, create a database user, allow your IP address, and copy the connection string. Put the database name `flareflo` before the `?`. Without a name, MongoDB uses a database called `test`.
   - **`AUTH_SECRET`** and **`ENCRYPTION_KEY`**: run `openssl rand -base64 32` once for each. Don't reuse the same value.
   - **`AUTH_GOOGLE_ID`** and **`AUTH_GOOGLE_SECRET`**: in Google Cloud Console, set up the OAuth consent screen, then go to Credentials > Create credentials > OAuth client ID > Web application. Add the redirect URIs `http://localhost:3000/api/auth/callback/google` (sign-in) and `http://localhost:3000/api/integrations/gmail/callback` (connecting Gmail). Phase 5 lists the Gmail steps. While the app is in "Testing", add each person's Google address as a test user.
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
- **Only owners and admins can approve**, one message or many. The founder decided this after Phase 4, because approving will send email. Members can still write, edit, find emails and skip.
- **The "first 10" count** includes every approval since the mode last changed, also ones approved with "Approve selected". Picking the mode you already have doesn't reset it.
- **Approving the rest** sends along the number the user said yes to. If more messages arrived meanwhile, nothing is approved and the page asks again.
- **Skipping** puts the person back to "New", so you can write to them again.
- **Do-not-contact** is already checked when typing, finding and approving an address.

**Env vars:** none new.

**Not tested yet:** the real Claude and Apollo APIs. Read a few real messages before relying on the tone.

## Phase 5: Gmail drafts and sending

**Built:** connecting Gmail, the Gmail client, delivery in the worker, the daily limit, spacing and pause, retry, the do-not-contact list, and the delivery status on the Approve page.

**Google Cloud setup**
1. APIs & Services > Library: turn on the **Gmail API**.
2. Credentials > your OAuth client: add the redirect URI `<APP_URL>/api/integrations/gmail/callback`, next to the sign-in one.
3. OAuth consent screen > Data access: add the scope `https://www.googleapis.com/auth/gmail.compose`.
4. OAuth consent screen > Audience: add every Gmail address that will connect as a test user.

**Google's docs, checked on 19 December 2026**

| | Confirmed | Different from the overview |
|---|---|---|
| Scope | `gmail.compose` covers drafts, sending and reading your own address | It is listed as **restricted**, not sensitive. So Google's verification and security assessment are needed before launch even without reply tracking. `gmail.send` is only sensitive, but can't make drafts. |
| Test mode | Up to your test list | Google ends the access **after 7 days**, so testers reconnect every week. |
| Errors | 429, and 403 with a rate-limit reason, mean slow down. 5xx can be tried again. | |

**Decisions**
- **One timer job, not one job per email.** `deliver-messages` runs every 3 seconds and reads what is due from the database. Pausing, the daily limit and a killed worker then need nothing special, and no job can get lost.
- **Never twice wins over retrying.** The brief says to retry 5xx errors. For sends we retry only when Gmail surely did nothing (429, 503, or no connection). After a 500, 502, 504 or a lost connection the email may have gone out, so it shows as failed with "check Gmail before you try again". The same goes for an email a worker was sending when it was killed. Drafts are retried after any 5xx.
- **Lost access puts messages on hold** instead of marking each one as failed. They wait, nothing is retried, and after reconnecting the founder presses one button to deliver them. The same button covers messages approved before Gmail was connected, also in Phase 4.
- **What the button said is what happens.** Draft or send is fixed when you approve. If someone changes the setting while your page is open, approving is refused and the page asks you to look again.
- **Whose mailbox:** one mailbox sends for the workspace, because every message is signed with the same name. It is the owner's, or the first one connected, until an admin picks another in Settings. Only owners and admins can connect one. Anyone can disconnect their own. Removing someone from the team disconnects theirs.
- **The daily limit** counts sends in the last 24 hours, including ones we aren't sure about. Drafts don't count and go out at once.
- **Do-not-contact** moved from a field on Workspace to its own collection. A pasted line with an email address blocks only that address, not the company next to it.
- **nodemailer is version 10**, which builds the emails. Auth.js asks for version 8, which has known security holes. `package.json` overrides it. Auth.js uses nodemailer only for email sign-in links, which we don't have.

**Env vars added:** `GOOGLE_BASE_URL` (tests only).

**Not tested yet:** the real Gmail API. Tests use a stand-in built from Google's docs. Connect your own Gmail, approve one message as a draft, and check To, Subject and text before you turn on sending.

## Phase 6: Replies and Zoho

**Built:** reply tracking, tags, the Replies page, connecting Zoho CRM, saving people there, and the automatic option.

**Google Cloud setup:** OAuth consent screen > Data access: add `https://www.googleapis.com/auth/gmail.readonly`. It is restricted, like `gmail.compose`.

**Zoho setup**
1. In the Zoho API console (`api-console.zoho.in`), add a **Server-based Application**.
2. Set the redirect URI to `<APP_URL>/api/integrations/zoho/callback`.
3. Put the client id and secret in `ZOHO_CLIENT_ID` and `ZOHO_CLIENT_SECRET`.
4. To let customers outside India connect, turn on the other data centres in the app's settings, and use the same secret for all of them.

**Docs, checked on 19 December 2026**
- **Gmail:** reading a conversation costs 40 units, and a person has 6,000 a minute. A check reads at most 600 conversations, slowly after the first 60.
- **Zoho:** we use CRM API v8. Searching needs the extra scope `ZohoSearch.securesearch.READ`. Zoho can answer 200 with an error inside. New leads show up in its search only after a while, so we also remember who we saved.
- **Not documented by Zoho:** the web address of a record. We use `https://crm.zoho.in/crm/tab/Leads/<id>`. Check this link with a real account.

**Decisions**
- **Reading permission.** Google has no smaller permission for this, so the page says that Google will ask to read email. The code only opens conversations that FlareFlo started, and stores at most 500 characters of each reply.
- **Drafts count too.** Drafts are the default, so we also watch those conversations. When the founder sends the draft from Gmail, the message changes to sent and the lead to contacted.
- **How often.** Every 15 minutes for emails of the last 3 days, every 2 hours up to 14 days, and twice a day up to 60 days. "Check for replies" looks at everything.
- **Their words only.** We cut off our own quoted email before tagging. Otherwise a footer with "unsubscribe" would block people who say yes.
- **Asking to stop** blocks both the address that answered and the one we wrote to. Taking an address off the list in Settings makes the lead "replied" again.
- **Not counted as replies:** bounces, spam, drafts and the founder's own messages.
- **Zoho never gets a double.** We search by email first, use the record Zoho names as a duplicate, and block double clicks. Zoho automations are not started, so Zoho can't email people by itself.
- **Who can do what.** Owners and admins connect Zoho and turn on tracking. Everyone on the team can check, tag and save to Zoho.
- **A colleague who answers** is saved in Zoho as themselves, not under the name of the person we wrote to.

**Env vars added:** `ZOHO_CLIENT_ID`, `ZOHO_CLIENT_SECRET`, `ZOHO_BASE_URL` (tests only).

**Not tested yet:** real Gmail replies, real Zoho (India) and real tagging by Claude. Tests use stand-ins built from the docs.

## Phase 7: Raise money

**Built:** the raise answers, deck upload and feedback with every version kept, investor search in Apollo, fit with a reason, investor emails, and the Raise money page. Investor emails use the same Approve and send page, Gmail delivery and reply tracking as customer emails.

**S3 setup**
1. Create a bucket in the region of the server, such as `ap-south-1`. Keep **Block all public access** on, ACLs off, and default encryption (SSE-S3) on.
2. Put its name in `S3_BUCKET` and the region in `AWS_REGION`.
3. Give the EC2 instance role this policy. There are no AWS keys in the app.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::BUCKET_NAME/workspaces/*"
    }
  ]
}
```

To upload decks on your own computer, sign in with the AWS CLI (`aws login` or `aws sso login`) and use a separate test bucket.

**Decisions**
- **Investors are searched where they are.** The search takes "Where should investors be?" and never "based in". A test guards this.
- **Decks have no web address.** They are downloaded through `/api/decks/<id>`, which checks the workspace. There are no signed links to leak.
- **Uploads go through the server**, so we can check the size, the first bytes and the text before anything is stored. An image-only PDF is refused and not kept.
- **No booking link needed** for investor emails: they offer to send the deck. Any link Claude adds is removed.
- **An unclear rating becomes "maybe"**, never "strong".
- **Decks are never sent by FlareFlo.** The page says so.

**Env vars added:** `S3_BUCKET`, `AWS_REGION`, `S3_BASE_URL` (tests only).

**Not tested yet:** a real S3 bucket, real investor results from Apollo, and real deck feedback from Claude. Tests use stand-ins.

## Phase 8: Meet founders

**Built:** founder cards, one seat per category and city, the member list with filters and search, 1:1 requests with an email notice, hiding a card, leaving the club, and an admin page (`/admin`) to free a seat.

**Setup**
- **Email:** in Amazon SES, in the same region as `AWS_REGION`, verify `flaretechnologies.in` (or the address `club@flaretechnologies.in`) and leave the sandbox. Put the sender in `SES_FROM` and the existing configuration set in `SES_CONFIGURATION_SET`. Add this to the policy of the instance role, with your account id: `{"Effect": "Allow", "Action": "ses:SendEmail", "Resource": ["arn:aws:ses:REGION:ACCOUNT_ID:identity/flaretechnologies.in", "arn:aws:ses:REGION:ACCOUNT_ID:configuration-set/NAME"]}`. If SES in this account still has an identity for the single address, allow that one too.
- **Admins:** put the emails of FlareFlo's own team in `FLARE_ADMIN_EMAILS`. Others get "not found" on `/admin`.
- **MongoDB must be a replica set**, because a seat and its card are saved in one transaction. Atlas always is one. On your own computer, start `mongod` with `--replSet rs0` and run `rs.initiate()` once.

**Decisions**
- **The database decides who gets a seat**, with a unique index. A test lets six founders claim one seat at the same moment.
- **Same seat, other spelling.** Capitals, accents, punctuation, "&" and simple plurals don't matter. "Bangalore" and "Bengaluru" are still two cities.
- **People outside the club** see how many founders have a seat, and nothing else.
- **Accepting shows both founders each other's links**, and the page says so before they agree. Otherwise the person who asked would never know.
- **Declining is silent.** The request looks open to the sender until it expires after 30 days, and they can't ask again before that.
- **10 requests a day**, counted in MongoDB, so restarts and leaving the club don't reset it.
- **Emails never show anyone's address.** The booking link and LinkedIn are not in the page's data either until both agree.
- **When an admin frees a seat**, the founder keeps their card, but it is out of the list until they claim a seat again.
- **Browser tests run side by side** on a developer's computer, so they take about 80 seconds.

**Env vars added:** `SES_FROM`, `SES_CONFIGURATION_SET`, `FLARE_ADMIN_EMAILS`, `SES_BASE_URL` (tests only).

**Not tested yet:** a real SES email.

## Phase 9: Hardening and deployment

**Built:** the home page with live numbers, the next step and a checklist, example data, "Export my data" and "Delete workspace", limits, security headers, structured logs, optional Sentry, `/api/health`, more on the admin page, the emergency stop, key rotation, the deploy workflows, `docs/deploy.md` (now [deploy/README.md](../../deploy/README.md)) and [runbook.md](../runbook.md).

**Security review: found and fixed**
- **Error texts could reach the log.** Messages from MongoDB and other services can hold email addresses. Now only the kind of error, its code and the place in the code are logged, and Sentry gets the same.
- **Two actions answered 409 and 200** for something in another workspace (find an email, remove from the do-not-contact list). Nothing was shown or changed. They answer 404 now.
- **A lead could get a link into an email.** Claude reads names and titles that others wrote. Every link except the founder's booking link is now removed from customer emails, as was already so for investor emails.
- **No limits** on sign-in, Claude, Apollo searches, deck uploads and exports. Now: 20 sign-ins per 15 minutes per address, 500 Claude calls, 60 searches, 20 decks and 10 exports per hour per workspace.
- **No security headers.** Now: a strict policy with a new code per page, HSTS, no framing, a short referrer.

**Reviewed, no change needed:** all prompts pass text from others as JSON and tell Claude not to follow instructions in it, all answers go through Zod, and nothing is shown as HTML. `npm audit --omit=dev` finds nothing. One low issue in a build tool (esbuild, in tsup) only affects its development server, which we don't use.

**Decisions**
- **`tests/access.test.ts` calls every action, route and page** as a stranger, signed out, and as a plain member, and compares the other workspace's data before and after. It fails when someone adds an action without a case.
- **Examples** can't be sent for three reasons: the approval refuses them, the worker refuses them even if the database says "approved", and the addresses don't exist. They disappear by themselves when the first real person is added.
- **`SENDING_DISABLED`** also stops drafts and club notices. It takes a restart, because programs read their settings when they start.
- **Deleting** also cancels waiting jobs, and cleans up once more after 10 minutes, for a job that was still running. People keep their account and their founders' club card.
- **Exports** list decks but don't hold the PDFs.
- **Google Fonts are not in the security policy.** The build downloads the font and FlareFlo serves it itself.
- **The sign-in limit needs Nginx**, which sets the address of the visitor. Without Nginx there is none.
- **The deploy key can do one thing:** run `flareflo-deploy`. A release that isn't healthy is taken back by itself.
- **Deploys are off** until the repository variable `DEPLOY_PRODUCTION` is `on`, so merging can't deploy by accident.

**Env vars added:** `SENDING_DISABLED`, `SENTRY_DSN`, `LOG_LEVEL`.

**Not tested yet**
- **EC2.** The release was built, installed without development packages and started on a Windows computer, and it became healthy. The deploy script ran on Ubuntu with stand-ins for PM2 and npm. Nginx, Certbot, PM2, the SSM script and the GitHub workflows have not run for real.
- Real Sentry.

## After phase 9: deployment like Flare CRM

**Changed:** FlareFlo now deploys the way Flare CRM really runs: Docker, Caddy, Amazon ECR and AWS Systems Manager (SSM). The deploy files of phase 9 used Nginx, PM2 and SSH, because the build docs described the CRM that way. They are gone, and so is the optional test copy of `develop`. The app itself works the same.

**Decisions**
- **One image, two programs.** `web` and `worker` run from the same image, so they are always the same version. GitHub builds it, and the server never builds anything.
- **Deploys are manual only.** Merging never deploys. The variable `DEPLOY_PRODUCTION` is not used any more.
- **No SSH port.** GitHub starts a deploy through SSM, and people open a shell with Session Manager.
- **The deploy files travel in the image.** Only `deploy/bootstrap.sh` is installed on the server by hand.
- **A version that isn't healthy is rolled back** to the last good one. Settings are not: a wrong setting has to be corrected.
- **The sign-in limit now needs Caddy**, which sets the address of the visitor.
- **SES can be in another region** than the server and S3, because it is approved in Sydney.

**Env vars added:** `SES_REGION` (optional; without it, SES uses `AWS_REGION`). `SITE_DOMAIN` is new in Parameter Store, but only Caddy reads it.

**Tested on a developer's computer:** the image, the three containers against a throwaway MongoDB, HTTPS through Caddy with a test certificate, the worker's clean exit on SIGTERM (still open since phase 1), and the runbook's commands for a new `ENCRYPTION_KEY`, on an empty database.

**Not tested yet:** the real ECR, SSM and IAM, and the Deploy workflow in GitHub.

## What's live / what's next

**Live:** nothing yet. All nine phases are built and tested against stand-ins, not against the real Google, Apollo, Claude, Zoho, S3 and SES.

**Next, in this order**
1. Start Google's verification for the Gmail scopes. It takes weeks. Until then only people on the test list can connect Gmail.
2. Try each real service once with test accounts: the "Not tested yet" lists above.
3. Follow [deploy/README.md](../../deploy/README.md) on a new server, and correct it where it is wrong.
4. Invite the first few founders with "Save to Gmail drafts", not "Send right away".
5. Then [BACKLOG.md](BACKLOG.md), starting with switching between workspaces.
