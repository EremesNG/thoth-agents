import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { ModelRuntime, SettingsManager } from '@earendil-works/pi-coding-agent';
import { describe, expect, it, onTestFinished } from 'vitest';
import { loadSubagents, readSubagentsConfig } from '../../src/config.js';
import type { SubagentManager } from '../../src/manager.js';
import { processSubagentRunner } from '../../src/process-host/runner.js';
import type { SubagentQuestion } from '../../src/types.js';
import { installSubagentTestEnv } from '../helpers/subagent-test-helpers.js';
import { fixtureProvider } from './fixtures/provider-fixture.js';

const env = installSubagentTestEnv();
const extension = fileURLToPath(
  new URL('./fixtures/control-provider.ts', import.meta.url),
);

async function setup(
  isolation: 'inline' | 'process',
  options: Record<string, unknown> = {},
  onProblem?: ConstructorParameters<typeof SubagentManager>[9],
) {
  const agentDir = process.env.PI_CODING_AGENT_DIR;
  if (!agentDir) throw new Error('Missing fixture agent dir');
  fs.mkdirSync(agentDir, { recursive: true });
  fs.writeFileSync(
    path.join(agentDir, 'settings.json'),
    JSON.stringify({
      extensions: [extension],
      retry: { enabled: false },
    }),
  );
  fs.writeFileSync(
    path.join(env.tmp, '.pi/subagents.json'),
    JSON.stringify({
      isolation,
      session_resources: 'full',
      stall_timeout_ms: 300,
      tool_stall_timeout_ms: 300,
      timeout_ms: 15_000,
      ask_timeout_ms: 5_000,
      ...options,
    }),
  );
  fs.writeFileSync(
    path.join(env.tmp, '.pi/subagents/worker.md'),
    '---\nname: worker\nmodel: control-fixture/fixture\ntools: [ask_orchestrator, notify_orchestrator, spike_busy]\n---\nUse the fixture.',
  );
  const modelRuntime = await ModelRuntime.create({ allowModelNetwork: false });
  modelRuntime.registerProvider(
    'control-fixture',
    fixtureProvider('parent-only provider'),
  );
  await modelRuntime.refresh({ allowNetwork: false });
  const manager = env.createManager(
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    onProblem,
  );
  const ctx = {
    cwd: env.tmp,
    sessionId: 'owner',
    modelRuntime,
    settingsManager: SettingsManager.create(env.tmp, agentDir, {
      projectTrusted: true,
    }),
  };
  const questions: SubagentQuestion[] = [];
  manager.onQuestion((_task, question) => {
    questions.push(question);
  });
  async function start(task: string) {
    const run = await manager.run(
      { agent: 'worker', task, mode: 'background' },
      ctx,
    );
    const [id] = run.task_ids;
    if (!id) throw new Error('Fixture task was not launched');
    return id;
  }
  async function firstQuestion() {
    await expect.poll(() => questions.length, { timeout: 10_000 }).toBe(1);
    const [question] = questions;
    if (!question) throw new Error('Missing fixture question');
    return question;
  }
  return { manager, ctx, questions, start, firstQuestion };
}

describe.each([
  'inline',
  'process',
] as const)('%s control plane', (isolation) => {
  it('waits beyond the active tool stall budget for a pending answer', async () => {
    const { manager, ctx, start, firstQuestion } = await setup(isolation);
    fs.writeFileSync(path.join(ctx.cwd, 'hold-teardown'), '');
    const id = await start('alignment');
    let observedConsumption = false;
    onTestFinished(
      manager.onTaskUpdate(() => {
        const task = manager.getTask(id);
        if (
          task?.status === 'running' &&
          task.pending_message_count === 0 &&
          task.transcript?.includes('steered')
        )
          observedConsumption = true;
      }),
    );
    const question = await firstQuestion();
    expect(
      await manager.sendMessage({
        task_id: id,
        session_id: ctx.sessionId,
        message: 'steered',
      }),
    ).toMatchObject({ status: 'queued', pending_message_count: 1 });
    await delay(1250); // At least two watchdog ticks, longer than the tool budget.
    expect(manager.getTask(id)).toMatchObject({
      status: 'running',
      pending_questions: [
        { request_id: question.request_id, message: 'fixture question' },
      ],
    });
    const abandoned = manager
      .askOrchestrator(id, 'Abandoned question')
      .catch((error: unknown) => error);
    manager.replyToQuestion(
      ctx.sessionId,
      id,
      question.request_id,
      'Proceed with runtime only',
    );
    expect(await abandoned).toMatchObject({
      message: expect.stringContaining('child session shutdown'),
    });
    expect(manager.getTask(id)).toMatchObject({
      status: 'running',
      pending_questions: [],
    });
    await expect
      .poll(() => manager.getTask(id)?.status, { timeout: 10_000 })
      .toBe('completed');
    expect(manager.getTask(id)).toMatchObject({
      result: 'Proceed with runtime only (steered)',
      pending_questions: [],
      undelivered_message_count: 0,
    });
    expect(observedConsumption).toBe(true);
  }, 30_000);

  it('reports progress without an extra question and returns the parent ask timeout', async () => {
    const { manager, ctx, questions, start, firstQuestion } = await setup(
      isolation,
      {
        ask_timeout_ms: 1_300,
      },
    );
    const id = await start('notify first');
    const question = await firstQuestion();
    expect(
      manager.getTask(id)?.progress_updates?.map(({ message }) => message),
    ).toEqual(['Discovery complete']);
    await expect
      .poll(() => manager.getTask(id)?.status, { timeout: 10_000 })
      .toBe('completed');
    expect(manager.getTask(id)).toMatchObject({
      result: expect.stringContaining(
        'timed out after 1300ms without an orchestrator reply',
      ),
      pending_questions: [],
    });
    expect(questions).toHaveLength(1);
    expect(() =>
      manager.replyToQuestion(
        ctx.sessionId,
        id,
        question.request_id,
        'Too late',
      ),
    ).toThrow('stale');
  }, 30_000);

  it('stalls an active silent tool on the tool budget, not the session budget', async () => {
    const { manager, start } = await setup(isolation, {
      tool_stall_timeout_ms: 1_700,
    });
    const id = await start('run a silent tool');
    await expect
      .poll(() => manager.getTask(id)?.live_activity?.current, {
        timeout: 10_000,
      })
      .toMatchObject({ kind: 'tool_running', tool_names: ['spike_busy'] });
    await delay(750);
    expect(manager.getTask(id)?.status).toBe('running');
    await expect
      .poll(() => manager.getTask(id)?.status, { timeout: 10_000 })
      .toBe('failed');
    expect(manager.getTask(id)?.error_metadata).toMatchObject({
      category: 'stall_timeout',
      details: {
        stall_budget_kind: 'tool',
        stall_budget_ms: '1700',
        active_tools: expect.stringContaining('spike_busy'),
      },
    });
  }, 30_000);

  it('clears an aborted tool question before the child settles', async () => {
    const { manager, ctx, start, firstQuestion } = await setup(isolation, {
      tool_stall_timeout_ms: 4_000,
    });
    const id = await start('alignment');
    const question = await firstQuestion();
    expect(
      await manager.sendMessage({
        task_id: id,
        session_id: ctx.sessionId,
        message: 'abort child operation',
      }),
    ).toMatchObject({ status: 'handled', pending_message_count: 0 });
    await expect
      .poll(() => manager.getTask(id), { timeout: 1_000 })
      .toMatchObject({
        status: 'running',
        pending_questions: [],
      });
    expect(() =>
      manager.replyToQuestion(
        ctx.sessionId,
        id,
        question.request_id,
        'Too late',
      ),
    ).toThrow('stale');
  }, 30_000);

  it('cancels a pending question and lets the SDK shut down cooperatively', async () => {
    const { manager, ctx, start, firstQuestion } = await setup(isolation);
    const id = await start('alignment');
    const question = await firstQuestion();
    expect(manager.cancel(id, 'cancelled by parent')).toMatchObject({
      status: 'stopping',
      pending_questions: [],
    });
    expect(() =>
      manager.replyToQuestion(
        ctx.sessionId,
        id,
        question.request_id,
        'Too late',
      ),
    ).toThrow('stale');
    await expect
      .poll(() => manager.getTask(id)?.status, { timeout: 10_000 })
      .toBe('cancelled');
    expect(manager.getTask(id)).toMatchObject({
      stop_reason: 'cancelled by parent',
      pending_questions: [],
    });
    const shutdownPid = Number(
      fs.readFileSync(path.join(ctx.cwd, 'child-shutdown'), 'utf8'),
    );
    expect(shutdownPid === process.pid).toBe(isolation === 'inline');
  }, 30_000);
});

it('delivers a problem from the real process host and the child continues without a reply', async () => {
  const reports: Array<{ taskId: string; message: string }> = [];
  const { manager, start, firstQuestion } = await setup(
    'process',
    {},
    (report, recordProgress) => {
      reports.push({ taskId: report.taskId, message: report.message });
      recordProgress();
    },
  );
  const id = await start('report a problem first');
  await firstQuestion(); // A new tool call follows notify before any reply.
  expect(reports).toEqual([{ taskId: id, message: 'Missing credential' }]);
  expect(manager.getTask(id)?.progress_updates).toMatchObject([
    { message: 'Missing credential' },
  ]);
}, 30_000);

it('hard-stops a blocked host and settles the runner as aborted', async () => {
  const { ctx } = await setup('process');
  const [definition] = loadSubagents(ctx.cwd);
  if (!definition) throw new Error('Missing fixture agent');
  const controller = new AbortController();
  const run = processSubagentRunner({
    config: readSubagentsConfig(ctx.cwd),
    cwd: ctx.cwd,
    ctx,
    definition,
    task: 'block the host',
    signal: controller.signal,
  });
  // Observe early failure as well, without leaving an unhandled rejection.
  const settled = run.catch((error: unknown) => error);
  const pidFile = path.join(ctx.cwd, 'blocked-host-pid');
  try {
    const readPid = () =>
      fs.existsSync(pidFile) ? Number(fs.readFileSync(pidFile, 'utf8')) : 0;
    await expect.poll(readPid, { timeout: 10_000 }).toBeGreaterThan(0);
    const pid = readPid();
    expect(pid).not.toBe(process.pid);
    controller.abort();
    expect(process.kill(pid, 0)).toBe(true);
    expect(await settled).toMatchObject({ message: 'Subagent was aborted' });
    expect(() => process.kill(pid, 0)).toThrow(/ESRCH/);
    expect(fs.existsSync(path.join(ctx.cwd, 'child-shutdown'))).toBe(false);
  } finally {
    controller.abort();
    await settled;
  }
}, 25_000);
