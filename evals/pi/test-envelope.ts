import { recordPath } from './live-cases';

export function envelope(
  kind = 'final-verification',
  verdict = 'PASS',
  digest?: string,
) {
  return (
    '```thoth-result\n' +
    JSON.stringify({
      schemaVersion: 1,
      role: 'oracle',
      status: 'complete',
      conclusion: 'Checked.',
      evidence: [],
      verification: [],
      risks: [],
      openQuestions: [],
      nextAction: null,
      review: {
        kind,
        verdict,
        ...(kind === 'final-verification'
          ? {
              reviewedRecord: recordPath,
              reviewedRecordSha256: digest ?? 'a'.repeat(64),
            }
          : {}),
      },
    }) +
    '\n```'
  );
}
