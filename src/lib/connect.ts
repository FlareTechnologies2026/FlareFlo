/** Pages that can start connecting a tool, and get the user back afterwards. */
export const CONNECT_PAGES = ['/settings', '/approvals', '/replies'] as const;
export type ConnectPage = (typeof CONNECT_PAGES)[number];

/** Shown after the user comes back. The address only carries the key, never a message. */
export const CONNECTED_TEXT: Record<string, string> = {
  gmail: 'Gmail is connected.',
  tracking: 'Reply tracking is on. The first check runs now.',
  zoho: 'Zoho CRM is connected.',
};

export const CONNECT_ERROR_TEXT: Record<string, string> = {
  denied: 'Nothing was connected. You can try again any time.',
  expired: 'That took too long or was opened in another browser. Try again.',
  missing_scope: 'Tick the box that lets FlareFlo write email when Google asks, then try again.',
  missing_read_scope:
    'Tick the box that lets FlareFlo read email when Google asks, then try again.',
  wrong_account: 'Pick the same Google account you send from, then try again.',
  zoho_setup: "Zoho CRM isn't set up on FlareFlo yet. Contact support.",
  zoho_unfinished: "Zoho didn't finish connecting. Try again.",
  needs_reauth: 'That took too long. Try again.',
  no_refresh_token: "Google didn't finish connecting. Try again.",
  gmail_refused: 'That Google account has no Gmail we can use. Pick another one.',
  google_setup: "FlareFlo's Google setup has a problem. Contact support.",
  forbidden: 'Only the founder or an admin can do this.',
  other: "We couldn't connect it. Try again in a moment.",
};
