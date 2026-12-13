import { defineConfig } from 'vitest/config';

export default defineConfig({
  server: { port: 5173 },
  assetsInclude: ['**/*.wasm'],
  // The default run is the pure unit suite; browser specs live in test/e2e and
  // run with `npm run test:e2e`, so `npm test` stays fast and needs no browser.
  test: { environment: 'node', include: ['test/**/*.test.ts'], exclude: ['test/e2e/**'], testTimeout: 120000 },
});
