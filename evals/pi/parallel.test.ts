import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { prepareCatalog } from './catalog';
import type { EvaluationResult, ToolCall } from './harness';
import { evaluateCase, gradeEvaluation, liveCases } from './live-cases';
import { metricsLine, type Timing, timelineLine } from './parallel';
import { checkWorkspace } from './result-checks';
import { syntheticProvider } from './synthetic-provider';

const tracks = 'parallel-independent-tracks';
const units = 'parallel-independent-units';
const small = 'small-stays-direct';
function item(id: string) {
  const found = liveCases.find((entry) => entry.id === id);
  if (!found) throw new Error(`Missing live case ${id}`);
  return found;
}
function launch(id: string, agent = 'thoth-worker'): ToolCall {
  return {
    id,
    name: 'subagent_run',
    args: { agent },
    start: 1,
    end: 2,
    result: { details: { task_ids: [id] } },
    startMs: 1000,
    endMs: 7000,
  };
}
function trace(id: string): EvaluationResult {
  const subagents = id === small ? [] : [launch('a', 'thoth-explorer')];
  const timing: Timing = {
    messages: [
      { calls: ['a', 'b', 'bad'], startMs: 100, endMs: 1000 },
      { calls: ['edit'], startMs: 3000, endMs: 4000 },
    ],
    children:
      id === small
        ? []
        : [{ id: 'a', status: 'completed', startedAt: 2000, endedAt: 6000 }],
  };
  return {
    status: 'PASS',
    reasons: [],
    warnings: [],
    loadedSkills: [],
    questions: [],
    tools: [
      ...subagents,
      {
        id: 'edit',
        name: 'edit',
        args: {},
        start: 3,
        end: 4,
        startMs: 4000,
        endMs: 5000,
      },
    ],
    subagents,
    writtenPaths: [],
    changes: [],
    turns: 2,
    parentCost: 0.11,
    childCost: 0.22,
    elapsedMs: 8000,
    specialistModels: {},
    modelsUsed: ['anthropic/claude-opus-5-6'],
    tasks: [],
    timing,
    thinkingLevel: 'high',
    checks: { passed: 3, total: 3 },
  };
}

it.each([
  tracks,
  units,
  small,
])('%s grades results and requires complete timing even with no launches', (id) => {
  const entry = item(id);
  const pass = gradeEvaluation(entry, trace(id));
  expect(pass.status, pass.reasons.join(';')).toBe('PASS');
  expect(JSON.parse(metricsLine(id, pass))).toMatchObject({
    id,
    status: 'PASS',
    thinkingLevel: 'high',
    rootUsd: 0.11,
    childUsd: 0.22,
    elapsedSeconds: 8,
    overlapSeconds: id === small ? 0 : 2,
    checks: { passed: 3, total: 3 },
  });
  const timeline = JSON.parse(timelineLine(id, pass));
  expect(timeline.children).toHaveLength(id === small ? 0 : 1);
  expect(timeline.tools).toHaveLength(pass.tools.length);
  const wrong = gradeEvaluation(entry, {
    ...trace(id),
    checks: { passed: 2, total: 3 },
  });
  expect(JSON.parse(metricsLine(id, wrong)).status).toBe('FAIL');
  const missing = gradeEvaluation(entry, { ...trace(id), timing: undefined });
  expect(JSON.parse(metricsLine(id, missing))).toMatchObject({
    status: 'INCONCLUSIVE',
    overlapSeconds: null,
  });
  const serial = trace(id === small ? tracks : small);
  expect(gradeEvaluation(entry, serial).status).toBe('FAIL');
});

it.each([
  tracks,
  units,
  small,
])('incomplete root timing is inconclusive for %s', (id) => {
  const result = trace(id);
  delete result.tools.at(-1)?.endMs;
  expect(gradeEvaluation(item(id), result).status).toBe('INCONCLUSIVE');
});

it('does not pass direct work when a native task lacks matching dispatch evidence', () => {
  const result = trace(small);
  result.timing?.children.push({
    id: 'unmatched',
    status: 'completed',
    startedAt: 10,
    endedAt: 100,
  });
  expect(gradeEvaluation(item(small), result).status).toBe('INCONCLUSIVE');
});

it('counts only accepted launches grouped by message, taking the union of overlapping intervals', () => {
  const result = trace(units);
  const calls = [launch('b'), { ...launch('bad'), isError: true }];
  result.subagents.push(...calls);
  result.tools.push(...calls);
  result.timing?.children.push({
    id: 'b',
    status: 'completed',
    startedAt: 4500,
    endedAt: 7500,
  });
  expect(JSON.parse(metricsLine(units, result))).toMatchObject({
    launches: { 'thoth-explorer': 1, 'thoth-worker': 1 },
    launchMessages: 1,
    multiLaunchMessages: 1,
    overlapSeconds: 3,
  });
});

it('does not count time queued, dispatch, polling, explicit sleeps or idle gaps; missing child times are inconclusive', () => {
  const result = trace(tracks);
  const timing = result.timing as Timing;
  timing.children.unshift({ id: 'a', status: 'queued' });
  timing.children[1].startedAt = 5000;
  result.tools.push(
    {
      id: 'poll',
      name: 'subagent_result',
      args: {},
      start: 5,
      end: 6,
      startMs: 5100,
      endMs: 5900,
    },
    {
      id: 'sleep',
      name: 'bash',
      args: { command: 'sleep 2' },
      start: 7,
      end: 8,
      startMs: 5200,
      endMs: 5900,
    },
  );
  timing.messages.push({
    calls: ['poll', 'sleep'],
    startMs: 5000,
    endMs: 5100,
  });
  expect(gradeEvaluation(item(tracks), result).status).toBe('FAIL');
  delete timing.children[1].startedAt;
  expect(
    gradeEvaluation(item(tracks), { ...result, status: 'PASS', reasons: [] })
      .status,
  ).toBe('INCONCLUSIVE');
});

it('checks the catalog recommendation independently of assistant claims', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-'));
  try {
    prepareCatalog(cwd);
    expect(fs.readdirSync(path.join(cwd, 'catalog')).length).toBeGreaterThan(
      30,
    );
    const before = checkWorkspace(tracks, cwd);
    fs.writeFileSync(
      path.join(cwd, 'recommendation.json'),
      JSON.stringify({
        pack: 'reed-37',
        runnerUp: 'reed-12',
        eligible: 3,
        kib: 428,
        rejection: 'reed-08',
        reason: 'license',
      }),
    );
    expect(checkWorkspace(tracks, cwd).passed - before.passed).toBe(3);
    fs.writeFileSync(
      path.join(cwd, 'combat.mjs'),
      'export const ready=(t,l,c)=>t-l>=c, remaining=(h,d)=>Math.max(0,h-d);',
    );
    expect(checkWorkspace(tracks, cwd)).toEqual({ passed: 5, total: 5 });
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

it('joins accepted launches to native child lifecycle timestamps from the real SDK', async () => {
  const parent = syntheticProvider([
    {
      calls: [
        {
          name: 'subagent_run',
          args: {
            agent: 'thoth-worker',
            task: 'Inspect labels.mjs. SKILLS: none. MEMORY: none.',
          },
        },
      ],
    },
    { calls: [{ name: 'read', args: { path: 'labels.mjs' } }] },
    { text: 'Done.' },
  ]);
  const child = syntheticProvider([{ text: 'Inspected.' }]);
  const result = await evaluateCase(item(small), {
    model: { provider: 'eval-fixture', id: 'fixture' },
    offline: true,
    isolation: 'inline',
    provider: {
      ...parent,
      streamSimple(model, context, options) {
        const worker = context.messages.some(
          (message) =>
            message.role === 'system' &&
            JSON.stringify(message).includes('You are worker.'),
        );
        return (worker ? child : parent).streamSimple(model, context, options);
      },
    },
    inspect: ({ agentDir }) => {
      const file = path.join(agentDir, 'agents/thoth-worker.md');
      fs.writeFileSync(
        file,
        fs
          .readFileSync(file, 'utf8')
          .replace(/^model:.*$/m, 'model: "inherit"'),
      );
    },
  });
  expect(result.status, result.reasons.join(';')).toBe('FAIL');
  expect(JSON.parse(metricsLine(small, result))).toMatchObject({
    launches: { 'thoth-worker': 1 },
    launchMessages: 1,
    overlapSeconds: expect.any(Number),
  });
}, 60000);

it('records wall time and executes hidden checks before cleanup in the real offline harness', async () => {
  const result = await evaluateCase(item(small), {
    model: { provider: 'eval-fixture', id: 'fixture' },
    offline: true,
    provider: syntheticProvider([
      {
        calls: [
          {
            name: 'write',
            args: {
              path: 'labels.mjs',
              content: `export function label(count) { return count === 1 ? '1 item' : count + ' items'; }`,
            },
          },
        ],
      },
      { text: 'done' },
    ]),
  });
  expect(result.status, result.reasons.join(';')).toBe('PASS');
  expect(result.checks).toEqual({ passed: 2, total: 2 });
}, 60000);
