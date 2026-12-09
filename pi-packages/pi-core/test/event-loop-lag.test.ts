import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createEventLoopLagMonitor,
  installEventLoopLagMonitor,
  measureLagSpan,
} from '../src/event-loop-lag.js';

const KEY = Symbol.for('@thoth-agents/pi-core/event-loop-lag/v1');
const globals = globalThis as unknown as Record<symbol, unknown>;

afterEach(() => {
  (globals[KEY] as { stop?: () => void } | undefined)?.stop?.();
  delete globals[KEY];
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.resetModules();
});

function harness(overrides: Record<string, unknown> = {}) {
  let clock = 1000;
  const lines: Record<string, unknown>[] = [];
  const timers: Array<() => void> = [];
  const monitor = createEventLoopLagMonitor({
    thresholdMs: 200,
    intervalMs: 50,
    now: () => clock,
    wallNow: () => Date.parse('2026-01-01T00:00:00.000Z') + clock,
    write: (line: string) => {
      lines.push(JSON.parse(line));
    },
    setInterval: (cb: () => void) => {
      timers.push(cb);
      return { unref() {}, id: timers.length };
    },
    clearInterval: () => {},
    ...overrides,
  });
  return {
    monitor,
    lines,
    timers,
    advance: (ms: number) => {
      clock += ms;
    },
    tick: () => timers[0]?.(),
  };
}

describe('event loop lag monitor', () => {
  it('is disabled by default: no timer, no writes, spans pass through', () => {
    delete process.env.PI_LAG_DEBUG;
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
    expect(installEventLoopLagMonitor()).toBeUndefined();
    expect(measureLagSpan('x', () => 42)).toBe(42);
    expect(setIntervalSpy).not.toHaveBeenCalled();
    expect(globals[KEY]).toBeUndefined();
    setIntervalSpy.mockRestore();
  });

  it('writes a stall line with overlapping spans', () => {
    const h = harness();
    h.monitor.start();
    h.advance(50);
    h.tick();
    expect(h.lines).toHaveLength(0);
    // 400ms blocked: a 120ms span inside, then tick sees drift.
    h.monitor.measure('history.serialize', () => h.advance(120), { bytes: 9 });
    h.advance(280);
    h.tick();
    expect(h.lines).toHaveLength(1);
    const line = h.lines[0] as {
      event: string;
      stallMs: number;
      pid: number;
      ts: string;
      spans: Array<{ name: string; ms: number; detail?: unknown }>;
    };
    expect(line.event).toBe('stall');
    expect(line.stallMs).toBe(400);
    expect(line.pid).toBe(process.pid);
    expect(line.ts).toMatch(/^2026-01-01T/);
    expect(line.spans.map((s) => s.name)).toEqual(['history.serialize']);
    expect(line.spans[0]).toMatchObject({ ms: 120, detail: { bytes: 9 } });
  });

  it('logs a single long span even without a stall', () => {
    const h = harness();
    h.monitor.start();
    h.monitor.measure('sqlite.upsert', () => h.advance(250));
    expect(h.lines).toHaveLength(1);
    expect(h.lines[0]).toMatchObject({ event: 'slow-span' });
    expect((h.lines[0].spans as Array<{ name: string }>)[0].name).toBe(
      'sqlite.upsert',
    );
  });

  it('installs a single monitor across repeated installs', () => {
    vi.useFakeTimers();
    const a = installEventLoopLagMonitor({ enabled: true, write: () => {} });
    const b = installEventLoopLagMonitor({ enabled: true, write: () => {} });
    expect(a).toBeDefined();
    expect(b).toBe(a);
    expect(vi.getTimerCount()).toBe(1);
    expect(globals[KEY]).toBe(a);
  });

  it('returns values and rethrows while still recording the span', () => {
    const h = harness();
    h.monitor.start();
    expect(h.monitor.measure('ok', () => 'v')).toBe('v');
    expect(() =>
      h.monitor.measure('boom', () => {
        h.advance(300);
        throw new Error('nope');
      }),
    ).toThrow('nope');
    expect(h.lines).toHaveLength(1);
  });

  it('bounds the ring buffer', () => {
    const h = harness({ maxSpans: 5 });
    h.monitor.start();
    for (let i = 0; i < 20; i++) h.monitor.measure(`s${i}`, () => {});
    expect(h.monitor.spanCount()).toBe(5);
  });

  it('enables from PI_LAG_DEBUG and measureLagSpan records through the global monitor', async () => {
    vi.stubEnv('PI_LAG_DEBUG', '1');
    vi.stubEnv('PI_LAG_DEBUG_THRESHOLD_MS', '5');
    vi.useFakeTimers();
    const mod = await import('../src/event-loop-lag.js');
    expect(mod.measureLagSpan('a', () => 7)).toBe(7);
    expect(globals[KEY]).toBeDefined();
    expect(vi.getTimerCount()).toBe(1);
    expect((globals[KEY] as { thresholdMs: number }).thresholdMs).toBe(5);
  });
});
