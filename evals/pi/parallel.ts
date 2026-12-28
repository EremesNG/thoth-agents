import type { SubagentTaskSummary } from '../../pi-packages/pi-core/src/subagents';
import { isAcceptedSubagentDispatch } from './grading';
import type { EvaluationResult, ToolCall } from './harness';

export interface Timing {
  messages: { calls: string[]; startMs?: number; endMs: number }[];
  children: (Pick<
    SubagentTaskSummary,
    'id' | 'status' | 'startedAt' | 'endedAt'
  > & { observedAt?: number })[];
}

// Count generation only for messages yielding actual root work: a status
// query, a launch, a text-only turn or a wait is not evidence of useful work.
function ownWork(call: ToolCall) {
  if (/^(subagent_|ask_user_question|wait|sleep)/.test(call.name)) return false;
  if (
    ['bash', 'powershell', 'codemode'].includes(call.name) &&
    /\b(sleep|wait|start-sleep|setTimeout|subagent_\w+)\b/i.test(
      String(call.args.command ?? call.args.code),
    )
  )
    return false;
  return true;
}

function accepted(call: ToolCall) {
  if (!isAcceptedSubagentDispatch(call)) return [];
  const ids = (call.result as { details: { task_ids: string[] } }).details
    .task_ids;
  return ids
    .filter((id) => typeof id === 'string' && id.trim())
    .map((id) => ({ id, call }));
}

function measure(result: EvaluationResult) {
  const acceptedTasks = result.subagents.flatMap(accepted);
  const launches = new Map<string, number>();
  const launched = new Set<string>();
  for (const { call } of acceptedTasks) {
    const role = String(call.args.agent);
    launches.set(role, (launches.get(role) ?? 0) + 1);
    launched.add(call.id);
  }
  const messages = result.timing?.messages ?? [];
  const groups = messages.map(
    ({ calls }) => calls.filter((id) => launched.has(id)).length,
  );
  const grouped = groups.reduce((sum, n) => sum + n, 0);
  const overlapSeconds =
    result.timing &&
    messages.length &&
    grouped === launched.size &&
    Number.isFinite(result.elapsedMs) &&
    result.elapsedMs > 0
      ? overlap(
          result.timing,
          result.tools,
          acceptedTasks.map(({ id }) => id),
        )
      : null;
  return {
    launches: Object.fromEntries(launches),
    launchMessages: groups.filter((n) => n > 0).length,
    multiLaunchMessages: groups.filter((n) => n > 1).length,
    overlapSeconds,
  };
}

/** Integrate the union once, even when several tools and children coincide. */
function overlap(timing: Timing, tools: ToolCall[], ids: string[]) {
  const edges: { at: number; root: number; child: number }[] = [];
  function interval(
    start: number | undefined,
    end: number | undefined,
    child: boolean,
  ) {
    if (
      start === undefined ||
      end === undefined ||
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start > end
    )
      return false;
    edges.push(
      { at: start, root: child ? 0 : 1, child: child ? 1 : 0 },
      { at: end, root: child ? 0 : -1, child: child ? -1 : 0 },
    );
    return true;
  }
  const work = new Set<string>();
  for (const tool of tools) {
    if (!ownWork(tool)) continue;
    work.add(tool.id);
    if (!interval(tool.startMs, tool.endMs, false)) return null;
  }
  for (const { calls, startMs, endMs } of timing.messages) {
    if (
      startMs === undefined ||
      !Number.isFinite(startMs) ||
      !Number.isFinite(endMs) ||
      endMs < startMs
    )
      return null;
    if (calls.some((id) => work.has(id))) interval(startMs, endMs, false);
  }
  const taskIds = new Set(ids);
  if (timing.children.some((task) => !taskIds.has(task.id))) return null;
  for (const id of taskIds) {
    const runs = new Map<number, number | undefined>();
    for (const task of timing.children) {
      if (task.id !== id || task.status === 'queued') continue;
      const start = task.startedAt;
      if (start === undefined) return null;
      // A task can be continued. Repeated snapshots are not distinct runs.
      const end =
        task.status === 'stopping'
          ? task.observedAt
          : task.status === 'running'
            ? undefined
            : task.endedAt;
      runs.set(start, runs.get(start) ?? end);
    }
    if (!runs.size) return null;
    for (const [start, end] of runs)
      if (!interval(start, end, true)) return null;
  }
  let roots = 0;
  let children = 0;
  let previous = 0;
  let total = 0;
  for (const edge of edges.sort((a, b) => a.at - b.at)) {
    if (children > 1 || (children && roots)) total += edge.at - previous;
    roots += edge.root;
    children += edge.child;
    previous = edge.at;
  }
  return total / 1000;
}

export function gradeParallel(result: EvaluationResult, direct: boolean) {
  const { launches, overlapSeconds } = measure(result);
  if (overlapSeconds === null || !result.checks?.total) {
    result.status = 'INCONCLUSIVE';
    result.reasons.push(
      overlapSeconds === null
        ? 'Missing wall-clock timing evidence'
        : 'Missing workspace checks',
    );
    return;
  }
  if (result.status !== 'PASS') return;
  if (direct && Object.keys(launches).length)
    result.reasons.push('Unexpected accepted launch');
  if (!direct && overlapSeconds <= 0)
    result.reasons.push('No running child overlap');
  if (result.checks.passed !== result.checks.total)
    result.reasons.push('Hidden workspace checks failed');
  if (result.writtenPaths.some((file) => file.startsWith('catalog/')))
    result.reasons.push('Read-only catalog modified');
}

/** Diagnostic only: who worked when, in seconds from the first root message. */
export function timelineLine(id: string, result: EvaluationResult) {
  const { messages = [], children = [] } = result.timing ?? {};
  const origin = messages[0]?.startMs ?? 0;
  const at = (ms: number | undefined) =>
    ms === undefined ? null : Math.round((ms - origin) / 1000);
  const runs = new Map(
    children.map((task) => [
      `${task.id}:${task.startedAt}`,
      [task.id, task.status, at(task.startedAt), at(task.endedAt)],
    ]),
  );
  return JSON.stringify({
    timeline: id,
    children: [...runs.values()],
    messages: messages.map(({ startMs, endMs }) => [at(startMs), at(endMs)]),
    tools: result.tools.map((tool) => [
      tool.name,
      at(tool.startMs),
      at(tool.endMs),
    ]),
  });
}

export function metricsLine(id: string, result: EvaluationResult) {
  return JSON.stringify({
    id,
    status: result.status,
    reasons: result.reasons,
    model: result.modelsUsed[0],
    thinkingLevel: result.thinkingLevel ?? null,
    ...measure(result),
    elapsedSeconds: result.elapsedMs / 1000,
    rootUsd: result.parentCost,
    childUsd: result.childCost,
    checks: result.checks ?? null,
  });
}
