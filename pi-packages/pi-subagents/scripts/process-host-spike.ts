// From the repo root: pnpm exec tsx pi-packages/pi-subagents/scripts/process-host-spike.ts [--prewarm | --live] [--web]
// No live model or web calls unless explicitly requested. --live uses local Pi auth.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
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
  terminate: () => Promise<void>,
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

async function run() {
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
  if (!flags.includes('--live') && !flags.includes('--web')) return;

  const { getAgentDir, SettingsManager } = await import(
    '@earendil-works/pi-coding-agent'
  );
  const agentDir = getAgentDir();
  if (flags.includes('--live')) {
    const { getSubagent } = await import('../src/config.js');
    const explorer = getSubagent(cwd, 'thoth-explorer');
    if (!explorer?.model) throw new Error('No configured thoth-explorer model');
    const agent = { name: explorer.name, instructions: explorer.instructions };
    const codexOverride = flags
      .find((item) => item.startsWith('--codex='))
      ?.slice('--codex='.length);
    const [provider, id] = codexOverride?.split('/') ?? [];
    const model = provider && id ? { provider, id } : explorer.model;
    const codexExtension = model.provider.startsWith('openai-codex-')
      ? [
          join(
            agentDir,
            'npm/node_modules/@henryqw/pi-multi-codex/extensions/multi-codex.ts',
          ),
        ]
      : [];
    const live = {
      ...probeInput,
      agent,
      tools: ['read'],
      busyMs: undefined,
      prompt: 'Reply exactly OK. Do not use tools.',
    };
    // Use low effort deliberately for this smoke test, not the configured max.
    await measure('codex-live', {
      ...live,
      model,
      extensions: codexExtension,
      effort: 'low',
    });
    const settings = SettingsManager.create(cwd, agentDir, {
      projectTrusted: false,
    });
    const claudeId = settings.getDefaultModel();
    if (settings.getDefaultProvider() === 'claude-bridge' && claudeId) {
      const claudeEntry = new URL(
        '../../pi-claude-bridge/dist/index.ts',
        import.meta.url,
      );
      const { fileURLToPath } = await import('node:url');
      await measure('claude-live', {
        ...live,
        model: { provider: 'claude-bridge', id: claudeId },
        extensions: [fileURLToPath(claudeEntry)],
        effort: 'low',
      });
    } else
      output({
        label: 'claude-live',
        skipped: 'No default claude-bridge model configured',
      });
  }
  if (flags.includes('--web')) {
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
