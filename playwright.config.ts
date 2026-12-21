import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  workers: process.env.CI ? 1 : 3,
  timeout: 60_000,
  use: { baseURL: 'http://localhost:3100', trace: 'retain-on-failure', actionTimeout: 15_000 },
  projects: [
    // These share one fake Google, and one of them ends its access. So: one after the other.
    {
      name: 'google',
      testMatch: ['gmail.spec.ts', 'replies.spec.ts', 'smoke.spec.ts'],
      workers: 1,
    },
    { name: 'app', testIgnore: ['gmail.spec.ts', 'replies.spec.ts', 'smoke.spec.ts'] },
  ],
  webServer: {
    command: 'tsx e2e/server.ts',
    url: 'http://localhost:3100/sign-in',
    timeout: 240_000,
  },
});
