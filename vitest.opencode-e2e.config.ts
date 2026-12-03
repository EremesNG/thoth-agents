import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['evals/opencode/**/*.e2e.ts'],
    fileParallelism: false,
    testTimeout: 55_000,
  },
});
