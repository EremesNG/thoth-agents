import { EventEmitter, once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getShellConfig } from '@earendil-works/pi-coding-agent';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { spawnCommand } from '../src/process.js';
import { ShellUnavailableError } from '../src/shell.js';
import type { JobLaunch } from '../src/windows-job-client.js';
import { spawnWindowsCommand } from '../src/windows-process.js';

const { spawn, createJob } = vi.hoisted(() => ({ spawn: vi.fn(), createJob: vi.fn<(launch: JobLaunch) => unknown>() }));

vi.mock('@earendil-works/pi-coding-agent', () => ({
  getShellConfig: vi.fn(),
  SettingsManager: { create: () => ({ getShellPath: () => undefined }) },
}));
vi.mock('node:child_process', async (original) => ({
  ...await original<typeof import('node:child_process')>(),
  spawn,
}));
vi.mock('../src/windows-job-client.js', () => ({ getWindowsJobClient: () => ({ createJob }) }));

const command = 'printf "%s\\n" "hello world"';
const envRunner = ['-c', 'eval -- "$PI_BASH_COMMAND"'];
let logDir: string;
let log: string;

beforeEach(() => {
  logDir = mkdtempSync(join(tmpdir(), 'pi-bg-transport-'));
  log = join(logDir, 'task.log');
  vi.stubEnv('PI_BASH_COMMAND', undefined);
  vi.stubEnv('PI_TRANSPORT_TEST_INHERITED', 'parent');
  spawn.mockReturnValue(new EventEmitter());
  createJob.mockReturnValue({ ready: Promise.resolve({ pid: 123, waitForExit: async () => 0 }) });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  rmSync(logDir, { recursive: true, force: true });
});

it('gives the Bash runner only its configured args and puts the verbatim command in its environment', () => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('linux');
  vi.mocked(getShellConfig).mockReturnValue({ shell: '/bin/bash', args: envRunner, commandTransport: 'env' });

  spawnCommand({ command, env: { PI_BASH_COMMAND: 'stale command', PI_TRANSPORT_TEST_EXTRA: 'extra' } }, log, true);

  expect(spawn).toHaveBeenCalledTimes(1);
  const [executable, argv, { env }] = spawn.mock.calls[0]!;
  expect(executable).toBe('/bin/bash');
  expect(argv).toEqual(envRunner);
  expect(env.PI_BASH_COMMAND).toBe(command);
  expect(env.PI_TRANSPORT_TEST_INHERITED).toBe('parent');
  expect(env.PI_TRANSPORT_TEST_EXTRA).toBe('extra');
  expect(process.env.PI_BASH_COMMAND).toBeUndefined();
});

it('passes the Windows Bash log prelude and command in the Job environment rather than argv', async () => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('win32');
  vi.mocked(getShellConfig).mockReturnValue({ shell: 'C:/Git/bin/bash.exe', args: envRunner, commandTransport: 'env' });
  const launched = spawnWindowsCommand({ command, env: { pi_bash_command: 'stale command' } }, 'C:\\logs\\task.log');
  await once(launched.child, 'close');

  expect(createJob).toHaveBeenCalledTimes(1);
  const [{ executable, argv, env }] = createJob.mock.calls[0]!;
  expect(executable).toBe('C:/Git/bin/bash.exe');
  expect(argv).toEqual(envRunner);
  expect(env.PI_BASH_COMMAND).toBe(`exec >> '/c/logs/task.log' 2>> '/c/logs/task.log'\n${command}`);
  expect(env.PI_TRANSPORT_TEST_INHERITED).toBe('parent');
  expect(env.pi_bash_command).toBeUndefined();
});

it.each(['argv', undefined] as const)('still appends the command for transport %s', (commandTransport) => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('linux');
  vi.mocked(getShellConfig).mockReturnValue({ shell: '/bin/bash', args: ['-c'], commandTransport });

  spawnCommand({ command }, log, true);

  expect(spawn).toHaveBeenCalledTimes(1);
  const [executable, argv, { env, stdio }] = spawn.mock.calls[0]!;
  expect(executable).toBe('/bin/bash');
  expect(argv).toEqual(['-c', command]);
  expect(stdio).toEqual(['ignore', expect.any(Number), expect.any(Number)]);
  expect(env.PI_BASH_COMMAND).toBeUndefined();
});

it('continues rejecting stdin/WSL transport rather than starting a shell', () => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('linux');
  vi.mocked(getShellConfig).mockReturnValue({ shell: '/bin/bash', args: ['-s'], commandTransport: 'stdin' });

  expect(() => spawnCommand({ command }, log, true)).toThrow(ShellUnavailableError);
  expect(spawn).not.toHaveBeenCalled();
  expect(createJob).not.toHaveBeenCalled();
});

it('passes the inherited host marker even when an explicit POSIX command env overrides it', () => {
  const marker = '4bf96d45-efe9-4b30-aa5f-945741ac22b6';
  vi.stubEnv('PI_SUBAGENT_HOST', marker);
  vi.spyOn(process, 'platform', 'get').mockReturnValue('linux');
  spawnCommand({ shell: 'none', argv: ['node', '-v'], env: { PI_SUBAGENT_HOST: 'wrong' } }, log, true);
  expect(spawn.mock.calls[0]?.[2].env.PI_SUBAGENT_HOST).toBe(marker);
});
