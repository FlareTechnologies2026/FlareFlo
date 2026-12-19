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
  if (prompt.includes('"scores"')) {
    return {
      scores: ids.map((id, i) => ({
        id,
        score: FITS[i % 3],
        why: 'Their title fits what you sell.',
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
