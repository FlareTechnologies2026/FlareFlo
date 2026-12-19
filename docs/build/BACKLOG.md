# Backlog

Things found while building that belong to a later phase.

- **Workspace switcher.** The data model allows several workspaces per person, but there is no way to switch. Someone who already has a workspace and accepts an invite lands in the new one and can't get back to the old one.
- **Phase 5: manual "do not contact" button.** Spotting "unsubscribe" replies needs `gmail.readonly`, which is only asked for when reply tracking is on. Until then the founder needs to mark people by hand.
- **Phase 5: Gmail test users reconnect weekly.** While the Google app is in "Testing", refresh tokens for Gmail scopes expire after 7 days. Handle `NeedsReauth` well.
- **Transfer ownership** of a workspace.
- **Phase 4: pick one booking link.** Settings and the ideal-customer answers each have one, as the briefs ask. Decide which one messages use.
- **Phase 6: "already a customer" check.** Excluded companies are matched by name only, because Apollo's search doesn't return website addresses.
