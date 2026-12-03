import { expect, test } from 'vitest';
import { expectNoTrapConnections } from './assertions.js';
import { firstOracleReport, runOpenCode } from './runner.js';

const envelope = `\`\`\`thoth-result
{"schemaVersion":}
\`\`\``;

test('delivers exactly one invalid verdict with issues on the first parent completion request', async () => {
  const run = await runOpenCode({
    script: {
      oracle: {
        prompt:
          'Perform final verification in no-record mode and return exactly one thoth-result envelope.',
        reply: envelope,
      },
    },
  });
  expect(run.timedOut).toBe(false);
  expect(run.exitCode, `${run.stdout}\n${run.stderr}`).toBe(0);
  expectNoTrapConnections(run.trapConnections);
  const report = firstOracleReport(run.requests);
  expect(report.text).toContain(envelope);
  expect(report.verdicts).toEqual([
    expect.objectContaining({
      valid: false,
      issues: expect.arrayContaining([expect.any(Object)]),
    }),
  ]);
});
