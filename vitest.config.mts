import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const path = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: { alias: { '@': path('./src'), 'server-only': path('./tests/empty.ts') } },
  test: {
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/setup.ts'],
    hookTimeout: 180_000, // the first run downloads a MongoDB binary
    coverage: {
      include: ['src/server/services/**', 'src/server/ai/**'],
      reporter: ['text', 'json-summary'],
      thresholds: { statements: 80, lines: 80, functions: 80, branches: 80 },
    },
  },
});
