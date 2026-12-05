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
const parentPid = Number(process.argv[2]);
const hostArgs = process.argv.slice(3);

// The parent may have died while Node was loading this module.
if (process.connected && process.ppid === parentPid) {
  const marker = createSubagentHostMarker();
  const host = spawn(process.execPath, hostArgs, {
    detached: true, // new session and process group, with pgid equal to host.pid
    env: { ...process.env, [SUBAGENT_HOST_MARKER_ENV]: marker.value },
    // Hand the protocol streams straight through; leave supervision on a
    // separate IPC channel that the host (and its descendants) cannot hold open.
    stdio: [0, 1, 2],
  });
  let code = 1;
  let closing = false;
  const errors: string[] = [];
  const watch = setInterval(() => {
    if (process.ppid !== parentPid) stop();
  }, PARENT_POLL_MS);
  function signalGroup(pid: number, signal: 'SIGTERM' | 'SIGKILL') {
    try {
      process.kill(-pid, signal);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false;
      errors.push(`Process group ${pid} ${signal}: ${String(error)}`);
    }
    return true;
  }
  function publish(report: HostCleanupReport) {
    if (process.connected)
      process.send?.(report, undefined, undefined, () => {
        if (process.connected) process.disconnect?.();
      });
  }
  async function cleanup() {
    const pid = host.pid;
    let unverifiedHost: number | undefined;
    if (pid !== undefined) {
      if (signalGroup(pid, 'SIGTERM')) {
        await delay(GROUP_TERM_GRACE_MS);
        signalGroup(pid, 'SIGKILL');
      }
      if (host.exitCode === null && host.signalCode === null) {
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
    process.exitCode = code;
    publish({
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
    });
  }
  function stop() {
    if (closing) return;
    closing = true;
    clearInterval(watch);
    void cleanup().catch((error) => {
      process.exitCode = 1;
      publish({
        unverified: [],
        unverifiedCount: 0,
        errors: [`Supervisor cleanup failed: ${String(error)}`.slice(0, 256)],
      });
    });
  }
  host.once('error', (error) => {
    errors.push(`Process host spawn failed: ${error.message}`);
    stop();
  });
  host.once('exit', (exitCode) => {
    code = exitCode ?? 1;
    stop();
  });
  process.once('disconnect', stop);
  process.on('message', (message) => {
    if (message === 'stop') stop();
  });
  if (!process.connected || process.ppid !== parentPid) stop();
}
