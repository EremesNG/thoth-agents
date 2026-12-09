// From the repo root: pnpm exec tsx pi-packages/pi-subagents/scripts/process-host-bench.ts [--prewarm | --live | --web]
// --live uses built Pi extensions and local Pi auth. No live calls by default.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import {
  createAgentSession,
  DefaultResourceLoader,
  getAgentDir,
  ModelRuntime,
  SessionManager,
  SettingsManager,
} from '@earendil-works/pi-coding-agent';
import {
  launchProcessHost,
  type ProcessHost,
} from '../src/process-host/client.js';
import { ProcessHostPool } from '../src/process-host/prewarm.js';
import type {
  HostEvent,
  Ready,
  StartInput,
} from '../src/process-host/protocol.js';
import type { SubagentTask } from '../src/types.js';

const flags = process.argv.slice(2);
const cwd = process.cwd();
const windows = process.platform === 'win32';
const fixture = { provider: 'process-spike', id: 'fixture' };
const mdn =
  'https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/iframe';
const output = (data: object) => console.log(JSON.stringify(data));
const describe = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

async function deadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Probe deadline (${ms} ms)`)),
          ms,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const probeInput: StartInput = {
  cwd,
  agent: { name: 'explorer', instructions: 'Read-only fact probe.' },
  model: fixture,
  tools: ['spike_busy', 'ask_orchestrator'],
  extensions: [],
  prompt: 'Run the process-host fixture.',
  busyMs: 3000,
};

async function measure(
  label: string,
  input: StartInput,
  env?: NodeJS.ProcessEnv,
  abort = false,
  takeWarm?: () => ProcessHost | undefined,
) {
  const begun = performance.now();
  const stamp = () => Math.round(performance.now() - begun);
  let lastTick = begun;
  let maxDrift = 0;
  let toolMaxDrift = 0;
  const toolStarts = new Map<string, number>();
  const tick = () => {
    const now = performance.now();
    const drift = now - lastTick - 10;
    maxDrift = Math.max(maxDrift, drift);
    if (toolStarts.size) toolMaxDrift = Math.max(toolMaxDrift, drift);
    lastTick = now;
  };
  const ticker = setInterval(tick, 10);
  let host: Awaited<ReturnType<typeof launchProcessHost>> | undefined;
  let readyMs: number | undefined;
  let firstEventMs: number | undefined;
  let firstTextMs: number | undefined;
  let sessionMs: number | undefined;
  let settledMs: number | undefined;
  let abortStart: number | undefined;
  let abortAckMs: number | undefined;
  let asks = 0;
  const tools: object[] = [];
  const diagnostics: string[] = [];
  let totalMs = 0;
  let status: object;
  let abortCommand: Promise<void> | undefined;
  try {
    const child = takeWarm
      ? takeWarm()
      : await launchProcessHost(input.cwd, {
          env,
          ask: () => {
            asks++;
            return 'parent stub reply';
          },
        });
    if (!child) throw new Error('Benchmark warm host unavailable');
    host = child;
    await deadline(child.ready, 30_000);
    readyMs = stamp();
    child.events.on('event', (event: HostEvent) => {
      firstEventMs ??= stamp();
      if (event.kind === 'session') sessionMs = stamp();
      if (event.kind === 'text') firstTextMs ??= stamp();
      if (event.kind === 'settled') settledMs = stamp();
      if (event.kind === 'diagnostic') diagnostics.push(event.message);
      if (event.kind === 'tool' && event.phase === 'start')
        toolStarts.set(event.toolCallId, stamp());
      if (event.kind === 'tool' && event.phase === 'end') {
        tick();
        tools.push({
          name: event.name,
          ms: stamp() - (toolStarts.get(event.toolCallId) ?? stamp()),
          error: event.isError,
        });
        toolStarts.delete(event.toolCallId);
      }
      if (
        abort &&
        event.kind === 'assistant-start' &&
        abortStart === undefined
      ) {
        const requestedAt = stamp();
        abortStart = requestedAt;
        abortCommand = child.abort().then(() => {
          abortAckMs = stamp() - requestedAt;
        });
        void abortCommand.catch(() => {});
      }
    });
    const result = await deadline(child.start(input), 75_000);
    status = {
      text: result.text.slice(0, 300),
      usage: result.usage,
      context: result.runtime_metrics.contextTokens,
    };
  } catch (error) {
    status = { error: describe(error) };
  } finally {
    totalMs = stamp();
    tick();
    clearInterval(ticker);
    if (abortCommand) await deadline(abortCommand, 5000).catch(() => {});
    await host?.close();
  }
  output({
    label,
    model: `${input.model.provider}/${input.model.id}`,
    readyMs,
    firstEventMs,
    sessionMs,
    firstTextMs,
    settledMs,
    totalMs,
    parentMaxDriftMs: Number(maxDrift.toFixed(2)),
    parentToolWindowMaxDriftMs: tools.length
      ? Number(toolMaxDrift.toFixed(2))
      : undefined,
    abortAckMs,
    abortToResultMs:
      abortStart === undefined ? undefined : totalMs - abortStart,
    asks,
    tools,
    diagnostics,
    ...status,
  });
  return 'error' in status ? undefined : sessionMs;
}

async function measurePrewarm(env: NodeJS.ProcessEnv) {
  const input: StartInput = {
    ...probeInput,
    tools: ['read'],
    busyMs: undefined,
  };
  const owner = Symbol('benchmark session');
  const pool = new ProcessHostPool();
  const cold: number[] = [];
  const warm: number[] = [];
  for (let i = 0; i < 3; i++) {
    const coldMs = await measure('cold-session-start', input, env);
    try {
      await pool.prepare(owner, input.cwd, env);
      const warmMs = await measure(
        'warm-session-start',
        input,
        env,
        false,
        () => pool.take(owner, input.cwd, env),
      );
      if (coldMs === undefined || warmMs === undefined)
        throw new Error(
          'Benchmark did not reach the child session-start event',
        );
      cold.push(coldMs);
      warm.push(warmMs);
    } finally {
      await pool.dispose(owner);
    }
  }
  const median = (values: number[]) => [...values].sort((a, b) => a - b)[1];
  const coldMedianMs = median(cold);
  const warmMedianMs = median(warm);
  output({
    label: 'prewarm-session-start-ms',
    cold,
    warm,
    coldMedianMs,
    warmMedianMs,
  });
  if (warmMedianMs >= coldMedianMs)
    throw new Error('Warm median did not improve on the cold median');
}

function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false;
    throw error;
  }
}

async function treeObservation(
  label: string,
  ready: Ready,
  terminate: () => Promise<unknown>,
) {
  if (!ready.descendant || !alive(ready.pid) || !alive(ready.descendant))
    throw new Error('Tree was not live before cancellation');
  const start = performance.now();
  await terminate();
  // Parent watch runs in the helper, after the supervisor's own exit signal.
  if (label === 'windows-parent-kill') await delay(250);
  const hostDead = !alive(ready.pid);
  const descendantDead = !alive(ready.descendant);
  output({
    label,
    hostDead,
    descendantDead,
    observedAfterMs: Math.round(performance.now() - start),
  });
  if (!hostDead || !descendantDead)
    throw new Error(`${label}: probe process survived`);
}

async function windowsTree(env: NodeJS.ProcessEnv) {
  const host = await launchProcessHost(cwd, { env, probeTree: true });
  try {
    const ready = await deadline(host.ready, 30_000);
    const toolStarted = new Promise<void>((resolve) =>
      host.events.on('event', (event: HostEvent) => {
        if (event.kind === 'tool' && event.phase === 'start') resolve();
      }),
    );
    const run = host.start(probeInput);
    void run.catch(() => {});
    await deadline(Promise.race([toolStarted, run]), 30_000);
    await delay(50); // The deliberately synchronous tool is now in flight.
    await treeObservation('windows-hard-cancel-during-tool', ready, host.close);
    await run.catch(() => {});
  } finally {
    await host.close();
  }

  const args = [
    '--import',
    import.meta.resolve('tsx'),
    resolve(process.argv[1]),
    '--supervisor',
  ];
  const supervisor = spawn(process.execPath, args, {
    cwd,
    env,
    windowsHide: true,
  });
  const exited = once(supervisor, 'exit');
  supervisor.stderr.pipe(process.stderr);
  const lines = createInterface({ input: supervisor.stdout });
  try {
    const ready = await deadline(
      Promise.race([
        once(lines, 'line').then(([line]) => JSON.parse(line) as Ready),
        exited.then(() => {
          throw new Error('Probe supervisor exited before reporting its tree');
        }),
      ]),
      35_000,
    );
    await treeObservation('windows-parent-kill', ready, async () => {
      supervisor.kill();
      await exited;
    });
  } finally {
    lines.close();
    if (supervisor.exitCode === null && supervisor.signalCode === null)
      supervisor.kill();
    await exited;
  }
}

function liveModel(flag: string, fallback: string) {
  const model =
    flags.find((arg) => arg.startsWith(`--${flag}=`))?.slice(flag.length + 3) ??
    fallback;
  assert.match(model, /^[\w.-]+\/[\w./-]+$/);
  return model;
}

async function measureLive(model: string, isolation: 'process' | 'inline') {
  const agentDir = getAgentDir();
  const project = await mkdtemp(join(tmpdir(), 'pi-process-host-live-'));
  const distEntry = fileURLToPath(new URL('../dist/index.ts', import.meta.url));
  const distHost = fileURLToPath(
    new URL('../dist/process-host.mjs', import.meta.url),
  );
  const observer = join(project, 'observer.ts');
  const identity = join(project, 'identity.json');
  const historyEnv = {
    PI_SUBAGENTS_HISTORY_HOME: join(project, 'history'),
    PI_SUBAGENTS_HISTORY_DB_PATH: join(project, 'history.sqlite'),
  };
  const previousEnv = Object.keys(historyEnv).map(
    (key) => [key, process.env[key]] as const,
  );
  try {
    const configDir = join(project, '.pi');
    await mkdir(join(configDir, 'subagents'), { recursive: true });
    await writeFile(
      join(configDir, 'subagents', 'process-host-bench.md'),
      `---\nname: process-host-bench\nmodel: ${model}\neffort: low\ntools: [read]\n---\nReply exactly OK. Do not use tools.\n`,
    );
    await writeFile(
      join(project, 'package.json'),
      '{"name":"process-host-bench"}',
    );
    await writeFile(
      observer,
      `
      import { writeFileSync } from 'node:fs';
      export default pi => pi.on('session_start', () =>
        writeFileSync(${JSON.stringify(identity)}, JSON.stringify({ pid: process.pid, entry: process.argv[1] })));
    `,
    );
    const lifecycle = ['process-host-bench'];
    const extensions = [observer];
    if (model.startsWith('claude-bridge/')) {
      lifecycle.push('@thoth-agents/pi-claude-bridge');
      extensions.push(
        fileURLToPath(
          new URL('../../pi-claude-bridge/dist/index.ts', import.meta.url),
        ),
      );
    } else if (model.startsWith('openai-codex-')) {
      lifecycle.push('@henryqw/pi-multi-codex');
      extensions.push(
        join(
          agentDir,
          'npm/node_modules/@henryqw/pi-multi-codex/extensions/multi-codex.ts',
        ),
      );
    }
    await writeFile(
      join(configDir, 'subagents.json'),
      JSON.stringify({
        isolation,
        lean_skills: false,
        lifecycle_passthrough: lifecycle,
        timeout_ms: 60_000,
        timeout_warning_ms: 0,
      }),
    );
    Object.assign(process.env, historyEnv);
    // Leave process.cwd() stable: on Windows the shared job helper inherits it.
    const settingsManager = SettingsManager.inMemory(
      {
        retry: { enabled: false },
        packages: [],
        extensions,
      },
      { projectTrusted: false },
    );
    const resourceLoader = new DefaultResourceLoader({
      cwd: project,
      agentDir,
      settingsManager,
      noExtensions: true,
      additionalExtensionPaths: [
        distEntry,
        ...extensions.filter((entry) => entry !== observer),
      ],
      noSkills: true,
      noPromptTemplates: true,
      noThemes: true,
      noContextFiles: true,
    });
    await resourceLoader.reload();
    const modelRuntime = await ModelRuntime.create({
      allowModelNetwork: false,
    });
    const { session, extensionsResult } = await createAgentSession({
      cwd: project,
      agentDir,
      settingsManager,
      modelRuntime,
      resourceLoader,
      sessionManager: SessionManager.inMemory(project),
    });
    const runner = session.extensionRunner;
    try {
      assert.deepEqual(extensionsResult.errors, []);
      assert.ok(runner);
      await runner.emit({ type: 'session_start', reason: 'startup' });
      const tool = runner.getToolDefinition('subagent_run');
      assert.ok(tool, 'Built extension did not register subagent_run');
      const signal = AbortSignal.timeout(65_000);
      const callId = 'process-host-bench';
      const ctx = Object.assign(runner.createToolContext(callId, signal), {
        settingsManager,
        modelRuntime,
      });
      let last = performance.now();
      let maxDrift = 0;
      const sample = () => {
        const now = performance.now();
        maxDrift = Math.max(maxDrift, now - last - 10);
        last = now;
      };
      const timer = setInterval(sample, 10);
      try {
        const response = await tool.execute(
          callId,
          {
            agent: 'process-host-bench',
            task: 'Reply exactly OK.',
            mode: 'task',
          },
          signal,
          undefined,
          ctx,
        );
        sample();
        const task = (response.details as { results?: SubagentTask[] })
          ?.results?.[0];
        const child = await readFile(identity, 'utf8').then(
          (value) => JSON.parse(value) as { pid: number; entry: string },
          (error: NodeJS.ErrnoException) => {
            if (error.code !== 'ENOENT') throw error;
          },
        );
        const nativeHost =
          isolation === 'process' &&
          child !== undefined &&
          child.pid !== process.pid &&
          (await realpath(child.entry)) === (await realpath(distHost));
        const fallback = (task?.cleanup_diagnostics ?? []).some((line) =>
          /running inline/i.test(line),
        );
        const ok =
          task?.status === 'completed' &&
          task.model === model &&
          task.result?.trim() === 'OK' &&
          !fallback &&
          (isolation === 'process' ? nativeHost : child?.pid === process.pid);
        output({
          label: 'live',
          model,
          isolation,
          parentPid: process.pid,
          childPid: child?.pid,
          childEntry: child?.entry,
          nativeHost,
          fallback,
          status: task?.status,
          answer: task?.result?.slice(0, 100),
          error: task?.error ?? (!task ? response.content : undefined),
          diagnostics: task?.cleanup_diagnostics,
          parentMaxDriftMs: Number(maxDrift.toFixed(2)),
          ok,
        });
        return {
          ok,
          providerFailed: nativeHost && !fallback && task?.status === 'failed',
        };
      } finally {
        clearInterval(timer);
      }
    } finally {
      try {
        await runner?.emit({ type: 'session_shutdown', reason: 'quit' });
      } finally {
        session.dispose();
      }
    }
  } finally {
    for (const [key, value] of previousEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(project, { recursive: true, force: true });
  }
}

async function run() {
  if (flags.includes('--live')) {
    for (const model of [
      liveModel('codex', 'openai-codex/gpt-6-luna'),
      liveModel('claude', 'claude-bridge/claude-opus-5-5'),
    ]) {
      const result = await measureLive(model, 'process');
      if (result.ok) continue;
      if (result.providerFailed && (await measureLive(model, 'inline')).ok)
        throw new Error(
          `${model} failed only in process mode; stopping for reassessment`,
        );
      throw new Error(`${model} did not pass the built process host smoke`);
    }
    return;
  }
  if (flags.includes('--supervisor')) {
    const host = await launchProcessHost(cwd, { probeTree: true });
    output(await deadline(host.ready, 30_000));
    try {
      await delay(35_000);
    } finally {
      await host.close();
    }
    return;
  }
  const sandbox = await mkdtemp(join(tmpdir(), 'pi-process-spike-'));
  try {
    const env = { ...process.env, PI_CODING_AGENT_DIR: sandbox };
    if (flags.includes('--prewarm')) {
      await measurePrewarm(env);
      return;
    }
    await measure('sync-3s+ask', probeInput, env);
    await measure(
      'cooperative-abort',
      { ...probeInput, tools: ['read'], prompt: 'wait-for-abort' },
      env,
      true,
    );
    if (windows) await windowsTree(env);
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
  if (flags.includes('--web')) {
    const agentDir = getAgentDir();
    await measure('mdn-readable', {
      ...probeInput,
      tools: ['fetch_content'],
      busyMs: undefined,
      extensions: [
        join(agentDir, 'npm/node_modules/pi-web-access/dist/index.js'),
      ],
      prompt: `Fetch ${mdn} in readable mode.`,
    });
  }
}

await run().catch((error) => {
  console.error(describe(error));
  process.exitCode = 1;
});
