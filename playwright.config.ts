import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  timeout: 60_000,
  use: { baseURL: 'http://localhost:3100', trace: 'retain-on-failure', actionTimeout: 15_000 },
  webServer: {
    command: 'tsx e2e/server.ts',
    url: 'http://localhost:3100/sign-in',
    timeout: 240_000,
  },
});
