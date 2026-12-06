import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { afterEach, expect, it, vi } from 'vitest';
import { SubagentStructuredError } from '../../src/error-metadata.js';
import {
  launchProcessHost,
  type ProcessHost,
} from '../../src/process-host/client.js';
import { processHostPool } from '../../src/process-host/prewarm.js';
import type { Ready } from '../../src/process-host/protocol.js';
import { runProcessSubagent } from '../../src/process-host/runner.js';
import { taskFromDetails } from '../../src/tools/result-details.js';
import { createSubagentResultTool } from '../../src/tools/subagent-result.js';
import { installSubagentTestEnv } from '../helpers/subagent-test-helpers.js';
import { fixtureProvider } from './fixtures/provider-fixture.js';

vi.mock('../../src/process-host/client.js', () => ({
  launchProcessHost: vi.fn(),
}));
const launch = vi.mocked(launchProcessHost);
const env = installSubagentTestEnv();
afterEach(() => {
  launch.mockReset();
  vi.useRealTimers();
});

async function fixture(owner?: symbol) {
  fs.writeFileSync(
    path.join(env.tmp, '.pi/subagents.json'),
    JSON.stringify({ isolation: 'process', timeout_ms: 60_000 }),
  );
  fs.writeFileSync(
    path.join(env.tmp, '.pi/subagents/worker.md'),
    '---\nname: worker\nmodel: local-fixture/fixture\nfallback_models: [fallback-fixture/fixture]\ntools: [read]\n---\nUse the fixture.',
  );
  const modelRuntime = await ModelRuntime.create({ allowModelNetwork: false });
  modelRuntime.registerProvider('local-fixture', fixtureProvider('ran inline'));
  modelRuntime.registerProvider(
    'fallback-fixture',
    fixtureProvider('fallback ran inline'),
  );
  await modelRuntime.refresh({ allowNetwork: false });
  const ctx = { cwd: env.tmp, sessionId: 'owner', modelRuntime };
  const manager = env.createManager(
    owner ? (input) => runProcessSubagent(input, owner) : undefined,
  );
  async function start(task = 'Complete the work') {
    const {
      task_ids: [taskId],
    } = await manager.run({ agent: 'worker', task, mode: 'background' }, ctx);
    return taskId;
  }
  async function result(taskId: string) {
    await new Promise<void>((resolve) => {
      const check = () => {
        const status = manager.getTask(taskId)?.status;
        if (status && !['queued', 'running', 'stopping'].includes(status)) {
          unsubscribe();
          resolve();
        }
      };
      const unsubscribe = manager.onTaskUpdate(check);
      check();
    });
    const tool = createSubagentResultTool(manager);
    return taskFromDetails(
      await tool.execute(
        'read-result',
        { task_id: taskId },
        undefined,
        undefined,
        ctx,
      ),
    );
  }
  return { manager, start, result };
}

function deferred<T>() {
  let resolve = (_value: T) => {};
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function hostFixture(ready: ProcessHost['ready']) {
  return {
    ready,
    available: true,
    unavailable: new Promise<void>(() => {}),
    setKeepAlive: vi.fn<ProcessHost['setKeepAlive']>(),
    close: vi.fn<ProcessHost['close']>().mockResolvedValue(undefined),
    events: new EventEmitter(),
    start: vi.fn<ProcessHost['start']>(),
    run: vi.fn<ProcessHost['run']>().mockResolvedValue({
      result: 'ran in child',
      model: 'local-fixture/fixture',
      fallback_used: false,
    }),
    steer: vi.fn<ProcessHost['steer']>(),
    abort: vi.fn<ProcessHost['abort']>(),
  } satisfies ProcessHost;
}

it('runs the same attempt inline after a spawn error and reports the error code in subagent_result', async () => {
  const { start, result } = await fixture();
  launch.mockRejectedValueOnce(
    Object.assign(new Error('cannot spawn host'), { code: 'ENOENT' }),
  );

  expect(await result(await start())).toMatchObject({
    status: 'completed',
    attempt: 1,
    result: 'ran inline',
    cleanup_diagnostics: [expect.stringMatching(/running inline.*ENOENT/i)],
  });
  expect(launch).toHaveBeenCalledTimes(1);
});

it('closes a host that misses its ready deadline and runs the attempt inline', async () => {
  const { start, result } = await fixture();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const launched = deferred<void>();
  const ready = deferred<Ready>();
  const host = hostFixture(ready.promise);
  launch.mockImplementationOnce(async () => {
    launched.resolve();
    return host;
  });

  const taskId = await start();
  await launched.promise;
  await vi.advanceTimersByTimeAsync(29_999);
  expect(host.close).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  vi.useRealTimers();
  // A late ready must not allow the timed-out host to execute the attempt.
  ready.resolve({ type: 'ready', pid: 1 });

  expect(await result(taskId)).toMatchObject({
    status: 'completed',
    attempt: 1,
    result: 'ran inline',
    cleanup_diagnostics: [
      expect.stringMatching(/running inline.*ready.*30000\s*ms/i),
    ],
  });
  expect(host.close).toHaveBeenCalledTimes(1);
  expect(host.run).not.toHaveBeenCalled();
  expect(launch).toHaveBeenCalledTimes(1);
});

it('does not wait indefinitely for launch and closes a late launch without starting it', async () => {
  const { start, result } = await fixture();
  const launched = deferred<ProcessHost>();
  launch.mockReturnValueOnce(launched.promise);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const taskId = await start();
  await vi.advanceTimersByTimeAsync(29_999);
  vi.advanceTimersByTime(1);
  vi.useRealTimers();

  expect(await result(taskId)).toMatchObject({
    status: 'completed',
    attempt: 1,
    result: 'ran inline',
    cleanup_diagnostics: [
      expect.stringMatching(/running inline.*launch.*30000\s*ms/i),
    ],
  });
  const host = hostFixture(Promise.resolve({ type: 'ready', pid: 1 }));
  launched.resolve(host);
  await launched.promise;
  expect(host.close).toHaveBeenCalledTimes(1);
  expect(host.run).not.toHaveBeenCalled();
  expect(launch).toHaveBeenCalledTimes(1);
});

it('closes an unready host on cancellation without running inline', async () => {
  const { manager, start, result } = await fixture();
  const host = hostFixture(new Promise<Ready>(() => {}));
  const launched = deferred<void>();
  launch.mockImplementationOnce(async () => {
    launched.resolve();
    return host;
  });
  const taskId = await start();
  await launched.promise;
  manager.cancel(taskId, 'fixture cancellation');

  const details = await result(taskId);
  expect(details).toMatchObject({ status: 'cancelled' });
  expect(details).not.toHaveProperty('cleanup_diagnostics');
  expect(host.close).toHaveBeenCalledTimes(1);
  expect(host.run).not.toHaveBeenCalled();
});

it('tries a cold host rather than running inline when prewarm fails', async () => {
  const owner = Symbol('fixture');
  const { start, result } = await fixture(owner);
  launch.mockRejectedValueOnce(new Error('fixture prewarm failed'));
  try {
    await processHostPool.prepare(owner, env.tmp);
    const cold = hostFixture(Promise.resolve({ type: 'ready', pid: 2 }));
    const prewarmReplacement = hostFixture(
      Promise.resolve({ type: 'ready', pid: 3 }),
    );
    launch
      .mockResolvedValueOnce(cold)
      .mockResolvedValueOnce(prewarmReplacement);

    const details = await result(await start());
    expect(details).toMatchObject({
      status: 'completed',
      attempt: 1,
      result: 'ran in child',
    });
    expect(details).not.toHaveProperty('cleanup_diagnostics');
    expect(cold.run).toHaveBeenCalledTimes(1);
    expect(prewarmReplacement.run).not.toHaveBeenCalled();
  } finally {
    await processHostPool.dispose(owner);
  }
});

function fallbackModelHost() {
  const host = hostFixture(Promise.resolve({ type: 'ready', pid: 2 }));
  host.run.mockResolvedValue({
    result: 'fallback ran in child',
    model: 'fallback-fixture/fixture',
    fallback_used: true,
  });
  return host;
}

it('does not replay a ready host provider error inline and uses the configured model chain', async () => {
  const { start, result } = await fixture();
  const primary = hostFixture(Promise.resolve({ type: 'ready', pid: 1 }));
  primary.run.mockRejectedValueOnce(
    new SubagentStructuredError({
      version: 1,
      category: 'provider_rate_limit',
      message: 'fixture rate limited',
      retryable: true,
      partial_result_available: false,
    }),
  );
  launch
    .mockResolvedValueOnce(primary)
    .mockResolvedValueOnce(fallbackModelHost());

  const details = await result(await start());
  expect(details).toMatchObject({
    status: 'completed',
    attempt: 2,
    model: 'fallback-fixture/fixture',
    result: 'fallback ran in child',
    fallback_used: true,
  });
  expect(details).not.toHaveProperty('cleanup_diagnostics');
  expect(launch).toHaveBeenCalledTimes(2);
});

it('keeps the startup diagnostic visible when an inline provider failure switches models', async () => {
  const { start, result } = await fixture();
  launch
    .mockRejectedValueOnce(new Error('fixture launch failure'))
    .mockResolvedValueOnce(fallbackModelHost());

  expect(await result(await start('fixture-failure'))).toMatchObject({
    status: 'completed',
    attempt: 2,
    result: 'fallback ran in child',
    cleanup_diagnostics: [
      expect.stringMatching(/running inline.*fixture launch failure/i),
    ],
  });
  expect(launch).toHaveBeenCalledTimes(2);
});
