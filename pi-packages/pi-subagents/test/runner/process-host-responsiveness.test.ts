import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { ModelRuntime, SettingsManager } from '@earendil-works/pi-coding-agent';
import { expect, it } from 'vitest';
import { getSubagent, readSubagentsConfig } from '../../src/config.js';
import { processSubagentRunner } from '../../src/process-host/runner.js';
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

async function setup(execute: string) {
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
      pi.registerProvider('process-spike', fixtureProvider(['spike_busy']));
      pi.registerTool({
        name: 'spike_busy', label: 'Child fixture', description: 'Run the test workload',
        parameters: { type: 'object', properties: {} },
        async execute() { ${execute} },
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
    fixtureProvider('Parent only'),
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
