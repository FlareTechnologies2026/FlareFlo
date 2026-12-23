import { log } from '@/server/log';
import { SendEmailCommand, SESv2Client } from '@aws-sdk/client-sesv2';
import { getEnv } from '@/lib/env';
import { NotConnected, ProviderError } from '@/lib/errors';

/** Notices from FlareFlo itself, through Amazon SES. Messages to leads go through Gmail instead. */
let client: SESv2Client | undefined;

export async function sendNotice(email: { to: string; subject: string; text: string }) {
  const { SES_FROM, SES_REGION, SES_CONFIGURATION_SET, SES_BASE_URL, AWS_REGION } = getEnv();
  const region = SES_REGION ?? AWS_REGION;
  if (!SES_FROM || !region) {
    throw new NotConnected("Email notices aren't set up on FlareFlo yet.");
  }
  client ??= new SESv2Client({
    region,
    maxAttempts: 3,
    ...(SES_BASE_URL && { endpoint: SES_BASE_URL }),
  });
  const part = (Data: string) => ({ Data, Charset: 'UTF-8' });
  try {
    await client.send(
      new SendEmailCommand({
        FromEmailAddress: SES_FROM,
        Destination: { ToAddresses: [email.to] },
        ConfigurationSetName: SES_CONFIGURATION_SET,
        Content: { Simple: { Subject: part(email.subject), Body: { Text: part(email.text) } } },
      }),
    );
  } catch (error) {
    // The message can hold the address, so log only what went wrong.
    const { name, $metadata } = error as { name?: string; $metadata?: { httpStatusCode?: number } };
    log.error({ name, status: $metadata?.httpStatusCode }, 'SES error');
    throw new ProviderError("We couldn't send the email notice.");
  }
}
