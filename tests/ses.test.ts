import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { clientMade } = vi.hoisted(() => ({ clientMade: vi.fn() }));

vi.mock('@aws-sdk/client-sesv2', () => ({
  SendEmailCommand: class {},
  SESv2Client: class {
    constructor(config: { region?: string }) {
      clientMade(config.region);
    }
    send = async () => ({});
  },
}));

const email = { to: 'founder@example.com', subject: 'Hello', text: 'Hi' };

/** The settings and the client are kept after the first use, so each test loads the module again. */
async function sendWith(env: Record<string, string>) {
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  const { sendNotice } = await import('@/server/integrations/ses');
  await sendNotice(email);
}

beforeEach(() => {
  vi.resetModules();
  clientMade.mockClear();
  for (const name of ['AWS_REGION', 'SES_REGION']) vi.stubEnv(name, '');
  vi.stubEnv('SES_FROM', 'FlareFlo <club@example.com>');
});
afterEach(() => vi.unstubAllEnvs());

it('uses SES_REGION when both regions are set', async () => {
  await sendWith({ AWS_REGION: 'ap-south-1', SES_REGION: 'ap-southeast-2' });
  expect(clientMade).toHaveBeenCalledExactlyOnceWith('ap-southeast-2');
});

it('uses AWS_REGION when SES_REGION is not set', async () => {
  await sendWith({ AWS_REGION: 'ap-south-1' });
  expect(clientMade).toHaveBeenCalledExactlyOnceWith('ap-south-1');
});

it('is not set up without any region', async () => {
  await expect(sendWith({})).rejects.toThrow("Email notices aren't set up");
  expect(clientMade).not.toHaveBeenCalled();
});
