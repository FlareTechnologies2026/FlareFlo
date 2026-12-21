import { createServer } from 'node:http';

export const FAKE_ZOHO_PORT = 3196;
export const FAKE_ZOHO_URL = `http://127.0.0.1:${FAKE_ZOHO_PORT}`;

/** Plays Zoho's consent page (it says yes at once), its tokens and its leads (`/test/leads`). */
export function startFakeZoho() {
  const leads: { id: string; Email: string }[] = [];
  createServer(async (req, res) => {
    const { pathname, searchParams } = new URL(req.url ?? '/', FAKE_ZOHO_URL);
    let body = '';
    for await (const chunk of req) body += chunk;
    const send = (status: number, json?: object) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(json && JSON.stringify(json));
    };
    if (pathname === '/oauth/v2/auth') {
      const back = new URL(searchParams.get('redirect_uri')!);
      back.searchParams.set('state', searchParams.get('state')!);
      back.searchParams.set('code', 'code');
      back.searchParams.set('accounts-server', 'https://accounts.zoho.in');
      res.writeHead(302, { location: back.href });
      return res.end();
    }
    if (pathname === '/oauth/v2/token') {
      return send(200, {
        access_token: 'access',
        refresh_token: body.includes('code=') ? 'refresh' : undefined,
        api_domain: 'https://www.zohoapis.in',
        expires_in: 3600,
      });
    }
    if (pathname === '/oauth/v2/token/revoke') return send(200, { status: 'success' });
    if (pathname === '/test/leads') return send(200, leads);
    if (pathname === '/crm/v8/Leads/search') {
      const found = leads.filter((lead) => lead.Email === searchParams.get('email'));
      return found.length ? send(200, { data: found }) : send(204);
    }
    if (pathname === '/crm/v8/Leads') {
      const id = String(1000 + leads.length);
      leads.push({ ...JSON.parse(body).data[0], id });
      return send(201, { data: [{ code: 'SUCCESS', status: 'success', details: { id } }] });
    }
    return send(404, { code: 'NOT_FOUND' });
  }).listen(FAKE_ZOHO_PORT, '127.0.0.1');
}
