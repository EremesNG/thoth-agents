import fs from 'node:fs';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { sdkSubagentRunner } from '../src/runner/sdk-runner.js';
import { installSubagentTestEnv } from './helpers/subagent-test-helpers.js';

const sdkFixture = vi.hoisted(() => ({
  beforeSessionReady: vi.fn<() => Promise<void>>(),
  prompt: vi.fn<(text: string) => Promise<void>>(),
}));

vi.mock('@earendil-works/pi-coding-agent', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@earendil-works/pi-coding-agent')>()),
  ...(await import('./runner/fixtures/resource-loader-fixture.js'))
    .emptyFullResourceSdk,
  ModelRuntime: (await import('./helpers/model-runtime-fixture.js'))
    .ModelRuntimeFixture,
  SessionManager: {
    create: () => ({ path: '' }),
    inMemory: () => ({}),
  },
  createAgentSession: async (options: { tools: string[] }) => {
    await sdkFixture.beforeSessionReady();
    return {
      session: {
        messages: [{ role: 'assistant', content: 'done' }],
        getAllTools: () => options.tools.map((name) => ({ name })),
        extensionRunner: {
          onError: () => () => {},
          emit: async () => {},
        },
        subscribe: () => () => {},
        prompt: sdkFixture.prompt,
        dispose: () => {},
      },
    };
  },
}));

const env = installSubagentTestEnv();

it('explicitly flags each SDK startup lifecycle activity and writes each once', async () => {
  env.writeAgent('worker');
  fs.writeFileSync(
    path.join(env.tmp, '.pi', 'subagents.json'),
    JSON.stringify({ session_resources: 'full' }),
  );
  const history = env.createHistoryStore();
  const writes = vi.spyOn(history, 'upsertTask');
  const activities: Array<{
    message: string;
    persist?: boolean;
    writes: number;
  }> = [];
  const manager = env.createManager(
    (input) =>
      sdkSubagentRunner({
        ...input,
        onActivity(activity) {
          const before = writes.mock.calls.length;
          input.onActivity?.(activity);
          activities.push({
            message: activity.message,
            persist: activity.persist,
            writes: writes.mock.calls.length - before,
          });
        },
      }),
    history,
  );
  const run = await manager.run(
    { agent: 'worker', task: 'work', mode: 'task' },
    {
      cwd: env.tmp,
      sessionId: 'parent',
      model: { provider: 'mock', id: 'model' },
    },
  );
  expect(run.results?.[0].status).toBe('completed');
  expect(
    activities.filter(({ message }) =>
      [
        'orchestrator prompt prepared',
        'starting worker with model mock/model',
        'nested session ready',
      ].includes(message),
    ),
  ).toEqual([
    { message: 'orchestrator prompt prepared', persist: true, writes: 1 },
    {
      message: 'starting worker with model mock/model',
      persist: true,
      writes: 1,
    },
    { message: 'nested session ready', persist: true, writes: 1 },
  ]);
});

function deferred<T>() {
  let resolve = (_value: T) => {};
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

it('shows the extended deadline in the first inline prompt when session creation is in flight', async () => {
  env.writeAgent('worker');
  fs.writeFileSync(
    path.join(env.tmp, '.pi', 'subagents.json'),
    JSON.stringify({ session_resources: 'full', timeout_ms: 60_000 }),
  );
  const creating = deferred<void>();
  const sessionReady = deferred<void>();
  const firstPrompt = deferred<string>();
  sdkFixture.beforeSessionReady.mockImplementationOnce(() => {
    creating.resolve();
    return sessionReady.promise;
  });
  sdkFixture.prompt.mockImplementationOnce(async (text) => {
    firstPrompt.resolve(text);
  });
  const manager = env.createManager(sdkSubagentRunner);
  try {
    const {
      task_ids: [taskId],
    } = await manager.run(
      { agent: 'worker', task: 'work', mode: 'background' },
      {
        cwd: env.tmp,
        sessionId: 'parent',
        model: { provider: 'mock', id: 'model' },
      },
    );
    await creating.promise;
    const extension = manager.extendDeadline(taskId, 120_000, 'parent');
    expect(await extension.childNotice).toBe('skipped');
    sessionReady.resolve();
    expect(await firstPrompt.promise).toContain(
      `deadline ${new Date(extension.deadline_at).toISOString()};`,
    );
  } finally {
    sessionReady.resolve();
    sdkFixture.beforeSessionReady.mockReset();
    sdkFixture.prompt.mockReset();
  }
});
