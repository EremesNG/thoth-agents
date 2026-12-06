import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { once } from 'node:events';
import { processHostArguments } from './launch-arguments.js';

/** Bounded report from the supervisor. Candidates are never counted as killed. */
export type HostCleanupReport = {
  unverified: number[];
  unverifiedCount: number;
  errors: string[];
};

export function launchPosixProcessHost(
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
) {
  const supervisor = spawn(
    process.execPath,
    processHostArguments('posix-supervisor', String(process.pid), ...args),
    {
      cwd,
      env,
      // A hangup or other signal to Pi's own group must not kill its watcher.
      detached: true,
      stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
    },
  ) as ChildProcessWithoutNullStreams; // The first three entries are pipes.
  let report: HostCleanupReport | undefined;
  supervisor.once('message', (value) => {
    report = value as HostCleanupReport;
  });
  const ipcClosed = once(supervisor, 'disconnect');
  const exited = new Promise<{ code: number | null }>((resolve, reject) => {
    supervisor.once('exit', (code) => resolve({ code }));
    // This listener also consumes subsequent transport errors from .send().
    supervisor.on('error', reject);
  });
  void ipcClosed.catch(() => {});
  return {
    stdin: supervisor.stdin,
    stdout: supervisor.stdout,
    stderr: supervisor.stderr,
    exited,
    setKeepAlive(keepAlive: boolean) {
      const method = keepAlive ? 'ref' : 'unref';
      supervisor[method]();
      supervisor.channel?.[method]();
    },
    async close(): Promise<HostCleanupReport> {
      if (supervisor.connected) {
        supervisor.send('stop', (error) => {
          // If the explicit stop cannot be delivered, EOF also starts cleanup.
          if (error && supervisor.connected) supervisor.disconnect();
        });
      }
      await exited;
      await ipcClosed;
      return (
        report ?? {
          unverified: [],
          unverifiedCount: 0,
          errors: ['POSIX supervisor exited without confirming cleanup'],
        }
      );
    },
  };
}
