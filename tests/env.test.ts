import { describe, expect, it } from 'vitest';
import { parseEnv } from '@/lib/env';

const valid = {
  MONGODB_URI: 'mongodb+srv://db.example.com/flareflo',
  AUTH_SECRET: 'x'.repeat(32),
  AUTH_GOOGLE_ID: 'id',
  AUTH_GOOGLE_SECRET: 'google-secret-value',
  ENCRYPTION_KEY: Buffer.alloc(32).toString('base64'),
  APP_URL: 'https://app.example.com/',
  ANTHROPIC_API_KEY: '',
};

describe('parseEnv', () => {
  it('accepts a full config, and an empty optional key', () => {
    const env = parseEnv(valid);
    expect(env.APP_URL).toBe('https://app.example.com');
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
  });

  it('names the bad variables without printing values', () => {
    const run = () =>
      parseEnv({ ...valid, ENCRYPTION_KEY: 'too-short-value', MONGODB_URI: undefined });
    expect(run).toThrow(/MONGODB_URI[\s\S]*ENCRYPTION_KEY/);
    expect(run).not.toThrow(/too-short-value/);
  });
});
