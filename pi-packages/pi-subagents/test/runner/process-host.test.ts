import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { launchProcessHost } from '../../src/process-host/client.js';
import type { HostEvent } from '../../src/process-host/protocol.js';

it('streams a real SDK session across a process boundary and returns the parent answer', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'pi-process-host-test-'));
  try {
    const host = await launchProcessHost(cwd, {
      env: { ...process.env, PI_CODING_AGENT_DIR: cwd },
      ask: async (message): Promise<string> => {
        await host.steer('steered');
        return `parent heard: ${message}`;
      },
    });
    try {
      const ready = await host.ready;
      expect(ready.pid).not.toBe(process.pid);
      const events: HostEvent[] = [];
      host.events.on('event', (event: HostEvent) => events.push(event));
      const result = await host.start({
        cwd,
        agent: { name: 'explorer', instructions: 'Fixture explorer' },
        model: { provider: 'process-spike', id: 'fixture' },
        tools: ['spike_busy', 'ask_orchestrator'],
        extensions: [],
        prompt: 'Probe the host',
        busyMs: 15,
      });
      expect(result.text).toBe('parent heard: fixture question (steered)');
      expect(result.usage?.output).toBeGreaterThan(0);
      expect(result.runtime_metrics.contextWindow).toBeGreaterThan(0);
      expect(events).toContainEqual(expect.objectContaining({ kind: 'text' }));
      expect(events.filter((event) => event.kind === 'tool')).toEqual([
        expect.objectContaining({ phase: 'start', name: 'spike_busy' }),
        expect.objectContaining({
          phase: 'end',
          name: 'spike_busy',
          isError: false,
        }),
        expect.objectContaining({ phase: 'start', name: 'ask_orchestrator' }),
        expect.objectContaining({
          phase: 'end',
          name: 'ask_orchestrator',
          isError: false,
        }),
      ]);
      expect(events).toContainEqual(
        expect.objectContaining({ kind: 'settled' }),
      );
    } finally {
      await host.close();
    }
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}, 45_000);

it('acknowledges cooperative abort while a child provider is streaming', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'pi-process-host-abort-'));
  try {
    const host = await launchProcessHost(cwd, {
      env: { ...process.env, PI_CODING_AGENT_DIR: cwd },
    });
    try {
      await host.ready;
      const settled = host.start({
        cwd,
        agent: { name: 'explorer', instructions: 'Fixture explorer' },
        model: { provider: 'process-spike', id: 'fixture' },
        tools: ['read'],
        extensions: [],
        prompt: 'wait-for-abort',
      });
      let abortAck: Promise<void> | undefined;
      host.events.on('event', (event) => {
        if (event.kind !== 'assistant-start' || abortAck) return;
        abortAck = host.abort();
        void abortAck.catch(() => {});
      });
      await expect(settled).rejects.toThrow('Process host run aborted');
      await expect(abortAck).resolves.toBeUndefined();
    } finally {
      await host.close();
    }
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}, 45_000);
