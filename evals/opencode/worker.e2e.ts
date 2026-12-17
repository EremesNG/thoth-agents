import { expect, test } from 'vitest';
import { expectNoTrapConnections } from './assertions.js';
import { firstChildReport, runOpenCode } from './runner.js';

test('dispatches native Worker and returns its report without an Oracle verdict', async () => {
  const reply = 'Worker completed isolated assignment.';
  const run = await runOpenCode({
    prompt: 'Delegate the isolated assignment to Worker.',
    script: { worker: { prompt: 'Inspect the isolated fixture.', reply } },
  });
  expect(run.timedOut).toBe(false);
  expect(run.exitCode, `${run.stdout}\n${run.stderr}`).toBe(0);
  expectNoTrapConnections(run.trapConnections);
  const report = firstChildReport(run.requests, 'worker');
  expect(report.text).toContain(reply);
  expect(report.verdicts).toEqual([]);
});
