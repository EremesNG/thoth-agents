import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  watch,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { expect, test, vi } from 'vitest';
import { expectNoTrapConnections } from './assertions.js';
import { pidAlive } from './cli.js';
import { runOpenCode } from './runner.js';

const homeKeys = [
  'HOME',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'PROGRAMDATA',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
  'XDG_CACHE_HOME',
  'XDG_STATE_HOME',
];

function snapshot(path: string): unknown {
  const stat = statSync(path);
  if (!stat.isDirectory()) return [stat.mtimeMs, readFileSync(path, 'utf8')];
  return [
    stat.mtimeMs,
    readdirSync(path)
      .sort()
      .map((name) => [name, snapshot(join(path, name))]),
  ];
}

function under(root: string, path: string) {
  const fromRoot = relative(root, path);
  return !!fromRoot && !isAbsolute(fromRoot) && !fromRoot.startsWith('..');
}

function normalizeLogPaths(value: string) {
  return value.replace(/\\+/g, '/').toLowerCase();
}

test('the real CLI uses only fresh path roots and leaves host OpenCode state untouched', async () => {
  const sentinel = mkdtempSync(join(tmpdir(), 'thoth-opencode-host-sentinel-'));
  let root: string | undefined;
  const marker = 'THOTH_HOST_SENTINEL_NOT_FOR_TEST_CLI';
  try {
    for (const key of homeKeys) {
      const path = join(sentinel, key);
      vi.stubEnv(key, path);
      for (const folder of ['opencode', '.opencode']) {
        const config = join(path, folder);
        mkdirSync(config, { recursive: true });
        // Valid config with a visible marker if it reaches the provider request.
        writeFileSync(
          join(config, 'opencode.json'),
          JSON.stringify({
            agent: { orchestrator: { prompt: marker } },
          }),
        );
        writeFileSync(
          join(config, 'auth.json'),
          JSON.stringify({
            mock: { type: 'api', key: marker },
          }),
        );
      }
    }
    const before = snapshot(sentinel);
    const run = await runOpenCode({ script: { reply: 'Isolated reply.' } });
    root = run.root;
    expect(run.timedOut).toBe(false);
    expect(run.exitCode, `${run.stdout}\n${run.stderr}`).toBe(0);
    expectNoTrapConnections(run.trapConnections);
    expect(run.requests.length).toBeGreaterThan(0);
    for (const row of run.requests) {
      expect(row.authenticated).toBe(true);
      for (const key of [
        ...homeKeys,
        'OPENCODE_CONFIG_DIR',
        'OPENCODE_TEST_HOME',
        'TEMP',
        'TMP',
        'TMPDIR',
        'THOTH_AGENTS_LOG_FILE',
        'THOTH_E2E_SCRIPT',
        'THOTH_E2E_REQUESTS',
        'THOTH_E2E_READY',
      ]) {
        const path = row.paths[key];
        expect(
          path && isAbsolute(path) && under(run.root, path),
          `${key}=${path}`,
        ).toBe(true);
      }
      expect(row.cwd).toBe(row.paths.OPENCODE_CONFIG_DIR);
    }
    const output = `${run.requestsJsonl}\n${run.stdout}\n${run.stderr}`;
    expect(output).not.toContain(marker);
    expect(normalizeLogPaths(output)).not.toContain(
      normalizeLogPaths(sentinel),
    );
    expect(snapshot(sentinel)).toEqual(before);
  } finally {
    vi.unstubAllEnvs();
    rmSync(sentinel, { recursive: true, force: true });
  }
  expect(root && existsSync(root)).toBe(false);
});

test('a forced timeout terminates the real CLI and its ready descendant before cleanup', async () => {
  let watcher: ReturnType<typeof watch> | undefined;
  let ready: { cli: number; descendant: number; alive: boolean } | undefined;
  try {
    const run = await runOpenCode({
      script: { hold: true },
      timeoutMs: 10_000,
      onStart: ({ readinessFile }) => {
        watcher = watch(dirname(readinessFile), () => {
          if (ready || !existsSync(readinessFile)) return;
          const { cli, descendant } = JSON.parse(
            readFileSync(readinessFile, 'utf8'),
          ) as { cli: number; descendant: number };
          const valid = [cli, descendant].every(
            (pid) => Number.isInteger(pid) && pid > 0,
          );
          ready = {
            cli,
            descendant,
            alive: valid && pidAlive(cli) && pidAlive(descendant),
          };
          watcher?.close();
        });
      },
      inspect: (result) => {
        expect(
          ready?.alive,
          `Both processes must be ready before the deadline: ${result.stderr}`,
        ).toBe(true);
        expect(result.timedOut).toBe(true);
        expect(result.pid).toBeDefined();
        if (!ready || !result.pid)
          throw new Error('Missing fixture process IDs');
        expect(ready.cli).not.toBe(ready.descendant);
        expect(existsSync(result.root)).toBe(true);
        expect(
          [result.pid, ready.cli, ready.descendant].filter(pidAlive),
        ).toEqual([]);
      },
    });
    expectNoTrapConnections(run.trapConnections);
    expect(existsSync(run.root)).toBe(false);
  } finally {
    watcher?.close();
  }
});
