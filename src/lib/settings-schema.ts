import { z } from 'zod';

/** Empty, or a link that starts with https:// */
export const httpsUrl = z
  .string()
  .trim()
  .max(500)
  .refine((v) => v === '' || (/^https:\/\//i.test(v) && URL.canParse(v)), {
    message: 'The link must start with https://',
  });

export const settingsSchema = z.object({
  name: z.string().trim().min(1, 'Give your workspace a name.').max(80),
  senderName: z.string().trim().max(80),
  bookingUrl: httpsUrl,
  onApprove: z.enum(['draft', 'send']),
  dailySendCap: z.coerce
    .number('Enter a number.')
    .int('Enter a whole number.')
    .min(1, 'Enter at least 1.')
    .max(2000, 'Gmail allows 2,000 a day at most.'),
  emailFooter: z.string().trim().max(1000),
});

export type SettingsInput = z.infer<typeof settingsSchema>;
