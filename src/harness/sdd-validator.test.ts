import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

const script = join(process.cwd(), 'skills/thoth-sdd/scripts/validate.mjs');
const roots: string[] = [];
const digest = (bytes: string | Buffer) =>
  createHash('sha256').update(bytes).digest('hex');

function oraclePass(id: string, reviewedRecordSha256: string) {
  return `\`\`\`thoth-result
${JSON.stringify({
  schemaVersion: 1,
  role: 'oracle',
  status: 'complete',
  conclusion: 'Verified.',
  evidence: [],
  verification: [],
  risks: [],
  openQuestions: [],
  nextAction: null,
  review: {
    kind: 'final-verification',
    verdict: 'PASS',
    reviewedRecord: `.thoth/changes/${id}.md`,
    reviewedRecordSha256,
  },
})}
\`\`\``;
}

function fixture(
  id = 'example',
  deltas = '- None.',
  specs: Record<string, string | null> = {},
  reviewDisposition = 'SKIPPED',
  reviewSelection: string | null = 'EXPLICIT_SKIP',
  implementationAuthorization = 'AUTHORIZED',
  includeEnvelope = true,
) {
  const root = mkdtempSync(join(tmpdir(), 'sdd-'));
  roots.push(root);
  const change = join(root, '.thoth/changes', `${id}.md`);
  mkdirSync(dirname(change), { recursive: true });
  mkdirSync(join(root, '.thoth/specs'), { recursive: true });
  writeFileSync(join(root, 'source.txt'), 'verified implementation\n');
  const capabilities = [
    ...new Set(
      [
        ...deltas.matchAll(
          /^- `(?:ADDED|MODIFIED|REMOVED|RENAMED) ([a-z0-9-]+)/gm,
        ),
      ].map((match) => match[1]),
    ),
  ];
  const reviewedSpecs = capabilities.map((capability) => {
    const content = specs[capability] ?? null;
    const path = `.thoth/specs/${capability}/spec.md`;
    if (content === null) return `- Source: ${path} | absent`;
    const canonical = join(root, path);
    mkdirSync(join(root, '.thoth/specs', capability), { recursive: true });
    writeFileSync(canonical, content);
    return `- Source: ${path} | sha256:${digest(content)}`;
  });
  const before = `# Change: ${id}

**Classification**: substantial
**Scope**: coordinated
**Uncertainty**: low
**Risk**: high

## Log

Please deliver explicit behavior.

- Inspected source and constraints.

## Specs

### Intent

Deliver explicit behavior.

### Non-goals

No unrelated migration.

### Acceptance

- S-1: Visible result is checked.

## Decisions

- Scope and behavior confirmed.

## Risks

- R-1: Existing behavior could regress (S-1).

## Deltas

${deltas}

## Plan

Update source and test behavior; no process tooling.

- [x] S-1: Implement and test the behavior.
  - Commit: 76bb34ad

## Authorization

**Plan review**: ${reviewDisposition}
${
  reviewSelection === null
    ? ''
    : `**Plan review selection**: ${reviewSelection}
`
}**Implementation**: ${implementationAuthorization}

`;
  const reviewedDigest = digest(before.split('## Authorization')[0]);
  const envelope = oraclePass(id, reviewedDigest);
  const verification = `## Verification\n\n**Reviewer**: oracle\n**Independent from implementer**: Yes\n**Verdict**: PASS\n**Reviewed record SHA-256**: ${reviewedDigest}\n\n- S-1: PASS | pnpm test | behavior observed\n- Source: source.txt | sha256:${digest('verified implementation\n')}\n${reviewedSpecs.length ? `${reviewedSpecs.join('\n')}\n` : ''}\n**Archive**: READY\n`;
  const boundVerification = includeEnvelope
    ? verification.replace(
        '**Archive**: READY',
        `**Oracle envelope**:

${envelope}

**Archive**: READY`,
      )
    : verification;
  writeFileSync(change, before + boundVerification);
  return {
    root,
    change,
    id,
    before,
    verification: boundVerification,
    envelope,
  };
}
function envelopeOnly(verification: string) {
  return verification.replace(
    /^\*\*(?:Reviewer|Independent from implementer|Verdict|Reviewed record SHA-256)\*\*:.*\r?\n/gm,
    '',
  );
}

const focusedMode = '**Final review mode**: root-focused';
function trackedRecord() {
  const f = fixture('tracked', '- None.', {}, 'NOT_REQUESTED', null);
  const text = (f.before + envelopeOnly(f.verification))
    .replace('**Risk**: high', '**Risk**: low')
    .replace('- R-1: Existing behavior could regress (S-1).', '- None.')
    .replace('- Scope and behavior confirmed.', focusedMode)
    .replace(`**Oracle envelope**:\n\n${f.envelope}`, '');
  return { ...f, text };
}

describe('explicit root checks for low-risk tracked work', () => {
  test('allows focused evidence without claiming independent approval', () => {
    const { change, text } = trackedRecord();
    writeFileSync(change, text);
    for (const stage of ['plan', 'verify', 'archive'])
      expect(validate(change, stage).report.errors).toEqual([]);
  });

  test.each([
    ['**Risk**: low', '**Risk**: high'],
    ['**Risk**: low', '**Risk**: medium'],
    ['**Risk**: low', '**Risk**: low\n**Risk**: high'],
    ['- None.', '- R-1: Public contract (S-1).'],
    ['- None.', '- None.\n  - R-1: Public contract (S-1).'],
    [focusedMode, ''],
    [focusedMode, `${focusedMode}\n${focusedMode}`],
    [focusedMode, `<!--\n${focusedMode}\n-->`],
    [focusedMode, `${focusedMode}\n**Verdict**: PASS`],
    [focusedMode, `${focusedMode}\n**Oracle envelope**:`],
    [focusedMode, `${focusedMode}\n**Standalone review**:`],
    ['## Risks', '<!--\n## Risks'],
    ['**Implementation**: AUTHORIZED', '**Implementation**: PENDING'],
    [
      '**Implementation**: AUTHORIZED',
      '**Implementation**: AUTHORIZED\n**Implementation**: DENIED',
    ],
    [
      '**Implementation**: AUTHORIZED',
      '**Implementation**: PENDING\n<!--\n**Implementation**: AUTHORIZED\n-->',
    ],
    [
      '**Implementation**: AUTHORIZED',
      '<!--\n**Implementation**: AUTHORIZED\n-->',
    ],
    [
      '**Plan review**: NOT_REQUESTED',
      '**Plan review**: NOT_REQUESTED\n**Plan review**: REJECT',
    ],
    ['## Verification', '<!--\n## Verification'],
    ['## Verification', '~~~\n## Verification'],
    ['## Authorization', '<pre>\n## Authorization'],
    ['- Source: source.txt', '<!--\n- Source: source.txt'],
    ['**Archive**: READY', '**Archive**: READY\n**Archive**: PENDING'],
    ['**Archive**: READY', '<!--\n**Archive**: READY\n-->'],
    ['- [x] S-1:', '- [ ] S-1:'],
    ['PASS | pnpm test | behavior observed', 'PASS | pnpm test | TBD'],
    ['**Archive**: READY', '**Archive**: PENDING'],
  ])('rejects ambiguous or incomplete evidence %s → %s', (from, to) => {
    const { change, text } = trackedRecord();
    writeFileSync(change, text.replace(from, to));
    expect(validate(change, 'archive').report.valid).toBe(false);
  });

  test('does not trust a source hidden behind visible acceptance evidence', () => {
    const { change, text } = trackedRecord();
    writeFileSync(
      change,
      text.replace(/^- Source: .+$/m, (line) => `<!--\n${line}\n-->`),
    );
    expect(validate(change, 'archive').report.valid).toBe(false);
  });

  test('rejects mixed Oracle outcomes and stale reviewed inputs', () => {
    const { change, text, root, envelope } = trackedRecord();
    writeFileSync(change, text + envelope.replace('PASS', 'FAIL'));
    expect(validate(change, 'archive').report.valid).toBe(false);
    writeFileSync(change, text);
    writeFileSync(join(root, 'source.txt'), 'changed');
    expect(validate(change, 'archive').report.errors).toContainEqual(
      expect.objectContaining({ code: 'SDD-VERIFICATION-SOURCE' }),
    );
  });
});

function validate(change: string, through = 'plan') {
  const result = spawnSync(
    process.execPath,
    [script, '--change', change, '--through', through, '--json'],
    { windowsHide: true, encoding: 'utf8' },
  );
  return {
    ...result,
    report: JSON.parse(result.stdout) as {
      valid: boolean;
      changeId?: string;
      recordPath?: string;
      warnings: { code: string }[];
      errors: { code: string }[];
    },
  };
}
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

describe('resume hints for the selected active record', () => {
  test('identifies a repeated S-n by its position and sends complete work to verification', () => {
    const f = fixture();
    expect(validate(f.change).report).toMatchObject({
      resume: { next: 'verify' },
    });
    writeFileSync(
      f.change,
      f.before.replace(
        '## Authorization',
        '- [ ] S-1: Reconcile the next unit.\n- [ ] S-1: Later unit.\n\n## Authorization',
      ) + f.verification,
    );
    expect(validate(f.change).report).toMatchObject({
      resume: { next: 'check-unit', task: 2, acceptance: 'S-1' },
    });
    expect(validate(f.change, 'verify').report).not.toHaveProperty('resume');
  });

  test.each([
    ['pending', '**Implementation**: PENDING'],
    ['denied', '**Implementation**: DENIED'],
    ['conflict', '**Implementation**: AUTHORIZED\n**Implementation**: DENIED'],
    ['hidden', '<!--\n**Implementation**: AUTHORIZED\n-->'],
    [
      'incompatible review',
      '**Implementation**: AUTHORIZED\n**Plan review**: REJECT',
    ],
  ])('does not offer work with %s permission', (_label, auth) => {
    const f = fixture();
    writeFileSync(
      f.change,
      f.before
        .replace('**Implementation**: AUTHORIZED', auth)
        .replace('- [x]', '- [ ]'),
    );
    expect(validate(f.change).report).toMatchObject({
      resume: { next: 'resolve-authorization' },
    });
  });

  test('never treats hidden or malformed task rows as resumable', () => {
    const f = fixture();
    writeFileSync(
      f.change,
      f.before
        .replace('- [x]', '<!--\n- [ ]')
        .replace('## Authorization', '-->\n## Authorization'),
    );
    expect(validate(f.change).report).toMatchObject({
      resume: { next: 'reconcile-plan' },
    });
    writeFileSync(f.change, f.before.replace('- [x]', '- [?]'));
    expect(validate(f.change).report).not.toHaveProperty('resume');
  });
});

describe('ID-named SDD validator', () => {
  test.each([
    ['## Oracle result', false],
    ['### Oracle result', true],
  ])('archive validates an envelope after %s according to its heading level', (heading, valid) => {
    const f = fixture();
    writeFileSync(
      f.change,
      f.before +
        f.verification.replace(
          '**Oracle envelope**:',
          `${heading}

**Oracle envelope**:`,
        ),
    );
    const result = validate(f.change, 'archive');
    expect(result.report.valid).toBe(valid);
    if (!valid)
      expect(result.report.errors.map(({ code }) => code)).toContain(
        'SDD-ORACLE-ENVELOPE-MISSING',
      );
  });

  test('archive rejects a missing Oracle envelope while verify remains unchanged', () => {
    const f = fixture(
      'example',
      '- None.',
      {},
      'SKIPPED',
      'EXPLICIT_SKIP',
      'AUTHORIZED',
      false,
    );
    expect(validate(f.change, 'verify').report.valid).toBe(true);
    expect(
      validate(f.change, 'archive').report.errors.map(({ code }) => code),
    ).toContain('SDD-ORACLE-ENVELOPE-MISSING');
  });

  test('archive counts a FAIL envelope hidden after a heading in an example', () => {
    const f = fixture();
    writeFileSync(
      f.change,
      f.before +
        f.verification.replace(
          '**Archive**: READY',
          `\`\`\`\`markdown
## Hidden heading
${f.envelope.replace('"verdict":"PASS"', '"verdict":"FAIL"')}
\`\`\`\`

**Archive**: READY`,
        ),
    );
    expect(
      validate(f.change, 'archive').report.errors.map((e) => e.code),
    ).toContain('SDD-ORACLE-ENVELOPE-DUPLICATE');
  });

  test.each([
    ['backtick', '````markdown', '````'],
    ['tilde', '~~~~markdown', '~~~~~'],
  ])('archive rejects a %s literal example beside the genuine envelope', (_name, start, end) => {
    const f = fixture();
    writeFileSync(
      f.change,
      f.before +
        f.verification.replace(
          '**Oracle envelope**:',
          `${start}\n**Oracle envelope**:\n\n${f.envelope}\n- S-99: FAIL | example\n- Source: missing.txt | absent\n${end}\n\n**Oracle envelope**:`,
        ),
    );
    expect(
      validate(f.change, 'archive').report.errors.map((e) => e.code),
    ).toContain('SDD-ORACLE-ENVELOPE-DUPLICATE');
  });

  test.each([
    '> ',
    '- ',
    '1. ',
    '    ',
    '> - ',
  ])('archive counts a %s prefixed example anywhere in the record', (prefix) => {
    const f = fixture();
    writeFileSync(
      f.change,
      f.before +
        f.verification +
        `\n${prefix}${f.envelope.split('\n').join(`\n${prefix}`)}\n`,
    );
    expect(
      validate(f.change, 'archive').report.errors.map((e) => e.code),
    ).toContain('SDD-ORACLE-ENVELOPE-DUPLICATE');
  });

  test.each([
    'before Authorization',
    'after a different H2',
  ])('archive counts a second marker %s', (position) => {
    const f = fixture();
    const text = f.before + f.verification;
    writeFileSync(
      f.change,
      position === 'before Authorization'
        ? text.replace(
            '## Authorization',
            '**Oracle envelope**:\n\n## Authorization',
          )
        : `${text}\n**Oracle envelope**:\n`,
    );
    expect(
      validate(f.change, 'archive').report.errors.map((e) => e.code),
    ).toContain('SDD-ORACLE-ENVELOPE-DUPLICATE');
  });

  test.each([
    'before Authorization',
    'after a different H2',
    'inside Authorization',
  ])('archive refuses a single binding %s', (position) => {
    const f = fixture();
    const binding = `**Oracle envelope**:\n\n${f.envelope}\n\n`;
    const text = (f.before + f.verification).replace(binding, '');
    writeFileSync(
      f.change,
      position === 'before Authorization'
        ? text.replace('## Authorization', `${binding}## Authorization`)
        : position === 'inside Authorization'
          ? text.replace('## Verification', `${binding}## Verification`)
          : `${text}
## Other

${binding}`,
    );
    expect(
      validate(f.change, 'archive').report.errors.map((e) => e.code),
    ).toContain('SDD-ORACLE-ENVELOPE-MISSING');
  });

  test.each([
    '## verification',
    ' ## Verification',
    '## Verification ',
  ])('archive requires exact placement heading %s', (heading) => {
    const f = fixture();
    const canonical = '## Verification';
    writeFileSync(
      f.change,
      f.before + f.verification.replace(canonical, heading),
    );
    expect(
      validate(f.change, 'archive').report.errors.map(({ code }) => code),
    ).toContain('SDD-ORACLE-ENVELOPE-MISSING');
  });

  test('archive refuses a block that closes after an intervening H2', () => {
    const f = fixture();
    writeFileSync(
      f.change,
      f.before +
        f.verification.replace(
          `${f.envelope}\n\n**Archive**: READY`,
          `${f.envelope.slice(0, -3)}## Other\n\`\`\``,
        ),
    );
    expect(
      validate(f.change, 'archive').report.errors.map(({ code }) => code),
    ).toContain('SDD-ORACLE-ENVELOPE-MISSING');
  });

  test('a leading BOM is retained in the reviewed digest but ignored for line matching', () => {
    const f = fixture();
    const oldDigest = digest(f.before.split('## Authorization')[0]);
    const newDigest = digest(`\uFEFF${f.before.split('## Authorization')[0]}`);
    writeFileSync(
      f.change,
      `\uFEFF${f.before}${f.verification}`.replaceAll(oldDigest, newDigest),
    );
    expect(validate(f.change, 'archive').report.valid).toBe(true);
  });

  test.each([
    ['tilde', '~~~thoth-result', '~~~'],
    ['long backtick', '````thoth-result', '````'],
    ['indented', '  ```thoth-result', '  ```'],
    ['extra space', '``` thoth-result', '```'],
    ['trailing info space', '```thoth-result ', '```'],
  ])('archive rejects a top-level %s envelope fence unchanged', (_name, start, end) => {
    const f = fixture();
    writeFileSync(
      f.change,
      f.before +
        f.verification.replace(
          f.envelope,
          f.envelope.replace('```thoth-result', start).replace(/```$/, end),
        ),
    );
    const result = validate(f.change, 'archive');
    expect(result.report.valid).toBe(false);
    expect(result.report.errors.map(({ code }) => code)).toContain(
      'SDD-ORACLE-ENVELOPE-INVALID',
    );
    expect(result.stdout).toContain('ENVELOPE_FORMAT');
  });

  test.each([
    [
      'marker inside a text fence',
      (f: ReturnType<typeof fixture>) =>
        f.verification.replace(
          '**Oracle envelope**:',
          '```text\n**Oracle envelope**:\n```',
        ),
      'MISSING',
    ],
    [
      'intervening prose',
      (f: ReturnType<typeof fixture>) =>
        f.verification.replace(
          '**Oracle envelope**:',
          '**Oracle envelope**:\nNot adjacent.',
        ),
      'MISSING',
    ],
    [
      'extra info string',
      (f: ReturnType<typeof fixture>) =>
        f.verification.replace('```thoth-result', '```thoth-result json'),
      'INVALID',
    ],
    [
      'short closing fence',
      (f: ReturnType<typeof fixture>) =>
        f.verification.replace('```thoth-result', '````thoth-result'),
      'INVALID',
    ],
    [
      'mismatched closing character',
      (f: ReturnType<typeof fixture>) =>
        f.verification.replace(f.envelope, f.envelope.replace(/```$/, '~~~')),
      'INVALID',
    ],
  ])('archive rejects %s with fence-aware extraction', (_name, mutate, suffix) => {
    const f = fixture();
    writeFileSync(f.change, f.before + mutate(f));
    expect(
      validate(f.change, 'archive').report.errors.map((e) => e.code),
    ).toContain(`SDD-ORACLE-ENVELOPE-${suffix}`);
  });

  test.each([
    'FAIL',
    'PASS',
  ])('archive rejects a preceding %s envelope beside the marked PASS', (verdict) => {
    const f = fixture();
    writeFileSync(
      f.change,
      f.before +
        f.verification.replace(
          '**Oracle envelope**:',
          `${f.envelope.replace('"verdict":"PASS"', `"verdict":"${verdict}"`)}\n\n**Oracle envelope**:`,
        ),
    );
    expect(
      validate(f.change, 'archive').report.errors.map(({ code }) => code),
    ).toContain('SDD-ORACLE-ENVELOPE-DUPLICATE');
  });

  test.each([
    'THOTH-RESULT',
    'ThOtH-ReSuLt',
  ])('archive counts a second %s block as duplicate', (info) => {
    const f = fixture();
    writeFileSync(
      f.change,
      f.before +
        f.verification +
        `\n${f.envelope.replace('thoth-result', info)}\n`,
    );
    const result = validate(f.change, 'archive');
    expect(result.report.valid).toBe(false);
    expect(result.report.errors.map(({ code }) => code)).toContain(
      'SDD-ORACLE-ENVELOPE-DUPLICATE',
    );
  });

  test('archive rejects duplicate envelope blocks', () => {
    const f = fixture();
    writeFileSync(
      f.change,
      f.before +
        f.verification.replace(
          f.envelope,
          `${f.envelope}

${f.envelope}`,
        ),
    );
    expect(
      validate(f.change, 'archive').report.errors.map(({ code }) => code),
    ).toContain('SDD-ORACLE-ENVELOPE-DUPLICATE');
  });

  test.each([
    ['canonical', '```thoth-result', '```', '\n'],
    ['uppercase info', '```THOTH-RESULT', '```', '\n'],
    ['mixed-case info', '```ThOtH-ReSuLt', '```', '\n'],
    ['CRLF', '```thoth-result', '```', '\r\n'],
    ['tilde', '~~~thoth-result', '~~~', '\n'],
    ['long backtick', '````thoth-result', '````', '\n'],
    ['indented', '   ```thoth-result', '   ```', '\n'],
    ['leading info space', '``` thoth-result', '```', '\n'],
    ['trailing info space', '```thoth-result ', '```', '\n'],
    ['extra info', '```thoth-result json', '```', '\n'],
    ['info prefix', '```thoth-result-example', '```', '\n'],
    ['closing space', '```thoth-result', '``` ', '\n'],
    ['long closing fence', '```thoth-result', '````', '\n'],
  ])('archive acceptance matches validate-result for %s blocks', (_name, start, end, newline) => {
    const f = fixture();
    const block = f.envelope
      .replace('```thoth-result', start)
      .replace(/```$/, end)
      .replace(/\n/g, newline);
    const direct = spawnSync(
      process.execPath,
      [
        join(process.cwd(), 'skills/thoth-sdd/scripts/validate-result.mjs'),
        '--review-kind',
        'final-verification',
        '--record-sha256',
        digest(f.before.split('## Authorization')[0]),
      ],
      { windowsHide: true, encoding: 'utf8', input: block },
    );
    expect(direct.status).not.toBeNull();
    const directReport = JSON.parse(direct.stdout) as { valid: boolean };
    writeFileSync(
      f.change,
      f.before + f.verification.replace(f.envelope, block),
    );
    expect(validate(f.change, 'archive').report.valid).toBe(directReport.valid);
  });

  test('the template envelope placeholder remains compatible with verify', () => {
    const f = fixture();
    const template = readFileSync(
      join(process.cwd(), 'skills/thoth-sdd/templates/change.md'),
      'utf8',
    );
    expect(template).toMatch(
      /\*\*Oracle envelope\*\*:\s*```thoth-result\r?\nPENDING\r?\n```/,
    );
    const verification = template
      .slice(template.indexOf('## Verification'))
      .replace(/^- Source:.*\r?\n/gm, '')
      .replace(
        '**Archive**: PENDING',
        `- Source: source.txt | sha256:${digest('verified implementation\n')}\n\n**Archive**: READY`,
      );
    writeFileSync(f.change, f.before + verification);
    expect(validate(f.change, 'verify').report.valid).toBe(true);
  });

  test.each([
    [
      'marker with no block',
      (f: ReturnType<typeof fixture>) => f.verification.replace(f.envelope, ''),
      'MISSING',
    ],
    [
      'block without marker',
      (f: ReturnType<typeof fixture>) =>
        f.verification.replace('**Oracle envelope**:', ''),
      'MISSING',
    ],
    [
      'block before marker',
      (f: ReturnType<typeof fixture>) =>
        f.verification.replace(
          `**Oracle envelope**:\n\n${f.envelope}`,
          `${f.envelope}\n\n**Oracle envelope**:`,
        ),
      'MISSING',
    ],
    [
      'block outside Verification',
      (f: ReturnType<typeof fixture>) =>
        f.verification
          .replace(f.envelope, '')
          .replace('**Archive**: READY', `**Archive**: READY\n\n${f.envelope}`),
      'MISSING',
    ],
    [
      'duplicate marker',
      (f: ReturnType<typeof fixture>) =>
        f.verification.replace(
          '**Oracle envelope**:',
          '**Oracle envelope**:\n**Oracle envelope**:',
        ),
      'DUPLICATE',
    ],
    [
      'unterminated block',
      (f: ReturnType<typeof fixture>) =>
        f.verification.replace(f.envelope, f.envelope.slice(0, -3)),
      'INVALID',
    ],
  ])('archive rejects %s', (_name, mutate, suffix) => {
    const f = fixture();
    writeFileSync(f.change, f.before + mutate(f));
    expect(
      validate(f.change, 'archive').report.errors.map(({ code }) => code),
    ).toContain(`SDD-ORACLE-ENVELOPE-${suffix}`);
  });

  test.each([
    [
      'invalid JSON',
      (block: string) => block.replace('"schemaVersion":1', '"schemaVersion":'),
      'INVALID',
    ],
    [
      'wrong review kind',
      (block: string) => block.replace('final-verification', 'plan-review'),
      'INVALID',
    ],
    [
      'non-PASS verdict',
      (block: string) => block.replace('"verdict":"PASS"', '"verdict":"FAIL"'),
      'NOT-PASS',
    ],
    [
      'wrong record',
      (block: string) =>
        block.replace('.thoth/changes/example.md', '.thoth/changes/other.md'),
      'RECORD-MISMATCH',
    ],
    [
      'wrong digest',
      (block: string) =>
        block.replace(
          /"reviewedRecordSha256":"[a-f0-9]{64}"/,
          `"reviewedRecordSha256":"${'0'.repeat(64)}"`,
        ),
      'DIGEST-MISMATCH',
    ],
  ])('archive rejects %s in the embedded envelope', (_name, mutate, suffix) => {
    const f = fixture();
    writeFileSync(
      f.change,
      f.before +
        envelopeOnly(f.verification).replace(f.envelope, mutate(f.envelope)),
    );
    const result = validate(f.change, 'archive');
    expect(result.report.valid).toBe(false);
    expect(result.report.errors.map(({ code }) => code)).toContain(
      `SDD-ORACLE-ENVELOPE-${suffix}`,
    );
    if (suffix === 'INVALID') {
      expect(result.stdout).toMatch(/JSON_SYNTAX|REVIEW_KIND_MISMATCH/);
    }
  });

  test('accepts a bound PASS envelope without duplicate Verification fields at archive', () => {
    const f = fixture();
    writeFileSync(f.change, f.before + envelopeOnly(f.verification));
    expect(validate(f.change, 'archive').report.errors).toEqual([]);
  });

  test.each([
    ['**Reviewer**: oracle', '**Reviewer**: worker'],
    [
      '**Independent from implementer**: Yes',
      '**Independent from implementer**: No',
    ],
  ])('rejects contradictory legacy reviewer metadata (%s)', (field, contradiction) => {
    const f = fixture();
    writeFileSync(
      f.change,
      f.before + f.verification.replace(field, contradiction),
    );
    expect(
      validate(f.change, 'archive').report.errors.map(({ code }) => code),
    ).toEqual(['SDD-VERIFICATION']);
  });

  test.each([
    ['a literal HTML comment opener', 'The quoted request mentioned <!--.'],
    ['an unclosed backtick fence', 'The quoted request included:\n\n```'],
  ])('checks Verification coverage when Log contains %s', (_name, request) => {
    const f = fixture();
    const before = f.before.replace(
      'Please deliver explicit behavior.',
      request,
    );
    const envelope = oraclePass(
      f.id,
      digest(before.split('## Authorization')[0]),
    );
    const verification = envelopeOnly(f.verification).replace(
      f.envelope,
      envelope,
    );
    writeFileSync(f.change, before + verification);

    expect(validate(f.change, 'archive').report.errors).toEqual([]);
  });

  test.each([
    [
      'grouped PASS evidence',
      '- S-1, S-2: PASS | pnpm test | behavior observed',
      true,
    ],
    [
      'grouped with overlapping evidence',
      '- S-1, S-2: PASS | pnpm test | behavior observed\n- S-1: PASS | smoke test | output checked',
      true,
    ],
    [
      'grouped evidence plus a check with an inline-code pipe',
      '- S-1, S-2: PASS | pnpm test | behavior observed\n- S-1: PASS | `a | b` | output checked',
      true,
    ],
    [
      'pipes in a longer code span with a shorter backtick run and a literal comment opener',
      '- S-1, S-2: PASS | ``echo `<!-- a | b`` | output checked',
      true,
    ],
    [
      'an unmatched backtick before an extra field separator',
      '- S-1, S-2: PASS | pnpm test | `a | b',
      false,
    ],
    ['only S-1', '- S-1: PASS | pnpm test | behavior observed', false],
    ['PENDING evidence', '- S-1, S-2: PASS | pnpm test | PENDING', false],
    ['empty fields', '- S-1, S-2: PASS |  | ', false],
    ['delimiter-only fields', '- S-1, S-2: PASS | || | ||', false],
    [
      'a grouped row with tag-only evidence',
      '- S-1, S-2: PASS | pnpm test | <br>',
      false,
    ],
    [
      'a grouped row with HTML-wrapped evidence',
      '- S-1, S-2: PASS | pnpm test | <b>tests pass</b>',
      true,
    ],
    [
      'a grouped row with only entities and delimiters as evidence',
      '- S-1, S-2: PASS | pnpm test | &nbsp; || &#160; &#xA0;',
      false,
    ],
    [
      'a grouped row with an HTML-wrapped placeholder check',
      '- S-1, S-2: PASS | <span title="result > details">PENDING</span> | tests pass',
      false,
    ],
    [
      'a grouped row with a placeholder check',
      '- S-1: PASS | smoke test | output checked\n- S-1, S-2: PASS | **TBD** | behavior observed',
      false,
    ],
    [
      'a grouped row only inside a backtick fence',
      '````md\n```\n- S-1, S-2: PASS | pnpm test | behavior observed\n````',
      false,
    ],
    [
      'a grouped row only inside a tilde fence',
      '  ~~~md\n- S-1, S-2: PASS | pnpm test | behavior observed\n  ~~~',
      false,
    ],
    [
      'concrete grouped evidence after a fenced sample',
      '~~~md\n- S-1, S-2: PASS | TBD | PENDING\n~~~\n- S-1, S-2: PASS | pnpm test | behavior observed',
      true,
    ],
    [
      'a grouped row after a non-closing fence with a nonbreaking space',
      '~~~md\n~~~\u00a0\n- S-1, S-2: PASS | pnpm test | behavior observed\n~~~',
      false,
    ],
    [
      'a grouped row only inside a multiline HTML comment',
      '<!--\n\n- S-1, S-2: PASS | pnpm test | behavior observed\n-->',
      false,
    ],
    [
      'a grouped row only inside a single-line HTML comment',
      '<!-- - S-1, S-2: PASS | pnpm test | behavior observed -->',
      false,
    ],
    [
      'a grouped row with evidence only inside an inline HTML comment',
      '- S-1, S-2: PASS | pnpm test | <!-- behavior observed -->',
      false,
    ],
    [
      'a grouped row only inside a pre block spanning blank lines',
      '<PRE class="sample">\n\n- S-1, S-2: PASS | pnpm test | behavior observed\n</PRE>',
      false,
    ],
    [
      'a grouped row only inside a details block',
      ' <details open>\n- S-1, S-2: PASS | pnpm test | behavior observed\n</details>',
      false,
    ],
    [
      'a grouped row only inside a custom HTML block after a heading',
      '### Example\n<sample-code data-test=">">\n- S-1, S-2: PASS | pnpm test | behavior observed\n</sample-code>',
      false,
    ],
    [
      'a grouped row only inside a CDATA block',
      '<![CDATA[\n- S-1, S-2: PASS | pnpm test | behavior observed\n]]>',
      false,
    ],
    [
      'a grouped row only in space-indented code',
      '    - S-1, S-2: PASS | pnpm test | behavior observed',
      false,
    ],
    [
      'a grouped row only in tab-indented code',
      '\t- S-1, S-2: PASS | pnpm test | behavior observed',
      false,
    ],
    [
      'a grouped row only in a nested list item',
      '- Sample:\n  - S-1, S-2: PASS | pnpm test | behavior observed',
      false,
    ],
    [
      'top-level asterisk evidence after a raw block and a single-line comment',
      '<details>\n- S-1, S-2: PASS | TBD | PENDING\n\n<!-- sample ended -->\n* S-1, S-2: PASS | pnpm test | behavior observed',
      true,
    ],
    [
      'non-PASS grouped evidence',
      '- S-1, S-2: FAIL | pnpm test | behavior observed',
      false,
    ],
    [
      'grouped with an unknown outcome',
      '- S-1, S-2, S-3: PASS | pnpm test | behavior observed',
      false,
    ],
  ])('checks Verification coverage with %s', (_name, evidence, valid) => {
    const f = fixture('grouped-evidence', '- None.', {}, 'NOT_REQUESTED', null);
    const before = f.before
      .replace(
        '- S-1: Visible result is checked.',
        '$&\n- S-2: Second result is checked.',
      )
      .replace('  - Commit: 76bb34ad', '- [x] S-2: Check the second result.');
    const envelope = oraclePass(
      f.id,
      digest(before.split('## Authorization')[0]),
    );
    const verification = envelopeOnly(f.verification)
      .replace(f.envelope, envelope)
      .replace('- S-1: PASS | pnpm test | behavior observed', evidence);
    writeFileSync(f.change, before + verification);
    expect(
      validate(f.change, 'archive').report.errors.map(({ code }) => code),
    ).toEqual(valid ? [] : ['SDD-VERIFICATION-COVERAGE']);
  });

  test('archive rejects a Verdict field that disagrees with the PASS envelope', () => {
    const f = fixture();
    writeFileSync(
      f.change,
      f.before +
        f.verification.replace('**Verdict**: PASS', '**Verdict**: FAIL'),
    );
    expect(
      validate(f.change, 'archive').report.errors.map(({ code }) => code),
    ).toContain('SDD-ORACLE-ENVELOPE-VERDICT-MISMATCH');
  });

  test('verify then embed then archive preserves the reviewed prefix digest', () => {
    const f = fixture(
      'example',
      '- None.',
      {},
      'SKIPPED',
      'EXPLICIT_SKIP',
      'AUTHORIZED',
      false,
    );
    const record = f.change;
    const prefixDigest = digest(
      readFileSync(record, 'utf8').split('## Authorization')[0],
    );
    expect(validate(f.change, 'verify').status).toBe(0);
    writeFileSync(
      record,
      readFileSync(record, 'utf8').replace(
        '**Archive**: READY',
        `**Oracle envelope**:\n\n${f.envelope}\n\n**Archive**: READY`,
      ),
    );
    expect(
      digest(readFileSync(record, 'utf8').split('## Authorization')[0]),
    ).toBe(prefixDigest);
    expect(validate(f.change, 'archive').status).toBe(0);
  });

  test.each([
    ['Authorization', '**Implementation**: AUTHORIZED'],
    ['Verification', '**Verdict**: PASS'],
    ['Archive readiness', '**Archive**: READY'],
  ])('keeps archive valid after %s-only bookkeeping edits following PASS', (section, field) => {
    const f = fixture();
    const record = f.change;
    expect(validate(f.change, 'archive').report.valid).toBe(true);
    writeFileSync(
      record,
      readFileSync(record, 'utf8').replace(
        field,
        `${field}\n\n- ${section} bookkeeping confirmed by root.`,
      ),
    );
    expect(validate(f.change, 'archive').report.valid).toBe(true);
  });

  test.each([
    ['annotated', (line: string) => `${line} (reviewed)`],
    ['duplicated', (line: string) => `${line}\n${line}`],
    ['duplicate-annotated', (line: string) => `${line}\n${line} (note)`],
    ['contradictory', () => `**Reviewed record SHA-256**: ${'0'.repeat(64)}`],
    [
      'uppercase',
      (line: string) =>
        line.replace(/[a-f0-9]{64}$/, (hex) => hex.toUpperCase()),
    ],
  ])('rejects a %s reviewed-record SHA line at archive', (_name, invalidLine) => {
    const f = fixture();
    writeFileSync(
      f.change,
      f.before +
        f.verification.replace(
          /^\*\*Reviewed record SHA-256\*\*: .*$/m,
          invalidLine,
        ),
    );
    const result = validate(f.change, 'archive');
    expect(result.report.valid).toBe(false);
    expect(result.report.errors.map(({ code }) => code)).toContain(
      'SDD-ORACLE-ENVELOPE-DIGEST-MISMATCH',
    );
  });

  test('rejects trailing whitespace on a SHA field at the end of Verification', () => {
    const f = fixture();
    const shaLine = f.verification.match(
      /^\*\*Reviewed record SHA-256\*\*: .*$/m,
    )?.[0];
    const reordered = f.verification.replace(`${shaLine}\n`, '');
    writeFileSync(f.change, `${f.before}${reordered}${shaLine} `);

    expect(
      validate(f.change, 'archive').report.errors.map(({ code }) => code),
    ).toEqual(['SDD-ORACLE-ENVELOPE-DIGEST-MISMATCH']);
  });

  test('Verification-only bookkeeping after Oracle PASS unblocks archive without a new digest', () => {
    const f = fixture(
      'verification-bookkeeping',
      '- None.',
      {},
      'NOT_REQUESTED',
      null,
    );
    const source = `- Source: source.txt | sha256:${digest(readFileSync(join(f.root, 'source.txt')))}`;
    const beforeVerification = f.before.replace(/^ {2}- Commit: .*\n/m, '');
    writeFileSync(
      f.change,
      `${beforeVerification}## Verification\n\n${source}\n`,
    );

    expect(validate(f.change, 'verify')).toMatchObject({
      status: 0,
      report: { valid: true, errors: [] },
    });
    expect(validate(f.change, 'archive')).toMatchObject({
      status: 1,
      report: {
        valid: false,
        errors: [
          { code: 'SDD-ORACLE-ENVELOPE-MISSING' },
          { code: 'SDD-VERIFICATION-COVERAGE' },
          { code: 'SDD-ARCHIVE-READINESS' },
        ],
      },
    });

    const reviewedRecord = readFileSync(f.change);
    const reviewedDigest = digest(
      reviewedRecord.subarray(0, reviewedRecord.indexOf('## Authorization')),
    );
    const envelope = oraclePass(f.id, reviewedDigest);
    const verification = `## Verification

- S-1: PASS | pnpm test | behavior observed
${source}

**Oracle envelope**:

${envelope}

**Archive**: READY
`;
    // The root leaves the completed Plan tasks and Authorization untouched.
    writeFileSync(f.change, beforeVerification + verification);
    expect(validate(f.change, 'archive')).toMatchObject({
      status: 0,
      report: { valid: true, errors: [] },
    });
  });

  test('verify accepts final-review and Archive placeholders with complete tasks and reviewed sources', () => {
    const f = fixture();
    const placeholders = f.verification
      .replace('**Reviewer**: oracle', '**Reviewer**: PENDING')
      .replace(
        '**Independent from implementer**: Yes',
        '**Independent from implementer**: PENDING',
      )
      .replace('**Verdict**: PASS', '**Verdict**: PENDING')
      .replace(
        /^\*\*Reviewed record SHA-256\*\*: .*$/m,
        '**Reviewed record SHA-256**: PENDING',
      )
      .replace(
        '- S-1: PASS | pnpm test | behavior observed',
        '- S-1: PENDING | check | evidence',
      )
      .replace('**Archive**: READY', '**Archive**: PENDING');
    writeFileSync(f.change, f.before + placeholders);

    expect(validate(f.change, 'verify').report.valid).toBe(true);
    const archive = validate(f.change, 'archive');
    expect(archive.report.errors.map(({ code }) => code)).toEqual([
      'SDD-VERIFICATION',
      'SDD-ORACLE-ENVELOPE-DIGEST-MISMATCH',
      'SDD-ORACLE-ENVELOPE-VERDICT-MISMATCH',
      'SDD-VERIFICATION-COVERAGE',
      'SDD-ARCHIVE-READINESS',
    ]);
  });

  test.each([
    'verify',
    'archive',
  ])('%s requires the case-sensitive Authorization heading', (gate) => {
    for (const replacement of ['## Approval', '## authorization']) {
      const f = fixture();
      writeFileSync(
        f.change,
        f.before.replace('## Authorization', replacement) + f.verification,
      );
      const result = validate(f.change, gate);
      expect(result.report.valid, replacement).toBe(false);
      expect(
        result.report.errors.map(({ code }) => code),
        replacement,
      ).toContain('SDD-AUTHORIZATION');
    }
  });

  test.each([
    ['the request', 'Deliver explicit behavior.', 'Deliver changed behavior.'],
    ['a Plan task', '  - Commit: 76bb34ad', '  - Commit: 014a9ee3'],
    ['boundary whitespace', '\n## Authorization', '\n\n## Authorization'],
  ])('archive rejects edits to %s before Authorization after PASS', (_surface, before, after) => {
    const f = fixture();
    const verification = envelopeOnly(f.verification);
    writeFileSync(f.change, f.before + verification);
    expect(validate(f.change, 'archive').report.valid).toBe(true);
    writeFileSync(f.change, f.before.replace(before, after) + verification);
    const result = validate(f.change, 'archive');
    expect(result.report.valid).toBe(false);
    expect(result.report.errors.map(({ code }) => code)).toEqual([
      'SDD-ORACLE-ENVELOPE-INVALID',
      'SDD-ORACLE-ENVELOPE-DIGEST-MISMATCH',
      'SDD-VERIFICATION-STALE',
    ]);
  });

  test.each([
    'verify',
    'archive',
  ])('%s rejects annotated Authorization after PASS', (gate) => {
    const annotated = fixture(
      'annotated-auth',
      '- None.',
      {},
      'OKAY (note)',
      'EXPLICIT_REVIEW',
    );
    expect(validate(annotated.change, 'plan').report.valid).toBe(true);
    expect(
      validate(annotated.change, gate).report.errors.map(({ code }) => code),
    ).toContain('SDD-AUTHORIZATION');
  });

  test('verify rejects incomplete tasks that are valid at plan', () => {
    const incomplete = fixture('incomplete');
    writeFileSync(
      incomplete.change,
      incomplete.before.replace('- [x] S-1:', '- [ ] S-1:') +
        incomplete.verification,
    );
    expect(validate(incomplete.change, 'plan').report.valid).toBe(true);
    expect(
      validate(incomplete.change, 'verify').report.errors.map(
        ({ code }) => code,
      ),
    ).toEqual(['SDD-TASK-INCOMPLETE']);
  });

  test('verify rejects stale, missing, and malformed reviewed implementation sources', () => {
    const f = fixture();
    writeFileSync(join(f.root, 'source.txt'), 'changed implementation\n');
    expect(
      validate(f.change, 'verify').report.errors.map(({ code }) => code),
    ).toEqual(['SDD-VERIFICATION-SOURCE']);

    writeFileSync(join(f.root, 'source.txt'), 'verified implementation\n');
    for (const replacement of ['', '- Source: source.txt | sha256:PENDING']) {
      writeFileSync(
        f.change,
        f.before +
          f.verification.replace(
            /^- Source: source.txt \| sha256:.*$/m,
            replacement,
          ),
      );
      expect(
        validate(f.change, 'verify').report.errors.map(({ code }) => code),
      ).toEqual(['SDD-VERIFICATION-SOURCE']);
    }
  });

  test.each([
    'NOT_REQUESTED',
    'OKAY',
  ])('accepts %s without plan-review selection at verify and archive', (disposition) => {
    const f = fixture('new-authorization', '- None.', {}, disposition, null);
    writeFileSync(
      f.change,
      `${f.before}- Implementation was authorized by the request.\n\n${f.verification}`,
    );
    for (const gate of ['verify', 'archive']) {
      expect(validate(f.change, gate).report.errors).toEqual([]);
    }
  });

  test.each([
    'verify',
    'archive',
  ])('enforces legacy plan-review selection consistency at %s', (gate) => {
    const invalidSelections = [
      ['missing', 'SKIPPED', null],
      ['placeholder', 'SKIPPED', 'PENDING'],
      ['unsupported', 'OKAY', 'DECLINED'],
      [
        'duplicate',
        'SKIPPED',
        'EXPLICIT_SKIP\n**Plan review selection**: EXPLICIT_REVIEW',
      ],
      ['one-empty-default', 'OKAY', 'DEFAULT_REVIEW_AFTER_1'],
      ['two-empty-default', 'OKAY', 'DEFAULT_REVIEW_AFTER_2'],
      ['review-selected-but-skipped', 'SKIPPED', 'EXPLICIT_REVIEW'],
      ['skip-selected-but-reviewed', 'OKAY', 'EXPLICIT_SKIP'],
      ['default-review-but-skipped', 'SKIPPED', 'DEFAULT_REVIEW_AFTER_3'],
    ] as const;

    for (const [id, disposition, selection] of invalidSelections) {
      const f = fixture(id, '- None.', {}, disposition, selection);
      const result = validate(f.change, gate);

      expect(result.report.valid, id).toBe(false);
      expect(
        result.report.errors.map(({ code }) => code),
        id,
      ).toContain('SDD-REVIEW-SELECTION');
    }
  });

  test.each([
    ['OKAY', 'EXPLICIT_REVIEW'],
    ['OKAY', 'DEFAULT_REVIEW_AFTER_3'],
    ['SKIPPED', 'EXPLICIT_SKIP'],
  ])('accepts legacy %s with selection %s at verify and archive', (disposition, selection) => {
    const f = fixture(
      'legacy-authorization',
      '- None.',
      {},
      disposition,
      selection,
    );
    for (const gate of ['verify', 'archive']) {
      expect(validate(f.change, gate).report.errors).toEqual([]);
    }
  });

  test('permits the initial review-selection placeholder at plan', () => {
    const f = fixture(
      'pending-review-selection',
      '- None.',
      {},
      'PENDING',
      'PENDING',
      'PENDING',
    );

    expect(validate(f.change, 'plan').report.valid).toBe(true);
    expect(
      validate(f.change, 'archive').report.errors.map(({ code }) => code),
    ).toContain('SDD-REVIEW-SELECTION');
  });

  test('a template-derived record permits Authorization and Verification placeholders at plan', () => {
    const f = fixture();
    const template = readFileSync(
      join(process.cwd(), 'skills/thoth-sdd/templates/change.md'),
      'utf8',
    );
    expect(template.match(/^## .+$/gm)).toEqual([
      '## Log',
      '## Specs',
      '## Decisions',
      '## Risks',
      '## Deltas',
      '## Plan',
      '## Authorization',
      '## Verification',
    ]);
    expect(template).not.toMatch(/^ {2}- Commit:/m);
    expect(template).not.toMatch(
      /^\*\*(?:Plan review selection|Reviewer|Independent from implementer|Verdict|Reviewed record SHA-256)\*\*:/m,
    );
    const prepared = template
      .replace('# Change: <id>', `# Change: ${f.id}`)
      .replace('<local|coordinated|cross-cutting>', 'coordinated')
      .replace('<low|medium|high>', 'low')
      .replace('<low|medium|high>', 'low')
      .replace(
        /^TBD: .*$/gm,
        'Accepted behavior and focused checks are concrete.',
      )
      .replace(/^- PENDING: .*$/gm, '- Material choices are settled.')
      .replace('- S-1: TBD', '- S-1: Visible result is checked.')
      .replace(
        '- R-1: TBD (S-1)',
        '- R-1: Existing behavior could regress (S-1).',
      )
      .replace('- [ ] S-1: TBD', '- [ ] S-1: Implement and test the behavior.');
    writeFileSync(f.change, prepared);

    expect(validate(f.change, 'plan').report.errors).toEqual([]);
  });

  test('validates one substantial record and locates it by its known ID', () => {
    const f = fixture();
    for (const gate of ['explore', 'plan', 'verify', 'archive'])
      expect(validate(f.change, gate).report.valid, gate).toBe(true);
    expect(validate(f.change).report).toMatchObject({
      changeId: 'example',
      recordPath: f.change,
    });
  });

  test('explore checks only header and Log, while plan requires task coverage', () => {
    const f = fixture();
    writeFileSync(f.change, f.before.split('## Specs')[0]);
    expect(validate(f.change, 'explore').status).toBe(0);
    writeFileSync(f.change, f.before.replace(/^- \[x\] S-1: .*$/m, ''));
    for (const gate of ['plan', 'verify', 'archive']) {
      const result = validate(f.change, gate);
      expect(result.status).toBe(1);
      expect(result.report.errors.map(({ code }) => code)).toContain(
        'SDD-SPEC-COVERAGE',
      );
    }
  });

  test('requires a plan approach and accepts explicitly risk-free plans', () => {
    const f = fixture();
    const noRisks = f.before.replace(
      '- R-1: Existing behavior could regress (S-1).',
      '- None.',
    );
    writeFileSync(f.change, noRisks);
    expect(validate(f.change, 'plan').report.errors).toEqual([]);
    writeFileSync(
      f.change,
      noRisks.replace(
        'Update source and test behavior; no process tooling.',
        '',
      ),
    );
    expect(
      validate(f.change, 'plan').report.errors.map(({ code }) => code),
    ).toContain('SDD-SECTION');
  });

  test.each([
    'specify',
    'clarify',
    'tasks',
    'checklist',
    'ready',
    'closeout',
  ])('rejects retired stage %s', (gate) => {
    const f = fixture();
    const result = spawnSync(
      process.execPath,
      [script, '--change', f.change, '--through', gate],
      { encoding: 'utf8' },
    );
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('explore|plan|verify|archive');
  });

  test.each([
    [
      'R-1: Existing behavior could regress (S-1).',
      'R-1: No citation.',
      'SDD-RISK-CITATION',
    ],
    [
      'R-1: Existing behavior could regress (S-1).',
      'R-1: Unknown (S-2).',
      'SDD-RISK-CITATION',
    ],
    [
      'R-1: Existing behavior could regress (S-1).',
      'R-1: Known and unknown (S-1, S-2).',
      'SDD-RISK-CITATION',
    ],
    [
      'S-1: Visible result is checked.',
      'S-1: Defined once.\n- S-1: Repeated.',
      'SDD-ACCEPTANCE',
    ],
    ['[x] S-1:', '[x] S-2:', 'SDD-SPEC-COVERAGE'],
  ])('plan rejects invalid acceptance or citation: %s -> %s', (original, replacement, code) => {
    const f = fixture();
    writeFileSync(f.change, f.before.replace(original, replacement));
    expect(validate(f.change).report.errors.map(({ code }) => code)).toContain(
      code,
    );
  });

  test('accepts ordinary prose and code containing former unresolved words', () => {
    const f = fixture();
    const prose =
      'Use the todo tool for pending questions about unknown flags; ask via `ask_orchestrator` and document unresolved errors.';
    const prepared = f.before
      .replace('Inspected source and constraints.', prose)
      .replace('Deliver explicit behavior.', prose)
      .replace('No unrelated migration.', prose)
      .replace('Visible result is checked.', prose)
      .replace('Scope and behavior confirmed.', prose)
      .replace('Update source and test behavior; no process tooling.', prose)
      .replace('Implement and test the behavior.', prose);
    writeFileSync(f.change, prepared);

    const result = validate(f.change);
    expect(result.report.errors).toEqual([]);
    expect(result.status).toBe(0);
  });

  test.each([
    ['section line', 'Deliver explicit behavior.', 'SDD-SECTION'],
    ['task row', 'Implement and test the behavior.', 'SDD-SPEC-COVERAGE'],
    ['S description', 'Visible result is checked.', 'SDD-ACCEPTANCE'],
    ['Decisions', 'Scope and behavior confirmed.', 'SDD-DECISION'],
  ])('rejects leading template markers in %s', (_surface, original, code) => {
    const f = fixture();
    for (const marker of [
      'TBD',
      'tbd: define behavior',
      'PENDING:',
      'pending: ask product owner',
      '**PENDING**',
      '__pending:__ resolve choice',
    ]) {
      writeFileSync(f.change, f.before.replace(original, marker));
      expect(
        validate(f.change).report.errors.map(({ code }) => code),
        marker,
      ).toContain(code);
    }
  });

  test.each([
    'TBD   ',
    '**pending**   ',
    '- **pending:** choose behavior',
    '* [ ] **pending:** choose behavior',
    '+ __pending:__ choose behavior',
    '1. **pending:** choose behavior',
    '2) [x] pending: choose behavior',
    '- [ ] S-1: **pending:** choose behavior',
    'Concrete introduction.\n  - pending: choose behavior',
    'Concrete behavior still has a TBD detail.',
  ])('rejects positional and uppercase markers in section content: %s', (content) => {
    const f = fixture();
    writeFileSync(
      f.change,
      f.before.replace('Deliver explicit behavior.', content),
    );
    expect(validate(f.change).report.errors.map(({ code }) => code)).toContain(
      'SDD-SECTION',
    );
  });

  test.each([
    'pending questions are recorded.',
    'PENDING questions are recorded.',
    'tbd means to be determined.',
    'ask the owner about unknown flags.',
    'todo tool behavior is tested.',
    'unknown flags are rejected.',
    'unresolved errors are reported.',
    '`pending` is a code value.',
    '`PENDING:` is a code value.',
    '`tbd:` is a code value.',
    'ask_orchestrator handles questions.',
    'A mid-sentence PENDING: label is prose.',
    'TBD_identifier is an identifier.',
    'PENDING_identifier is an identifier.',
  ])('accepts prose and identifiers without a placeholder marker: %s', (content) => {
    const f = fixture();
    writeFileSync(
      f.change,
      f.before.replace('Deliver explicit behavior.', content),
    );
    expect(validate(f.change).report.valid).toBe(true);
  });

  test.each([
    ['explore', 'SDD-SECTION'],
    ['plan', 'SDD-DECISION'],
    ['verify', 'SDD-AUTHORIZATION'],
    ['archive', 'SDD-AUTHORIZATION'],
  ])('rejects untouched template placeholders at %s', (gate, code) => {
    const f = fixture();
    const template = readFileSync(
      join(process.cwd(), 'skills/thoth-sdd/templates/change.md'),
      'utf8',
    ).replace('# Change: <id>', `# Change: ${f.id}`);
    writeFileSync(f.change, template);
    const result = validate(f.change, gate);
    expect(result.status).toBe(1);
    expect(result.report.errors.map(({ code }) => code)).toContain(code);
  });

  test('blocks unresolved material intent instead of passing plan', () => {
    const f = fixture();
    const path = f.change;
    const unresolved = f.before.replace(
      'Scope and behavior confirmed.',
      'PENDING: ask product owner about behavior.',
    );
    writeFileSync(path, unresolved + f.verification);
    for (const gate of ['plan', 'verify', 'archive'])
      expect(validate(f.change, gate).report.valid, gate).toBe(false);
  });

  test.each([
    'verify',
    'archive',
  ])('requires reviewed canonical baselines and rejects same-title edits at %s', (gate) => {
    const addition =
      '- `ADDED widget` **New behavior** — The widget MUST respond.\n  - GIVEN an active widget; WHEN invoked; THEN it responds.';
    const original =
      '# Widget Specification\n\n## Requirements\n\n### Requirement: Existing behavior\n\nThe original reviewed statement.\n';
    const f = fixture('reviewed-spec', addition, { widget: original });
    const record = f.change;
    expect(validate(f.change, gate).report.valid).toBe(true);

    const updated = join(f.root, '.thoth/specs/widget/spec.md');
    writeFileSync(updated, original.replace('original reviewed', 'newer'));
    const stale = validate(f.change, gate);
    expect(stale.report.valid).toBe(false);
    expect(stale.report.errors.map(({ code }) => code)).toContain(
      'SDD-VERIFICATION-SPEC-BASELINE',
    );

    writeFileSync(updated, original);
    writeFileSync(
      record,
      readFileSync(record, 'utf8').replace(
        `- Source: .thoth/specs/widget/spec.md | sha256:${digest(original)}\n`,
        '',
      ),
    );
    const missing = validate(f.change, gate);
    expect(missing.report.valid).toBe(false);
    expect(missing.report.errors.map(({ code }) => code)).toContain(
      'SDD-VERIFICATION-SPEC-BASELINE',
    );
  });

  test.each([
    'verify',
    'archive',
  ])('reviews absence for a new capability and rejects later creation at %s', (gate) => {
    const addition =
      '- `ADDED widget` **New behavior** — The widget MUST respond.\n  - GIVEN an active widget; WHEN invoked; THEN it responds.';
    const f = fixture('absent-spec', addition);
    expect(validate(f.change, gate).report.valid).toBe(true);
    const created = join(f.root, '.thoth/specs/widget/spec.md');
    mkdirSync(join(f.root, '.thoth/specs/widget'), { recursive: true });
    writeFileSync(created, '# Widget Specification\n');
    const stale = validate(f.change, gate);
    expect(stale.report.valid).toBe(false);
    expect(stale.report.errors.map(({ code }) => code)).toContain(
      'SDD-VERIFICATION-SPEC-BASELINE',
    );
  });

  test('rejects unsafe IDs and never guesses another markdown filename', () => {
    const f = fixture();
    for (const id of ['CON', 'nul', 'COM1', 'LPT9', 'a..b']) {
      const path = join(dirname(f.change), `${id}.md`);
      expect(validate(path).report.errors.map(({ code }) => code)).toContain(
        'SDD-CHANGE-ID',
      );
    }
    rmSync(f.change);
    writeFileSync(
      join(dirname(f.change), 'other.md'),
      f.before + f.verification,
    );
    expect(validate(f.change).report.errors.map(({ code }) => code)).toContain(
      'SDD-CHANGE-MISSING',
    );
  });

  test('rejects separators and traversal instead of resolving them as change IDs', () => {
    const f = fixture();
    const unsafe = [
      join(f.root, '.thoth/changes/../escape.md'),
      join(f.root, '.thoth/changes/nested/child.md'),
      join(f.root, '.thoth/changes/badid.md'),
    ];
    for (const path of unsafe) expect(validate(path).status).not.toBe(0);
  });

  test('rejects sidecars and same-ID legacy directories but not unrelated records', () => {
    const f = fixture();
    const dir = dirname(f.change);
    writeFileSync(join(dir, 'example-other.md'), 'unrelated');
    expect(validate(f.change).report.valid).toBe(true);
    writeFileSync(join(dir, 'EXAMPLE.evidence.json'), 'sidecar');
    expect(validate(f.change).report.errors.map(({ code }) => code)).toContain(
      'SDD-AUXILIARY-ARTIFACT',
    );
    rmSync(join(dir, 'EXAMPLE.evidence.json'));
    mkdirSync(join(dir, 'example-evidence'));
    expect(validate(f.change).report.errors.map(({ code }) => code)).toContain(
      'SDD-AUXILIARY-ARTIFACT',
    );
    rmSync(join(dir, 'example-evidence'), { recursive: true });
    mkdirSync(join(dir, 'example'));
    expect(validate(f.change).report.errors.map(({ code }) => code)).toContain(
      'SDD-AUXILIARY-ARTIFACT',
    );
  });

  test('validates an unchanged archived record against its original flat path', () => {
    const f = fixture('stable-id');
    const archive = join(
      f.root,
      '.thoth/changes/archive/2026-09-28-stable-id.md',
    );
    mkdirSync(dirname(archive), { recursive: true });
    writeFileSync(archive, readFileSync(f.change));
    expect(validate(archive, 'archive').report).toMatchObject({
      valid: true,
      changeId: 'stable-id',
      recordPath: archive,
      archived: true,
    });
  });

  test('preserves a historical nested record and its original nested envelope binding', () => {
    const f = fixture('stable-id');
    const active = join(dirname(f.change), f.id);
    mkdirSync(active);
    rmSync(f.change);
    const legacyBefore = f.before
      .replace('## Log', '## Exploration')
      .replace('## Specs\n\n### Intent', '## Intent')
      .replace('### Non-goals', '## Non-goals')
      .replace('### Acceptance', '## Acceptance')
      .replace('## Decisions', '## Clarifications\n\n- None.\n\n## Decisions')
      .replace(
        '## Risks\n\n- R-1: Existing behavior could regress (S-1).\n\n',
        '',
      )
      .replace('## Deltas', '## Durable deltas')
      .replace('- [x] S-1:', '## Tasks\n\n- [x] AC-1:')
      .replace('- S-1:', '- AC-1:');
    const original =
      legacyBefore +
      f.verification
        .replace('- S-1:', '- AC-1:')
        .replace('**Archive**: READY', '## Closeout\n\n**Archive**: READY')
        .replace(
          '.thoth/changes/stable-id.md',
          '.thoth/changes/stable-id/stable-id.md',
        )
        .replaceAll(
          digest(f.before.split('## Authorization')[0]),
          digest(legacyBefore.split('## Authorization')[0]),
        );
    writeFileSync(join(active, 'stable-id.md'), original);
    expect(validate(active, 'plan').report).toMatchObject({
      valid: true,
      warnings: [{ code: 'SDD-LEGACY-ACTIVE-PATH' }],
    });
    expect(validate(active, 'archive').report.valid).toBe(false);
    const archive = join(f.root, '.thoth/changes/archive/2026-09-28-stable-id');
    mkdirSync(archive, { recursive: true });
    const recordPath = join(archive, 'stable-id.md');
    writeFileSync(recordPath, original);
    for (const path of [archive, recordPath]) {
      expect(validate(path, 'archive').report).toMatchObject({
        valid: true,
        changeId: 'stable-id',
        recordPath,
        archived: true,
      });
    }
    expect(readFileSync(recordPath, 'utf8')).toBe(original);
  });

  test('rejects symlinked ancestors and unknown route options', () => {
    const f = fixture();
    const outside = join(f.root, 'outside');
    mkdirSync(outside);
    const symlinkRoot = join(f.root, 'symlink-project');
    mkdirSync(symlinkRoot);
    symlinkSync(outside, join(symlinkRoot, '.thoth'), 'junction');
    const throughLink = join(symlinkRoot, '.thoth/changes/link-id.md');
    expect(
      validate(throughLink).report.errors.map(({ code }) => code),
    ).toContain('SDD-SYMLINK');
    const linkedRecord = join(dirname(f.change), 'linked.md');
    symlinkSync(outside, linkedRecord, 'junction');
    expect(
      validate(linkedRecord).report.errors.map(({ code }) => code),
    ).toContain('SDD-SYMLINK');
    const withRoute = spawnSync(
      process.execPath,
      [script, '--change', f.change, '--route', 'full', '--through', 'plan'],
      { windowsHide: true, encoding: 'utf8' },
    );
    expect(withRoute.status).toBe(2);
  });
});
