import { takeOne } from '@/server/services/rate-limit';
import { reportError } from '@/server/report';
import { log } from '@/server/log';
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import type { z } from 'zod';
import { getEnv } from '@/lib/env';
import { AiOutputError, NotConnected, ProviderError, RateLimited } from '@/lib/errors';
import { WRITE, type ModelId } from '@/server/ai/models';
import { AiUsage } from '@/server/db/models/ai-usage';

interface GenerateJsonOptions<T> {
  workspaceId: string;
  /** What the call is for, such as `icp_draft`. Shown in usage records. */
  purpose: string;
  system: string;
  prompt: string;
  schema: z.ZodType<T>;
  model?: ModelId;
  /** A ceiling, not a target. Claude's thinking counts towards it, so leave room. */
  maxTokens?: number;
}

/** Far more than a busy team needs. It stops a loop or a stolen session from costing a fortune. */
const CALLS_PER_HOUR = 500;

let client: Anthropic | undefined;

function getClient() {
  const apiKey = getEnv().ANTHROPIC_API_KEY;
  if (!apiKey)
    throw new NotConnected("Claude isn't set up yet. Ask your admin to add its API key.");
  // The SDK waits longer between tries, and follows the API's retry-after. 2 retries = 3 tries.
  return (client ??= new Anthropic({ apiKey, maxRetries: 2, timeout: 60_000 }));
}

export const isClaudeReady = () => Boolean(getEnv().ANTHROPIC_API_KEY);

function toAppError(error: unknown): unknown {
  if (!(error instanceof Anthropic.APIError)) return error;
  log.error({ status: error.status, claudeRequestId: error.requestID }, 'Claude API error');
  if (error.status === 429 || error.status === 529) {
    return new RateLimited('Claude is busy right now. Try again in a minute.');
  }
  if (error.status === 401 || error.status === 403) {
    return new ProviderError("Claude didn't accept our API key. Ask your admin to check it.");
  }
  return new ProviderError("Claude didn't answer. Try again in a moment.");
}

function parseOutput<T>(text: string, schema: z.ZodType<T>) {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false as const, problem: 'It was not valid JSON.' };
  }
  const result = schema.safeParse(json);
  if (result.success) return { ok: true as const, data: result.data };
  const problem = result.error.issues
    .map((issue) => `${issue.path.join('.') || 'answer'}: ${issue.message}`)
    .join('; ');
  return { ok: false as const, problem };
}

/**
 * The only way the app calls Claude. Returns data that matches `schema`, or throws an AppError.
 * Never put API keys, tokens or another workspace's data in a prompt.
 */
export async function generateJson<T>({
  workspaceId,
  purpose,
  system,
  prompt,
  schema,
  model = WRITE,
  maxTokens = 8000,
}: GenerateJsonOptions<T>): Promise<T> {
  const anthropic = getClient();
  await takeOne({
    key: `ai:${workspaceId}`,
    max: CALLS_PER_HOUR,
    windowMs: 60 * 60_000,
    message: 'Your workspace used Claude a lot in the last hour. Try again in an hour.',
  });
  let content = prompt;

  for (let attempt = 1; attempt <= 2; attempt++) {
    const message = await anthropic.messages
      .create({
        model,
        max_tokens: maxTokens,
        system,
        messages: [{ role: 'user', content }],
        output_config: { effort: 'low', format: zodOutputFormat(schema) },
      })
      .catch((error: unknown) => {
        throw toAppError(error);
      });

    // Failed answers cost money too, so record every one. A logging problem must not lose the answer.
    await AiUsage.create({
      workspaceId,
      purpose,
      model,
      inputTokens: message.usage.input_tokens,
      outputTokens: message.usage.output_tokens,
    }).catch((error: unknown) => reportError('Could not record AI usage', error));

    if (message.stop_reason === 'refusal') {
      throw new AiOutputError("Claude can't help with that text. Change it and try again.");
    }
    if (message.stop_reason === 'max_tokens') throw new AiOutputError();

    const text = message.content.map((block) => (block.type === 'text' ? block.text : '')).join('');
    const output = parseOutput(text, schema);
    if (output.ok) return output.data;
    content = `${prompt}\n\nYour last answer did not match. Error: ${output.problem}. Return only valid JSON.`;
  }
  throw new AiOutputError();
}
