import { defineConfig } from 'vitest/config';

/**
 * End-to-end specs: a real Vite server plus Playwright Chromium.
 *
 * Kept out of the default `npm test` run so the unit suite stays fast and
 * dependency-free; the CI job can run both.
 */
export default defineConfig({
  test: {
    include: ['test/e2e/**/*.test.ts'],
    environment: 'node',
    testTimeout: 180_000,
    hookTimeout: 180_000,
    // One browser at a time: each spec starts its own server and Chromium.
    fileParallelism: false,
    // Locally, print dots and failures only. CI keeps the default per-file log.
    ...(process.env.CI ? {} : { reporters: ['dot'] }),
  },
});
