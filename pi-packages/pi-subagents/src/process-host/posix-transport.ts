import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { once } from 'node:events';
import { processHostArguments } from './launch-arguments.js';

const CLOSE_TIMEOUT_MS = 5000;
const KILL_ACK_TIMEOUT_MS = 1000;

async function byDeadline<T>(operation: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`no acknowledgement within ${ms} ms`)),
          ms,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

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
      // The supervisor leads a group containing the host from spawn, so Pi
      // can still kill the whole group if the supervisor stops responding.
      detached: true,
      stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
    },
  ) as ChildProcessWithoutNullStreams; // The first three entries are pipes.
  let report: HostCleanupReport | undefined;
  supervisor.once('message', (value) => {
    report = value as HostCleanupReport;
  });
  const ipcClosed = once(supervisor, 'disconnect');
  let supervisorExited = false;
  const exitAcknowledged = new Promise<void>((resolve) => {
    supervisor.once('exit', () => {
      supervisorExited = true;
      resolve();
    });
  });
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
      try {
        await byDeadline(Promise.all([exited, ipcClosed]), CLOSE_TIMEOUT_MS);
      } catch (error) {
        const errors = [`POSIX cleanup unverified: ${String(error)}`];
        // A live owned group leader anchors the PGID. Do not target a group
        // whose supervisor has already exited (its ID may have been reused).
        if (supervisor.pid !== undefined && !supervisorExited) {
          try {
            process.kill(-supervisor.pid, 'SIGKILL');
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ESRCH')
              errors.push(
                `Could not kill POSIX process group ${supervisor.pid}: ${String(error)}`,
              );
          }
          try {
            await byDeadline(exitAcknowledged, KILL_ACK_TIMEOUT_MS);
          } catch {
            errors.push(
              `Could not confirm POSIX supervisor ${supervisor.pid} exit after SIGKILL`,
            );
          }
        }
        if (supervisor.connected) supervisor.disconnect();
        supervisor.channel?.unref();
        supervisor.unref();
        return {
          unverified: report?.unverified ?? [],
          unverifiedCount: report?.unverifiedCount ?? 0,
          errors: [...errors, ...(report?.errors ?? [])],
        };
      }
      return (
        report ?? {
          unverified: [],
          unverifiedCount: 0,
          errors: [
            'POSIX cleanup unverified: supervisor exited without confirming cleanup',
          ],
        }
      );
    },
  };
}
