#!/usr/bin/env node
import { isUtf8 } from 'node:buffer';
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import {
  basename,
  dirname,
  isAbsolute,
  join,
  parse,
  relative,
  resolve,
  sep,
} from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  parseCanonicalSpec,
  parseRequirementDelta,
  preflightRequirementDeltas,
} from './durable-deltas.mjs';
import { recordPrefixSha256 } from './record-digest.mjs';
import { hasGitMetadata, reviewCandidate } from './review-candidate.mjs';
import { validateResult } from './validate-result.mjs';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const gates = ['explore', 'plan', 'verify', 'archive'];
const standaloneModes = ['standalone-native', 'standalone-self'];
const modeLabel = '**Final review mode**:';
const standaloneMarker = '**Standalone review**:';
const standaloneFence = 'thoth-standalone-review';
const oracleMarker = '**Oracle envelope**:';
const usage = `Usage: node validate.mjs --change <path> --through <${gates.join('|')}> [--review-mode ${standaloneModes.join('|')}] [--json]`;
const flatSections = [
  'Log',
  'Specs',
  'Decisions',
  'Risks',
  'Deltas',
  'Plan',
  'Authorization',
  'Verification',
];
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const reservedWindowsName = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const issue = (code, message, recordName = 'record') => ({
  code,
  artifact: recordName,
  message,
});

export function parseStandaloneReviewMode(value, previous) {
  if (previous !== undefined || !standaloneModes.includes(value))
    throw new Error(
      `--review-mode must be supplied once as ${standaloneModes.join(' or ')}`,
    );
  return value;
}

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function lstatMaybe(path) {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return undefined;
    throw error;
  }
}

export function isValidSddChangeId(id) {
  return (
    typeof id === 'string' &&
    slugPattern.test(id) &&
    !reservedWindowsName.test(id)
  );
}

function isIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? '')) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value
  );
}

export function assertNoSymlinkAncestors(path) {
  const absolute = resolve(path);
  const { root } = parse(absolute);
  let cursor = root;
  for (const part of absolute.slice(root.length).split(sep).filter(Boolean)) {
    cursor = join(cursor, part);
    if (lstatMaybe(cursor)?.isSymbolicLink()) {
      fail('SDD-SYMLINK', `Symlinked path component is not allowed: ${cursor}`);
    }
  }
}

function changesDirectory(path) {
  return basename(path) === 'changes' && basename(dirname(path)) === '.thoth';
}

function recordContainer(path) {
  if (changesDirectory(path)) return { changesRoot: path, archived: false };
  if (basename(path) === 'archive' && changesDirectory(dirname(path))) {
    return { changesRoot: dirname(path), archived: true };
  }
}

export function resolveSddChangeLocation(change) {
  const input = resolve(change);
  assertNoSymlinkAncestors(input);
  const parent = dirname(input);
  const isMarkdown = basename(input).endsWith('.md');
  const container = recordContainer(parent);
  const nestedFile = isMarkdown && !container;
  const changeRoot = nestedFile ? parent : input;
  const flat = isMarkdown && !nestedFile;
  const location =
    container ?? (nestedFile && recordContainer(dirname(parent)));
  if (
    !location ||
    (!flat && changeRoot === join(location.changesRoot, 'archive'))
  )
    fail(
      'SDD-CHANGE-PATH',
      'Expected a flat or legacy active or dated archive record',
    );

  const { changesRoot, archived } = location;
  const projectRoot = dirname(dirname(changesRoot));
  const stem = basename(changeRoot, flat ? '.md' : undefined);
  let id = stem;
  let archiveDate;
  if (archived) {
    const match = /^(\d{4}-\d{2}-\d{2})-(.+)$/.exec(stem);
    if (!match || !isIsoDate(match[1]))
      fail('SDD-CHANGE-PATH', 'Archived change must use YYYY-MM-DD-<id>');
    [, archiveDate, id] = match;
  }
  if (!isValidSddChangeId(id))
    fail('SDD-CHANGE-ID', `Unsafe or reserved change ID: ${id}`);

  const recordPath = flat ? input : join(changeRoot, `${id}.md`);
  if (nestedFile && input !== recordPath)
    fail('SDD-CHANGE-PATH', `Legacy change record must be named ${id}.md`);
  assertNoSymlinkAncestors(recordPath);
  return {
    projectRoot,
    changeRoot,
    id,
    recordPath,
    archived,
    archiveDate,
    legacy: !flat,
  };
}

function section(text, name, { trim = true, level = '##' } = {}) {
  const match = new RegExp(`^${level} ${name}\r?$`, 'm').exec(text);
  if (!match) return undefined;
  const tail = text.slice(match.index + match[0].length);
  const content = tail.slice(
    0,
    new RegExp(`^${level} `, 'm').exec(tail)?.index ?? tail.length,
  );
  return trim ? content.trim() : content;
}

function auxiliaryArtifacts({ changeRoot, recordPath, legacy, archived, id }) {
  const directory = legacy ? changeRoot : dirname(recordPath);
  const name = basename(recordPath);
  const stem = basename(recordPath, '.md');
  const entries = readdirSync(directory).filter((entry) => {
    if (entry === name) return false;
    if (legacy) return true;
    const lower = entry.toLowerCase();
    // The archive directory itself is not an artifact of a change named archive.
    if (!archived && id === 'archive' && entry === 'archive')
      return !lstatMaybe(join(directory, entry))?.isDirectory();
    if (
      lower === stem ||
      lower.startsWith(`${stem}.`) ||
      lower.startsWith(`${stem}_`)
    )
      return true;
    if (!lower.startsWith(`${stem}-`)) return false;
    // A hyphen can also delimit a different change ID (e.g. id-next.md).
    if (entry.endsWith('.md'))
      return !isValidSddChangeId(basename(entry, '.md'));
    const sibling = join(directory, entry);
    const siblingId = archived ? entry.slice(11) : entry;
    return (
      !isValidSddChangeId(siblingId) ||
      !lstatMaybe(sibling)?.isDirectory() ||
      !lstatMaybe(join(sibling, `${siblingId}.md`))?.isFile()
    );
  });
  if (legacy) {
    const flatName = `${basename(changeRoot)}.md`;
    if (
      readdirSync(dirname(changeRoot)).some(
        (entry) => entry.toLowerCase() === flatName,
      )
    )
      entries.push(flatName);
  }
  return entries;
}

function localFile(root, name) {
  if (
    !name ||
    isAbsolute(name) ||
    name.includes('\\') ||
    !/^[a-zA-Z0-9_./-]+$/.test(name)
  )
    throw new Error('Invalid reviewed source path');
  const target = resolve(root, name);
  const rel = relative(root, target);
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel))
    throw new Error('Reviewed source escapes project');
  assertNoSymlinkAncestors(target);
  const stat = lstatMaybe(target);
  if (!stat?.isFile() || stat.isSymbolicLink())
    throw new Error('Reviewed source must be a regular file');
  return target;
}

function parseDeltas(text, errors, recordName) {
  const lines = text.split(/\r?\n/).filter((line) => line.trim());
  if (lines.length === 1 && lines[0] === '- None.') return [];
  const deltas = [];
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const match = /^- `([^`]+)` \*\*(.+?)\*\* — (\S.+)$/.exec(line);
    const metadata = match && parseRequirementDelta(match[1]);
    if (
      !metadata ||
      metadata.operation === 'INTERNAL' ||
      !match[2].trim() ||
      !match[3].trim()
    ) {
      errors.push(
        issue('SDD-DELTA-FORMAT', `Invalid durable delta: ${line}`, recordName),
      );
      continue;
    }
    const scenario = /^ {2}- GIVEN (.+); WHEN (.+); THEN (.+)\.$/.exec(
      lines[index + 1] ?? '',
    );
    if (scenario) index++;
    if (
      metadata.operation !== 'REMOVED' &&
      (!scenario || scenario.slice(1).some((value) => !value.trim()))
    ) {
      errors.push(
        issue(
          'SDD-DELTA-SCENARIO',
          `Concrete GIVEN/WHEN/THEN scenario is required for ${match[2]}`,
          recordName,
        ),
      );
    }
    if (metadata.operation === 'REMOVED' && scenario) {
      errors.push(
        issue(
          'SDD-DELTA-SCENARIO',
          'Removed requirements do not define new scenarios',
          recordName,
        ),
      );
    }
    deltas.push({
      ...metadata,
      title: match[2],
      statement: match[3],
      scenario: scenario?.slice(1),
    });
  }
  if (!lines.length) {
    errors.push(
      issue(
        'SDD-DELTA-FORMAT',
        'Declare deltas or explicitly use - None.',
        recordName,
      ),
    );
  }
  return deltas;
}

function preflightDeltas(root, deltas, errors, warnings, recordName) {
  const groups = new Map();
  for (const delta of deltas)
    groups.set(delta.capability, [
      ...(groups.get(delta.capability) ?? []),
      delta,
    ]);
  for (const [capability, entries] of groups) {
    const path = join(root, '.thoth', 'specs', capability, 'spec.md');
    const present = Boolean(lstatMaybe(path));
    try {
      assertNoSymlinkAncestors(path);
      const stat = present ? lstatSync(path) : undefined;
      if (present && (!stat.isFile() || stat.isSymbolicLink()))
        throw new Error('Not a regular canonical specification');
      const requirements = present
        ? parseCanonicalSpec(readFileSync(path, 'utf8')).requirements
        : new Map();
      const result = preflightRequirementDeltas({
        capability,
        present,
        requirements,
        deltas: entries,
      });
      errors.push(
        ...result.errors.map((entry) =>
          issue(entry.code, entry.message, recordName),
        ),
      );
      warnings.push(...result.warnings);
    } catch (error) {
      errors.push(
        issue(
          'SDD-DELTA-BASELINE',
          `${capability}: ${error.message}`,
          recordName,
        ),
      );
    }
  }
}

function settled(text) {
  if (!text?.trim() || /\bTBD\b/.test(text)) return false;
  return !text.split(/\r?\n/).some((line) => {
    const content = line
      .replace(/\*\*|__/g, '')
      .trim()
      .replace(/^(?:[-+*]|\d+[.)])\s+/, '')
      .replace(/^\[[ xX]\]\s*/, '')
      .replace(/^(?:AC|S|R)-\d+:\s*/, '');
    return /^(?:TBD|PENDING)(?=:|\s*$)/i.test(content);
  });
}

function validatePlan(text, legacy, complete, errors, recordName) {
  const report = (code, message) =>
    errors.push(issue(code, message, recordName));
  const required = legacy
    ? [
        'Intent',
        'Non-goals',
        'Acceptance',
        'Clarifications',
        'Decisions',
        'Durable deltas',
        'Plan',
        'Tasks',
      ]
    : flatSections.slice(1, 6);
  const read = (name) => section(text, name);
  for (const name of required) {
    if (!settled(read(name)))
      report('SDD-SECTION', `${name} is missing, incomplete, or unresolved`);
  }
  const decisionSections = legacy
    ? ['Decisions', 'Clarifications']
    : ['Decisions'];
  if (decisionSections.some((name) => !settled(read(name))))
    report(
      'SDD-DECISION',
      'Material choices must be settled before the plan is ready',
    );

  const specs = legacy ? (read('Acceptance') ?? '') : (read('Specs') ?? '');
  if (!legacy) {
    for (const name of ['Intent', 'Non-goals']) {
      if (!settled(section(specs, name, { level: '###' })))
        report('SDD-SECTION', `Specs needs concrete ${name.toLowerCase()}`);
    }
  }
  const prefix = legacy ? 'AC' : 'S';
  const idPattern = legacy ? /AC-\d+/.source : /S-[1-9]\d*/.source;
  const clausePattern = new RegExp(`^- (${idPattern}): (.+)$`);
  const clauses = specs
    .split(/\r?\n/)
    .filter((line) => line.startsWith(`- ${prefix}-`))
    .map((line) => clausePattern.exec(line));
  const ids = new Set(clauses.filter(Boolean).map((match) => match[1]));
  if (
    !clauses.length ||
    ids.size !== clauses.length ||
    clauses.some((match) => !settled(match?.[2]))
  )
    report(
      'SDD-ACCEPTANCE',
      `Acceptance requires unique, concrete ${prefix}-n identifiers`,
    );

  if (!legacy && !validRiskCitations(read('Risks') ?? '', ids))
    report(
      'SDD-RISK-CITATION',
      'Each named high risk must have a unique R-n and cite known S-n outcomes, or explicitly use - None.',
    );

  const tasks = read(legacy ? 'Tasks' : 'Plan') ?? '';
  if (!legacy && !settled(tasks.split(/^- \[/m, 1)[0]))
    report('SDD-SECTION', 'Plan needs an approach before the task rows');
  const taskPattern = new RegExp(
    String.raw`^- \[([ x])\] (${idPattern}): (.+)$`,
  );
  const rows = tasks
    .split(/\r?\n/)
    .filter((line) => line.startsWith('- ['))
    .map((line) => taskPattern.exec(line));
  const covered = new Set(rows.map((row) => row?.[2]));
  if (
    !rows.length ||
    covered.size !== ids.size ||
    rows.some((row) => !row || !ids.has(row[2]) || !settled(row[3]))
  )
    report(
      legacy ? 'SDD-TASK-COVERAGE' : 'SDD-SPEC-COVERAGE',
      'Plan tasks must cover only known acceptance with concrete work',
    );
  if (complete && rows.some((row) => row?.[1] === ' '))
    report('SDD-TASK-INCOMPLETE', 'All tasks must be complete');

  return [...ids];
}

function validRiskCitations(risks, ids) {
  const rows = risks.split(/\r?\n/).filter((line) => line.startsWith('- '));
  if (rows.length === 1 && rows[0] === '- None.') return true;
  const named = new Set();
  return (
    rows.length > 0 &&
    rows.every((line) => {
      const row = /^- (R-[1-9]\d*): (.+)$/.exec(line);
      if (!row || named.has(row[1]) || !settled(row[2])) return false;
      named.add(row[1]);
      const citations = row[2].match(/\bS-\d+\b/g) ?? [];
      return citations.length > 0 && citations.every((id) => ids.has(id));
    })
  );
}

// Whole-file textual binding: Markdown containers never hide candidates or markers.
function scanReviewBlock(text, legacy, marker, fenceName) {
  const openingPattern = new RegExp(
    `^(\\s*)(?:[>*+-]\\s*|\\d+[.)]\\s*)*(\`{3,}|~{3,})\\s*${fenceName}`,
    'i',
  );
  const lines = text.split(/(?<=\n)/).map((raw, index) => {
    const line = raw.replace(/\r?\n$/, '');
    return { raw, line: index === 0 ? line.replace(/^\uFEFF/, '') : line };
  });
  const markers = [];
  const fences = [];
  const verification = lines.findIndex(
    ({ line }) => line === '## Verification',
  );
  const closeout = lines.findIndex(
    ({ line }, index) => index > verification && line === '## Closeout',
  );
  const nextSection = lines.findIndex(
    ({ line }, index) => index > verification && line.startsWith('## '),
  );
  const verificationEnd = nextSection < 0 ? lines.length : nextSection;
  for (const [index, { line }] of lines.entries()) {
    if (line.trim() === marker) markers.push(index);
    const opening = openingPattern.exec(line);
    if (!opening) continue;
    let end = index + 1;
    for (; end < lines.length; end++) {
      const closing = /^(\s*)(`{3,}|~{3,})[ \t]*$/.exec(lines[end].line);
      if (
        closing &&
        closing[1] === opening[1] &&
        closing[2][0] === opening[2][0] &&
        closing[2].length >= opening[2].length
      )
        break;
    }
    fences.push({
      index,
      end,
      closed: end < lines.length,
      block: lines
        .slice(index, end + 1)
        .map(({ raw }) => raw)
        .join(''),
    });
  }
  let next = markers[0] + 1;
  while (next < lines.length && !lines[next].line.trim()) next++;
  const positioned =
    verification >= 0 &&
    (!legacy || closeout > verification) &&
    markers[0] > verification &&
    markers[0] < verificationEnd &&
    fences[0]?.index === next &&
    next < verificationEnd &&
    (!fences[0]?.closed || fences[0].end < verificationEnd);
  return {
    markers,
    fences,
    positioned,
  };
}

function legacyFieldAgrees(fields, label, expected) {
  const prefix = `**${label}**:`;
  const lines = fields.split(/\r?\n/).filter((line) => line.startsWith(prefix));
  return (
    lines.length === 0 ||
    (lines.length === 1 && lines[0] === `${prefix} ${expected}`)
  );
}

function validateOracleEnvelope({
  extraction,
  verificationFields,
  recordSha256,
  expectedRecord,
  errors,
  recordName,
}) {
  const { markers, fences, positioned } = extraction;
  if (markers.length > 1 || fences.length > 1) {
    errors.push(
      issue(
        'SDD-ORACLE-ENVELOPE-DUPLICATE',
        'Exactly one Oracle envelope marker and block are required',
        recordName,
      ),
    );
    return;
  }
  if (!markers.length || !fences.length || !positioned) {
    errors.push(
      issue(
        'SDD-ORACLE-ENVELOPE-MISSING',
        'Oracle envelope marker followed by a final-verification block is required',
        recordName,
      ),
    );
    return;
  }
  if (!fences[0].closed) {
    errors.push(
      issue(
        'SDD-ORACLE-ENVELOPE-INVALID',
        'Oracle envelope fence is unclosed',
        recordName,
      ),
    );
    return;
  }
  // Preserve the original wrapper and line endings for shared-contract validation.
  const result = validateResult(fences[0].block, {
    reviewKind: 'final-verification',
    recordSha256,
  });
  if (!result.valid) {
    errors.push(
      issue(
        'SDD-ORACLE-ENVELOPE-INVALID',
        result.issues
          .map((entry) => `${entry.code}: ${entry.message}`)
          .join('; '),
        recordName,
      ),
    );
    if (
      result.issues.some((entry) => entry.code === 'RECORD_DIGEST_MISMATCH')
    ) {
      errors.push(
        issue(
          'SDD-ORACLE-ENVELOPE-DIGEST-MISMATCH',
          'Oracle envelope digest does not match the reviewed record prefix',
          recordName,
        ),
        issue(
          'SDD-VERIFICATION-STALE',
          'Reviewed record does not match the content before Authorization',
          recordName,
        ),
      );
    }
    return;
  }
  const { review } = result.envelope;
  if (review.verdict !== 'PASS') {
    errors.push(
      issue(
        'SDD-ORACLE-ENVELOPE-NOT-PASS',
        'Oracle final-verification verdict must be PASS',
        recordName,
      ),
    );
  }
  if (review.reviewedRecord !== expectedRecord) {
    errors.push(
      issue(
        'SDD-ORACLE-ENVELOPE-RECORD-MISMATCH',
        `Oracle envelope must review ${expectedRecord}`,
        recordName,
      ),
    );
  }
  // Legacy bookkeeping is optional and can never substitute for the envelope.
  if (
    !legacyFieldAgrees(verificationFields, 'Reviewer', result.envelope.role) ||
    !legacyFieldAgrees(
      verificationFields,
      'Independent from implementer',
      'Yes',
    )
  ) {
    errors.push(
      issue(
        'SDD-VERIFICATION',
        'Legacy reviewer fields must identify an independent Oracle',
        recordName,
      ),
    );
  }
  if (
    !legacyFieldAgrees(
      verificationFields,
      'Reviewed record SHA-256',
      review.reviewedRecordSha256,
    )
  ) {
    errors.push(
      issue(
        'SDD-ORACLE-ENVELOPE-DIGEST-MISMATCH',
        'Oracle envelope and Reviewed record SHA-256 field must agree',
        recordName,
      ),
    );
  }
  if (!legacyFieldAgrees(verificationFields, 'Verdict', review.verdict)) {
    errors.push(
      issue(
        'SDD-ORACLE-ENVELOPE-VERDICT-MISMATCH',
        'Oracle envelope and Verdict field must agree',
        recordName,
      ),
    );
  }
}

const blankMarkdownLine = /^[ \t]*$/;
const blockHtmlTag =
  /^<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?=[ \t]|\/?>|$)/i;
const completeHtmlTag =
  /^(?:<[a-z][a-z\d-]*(?:[ \t]+[a-z_:][a-z\d_.:-]*(?:[ \t]*=[ \t]*(?:[^ \t"'=<>`]+|'[^']*'|"[^"]*"))?)*[ \t]*\/?>|<\/[a-z][a-z\d-]*[ \t]*>)[ \t]*$/i;

// CommonMark HTML block types 1–5 have terminators; 6 and 7 end at a blank line.
// Treat ambiguous standalone tags as block starts: raw HTML must not prove coverage.
function htmlBlockEnd(line) {
  const content = line.replace(/^ {0,3}/, '');
  if (!content.startsWith('<')) return undefined;
  const rawTag = /^<(pre|script|style|textarea)(?=[ \t>]|$)/i.exec(content);
  if (rawTag) return new RegExp(`</${rawTag[1]}>`, 'i');
  if (content.startsWith('<!--')) return /-->/;
  if (content.startsWith('<?')) return /\?>/;
  if (content.startsWith('<![CDATA[')) return /\]\]>/;
  if (/^<![a-z]/i.test(content)) return />/;
  if (blockHtmlTag.test(content) || completeHtmlTag.test(content))
    return blankMarkdownLine;
}

function codeSpanEnd(line, start, length) {
  const ticks = /`+/g;
  ticks.lastIndex = start;
  for (let closing = ticks.exec(line); closing; closing = ticks.exec(line)) {
    if (closing[0].length === length) return ticks.lastIndex;
  }
  return start;
}

// Comments cannot supply evidence. Both comment markers and pipes inside code are literal.
function verificationLineFields(line, inComment) {
  const token = /\\[\\`<]|`+|<!--| \| /g;
  const fields = [];
  let field = '';
  let start = 0;
  while (true) {
    if (inComment) {
      const end = line.indexOf('-->', start);
      if (end < 0) break;
      start = end + 3;
      token.lastIndex = start;
      inComment = false;
    }
    const match = token.exec(line);
    if (!match) {
      field += line.slice(start);
      break;
    }
    if (match[0][0] === '`') {
      token.lastIndex = codeSpanEnd(line, token.lastIndex, match[0].length);
    } else if (match[0] === '<!--' || match[0] === ' | ') {
      field += line.slice(start, match.index);
      start = token.lastIndex;
      if (match[0] === '<!--') {
        field += ' ';
        inComment = true;
      } else {
        fields.push(field);
        field = '';
      }
    }
  }
  fields.push(field);
  return { fields, inComment };
}

function* visibleMarkdownLines(text) {
  let inComment = false;
  let rawHtmlEnd;
  let fence;
  for (const line of text.split(/\r?\n/)) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/s.exec(line);
    if (fence) {
      if (
        marker &&
        marker[1][0] === fence[0] &&
        marker[1].length >= fence.length &&
        blankMarkdownLine.test(marker[2])
      )
        fence = undefined;
      continue;
    }
    if (rawHtmlEnd) {
      if (rawHtmlEnd.test(line)) rawHtmlEnd = undefined;
      continue;
    }
    if (!inComment) {
      // By column four (including a tab), no line is a top-level row or opener.
      if (/^(?: {4}| {0,3}\t)/.test(line)) continue;
      if (marker && (marker[1][0] === '~' || !marker[2].includes('`'))) {
        fence = marker[1];
        continue;
      }
      const end = htmlBlockEnd(line);
      if (end) {
        if (!end.test(line)) rawHtmlEnd = end;
        continue;
      }
    }
    const visible = verificationLineFields(line, inComment);
    if (!inComment) yield { line, fields: visible.fields };
    inComment = visible.inComment;
  }
}

function visibleMarkdownFields(text, select) {
  const rows = [];
  for (const { line, fields } of visibleMarkdownLines(text))
    if (select(line)) rows.push(fields);
  return rows;
}

function concreteVerificationField(field) {
  const value = field
    .replace(/<\/?[a-z][a-z\d-]*(?=[ \t/>])(?:[^<>"']|"[^"]*"|'[^']*')*>/gi, '')
    .replace(/&(?:[a-z][a-z\d]*|#\d+|#x[\da-f]+);/gi, '')
    .replace(/^[*_`\s]+|[*_`\s]+$/g, '');
  return (
    /[\p{L}\p{N}]/u.test(value) &&
    settled(value) &&
    !/^(?:NONE|PENDING|TBD)[.!?]*$/i.test(value)
  );
}

function hasVerificationCoverage(text, ids, legacy) {
  const labelPrefix = legacy ? 'AC-' : 'S-';
  const rows = visibleMarkdownFields(
    text,
    (line) =>
      line.startsWith(`- ${labelPrefix}`) ||
      line.startsWith(`* ${labelPrefix}`),
  );
  if (legacy && rows.length !== ids.length) return false;

  const labels = legacy
    ? String.raw`AC-\d+`
    : String.raw`S-[1-9]\d*(?:, S-[1-9]\d*)*`;
  const pattern = new RegExp(`^[-*] (${labels}): PASS$`);
  const known = new Set(ids);
  const covered = new Set();
  for (const fields of rows) {
    const match = pattern.exec(fields[0]);
    if (
      fields.length !== 3 ||
      !match ||
      !fields.slice(1).every(concreteVerificationField)
    )
      return false;
    for (const id of match[1].split(', ')) {
      if (!known.has(id)) return false;
      covered.add(id);
    }
  }
  return covered.size === known.size;
}

function fieldCandidates(text, labels) {
  const names = labels.map((label) => label.toLowerCase());
  return text.split(/\r?\n/).filter((line) => {
    const field = /^\s*(?:[>*+-]\s*|\d+[.)]\s*)*(\*\*[^*]+\*\*)\s*:/.exec(line);
    return field && names.includes(`${field[1].toLowerCase()}:`);
  });
}

function authorizationIssues(text, proof, strict, recordName) {
  const errors = [];
  const authorizationHeading = /^## Authorization$/m.exec(proof);
  const auth = section(proof, 'Authorization') ?? '';
  const reviewDisposition =
    /^\*\*Plan review\*\*: (OKAY|NOT_REQUESTED|SKIPPED)$/m.exec(auth)?.[1];
  const selectionLines =
    auth.match(/^\*\*Plan review selection\*\*:.*$/gm) ?? [];
  const reviewSelection =
    selectionLines.length === 1
      ? /^\*\*Plan review selection\*\*: (EXPLICIT_REVIEW|EXPLICIT_SKIP|DEFAULT_REVIEW_AFTER_3)$/.exec(
          selectionLines[0],
        )?.[1]
      : undefined;
  if (
    !authorizationHeading ||
    (strict &&
      (fieldCandidates(text, ['**Implementation**:']).length !== 1 ||
        fieldCandidates(text, ['**Plan review**:']).length !== 1 ||
        fieldCandidates(text, ['**Plan review selection**:']).length !==
          selectionLines.length)) ||
    !reviewDisposition ||
    !/^\*\*Implementation\*\*: AUTHORIZED$/m.test(auth)
  ) {
    errors.push(
      issue(
        'SDD-AUTHORIZATION',
        'Plan-review disposition and separate implementation authorization are required',
        recordName,
      ),
    );
  }
  // Only records using legacy selection bookkeeping need provenance.
  const legacySelection =
    selectionLines.length > 0 || reviewDisposition === 'SKIPPED';
  if (
    legacySelection &&
    !(
      (reviewDisposition === 'SKIPPED' &&
        reviewSelection === 'EXPLICIT_SKIP') ||
      (reviewDisposition === 'OKAY' &&
        ['EXPLICIT_REVIEW', 'DEFAULT_REVIEW_AFTER_3'].includes(reviewSelection))
    )
  ) {
    errors.push(
      issue(
        'SDD-REVIEW-SELECTION',
        'Plan-review selection must support the recorded disposition',
        recordName,
      ),
    );
  }
  return errors;
}

// Advisory only. Never decide whether the user's request is still in force.
function resumeHint(text, recordName) {
  const proof = Array.from(visibleMarkdownLines(text), ({ line }) => line).join(
    '\n',
  );
  if (authorizationIssues(text, proof, true, recordName).length)
    return { next: 'resolve-authorization' };
  const tasks = (source) =>
    section(source, 'Plan', { trim: false })?.match(/^- \[.*$/gm) ?? [];
  const rows = tasks(text);
  const visible = tasks(proof);
  if (
    !rows.length ||
    rows.length !== visible.length ||
    rows.some((row, index) => row !== visible[index])
  )
    return { next: 'reconcile-plan' };
  const index = rows.findIndex((row) => row.startsWith('- [ ]'));
  if (index < 0) return { next: 'verify' };
  const acceptance = /^- \[ \] (S-\d+):/.exec(rows[index])?.[1];
  return acceptance
    ? { next: 'check-unit', task: index + 1, acceptance }
    : { next: 'reconcile-plan' };
}

function validateCandidate(text, root, record, report) {
  const baseLabel = '**Review base tree**:';
  const candidateLabel = '**Review candidate**:';
  const bases = fieldCandidates(text, [baseLabel]);
  const candidates = fieldCandidates(text, [candidateLabel]);
  let actual;
  try {
    if (!hasGitMetadata(root) && !bases.length && !candidates.length) return;
    const visible = Array.from(visibleMarkdownLines(text), ({ line }) => line);
    const decisions =
      section(visible.join('\n'), 'Decisions')?.split(/\r?\n/) ?? [];
    const base = /^\*\*Review base tree\*\*: ([0-9a-f]+)$/.exec(bases[0])?.[1];
    if (!base || bases.length !== 1 || !decisions.includes(bases[0])) {
      report(
        'SDD-CANDIDATE-BASE',
        'Declare one visible Review base tree in Decisions before implementation',
      );
      return;
    }
    actual = reviewCandidate(root, base, record);
    if (
      candidates.length !== 1 ||
      candidates[0] !== `${candidateLabel} sha256:${actual}` ||
      !decisions.includes(candidates[0])
    ) {
      report(
        'SDD-CANDIDATE',
        'Freeze candidateSha256 in Decisions and obtain a fresh review',
      );
    }
  } catch (error) {
    // Git errors can contain local paths, configuration and command output.
    report(
      'SDD-CANDIDATE',
      error instanceof Error && !('code' in error)
        ? error.message
        : 'Cannot verify the committed Git range. Check Git access and the base tree.',
    );
  }
  return actual;
}

const focusedMode = `${modeLabel} root-focused`;
const oracleFields = [
  oracleMarker,
  '**Reviewer**:',
  '**Independent from implementer**:',
  '**Reviewed record SHA-256**:',
  '**Verdict**:',
];

// Require an explicit planning decision. A missing gate result never selects it.
function usesRootChecks(text, header, legacy, oracle, standalone) {
  const declarations = fieldCandidates(text, [modeLabel]);
  const risk = '**Risk**: low';
  return (
    !legacy &&
    declarations.length === 1 &&
    declarations[0] === focusedMode &&
    section(text, 'Decisions')?.split(/\r?\n/).includes(focusedMode) &&
    visibleMarkdownFields(text, (line) => line === focusedMode).length === 1 &&
    fieldCandidates(text, ['**Risk**:']).length === 1 &&
    header.split(/\r?\n/).includes(risk) &&
    visibleMarkdownFields(text, (line) => line === risk).length === 1 &&
    section(text, 'Risks') === '- None.' &&
    visibleMarkdownFields(text, (line) => line === '## Risks').length === 1 &&
    !fieldCandidates(text, [...oracleFields, standaloneMarker]).length &&
    !standalone.fences.length &&
    !oracle.fences.length
  );
}

function validateStandaloneMode(text, extraction, reviewMode, legacy, report) {
  const declarations = fieldCandidates(text, [modeLabel]);
  const markers = fieldCandidates(text, [standaloneMarker]);
  if (reviewMode === undefined) {
    if (declarations.length || markers.length || extraction.fences.length)
      report('MODE', 'Standalone review requires explicit --review-mode');
    return;
  }
  const expected = `${modeLabel} ${reviewMode}`;
  const [prefix] = text.split(/^## Authorization\r?$/m, 1);
  const decisions = section(prefix, 'Decisions', { trim: false }) ?? '';
  if (
    legacy ||
    declarations.length !== 1 ||
    declarations[0] !== expected ||
    !decisions.split(/\r?\n/).includes(expected) ||
    !visibleMarkdownFields(text, (line) => line === expected).length
  )
    report(
      'MODE',
      `Exactly one visible ${expected} is required in Decisions before Authorization on the flat record`,
    );
}

function validateStandaloneReview({
  text,
  extraction,
  oracle,
  reviewMode,
  requireReceipt,
  expectedRecord,
  report,
}) {
  if (oracle.fences.length || fieldCandidates(text, oracleFields).length)
    report(
      'MIXED',
      'Oracle envelope and legacy verdict fields cannot accompany standalone review',
    );

  const { markers, fences, positioned } = extraction;
  const candidates = fieldCandidates(text, [standaloneMarker]);
  if (!candidates.length && !fences.length) {
    if (requireReceipt)
      report('MISSING', 'A standalone final-review receipt is required');
    return;
  }
  if (
    candidates.length !== 1 ||
    candidates[0] !== standaloneMarker ||
    markers.length !== 1 ||
    fences.length !== 1 ||
    !positioned ||
    !fences[0].closed ||
    !visibleMarkdownFields(text, (line) => line === standaloneMarker).length
  ) {
    report(
      'INVALID',
      'Exactly one visible standalone review marker and closed receipt are required in Verification',
    );
    return;
  }

  // A fixed-line receipt admits no duplicate, unknown, or reordered fields.
  const lines = fences[0].block.replace(/\r?\n$/, '').split(/\r?\n/);
  const keys = [
    'Mode',
    'Reviewed record',
    'Reviewed record SHA-256',
    'Verdict',
    'Reviewer',
    'Basis',
    'Evidence',
  ];
  const values = keys.map((key, index) => {
    const prefix = `${key}: `;
    const line = lines[index + 1];
    return line?.startsWith(prefix) ? line.slice(prefix.length) : '';
  });
  const [mode, path, digest, verdict, ...documentation] = values;
  if (
    lines.length !== keys.length + 2 ||
    lines[0] !== `\`\`\`${standaloneFence}` ||
    lines.at(-1) !== '```' ||
    values.some((value) => !value || value !== value.trim()) ||
    !/^[a-f0-9]{64}$/.test(digest) ||
    !['PASS', 'FAIL', 'BLOCKED'].includes(verdict) ||
    !documentation.every(
      (value) =>
        concreteVerificationField(value) &&
        !/^(?:n\/a|unknown|not run|not available|placeholder)[.!?]*$/i.test(
          value,
        ),
    )
  ) {
    report(
      'INVALID',
      'Malformed standalone receipt or missing concrete reviewer, basis or evidence',
    );
    return;
  }
  if (mode !== reviewMode)
    report(
      'MODE',
      'Receipt mode must match the explicitly selected standalone mode',
    );
  if (path !== expectedRecord)
    report(
      'RECORD-MISMATCH',
      `Standalone receipt must review ${expectedRecord}`,
    );
  if (digest !== recordPrefixSha256(text))
    report(
      'STALE',
      'Standalone receipt does not match the content before Authorization',
    );
  if (verdict !== 'PASS')
    report('NOT-PASS', 'Standalone final-review verdict must be PASS');
}

export function validate({ change, through, reviewMode }) {
  if (reviewMode !== undefined) parseStandaloneReviewMode(reviewMode);
  if (!gates.includes(through))
    throw new Error(`Invalid SDD validation stage: ${through}
${usage}`);
  const complete = through === 'verify' || through === 'archive';
  const errors = [];
  const warnings = [];
  const specBaselines = [];
  let location;
  try {
    location = resolveSddChangeLocation(change);
    const directory = location.legacy
      ? location.changeRoot
      : dirname(location.recordPath);
    if (location.legacy && !lstatMaybe(directory)?.isDirectory())
      fail(
        'SDD-CHANGE-PATH',
        'Legacy change directory must be a regular directory',
      );
    if (lstatMaybe(directory)?.isDirectory()) {
      for (const entry of auxiliaryArtifacts(location)) {
        errors.push(
          issue(
            'SDD-AUXILIARY-ARTIFACT',
            `Only one record is allowed for this change; found ${entry}`,
            `${location.id}.md`,
          ),
        );
      }
    }
  } catch (error) {
    const code = error.code?.startsWith('SDD-')
      ? error.code
      : 'SDD-CHANGE-PATH';
    return {
      valid: false,
      through,
      changeRoot: resolve(change),
      errors: [issue(code, error.message)],
      warnings,
      deltas: [],
    };
  }

  const {
    projectRoot,
    changeRoot,
    id,
    recordPath,
    archived,
    archiveDate,
    legacy,
  } = location;
  let text;
  try {
    const stat = lstatMaybe(recordPath);
    if (!stat?.isFile() || stat.isSymbolicLink())
      throw new Error(`${id}.md must be a regular file`);
    const bytes = readFileSync(recordPath);
    if (reviewMode !== undefined && !isUtf8(bytes))
      fail(
        'SDD-STANDALONE-REVIEW-INVALID',
        'Standalone records must be valid UTF-8 for exact digest binding',
      );
    text = bytes.toString('utf8');
  } catch (error) {
    const code =
      error.code === 'SDD-STANDALONE-REVIEW-INVALID'
        ? error.code
        : 'SDD-CHANGE-MISSING';
    errors.push(issue(code, error.message, `${id}.md`));
    return {
      valid: false,
      through,
      projectRoot,
      changeRoot,
      changeId: id,
      recordPath,
      archived,
      archiveDate,
      errors,
      warnings,
      deltas: [],
    };
  }

  const recordName = `${id}.md`;
  if (legacy && !archived) {
    const message =
      'Legacy active record must move to .thoth/changes/<id>.md before final verification';
    warnings.push(issue('SDD-LEGACY-ACTIVE-PATH', message, recordName));
    if (complete) errors.push(issue('SDD-CHANGE-PATH', message, recordName));
  }

  const header = text.replace(/^\uFEFF/, '').split(/^## /m, 1)[0];
  if (
    !new RegExp(`^# Change: ${id}$`, 'm').test(header) ||
    !/^\*\*Classification\*\*: substantial$/m.test(header) ||
    !/^\*\*Scope\*\*: (?:local|coordinated|cross-cutting)$/m.test(header) ||
    !/^\*\*Uncertainty\*\*: (?:low|medium|high)$/m.test(header) ||
    !/^\*\*Risk\*\*: (?:low|medium|high)$/m.test(header)
  ) {
    errors.push(
      issue(
        'SDD-HEADER',
        'Record identity, substantial classification, scope, uncertainty, and risk are required',
        recordName,
      ),
    );
  }
  const headings = [...text.matchAll(/^## ([^\r\n]+)$/gm)].map(
    (match) => match[1],
  );
  const normalized = headings.map((name) => name.trim().toLowerCase());
  if (new Set(normalized).size !== headings.length) {
    errors.push(
      issue(
        'SDD-DUPLICATE-SECTION',
        'Canonical record sections must be unique',
        recordName,
      ),
    );
  }
  if (
    !legacy &&
    through !== 'explore' &&
    headings.some((name, index) => {
      const position = flatSections.indexOf(name);
      return (
        position < 0 ||
        (index > 0 && position <= flatSections.indexOf(headings[index - 1]))
      );
    })
  ) {
    errors.push(
      issue(
        'SDD-SECTION',
        'Canonical record sections must appear in template order',
        recordName,
      ),
    );
  }
  const logName = legacy ? 'Exploration' : 'Log';
  const log = section(text, logName);
  if (!settled(legacy ? log : log?.split(/\r?\n/, 1)[0])) {
    errors.push(
      issue(
        'SDD-SECTION',
        `${logName} must ${legacy ? 'record exploration' : 'start with the verbatim request'}`,
        recordName,
      ),
    );
  }

  const ids =
    through === 'explore'
      ? []
      : validatePlan(text, legacy, complete, errors, recordName);
  const deltaSection =
    through === 'explore'
      ? undefined
      : section(text, legacy ? 'Durable deltas' : 'Deltas');
  const deltas = deltaSection
    ? parseDeltas(deltaSection, errors, recordName)
    : [];
  if (deltaSection)
    preflightDeltas(projectRoot, deltas, errors, warnings, recordName);

  const reportStandalone = (code, message) =>
    errors.push(
      issue(
        code === 'STALE'
          ? 'SDD-VERIFICATION-STALE'
          : `SDD-STANDALONE-REVIEW-${code}`,
        message,
        recordName,
      ),
    );
  const standalone = scanReviewBlock(
    text,
    legacy,
    standaloneMarker,
    standaloneFence,
  );
  const oracle = scanReviewBlock(text, legacy, oracleMarker, 'thoth-result');
  const rootChecks =
    reviewMode === undefined &&
    usesRootChecks(text, header, legacy, oracle, standalone);
  if (!rootChecks && fieldCandidates(text, [modeLabel]).includes(focusedMode))
    errors.push(
      issue(
        'SDD-ROOT-CHECKS',
        'Declare root-focused once in Decisions only for low risk with Risks set to - None. Remove all review fields, receipts and mode flags.',
        recordName,
      ),
    );
  else if (!rootChecks)
    validateStandaloneMode(
      text,
      standalone,
      reviewMode,
      legacy,
      reportStandalone,
    );
  // Archived records retain the original active path used for review.
  const expectedRecord = legacy
    ? `.thoth/changes/${id}/${id}.md`
    : `.thoth/changes/${id}.md`;
  if (reviewMode !== undefined)
    validateStandaloneReview({
      text,
      extraction: standalone,
      oracle,
      reviewMode,
      requireReceipt: through === 'archive',
      expectedRecord,
      report: reportStandalone,
    });

  let candidateSha256;
  if (
    complete &&
    !archived &&
    !legacy &&
    !rootChecks &&
    reviewMode === undefined
  )
    candidateSha256 = validateCandidate(
      text,
      projectRoot,
      expectedRecord,
      (code, message) => {
        errors.push(issue(code, message, recordName));
      },
    );

  if (complete) {
    // A focused record has no independent receipt. Keep Markdown state across
    // headings so a comment or code sample cannot authorize work or prove it.
    const proof = rootChecks
      ? Array.from(visibleMarkdownLines(text), ({ line }) => line).join('\n')
      : text;
    errors.push(...authorizationIssues(text, proof, rootChecks, recordName));
    const verificationText =
      section(proof, 'Verification', { trim: false }) ?? '';
    // Envelope contents are not record fields, AC rows, or reviewed source lines.
    const extraction = reviewMode === undefined ? oracle : standalone;
    const verificationFields = extraction.fences.reduce(
      (fields, fence) =>
        fence.closed ? fields.replace(fence.block, '') : fields,
      verificationText,
    );
    const verified = verificationFields.trim();
    if (through === 'archive') {
      if (reviewMode === undefined && !rootChecks)
        validateOracleEnvelope({
          extraction,
          verificationFields,
          recordSha256: recordPrefixSha256(text),
          expectedRecord,
          errors,
          recordName,
        });
      // Preserve inline comment and code-span boundaries in the evidence parser.
      const evidence = rootChecks
        ? (section(text, 'Verification', { trim: false }) ?? '')
        : verificationText;
      if (!hasVerificationCoverage(evidence, ids, legacy)) {
        errors.push(
          issue(
            'SDD-VERIFICATION-COVERAGE',
            'Every accepted outcome needs concrete PASS check and evidence',
            recordName,
          ),
        );
      }
    }
    const sources = verified
      .split(/\r?\n/)
      .filter((line) => line.startsWith('- Source:'));
    if (!sources.length) {
      errors.push(
        issue(
          'SDD-VERIFICATION-SOURCE',
          'Reviewed source digests are required',
          recordName,
        ),
      );
    }
    const affectedSpecs = new Map(
      [...new Set(deltas.map((delta) => delta.capability))].map(
        (capability) => [`.thoth/specs/${capability}/spec.md`, capability],
      ),
    );
    const reviewedSources = [];
    for (const line of sources) {
      const match = /^- Source: ([^ |]+) \| sha256:([a-f0-9]{64})$/.exec(line);
      const absent = /^- Source: ([^ |]+) \| absent$/.exec(line);
      if (match) {
        const source = {
          line,
          path: match[1],
          state: 'present',
          sha256: match[2],
          valid: false,
        };
        reviewedSources.push(source);
        try {
          if (
            sha(readFileSync(localFile(projectRoot, source.path))) !==
            source.sha256
          )
            throw new Error('Missing, invalid or stale source');
          source.valid = true;
        } catch (error) {
          errors.push(
            issue(
              affectedSpecs.has(source.path)
                ? 'SDD-VERIFICATION-SPEC-BASELINE'
                : 'SDD-VERIFICATION-SOURCE',
              `${line}: ${error.message}`,
              recordName,
            ),
          );
        }
      } else if (absent && affectedSpecs.has(absent[1])) {
        reviewedSources.push({
          line,
          path: absent[1],
          state: 'absent',
          valid: true,
        });
      } else {
        errors.push(
          issue(
            'SDD-VERIFICATION-SOURCE',
            `${line}: Missing, invalid or stale source`,
            recordName,
          ),
        );
      }
    }
    for (const [specPath, capability] of affectedSpecs) {
      const entries = reviewedSources.filter(
        (source) => source.path === specPath,
      );
      if (entries.length !== 1) {
        errors.push(
          issue(
            'SDD-VERIFICATION-SPEC-BASELINE',
            `${specPath}: exactly one reviewed canonical baseline is required`,
            recordName,
          ),
        );
        continue;
      }
      const [baseline] = entries;
      const target = resolve(projectRoot, specPath);
      try {
        assertNoSymlinkAncestors(target);
        if (baseline.state === 'absent') {
          if (lstatMaybe(target))
            throw new Error(
              'Reviewed-absent canonical specification now exists',
            );
          let parent = dirname(target);
          while (
            parent !== projectRoot &&
            parent.startsWith(`${projectRoot}${sep}`)
          ) {
            const stat = lstatMaybe(parent);
            if (stat && (!stat.isDirectory() || stat.isSymbolicLink()))
              throw new Error(
                'Canonical specification parent is not a directory',
              );
            parent = dirname(parent);
          }
          specBaselines.push({ capability, path: specPath, state: 'absent' });
        } else if (baseline.valid) {
          specBaselines.push({
            capability,
            path: specPath,
            state: 'present',
            sha256: baseline.sha256,
          });
        }
      } catch (error) {
        errors.push(
          issue(
            'SDD-VERIFICATION-SPEC-BASELINE',
            `${specPath}: ${error.message}`,
            recordName,
          ),
        );
      }
    }
    if (
      through === 'archive' &&
      ((rootChecks && fieldCandidates(text, ['**Archive**:']).length !== 1) ||
        !/^\*\*Archive\*\*: READY$/m.test(
          legacy ? (section(text, 'Closeout') ?? '') : verificationFields,
        ))
    ) {
      errors.push(
        issue('SDD-ARCHIVE-READINESS', 'Archive must be READY', recordName),
      );
    }
  }

  return {
    valid: errors.length === 0,
    through,
    projectRoot,
    changeRoot,
    changeId: id,
    recordPath,
    archived,
    archiveDate,
    errors,
    warnings,
    deltas,
    specBaselines,
    candidateSha256,
    resume:
      through === 'plan' && !legacy && !archived && !errors.length
        ? resumeHint(text, recordName)
        : undefined,
  };
}

function args(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--json') options.json = true;
    else if (argv[i] === '--review-mode')
      options.reviewMode = parseStandaloneReviewMode(
        argv[++i],
        options.reviewMode,
      );
    else if (['--change', '--through'].includes(argv[i]))
      options[argv[i].slice(2)] = argv[++i];
    else
      throw new Error(`Unknown argument: ${argv[i]}
${usage}`);
  }
  if (!options.change || !options.through)
    throw new Error(`--change and --through are required
${usage}`);
  return options;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    const options = args(process.argv.slice(2));
    const result = validate(options);
    process.stdout.write(
      `${options.json ? JSON.stringify(result) : result.valid ? 'Substantial SDD record is structurally valid.' : result.errors.map((entry) => `${entry.code}: ${entry.message}`).join('\n')}\n`,
    );
    if (!options.json) {
      for (const warning of result.warnings) {
        process.stderr.write(`${warning.code}: ${warning.message}
`);
      }
    }
    process.exitCode = result.valid ? 0 : 1;
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 2;
  }
}
