import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const expectedVersion = '2.4.4';
const installed = resolve(
  import.meta.dirname,
  // The pinned package installs its native binary at this bin target on all OSes.
  'cli/node_modules/@opencode/cli/bin/opencode.exe',
);

type SpawnOptions = { cwd: string; env: NodeJS.ProcessEnv };

export function resolveCli(parent: NodeJS.ProcessEnv) {
  const bin = parent.OPENCODE_E2E_BIN
    ? resolve(parent.OPENCODE_E2E_BIN)
    : installed;
  if (!existsSync(bin)) {
    throw new Error(
      `OpenCode CLI ${expectedVersion} not found at ${bin}. Run pnpm --dir evals/opencode/cli install --frozen-lockfile or set OPENCODE_E2E_BIN to the native executable.`,
    );
  }
  return bin;
}

function killTree(pid: number) {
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
  // Detached POSIX launches are group leaders. Kill the group, not just the CLI.
  try {
    process.kill(-pid, 'SIGKILL');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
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
    if (!normal && child.pid) killTree(child.pid);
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
