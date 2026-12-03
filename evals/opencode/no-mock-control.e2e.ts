import { expect, test } from 'vitest';
import { runOpenCode } from './runner.js';

test('without interception, reaches the provider trap and exits unsuccessfully before the timeout', async () => {
  const run = await runOpenCode({
    timeoutMs: 15_000,
    prompt: 'Reply briefly without using tools.',
  });
  const output = `${run.stdout}\n${run.stderr}`;
  expect(run.trapConnections.provider, output).toBeGreaterThan(0);
  expect(run.timedOut, output).toBe(false);
  expect(run.exitCode, output).toBe(1);
  expect(output).toContain('Provider trap hit!');
});
