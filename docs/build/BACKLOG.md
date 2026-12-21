# Backlog

Things found while building that belong to a later phase.

- **Workspace switcher.** The data model allows several workspaces per person, but there is no way to switch. Someone who already has a workspace and accepts an invite lands in the new one and can't get back to the old one.
- **Transfer ownership** of a workspace.
- **"Already a customer" check.** Excluded companies are matched by name only, because Apollo's search doesn't return website addresses.
- **Editable voice.** Let a workspace change the message template (`server/ai/prompts/customerMessage.ts`) in Settings.
- **One open tab can approve another tab's edit.** Approving uses the saved text. If two people edit the same message at once, the last save wins.
- **Phase 9: PM2 stop time.** On a deploy, the worker waits up to 35 seconds for an email that is on its way. Set PM2's `kill_timeout` to at least 40000, or that email shows as "check Gmail first".
- **Phase 9: Google verification.** Connecting Gmail needs `gmail.compose`, which Google now lists as restricted. Verification and a security assessment are needed before anyone outside the test list can connect. Start early, it takes weeks.
- **Several Google accounts in one browser.** "Open in Gmail" opens the first signed-in account (`/mail/u/0/`), as the brief says. If FlareFlo uses another one, the link shows the wrong mailbox.
- **Edit a failed message.** A failed message can be retried or skipped, not edited. Skip it and write again to change the address.
- **Replies when Claude is down.** Replies show at once, but stay "Not sorted yet" until the next check. People who write "unsubscribe" or "remove me" are blocked without Claude.
- **Deleted drafts.** When the founder deletes a draft in Gmail, FlareFlo still shows it as saved to drafts.
- **Interested investors and Zoho.** With "save interested people to Zoho" on, an investor who answers "interested" is saved as a sales lead too. Decide if investors belong in the CRM.
- **Deck slides that are images.** We ask for an export with selectable text. Reading images with Claude is possible, but costs more.
- **City names with two spellings**, such as Bangalore and Bengaluru, count as two cities in the founders' club. An admin can free the double seat. A fixed list of cities would solve it.
- **An email when a 1:1 request is accepted.** The founder who asked sees it on the page only.
