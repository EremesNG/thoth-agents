import { expect, test } from 'vitest';
import { expectNoTrapConnections } from './assertions.js';
import { firstOracleReport, runOpenCode } from './runner.js';

const envelope = `\`\`\`thoth-result
{"schemaVersion":1,"role":"oracle","status":"complete","conclusion":"Scripted fixture plan is ready.","evidence":[{"id":"e1","kind":"file","locator":"fixture.txt:1","claim":"The fixture is isolated.","basis":"observed","uncertainty":"none"}],"verification":[{"check":"Fixture plan review","method":"Scripted Oracle reply","outcome":"pass","evidenceIds":["e1"],"reason":"Fixture is isolated."}],"risks":[],"openQuestions":[],"nextAction":null,"review":{"kind":"plan-review","verdict":"OKAY"}}
\`\`\``;

test('delivers exactly one record-mode plan-review OKAY on the first parent completion request', async () => {
  const run = await runOpenCode({
    script: {
      oracle: {
        prompt:
          'Review the fixture plan and return exactly one plan-review thoth-result envelope.',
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
      valid: true,
      kind: 'plan-review',
      verdict: 'OKAY',
      mode: 'record',
      record: null,
    }),
  ]);
});
