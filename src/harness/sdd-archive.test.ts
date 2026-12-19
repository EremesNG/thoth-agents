import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, test } from 'vitest';

const script = join(process.cwd(), 'skills/thoth-archive/scripts/archive.mjs');
const validator = join(process.cwd(), 'skills/thoth-sdd/scripts/validate.mjs');
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const roots: string[] = [];
function matchSnippet(text: string, pattern: RegExp) {
  const snippet = text.match(pattern)?.[0];
  if (!snippet)
    throw new Error('Archive fixture is missing the expected snippet');
  return snippet;
}
function fixture(
  deltas = '- None.',
  id = 'demo',
  specs: Record<string, string | null> = {},
) {
  const root = mkdtempSync(join(tmpdir(), 'sdd-archive-'));
  roots.push(root);
  const change = join(root, '.thoth/changes', `${id}.md`);
  mkdirSync(dirname(change), { recursive: true });
  mkdirSync(join(root, '.thoth/specs'), { recursive: true });
  writeFileSync(join(root, 'source.txt'), 'reviewed\n');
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
    return `- Source: ${path} | sha256:${hash(content)}`;
  });
  const before = `# Change: ${id}

**Classification**: substantial
**Scope**: coordinated
**Uncertainty**: low
**Risk**: high

## Log

Deliver behavior.

## Specs

### Intent

Deliver behavior.

### Non-goals

No unrelated edits.

### Acceptance

- S-1: Tested outcome.

## Decisions

- Scope confirmed.

## Risks

- R-1: Existing behavior may regress (S-1).

## Deltas

${deltas}

## Plan

Update source and test the visible result.

- [x] S-1: Complete tested behavior.
  - Commit: 76bb34ad

## Authorization

**Plan review**: OKAY
**Plan review selection**: EXPLICIT_REVIEW
**Implementation**: AUTHORIZED

`;
  const envelope = `\`\`\`thoth-result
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
    reviewedRecordSha256: hash(before.split('## Authorization')[0]),
  },
})}
\`\`\``;
  const verify = `## Verification\n\n**Reviewer**: oracle\n**Independent from implementer**: Yes\n**Verdict**: PASS\n**Reviewed record SHA-256**: ${hash(before.split('## Authorization')[0])}\n\n- S-1: PASS | pnpm test | observed behavior\n- Source: source.txt | sha256:${hash('reviewed\n')}\n${reviewedSpecs.length ? `${reviewedSpecs.join('\n')}\n` : ''}\n**Oracle envelope**:\n\n${envelope}\n\n**Archive**: READY\n`;
  writeFileSync(change, before + verify);
  return { root, change };
}
test('archives tracked low-risk work after focused root checks', () => {
  const f = fixture();
  const record = readFileSync(f.change, 'utf8')
    .replace('**Risk**: high', '**Risk**: low')
    .replace('- R-1: Existing behavior may regress (S-1).', '- None.')
    .replace('- Scope confirmed.', '**Final review mode**: root-focused')
    .replace(/\*\*Reviewer\*\*:[\s\S]*?(?=- S-1: PASS)/, '')
    .replace(/\*\*Oracle envelope\*\*:[\s\S]*?(?=\*\*Archive\*\*)/, '');
  writeFileSync(f.change, record);
  const result = archive(f);
  expect(result.status, result.stdout + result.stderr).toBe(0);
  expect(
    readFileSync(
      join(f.root, '.thoth/changes/archive/2026-09-28-demo.md'),
      'utf8',
    ),
  ).toBe(record);
});

function archive(
  f: { root: string; change: string },
  env = {},
  flags: string[] = [],
) {
  return spawnSync(
    process.execPath,
    [script, '--change', f.change, '--date', '2026-09-28', '--json', ...flags],
    { windowsHide: true, encoding: 'utf8', env: { ...process.env, ...env } },
  );
}

function validateRecord(change: string, through: string, flags: string[] = []) {
  return spawnSync(
    process.execPath,
    [validator, '--change', change, '--through', through, '--json', ...flags],
    { windowsHide: true, encoding: 'utf8' },
  );
}
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});
const addition =
  '- `ADDED widget` **New behavior** — The widget MUST respond.\n  - GIVEN an active widget; WHEN invoked; THEN it responds.';

function standaloneRecord(
  oracle: string,
  mode: 'standalone-native' | 'standalone-self',
) {
  const text = oracle
    .replace(
      '- Scope confirmed.\n',
      `- Scope confirmed.\n\n**Final review mode**: ${mode}\n`,
    )
    .replace(
      '**Plan review**: OKAY\n**Plan review selection**: EXPLICIT_REVIEW',
      '**Plan review**: NOT_REQUESTED',
    );
  const digest = hash(text.split('## Authorization')[0]);
  const reviewer =
    mode === 'standalone-native' ? 'Native worker run 14' : 'Implementing root';
  const basis =
    mode === 'standalone-native'
      ? 'Fresh read-only native reviewer did not write or repair this change.'
      : 'Delegation prohibited; local policy permits documented self-review.';
  const receipt = `**Standalone review**:\n\n\`\`\`thoth-standalone-review
Mode: ${mode}
Reviewed record: .thoth/changes/demo.md
Reviewed record SHA-256: ${digest}
Verdict: PASS
Reviewer: ${reviewer}
Basis: ${basis}
Evidence: Widget regression checks passed with zero failures.
\`\`\``;
  return text
    .replace(
      /^\*\*(?:Reviewer|Independent from implementer|Verdict|Reviewed record SHA-256)\*\*:.*\n/gm,
      '',
    )
    .replace(
      /\*\*Oracle envelope\*\*:\n\n```thoth-result\n[\s\S]*?\n```/,
      receipt,
    );
}

const self = ['--review-mode', 'standalone-self'];

function gitFixture() {
  const f = fixture();
  const git = (...args: string[]) => {
    const result = spawnSync(
      'git',
      [
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.org',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'core.hooksPath=disabled',
        ...args,
      ],
      { cwd: f.root, encoding: 'utf8', windowsHide: true },
    );
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.trim();
  };
  git('init', '-q');
  const file = join(f.root, 'reviewed file.txt');
  const removed = join(f.root, 'removed.txt');
  const other = join(f.root, 'other.txt');
  for (const path of [file, removed, other]) writeFileSync(path, 'base');
  git('add', '.');
  git('commit', '-qm', 'base');
  const base = git('rev-parse', 'HEAD^{tree}');
  writeFileSync(file, 'reviewed');
  rmSync(removed);
  git('commit', '-qam', 'unit');

  const original = readFileSync(f.change, 'utf8');
  const declare = (fields: string) => {
    const text = original.replace(
      '## Decisions\n',
      `## Decisions\n\n${fields}\n`,
    );
    writeFileSync(
      f.change,
      text.replaceAll(
        hash(original.split('## Authorization')[0]),
        hash(text.split('## Authorization')[0]),
      ),
    );
  };
  const baseField = `**Review base tree**: ${base}`;
  function bind() {
    declare(baseField);
    const first = JSON.parse(validateRecord(f.change, 'verify').stdout);
    expect(first.candidateSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(first.valid).toBe(false);
    const fields = `${baseField}\n**Review candidate**: sha256:${first.candidateSha256}`;
    declare(fields);
    expect(
      JSON.parse(validateRecord(f.change, 'verify').stdout).errors,
    ).toEqual([]);
    return fields;
  }
  return { ...f, git, bind, declare, baseField, file, removed, other };
}

describe('Git candidate binding for record-bound Oracle review', () => {
  test('requires a visible base and exact candidate even with a valid envelope', () => {
    const f = gitFixture();
    expect(archive(f).status).not.toBe(0);
    const fields = f.bind();
    for (const malformed of [
      fields + '\n' + f.baseField,
      '<!--\n' + fields + '\n-->',
      fields.replace(/.$/, 'x'),
    ]) {
      f.declare(malformed);
      expect(validateRecord(f.change, 'archive').status).not.toBe(0);
    }
  });

  test('permits record-only commits, bookkeeping and unrelated local changes', () => {
    const f = gitFixture();
    f.bind();
    f.git('commit', '-qam', 'bind review');
    writeFileSync(
      f.change,
      readFileSync(f.change, 'utf8') + '\nAdditional evidence.\n',
    );
    writeFileSync(f.other, 'unrelated');
    f.git('add', 'other.txt');
    const result = archive(f);
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(readFileSync(f.other, 'utf8')).toBe('unrelated');
  });

  test('accepts a committed directory in place of a deleted file', () => {
    const f = gitFixture();
    mkdirSync(f.removed);
    writeFileSync(join(f.removed, 'child.txt'), 'successor');
    f.git('add', 'removed.txt');
    f.git('commit', '-qm', 'replace file with directory');
    f.bind();
    expect(archive(f).status).toBe(0);
  });

  test('accepts a case-only rename on case-insensitive filesystems', () => {
    const f = gitFixture();
    f.git('mv', 'other.txt', 'temporary.txt');
    f.git('mv', 'temporary.txt', 'OTHER.txt');
    f.git('commit', '-qm', 'rename casing');
    f.bind();
    expect(archive(f).status).toBe(0);
  });

  test('refuses dirty, staged, masked and resurrected reviewed paths', () => {
    const f = gitFixture();
    f.bind();
    writeFileSync(f.removed, 'untracked');
    expect(validateRecord(f.change, 'archive').status).not.toBe(0);
    rmSync(f.removed);
    writeFileSync(f.file, 'modified');
    expect(validateRecord(f.change, 'verify').status).not.toBe(0);
    f.git('update-index', '--assume-unchanged', 'reviewed file.txt');
    expect(validateRecord(f.change, 'archive').status).not.toBe(0);
    f.git('update-index', '--no-assume-unchanged', 'reviewed file.txt');
    f.git('add', 'reviewed file.txt');
    writeFileSync(f.file, 'reviewed');
    expect(archive(f).status).not.toBe(0);
    expect(existsSync(f.change)).toBe(true);
  });

  test('new committed content requires a new binding and independent PASS', () => {
    const f = gitFixture();
    f.bind();
    const old = readFileSync(f.change, 'utf8');
    writeFileSync(f.other, 'new committed work');
    f.git('commit', '-qam', 'new content');
    const result = archive(f);
    expect(result.status).not.toBe(0);
    expect(result.stdout + result.stderr).toContain('SDD-CANDIDATE');
    expect(readFileSync(f.change, 'utf8')).toBe(old);
    const next = JSON.parse(validateRecord(f.change, 'verify').stdout);
    writeFileSync(
      f.change,
      old.replace(
        /(Review candidate\*\*: sha256:)\w+/,
        `$1${next.candidateSha256}`,
      ),
    );
    expect(archive(f).status).not.toBe(0);
  });
});

describe('standalone final review', () => {
  test.each([
    'standalone-native',
    'standalone-self',
  ] as const)('archives a current %s receipt only with matching explicit mode', (mode) => {
    const f = fixture(addition);
    const original = standaloneRecord(readFileSync(f.change, 'utf8'), mode);
    writeFileSync(f.change, original);
    const flags = ['--review-mode', mode];
    for (const through of ['plan', 'verify', 'archive']) {
      const result = validateRecord(f.change, through, flags);
      expect(result.status, result.stdout || result.stderr).toBe(0);
    }
    expect(validateRecord(f.change, 'archive').status).toBe(1);
    const wrongMode =
      mode === 'standalone-native' ? 'standalone-self' : 'standalone-native';
    const wrong = validateRecord(f.change, 'archive', [
      '--review-mode',
      wrongMode,
    ]);
    expect(wrong.status).toBe(1);
    expect(wrong.stdout).toContain('SDD-STANDALONE-REVIEW-MODE');
    expect(archive(f).status).toBe(1);
    expect(readFileSync(f.change, 'utf8')).toBe(original);

    const result = archive(f, {}, flags);
    expect(result.status, result.stderr).toBe(0);
    const archived = join(f.root, '.thoth/changes/archive/2026-09-28-demo.md');
    expect(readFileSync(archived, 'utf8')).toBe(original);
    expect(existsSync(f.change)).toBe(false);
    expect(
      readFileSync(join(f.root, '.thoth/specs/widget/spec.md'), 'utf8'),
    ).toContain('The widget MUST respond.');
    expect(existsSync(join(f.root, '.thoth/.archive-transaction'))).toBe(false);
  });

  test('binds exact BOM/CRLF bytes and keeps the original record path after moving', () => {
    const f = fixture();
    const original = standaloneRecord(
      readFileSync(f.change, 'utf8'),
      'standalone-self',
    );
    const crlf = `\uFEFF${original.replaceAll('\n', '\r\n')}`;
    const bound = crlf.replace(
      /^Reviewed record SHA-256: .+$/m,
      `Reviewed record SHA-256: ${hash(crlf.split('## Authorization')[0])}`,
    );
    writeFileSync(f.change, bound);
    const result = archive(f, {}, self);
    expect(result.status, result.stderr).toBe(0);
    const archived = join(f.root, '.thoth/changes/archive/2026-09-28-demo.md');
    expect(readFileSync(archived, 'utf8')).toBe(bound);
    expect(validateRecord(archived, 'archive', self).status).toBe(0);
  });

  test('rejects invalid UTF-8 even if the replacement-decoded prefix has the supplied digest', () => {
    const f = fixture();
    const oracle = readFileSync(f.change, 'utf8').replace(
      'Deliver behavior.',
      'Deliver \uFFFD behavior.',
    );
    const original = Buffer.from(standaloneRecord(oracle, 'standalone-self'));
    const offset = original.indexOf('\uFFFD');
    const malformed = Buffer.concat([
      original.subarray(0, offset),
      Buffer.from([0x80]),
      original.subarray(offset + 3),
    ]);
    expect(malformed.toString()).toBe(original.toString());
    writeFileSync(f.change, malformed);
    const result = archive(f, {}, self);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('SDD-STANDALONE-REVIEW-INVALID');
    expect(readFileSync(f.change)).toEqual(malformed);
  });

  test('rolls back standalone archive when a durable write is interrupted', () => {
    const f = fixture(addition);
    const original = standaloneRecord(
      readFileSync(f.change, 'utf8'),
      'standalone-native',
    );
    writeFileSync(f.change, original);
    const result = archive(
      f,
      { THOTH_ARCHIVE_TEST_FAULT: 'after-first-canonical-write' },
      ['--review-mode', 'standalone-native'],
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Injected archive fault');
    expect(readFileSync(f.change, 'utf8')).toBe(original);
    expect(existsSync(join(f.root, '.thoth/specs/widget/spec.md'))).toBe(false);
    expect(existsSync(join(f.root, '.thoth/changes/archive'))).toBe(false);
    expect(existsSync(join(f.root, '.thoth/.archive-transaction'))).toBe(false);
  });

  test('allows pre-review verify without a receipt but cannot archive it', () => {
    const f = fixture();
    const original = standaloneRecord(
      readFileSync(f.change, 'utf8'),
      'standalone-self',
    );
    writeFileSync(
      f.change,
      original.replace(
        /\*\*Standalone review\*\*:\n\n```thoth-standalone-review\n[\s\S]*?\n```/,
        '',
      ),
    );
    expect(validateRecord(f.change, 'verify', self).status).toBe(0);
    expect(archive(f, {}, self).stderr).toContain(
      'SDD-STANDALONE-REVIEW-MISSING',
    );
  });

  test.each([
    [
      'mode differs from receipt',
      (record: string) =>
        record.replace('\nMode: standalone-self', '\nMode: standalone-native'),
      'SDD-STANDALONE-REVIEW-MODE',
    ],
    [
      'mode moved below Authorization',
      (record: string) =>
        record
          .replace('**Final review mode**: standalone-self\n', '')
          .replace(
            '## Verification',
            '## Verification\n\n**Final review mode**: standalone-self',
          ),
      'SDD-STANDALONE-REVIEW-MODE',
    ],
    [
      'duplicate mode in a quote',
      (record: string) =>
        record.replace(
          '## Risks',
          '> **Final review mode**: standalone-native\n\n## Risks',
        ),
      'SDD-STANDALONE-REVIEW-MODE',
    ],
    [
      'hidden mode',
      (record: string) =>
        record.replace(
          '**Final review mode**: standalone-self',
          '<!--\n**Final review mode**: standalone-self\n-->',
        ),
      'SDD-STANDALONE-REVIEW-MODE',
    ],
    [
      'Oracle mixed in',
      (record: string, oracle: string) =>
        `${record}\n${matchSnippet(oracle, /```thoth-result\n[\s\S]*?\n```/)}`,
      'SDD-STANDALONE-REVIEW-MIXED',
    ],
    [
      'legacy Oracle fields mixed in',
      (record: string) =>
        record.replace(
          '## Verification',
          '## Verification\n\n**Independent from implementer**: Yes',
        ),
      'SDD-STANDALONE-REVIEW-MIXED',
    ],
    [
      'failed verdict',
      (record: string) => record.replace('Verdict: PASS', 'Verdict: FAIL'),
      'SDD-STANDALONE-REVIEW-NOT-PASS',
    ],
    [
      'blocked verdict',
      (record: string) => record.replace('Verdict: PASS', 'Verdict: BLOCKED'),
      'SDD-STANDALONE-REVIEW-NOT-PASS',
    ],
    [
      'stale prefix',
      (record: string) =>
        record.replace('Deliver behavior.', 'Deliver changed behavior.'),
      'SDD-VERIFICATION-STALE',
    ],
    [
      'incorrect bound path',
      (record: string) =>
        record.replace(
          'Reviewed record: .thoth/changes/demo.md',
          'Reviewed record: .thoth/changes/other.md',
        ),
      'SDD-STANDALONE-REVIEW-RECORD-MISMATCH',
    ],
    [
      'duplicate verdict field',
      (record: string) =>
        record.replace('Verdict: PASS', 'Verdict: FAIL\nVerdict: PASS'),
      'SDD-STANDALONE-REVIEW-INVALID',
    ],
    [
      'missing reviewer basis',
      (record: string) => record.replace(/\nBasis: .*/, ''),
      'SDD-STANDALONE-REVIEW-INVALID',
    ],
    [
      'placeholder review evidence',
      (record: string) => record.replace(/\nEvidence: .*/, '\nEvidence: N/A'),
      'SDD-STANDALONE-REVIEW-INVALID',
    ],
    [
      'missing implementation authorization',
      (record: string) =>
        record.replace(
          '**Implementation**: AUTHORIZED',
          '**Implementation**: PENDING',
        ),
      'SDD-AUTHORIZATION',
    ],
    [
      'duplicate receipt',
      (record: string) =>
        `${record}\n${matchSnippet(record, /```thoth-standalone-review\n[\s\S]*?\n```/)}`,
      'SDD-STANDALONE-REVIEW-INVALID',
    ],
    [
      'hidden receipt',
      (record: string) =>
        record
          .replace('**Standalone review**:', '<!--\n**Standalone review**:')
          .replace('\n**Archive**', '\n-->\n\n**Archive**'),
      'SDD-STANDALONE-REVIEW-INVALID',
    ],
    [
      'failed acceptance check',
      (record: string) => record.replace('S-1: PASS |', 'S-1: FAIL |'),
      'SDD-VERIFICATION-COVERAGE',
    ],
    [
      'stale source',
      (record: string) =>
        record.replace(
          /(Source: source.txt \| sha256:)[a-f0-9]{64}/,
          `$1${'0'.repeat(64)}`,
        ),
      'SDD-VERIFICATION-SOURCE',
    ],
    [
      'archive not ready',
      (record: string) =>
        record.replace('**Archive**: READY', '**Archive**: PENDING'),
      'SDD-ARCHIVE-READINESS',
    ],
  ] as const)('rejects %s before writing archive or durable deltas', (_name, edit, code) => {
    const f = fixture(addition);
    const oracle = readFileSync(f.change, 'utf8');
    const edited = edit(standaloneRecord(oracle, 'standalone-self'), oracle);
    writeFileSync(f.change, edited);
    const result = archive(f, {}, self);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(code);
    expect(readFileSync(f.change, 'utf8')).toBe(edited);
    expect(existsSync(join(f.root, '.thoth/specs/widget/spec.md'))).toBe(false);
    expect(existsSync(join(f.root, '.thoth/changes/archive'))).toBe(false);
    expect(existsSync(join(f.root, '.thoth/.archive-transaction'))).toBe(false);
  });

  test('keeps Oracle default strict and never falls back from a failed or explicit standalone selection', () => {
    const f = fixture();
    expect(validateRecord(f.change, 'archive').status).toBe(0);
    expect(validateRecord(f.change, 'archive', self).status).toBe(1);
    const oracle = readFileSync(f.change, 'utf8');
    const mixed = oracle.replace(
      '**Archive**',
      '**Standalone review**:\n\n**Archive**',
    );
    writeFileSync(f.change, mixed);
    const result = validateRecord(f.change, 'archive');
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('SDD-STANDALONE-REVIEW-MODE');
  });

  test('invalid or repeated option is rejected rather than defaulting', () => {
    const f = fixture();
    const unknown = ['--review-mode', 'invalid'];
    for (const flags of [unknown, [...self, ...self], ['--review-mode']]) {
      const result = validateRecord(f.change, 'archive', flags);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain('--review-mode');
      expect(archive(f, {}, flags).stderr).toContain('--review-mode');
    }
  });
});

describe('transactional .thoth change archive', () => {
  test('archive refuses an envelope after an intervening H2 without mutations', () => {
    const f = fixture(addition);
    const record = f.change;
    const misplaced = readFileSync(record, 'utf8').replace(
      '**Oracle envelope**:',
      '## Oracle result\n\n**Oracle envelope**:',
    );
    writeFileSync(record, misplaced);
    const result = archive(f);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('SDD-ORACLE-ENVELOPE-MISSING');
    expect(readFileSync(record, 'utf8')).toBe(misplaced);
    expect(existsSync(join(f.root, '.thoth/specs/widget/spec.md'))).toBe(false);
    expect(
      existsSync(join(f.root, '.thoth/changes/archive/2026-09-28-demo.md')),
    ).toBe(false);
    expect(existsSync(join(f.root, '.thoth/.archive-transaction'))).toBe(false);
  });

  test('archive accepts an envelope after an intervening H3', () => {
    const f = fixture(addition);
    const record = f.change;
    const amended = readFileSync(record, 'utf8').replace(
      '**Oracle envelope**:',
      '### Oracle result\n\n**Oracle envelope**:',
    );
    writeFileSync(record, amended);
    const result = archive(f);
    expect(result.status, result.stderr).toBe(0);
    expect(existsSync(record)).toBe(false);
    expect(
      readFileSync(
        join(f.root, '.thoth/changes/archive/2026-09-28-demo.md'),
        'utf8',
      ),
    ).toBe(amended);
    expect(
      readFileSync(join(f.root, '.thoth/specs/widget/spec.md'), 'utf8'),
    ).toContain('The widget MUST respond.');
  });

  test('refuses an envelope bound to another record without changing record or specs', () => {
    const f = fixture(addition);
    const record = f.change;
    const mismatched = readFileSync(record, 'utf8').replace(
      '.thoth/changes/demo.md',
      '.thoth/changes/other.md',
    );
    writeFileSync(record, mismatched);
    const result = archive(f);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('SDD-ORACLE-ENVELOPE-RECORD-MISMATCH');
    expect(readFileSync(record, 'utf8')).toBe(mismatched);
    expect(existsSync(join(f.root, '.thoth/specs/widget/spec.md'))).toBe(false);
    expect(
      existsSync(join(f.root, '.thoth/changes/archive/2026-09-28-demo.md')),
    ).toBe(false);
    expect(existsSync(join(f.root, '.thoth/.archive-transaction'))).toBe(false);
  });

  test.each([
    'FAIL',
    'PASS',
  ])('refuses a preceding %s envelope beside the marked PASS without mutations', (verdict) => {
    const f = fixture(addition);
    const record = f.change;
    const original = readFileSync(record, 'utf8');
    const envelope = matchSnippet(original, /```thoth-result\n[\s\S]*?\n```/);
    const duplicated = original.replace(
      '**Oracle envelope**:',
      `${envelope.replace('"verdict":"PASS"', `"verdict":"${verdict}"`)}\n\n**Oracle envelope**:`,
    );
    writeFileSync(record, duplicated);
    const result = archive(f);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('SDD-ORACLE-ENVELOPE-DUPLICATE');
    expect(readFileSync(record, 'utf8')).toBe(duplicated);
    expect(existsSync(join(f.root, '.thoth/specs/widget/spec.md'))).toBe(false);
    expect(
      existsSync(join(f.root, '.thoth/changes/archive/2026-09-28-demo.md')),
    ).toBe(false);
    expect(existsSync(join(f.root, '.thoth/.archive-transaction'))).toBe(false);
  });

  test.each([
    'THOTH-RESULT',
    'ThOtH-ReSuLt',
  ])('refuses a second %s block without mutations', (info) => {
    const f = fixture(addition);
    const record = f.change;
    const original = readFileSync(record, 'utf8');
    const envelope = matchSnippet(original, /```thoth-result\n[\s\S]*?\n```/);
    const duplicated = `${original}\n${envelope.replace('thoth-result', info)}\n`;
    writeFileSync(record, duplicated);
    const result = archive(f);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('SDD-ORACLE-ENVELOPE-DUPLICATE');
    expect(readFileSync(record, 'utf8')).toBe(duplicated);
    expect(existsSync(join(f.root, '.thoth/specs/widget/spec.md'))).toBe(false);
    expect(
      existsSync(join(f.root, '.thoth/changes/archive/2026-09-28-demo.md')),
    ).toBe(false);
    expect(existsSync(join(f.root, '.thoth/.archive-transaction'))).toBe(false);
  });

  test('refuses a FAIL envelope hidden by an example heading without mutations', () => {
    const f = fixture(addition);
    const record = f.change;
    const original = readFileSync(record, 'utf8');
    const envelope = matchSnippet(original, /```thoth-result\n[\s\S]*?\n```/);
    const duplicated = original.replace(
      '**Archive**: READY',
      `\`\`\`\`markdown\n## Hidden heading\n${envelope.replace('"verdict":"PASS"', '"verdict":"FAIL"')}\n\`\`\`\`\n\n**Archive**: READY`,
    );
    writeFileSync(record, duplicated);
    const result = archive(f);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('SDD-ORACLE-ENVELOPE-DUPLICATE');
    expect(readFileSync(record, 'utf8')).toBe(duplicated);
    expect(existsSync(join(f.root, '.thoth/specs/widget/spec.md'))).toBe(false);
    expect(
      existsSync(join(f.root, '.thoth/changes/archive/2026-09-28-demo.md')),
    ).toBe(false);
    expect(existsSync(join(f.root, '.thoth/.archive-transaction'))).toBe(false);
  });

  test('refuses an envelope inside Authorization without mutations', () => {
    const f = fixture(addition);
    const record = f.change;
    const original = readFileSync(record, 'utf8');
    const binding = matchSnippet(
      original,
      /\*\*Oracle envelope\*\*:\n\n```thoth-result\n[\s\S]*?\n```\n\n/,
    );
    const misplaced = original
      .replace(binding, '')
      .replace('## Verification', `${binding}## Verification`);
    writeFileSync(record, misplaced);
    const result = archive(f);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('SDD-ORACLE-ENVELOPE-MISSING');
    expect(readFileSync(record, 'utf8')).toBe(misplaced);
    expect(existsSync(join(f.root, '.thoth/specs/widget/spec.md'))).toBe(false);
    expect(
      existsSync(join(f.root, '.thoth/changes/archive/2026-09-28-demo.md')),
    ).toBe(false);
    expect(existsSync(join(f.root, '.thoth/.archive-transaction'))).toBe(false);
  });

  test('archives after Authorization-only bookkeeping edits without a new review', () => {
    const f = fixture();
    const record = f.change;
    const amended = readFileSync(record, 'utf8').replace(
      '**Implementation**: AUTHORIZED',
      '**Implementation**: AUTHORIZED\n\n- Authorization confirmed by root.',
    );
    writeFileSync(record, amended);
    const result = archive(f);
    expect(result.status, result.stderr).toBe(0);
    expect(
      readFileSync(
        join(f.root, '.thoth/changes/archive/2026-09-28-demo.md'),
        'utf8',
      ),
    ).toBe(amended);
  });

  test('rejects a pre-Authorization edit as stale without mutating the active record or specs', () => {
    const f = fixture(addition);
    const record = f.change;
    const stale = readFileSync(record, 'utf8').replace(
      'Deliver behavior.',
      'Deliver changed behavior.',
    );
    writeFileSync(record, stale);
    const result = archive(f);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('SDD-VERIFICATION-STALE');
    expect(readFileSync(record, 'utf8')).toBe(stale);
    expect(existsSync(join(f.root, '.thoth/specs/widget/spec.md'))).toBe(false);
    expect(
      existsSync(join(f.root, '.thoth/changes/archive/2026-09-28-demo.md')),
    ).toBe(false);
    expect(existsSync(join(f.root, '.thoth/.archive-transaction'))).toBe(false);
  });

  test('archives the verified ID-named record and applies declared canonical delta only', () => {
    const f = fixture(addition);
    const original = readFileSync(f.change);
    const result = archive(f);
    expect(result.status, result.stderr).toBe(0);
    const report = JSON.parse(result.stdout);
    const archived = join(f.root, '.thoth/changes/archive/2026-09-28-demo.md');
    expect(report).toMatchObject({
      status: 'archived',
      changeId: 'demo',
      archivePath: archived,
      recordPath: archived,
      archive: archived,
      originalChangeRoot: f.change,
      updated: ['.thoth/specs/widget/spec.md'],
      specsUpdated: ['widget'],
    });
    expect(readFileSync(archived)).toEqual(original);
    expect(
      existsSync(join(f.root, '.thoth/changes/archive/2026-09-28-demo')),
    ).toBe(false);
    expect(existsSync(f.change)).toBe(false);
    expect(
      readFileSync(join(f.root, '.thoth/specs/widget/spec.md'), 'utf8'),
    ).toContain('### Requirement: New behavior');
  });

  test('adds into an existing capability from its reviewed baseline', () => {
    const existing =
      '# Widget Specification\n\n## Requirements\n\n### Requirement: Existing behavior\n\nThe existing requirement remains.\n';
    const f = fixture(addition, 'demo', { widget: existing });
    const result = archive(f);
    expect(result.status, result.stderr).toBe(0);
    const updated = readFileSync(
      join(f.root, '.thoth/specs/widget/spec.md'),
      'utf8',
    );
    expect(updated).toContain('### Requirement: Existing behavior');
    expect(updated).toContain('The existing requirement remains.');
    expect(updated).toContain('### Requirement: New behavior');
  });

  test('supports --project only when it matches the active change root', () => {
    const f = fixture();
    const result = spawnSync(
      process.execPath,
      [
        script,
        '--project',
        f.root,
        '--change',
        f.change,
        '--date',
        '2026-09-28',
        '--json',
      ],
      { windowsHide: true, encoding: 'utf8' },
    );
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout).changeId).toBe('demo');
    const other = fixture();
    const mismatch = spawnSync(
      process.execPath,
      [
        script,
        '--project',
        f.root,
        '--change',
        relative(f.root, other.change),
        '--date',
        '2026-09-28',
        '--json',
      ],
      { windowsHide: true, encoding: 'utf8' },
    );
    expect(mismatch.status).not.toBe(0);
    expect(mismatch.stderr).toContain('Project root does not match');
    expect(existsSync(other.change)).toBe(true);
  });

  test('rejects missing or stale verification without changing active record or specs', () => {
    const f = fixture(addition);
    writeFileSync(join(f.root, 'source.txt'), 'stale\n');
    expect(archive(f).status).not.toBe(0);
    expect(existsSync(f.change)).toBe(true);
    expect(existsSync(join(f.root, '.thoth/specs/widget/spec.md'))).toBe(false);
  });

  test('does not overwrite same-title changes when reviewed baseline coverage is missing', () => {
    const modified =
      '- `MODIFIED widget` **Existing behavior** — The updated behavior MUST hold.\n  - GIVEN an existing widget; WHEN invoked; THEN updated behavior holds.';
    const reviewed =
      '# Widget Specification\n\n## Requirements\n\n### Requirement: Existing behavior\n\nThe reviewed behavior.\n';
    const f = fixture(modified, 'demo', { widget: reviewed });
    const record = f.change;
    writeFileSync(
      record,
      readFileSync(record, 'utf8').replace(
        `- Source: .thoth/specs/widget/spec.md | sha256:${hash(reviewed)}\n`,
        '',
      ),
    );
    const spec = join(f.root, '.thoth/specs/widget/spec.md');
    const newer = reviewed.replace('reviewed behavior', 'newer behavior');
    writeFileSync(spec, newer);

    const result = archive(f);
    expect(result.status).not.toBe(0);
    expect(existsSync(f.change)).toBe(true);
    expect(readFileSync(spec, 'utf8')).toBe(newer);
    expect(existsSync(join(f.root, '.thoth/.archive-transaction'))).toBe(false);
  });

  test('rejects same-title canonical edits without replacing newer content', () => {
    const modified =
      '- `MODIFIED widget` **Existing behavior** — The updated behavior MUST hold.\n  - GIVEN an existing widget; WHEN invoked; THEN updated behavior holds.';
    const reviewed =
      '# Widget Specification\n\n## Requirements\n\n### Requirement: Existing behavior\n\nThe reviewed behavior.\n';
    const f = fixture(modified, 'demo', { widget: reviewed });
    const spec = join(f.root, '.thoth/specs/widget/spec.md');
    const newer = reviewed.replace('reviewed behavior', 'newer behavior');
    writeFileSync(spec, newer);

    const result = archive(f);
    expect(result.status).not.toBe(0);
    expect(existsSync(f.change)).toBe(true);
    expect(
      existsSync(join(f.root, '.thoth/changes/archive/2026-09-28-demo.md')),
    ).toBe(false);
    expect(readFileSync(spec, 'utf8')).toBe(newer);
    expect(existsSync(join(f.root, '.thoth/.archive-transaction'))).toBe(false);
  });

  test('requires reviewed baselines and rejects deleted or newly created canonical targets', () => {
    const missing = fixture(addition);
    const missingRecord = missing.change;
    writeFileSync(
      missingRecord,
      readFileSync(missingRecord, 'utf8').replace(
        '- Source: .thoth/specs/widget/spec.md | absent\n',
        '',
      ),
    );
    expect(archive(missing).status).not.toBe(0);
    expect(existsSync(missing.change)).toBe(true);
    expect(
      existsSync(
        join(missing.root, '.thoth/changes/archive/2026-09-28-demo.md'),
      ),
    ).toBe(false);

    const added = fixture(addition);
    const created = join(added.root, '.thoth/specs/widget/spec.md');
    mkdirSync(join(added.root, '.thoth/specs/widget'), { recursive: true });
    writeFileSync(created, '# Widget Specification\n');
    expect(archive(added).status).not.toBe(0);
    expect(readFileSync(created, 'utf8')).toBe('# Widget Specification\n');
    expect(existsSync(added.change)).toBe(true);

    const modified =
      '- `MODIFIED widget` **Existing behavior** — The updated behavior MUST hold.\n  - GIVEN an existing widget; WHEN invoked; THEN updated behavior holds.';
    const original =
      '# Widget Specification\n\n## Requirements\n\n### Requirement: Existing behavior\n\nOriginal.\n';
    const deleted = fixture(modified, 'demo', { widget: original });
    rmSync(join(deleted.root, '.thoth/specs/widget/spec.md'));
    expect(archive(deleted).status).not.toBe(0);
    expect(existsSync(deleted.change)).toBe(true);
    expect(
      existsSync(
        join(deleted.root, '.thoth/changes/archive/2026-09-28-demo.md'),
      ),
    ).toBe(false);
  });

  test('preserves unaffected requirements and applies exact-title modifications, removals, and renames', () => {
    const deltas =
      '- `MODIFIED widget` **Old** — The new statement MUST hold.\n  - GIVEN old behavior; WHEN changed; THEN new behavior.\n- `REMOVED widget` **Delete** — The obsolete behavior is removed.\n- `RENAMED widget FROM Previous` **Next** — The renamed behavior MUST hold.\n  - GIVEN prior behavior; WHEN renamed; THEN the new behavior holds.';
    const original =
      '# Widget Specification\n\n## Requirements\n\n### Requirement: Old\n\nOriginal\n\n### Requirement: Delete\n\nRemove\n\n### Requirement: Previous\n\nRename\n\n### Requirement: Untouched\n\nPreserve byte-for-byte\n';
    const f = fixture(deltas, 'demo', { widget: original });
    const specs = join(f.root, '.thoth/specs/widget');
    const result = archive(f);
    expect(result.status, result.stderr).toBe(0);
    const updated = readFileSync(join(specs, 'spec.md'), 'utf8');
    expect(updated).toContain(
      '### Requirement: Untouched\n\nPreserve byte-for-byte',
    );
    expect(updated).toContain('### Requirement: Next');
    expect(updated).not.toContain('### Requirement: Delete');
    expect(updated).not.toContain('### Requirement: Previous');
    expect(updated).toContain('The new statement MUST hold.');
  });

  test.each(['con', 'nul', 'COM1', 'LPT9'])('rejects unsafe ID %s', (id) => {
    const { root } = fixture();
    const result = archive({
      root,
      change: join(root, '.thoth/changes', `${id}.md`),
    });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('Unsafe or reserved change ID');
  });

  test.each([
    'flat file',
    'legacy directory',
  ])('rejects a destination collision with a %s', (kind) => {
    const f = fixture(addition);
    const stem = join(f.root, '.thoth/changes/archive/2026-09-28-demo');
    const collision =
      kind === 'flat file' ? `${stem}.md` : join(stem, 'demo.md');
    mkdirSync(dirname(collision), { recursive: true });
    writeFileSync(collision, 'preserve');
    const original = readFileSync(f.change, 'utf8');

    const result = archive(f);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('Archive destination already exists');
    expect(readFileSync(collision, 'utf8')).toBe('preserve');
    expect(readFileSync(f.change, 'utf8')).toBe(original);
    expect(existsSync(join(f.root, '.thoth/specs/widget/spec.md'))).toBe(false);
    expect(existsSync(join(f.root, '.thoth/.archive-transaction'))).toBe(false);
  });

  test('rejects a symlinked archive ancestor without writing outside the archive', () => {
    const f = fixture(addition);
    const outside = join(f.root, 'outside');
    mkdirSync(outside);
    symlinkSync(outside, join(f.root, '.thoth/changes/archive'), 'junction');

    const result = archive(f);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('Symlinked path component');
    expect(existsSync(join(outside, '2026-09-28-demo.md'))).toBe(false);
    expect(existsSync(f.change)).toBe(true);
    expect(existsSync(join(f.root, '.thoth/specs/widget/spec.md'))).toBe(false);
  });

  test('rejects a legacy active record with cutover guidance', () => {
    const f = fixture();
    const legacy = join(f.root, '.thoth/changes/demo/demo.md');
    mkdirSync(dirname(legacy));
    writeFileSync(legacy, readFileSync(f.change));
    rmSync(f.change);

    const result = archive({ ...f, change: legacy });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('must be converted to the flat layout');
    expect(existsSync(legacy)).toBe(true);
  });

  test('archiveWork takes a project-relative record path and returns the moved path', () => {
    const f = fixture();
    const result = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '--eval',
        `
        import { archiveWork } from ${JSON.stringify(pathToFileURL(script).href)};
        console.log(JSON.stringify(archiveWork({
          projectRoot: ${JSON.stringify(f.root)},
          recordPath: '.thoth/changes/demo.md',
          date: '2026-09-28',
        })));
      `,
      ],
      { windowsHide: true, encoding: 'utf8' },
    );
    expect(result.status, result.stderr).toBe(0);
    const target = join(f.root, '.thoth/changes/archive/2026-09-28-demo.md');
    expect(JSON.parse(result.stdout)).toMatchObject({
      archivePath: target,
      recordPath: target,
    });
    expect(existsSync(target)).toBe(true);
    expect(existsSync(f.change)).toBe(false);
  });

  test.each([
    'in-place edit after archive link',
    'replacement after archive link',
    'replacement during active capture',
  ])('rolls back spec writes and preserves a concurrent %s', (edit) => {
    const existing =
      '# Widget Specification\n\n## Requirements\n\n### Requirement: Existing behavior\n\nThe existing requirement remains.\n';
    const f = fixture(
      `${addition}\n${addition.replace('ADDED widget', 'ADDED other')}`,
      'demo',
      { widget: existing },
    );
    const target = join(f.root, '.thoth/changes/archive/2026-09-28-demo.md');
    const edited = readFileSync(f.change, 'utf8').replace(
      'The widget MUST respond.',
      'The widget MUST wait.',
    );
    const result = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '--eval',
        `
          import fs from 'node:fs';
          import { syncBuiltinESMExports } from 'node:module';
          const record = ${JSON.stringify(f.change)};
          const edited = ${JSON.stringify(edited)};
          const edit = ${JSON.stringify(edit)};
          const { linkSync, renameSync } = fs;
          const replaceRecord = () => {
            fs.writeFileSync(record + '.tmp', edited);
            renameSync(record + '.tmp', record);
          };
          fs.linkSync = (source, target) => {
            linkSync(source, target);
            if (target !== ${JSON.stringify(target)}) return;
            if (edit === 'replacement after archive link') replaceRecord();
            if (edit === 'in-place edit after archive link') fs.writeFileSync(record, edited);
          };
          fs.renameSync = (source, target) => {
            if (source === record && edit === 'replacement during active capture') replaceRecord();
            renameSync(source, target);
          };
          syncBuiltinESMExports();
          const { archiveWork } = await import(${JSON.stringify(pathToFileURL(script).href)});
          archiveWork({ recordPath: record, date: '2026-09-28' });
          `,
      ],
      { windowsHide: true, encoding: 'utf8' },
    );

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('Concurrent archive edit preserved');
    expect(readFileSync(f.change, 'utf8')).toBe(edited);
    expect(readFileSync(join(f.root, '.thoth/specs/widget/spec.md'))).toEqual(
      Buffer.from(existing),
    );
    expect(existsSync(join(f.root, '.thoth/specs/other'))).toBe(false);
    expect(existsSync(target)).toBe(false);
    expect(existsSync(join(f.root, '.thoth/.archive-transaction'))).toBe(false);
  });

  test.each([
    'after-first-canonical-write',
    'after-archive-link',
  ])('rolls back a handled fault at %s', (fault) => {
    const existing =
      '# Widget Specification\n\n## Requirements\n\n### Requirement: Existing behavior\n\nThe existing requirement remains.\n';
    const f = fixture(
      `${addition}\n${addition.replace('ADDED widget', 'ADDED other')}`,
      'demo',
      { widget: existing },
    );
    const record = readFileSync(f.change, 'utf8');

    const result = archive(f, { THOTH_ARCHIVE_TEST_FAULT: fault });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('Injected archive fault');
    expect(readFileSync(f.change, 'utf8')).toBe(record);
    expect(
      readFileSync(join(f.root, '.thoth/specs/widget/spec.md'), 'utf8'),
    ).toBe(existing);
    expect(existsSync(join(f.root, '.thoth/specs/other'))).toBe(false);
    expect(existsSync(join(f.root, '.thoth/changes/archive'))).toBe(false);
    expect(existsSync(join(f.root, '.thoth/.archive-transaction'))).toBe(false);
  });
});
