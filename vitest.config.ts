import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // `packages/**` is deliberately absent: packages/smithers is a separate
    // package with its own install and its own vitest run.
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
    environment: 'node',
    passWithNoTests: true,
  },
});
