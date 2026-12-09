import { EventEmitter } from 'node:events';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { PROCESS_HOST_BUILD_ID } from '../../src/process-host/build-identity.js';
import type {
  launchProcessHost,
  ProcessHost,
} from '../../src/process-host/client.js';
import { ProcessHostPool } from '../../src/process-host/prewarm.js';
import {
  PROCESS_HOST_SCOPE,
  type Ready,
} from '../../src/process-host/protocol.js';

function fixture() {
  const hosts: (ProcessHost & { die: () => void })[] = [];
  async function createHost() {
    let die!: () => void;
    let healthy = true;
    const unavailable = new Promise<void>((resolve) => {
      die = () => {
        healthy = false;
        resolve();
      };
    });
    const host: ProcessHost & { die: () => void } = {
      ready: Promise.resolve<Ready>({
        type: 'ready',
        pid: hosts.length + 1,
        buildId: PROCESS_HOST_BUILD_ID,
      }),
      get available() {
        return healthy;
      },
      unavailable,
      setKeepAlive: vi.fn<ProcessHost['setKeepAlive']>(),
      die,
      close: vi.fn(async () => {
        die();
        return undefined;
      }),
      events: new EventEmitter(),
      start: vi.fn(),
      run: vi.fn(),
      steer: vi.fn(),
      abort: vi.fn(),
    };
    hosts.push(host);
    return host;
  }
  const launch = vi.fn<typeof launchProcessHost>(createHost);
  const pool = new ProcessHostPool(launch);
  return {
    createHost,
    hosts,
    launch,
    pool,
    owner: Symbol('session'),
    cwd: process.cwd(),
  };
}

it('hands the ready host to only one simultaneous attempt and replenishes the slot', async () => {
  const { hosts, launch, pool, owner, cwd } = fixture();
  try {
    expect(await pool.prepare(owner, cwd)).toMatchObject({ pid: 1 });
    expect(hosts[0]?.setKeepAlive).toHaveBeenLastCalledWith(false);
    const first = pool.take(owner, cwd);
    expect(first?.setKeepAlive).toHaveBeenLastCalledWith(true);
    const second = pool.take(owner, cwd);
    expect(second).toBeUndefined();
    expect(await first?.ready).toMatchObject({ pid: 1 });
    expect(await pool.prepare(owner, cwd)).toMatchObject({ pid: 2 });
    expect(launch).toHaveBeenCalledTimes(2);
    await first?.close();
  } finally {
    await pool.dispose(owner);
  }
});

it.each([
  'cwd',
  'env',
] as const)('rejects a host with stale %s and closes it before replenishing', async (changed) => {
  const { hosts, launch, pool, owner, cwd } = fixture();
  const originalEnv = { PI_CODING_AGENT_DIR: 'first' };
  const nextEnv =
    changed === 'env' ? { PI_CODING_AGENT_DIR: 'second' } : originalEnv;
  try {
    await pool.prepare(owner, cwd, originalEnv);
    expect(
      pool.take(owner, changed === 'cwd' ? path.dirname(cwd) : cwd, nextEnv),
    ).toBeUndefined();
    expect(await pool.prepare(owner, cwd, nextEnv)).toMatchObject({ pid: 2 });
    expect(hosts[0]?.available).toBe(false);
    expect(launch).toHaveBeenLastCalledWith(cwd, { env: nextEnv });
  } finally {
    await pool.dispose(owner);
  }
});

it('does not prewarm inside a child that loaded the extension', async () => {
  const { launch, pool, owner, cwd } = fixture();
  try {
    Reflect.set(globalThis, PROCESS_HOST_SCOPE, true);
    await pool.prepare(owner, cwd);
    expect(pool.take(owner, cwd)).toBeUndefined();
    expect(launch).not.toHaveBeenCalled();
  } finally {
    Reflect.deleteProperty(globalThis, PROCESS_HOST_SCOPE);
    await pool.dispose(owner);
  }
});

it('keeps a failed launch out of circulation and can replenish afterward', async () => {
  const { launch, pool, owner, cwd } = fixture();
  launch.mockRejectedValueOnce(new Error('fixture launch failed'));
  try {
    expect(await pool.prepare(owner, cwd)).toBeUndefined();
    expect(pool.take(owner, cwd)).toBeUndefined();
    expect(await pool.prepare(owner, cwd)).toMatchObject({ pid: 1 });
    expect(launch).toHaveBeenCalledTimes(2);
  } finally {
    await pool.dispose(owner);
  }
});

it('replaces a host that dies in the turn that delivered ready', async () => {
  const { createHost, launch, pool, owner, cwd } = fixture();
  launch.mockImplementationOnce(async () => {
    const host = await createHost();
    host.die();
    return host;
  });
  try {
    expect(await pool.prepare(owner, cwd)).toBeUndefined();
    expect(pool.take(owner, cwd)).toBeUndefined();
    expect(await pool.prepare(owner, cwd)).toMatchObject({ pid: 2 });
  } finally {
    await pool.dispose(owner);
  }
});

it('discards a dead ready host without handing it to an attempt', async () => {
  const { hosts, pool, owner, cwd } = fixture();
  try {
    await pool.prepare(owner, cwd);
    hosts[0]?.die();
    expect(pool.take(owner, cwd)).toBeUndefined();
    await vi.waitFor(() => expect(hosts).toHaveLength(2));
    expect(await pool.prepare(owner, cwd)).toMatchObject({ pid: 2 });
  } finally {
    await pool.dispose(owner);
  }
});

it('does not resurrect a launch in flight at session disposal or allow a foreign owner to replace it', async () => {
  const { createHost, hosts, launch, pool, owner, cwd } = fixture();
  let finishLaunch!: () => void;
  const launchGate = new Promise<void>((resolve) => {
    finishLaunch = resolve;
  });
  launch.mockImplementationOnce(async () => {
    await launchGate;
    return createHost();
  });
  const starting = pool.prepare(owner, cwd);
  const other = Symbol('other');
  expect(await pool.prepare(other, cwd)).toBeUndefined();
  const closed = pool.dispose(owner);
  const next = pool.prepare(other, cwd);
  expect(launch).toHaveBeenCalledTimes(1);
  finishLaunch();
  await closed;
  expect(hosts[0]?.available).toBe(false);
  expect(await starting).toBeUndefined();
  expect(await next).toMatchObject({ pid: 2 });
  await pool.dispose(other);
});
