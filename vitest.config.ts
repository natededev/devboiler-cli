import { defineConfig } from 'vitest/config';

/**
 * Vitest configuration for DevBoiler's unit test suite.
 *
 * Tests live next to the code they cover, matching the glob "src" +
 * any nested folder + "*.test.ts". They are excluded from the compiled
 * npm package (tsconfig.json excludes them from the build and the package
 * "files" allowlist does not include "src"), so they only exist for local
 * development and CI.
 */
export default defineConfig({
  test: {
    // Tests interact with the real filesystem through temp directories and
    // mock the npm registry — no browser APIs are needed.
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
