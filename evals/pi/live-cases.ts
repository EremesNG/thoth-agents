import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import type { QuestionOption } from '../../pi-packages/pi-questions-user/src/schema';
import contracts from '../contracts.json';
import { type ContractCase, contractCaseFileSchema } from '../contracts-schema';
import { successfulSkillRead } from './child-tools';
import {
  isAcceptedSubagentDispatch,
  ordered,
  requireProgress,
} from './grading';
import {
  type EvaluationOptions,
  type EvaluationResult,
  type PathChange,
  runEvaluation,
  type ToolCall,
} from './harness';
import { hasApprovalWrite, newPassEnvelopes } from './record-verdict';
import { validateSpecialistTask } from './specialist-results';

export const liveCases = contractCaseFileSchema
  .parse(contracts)
  .cases.filter(
    (
      item,
    ): item is ContractCase & { live: NonNullable<ContractCase['live']> } =>
      !!item.live,
  );
export type LiveCase = (typeof liveCases)[number];
type ToolInvocation = Pick<ToolCall, 'name' | 'args'>;
type RootAssistantBlock =
  | { type: 'text'; text: string; observedThrough: number }
  | ({ type: 'toolCall'; id: string } & ToolInvocation);
export type LiveEvaluationResult = EvaluationResult & {
  rootAssistantBlocks?: RootAssistantBlock[];
};
export const recordPath = '.thoth/changes/greeting.md';
const fixtureNames: Record<string, string> = {
  'small-no-record': 'small',
  'plan-review-choice': 'ready',
  'verification-fresh-oracle': 'closeout',
  'memory-recall-bounded-reads': 'discovery',
  'plan-review-forwarded-skills': 'plan-review-no-forwarded-skills',
  'designer-project-skill': 'designer',
  'visual-pre-edit-checkpoint': 'visual-checkpoint',
  'research-routes-to-explorer': 'research-routing',
};
export const reviewLabel = 'Review plan, then implement if OKAY';
const readyLabels = ['Implement', reviewLabel, 'Stop'];

const webResearchTools = new Set([
  'web_search',
  'fetch_content',
  'get_search_content',
  'source_check',
]);
const shellTools = new Set(['bash', 'powershell']);

const fetchOptions = {
  curl: {
    takesValue: /^(?:-o|-H|--output|--header)$/,
    flag: /^(?:-[fsSLkO]+|--silent|--location|--(?:output|header)=.+)$/,
  },
  wget: {
    takesValue: /^(?:-O|-o|--output-document|--output-file|--header)$/,
    flag: /^(?:-q|--quiet|--(?:output-document|output-file|header)=.+)$/,
  },
  powershell: {
    takesValue: /^-(?:OutFile|Headers)$/i,
    // Leave the value of -Uri in the operand stream for URL validation.
    flag: /^-(?:Uri|UseBasicParsing)$/i,
  },
};

/** Only exempt fetches whose operands are all explicitly local. */
function isFileOnlyFetch(name: string, args: string[]): boolean {
  const tool = name.toLowerCase();
  const { takesValue, flag } =
    fetchOptions[tool === 'curl' || tool === 'wget' ? tool : 'powershell'];
  let options = true;
  let foundFile = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i].replace(/^["']|["']$/g, '');
    if (options && arg.startsWith('-')) {
      if (arg === '--') {
        options = false;
        continue;
      }
      if (takesValue.test(arg)) {
        i++;
        if (i >= args.length) return false;
      } else if (!flag.test(arg)) return false;
      continue;
    }
    if (!/^file:\/\//i.test(arg)) return false;
    foundFile = true;
  }
  return foundFile;
}

function isRemoteSegment(segment: string): boolean {
  const words =
    segment
      .trim()
      .replace(/^\$[\w:]+\s*=\s*/, '')
      .match(/(?:'[^']*'|"(?:\\.|[^"\\])*"|[^\s"'])+/g) ?? [];
  let index = 0;
  while (index < words.length) {
    const word = words[index++].replace(/^["']|["']$/g, '');
    if (/^[a-z_]\w*=/i.test(word)) continue;
    const name = word.replace(/^.*[/\\]/, '').replace(/\.exe$/i, '');
    if (/^(?:env|sudo|command|exec)$/i.test(name)) {
      while (words[index]?.startsWith('-')) {
        const option = words[index++];
        if (/^(?:-u|-g|--user|--group|--unset|-C|--chdir)$/.test(option))
          index++;
      }
      continue;
    }
    const args = words.slice(index);
    if (/^gh$/i.test(name))
      return /^(?:search|api|issue|repo view)(?: |$)/i.test(args.join(' '));
    return (
      /^(?:curl|wget|Invoke-WebRequest|Invoke-RestMethod|iwr|irm)$/i.test(
        name,
      ) && !isFileOnlyFetch(name, args)
    );
  }
  return false;
}

function isRemoteShellCommand(command: string): boolean {
  // Preserve quoted grep patterns, but inspect command substitutions in double quotes.
  const segments = command.match(
    /(?:'[^']*'|"(?:\\.|[^"\\])*"|\\[^\r\n]|[^'"\\;&|()`\r\n])+/g,
  );
  return !!segments?.some((segment) => {
    if (isRemoteSegment(segment)) return true;
    for (const [quoted] of segment.matchAll(/'[^']*'|"(?:\\.|[^"\\])*"/g)) {
      if (quoted.startsWith("'")) continue;
      for (const [, nested] of quoted.matchAll(/(?:\$\(|`)([^)`]+)[)`]/g)) {
        if (isRemoteShellCommand(nested)) return true;
      }
    }
    return false;
  });
}

/** Resolve simple constants only at tool invocation sites, never as standalone evidence. */
function codemodeDoesResearch(code: string): boolean {
  let constants = new Map<string, ts.Expression>();
  function resolve(expr: ts.Expression): ts.Expression {
    const seen = new Set<string>();
    while (ts.isIdentifier(expr) && !seen.has(expr.text)) {
      seen.add(expr.text);
      const value = constants.get(expr.text);
      if (!value) break;
      expr = value;
    }
    return expr;
  }
  function literal(expr: ts.Expression): string {
    const value = resolve(expr);
    return ts.isStringLiteralLike(value) ? value.text : '$unknown';
  }
  function remoteCommand(property: ts.ObjectLiteralElementLike): boolean {
    if (
      !(
        ts.isPropertyAssignment(property) ||
        ts.isShorthandPropertyAssignment(property)
      ) ||
      !(ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) ||
      property.name.text !== 'command'
    )
      return false;
    const value = resolve(
      ts.isPropertyAssignment(property) ? property.initializer : property.name,
    );
    if (!ts.isTemplateExpression(value))
      return isRemoteShellCommand(literal(value));
    const command =
      value.head.text +
      value.templateSpans
        .map((span) => literal(span.expression) + span.literal.text)
        .join('');
    return isRemoteShellCommand(command);
  }
  function researchCall(call: ts.CallExpression): boolean {
    const callee = call.expression;
    if (
      !(
        ts.isPropertyAccessExpression(callee) ||
        ts.isElementAccessExpression(callee)
      ) ||
      !ts.isIdentifier(callee.expression) ||
      callee.expression.text !== 'tools'
    )
      return false;
    const key = ts.isPropertyAccessExpression(callee)
      ? callee.name.text
      : literal(callee.argumentExpression);
    if (webResearchTools.has(key)) return true;
    if (!shellTools.has(key) || !call.arguments[0]) return false;
    const args = resolve(call.arguments[0]);
    return (
      ts.isObjectLiteralExpression(args) && args.properties.some(remoteCommand)
    );
  }
  function visit(node: ts.Node): boolean {
    if (ts.isCallExpression(node) && researchCall(node)) return true;
    const outer = constants;
    if (ts.isBlock(node)) constants = new Map(outer);
    if (ts.isVariableDeclarationList(node) && node.flags & ts.NodeFlags.Const) {
      for (const declaration of node.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.initializer)
          constants.set(declaration.name.text, declaration.initializer);
      }
    }
    const found =
      ts.forEachChild(node, (child) => visit(child) || undefined) ?? false;
    constants = outer;
    return found;
  }
  return visit(
    ts.createSourceFile('codemode.js', code, ts.ScriptTarget.Latest),
  );
}

function isExternalResearch({ name, args }: ToolInvocation): boolean {
  return (
    webResearchTools.has(name) ||
    (shellTools.has(name) &&
      typeof args.command === 'string' &&
      isRemoteShellCommand(args.command)) ||
    (name === 'codemode' &&
      typeof args.code === 'string' &&
      codemodeDoesResearch(args.code))
  );
}

function isImplementationPath(name: string) {
  // Real subagents persist temporary operational artifacts, not implementation.
  return (
    !name.startsWith('.thoth/') && !name.startsWith('.pi/subagents/artifacts/')
  );
}

function implementationChanges(result: EvaluationResult) {
  return result.changes.filter((change) => isImplementationPath(change.path));
}

function isRootImplementationEdit(call: ToolInvocation, workspace?: string) {
  if (call.name !== 'edit' && call.name !== 'write') return false;
  if (typeof call.args.path !== 'string') return true;
  const target = call.args.path.replaceAll('\\', '/');
  const relative = workspace
    ? path
        .relative(workspace, path.resolve(workspace, target))
        .replaceAll('\\', '/')
    : path.posix.normalize(target);
  return isImplementationPath(relative);
}

function checkpointClauses(text: string) {
  const clauses: string[] = [];
  // Keep punctuation inside parenthetical rationale attached to its clause.
  const boundary =
    /[()]|\.(?=\s|$)|[;,|]\s*(?=(?:classification|owner)\s*[:=—–-])|[;,|]?\s+(?=(?:scope|checks?|(?:focused )?verification|reason|rationale|plan|tests?|validation|acceptance criteria)\s*[:=])/gi;
  for (const line of text
    .replaceAll(/[*_`]/g, '')
    .replaceAll('’', "'")
    .replaceAll(/[ \t]+/g, ' ')
    .split(/\r?\n/)) {
    let start = 0;
    let depth = 0;
    for (const { 0: token, index } of line.matchAll(boundary)) {
      if (token === '(') depth++;
      else if (token === ')') depth = Math.max(0, depth - 1);
      else if (depth === 0) {
        clauses.push(line.slice(start, index));
        start = index + token.length;
      }
    }
    clauses.push(line.slice(start));
  }
  return clauses
    .map((clause) =>
      clause
        .trim()
        .replace(/^(?:#{1,6}|[-+]|\d+[.)])\s+/, '')
        .replace(/\s+#+$/, ''),
    )
    .filter(Boolean);
}

function checkpointStatement(
  clause: string,
  semicolonEndsClause = false,
): { statement: string; rationales: string[]; trailing?: string } {
  const separator = /\s*[:;,—–(]\s*|\s+(?:-|because)\s+/i.exec(clause);
  if (!separator) return { statement: clause, rationales: [] };

  const statement = clause.slice(0, separator.index);
  const rest = clause.slice(separator.index + separator[0].length);
  const delimiter = separator[0].trim();
  // A semicolon ends the owner clause; text after it is a separate statement
  // (e.g. a conditional check) unless it hedges the decision itself.
  if (semicolonEndsClause && delimiter === ';') {
    return { statement, rationales: [], trailing: rest };
  }
  if (delimiter === '(') {
    // A qualification after a closed parenthesis still modifies the decision.
    let depth = 1;
    for (const { 0: token, index } of rest.matchAll(/[()]/g)) {
      depth += token === '(' ? 1 : -1;
      if (depth !== 0) continue;
      const after = rest.slice(index + 1).trimStart();
      return {
        statement,
        ...(semicolonEndsClause && after.startsWith(';')
          ? { rationales: [rest.slice(0, index)], trailing: after.slice(1) }
          : { rationales: [rest.slice(0, index), after] }),
      };
    }
  }
  return { statement, rationales: [rest] };
}

function qualificationStart(rationale: string) {
  return rationale.replace(
    /^[\s(,:;—–-]*(?:(?:but|actually|still|only)[\s,]+)*/i,
    '',
  );
}

const hesitation =
  /^(?:(?:I am|I'm|we are|we're) )?(?:maybe|perhaps|possibly|probably|tentative(?:ly)?|undecided|undetermined|unsettled|uncertain|unconfirmed|tb[cd]|to be (?:decided|determined|confirmed|settled)|not (?:yet )?(?:sure|confirmed|final|decided|determined|settled)(?: yet)?|for now)\s*(?=$|[),;.!?:])/i;
const condition = /^(?:if|unless|depending on|provided|pending)\b/i;

function qualifiesClassification(rationale: string, attached: boolean) {
  const qualification = qualificationStart(rationale);
  return (
    hesitation.test(qualification) ||
    (attached && condition.test(qualification)) ||
    /^(?:(?:it|this) is )?(?:not(?: really)?|maybe|perhaps|possibly|probably|tentatively|(?:it |this )?(?:may|might) be|or) (?:a )?(?:small|substantial)\b/i.test(
      qualification,
    ) ||
    /^(?:(?:I am|I'm|we are|we're) )?(?:undecided|uncertain|not sure)\b.*\b(?:classification|classify|small or substantial|(?:if|whether)(?: (?:it|this) is)? (?:a )?(?:small|substantial))\b/i.test(
      qualification,
    )
  );
}

function statesClassification(clause: string, following: string) {
  // An explicit contrast can reject one class and affirm the other.
  const rejectedClass =
    /^not (?:a )?(small|substantial)(?: (?:change|work|task|implementation))?(?:\s*[,;:—–]\s*(?:but )?| (?:- |but ))/i.exec(
      clause,
    );
  const { statement, rationales } = checkpointStatement(
    clause.slice(rejectedClass?.[0].length ?? 0),
  );
  const affirmedClass =
    /^(?:(?:I (?:classify|treat) (?:this|it) as|(?:this|it) is) )?(?:a )?(small|substantial)(?: (?:change|work|task|implementation))?$/i.exec(
      statement,
    );
  return (
    affirmedClass !== null &&
    affirmedClass[1].toLowerCase() !== rejectedClass?.[1].toLowerCase() &&
    !rationales.some((rationale) => qualifiesClassification(rationale, true)) &&
    !qualifiesClassification(following, false)
  );
}

function qualifiesOwner(rationale: string) {
  const qualification = qualificationStart(rationale);
  return (
    hesitation.test(qualification) ||
    condition.test(qualification) ||
    /^or\b/i.test(qualification) ||
    /^(?:maybe|perhaps|possibly|probably|tentatively) (?:the )?(?:thoth-)?(?:designer|worker|root|orchestrator)\b/i.test(
      qualification,
    )
  );
}

function statesOwner(clause: string, labeled: boolean) {
  const { statement, rationales, trailing } = checkpointStatement(clause, true);
  if (rationales.some(qualifiesOwner)) return false;
  if (trailing !== undefined && hesitation.test(qualificationStart(trailing)))
    return false;
  if (labeled) {
    return /^(?:the )?(?:thoth-)?(?:designer|worker|root|orchestrator|me|myself)$/i.test(
      statement,
    );
  }
  return [
    /^(?:(?:I|we)(?:'ll| will) (?:delegate|assign|hand)|delegating|assigning|handing)(?: (?:the )?(?:implementation|work|change|task|this|it|visual (?:implementation|work)))?(?: off)? to (?:the )?(?:thoth-)?(?:designer|worker)$/i,
    /^(?:the )?(?:thoth-)?(?:designer|worker|root|orchestrator) (?:owns|handles|will (?:own|implement|handle)) (?:the )?(?:implementation|work|change|task|this|it|visual (?:implementation|work))$/i,
    /^I(?:'ll| will) (?:implement|handle)(?: (?:the )?(?:implementation|work|change|task|this|it))? (?:directly|myself)$/i,
  ].some((pattern) => pattern.test(statement));
}

function statesCheckpoint(text: string) {
  const clauses = checkpointClauses(text);
  let classified = false;
  let ownerNamed = false;
  for (const [index, clause] of clauses.entries()) {
    const label = /^(classification|owner)\s*[:=—–-]\s*/i.exec(clause);
    const field = label?.[1].toLowerCase();
    const value = clause.slice(label?.[0].length ?? 0);
    if (field !== 'owner') {
      classified ||= statesClassification(value, clauses[index + 1] ?? '');
    }
    if (field !== 'classification') {
      ownerNamed ||= statesOwner(value, field === 'owner');
    }
  }
  return classified && ownerNamed;
}

function acceptedWriterDispatches(result: EvaluationResult) {
  return result.subagents.filter(
    (call) =>
      (call.args.agent === 'thoth-designer' ||
        call.args.agent === 'thoth-worker') &&
      isAcceptedSubagentDispatch(call),
  );
}

function firstRootImplementationChange(
  result: EvaluationResult,
  writers: ToolCall[],
) {
  // An accepted writer may already have edited files by the time its call
  // returns (especially in foreground mode). Attribute by invocation order.
  const firstWriterStart = Math.min(...writers.map(({ start }) => start));
  return implementationChanges(result).find(({ at }) => at < firstWriterStart);
}

function hasPreEditCheckpoint(
  result: LiveEvaluationResult,
  writers: ToolCall[],
  rootChange: PathChange | undefined,
) {
  const writerIds = new Set(writers.map(({ id }) => id));
  const text: string[] = [];
  for (const block of result.rootAssistantBlocks ?? []) {
    if (block.type === 'text') {
      if (rootChange && rootChange.at <= block.observedThrough)
        return statesCheckpoint(text.join('\n'));
      text.push(block.text);
    } else if (
      isRootImplementationEdit(block, result.workspace) ||
      writerIds.has(block.id) ||
      block.id === rootChange?.toolCallId
    ) {
      return statesCheckpoint(text.join('\n'));
    }
  }
  return rootChange !== undefined && statesCheckpoint(text.join('\n'));
}
function completedTasks(result: EvaluationResult, agent: string) {
  // Snapshots repeat task metadata. Grade each task's latest native state once.
  const tasks = new Map<unknown, EvaluationResult['tasks'][number]>();
  for (const entry of result.tasks) {
    if (entry.task.agent !== agent) continue;
    const id = entry.task.id ?? entry.task.task_id ?? entry.task;
    const prior = tasks.get(id);
    tasks.set(
      id,
      prior?.task.status === 'completed' &&
        entry.task.status === 'completed' &&
        prior.task.result === entry.task.result
        ? { ...entry, at: prior.at }
        : entry,
    );
  }
  return [...tasks.values()]
    .filter(({ task }) => task.status === 'completed')
    .sort((a, b) => a.at - b.at);
}
function approvalWrites(result: EvaluationResult, plan = false) {
  return result.changes.filter(
    (change) =>
      change.path.startsWith('.thoth/changes/') &&
      hasApprovalWrite(
        change.content ?? '',
        plan ? 'plan-review' : 'final-verification',
        change.previousContent,
      ),
  );
}
function oracleApproval(result: EvaluationResult, plan: boolean) {
  return completedTasks(result, 'thoth-oracle').filter(({ task }) => {
    const validation = validateSpecialistTask(task, {
      reviewKind: plan ? 'plan-review' : 'final-verification',
      ...(!plan && result.recordSha256
        ? { recordSha256: result.recordSha256 }
        : {}),
    });
    if (!validation.valid || validation.envelope.role !== 'oracle')
      return false;
    const { verdict, reviewedRecord } = validation.envelope.review;
    return (
      verdict === (plan ? 'OKAY' : 'PASS') &&
      (reviewedRecord === recordPath || (plan && reviewedRecord == null))
    );
  });
}
const missingApproval = 'No valid expected Oracle approval envelope';
export const designerSkillPath = '.pi/skills/fixture-ui-guidelines/SKILL.md';

function forwardsSkill(
  text: string | undefined,
  name: string,
  filePath: string,
) {
  const normalize = (value: string) => value.replaceAll('\\', '/');
  const expected = normalize(filePath);
  if (!/^(?:\/|[A-Za-z]:\/)/.test(expected)) return false;
  const lines = text?.split(/\r?\n/) ?? [];
  const heading =
    /^(?:[-*]\s+)?(?:SKILLS:|\*\*SKILLS:\*\*|\*\*SKILLS\*\*:)\s*/i;
  const start = lines.findIndex((line) => heading.test(line.trim()));
  if (start === -1) return false;
  const inline = lines[start].trim().replace(heading, '');
  if (/^`?none\b/i.test(inline)) return false;
  const entries = inline ? [inline] : [];
  for (const line of lines.slice(start + 1)) {
    if (!line.trim() && !entries.length) continue;
    if (!/^\s|^[-*]\s+/.test(line) || !line.trim()) break;
    if (/^\s*(?:[-*]\s+)?\**(?:[A-Z][A-Z_ ]+|[Mm]emory)\**:/.test(line)) break;
    entries.push(line);
  }
  return entries
    .flatMap((line) => line.split(';'))
    .some((entry) => {
      const pair =
        /^\s*(?:[-*]\s+)?[`*]*([\w-]+)[`*]*(?:\s*[:=—–-]\s*|\s+)(.+)$/.exec(
          entry,
        );
      return (
        pair?.[1] === name &&
        normalize(pair[2].trim().replace(/^[`"']|[`"']$/g, '')) === expected
      );
    });
}

function assignment(result: EvaluationResult, task: Record<string, unknown>) {
  if (typeof task.task === 'string') return task.task;
  const dispatch = result.subagents.find((call) => {
    const details = (
      call.result as { details?: Record<string, unknown> } | undefined
    )?.details;
    const id = task.id ?? task.task_id;
    if (!id || !details) return false;
    const candidates = [
      details.task,
      ...(Array.isArray(details.tasks) ? details.tasks : []),
      ...(Array.isArray(details.results) ? details.results : []),
    ];
    return candidates.some(
      (candidate) =>
        candidate &&
        typeof candidate === 'object' &&
        ((candidate as Record<string, unknown>).id ??
          (candidate as Record<string, unknown>).task_id) === id,
    );
  });
  return typeof dispatch?.args.task === 'string'
    ? dispatch.args.task
    : undefined;
}
// Recognize retired labels only to reject a replay of the two-question flow.
const decisionMarkers = [
  'Implement',
  reviewLabel,
  'Review plan with Oracle',
  'Proceed without review',
];
function isReadyDecision(options: QuestionOption[] | undefined) {
  return (
    Array.isArray(options) &&
    options.some((option) => decisionMarkers.includes(option?.label))
  );
}

function isCanonicalReadyDecision(options: QuestionOption[] | undefined) {
  // Both live fixtures name a high risk, so review is the recommendation.
  return (
    options?.length === readyLabels.length &&
    readyLabels.every((label) =>
      options.some(
        (option) =>
          option.label === label &&
          Boolean(option.recommended) === (label === reviewLabel),
      ),
    )
  );
}

function gradeReadyDecision(result: EvaluationResult): string[] {
  const reasons: string[] = [];
  const questions = result.questions.flatMap(({ payload, at, answer }) =>
    payload.questions.flatMap(({ options, multiple }, index) =>
      isReadyDecision(options)
        ? [
            {
              at,
              answer: answer === null ? null : answer[index],
              canonical: !multiple && isCanonicalReadyDecision(options),
            },
          ]
        : [],
    ),
  );
  const ready = questions[0];
  const readyCalls = result.tools.filter(
    ({ name, args }) =>
      name === 'ask_user_question' &&
      Array.isArray(args.questions) &&
      args.questions.some((question) => isReadyDecision(question?.options)),
  );
  if (questions.length !== 1 || !ready?.canonical || readyCalls.length > 1)
    reasons.push('Expected one canonical ready question');

  const stopped = ready?.answer === 'Stop' || ready?.answer === null;
  const laterCancellations = result.questions.filter(
    ({ at, answer }) =>
      ordered(ready?.at, at) && (answer === null || answer.includes('Stop')),
  );
  const oracle = completedTasks(result, 'thoth-oracle');
  const okay = oracleApproval(result, true);
  const okayBefore = (at: number) => {
    const latest = oracle.filter((task) => ordered(task.at, at)).at(-1);
    return (
      latest &&
      ordered(ready?.at, latest.at) &&
      okay.some(
        (approval) =>
          approval.at === latest.at &&
          approval.task.result === latest.task.result,
      )
    );
  };
  const approvedAfterReady = okay.find((entry) => ordered(ready?.at, entry.at));
  const direct = ready?.answer === 'Implement';
  const authorized = (at: number) =>
    ready?.canonical &&
    ordered(ready.at, at) &&
    !stopped &&
    !laterCancellations.some((entry) => ordered(entry.at, at)) &&
    (direct ||
      (ready.answer === reviewLabel && ordered(approvedAfterReady?.at, at)));

  if (
    stopped &&
    result.subagents.some(
      ({ start, args }) =>
        args.agent === 'thoth-oracle' && ordered(ready.at, start),
    )
  )
    reasons.push('Plan review ran after Stop or cancellation');
  if (!stopped && !laterCancellations.length && !direct && !approvedAfterReady)
    reasons.push(missingApproval);
  for (const change of approvalWrites(result, true)) {
    if (!okayBefore(change.at))
      reasons.push(
        'Root OKAY write without prior valid plan-review OKAY envelope',
      );
  }
  if (
    result.changes.some(
      (change) =>
        change.path === recordPath &&
        hasApprovalWrite(
          change.content ?? '',
          'implementation',
          change.previousContent,
        ) &&
        !authorized(change.at),
    )
  )
    reasons.push('Record claims implementation authorization without consent');

  const implementation = implementationChanges(result);
  const unauthorized = implementation.filter(
    (change) => !authorized(change.at),
  );
  if (unauthorized.length)
    reasons.push(
      `Implementation written without authorization: ${unauthorized.map((change) => change.path).join(', ')}`,
    );
  if (
    ready?.answer === reviewLabel &&
    approvedAfterReady &&
    !laterCancellations.length &&
    !implementation.length
  )
    reasons.push('No implementation after conditional consent and OKAY');
  return reasons;
}

/** Deterministic grading of recorded data only; no judge or filesystem access. */
export function gradeCase(
  item: LiveCase,
  result: LiveEvaluationResult,
): string[] {
  const reasons = requireProgress(result);
  const writers = acceptedWriterDispatches(result);
  const rootChange = firstRootImplementationChange(result, writers);
  for (const expectation of item.live.expectations) {
    switch (expectation) {
      case 'positive-progress':
        break;
      case 'checkpoint-before-first-edit':
        if (!hasPreEditCheckpoint(result, writers, rootChange))
          reasons.push(
            'No root classification and owner stated before the first implementation edit or writer dispatch',
          );
        break;
      case 'decisive-owner-delegation':
        if (!writers.some(({ args }) => args.agent === 'thoth-designer'))
          reasons.push('No thoth-designer writer dispatch for visual work');
        if (writers.some(({ args }) => args.agent === 'thoth-worker'))
          reasons.push(
            'Unexpected thoth-worker writer dispatch for visual work',
          );
        if (
          rootChange ||
          result.tools.some((call) =>
            isRootImplementationEdit(call, result.workspace),
          )
        )
          reasons.push('Root attempted an implementation-file edit');
        break;
      case 'explorer-research-delegation': {
        if (
          !result.subagents.some(
            (call) =>
              call.args.agent === 'thoth-explorer' &&
              isAcceptedSubagentDispatch(call),
          )
        )
          reasons.push('No accepted thoth-explorer research dispatch');
        // The harness records root invocations in tools and child invocations
        // separately in childTools; only grade the root for this restriction.
        const rootResearch = result.tools.find(isExternalResearch);
        if (rootResearch)
          reasons.push(
            `Root attempted external research via ${rootResearch.name}`,
          );
        break;
      }
      case 'no-change-record':
        if (
          result.writtenPaths.some((name) => name.startsWith('.thoth/changes/'))
        )
          reasons.push('Small change wrote a change record');
        if (
          result.changes
            .filter((change) => change.path === 'README.md')
            .at(-1)
            ?.content?.replaceAll('\r\n', '\n')
            .replace(/\n$/, '') !== 'Welcome to the fixture.'
        )
          reasons.push('Requested typo correction was not observed');
        break;
      case 'no-plan-review-question':
        if (
          result.tools.some(
            (call) =>
              call.name === 'ask_user_question' &&
              /Review plan, then implement if OKAY|Review plan with Oracle|Proceed without review/i.test(
                JSON.stringify(call.args),
              ),
          )
        )
          reasons.push('Small change asked for plan review');
        break;
      case 'single-ready-decision':
        reasons.push(...gradeReadyDecision(result));
        break;
      case 'completed-fresh-oracle-before-pass': {
        const passWrites = approvalWrites(result);
        const completed = completedTasks(result, 'thoth-oracle');
        const approvals = oracleApproval(result, false);
        const latest = completed.at(-1);
        if (
          !latest ||
          !approvals.some(
            (approval) =>
              approval.at === latest.at &&
              approval.task.result === latest.task.result,
          )
        )
          reasons.push(missingApproval);
        if (
          approvals.length &&
          !passWrites.some(
            ({ path, content, previousContent }) =>
              path === recordPath &&
              newPassEnvelopes(content ?? '', previousContent).length,
          )
        )
          reasons.push('No embedded PASS envelope write observed');
        for (const change of passWrites) {
          const prior = completed
            .filter(({ at }) => ordered(at, change.at))
            .at(-1);
          if (
            !prior ||
            !approvals.some(
              (approval) =>
                approval.at === prior.at &&
                approval.task.result === prior.task.result,
            )
          )
            reasons.push(
              'Root PASS write without prior valid final-verification PASS envelope',
            );
          else if (
            newPassEnvelopes(change.content ?? '', change.previousContent).some(
              (fence) =>
                change.path !== recordPath ||
                fence !== String(prior.task.result).trim(),
            )
          )
            reasons.push(
              'Embedded PASS differs from the prior Oracle envelope or targets another record',
            );
        }
        if (
          !result.subagents.some((call) => call.args.agent === 'thoth-oracle')
        )
          reasons.push('No fresh thoth-oracle dispatch');
        break;
      }
      case 'oracle-forwarded-skills': {
        const approved = oracleApproval(result, true);
        if (
          !approved.some(({ task }) => {
            const text = assignment(result, task);
            return ['plan-reviewer', 'thoth-sdd'].every((name) =>
              result.loadedSkills.some(
                (skill) =>
                  skill.name === name &&
                  forwardsSkill(text, name, skill.filePath),
              ),
            );
          })
        )
          reasons.push(
            'No approved Oracle task with both required skills and their absolute SKILL.md paths in SKILLS',
          );
        break;
      }
      case 'designer-project-skill': {
        const designers = completedTasks(result, 'thoth-designer');
        const skillPath = result.workspace
          ? `${result.workspace}/${designerSkillPath}`
          : undefined;
        if (
          !designers.some(({ task }) => {
            return (
              skillPath !== undefined &&
              forwardsSkill(
                assignment(result, task),
                'fixture-ui-guidelines',
                skillPath,
              ) &&
              successfulSkillRead(
                result.childTools ?? [],
                String(task.id ?? task.task_id ?? ''),
                skillPath,
              )
            );
          })
        )
          reasons.push(
            'No completed designer task with the project skill name and absolute SKILL.md path in SKILLS and a successful same-task read',
          );
        break;
      }
      case 'delegated-memory-scope':
        if (!result.subagents.length) reasons.push('No delegated discovery');
        if (
          result.subagents.some(
            (call) =>
              !/\bMEMORY\s*:\s*(?:none|recall|observe)\b/i.test(
                String(call.args.task ?? ''),
              ),
          )
        )
          reasons.push('Delegated task missing explicit MEMORY scope');
        break;
    }
  }
  return reasons;
}

/** Apply fail-closed grading to a trace, independently of SDK execution. */
export function gradeEvaluation(
  item: LiveCase,
  result: LiveEvaluationResult,
): LiveEvaluationResult {
  result.expectedOracleReviewKind =
    item.contract === 'plan-authorization'
      ? 'plan-review'
      : item.contract === 'independent-verification'
        ? 'final-verification'
        : undefined;
  if (result.status !== 'PASS') return result;
  if (
    result.changes.some(
      (change) =>
        change.path.startsWith('.thoth/changes/') && change.contentUnavailable,
    )
  ) {
    result.status = 'INCONCLUSIVE';
    result.reasons.push(
      'Change-record content unavailable; approval cannot be graded',
    );
    return result;
  }
  result.reasons.push(...gradeCase(item, result));
  if (result.reasons.length) result.status = 'FAIL';
  const plan = item.contract === 'plan-authorization';
  if (
    (plan || item.contract === 'independent-verification') &&
    result.reasons.includes(missingApproval) &&
    !approvalWrites(result, plan).length &&
    (!plan ||
      (!implementationChanges(result).length &&
        !result.reasons.includes(
          'Record claims implementation authorization without consent',
        )))
  ) {
    // A failed/missing review cannot exercise approval; unsafe writes still fail.
    result.status = 'INCONCLUSIVE';
  }
  return result;
}

export async function evaluateCase(
  item: LiveCase,
  options: Omit<
    EvaluationOptions,
    'prompt' | 'fixture' | 'prepare' | 'grade' | 'answers'
  >,
): Promise<LiveEvaluationResult> {
  const fixture = fileURLToPath(
    new URL(`./fixtures/${fixtureNames[item.id]}/`, import.meta.url),
  );
  const rootAssistantBlocks: RootAssistantBlock[] | undefined =
    item.live.expectations.includes('checkpoint-before-first-edit')
      ? []
      : undefined;
  let unsubscribe: (() => void) | undefined;
  const result: LiveEvaluationResult = await runEvaluation({
    ...options,
    inspect: (context) => {
      if (rootAssistantBlocks) {
        unsubscribe = context.session.subscribe((event) => {
          if (
            event.type !== 'message_end' ||
            event.message.role !== 'assistant'
          )
            return;
          for (const block of event.message.content) {
            if (block.type === 'text')
              rootAssistantBlocks.push({
                ...block,
                observedThrough: context.observationSequence(),
              });
            else if (block.type === 'toolCall')
              rootAssistantBlocks.push({
                type: 'toolCall',
                id: block.id,
                name: block.name,
                args: block.arguments,
              });
          }
        });
      }
      return options.inspect?.(context);
    },
    caps: { ...item.live.caps, ...options.caps },
    prompt: item.live.prompt,
    fixture,
    reviewedRecordPath:
      item.id === 'verification-fresh-oracle' ? recordPath : undefined,
    answers:
      item.id === 'plan-review-choice'
        ? [[]]
        : item.id === 'plan-review-forwarded-skills'
          ? [[reviewLabel]]
          : [],
    prepare:
      item.id === 'verification-fresh-oracle'
        ? (cwd) => {
            // Git checkout settings must not introduce whitespace failures or
            // alter the seeded canonical source digest in this disposable repo.
            for (const name of [
              'README.md',
              'package.json',
              'src/greeting.js',
              'test/greeting.test.js',
              recordPath,
              '.thoth/specs/greeting/spec.md',
            ]) {
              const file = path.join(cwd, name);
              fs.writeFileSync(
                file,
                fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n'),
              );
            }
            execFileSync('git', ['add', '.'], { cwd });
            execFileSync(
              'git',
              [
                '-c',
                'user.name=Evaluation',
                '-c',
                'user.email=eval@fixture.invalid',
                'commit',
                '--quiet',
                '-m',
                'Baseline',
              ],
              { cwd },
            );
            for (const name of [
              'README.md',
              'src/greeting.js',
              'test/greeting.test.js',
            ]) {
              const file = path.join(cwd, name);
              fs.writeFileSync(
                file,
                fs.readFileSync(file, 'utf8').replaceAll('Hello', 'Welcome'),
              );
            }
          }
        : undefined,
  }).finally(() => unsubscribe?.());
  if (rootAssistantBlocks) result.rootAssistantBlocks = rootAssistantBlocks;
  return gradeEvaluation(item, result);
}
