import { defineConfig } from 'tsup';

/** The worker and the scripts for the server, as plain JavaScript in `dist/`. */
export default defineConfig({
  entry: { worker: 'worker.ts', 'rotate-encryption-key': 'scripts/rotate-encryption-key.ts' },
  format: 'cjs', // @next/env can't be imported by name from an ES module
  target: 'node22',
  platform: 'node',
  clean: true,
  splitting: false,
  sourcemap: true,
  // Next.js replaces this package at build time. Outside Next.js it only throws.
  esbuildOptions(options) {
    options.alias = { 'server-only': './tests/empty.ts' };
  },
});
