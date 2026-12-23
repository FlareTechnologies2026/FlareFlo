import { z } from 'zod';

/** Treats `KEY=` in an env file the same as a missing key. */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

const envSchema = z.object({
  MONGODB_URI: z
    .string()
    .regex(/^mongodb(\+srv)?:\/\//, 'must start with mongodb:// or mongodb+srv://'),
  AUTH_SECRET: z.string().min(32, 'must be at least 32 characters'),
  AUTH_GOOGLE_ID: z.string().min(1),
  AUTH_GOOGLE_SECRET: z.string().min(1),
  ENCRYPTION_KEY: z
    .string()
    .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 bytes, base64 encoded'),
  APP_URL: z.url({ protocol: /^https?$/ }).transform((v) => v.replace(/\/+$/, '')),
  ANTHROPIC_API_KEY: optional(z.string().min(1)),
  ZOHO_CLIENT_ID: optional(z.string().min(1)),
  ZOHO_CLIENT_SECRET: optional(z.string().min(1)),
  /** Pitch decks. Without them the app runs, but decks can't be uploaded. */
  S3_BUCKET: optional(z.string().min(3)),
  AWS_REGION: optional(z.string().min(1)),
  /** Email notices to founders. Without it the app runs, but only shows requests in the app. */
  SES_FROM: optional(z.string().min(3)),
  /** Only when SES is in another region than AWS_REGION. */
  SES_REGION: optional(z.string().min(1)),
  SES_CONFIGURATION_SET: optional(z.string().min(1)),
  /** People of FlareFlo itself, who can open /admin. Separate with commas. */
  FLARE_ADMIN_EMAILS: z
    .string()
    .default('')
    .transform((v) =>
      v
        .toLowerCase()
        .split(/[,\s]+/)
        .filter(Boolean),
    ),
  /** "true" stops every email at once, on all workspaces. Messages wait until it is off again. */
  SENDING_DISABLED: z
    .enum(['', 'true', 'false'])
    .default('')
    .transform((v) => v === 'true'),
  /** Error reports. Without it, errors only go to the log. */
  SENTRY_DSN: optional(z.url()),
  LOG_LEVEL: optional(z.enum(['debug', 'info', 'warn', 'error', 'silent'])),
  /** Only for tests, to point at stand-in servers. */
  APOLLO_BASE_URL: optional(z.url({ protocol: /^https?$/ })),
  GOOGLE_BASE_URL: optional(z.url({ protocol: /^https?$/ })),
  ZOHO_BASE_URL: optional(z.url({ protocol: /^https?$/ })),
  S3_BASE_URL: optional(z.url({ protocol: /^https?$/ })),
  SES_BASE_URL: optional(z.url({ protocol: /^https?$/ })),
});

export type Env = z.infer<typeof envSchema>;

/** Parses env vars. The error names the variables only, never their values. */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (result.success) return result.data;
  const problems = result.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
  throw new Error(
    `Invalid environment variables:\n${problems.join('\n')}\nSee .env.example for what each one is.`,
  );
}

let cached: Env | undefined;

/**
 * Validated env. Read lazily so `next build` and CI work without secrets.
 * `instrumentation.ts` and `worker.ts` call it at boot, so a bad config fails at startup.
 */
export function getEnv(): Env {
  return (cached ??= parseEnv(process.env));
}
