import { fork } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import {
  createSubagentHostMarker,
  sweepSubagentHostMarker,
} from '../src/index.js';

const fixture = fileURLToPath(
  new URL('./fixtures/process-marker-tree.mjs', import.meta.url),
);

function launchDetachedGrandchild(options: { value?: string; argv?: string }) {
  const launcher = fork(fixture, [], {
    execArgv: [],
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  const ready = once(launcher, 'message', {
    signal: AbortSignal.timeout(4_000),
  }).then(([message]) => {
    expect(message.pid).toBeGreaterThan(0);
    return Number(message.pid);
  });
  launcher.send(options);
  return {
    launcher,
    ready,
    async dispose() {
      if (launcher.connected) launcher.disconnect();
      if (launcher.exitCode !== null || launcher.signalCode !== null) return;
      try {
        await once(launcher, 'exit', { signal: AbortSignal.timeout(2_000) });
      } catch (error) {
        launcher.kill('SIGKILL');
        await once(launcher, 'exit', { signal: AbortSignal.timeout(2_000) });
        throw error;
      }
    },
  };
}

it.skipIf(process.platform !== 'linux' && process.platform !== 'darwin')(
  'sweeps a setsid grandchild on Linux or only reports it on macOS, without signaling an unmarked grandchild',
  async () => {
    const marker = createSubagentHostMarker();
    const marked = launchDetachedGrandchild({ value: marker.value });
    // Linux must ignore even a real argv hit when the environment is unmarked.
    const unrelated = launchDetachedGrandchild({
      argv: process.platform === 'linux' ? marker.entry : undefined,
    });
    try {
      const [markedPid, unrelatedPid] = await Promise.all([
        marked.ready,
        unrelated.ready,
      ]);
      if (process.platform === 'linux') {
        const [[exit], result] = await Promise.all([
          once(marked.launcher, 'message', {
            signal: AbortSignal.timeout(4_000),
          }),
          sweepSubagentHostMarker(marker.entry),
        ]);
        expect(exit).toEqual({ signal: 'SIGKILL' });
        expect(result.errors).toEqual([]);
        expect(result.killed).toEqual([markedPid]);
        expect(result.unverified).not.toContain(markedPid);
      } else {
        const result = await sweepSubagentHostMarker(marker.entry);
        expect(result.errors).toEqual([]);
        expect(result.killed).toEqual([]);
        expect(result.unverified).toEqual([markedPid]);
        expect(process.kill(markedPid, 0)).toBe(true);
      }
      expect(process.kill(unrelatedPid, 0)).toBe(true);
    } finally {
      await Promise.all([marked.dispose(), unrelated.dispose()]);
    }
  },
  10_000,
);
