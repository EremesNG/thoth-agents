import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Real SDK and process-host tests load Pi cold, which can exceed Vitest's
    // 5 s default on a busy machine.
    testTimeout: 30_000,
    // Those tests also start their own processes. One worker per core leaves
    // no room for them on Windows, and their deadlines then expire.
    ...(process.platform === 'win32' ? { maxWorkers: '50%' } : {}),
  },
});
