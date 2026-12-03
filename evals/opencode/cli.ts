import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const expectedVersion = '2.4.4';
const cliStore = resolve(import.meta.dirname, 'cli/node_modules/.pnpm');

type SpawnOptions = { cwd: string; env: NodeJS.ProcessEnv };

export function resolveCli(parent: NodeJS.ProcessEnv, store = cliStore) {
  if (parent.OPENCODE_E2E_BIN) {
    const bin = resolve(parent.OPENCODE_E2E_BIN);
    if (!existsSync(bin)) {
      throw new Error(
        `OpenCode CLI ${expectedVersion} not found at ${bin} (OPENCODE_E2E_BIN).`,
      );
    }
    return bin;
  }

  const platform = process.platform === 'win32' ? 'windows' : process.platform;
  const packageName = `@opencode/cli-${platform}-${process.arch}`;
  // Use the pinned wrapper's pnpm dependency link, never the wrapper's bin
  // (which is populated by postinstall) or Node's ambient module resolution.
  const bin = resolve(
    store,
    `@opencode+cli@${expectedVersion}`,
    'node_modules',
    packageName,
    'bin',
    platform === 'windows' ? 'opencode.exe' : 'opencode',
  );
  if (!existsSync(bin)) {
    throw new Error(
      `OpenCode CLI ${expectedVersion} native platform package ${packageName} not found at ${bin}. Run pnpm --dir evals/opencode/cli install --frozen-lockfile or set OPENCODE_E2E_BIN to the native executable.`,
    );
  }
  return bin;
}

function kill(pid: number) {
  try {
    process.kill(pid, 'SIGKILL');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  }
}

async function reapLinuxDescendants(root: number) {
  // OpenCode's `serve --stdio` starts a new group, so killing the launcher's
  // group alone can orphan the fixture child. Kill bottom-up while its own
  // parent can still reap it (including on WSL, where /init may inherit it).
  const table = spawnSync('ps', ['-e', '-o', 'pid=,ppid=,pgid='], {
    encoding: 'utf8',
    timeout: 2_000,
  });
  if (table.status !== 0) {
    throw new Error(
      `Cannot list OpenCode descendants: ${table.error ?? table.stderr}`,
    );
  }
  const children = new Map<number, { pid: number; group: number }[]>();
  for (const line of table.stdout.trim().split('\n')) {
    const [pid, parent, group] = line.trim().split(/\s+/).map(Number);
    if (!pid || !parent || !group) continue;
    const siblings = children.get(parent) ?? [];
    siblings.push({ pid, group });
    children.set(parent, siblings);
  }
  const deadline = performance.now() + 2_000;
  async function reapChildren(parent: number): Promise<void> {
    await Promise.all(
      (children.get(parent) ?? []).map(async ({ pid, group }) => {
        await reapChildren(pid);
        kill(pid === group ? -group : pid);
        while (pidAlive(pid) && performance.now() < deadline) await delay(20);
      }),
    );
  }
  await reapChildren(root);
}

async function killTree(pid: number) {
  if (process.platform === 'win32') {
    const result = spawnSync(
      'taskkill.exe',
      ['/PID', String(pid), '/T', '/F'],
      {
        timeout: 5_000,
        windowsHide: true,
        encoding: 'utf8',
      },
    );
    if (result.status !== 0 && pidAlive(pid)) {
      throw new Error(
        `Could not terminate OpenCode process tree ${pid}: ${result.error ?? result.stderr}`,
      );
    }
    return;
  }
  try {
    if (process.platform === 'linux') await reapLinuxDescendants(pid);
  } finally {
    // Detached POSIX launches are group leaders; kill any remaining members.
    kill(-pid);
  }
}

export function pidAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false;
    throw error;
  }
}

export async function runCli(
  bin: string,
  args: string[],
  options: SpawnOptions,
  timeoutMs: number,
) {
  const start = performance.now();
  const child = spawn(bin, args, {
    ...options,
    detached: process.platform !== 'win32',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (chunk) => {
    stdout += chunk;
  });
  child.stderr.setEncoding('utf8').on('data', (chunk) => {
    stderr += chunk;
  });
  const closed = new Promise<{
    exitCode: number | null;
    signal: NodeJS.Signals | null;
  }>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (exitCode, signal) => resolve({ exitCode, signal }));
  });

  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  try {
    const normal = await Promise.race([closed, timeout]);
    if (!normal && child.pid) await killTree(child.pid);
    const result =
      normal ??
      (await Promise.race([
        closed,
        new Promise<never>((_, reject) => {
          clearTimeout(timer);
          timer = setTimeout(
            () =>
              reject(
                new Error(
                  `OpenCode timed out and did not close after tree termination (PID ${child.pid})`,
                ),
              ),
            5_000,
          );
        }),
      ]));
    return {
      ...result,
      timedOut: !normal,
      stdout,
      stderr,
      pid: child.pid,
      wallMs: Math.round(performance.now() - start),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function verifyCli(bin: string, options: SpawnOptions) {
  const result = await runCli(bin, ['--version'], options, 5_000).catch(
    (error: unknown) => {
      throw new Error(
        `Cannot launch OpenCode CLI ${expectedVersion} at ${bin}`,
        { cause: error },
      );
    },
  );
  const version = result.stdout.trim().replace(/^opencode v/, '');
  if (result.exitCode !== 0 || result.timedOut || version !== expectedVersion) {
    const detail = result.timedOut
      ? '--version timed out'
      : `reported ${JSON.stringify(result.stdout.trim())} (exit ${result.exitCode})`;
    throw new Error(
      `Expected OpenCode CLI ${expectedVersion} at ${bin}; ${detail}. ${result.stderr.trim()}`,
    );
  }
}
