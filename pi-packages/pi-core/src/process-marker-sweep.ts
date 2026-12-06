import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

export const SUBAGENT_HOST_MARKER_ENV = 'PI_SUBAGENT_HOST';

/** Pass value in the host's environment; give entry to the supervisor's sweep. */
export function createSubagentHostMarker() {
  const value = randomUUID();
  return { value, entry: `${SUBAGENT_HOST_MARKER_ENV}=${value}` };
}

export interface ProcessMarkerSweepSystem {
  platform: NodeJS.Platform;
  /** Real user ID; absent on Windows. */
  uid: number | undefined;
  pid: number;
  listProcEntries(): string[];
  readProcFile(pid: number, file: 'stat' | 'status' | 'environ'): string;
  ps(uid: number): Promise<string>;
  kill(pid: number, signal: 'SIGTERM' | 'SIGKILL'): void;
  wait(ms: number): Promise<void>;
}

export interface ProcessMarkerSweepResult {
  /** Signaled identities subsequently observed gone or no longer running. */
  killed: number[];
  /** PIDs for which ownership or cleanup could not be verified. */
  unverified: number[];
  errors: { pid?: number; operation: string; message: string }[];
}

const run = promisify(execFile);

const nativeSystem: ProcessMarkerSweepSystem = {
  platform: process.platform,
  get uid() {
    return process.getuid?.();
  },
  pid: process.pid,
  listProcEntries: () => readdirSync('/proc'),
  readProcFile: (pid, file) => readFileSync(`/proc/${pid}/${file}`, 'utf8'),
  ps: async (uid) => {
    const { stdout } = await run(
      '/bin/ps',
      ['eww', '-x', '-U', String(uid), '-o', 'pid=', '-o', 'command='],
      {
        timeout: 2_000,
        killSignal: 'SIGKILL',
        maxBuffer: 16 * 1024 * 1024,
      },
    );
    return stdout;
  },
  kill: (pid, signal) => {
    process.kill(pid, signal);
  },
  wait: delay,
};

interface Identity {
  pid: number;
  start: string;
}

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | undefined)?.code;
}

function isGone(error: unknown): boolean {
  const code = errorCode(error);
  return code === 'ENOENT' || code === 'ESRCH';
}

function readIdentity(
  system: ProcessMarkerSweepSystem,
  pid: number,
): Identity | undefined {
  let stat: string;
  try {
    stat = system.readProcFile(pid, 'stat');
  } catch (error) {
    if (isGone(error)) return undefined;
    throw error;
  }
  // comm (field 2) is parenthesized and can itself contain spaces and ')'.
  const end = stat.lastIndexOf(')');
  const fields = stat
    .slice(end + 1)
    .trim()
    .split(/\s+/);
  const start = fields[19]; // fields[0] is state (field 3); starttime is field 22.
  if (end < 0 || !/^\d+$/.test(start ?? '')) {
    throw new Error('Invalid /proc stat start time');
  }
  if (fields[0] === 'Z' || fields[0] === 'X' || fields[0] === 'x')
    return undefined;
  return { pid, start };
}

function validPid(text: string, self: number): boolean {
  return (
    /^[1-9]\d*$/.test(text) &&
    Number.isSafeInteger(Number(text)) &&
    Number(text) !== self
  );
}

function recordError(
  result: ProcessMarkerSweepResult,
  operation: string,
  error: unknown,
  pid?: number,
): void {
  const message = error instanceof Error ? error.message : String(error);
  result.errors.push(
    pid === undefined ? { operation, message } : { pid, operation, message },
  );
}

const MAX_SWEEP_ROUNDS = 4;
const TERM_GRACE_MS = 150;
const KILL_POLL_MS = 25;
const KILL_POLLS = 10;

type MarkerEvidence = 'exact' | 'absent' | 'unverified';

function readMarkerEvidence(
  system: ProcessMarkerSweepSystem,
  pid: number,
  entry: string,
): MarkerEvidence {
  try {
    const status = system.readProcFile(pid, 'status');
    // Use the real UID, not the proc inode owner: Linux may assign proc inodes
    // to root for a non-dumpable same-user process.
    const uid = /^Uid:[\t ]+(\d+)\b/m.exec(status)?.[1];
    if (uid === undefined) throw new Error('Missing real UID in /proc status');
    if (Number(uid) !== system.uid) return 'absent';

    const markers = system
      .readProcFile(pid, 'environ')
      .split('\0')
      .filter((value) => value.startsWith(`${SUBAGENT_HOST_MARKER_ENV}=`));
    if (!markers.includes(entry)) return 'absent';
    return markers.some((value) => value !== entry) ? 'unverified' : 'exact';
  } catch (error) {
    const code = errorCode(error);
    if (code === 'EACCES' || code === 'EPERM') return 'unverified';
    // A missing proc entry is an exit race only if the process is gone, too.
    if (isGone(error) && readIdentity(system, pid)) return 'unverified';
    throw error;
  }
}

function signalIfCurrent(
  system: ProcessMarkerSweepSystem,
  { pid, start }: Identity,
  signal: 'SIGTERM' | 'SIGKILL',
): 'sent' | 'gone' | 'replaced' {
  const current = readIdentity(system, pid);
  if (!current) return 'gone';
  if (current.start !== start) return 'replaced';
  // No await or extra IO between this identity check and the signal. Without
  // a pidfd it is still not atomic: the kernel may recycle the PID here.
  system.kill(pid, signal);
  return 'sent';
}

async function sweepLinux(
  entry: string,
  system: ProcessMarkerSweepSystem,
  result: ProcessMarkerSweepResult,
) {
  const unverified = new Set<number>();
  const killed = new Set<number>();
  async function finishBatch(terminating: Identity[]) {
    await system.wait(TERM_GRACE_MS);
    let pending: Identity[] = [];
    for (const identity of terminating) {
      const { pid, start } = identity;
      try {
        if (readIdentity(system, pid)?.start !== start) {
          killed.add(pid);
          continue;
        }
        // An exec can change the environment without changing start time.
        if (readMarkerEvidence(system, pid, entry) !== 'exact') {
          unverified.add(pid);
          continue;
        }
        if (signalIfCurrent(system, identity, 'SIGKILL') === 'sent') {
          pending.push(identity);
        } else {
          killed.add(pid);
        }
      } catch (error) {
        if (isGone(error)) killed.add(pid);
        else {
          unverified.add(pid);
          recordError(result, 'verify or send SIGKILL', error, pid);
        }
      }
    }

    // Delivery of SIGKILL alone isn't proof the process exited.
    for (let poll = 0; pending.length > 0 && poll <= KILL_POLLS; poll++) {
      if (poll > 0) await system.wait(KILL_POLL_MS);
      pending = pending.filter(({ pid, start }) => {
        try {
          if (readIdentity(system, pid)?.start === start) return true;
          killed.add(pid);
        } catch (error) {
          unverified.add(pid);
          recordError(result, 'confirm exit', error, pid);
        }
        return false;
      });
    }
    for (const { pid } of pending) {
      unverified.add(pid);
      recordError(
        result,
        'confirm exit',
        'Process still running after SIGKILL',
        pid,
      );
    }
  }

  // The extra pass at the limit is observation only, so we can report residuals.
  for (let round = 0; round <= MAX_SWEEP_ROUNDS; round++) {
    let names: string[];
    try {
      names = system.listProcEntries();
    } catch (error) {
      recordError(result, 'list /proc', error);
      break;
    }
    let hasResidual = false;
    const terminating: Identity[] = [];
    for (const name of names) {
      if (!validPid(name, system.pid)) continue;
      const pid = Number(name);
      if (unverified.has(pid)) continue;
      try {
        const identity = readIdentity(system, pid);
        if (!identity) continue;
        const evidence = readMarkerEvidence(system, pid, entry);
        if (evidence === 'absent') continue;
        if (evidence === 'unverified') {
          unverified.add(pid);
          continue;
        }
        if (round === MAX_SWEEP_ROUNDS) {
          unverified.add(pid);
          hasResidual = true;
          continue;
        }
        const sent = signalIfCurrent(system, identity, 'SIGTERM');
        if (sent === 'sent') terminating.push(identity);
        if (sent === 'replaced') unverified.add(pid);
      } catch (error) {
        if (!isGone(error)) {
          unverified.add(pid);
          recordError(result, 'verify or send SIGTERM', error, pid);
        }
      }
    }
    if (hasResidual)
      recordError(result, 'converge', 'Marker sweep reached its round limit');
    if (terminating.length === 0) break;
    await finishBatch(terminating);
  }
  result.killed = [...killed];
  result.unverified = [...unverified];
}

async function reportMacCandidates(
  entry: string,
  system: ProcessMarkerSweepSystem,
  uid: number,
  result: ProcessMarkerSweepResult,
) {
  try {
    const unverified = new Set<number>();
    for (const line of (await system.ps(uid)).split('\n')) {
      const match = /^\s*([1-9]\d*)[\t ]+(.*)$/.exec(line);
      if (match && validPid(match[1], system.pid) && match[2].includes(entry)) {
        // ps flattens argv and the environment, including spaces inside values.
        // A textual hit is never ownership evidence on macOS.
        unverified.add(Number(match[1]));
      }
    }
    result.unverified = [...unverified];
  } catch (error) {
    recordError(result, 'ps', error);
  }
}

const markerPattern =
  /^PI_SUBAGENT_HOST=[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;

/**
 * Best-effort sweep for a single host; not a replacement for group/job cleanup.
 * Linux can miss descendants that remove the marker before inspection;
 * /proc exposes the initial environment, not a live view of all changes.
 * macOS is strictly report-only; Windows is a no-op.
 */
export async function sweepSubagentHostMarker(
  entry: string,
  system: ProcessMarkerSweepSystem = nativeSystem,
): Promise<ProcessMarkerSweepResult> {
  const result: ProcessMarkerSweepResult = {
    killed: [],
    unverified: [],
    errors: [],
  };
  if (system.platform === 'win32') return result;

  if (!markerPattern.test(entry))
    recordError(
      result,
      'validate marker',
      'Expected a PI_SUBAGENT_HOST UUID v4 entry',
    );
  else if (system.uid === undefined)
    recordError(result, 'enumerate', 'Current real user ID is unavailable');
  else if (system.platform === 'linux') await sweepLinux(entry, system, result);
  else if (system.platform === 'darwin')
    await reportMacCandidates(entry, system, system.uid, result);
  else
    recordError(
      result,
      'enumerate',
      `Unsupported marker sweep platform: ${system.platform}`,
    );
  return result;
}
