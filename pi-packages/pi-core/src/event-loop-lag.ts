import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Opt-in event-loop stall diagnostics (`PI_LAG_DEBUG=1`).
 *
 * One monitor per process, shared through a versioned globalThis slot so every
 * package/copy that imports this module attributes spans to the same stall
 * detector. Disabled: no timer, no I/O, `measureLagSpan` just calls `fn`.
 */

const REGISTRY_KEY = Symbol.for('@thoth-agents/pi-core/event-loop-lag/v1');

export type LagDetail = Record<string, number | string | boolean>;

export interface LagSpanRecord {
  name: string;
  /** Monotonic start (ms). */
  start: number;
  ms: number;
  detail?: LagDetail;
}

export interface EventLoopLagMonitor {
  version: 1;
  thresholdMs: number;
  start(): void;
  stop(): void;
  measure<T>(name: string, fn: () => T, detail?: LagDetailInput): T;
  spanCount(): number;
}

export type LagDetailInput = LagDetail | ((result?: any) => LagDetail);

export interface EventLoopLagMonitorOptions {
  thresholdMs?: number;
  intervalMs?: number;
  maxSpans?: number;
  /** Spans older than this are pruned (ms). */
  retainMs?: number;
  /** Non-overlapping spans at least this long are included for context. */
  contextMinMs?: number;
  contextWindowMs?: number;
  now?: () => number;
  wallNow?: () => number;
  write?: (line: string) => void;
  setInterval?: (cb: () => void, ms: number) => { unref?: () => void };
  clearInterval?: (handle: unknown) => void;
}

const DEFAULT_THRESHOLD_MS = 200;
const DEFAULT_LOG_BYTES_CAP = 5 * 1024 * 1024;

export function defaultLagLogPath(): string {
  return (
    process.env.PI_LAG_DEBUG_FILE ||
    path.join(
      os.homedir(),
      '.pi',
      'agent',
      'diagnostics',
      'event-loop-lag.jsonl',
    )
  );
}

/** Async, error-swallowing appender with rotate-on-size (keeps one `.1`). */
export function createLagFileWriter(
  file: string = defaultLagLogPath(),
  capBytes: number = DEFAULT_LOG_BYTES_CAP,
): (line: string) => void {
  let chain: Promise<void> = Promise.resolve();
  let dirReady = false;
  return (line) => {
    chain = chain
      .then(async () => {
        if (!dirReady) {
          await fsp.mkdir(path.dirname(file), { recursive: true });
          dirReady = true;
        }
        try {
          const stat = await fsp.stat(file);
          if (stat.size > capBytes) await fsp.rename(file, `${file}.1`);
        } catch {
          // missing file or rotate race: append recreates it
        }
        await fsp.appendFile(file, `${line}\n`);
      })
      .catch(() => {});
  };
}

export function createEventLoopLagMonitor(
  options: EventLoopLagMonitorOptions = {},
): EventLoopLagMonitor {
  const thresholdMs = options.thresholdMs ?? DEFAULT_THRESHOLD_MS;
  const intervalMs = options.intervalMs ?? 50;
  const maxSpans = options.maxSpans ?? 200;
  const retainMs = options.retainMs ?? 10_000;
  const contextMinMs = options.contextMinMs ?? 20;
  const contextWindowMs = options.contextWindowMs ?? 5_000;
  const now = options.now ?? (() => performance.now());
  const wallNow = options.wallNow ?? (() => Date.now());
  const write = options.write ?? createLagFileWriter();
  const setIv =
    options.setInterval ??
    ((cb: () => void, ms: number) => setInterval(cb, ms));
  const clearIv =
    options.clearInterval ??
    ((h: unknown) => clearInterval(h as NodeJS.Timeout));

  const spans: LagSpanRecord[] = [];
  let handle: { unref?: () => void } | undefined;
  let lastTick = 0;

  const emit = (
    event: string,
    extra: Record<string, unknown>,
    list: LagSpanRecord[],
    at: number,
  ) => {
    try {
      write(
        JSON.stringify({
          ts: new Date(wallNow()).toISOString(),
          event,
          pid: process.pid,
          ...extra,
          spans: list.map((s) => ({
            name: s.name,
            agoMs: Math.round(at - s.start),
            ms: Math.round(s.ms * 10) / 10,
            ...(s.detail ? { detail: s.detail } : {}),
          })),
        }),
      );
    } catch {
      // diagnostics must never affect the host
    }
  };

  const record = (span: LagSpanRecord) => {
    spans.push(span);
    const cutoff = span.start + span.ms - retainMs;
    while (
      spans.length > maxSpans ||
      (spans.length > 0 && spans[0].start < cutoff)
    )
      spans.shift();
    if (span.ms >= thresholdMs) emit('slow-span', {}, [span], now());
  };

  const tick = () => {
    const t = now();
    const drift = t - lastTick - intervalMs;
    const windowStart = lastTick;
    lastTick = t;
    if (drift < thresholdMs) return;
    const relevant = spans.filter(
      (s) =>
        s.start + s.ms > windowStart ||
        (s.ms >= contextMinMs && s.start >= t - contextWindowMs),
    );
    emit(
      'stall',
      { stallMs: Math.round(drift + intervalMs), thresholdMs },
      relevant,
      t,
    );
  };

  return {
    version: 1,
    thresholdMs,
    start() {
      if (handle) return;
      lastTick = now();
      handle = setIv(tick, intervalMs);
      handle.unref?.();
    },
    stop() {
      if (!handle) return;
      clearIv(handle);
      handle = undefined;
    },
    measure<T>(name: string, fn: () => T, detail?: LagDetailInput): T {
      const start = now();
      const finish = (result?: T) => {
        let d: LagDetail | undefined;
        try {
          d = typeof detail === 'function' ? detail(result) : detail;
        } catch {
          d = undefined;
        }
        record({ name, start, ms: now() - start, detail: d });
      };
      let result: T | undefined;
      try {
        result = fn();
        return result;
      } finally {
        finish(result);
      }
    },
    spanCount: () => spans.length,
  };
}

const slot = globalThis as unknown as Record<symbol, unknown>;

function isMonitor(value: unknown): value is EventLoopLagMonitor {
  const m = value as Partial<EventLoopLagMonitor> | null;
  return (
    !!m &&
    typeof m === 'object' &&
    m.version === 1 &&
    typeof m.measure === 'function'
  );
}

function envEnabled(): boolean {
  const v = process.env.PI_LAG_DEBUG;
  return v === '1' || v === 'true';
}

function envThreshold(): number | undefined {
  const n = Number(process.env.PI_LAG_DEBUG_THRESHOLD_MS);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/**
 * Installs (once per process) and starts the shared monitor when enabled via
 * `PI_LAG_DEBUG` (or `options.enabled`). Returns undefined when disabled or when
 * the slot holds something incompatible.
 */
export function installEventLoopLagMonitor(
  options: EventLoopLagMonitorOptions & { enabled?: boolean } = {},
): EventLoopLagMonitor | undefined {
  const existing = slot[REGISTRY_KEY];
  if (existing !== undefined) return isMonitor(existing) ? existing : undefined;
  if (!(options.enabled ?? envEnabled())) return undefined;
  const { enabled: _enabled, ...rest } = options;
  const monitor = createEventLoopLagMonitor({
    thresholdMs: envThreshold(),
    ...rest,
  });
  slot[REGISTRY_KEY] = monitor;
  monitor.start();
  return monitor;
}

let envChecked = false;

/**
 * Times `fn` when lag diagnostics are enabled; otherwise just calls it.
 * `detail` must contain only counts/sizes/flags, never content or secrets; a
 * thunk is evaluated only when enabled.
 */
export function measureLagSpan<T>(
  name: string,
  fn: () => T,
  detail?: LagDetailInput,
): T {
  let monitor = slot[REGISTRY_KEY];
  if (monitor === undefined) {
    if (envChecked) return fn();
    envChecked = true;
    monitor = installEventLoopLagMonitor();
    if (monitor === undefined) return fn();
  }
  return isMonitor(monitor) ? monitor.measure(name, fn, detail) : fn();
}
