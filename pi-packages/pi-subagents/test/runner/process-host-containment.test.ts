import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ModelRuntime, SettingsManager } from '@earendil-works/pi-coding-agent';
import { expect, it, vi } from 'vitest';
import extension from '../../src/extension/subagents-extension.js';
import { launchProcessHost } from '../../src/process-host/client.js';
import { fixtureProvider } from '../../src/process-host/fixture.js';
import { processHostPool } from '../../src/process-host/prewarm.js';
import { installSubagentTestEnv } from '../helpers/subagent-test-helpers.js';

const env = installSubagentTestEnv();
const toolFixture = fileURLToPath(
  new URL('./fixtures/containment-tool.ts', import.meta.url),
);
const supported = ['win32', 'linux', 'darwin'].includes(process.platform);
const idleRole = 'idle-host';
const roles = [
  'blocked-host',
  'group-member',
  'detached-child',
  'setsid-grandchild',
];
function pid(cwd: string, role: string) {
  const file = join(cwd, role);
  return fs.existsSync(file) ? Number(fs.readFileSync(file, 'utf8')) : 0;
}
function running(pid: number): boolean {
  if (process.platform === 'linux') {
    // PID 1 in containers may not reap orphans even after SIGKILL.
    try {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      if (stat[stat.lastIndexOf(')') + 2] === 'Z') return false;
    } catch {}
  }
  try {
    return process.kill(pid, 0);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false;
    throw error;
  }
}
async function tree(cwd: string) {
  await expect
    .poll(() => roles.every((role) => pid(cwd, role) > 0), { timeout: 15_000 })
    .toBe(true);
  return roles.map((role) => pid(cwd, role));
}
function cleanFixture(cwd: string) {
  for (const role of [...roles, idleRole]) {
    const value = pid(cwd, role);
    if (value && running(value)) process.kill(value, 'SIGKILL');
  }
}
const contained = (pids: number[]) =>
  process.platform === 'darwin' ? pids.slice(0, 2) : pids;

it.skipIf(!supported)(
  'lets an idle parent exit naturally without leaving its warm host alive',
  async () => {
    const parent = spawn(
      process.execPath,
      [
        '--import',
        import.meta.resolve('tsx'),
        fileURLToPath(
          new URL('./fixtures/containment-parent.ts', import.meta.url),
        ),
        env.tmp,
        '--idle-only',
      ],
      { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true },
    );
    const exited = once(parent, 'exit');
    void exited.catch(() => {});
    let stderr = '';
    parent.stderr?.on('data', (chunk) => {
      stderr += String(chunk);
    });
    try {
      await expect
        .poll(() => pid(env.tmp, idleRole), { timeout: 15_000 })
        .toBeGreaterThan(0);
      const idle = pid(env.tmp, idleRole);
      if (parent.exitCode === null && parent.signalCode === null)
        await once(parent, 'exit', { signal: AbortSignal.timeout(5000) }).catch(
          (error) => {
            throw new Error(`Idle parent did not exit naturally: ${stderr}`, {
              cause: error,
            });
          },
        );
      expect(parent.exitCode).toBe(0);
      await expect.poll(() => running(idle), { timeout: 6000 }).toBe(false);
    } finally {
      if (parent.exitCode === null && parent.signalCode === null)
        parent.kill('SIGKILL');
      await exited;
      cleanFixture(env.tmp);
    }
  },
  30_000,
);

it.skipIf(!supported).each(['abrupt death', 'normal exit'])(
  'reaps a synchronously blocked host and its group/job after Pi %s',
  async (mode) => {
    const parent = spawn(
      process.execPath,
      [
        '--import',
        import.meta.resolve('tsx'),
        fileURLToPath(
          new URL('./fixtures/containment-parent.ts', import.meta.url),
        ),
        env.tmp,
      ],
      {
        stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
        windowsHide: true,
      },
    );
    let stderr = '';
    parent.stderr?.on('data', (chunk) => {
      stderr += String(chunk);
    });
    const exited = once(parent, 'exit');
    void exited.catch(() => {});
    try {
      const pids = await tree(env.tmp).catch((error) => {
        throw new Error(stderr, { cause: error });
      });
      const idle = pid(env.tmp, idleRole);
      expect(idle).toBeGreaterThan(0);
      expect([...pids, idle].every(running)).toBe(true);
      if (mode === 'normal exit') parent.send('exit');
      else parent.kill('SIGKILL');
      const [code] = await exited;
      if (mode === 'normal exit') expect(code).toBe(0);
      await expect
        .poll(() => [...contained(pids), idle].filter(running), {
          timeout: 6000,
        })
        .toEqual([]);
      if (process.platform === 'darwin')
        expect(pids.slice(2).every(running)).toBe(true);
    } finally {
      parent.kill('SIGKILL');
      await exited;
      cleanFixture(env.tmp);
      await fs.promises.rm(env.tmp, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 50,
      });
    }
  },
  40_000,
);

it.skipIf(!supported)(
  'reaps only its own tree after host exit with another host active',
  async () => {
    const launch = async (name: string) => {
      const cwd = join(env.tmp, name);
      fs.mkdirSync(cwd);
      const host = await launchProcessHost(cwd, {
        env: { ...process.env, PI_CODING_AGENT_DIR: cwd },
      });
      const run = host.ready.then(() =>
        host.start({
          cwd,
          agent: { name: 'worker', instructions: 'Run the test tool' },
          model: { provider: 'containment-fixture', id: 'fixture' },
          tools: ['spike_busy'],
          extensions: [toolFixture],
          prompt: 'Run the test tool',
        }),
      );
      void run.catch(() => {});
      return { host, cwd, run };
    };
    const first = await launch('first');
    try {
      const second = await launch('second');
      try {
        const [pids, other] = await Promise.all([
          tree(first.cwd),
          tree(second.cwd),
        ]);
        const [hostPid] = pids;
        if (!hostPid) throw new Error('Missing host PID');
        process.kill(hostPid, 'SIGKILL');
        await expect(first.run).rejects.toThrow(/closed|exited/);
        // POSIX observes host exit and cleans the group even without an explicit close.
        if (process.platform !== 'win32')
          await expect
            .poll(() => contained(pids).filter(running), { timeout: 6000 })
            .toEqual([]);
        const cleanup = await first.host.close();
        await expect
          .poll(() => contained(pids).filter(running), { timeout: 6000 })
          .toEqual([]);
        if (process.platform === 'darwin') {
          expect(cleanup).toMatchObject({
            unverified: expect.arrayContaining(pids.slice(2)),
          });
          expect(pids.slice(2).every(running)).toBe(true);
        }
        expect(other.every(running)).toBe(true);
      } finally {
        await second.host.close().finally(() => cleanFixture(second.cwd));
      }
    } finally {
      await first.host.close().finally(() => cleanFixture(first.cwd));
    }
  },
  45_000,
);

it('does not start an idle host for an inline session', async () => {
  fs.writeFileSync(
    join(env.tmp, '.pi/subagents.json'),
    JSON.stringify({ isolation: 'inline' }),
  );
  const handlers = new Map();
  extension({
    on: (name: string, handler: unknown) => handlers.set(name, handler),
    registerTool() {},
  });
  const prepare = vi.spyOn(processHostPool, 'prepare');
  const ctx = { cwd: env.tmp, hasUI: false, sessionId: 'inline-session' };
  try {
    await handlers.get('session_start')({ reason: 'startup' }, ctx);
    expect(prepare).toHaveBeenCalledWith(expect.any(Symbol), undefined);
    await expect(prepare.mock.results[0]?.value).resolves.toBeUndefined();
  } finally {
    await handlers.get('session_shutdown')({ reason: 'quit' }, ctx);
    prepare.mockRestore();
  }
});

it.skipIf(!supported)(
  'consumes a warm host and terminates both the blocked tree and the replacement on session switch',
  async () => {
    const agentDir = process.env.PI_CODING_AGENT_DIR;
    if (!agentDir) throw new Error('Missing fixture agent dir');
    fs.mkdirSync(agentDir, { recursive: true });
    fs.writeFileSync(
      join(agentDir, 'settings.json'),
      JSON.stringify({ extensions: [toolFixture], retry: { enabled: false } }),
    );
    fs.writeFileSync(
      join(env.tmp, '.pi/subagents.json'),
      JSON.stringify({ isolation: 'process', session_resources: 'full' }),
    );
    fs.writeFileSync(
      join(env.tmp, '.pi/subagents/worker.md'),
      '---\nname: worker\nmodel: containment-fixture/fixture\ntools: [spike_busy]\n---\nRun the test tool.',
    );
    const handlers = new Map();
    const tools = new Map();
    extension({
      on: (name: string, handler: unknown) => handlers.set(name, handler),
      registerTool: (tool: { name: string }) => tools.set(tool.name, tool),
    });
    const modelRuntime = await ModelRuntime.create({
      allowModelNetwork: false,
    });
    modelRuntime.registerProvider(
      'containment-fixture',
      fixtureProvider(['spike_busy']),
    );
    await modelRuntime.refresh({ allowNetwork: false });
    const ctx = {
      cwd: env.tmp,
      hasUI: false,
      modelRuntime,
      sessionManager: { getSessionId: () => 'session-test' },
      settingsManager: SettingsManager.create(env.tmp, agentDir, {
        projectTrusted: true,
      }),
    };
    const prepare = vi.spyOn(processHostPool, 'prepare');
    try {
      await handlers.get('session_start')({ reason: 'startup' }, ctx);
      const ready = await prepare.mock.results[0]?.value;
      expect(ready?.pid).toBeGreaterThan(0);
      const result = await tools
        .get('subagent_run')
        .execute(
          'test',
          { agent: 'worker', task: 'Run the test tool', mode: 'background' },
          undefined,
          undefined,
          ctx,
        );
      expect(result.isError, JSON.stringify(result)).not.toBe(true);
      const pids = await tree(env.tmp);
      expect(pids[0]).toBe(ready?.pid);
      await handlers.get('agent_start')({}, ctx);
      const replacement = await prepare.mock.results[1]?.value;
      if (!replacement?.pid)
        throw new Error('Replacement host did not become ready');
      expect(replacement.pid).not.toBe(ready?.pid);
      expect(running(replacement.pid)).toBe(true);
      await handlers.get('session_shutdown')({ reason: 'resume' }, ctx);
      await expect
        .poll(() => [...contained(pids), replacement.pid].filter(running), {
          timeout: 6000,
        })
        .toEqual([]);
      if (process.platform === 'darwin') {
        const tasks = env.createHistoryStore().listTasks(env.tmp);
        const diagnostics = tasks[0]?.cleanup_diagnostics?.join('\n') ?? '';
        expect(diagnostics).toContain('unverified');
        for (const candidate of pids.slice(2))
          expect(diagnostics).toContain(String(candidate));
      }
    } finally {
      await handlers.get('session_shutdown')({ reason: 'quit' }, ctx);
      prepare.mockRestore();
      cleanFixture(env.tmp);
    }
  },
  40_000,
);
