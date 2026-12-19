import { createServer } from 'node:http';

export const FAKE_APOLLO_PORT = 3198;

const person = (id: string) => ({
  id,
  first_name: `Person${id}`,
  last_name_obfuscated: 'Te***t',
  title: 'CEO',
  organization: { name: `Company ${id}` },
});

/**
 * Answers like the Apollo API. The key "bad" gets a 401, and "expired" does after it connects.
 * Page 1 and 2 hold 25 people each. Person 1 has an email; the others don't.
 */
export function startFakeApollo() {
  createServer((req, res) => {
    const { pathname, searchParams } = new URL(req.url ?? '/', 'http://localhost');
    const key = req.headers['x-api-key'];
    const send = (status: number, body: object) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const testing = searchParams.get('per_page') === '1';
    if (key === 'bad' || (key === 'expired' && !testing)) return send(401, {});
    if (pathname === '/mixed_people/api_search') {
      const page = Number(searchParams.get('page'));
      const people =
        page > 2
          ? []
          : Array.from({ length: 25 }, (_, i) => person(String((page - 1) * 25 + i + 1)));
      return send(200, { total_entries: 50, people });
    }
    if (pathname === '/people/match') {
      const id = searchParams.get('id') ?? '0';
      return send(200, {
        person: {
          ...person(id),
          name: `Person${id} Test`,
          last_name: 'Test',
          email: id === '1' ? 'person1@company.example' : null,
          email_status: id === '1' ? 'verified' : 'unavailable',
          linkedin_url: `http://www.linkedin.com/in/person${id}`,
          city: 'Pune',
          country: 'India',
          match_confidence: 'high',
        },
      });
    }
    return send(404, {});
  }).listen(FAKE_APOLLO_PORT, '127.0.0.1');
}
