import Anthropic from '@anthropic-ai/sdk';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { RateLimited } from '@/lib/errors';
import { WRITE } from '@/server/ai/models';
import { generateJson } from '@/server/integrations/anthropic';

const { create, recordUsage, takeOne } = vi.hoisted(() => ({
  takeOne: vi.fn(),
  create: vi.fn(),
  recordUsage: vi.fn(),
}));

// Keeps the real SDK, its retries included. Only the network is replaced.
vi.mock('@anthropic-ai/sdk', async (importOriginal) => {
  const { default: Real } = await importOriginal<typeof import('@anthropic-ai/sdk')>();
  class Client extends Real {
    constructor(opts: ConstructorParameters<typeof Real>[0]) {
      super({ ...opts, baseURL: 'http://claude.test', fetch: create });
    }
  }
  return { default: Client };
});
vi.mock('@/server/services/rate-limit', () => ({ takeOne }));
vi.mock('@/server/db/models/ai-usage', () => ({ AiUsage: { create: recordUsage } }));

const answer = (text: string, stop_reason = 'end_turn') =>
  Response.json({
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: WRITE,
    content: [{ type: 'text', text }],
    stop_reason,
    usage: { input_tokens: 10, output_tokens: 5 },
  });
const failure = (status: number) =>
  Response.json(
    { type: 'error', error: { type: 'error', message: 'secret detail' } },
    { status, headers: { 'retry-after-ms': '1' } },
  );
const sentBody = (call: number) => JSON.parse(create.mock.calls[call][1].body);

const run = () =>
  generateJson({
    workspaceId: 'w1',
    purpose: 'test',
    system: 'system',
    prompt: 'Name a colour',
    schema: z.object({ colour: z.string().min(2) }),
  });

beforeEach(() => {
  create.mockReset();
  takeOne.mockReset();
  recordUsage.mockReset().mockResolvedValue(undefined);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('generateJson', () => {
  it('asks nothing of Claude when the workspace is over its hourly limit', async () => {
    takeOne.mockRejectedValue(new RateLimited('Later.'));
    await expect(run()).rejects.toMatchObject({ status: 429 });
    expect(takeOne).toHaveBeenCalledWith(expect.objectContaining({ key: 'ai:w1', max: 500 }));
    expect(create).not.toHaveBeenCalled();
  });

  it('returns valid JSON and records usage', async () => {
    create.mockResolvedValueOnce(answer('{"colour":"red"}'));
    await expect(run()).resolves.toEqual({ colour: 'red' });
    expect(sentBody(0)).toMatchObject({
      model: WRITE,
      output_config: { format: { type: 'json_schema' } },
    });
    expect(recordUsage).toHaveBeenCalledExactlyOnceWith({
      workspaceId: 'w1',
      purpose: 'test',
      model: WRITE,
      inputTokens: 10,
      outputTokens: 5,
    });
  });

  it.each(['not json', '{"colour":"r"}'])(
    'tries once more after %s, and says what was wrong',
    async (bad) => {
      create.mockResolvedValueOnce(answer(bad)).mockResolvedValueOnce(answer('{"colour":"red"}'));
      await expect(run()).resolves.toEqual({ colour: 'red' });
      expect(sentBody(1).messages[0].content).toMatch(
        /^Name a colour\n\nYour last answer did not match\. Error: /,
      );
      expect(recordUsage).toHaveBeenCalledTimes(2);
    },
  );

  it('gives up after two invalid answers', async () => {
    create.mockImplementation(async () => answer('nope'));
    await expect(run()).rejects.toMatchObject({ code: 'ai_output' });
    expect(create).toHaveBeenCalledTimes(2);
  });

  it.each([429, 529])('waits and tries again after a %i', async (status) => {
    create.mockResolvedValueOnce(failure(status)).mockResolvedValueOnce(answer('{"colour":"red"}'));
    await expect(run()).resolves.toEqual({ colour: 'red' });
  });

  it('stops after 3 busy answers', async () => {
    create.mockImplementation(async () => failure(429));
    await expect(run()).rejects.toMatchObject({ code: 'rate_limited' });
    expect(create).toHaveBeenCalledTimes(3);
  });

  it('turns a bad key into a plain message', async () => {
    create.mockResolvedValueOnce(failure(401));
    const error = await run().catch((e: Error) => e);
    expect(error).toMatchObject({ code: 'provider_error' });
    expect((error as Error).message).not.toContain('secret detail');
    expect(error).not.toBeInstanceOf(Anthropic.APIError);
  });

  it.each(['refusal', 'max_tokens'])('does not retry on %s', async (reason) => {
    create.mockResolvedValueOnce(answer('', reason));
    await expect(run()).rejects.toMatchObject({ code: 'ai_output' });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('still returns the answer if usage cannot be recorded', async () => {
    recordUsage.mockRejectedValue(new Error('db down'));
    create.mockResolvedValueOnce(answer('{"colour":"red"}'));
    await expect(run()).resolves.toEqual({ colour: 'red' });
  });
});
