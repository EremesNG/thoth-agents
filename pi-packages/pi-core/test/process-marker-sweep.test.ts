import { describe, expect, it } from 'vitest';
import {
  createSubagentHostMarker,
  type ProcessMarkerSweepSystem,
  SUBAGENT_HOST_MARKER_ENV,
  sweepSubagentHostMarker,
} from '../src/index.js';

const entry = 'PI_SUBAGENT_HOST=eb105b63-cd78-4a38-9bed-1bb8c667b763';
const other = 'PI_SUBAGENT_HOST=daa7e2b6-d511-4790-af23-56fb060c380c';

function errno(code: string) {
  return Object.assign(new Error(code), { code });
}

interface Proc {
  environ: string | Error;
  state?: string;
  start?: string;
  uid?: number;
  argv?: string;
}

function linux(procs: Map<number, Proc>) {
  const signals: [number, string][] = [];
  const system: ProcessMarkerSweepSystem = {
    platform: 'linux',
    uid: 10,
    pid: 100,
    listProcEntries: () => [
      'self',
      'thread-self',
      ...Array.from(procs.keys(), String),
    ],
    readProcFile: (pid, file: string) => {
      const proc = procs.get(pid);
      if (!proc) throw errno('ENOENT');
      if (file === 'status') {
        // The real UID is authoritative even if the proc directory is owned by root.
        return `Name:\tfixture\nUid:\t${proc.uid ?? 10}\t0\t0\t0\n`;
      }
      if (file === 'stat') {
        // comm may contain right parentheses and spaces; start time is field 22.
        return `${pid} (node ) fixture) ${proc.state ?? 'S'} 1 1 1 0 -1 0 0 0 0 0 0 0 0 0 20 0 1 0 ${proc.start ?? '8675309'} 0 0`;
      }
      if (file === 'cmdline') return proc.argv ?? 'node\0';
      if (file !== 'environ') throw new Error(`Unexpected proc file: ${file}`);
      if (proc.environ instanceof Error) throw proc.environ;
      return proc.environ;
    },
    ps: async () => {
      throw new Error('Linux must not use ps');
    },
    kill: (pid, signal) => {
      signals.push([pid, signal]);
      procs.delete(pid);
    },
    wait: async () => {},
  };
  return { system, signals };
}

describe('subagent host markers', () => {
  it('provides a distinct UUID v4 as both the spawn environment value and census entry', () => {
    const first = createSubagentHostMarker();
    expect(SUBAGENT_HOST_MARKER_ENV).toBe('PI_SUBAGENT_HOST');
    expect(first.value).toMatch(
      /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/,
    );
    expect(first.entry).toBe(`PI_SUBAGENT_HOST=${first.value}`);
    expect(createSubagentHostMarker().entry).not.toBe(first.entry);
  });

  it('refuses to sweep an entry that was not generated as a host marker', async () => {
    const { system, signals } = linux(
      new Map([[101, { environ: 'NOTE=x\0' }]]),
    );
    const result = await sweepSubagentHostMarker('NOTE=x', system);
    expect(result.killed).toEqual([]);
    expect(result.errors).toEqual([
      expect.objectContaining({ operation: 'validate marker' }),
    ]);
    expect(signals).toEqual([]);
  });
});

describe('Linux marker sweep', () => {
  it('signals only the same-user process with the exact NUL-separated entry', async () => {
    const { system, signals } = linux(
      new Map([
        [100, { environ: `${entry}\0` }], // the sweep process itself
        [101, { environ: `NOTE=x\0${entry}\0END=y\0` }],
        [102, { environ: `${other}\0` }],
        [103, { environ: 'NOTE=y\0' }],
        [104, { environ: `NOTE=x ${entry}\0` }],
        [105, { environ: 'NOTE=x\0', argv: entry }],
        [106, { environ: `${entry}\0`, uid: 11 }],
        [107, { environ: `${entry}-suffix\0` }],
        [108, { environ: `${entry}\0${other}\0` }],
      ]),
    );
    expect(await sweepSubagentHostMarker(entry, system)).toEqual({
      killed: [101],
      unverified: [108],
      errors: [],
    });
    expect(signals).toEqual([[101, 'SIGTERM']]);
  });

  it('reports unreadable same-user environments as unverified, not cleaned', async () => {
    const procs = new Map<number, Proc>([
      [101, { environ: errno('EACCES') }],
      [102, { environ: errno('EPERM'), uid: 11 }],
      [103, { environ: errno('ENOENT') }],
      [104, { environ: errno('ENOENT') }],
    ]);
    const { system, signals } = linux(procs);
    const read = system.readProcFile;
    system.readProcFile = (pid, file) => {
      if (pid === 104 && file === 'environ') procs.delete(pid);
      return read(pid, file);
    };
    expect(await sweepSubagentHostMarker(entry, system)).toEqual({
      killed: [],
      unverified: [101, 103],
      errors: [],
    });
    expect(signals).toEqual([]);
  });

  it('skips a PID replaced during the initial marker read', async () => {
    const procs = new Map([[101, { environ: `${entry}\0`, start: '8675309' }]]);
    const { system, signals } = linux(procs);
    const read = system.readProcFile;
    system.readProcFile = (pid, file) => {
      const snapshot = read(pid, file);
      if (file === 'environ')
        procs.set(pid, { environ: `${other}\0`, start: '8675310' });
      return snapshot;
    };
    expect(await sweepSubagentHostMarker(entry, system)).toEqual({
      killed: [],
      unverified: [101],
      errors: [],
    });
    expect(signals).toEqual([]);
  });

  it('does not escalate if the same PID dropped its marker or became unreadable after TERM', async () => {
    const procs = new Map<number, Proc>([
      [101, { environ: `${entry}\0` }],
      [102, { environ: `${entry}\0` }],
    ]);
    const { system, signals } = linux(procs);
    system.kill = (pid, signal) => {
      signals.push([pid, signal]);
      procs.set(pid, { environ: pid === 101 ? `${other}\0` : errno('EACCES') });
    };
    expect(await sweepSubagentHostMarker(entry, system)).toEqual({
      killed: [],
      unverified: [101, 102],
      errors: [],
    });
    expect(signals).toEqual([
      [101, 'SIGTERM'],
      [102, 'SIGTERM'],
    ]);
  });

  it('does not send KILL to a reused PID after TERM', async () => {
    const procs = new Map([[101, { environ: `${entry}\0`, start: '8675309' }]]);
    const { system, signals } = linux(procs);
    const read = system.readProcFile;
    system.kill = (pid, signal) => {
      signals.push([pid, signal]);
    };
    system.readProcFile = (pid, file) => {
      const snapshot = read(pid, file);
      if (file === 'environ' && signals.length === 1) {
        procs.set(pid, { environ: `${other}\0`, start: '8675310' });
      }
      return snapshot;
    };
    expect(await sweepSubagentHostMarker(entry, system)).toEqual({
      killed: [101],
      unverified: [],
      errors: [],
    });
    expect(signals).toEqual([[101, 'SIGTERM']]);
  });

  it('waits before escalating then finds a process spawned during the sweep', async () => {
    const procs = new Map<number, Proc>([[101, { environ: `${entry}\0` }]]);
    const { system, signals } = linux(procs);
    const kill = system.kill;
    system.kill = (pid, signal) => {
      if (pid === 101 && signal === 'SIGTERM') signals.push([pid, signal]);
      else kill(pid, signal);
    };
    let spawned = false;
    system.wait = async (ms) => {
      expect(ms).toBeGreaterThan(0);
      if (spawned) return;
      expect(signals).toEqual([[101, 'SIGTERM']]);
      procs.set(102, { environ: `${entry}\0` });
      spawned = true;
    };
    expect(await sweepSubagentHostMarker(entry, system)).toEqual({
      killed: [101, 102],
      unverified: [],
      errors: [],
    });
    expect(signals).toEqual([
      [101, 'SIGTERM'],
      [101, 'SIGKILL'],
      [102, 'SIGTERM'],
    ]);
  });

  it('bounds convergence and reports the remaining candidate rather than claiming cleanup', async () => {
    const procs = new Map<number, Proc>([[101, { environ: `${entry}\0` }]]);
    const { system, signals } = linux(procs);
    const kill = system.kill;
    system.kill = (pid, signal) => {
      if (signals.length > 20)
        throw new Error('Sweep exceeded the test ceiling');
      kill(pid, signal);
      procs.set(pid + 1, { environ: `${entry}\0` });
    };
    const result = await sweepSubagentHostMarker(entry, system);
    expect(result.killed.length).toBeGreaterThan(1);
    expect(result.killed.length).toBeLessThan(20);
    expect(result.unverified).toEqual([...procs.keys()]);
    expect(result.errors).toEqual([
      expect.objectContaining({ operation: 'converge' }),
    ]);
  });

  it('does not count a SIGKILL that has not resulted in observed exit', async () => {
    const { system, signals } = linux(
      new Map([[101, { environ: `${entry}\0` }]]),
    );
    system.kill = (pid, signal) => {
      signals.push([pid, signal]);
    };
    const result = await sweepSubagentHostMarker(entry, system);
    expect(result.killed).toEqual([]);
    expect(result.unverified).toEqual([101]);
    expect(result.errors).toEqual([
      expect.objectContaining({ pid: 101, operation: 'confirm exit' }),
    ]);
    expect(signals).toEqual([
      [101, 'SIGTERM'],
      [101, 'SIGKILL'],
    ]);
  });

  it('reports unavailable process enumeration, not a successful empty census', async () => {
    const { system } = linux(new Map());
    system.listProcEntries = () => {
      throw errno('EACCES');
    };
    expect(await sweepSubagentHostMarker(entry, system)).toEqual({
      killed: [],
      unverified: [],
      errors: [{ operation: 'list /proc', message: 'EACCES' }],
    });
  });
});

describe('macOS marker sweep', () => {
  it('only reports ambiguous ps candidates, including identical renderings of distinct environments', async () => {
    const { system, signals } = linux(new Map());
    system.platform = 'darwin';
    system.listProcEntries = () => {
      throw new Error('Unexpected Linux census');
    };
    system.ps = async (uid) => {
      expect(uid).toBe(10);
      // PID 101: NOTE=x and the host entry. PID 102: one NOTE containing marker text.
      // ps cannot show which is which. PID 103 has the marker text only in argv.
      return ` 101 node worker NOTE=x ${entry}\n 102 node worker NOTE=x ${entry}\n 103 node worker ${entry} NOTE=x\n 104 node worker ${other}\n 100 node supervisor ${entry}\n`;
    };
    expect(await sweepSubagentHostMarker(entry, system)).toEqual({
      killed: [],
      unverified: [101, 102, 103],
      errors: [],
    });
    expect(signals).toEqual([]);
  });

  it('reports a failed ps invocation as an enumeration error', async () => {
    const { system, signals } = linux(new Map());
    system.platform = 'darwin';
    system.ps = async () => {
      throw errno('ETIMEDOUT');
    };
    const result = await sweepSubagentHostMarker(entry, system);
    expect(result.killed).toEqual([]);
    expect(result.errors).toEqual([
      expect.objectContaining({ operation: 'ps', message: 'ETIMEDOUT' }),
    ]);
    expect(signals).toEqual([]);
  });
});

it('does not enumerate or signal on Windows', async () => {
  const { system, signals } = linux(new Map());
  system.platform = 'win32';
  system.uid = undefined;
  system.listProcEntries = () => {
    throw new Error('Unexpected process enumeration');
  };
  expect(await sweepSubagentHostMarker('not used', system)).toEqual({
    killed: [],
    unverified: [],
    errors: [],
  });
  expect(signals).toEqual([]);
});
