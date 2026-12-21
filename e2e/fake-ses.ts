import { createServer } from 'node:http';

const FAKE_SES_PORT = 3194;
export const FAKE_SES_URL = `http://127.0.0.1:${FAKE_SES_PORT}`;

export interface FakeEmail {
  FromEmailAddress: string;
  Destination: { ToAddresses: string[] };
  Content: { Simple: { Subject: { Data: string }; Body: { Text: { Data: string } } } };
}

/** Answers like the SES v2 API. GET /test/emails shows what was sent. */
export function startFakeSes() {
  const sent: FakeEmail[] = [];
  createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    res.setHeader('content-type', 'application/json');
    if (req.url === '/test/emails') return res.end(JSON.stringify(sent));
    sent.push(JSON.parse(body));
    res.end(JSON.stringify({ MessageId: `ses-${sent.length}` }));
  }).listen(FAKE_SES_PORT, '127.0.0.1');
}
