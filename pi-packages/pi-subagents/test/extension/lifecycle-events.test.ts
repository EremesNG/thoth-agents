import fs from 'node:fs';
import path from 'node:path';
import { createEventBus } from '@earendil-works/pi-coding-agent';
import {
  getOrInstallSessionLivenessRegistry,
  SUBAGENTS_USAGE_CHANNEL_V2,
  subscribe,
} from '@thoth-agents/pi-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import subagentsExtension from '../../src/extension/subagents-extension.js';
import type { SubagentManager } from '../../src/manager.js';
import type { SubagentRunner } from '../../src/types.js';
import { installSubagentTestEnv } from '../helpers/subagent-test-helpers.js';

const captured = vi.hoisted(() => ({
  manager: undefined as SubagentManager | undefined,
}));
vi.mock('../../src/tools.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/tools.js')>()),
  registerSubagentTools: (_pi: unknown, manager: SubagentManager) => {
    captured.manager = manager;
  },
}));

const releaseRunners: Array<() => void> = [];
const shutdowns: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const release of releaseRunners.splice(0)) release();
  for (const shutdown of shutdowns.splice(0)) await shutdown();
  vi.useRealTimers();
});
const env = installSubagentTestEnv('inline');

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function controlledRunner() {
  const started = deferred<void>();
  const aborted = deferred<void>();
  const result = deferred<Awaited<ReturnType<SubagentRunner>>>();
  const runner = vi.fn<SubagentRunner>(async ({ signal }) => {
    signal.addEventListener('abort', () => aborted.resolve(), { once: true });
    started.resolve();
    return result.promise;
  });
  releaseRunners.push(() => result.resolve({ result: 'cleanup' }));
  return { runner, started, aborted, result };
}

async function fixture(
  runner: SubagentRunner,
  initialSessionId = 'parent',
  native = false,
) {
  env.writeAgent('worker');
  const handlers = new Map<string, Array<(...args: any[]) => unknown>>();
  const events = createEventBus();
  const emitted: string[] = [];
  const appendUsage = vi.fn();
  const appendEntry = vi.fn();
  const usageSnapshots: unknown[] = [];
  subscribe(events, SUBAGENTS_USAGE_CHANNEL_V2, {
    onSnapshot: ({ sessionId, data }) =>
      usageSnapshots.push({ sessionId, ...data }),
  });
  // The theme bridge owns Orca signalling; pi-subagents must not emit these.
  for (const name of ['task:subagent:lifecycle', 'subagent:process-terminal'])
    events.on(name, () => {
      emitted.push(name);
    });
  let sessionId = initialSessionId;
  const ctx = {
    cwd: env.tmp,
    hasUI: false,
    sessionManager: {
      getSessionId: () => sessionId,
      getSessionFile: () => `/${sessionId}.jsonl`,
    },
  };
  subagentsExtension({
    events,
    appendEntry,
    ...(native ? { appendUsage } : {}),
    sendMessage: vi.fn(),
    on(name: string, handler: (...args: any[]) => unknown) {
      handlers.set(name, [...(handlers.get(name) ?? []), handler]);
    },
  });
  const dispatch = async (name: string, reason?: string) => {
    for (const handler of handlers.get(name) ?? [])
      await handler({ reason }, ctx);
  };
  const shutdown = () => dispatch('session_shutdown');
  shutdowns.push(shutdown);
  await dispatch('session_start');
  const manager = captured.manager;
  if (!manager) throw new Error('Subagent tools did not register.');
  (manager as any).runner = runner;
  return {
    manager,
    emitted,
    appendEntry,
    appendUsage,
    usageSnapshots,
    ctx,
    shutdown,
    dispatch,
    setSessionId: (id: string) => {
      sessionId = id;
    },
  };
}

describe('Orca lifecycle ownership', () => {
  it.each([
    ' ',
    'parent',
  ])('starts safely with identifier %j when registration throws', async (sessionId) => {
    const key = Symbol.for('@agegr/pi-web/session-liveness/v1');
    const globals = globalThis as unknown as Record<symbol, unknown>;
    const original = globals[key];
    const register = vi.fn(() => {
      throw new Error('registry unavailable');
    });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    globals[key] = { version: 1, register, hasActiveProvider: () => false };
    try {
      const host = await fixture(async () => ({ result: 'done' }), sessionId);
      expect(register).toHaveBeenCalledTimes(sessionId === 'parent' ? 1 : 0);
      await host.shutdown();
    } finally {
      globals[key] = original;
      log.mockRestore();
    }
  });

  it('replaces the provider on session start and releases it on repeated shutdown', async () => {
    const child = controlledRunner();
    const host = await fixture(child.runner);
    const registry = getOrInstallSessionLivenessRegistry();
    expect(registry?.hasActiveProvider({ sessionId: 'parent' })).toBe(false);
    await host.manager.run(
      { agent: 'worker', task: 'work', mode: 'background' },
      host.ctx,
    );
    await child.started.promise;
    expect(registry?.hasActiveProvider({ sessionFile: '/parent.jsonl' })).toBe(
      true,
    );
    await host.dispatch('session_start');
    expect(registry?.hasActiveProvider({ sessionId: 'parent' })).toBe(true);
    host.setSessionId('child');
    await host.dispatch('session_start');
    expect(registry?.hasActiveProvider({ sessionId: 'parent' })).toBe(false);
    expect(registry?.hasActiveProvider({ sessionId: 'child' })).toBe(false);
    child.result.resolve({ result: 'done' });
    await host.shutdown();
    await host.shutdown();
    expect(registry?.hasActiveProvider({ sessionId: 'parent' })).toBe(false);
  });

  describe.each(['task', 'background'] as const)('%s mode', (mode) => {
    it.each([
      'completed',
      'failed',
    ] as const)('does not publish Orca events for a %s runner', async (status) => {
      const host = await fixture(async () => {
        if (status === 'failed') throw new Error('child crashed');
        return { result: 'done' };
      });
      const settled = deferred<void>();
      const response = await host.manager.run(
        { agent: 'worker', task: 'work', mode },
        host.ctx,
        undefined,
        (tasks) => {
          if (tasks[0]?.status === status) settled.resolve();
        },
      );
      await settled.promise;
      await host.manager.close();
      expect(host.manager.getTask(response.task_ids[0])?.status).toBe(status);
      expect(
        getOrInstallSessionLivenessRegistry()?.hasActiveProvider({
          sessionId: 'parent',
        }),
      ).toBe(false);
      expect(host.emitted).toEqual([]);
    });

    it('does not publish Orca events during cancellation or runner teardown', async () => {
      const child = controlledRunner();
      const host = await fixture(child.runner);
      const run = host.manager.run(
        { agent: 'worker', task: 'work', mode },
        host.ctx,
      );
      await child.started.promise;
      const id = host.manager.listActiveSessionTasks()[0].id;
      const registry = getOrInstallSessionLivenessRegistry();
      expect(registry?.hasActiveProvider({ sessionId: 'parent' })).toBe(
        mode === 'background',
      );
      if (mode === 'task') {
        host.manager.sendToBackground([id]);
        expect(registry?.hasActiveProvider({ sessionId: 'parent' })).toBe(true);
      }
      host.manager.cancel(id);
      host.manager.cancel(id);
      await child.aborted.promise;
      expect(host.emitted).toEqual([]);
      // A late runner failure must not override cancellation.
      child.result.reject(new Error('crash during abort cleanup'));
      await host.manager.close();
      await run;
      expect(host.manager.getTask(id)?.status).toBe('cancelled');
      expect(registry?.hasActiveProvider({ sessionId: 'parent' })).toBe(false);
      expect(host.emitted).toEqual([]);
    });

    it('does not publish Orca events during timeout or runner teardown', async () => {
      vi.useFakeTimers();
      const child = controlledRunner();
      const host = await fixture(child.runner);
      fs.writeFileSync(
        path.join(env.tmp, '.pi', 'subagents.json'),
        JSON.stringify({ timeout_ms: 1000, timeout_warning_ms: 0 }),
      );
      const run = host.manager.run(
        { agent: 'worker', task: 'work', mode },
        host.ctx,
      );
      await child.started.promise;
      const id = host.manager.listActiveSessionTasks()[0].id;
      await vi.advanceTimersByTimeAsync(1000);
      await child.aborted.promise;
      expect(host.manager.getTask(id)?.status).toBe('stopping');
      expect(
        getOrInstallSessionLivenessRegistry()?.hasActiveProvider({
          sessionFile: '/parent.jsonl',
        }),
      ).toBe(mode === 'background');
      expect(host.emitted).toEqual([]);
      // Cancellation/shutdown racing an expired deadline preserves its outcome.
      host.manager.cancel(id);
      child.result.resolve({ result: 'late result' });
      await host.manager.close();
      await vi.advanceTimersByTimeAsync(50);
      await run;
      expect(host.manager.getTask(id)).toMatchObject({
        status: 'failed',
        error_metadata: { category: 'total_timeout' },
      });
      expect(host.emitted).toEqual([]);
    });
  });

  it('does not publish Orca events on extension shutdown/reload, even if shutdown repeats', async () => {
    const child = controlledRunner();
    const host = await fixture(child.runner);
    const response = await host.manager.run(
      { agent: 'worker', task: 'work', mode: 'background' },
      host.ctx,
    );
    await child.started.promise;
    const id = response.task_ids[0];
    const shuttingDown = host.shutdown();
    await child.aborted.promise;
    expect(host.emitted).toEqual([]);
    child.result.resolve({ result: 'late result' });
    await shuttingDown;
    await host.shutdown();
    expect(host.manager.getTask(id)?.status).toBe('interrupted');
    expect(host.emitted).toEqual([]);
  });

  it('does not invoke a pre-aborted child or publish Orca events', async () => {
    const runner = vi.fn<SubagentRunner>(async () => ({
      result: 'unexpected',
    }));
    const host = await fixture(runner);
    const parent = new AbortController();
    parent.abort();
    const response = await host.manager.run(
      { agent: 'worker', task: 'work', mode: 'background' },
      host.ctx,
      parent.signal,
    );
    await host.manager.close();
    expect(runner).not.toHaveBeenCalled();
    expect(host.manager.getTask(response.task_ids[0])?.status).toBe(
      'cancelled',
    );
    expect(host.emitted).toEqual([]);
  });

  it('skips a cancelled queued child when capacity opens without shutting down', async () => {
    const child = controlledRunner();
    const runner = vi
      .fn<SubagentRunner>(async () => ({ result: 'next child completed' }))
      .mockImplementationOnce(child.runner);
    const host = await fixture(runner);
    fs.writeFileSync(
      path.join(env.tmp, '.pi', 'subagents.json'),
      JSON.stringify({ max_concurrency: 1 }),
    );
    const nextCompleted = deferred<void>();
    const response = await host.manager.run(
      {
        agents: ['worker', 'worker', 'worker'],
        task: 'work',
        mode: 'background',
      },
      host.ctx,
      undefined,
      (tasks) => {
        if (tasks[2]?.status === 'completed') nextCompleted.resolve();
      },
    );
    await child.started.promise;
    const [runningId, cancelledId, nextId] = response.task_ids;
    expect(host.manager.getTask(cancelledId)?.status).toBe('queued');
    // A queued background task alone must retain liveness.
    const active = host.manager.getTask(runningId);
    if (!active) throw new Error('Missing running task');
    active.mode = 'task';
    active.effective_mode = 'task';
    expect(
      getOrInstallSessionLivenessRegistry()?.hasActiveProvider({
        sessionId: 'parent',
      }),
    ).toBe(true);
    host.manager.cancel(cancelledId);
    host.manager.cancel(cancelledId);
    child.result.resolve({ result: 'first child completed' });
    await nextCompleted.promise;
    expect(runner.mock.calls.map(([input]) => input.taskId)).toEqual([
      runningId,
      nextId,
    ]);
    expect(host.manager.getTask(cancelledId)?.status).toBe('cancelled');
    expect(host.manager.getTask(cancelledId)?.started_at).toBeUndefined();
    await host.manager.close();
    expect(host.emitted).toEqual([]);
  });

  it('does not publish Orca events when a continuation reuses the task id', async () => {
    const nested = path.join(env.tmp, 'nested.jsonl');
    fs.writeFileSync(nested, '{}');
    const host = await fixture(async () => ({
      result: 'done',
      nested_session_path: nested,
    }));
    fs.writeFileSync(
      path.join(env.tmp, '.pi', 'subagents.json'),
      JSON.stringify({ enable_continue: true }),
    );
    const response = await host.manager.run(
      { agent: 'worker', task: 'work', mode: 'task' },
      host.ctx,
    );
    const id = response.task_ids[0];
    const continued = await host.manager.continueTask(
      { task_id: id, prompt: 'follow up', mode: 'task' },
      host.ctx,
    );
    await host.manager.close();
    expect(continued.task_ids).toEqual([id]);
    expect(continued.results?.[0].status).toBe('completed');
    expect(host.emitted).toEqual([]);
  });
});

it.each([
  'switch',
  'fork',
  'shutdown',
  'pre-1.8',
] as const)('uses custom spend for the captured parent on %s without a native append', async (transition) => {
  const started = deferred<void>();
  const report = deferred<void>();
  releaseRunners.push(() => report.resolve());
  const host = await fixture(
    async ({ onActivity, signal }) => {
      const aborted = () => report.resolve();
      signal.addEventListener('abort', aborted, { once: true });
      started.resolve();
      await report.promise;
      signal.removeEventListener('abort', aborted);
      onActivity?.({
        message: 'assistant ended',
        assistant_message: {
          role: 'assistant',
          id: 'late',
          provider: 'child',
          model: 'fixture',
          usage: {
            input: 1,
            output: 1,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 2,
            cost: {
              input: 0.125,
              output: 0.125,
              cacheRead: 0,
              cacheWrite: 0,
              total: 0.25,
            },
          },
        },
      });
      return { result: 'done' };
    },
    'parent',
    transition !== 'pre-1.8',
  );
  const launch = host.manager.run(
    { agent: 'worker', task: 'work', mode: 'task' },
    host.ctx,
  );
  await started.promise;
  if (transition === 'shutdown') await host.shutdown();
  else {
    if (transition !== 'pre-1.8') {
      host.setSessionId('replacement');
      await host.dispatch('session_start', transition);
    }
    report.resolve();
  }
  await launch;
  if (transition !== 'shutdown') await host.shutdown();
  expect(host.usageSnapshots.at(-1)).toEqual({
    sessionId: 'parent',
    totalCost: 0.25,
    runCount: 1,
    nativeCost: 0,
  });
  expect(host.appendUsage).not.toHaveBeenCalled();
  const checkpoints = host.appendEntry.mock.calls.filter(
    ([type]) => type === 'thoth:subagent-usage',
  );
  if (transition === 'switch' || transition === 'fork')
    expect(checkpoints).toEqual([]);
  else
    expect(checkpoints).toEqual([
      [
        'thoth:subagent-usage',
        expect.objectContaining({ parentSessionId: 'parent', totalCost: 0.25 }),
      ],
    ]);
});
