import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { ModelRuntime, SettingsManager } from '@earendil-works/pi-coding-agent';
import { expect, it } from 'vitest';
import { getSubagent, readSubagentsConfig } from '../../src/config.js';
import {
  PARENT_BUILD_ID_ARG,
  PROCESS_HOST_BUILD_ID,
} from '../../src/process-host/build-identity.js';
import { fixtureProvider as toolProvider } from '../../src/process-host/fixture.js';
import { readFrames, writeFrame } from '../../src/process-host/framing.js';
import { processHostArguments } from '../../src/process-host/launch-arguments.js';
import { processHostEnvironment } from '../../src/process-host/prewarm.js';
import type {
  Command,
  RunInput,
  RunResult,
} from '../../src/process-host/protocol.js';
import { processSubagentRunner } from '../../src/process-host/runner.js';
import {
  createSnapshotDecoder,
  type WireFrame,
} from '../../src/process-host/snapshot-wire.js';
import { resolveEffectiveSubagentProfile } from '../../src/profile-resolver.js';
import { sdkSubagentRunner } from '../../src/runner/sdk-runner.js';
import type { SubagentThreadSnapshot } from '../../src/types.js';
import { installSubagentTestEnv } from '../helpers/subagent-test-helpers.js';
import { fixtureProvider } from './fixtures/provider-fixture.js';

const env = installSubagentTestEnv();
const intervalMs = 10;

function startSampling() {
  const now = () => performance.timeOrigin + performance.now();
  const samples = [now()];
  const timer = setInterval(() => samples.push(now()), intervalMs);
  return {
    stop: () => clearInterval(timer),
    maxDelay(start: number, end: number) {
      expect(samples[0]).toBeLessThan(start);
      expect(samples.at(-1)).toBeGreaterThan(end);
      let max = 0;
      for (let i = 1; i < samples.length; i++) {
        if (samples[i] > start && samples[i - 1] < end)
          max = Math.max(max, samples[i] - samples[i - 1] - intervalMs);
      }
      return max;
    },
  };
}

async function setup(execute: string, busyCalls = 1, inline = false) {
  const cwd = env.tmp;
  const agentDir = process.env.PI_CODING_AGENT_DIR;
  if (!agentDir) throw new Error('Missing fixture agent dir');
  const provider = fileURLToPath(
    new URL('../../src/process-host/fixture.ts', import.meta.url),
  );
  const extension = path.join(agentDir, 'responsiveness.ts');
  fs.mkdirSync(agentDir, { recursive: true });
  fs.writeFileSync(
    extension,
    `import { fixtureProvider } from ${JSON.stringify(provider)};
    export default pi => {
      pi.registerProvider('process-spike', fixtureProvider(['spike_busy'], ${busyCalls}));
      pi.registerTool({
        name: 'spike_busy', label: 'Child fixture', description: 'Run the test workload',
        parameters: { type: 'object', properties: { index: { type: 'number' } } },
        async execute(_id, { index }) { ${execute} },
      });
    };`,
  );
  fs.writeFileSync(
    path.join(agentDir, 'settings.json'),
    JSON.stringify({ extensions: [extension], retry: { enabled: false } }),
  );
  fs.writeFileSync(
    path.join(cwd, '.pi/subagents/worker.md'),
    '---\nname: worker\nmodel: process-spike/fixture\ntools: [spike_busy]\n---\nUse the fixture.',
  );
  const modelRuntime = await ModelRuntime.create({ allowModelNetwork: false });
  modelRuntime.registerProvider(
    'process-spike',
    inline
      ? toolProvider(['spike_busy'], busyCalls)
      : fixtureProvider('Parent only'),
  );
  await modelRuntime.refresh({ allowNetwork: false });
  return {
    cwd,
    modelRuntime,
    settingsManager: SettingsManager.create(cwd, agentDir, {
      projectTrusted: true,
    }),
  };
}

it('keeps the parent responsive during a 3 s synchronous tool with default configuration', async () => {
  const ctx = await setup(`
    const now = () => performance.timeOrigin + performance.now();
    const start = now();
    while (now() - start < 3000) {}
    const end = now();
    return {
      content: [{ type: 'text', text: 'Busy probe complete' }],
      details: { pid: process.pid, start, end },
    };
  `);
  const manager = env.createManager();
  const sampling = startSampling();
  try {
    const { results } = await manager.run(
      { agent: 'worker', task: 'Call the tool', mode: 'task' },
      ctx,
    );
    await delay(intervalMs * 2);
    const task = results?.[0];
    expect(task, task?.error).toMatchObject({
      status: 'completed',
      result: 'Busy probe complete',
    });
    const tool = task?.thread_snapshot?.items.find(
      (item) => item.type === 'tool',
    );
    if (tool?.type !== 'tool') throw new Error('Missing executed tool');
    const { pid, start, end } = tool.result?.details as {
      pid: number;
      start: number;
      end: number;
    };
    expect(end - start).toBeGreaterThanOrEqual(3000);
    expect(sampling.maxDelay(start, end)).toBeLessThan(100);
    expect(pid).toBeGreaterThan(0);
    expect(pid).not.toBe(process.pid);
  } finally {
    sampling.stop();
  }
}, 45_000);

const makeBlocks = () =>
  Array.from({ length: 51 }, (_, block) =>
    Array.from(
      { length: 12 },
      (_, row) => `${block}:${row} café 🚀\n${'x'.repeat(3900)}`,
    ),
  );

it.each([
  { count: 8, groups: 1 },
  { count: 1, groups: 8 },
])('delivers $count × $groups large result groups with inline snapshot fidelity and order', async ({
  count,
  groups,
}) => {
  const text = 'Repeated tool completed';
  const ctx = await setup(
    `
    return {
      content: [{ type: 'text', text: ${JSON.stringify(text)} }],
      details: { index, blocks: Array.from({ length: ${groups} }, ${makeBlocks}), long: 'z'.repeat(4001) },
    };
  `,
    count,
    true,
  );
  const definition = getSubagent(ctx.cwd, 'worker');
  if (!definition) throw new Error('Missing worker fixture');
  const input = {
    definition,
    task: 'Call the tools in order',
    ctx,
    cwd: ctx.cwd,
    config: readSubagentsConfig(ctx.cwd),
  };
  const tools = (snapshot?: SubagentThreadSnapshot) =>
    snapshot?.items.filter((item) => item.type === 'tool') ?? [];
  const trace =
    (states: string[]) =>
    ({ thread_snapshot }: { thread_snapshot?: SubagentThreadSnapshot }) => {
      const state = tools(thread_snapshot)
        .map(({ id, status }) => `${id}:${status}`)
        .join(',');
      if (state && state !== states.at(-1)) states.push(state);
    };
  const expectedStates: string[] = [];
  const inline = await sdkSubagentRunner({
    ...input,
    signal: AbortSignal.timeout(30_000),
    onActivity: trace(expectedStates),
  });
  expect(inline.result).toBe(text);
  const expectedTools = tools(inline.thread_snapshot);
  expect(expectedTools).toHaveLength(count);
  expect(
    Buffer.byteLength(JSON.stringify(inline.thread_snapshot)),
  ).toBeGreaterThan(16 * 1024 * 1024);

  const actualStates: string[] = [];
  const sampling = startSampling();
  try {
    const started = performance.timeOrigin + performance.now();
    const isolated = await processSubagentRunner({
      ...input,
      signal: AbortSignal.timeout(30_000),
      onActivity: trace(actualStates),
    });
    const settled = performance.timeOrigin + performance.now();
    await delay(intervalMs * 2);
    expect(isolated.result).toBe(text);
    expect(sampling.maxDelay(started, settled)).toBeLessThan(100);
    expect(actualStates).toEqual(expectedStates);
    const digest = (items: typeof expectedTools) =>
      createHash('sha256')
        .update(
          JSON.stringify(
            items.map(({ started_at, ended_at, ...item }) => item),
          ),
        )
        .digest('hex');
    expect(digest(tools(isolated.thread_snapshot))).toBe(digest(expectedTools));
    expect(isolated.thread_snapshot?.items.map(({ type }) => type)).toEqual(
      inline.thread_snapshot?.items.map(({ type }) => type),
    );
  } finally {
    sampling.stop();
  }
}, 60_000);

it('pauses the real SDK producer on a stalled pipe and resumes ordered tool results', async () => {
  const count = 12;
  const progress = path.join(env.tmp, 'tool-starts');
  fs.writeFileSync(progress, '');
  const ctx = await setup(
    `
    const { appendFileSync } = await import('node:fs');
    appendFileSync(${JSON.stringify(progress)}, index + '\\n');
    return {
      content: [{ type: 'text', text: 'All tools complete' }],
      details: { index, blocks: (${makeBlocks})() },
    };
  `,
    count,
  );
  const definition = getSubagent(ctx.cwd, 'worker');
  if (!definition) throw new Error('Missing worker fixture');
  const config = { ...readSubagentsConfig(ctx.cwd), stall_timeout_ms: 2000 };
  const input: RunInput = {
    definition,
    cwd: ctx.cwd,
    task: 'Call the tools in order',
    config,
    effectiveProfile: resolveEffectiveSubagentProfile({
      agentName: definition.name,
      definition,
      config,
      ctx,
    }),
    parentProjectTrusted: true,
    parentGlobalSettings: ctx.settingsManager.getGlobalSettings(),
    hasOrchestratorChannel: false,
  };
  const child = spawn(
    process.execPath,
    processHostArguments(
      'process-host',
      `${PARENT_BUILD_ID_ARG}${PROCESS_HOST_BUILD_ID}`,
    ),
    {
      cwd: ctx.cwd,
      env: processHostEnvironment(),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      signal: AbortSignal.timeout(40_000),
    },
  );
  const closed = new Promise<void>((resolve) =>
    child.once('close', () => resolve()),
  );
  child.stderr.resume();
  const watcher = fs.watch(progress);
  const firstTool = once(watcher, 'change', {
    signal: AbortSignal.timeout(20_000),
  });
  const read = createSnapshotDecoder();
  const completed = new Set<number>();
  let preparedPrompt: string | undefined;
  const outcome = new Promise<RunResult>((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code) =>
      reject(new Error(`Host exited before reply (${code})`)),
    );
    readFrames(
      child.stdout,
      (raw) => {
        const frame = read.decode(raw as WireFrame);
        if (frame?.type === 'ready') {
          child.stdout.pause();
          writeFrame(child.stdin, {
            op: 'start',
            id: 1,
            input,
          } satisfies Command);
        } else if (frame?.type === 'activity' && frame.activity.persist) {
          if (frame.activity.message === 'orchestrator prompt prepared')
            preparedPrompt = frame.activity.prompt;
          for (const item of frame.activity.thread_snapshot?.items ?? []) {
            if (item.type === 'tool' && item.status === 'completed')
              completed.add((item.result?.details as { index: number }).index);
          }
        } else if (frame?.type === 'reply' && frame.id === 1) {
          if ('error' in frame) reject(new Error(frame.error));
          else resolve(frame.result as RunResult);
        } else if (frame?.type === 'fatal') reject(new Error(frame.error));
      },
      reject,
    );
  });
  void outcome.catch(() => {});
  try {
    await Promise.race([firstTool, outcome]);
    await delay(2800); // Longer than the child's session watchdog interval and budget.
    const produced = fs.readFileSync(progress, 'utf8').trim().split('\n');
    expect(produced[0]).toBe('0');
    expect(produced.length).toBeLessThanOrEqual(4);
    child.stdout.resume();
    const result = await outcome;
    expect(result.result).toBe('All tools complete');
    // The start frame above predates timeBudget; it still prepares a prompt.
    expect(preparedPrompt).toContain('Call the tools in order');
    expect(preparedPrompt).not.toContain('Time budget:');
    const expected = Array.from({ length: count }, (_, index) => index);
    expect([...completed]).toEqual(expected);
    const tools = result.thread_snapshot?.items.filter(
      (item) => item.type === 'tool',
    );
    expect(
      tools?.map((item) => (item.result?.details as { index: number }).index),
    ).toEqual(expected);
    const digest = (blocks: string[][]) =>
      createHash('sha256').update(JSON.stringify(blocks)).digest('hex');
    const expectedHash = digest(makeBlocks().slice(0, 50));
    for (const item of tools ?? []) {
      const { blocks } = item.result?.details as { blocks: string[][] };
      expect(digest(blocks)).toBe(expectedHash);
    }
  } finally {
    watcher.close();
    child.kill();
    await closed;
  }
}, 45_000);

it('keeps bounded multi-MiB tool snapshots ordered and responsive over IPC', async () => {
  const text = 'Large tool completed';
  const ctx = await setup(`
    const start = performance.timeOrigin + performance.now();
    const blocks = (${makeBlocks})();
    return {
      content: [{ type: 'text', text: ${JSON.stringify(text)} }],
      details: { pid: process.pid, start, blocks, long: 'z'.repeat(4001) },
    };
  `);
  const definition = getSubagent(ctx.cwd, 'worker');
  if (!definition) throw new Error('Missing worker fixture');
  const config = readSubagentsConfig(ctx.cwd);
  const statuses: string[] = [];
  // Measure the real IPC runner, without timing the manager's SQLite writes.
  const sampling = startSampling();
  try {
    const result = await processSubagentRunner({
      definition,
      task: 'Call the tool',
      ctx,
      cwd: ctx.cwd,
      config,
      signal: AbortSignal.timeout(30_000),
      onActivity: ({ thread_snapshot }) => {
        const tool = thread_snapshot?.items.find(
          (item) => item.type === 'tool',
        );
        if (tool?.type === 'tool' && statuses.at(-1) !== tool.status)
          statuses.push(tool.status);
      },
    });
    const receivedAt = performance.timeOrigin + performance.now();
    await delay(intervalMs * 2);
    expect(result.result).toBe(text);
    const snapshot = result.thread_snapshot;
    const tool = snapshot?.items.find((item) => item.type === 'tool');
    if (tool?.type !== 'tool') throw new Error('Missing executed tool');
    expect(tool).toMatchObject({
      name: 'spike_busy',
      status: 'completed',
      result: { isError: false, content: [{ type: 'text', text }] },
    });
    const { pid, start, ...details } = tool.result?.details as {
      pid: number;
      start: number;
      blocks: string[][];
      long: string;
    };
    expect(pid).toBeGreaterThan(0);
    expect(pid).not.toBe(process.pid);
    expect(sampling.maxDelay(start, receivedAt)).toBeLessThan(100);
    expect(Buffer.byteLength(JSON.stringify(snapshot))).toBeGreaterThan(
      2 * 1024 * 1024,
    );
    expect(details).toEqual({
      blocks: makeBlocks().slice(0, 50),
      long: `${'z'.repeat(3999)}…`,
    });
    expect(statuses).toEqual(['running', 'completed']);
  } finally {
    sampling.stop();
  }
}, 45_000);
