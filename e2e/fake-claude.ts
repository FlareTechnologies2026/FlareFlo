import { createServer } from 'node:http';

export const FAKE_CLAUDE_PORT = 3199;

const DRAFT = {
  industries: 'SaaS, Fintech',
  places: 'India, United States',
  titles: 'Founder, CEO',
  problem: 'No steady flow of customers.',
  signals: 'Just raised money; hiring sales people; new website',
};

const FITS = ['hot', 'warm', 'cold'];

/** The answer depends on which of our prompts was sent. */
function answerTo(prompt: string): object {
  const ids = [...prompt.matchAll(/"id":"([a-f\d]{24})"/g)].map(([, id]) => id);
  if (prompt.includes('"tags"')) {
    return {
      tags: [...prompt.matchAll(/"id":"([a-f\d]{24})"[^}]*"text":"([^"]*)"/g)].map(
        ([, id, text]) => ({ id, tag: text.includes('interested') ? 'interested' : 'not now' }),
      ),
    };
  }
  if (prompt.includes('"scores"')) {
    return {
      scores: ids.map((id, i) => ({
        id,
        score: FITS[i % 3],
        why: 'Their title fits what you sell.',
      })),
    };
  }
  if (prompt.includes('"investors"')) {
    return {
      investors: ids.map((id, i) => ({
        id,
        fit: ['strong', 'good', 'maybe'][i % 3],
        why: 'Partners at seed funds back companies like yours.',
      })),
    };
  }
  if (prompt.includes('"categories"')) {
    return { categories: ['Marketing for clinics', 'Podcast ads', 'Email marketing'] };
  }
  if (prompt.includes('"oneLine"')) {
    return {
      score: 7,
      oneLine: 'A clear story with real customers.',
      strengths: ['You show 40 paying clinics.', 'Growth is clear.', 'The ask is clear.'],
      fixes: ['Add a slide about the team.', 'Say who you compete with.', 'Show your prices.'],
    };
  }
  if (prompt.includes('"messages"')) {
    return {
      messages: ids.map((id) => ({
        id,
        note: `Nice to meet you. ${'I like what you do. '.repeat(20)} https://example.com`,
        subject: 'A quick idea',
        body: "Hi there.\n\nI thought it's best to be direct.\n\nRiya",
      })),
    };
  }
  return DRAFT;
}

/** Answers like the Claude API. A description containing "bad key" gets a 401. */
export function startFakeClaude() {
  createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    res.setHeader('content-type', 'application/json');
    if (body.includes('bad key')) {
      res.statusCode = 401;
      res.end(
        JSON.stringify({
          type: 'error',
          error: { type: 'authentication_error', message: 'invalid x-api-key' },
        }),
      );
      return;
    }
    setTimeout(
      () =>
        res.end(
          JSON.stringify({
            id: 'msg_e2e',
            type: 'message',
            role: 'assistant',
            model: 'claude-sonnet-5-5',
            content: [
              {
                type: 'text',
                text: JSON.stringify(answerTo(String(JSON.parse(body).messages[0].content))),
              },
            ],
            stop_reason: 'end_turn',
            usage: { input_tokens: 200, output_tokens: 100 },
          }),
        ),
      500,
    );
  }).listen(FAKE_CLAUDE_PORT, '127.0.0.1');
}
