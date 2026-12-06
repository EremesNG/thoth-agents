import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import {
  createSubagentHostMarker,
  SUBAGENT_HOST_MARKER_ENV,
  sweepSubagentHostMarker,
} from '@thoth-agents/pi-core';
import type { HostCleanupReport } from './posix-transport.js';

const GROUP_TERM_GRACE_MS = 150;
const PARENT_POLL_MS = 250;
const REPORT_FLUSH_MS = 250;
const parentPid = Number(process.argv[2]);
const hostArgs = process.argv.slice(3);

// The parent may have died while Node was loading this module.
if (process.connected && process.ppid === parentPid) {
  const marker = createSubagentHostMarker();
  // This supervisor leads the detached group. Ignore its cooperative signal
  // here; the exec'd host has its own signal dispositions.
  process.on('SIGTERM', () => {});
  const host = spawn(process.execPath, hostArgs, {
    env: { ...process.env, [SUBAGENT_HOST_MARKER_ENV]: marker.value },
    // Hand the protocol streams straight through; leave supervision on a
    // separate IPC channel that the host (and its descendants) cannot hold open.
    stdio: [0, 1, 2],
  });
  let closing = false;
  const errors: string[] = [];
  const watch = setInterval(() => {
    if (process.ppid !== parentPid) stop();
  }, PARENT_POLL_MS);
  function signal(pid: number, name: 'SIGTERM' | 'SIGKILL') {
    try {
      process.kill(pid, name);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH')
        errors.push(`Process target ${pid} ${name}: ${String(error)}`);
    }
  }
  async function publishAndReap(report: HostCleanupReport) {
    try {
      if (process.connected) {
        // Even a parent that can't drain IPC must not prevent group cleanup.
        await Promise.race([
          new Promise<void>((resolve) =>
            process.send?.(report, undefined, undefined, () => resolve()),
          ),
          delay(REPORT_FLUSH_MS),
        ]);
      }
    } finally {
      // This also ends the supervisor. Pi can issue the same group signal if
      // we fail to reach this point. Keep the group leader until this syscall.
      process.kill(-process.pid, 'SIGKILL');
    }
  }
  async function cleanup() {
    const pid = host.pid;
    let unverifiedHost: number | undefined;
    if (pid !== undefined) {
      signal(-process.pid, 'SIGTERM');
      await delay(GROUP_TERM_GRACE_MS);
      if (host.exitCode === null && host.signalCode === null) {
        // Stop the host from launching more descendants before scanning for
        // escaped processes. The final group KILL still covers its siblings.
        signal(pid, 'SIGKILL');
        try {
          await once(host, 'exit', { signal: AbortSignal.timeout(1000) });
        } catch {
          unverifiedHost = pid;
          errors.push(`Could not confirm exit of process host ${pid}`);
          host.unref();
        }
      }
    }
    const sweep = await sweepSubagentHostMarker(marker.entry);
    const unverified = new Set(sweep.unverified);
    if (unverifiedHost !== undefined) unverified.add(unverifiedHost);
    const limit = 20;
    return {
      unverified: [...unverified].slice(0, limit),
      unverifiedCount: unverified.size,
      errors: [
        ...errors,
        ...sweep.errors
          .slice(0, 5)
          .map(
            ({ pid, operation, message }) =>
              `${operation}${pid === undefined ? '' : ` (PID ${pid})`}: ${message}`,
          ),
        ...(sweep.errors.length > 5
          ? [`${sweep.errors.length - 5} more sweep errors`]
          : []),
      ].map((message) => message.slice(0, 256)),
    };
  }
  function stop() {
    if (closing) return;
    closing = true;
    clearInterval(watch);
    void cleanup()
      .catch(
        (error): HostCleanupReport => ({
          unverified: [],
          unverifiedCount: 0,
          errors: [`Supervisor cleanup failed: ${String(error)}`.slice(0, 256)],
        }),
      )
      .then(publishAndReap);
  }
  host.once('error', (error) => {
    errors.push(`Process host spawn failed: ${error.message}`);
    stop();
  });
  host.once('exit', stop);
  process.once('disconnect', stop);
  process.on('message', (message) => {
    if (message === 'stop') stop();
  });
  if (!process.connected || process.ppid !== parentPid) stop();
}
