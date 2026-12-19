# Backlog

Things found while building that belong to a later phase.

- **Workspace switcher.** The data model allows several workspaces per person, but there is no way to switch. Someone who already has a workspace and accepts an invite lands in the new one and can't get back to the old one.
- **Phase 5: manual "do not contact" button.** Spotting "unsubscribe" replies needs `gmail.readonly`, which is only asked for when reply tracking is on. Until then the founder needs to mark people by hand.
- **Phase 5: Gmail test users reconnect weekly.** While the Google app is in "Testing", refresh tokens for Gmail scopes expire after 7 days. Handle `NeedsReauth` well.
- **Transfer ownership** of a workspace.
- **Phase 6: "already a customer" check.** Excluded companies are matched by name only, because Apollo's search doesn't return website addresses.
- **Editable voice.** Let a workspace change the message template (`server/ai/prompts/customerMessage.ts`) in Settings.
- **Phase 5: deliver approved messages.** Items wait as `approved_pending_delivery`. Phase 5 also has to pick up the ones approved before Gmail was connected, and ask before it sends old ones.
- **Phase 5: one open tab can approve another tab's edit.** Approving uses the saved text. If two people edit the same message at once, the last save wins.
