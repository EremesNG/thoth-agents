import { readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { recordPrefixSha256 } from './record-digest.mjs';
import contract from './result-contract.json' with { type: 'json' };

const childPath = (path, key) =>
  `${path}/${String(key).replaceAll('~', '~0').replaceAll('/', '~1')}`;

/** Parse JSON ourselves so duplicate keys cannot be erased by JSON.parse. */
function parseStrictJSON(source) {
  let cursor = 0;
  const fail = (code, path, message) => {
    throw { code, path, message };
  };
  const whitespace = () => {
    while (/[\t\n\r ]/.test(source[cursor] ?? '\0')) cursor++;
  };
  const syntax = (path) =>
    fail('JSON_SYNTAX', path, `Invalid JSON at offset ${cursor}.`);
  function string(path) {
    const start = cursor++;
    while (cursor < source.length) {
      const char = source[cursor++];
      if (char === '\\') cursor++;
      else if (char === '"') {
        try {
          return JSON.parse(source.slice(start, cursor));
        } catch {
          syntax(path);
        }
      }
    }
    syntax(path);
  }
  function value(path, depth) {
    if (depth > 256)
      fail('JSON_SYNTAX', path, 'JSON nesting exceeds 256 levels.');
    whitespace();
    const char = source[cursor];
    if (char === '"') return string(path);
    if (char === '{' || char === '[') {
      const isObject = char === '{';
      const close = isObject ? '}' : ']';
      const result = isObject ? Object.create(null) : [];
      const keys = new Set();
      cursor++;
      whitespace();
      if (source[cursor] === close) {
        cursor++;
        return result;
      }
      for (;;) {
        let key = result.length;
        if (isObject) {
          if (source[cursor] !== '"') syntax(path);
          key = string(path);
          if (keys.has(key))
            fail(
              'JSON_DUPLICATE_KEY',
              childPath(path, key),
              `Duplicate key ${JSON.stringify(key)}.`,
            );
          keys.add(key);
          whitespace();
          if (source[cursor++] !== ':') syntax(path);
        }
        result[key] = value(childPath(path, key), depth + 1);
        whitespace();
        if (source[cursor] === close) {
          cursor++;
          return result;
        }
        if (source[cursor++] !== ',') syntax(path);
        whitespace();
      }
    }
    const token =
      /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(
        source.slice(cursor),
      );
    if (!token) syntax(path);
    cursor += token[0].length;
    const result = JSON.parse(token[0]);
    if (typeof result === 'number' && !Number.isFinite(result)) syntax(path);
    return result;
  }
  const result = value('', 0);
  whitespace();
  if (cursor !== source.length) syntax('');
  return result;
}

function checkExpectations(options, issue) {
  if (
    options.noRecord &&
    (options.recordSha256 !== undefined ||
      (options.reviewKind !== undefined &&
        options.reviewKind !== contract.rules.recordBindingReviewKind))
  )
    issue(
      'EXPECTATION_INVALID',
      '',
      'No-record mode requires final-verification without an expected digest.',
    );
  const expectations = [
    ['role', Object.keys(contract.roles)],
    ['reviewKind', Object.keys(contract.reviewKinds)],
  ];
  for (const [key, values] of expectations) {
    if (options[key] !== undefined && !values.includes(options[key]))
      issue('EXPECTATION_INVALID', '', `Unknown expected ${key}.`);
  }
  if (
    options.recordSha256 !== undefined &&
    !/^[a-f0-9]{64}$/.test(options.recordSha256)
  )
    issue(
      'EXPECTATION_INVALID',
      '',
      'Expected digest must be 64 lowercase hex characters.',
    );
}

const isFenceLine = (line) => /^(?:`{3,}|~{3,})/.test(line);
const isVerdictLine = (line) => line.startsWith('thoth-gate-verdict ');
const isOpenCodeVerdictLine = (line) =>
  /^\s*thoth-gate-verdict(?:\s|$)/.test(line);

function unwrapSubagent(message, lines) {
  if (!message.startsWith('<subagent ')) return message;
  if (lines.at(-1) !== '</subagent>') return '';
  const opener = lines.lastIndexOf('```thoth-result');
  if (opener < 1) return '';
  const header = lines.slice(0, opener).join('\n').trimEnd();
  // Native descriptions are interpolated verbatim, not escaped attributes.
  // Only structural lines and the completed-state marker are authoritative.
  if (
    !header.includes('state="completed"') ||
    lines
      .slice(0, opener)
      .some((line) => isFenceLine(line) || isVerdictLine(line))
  )
    return '';
  return lines.slice(opener, -1).join('\n').trim();
}

function unwrapBackgroundResult(lines) {
  if (lines.at(-1) !== '</background-result>') return '';
  const opener = lines.lastIndexOf('```thoth-result');
  if (opener < 1) return '';
  const header = lines.slice(0, opener);
  // Descriptions are unescaped. With two possible terminators, the lines
  // between them could be child prose rather than part of the description.
  if (
    header.filter((line) => line.endsWith('">')).length !== 1 ||
    !/^<background-result kind="subagent" sessionID="[^"\n]+" state="completed" description="[\s\S]*">(?:\n[^\S\n]*)*$/.test(
      header.join('\n'),
    ) ||
    header
      .slice(1)
      .some((line) =>
        /^\s*<\/?(?:background-result|subagent)(?:\s|>)/.test(line),
      )
  )
    return '';
  return lines.slice(opener, -1).join('\n').trim();
}

function parseEnvelope(message, openCodeReport = false) {
  const complete = typeof message === 'string' ? message.trim() : '';
  const lines = complete.split(/\r\n|\r|\n/);
  // Check structural lines in the complete delivery, including the header.
  const singleEnvelope =
    lines.filter(isFenceLine).length === 2 &&
    !lines.some(openCodeReport ? isOpenCodeVerdictLine : isVerdictLine);
  let trimmed = '';
  if (singleEnvelope) {
    trimmed =
      openCodeReport && complete.startsWith('<background-result ')
        ? unwrapBackgroundResult(lines)
        : unwrapSubagent(complete, lines);
  }
  const block = new RegExp(
    `^\`\`\`${contract.fence}\\r?\\n([\\s\\S]*?)\\r?\\n\`\`\`$`,
  ).exec(trimmed);
  if (!block) {
    return {
      issues: [
        {
          code: 'ENVELOPE_FORMAT',
          path: '',
          message:
            'Expected exactly one thoth-result fence and no surrounding prose.',
        },
      ],
    };
  }
  try {
    return { envelope: parseStrictJSON(block[1]), issues: [] };
  } catch (error) {
    return { issues: [error] };
  }
}

function validateEnvelope(parsed, options) {
  const issues = [];
  const issue = (code, path, text) =>
    issues.push({ code, path, message: text });
  const invalid = () => ({ valid: false, issues });
  checkExpectations(options, issue);
  if (issues.length) return invalid();
  if (parsed.issues.length) return { valid: false, issues: parsed.issues };
  const { envelope } = parsed;
  function check(value, schema, path) {
    const type =
      value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.includes(type)) {
      issue('TYPE_MISMATCH', path, `Expected ${types.join(' or ')}.`);
      return;
    }
    if ('const' in schema && value !== schema.const)
      issue('INVALID_VALUE', path, 'Value differs from required constant.');
    if (schema.enum && !schema.enum.includes(value))
      issue('INVALID_VALUE', path, 'Value is not in the allowed enumeration.');
    if (type === 'string') {
      if (schema.minLength && value.length < schema.minLength)
        issue('INVALID_VALUE', path, 'String must not be empty.');
      if (schema.pattern && !new RegExp(schema.pattern).test(value))
        issue(
          'INVALID_VALUE',
          path,
          'String does not match the required pattern.',
        );
    }
    if (type === 'array') {
      value.forEach((item, index) => {
        check(item, schema.items, childPath(path, index));
      });
    }
    if (type === 'object') {
      for (const key of schema.required)
        if (!Object.hasOwn(value, key))
          issue(
            'REQUIRED_FIELD',
            childPath(path, key),
            'Required field is missing.',
          );
      for (const key of Object.keys(value)) {
        if (!Object.hasOwn(schema.properties, key))
          issue(
            'UNDECLARED_FIELD',
            childPath(path, key),
            'Undeclared field is forbidden.',
          );
        else check(value[key], schema.properties[key], childPath(path, key));
      }
    }
  }
  const roleSchema =
    envelope &&
    typeof envelope.role === 'string' &&
    Object.hasOwn(contract.roles, envelope.role)
      ? contract.roles[envelope.role]
      : { properties: {}, required: [] };
  check(
    envelope,
    {
      ...contract.common,
      properties: { ...contract.common.properties, ...roleSchema.properties },
      required: [...contract.common.required, ...roleSchema.required],
    },
    '',
  );
  if (issues.length) return invalid();
  if (
    options.noRecord &&
    envelope.review.kind !== contract.rules.recordBindingReviewKind
  ) {
    issue(
      'EXPECTATION_INVALID',
      '/review/kind',
      'No-record mode requires final-verification.',
    );
    return invalid();
  }
  if (options.role && envelope.role !== options.role)
    issue('ROLE_MISMATCH', '/role', 'Role does not match assignment.');
  if (options.reviewKind && envelope.review.kind !== options.reviewKind)
    issue(
      'REVIEW_KIND_MISMATCH',
      '/review/kind',
      'Review kind does not match assignment.',
    );
  const ids = new Set();
  envelope.evidence.forEach((entry, index) => {
    if (contract.rules.evidenceIdUnique && ids.has(entry.id))
      issue(
        'EVIDENCE_ID_DUPLICATE',
        `/evidence/${index}/id`,
        'Evidence ids must be unique.',
      );
    ids.add(entry.id);
  });
  for (const field of contract.rules.evidenceReferences) {
    envelope[field].forEach((entry, index) => {
      entry.evidenceIds.forEach((id, ref) => {
        if (!ids.has(id))
          issue(
            'EVIDENCE_REFERENCE',
            `/${field}/${index}/evidenceIds/${ref}`,
            'Reference does not identify supplied evidence.',
          );
      });
    });
  }
  const { kind, verdict } = envelope.review;
  if (!contract.reviewKinds[kind].verdicts.includes(verdict))
    issue(
      'VERDICT_MISMATCH',
      '/review/verdict',
      'Verdict is not allowed for this review kind.',
    );
  if (contract.rules.positiveVerdicts.includes(verdict)) {
    if (envelope.status !== contract.rules.positiveStatus)
      issue(
        'VERDICT_STATUS',
        '/status',
        'Positive verdict requires complete status.',
      );
    envelope.risks.forEach((risk, index) => {
      if (!contract.rules.positiveAllowsBlockingRisks && risk.blocking)
        issue(
          'BLOCKING_RISK',
          `/risks/${index}/blocking`,
          'Positive verdict forbids blocking risks.',
        );
    });
  } else if (!options.noRecord) {
    const { citationPattern, maxBlockingFindings } =
      contract.rules.recordBoundBlockingFindings;
    const citation = new RegExp(citationPattern);
    let blockingFindings = 0;
    for (const [index, risk] of envelope.risks.entries()) {
      if (!risk.blocking) continue;
      blockingFindings++;
      if (!citation.test(risk.description))
        issue(
          'BLOCKER_CITATION_REQUIRED',
          `/risks/${index}/description`,
          'Blocking finding must cite an S-n or R-n identifier.',
        );
    }
    if (blockingFindings > maxBlockingFindings)
      issue(
        'BLOCKER_LIMIT_EXCEEDED',
        '/risks',
        `Record-bound gate allows at most ${maxBlockingFindings} blocking findings.`,
      );
  }
  if (options.noRecord) {
    for (const key of contract.rules.recordBindingForbiddenUnderNoRecord) {
      if (Object.hasOwn(envelope.review, key))
        issue(
          'RECORD_BINDING_FORBIDDEN',
          `/review/${key}`,
          'No-record mode forbids reviewed record binding.',
        );
    }
  } else if (envelope.review.kind === contract.rules.recordBindingReviewKind) {
    for (const key of contract.rules.recordBindingRequiredFields) {
      if (!envelope.review[key])
        issue(
          'RECORD_BINDING_REQUIRED',
          `/review/${key}`,
          'Final verification requires reviewed record binding.',
        );
    }
  }
  if (options.recordSha256 !== undefined) {
    if (envelope.review.kind !== contract.rules.recordBindingReviewKind)
      issue(
        'REVIEW_KIND_MISMATCH',
        '/review/kind',
        'Record binding requires final-verification.',
      );
    if (
      envelope.review.reviewedRecordSha256 &&
      envelope.review.reviewedRecordSha256 !== options.recordSha256
    )
      issue(
        'RECORD_DIGEST_MISMATCH',
        '/review/reviewedRecordSha256',
        'Digest does not match assignment.',
      );
  }
  return issues.length ? invalid() : { valid: true, envelope, issues };
}

export function validateResult(message, options = {}) {
  return validateEnvelope(parseEnvelope(message), options);
}

const stringOrNull = (value) => (typeof value === 'string' ? value : null);
function gateMode(envelope) {
  const review = envelope?.review;
  return review?.kind === contract.rules.recordBindingReviewKind &&
    contract.rules.recordBindingRequiredFields.every(
      (key) => !Object.hasOwn(review, key),
    )
    ? 'no-record'
    : 'record';
}

function recordDigest(review, cwd) {
  if (!review || !Object.hasOwn(review, 'reviewedRecordSha256')) return 'none';
  if (!cwd || typeof review.reviewedRecord !== 'string') return 'unavailable';
  const inside = (root, path) => {
    const fromRoot = relative(root, path);
    return (
      fromRoot !== '..' &&
      !fromRoot.startsWith(`..${sep}`) &&
      !isAbsolute(fromRoot)
    );
  };
  try {
    const root = resolve(cwd);
    const path = resolve(root, review.reviewedRecord);
    if (!inside(root, path) || !inside(realpathSync(root), realpathSync(path)))
      return 'unavailable';
    return recordPrefixSha256(readFileSync(path, 'utf8')) ===
      review.reviewedRecordSha256
      ? 'match'
      : 'mismatch';
  } catch {
    return 'unavailable';
  }
}

function summarizeValidation(envelope, result, cwd) {
  const review = envelope?.review;
  return {
    valid: result.valid,
    role: stringOrNull(envelope?.role),
    kind: stringOrNull(review?.kind),
    verdict: stringOrNull(review?.verdict),
    mode: gateMode(envelope),
    record: stringOrNull(review?.reviewedRecord),
    recordSha256: stringOrNull(review?.reviewedRecordSha256),
    recordDigest: recordDigest(review, cwd),
    issues: result.issues.map(({ code, path }) => ({ code, path })),
  };
}

export function summarizeGateResult(message, { cwd, openCodeReport } = {}) {
  const parsed = parseEnvelope(message, openCodeReport);
  return summarizeValidation(
    parsed.envelope,
    validateEnvelope(parsed, {
      noRecord: gateMode(parsed.envelope) === 'no-record',
    }),
    cwd,
  );
}

export function formatGateVerdict(summary) {
  return `thoth-gate-verdict ${JSON.stringify(summary)}`;
}

export const RESULT_VALIDATOR_USAGE =
  'node validate-result.mjs [--role oracle] [--review-kind plan-review|final-verification] [--record-sha256 <hex>] [--no-record] [--opencode-report] [--input <path>]';
function main(args) {
  const print = (result, envelope) =>
    console.log(
      JSON.stringify(summarizeValidation(envelope, result, process.cwd())),
    );
  const options = {};
  let input;
  const names = {
    '--role': 'role',
    '--review-kind': 'reviewKind',
    '--record-sha256': 'recordSha256',
    '--no-record': 'noRecord',
    '--opencode-report': 'openCodeReport',
    '--input': 'input',
  };
  const seen = new Set();
  for (let index = 0; index < args.length; index++) {
    const flag = args[index];
    const isSwitch = flag === '--no-record' || flag === '--opencode-report';
    if (
      !Object.hasOwn(names, flag) ||
      seen.has(flag) ||
      (!isSwitch && (!args[index + 1] || args[index + 1].startsWith('--')))
    ) {
      print({ valid: false, issues: [{ code: 'CLI_USAGE', path: '' }] });
      return 2;
    }
    seen.add(flag);
    if (isSwitch) {
      options[names[flag]] = true;
      continue;
    }
    const value = args[++index];
    if (flag === '--input') input = value;
    else options[names[flag]] = value;
  }
  const expectationIssues = [];
  checkExpectations(options, (code, path, message) => {
    expectationIssues.push({ code, path, message });
  });
  if (expectationIssues.length) {
    print({ valid: false, issues: expectationIssues });
    return 2;
  }
  let message;
  try {
    message = readFileSync(input ?? 0, 'utf8');
  } catch {
    print({ valid: false, issues: [{ code: 'CLI_INPUT', path: '' }] });
    return 2;
  }
  const parsed = parseEnvelope(message, options.openCodeReport);
  const result = validateEnvelope(parsed, options);
  print(result, parsed.envelope);
  if (result.valid) return 0;
  return result.issues.some((issue) => issue.code === 'EXPECTATION_INVALID')
    ? 2
    : 1;
}
// Bundled imports share the entry/chunk URL and must not invoke this CLI.
if (
  import.meta.url.endsWith('/validate-result.mjs') &&
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  process.exitCode = main(process.argv.slice(2));
