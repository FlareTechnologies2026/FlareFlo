import { createServer } from 'node:http';

export const FAKE_GOOGLE_PORT = 3197;
export const FAKE_GOOGLE_URL = `http://127.0.0.1:${FAKE_GOOGLE_PORT}`;

/** Every message the app handed over, as plain text. Read it at `/test/messages`. */
const messages: { id: string; how: 'draft' | 'send'; raw: string }[] = [];
let revoked = false;
const threads = new Map<string, object>();

/**
 * Plays Google's consent page (it says yes at once), its token service and the Gmail API.
 * POST `/test/thread` adds a conversation, with an answer if `words` is not empty.
 * POST `/test/revoke` makes it end the access, as a user can do in their Google account.
 */
export function startFakeGoogle() {
  createServer(async (req, res) => {
    const { pathname, searchParams } = new URL(req.url ?? '/', FAKE_GOOGLE_URL);
    let body = '';
    for await (const chunk of req) body += chunk;
    const send = (status: number, json: object) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(json));
    };
    if (pathname === '/test/messages') return send(200, messages);
    if (pathname === '/test/thread') {
      const { threadId, from, words } = JSON.parse(body);
      const message = (id: string, labelIds: string[], sender: string, snippet: string) => ({
        id,
        labelIds,
        snippet,
        internalDate: String(Date.now()),
        payload: {
          headers: [
            { name: 'From', value: sender },
            { name: 'Subject', value: 'Re: Hi' },
          ],
        },
      });
      const ours = message('ours', ['SENT'], 'Riya <riya@acme.example>', 'Hi');
      const theirs = message(`reply-${threadId}`, ['INBOX'], from, words);
      threads.set(threadId, { messages: words ? [ours, theirs] : [ours] });
      return send(200, {});
    }
    const thread = pathname.split('/threads/')[1];
    if (thread) return send(threads.has(thread) ? 200 : 404, threads.get(thread) ?? {});
    if (pathname === '/test/revoke') {
      revoked = true;
      return send(200, {});
    }
    if (pathname === '/o/oauth2/v2/auth') {
      const back = new URL(searchParams.get('redirect_uri')!);
      back.searchParams.set('state', searchParams.get('state')!);
      // A known account keeps what it gave before, as `include_granted_scopes` asks.
      const before = searchParams.has('login_hint')
        ? ' https://www.googleapis.com/auth/gmail.compose'
        : '';
      const scope = searchParams.get('scope')! + before;
      back.searchParams.set('code', Buffer.from(scope).toString('base64url'));
      res.writeHead(302, { location: back.href });
      return res.end();
    }
    if (pathname === '/token') {
      const params = new URLSearchParams(body);
      const code = params.get('code');
      if (code) revoked = false;
      if (revoked) return send(400, { error: 'invalid_grant' });
      return send(200, {
        access_token: 'access',
        expires_in: 1, // so the app asks again each time, and notices when access ends
        refresh_token: code ? 'refresh' : undefined,
        scope: code ? Buffer.from(code, 'base64url').toString() : undefined,
      });
    }
    if (pathname === '/revoke') return send(200, {});
    if (pathname.endsWith('/profile')) return send(200, { emailAddress: 'riya@acme.example' });
    const how = pathname.endsWith('/drafts')
      ? ('draft' as const)
      : pathname.endsWith('/messages/send')
        ? ('send' as const)
        : null;
    if (!how) return send(404, {});
    const json = JSON.parse(body);
    const raw = Buffer.from(json.raw ?? json.message.raw, 'base64url').toString();
    const id = `m${messages.length + 1}`;
    messages.push({ id, how, raw });
    const message = { id, threadId: `t-${id}` };
    return send(200, how === 'draft' ? { id: `d-${id}`, message } : message);
  }).listen(FAKE_GOOGLE_PORT, '127.0.0.1');
}
