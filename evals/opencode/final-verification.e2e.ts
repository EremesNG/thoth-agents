import { expect, test } from 'vitest';
import { expectNoTrapConnections } from './assertions.js';
import { firstOracleReport, runOpenCode } from './runner.js';

const envelope = `\`\`\`thoth-result
{"schemaVersion":1,"role":"oracle","status":"complete","conclusion":"Scripted fixture verification passed.","evidence":[{"id":"e1","kind":"file","locator":"fixture.txt:1","claim":"The fixture declares a sentinel.","basis":"observed","uncertainty":"none"}],"verification":[{"check":"Fixture sentinel","method":"Scripted Oracle reply","outcome":"pass","evidenceIds":["e1"],"reason":"Sentinel declared."}],"risks":[],"openQuestions":[],"nextAction":null,"review":{"kind":"final-verification","verdict":"PASS"}}
\`\`\``;

test('delivers exactly one no-record PASS on the first parent completion request', async () => {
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
    {
      valid: true,
      role: 'oracle',
      kind: 'final-verification',
      verdict: 'PASS',
      mode: 'no-record',
      record: null,
      recordSha256: null,
      recordDigest: 'none',
      issues: [],
      agent: 'oracle',
    },
  ]);
});
