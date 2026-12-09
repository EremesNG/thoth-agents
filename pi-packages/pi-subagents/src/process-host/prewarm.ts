import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { resolveSubagentsHistoryHome } from '../history.js';
import {
  PROCESS_HOST_BUILD_ID,
  ProcessHostBuildMismatch,
} from './build-identity.js';
import { launchProcessHost, type ProcessHost } from './client.js';
import { PROCESS_HOST_SCOPE, type Ready } from './protocol.js';

export const PROCESS_HOST_READY_TIMEOUT_MS = 30_000;

type LaunchSpec = { cwd: string; env: NodeJS.ProcessEnv };
type Slot = {
  spec: LaunchSpec;
  launch: Promise<ProcessHost>;
  ready: Promise<Ready | undefined>;
  host?: ProcessHost;
  closing?: Promise<void>;
};

export function processHostEnvironment(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    PI_SUBAGENTS_HISTORY_HOME: path.resolve(resolveSubagentsHistoryHome()),
  };
}

async function waitForReady(host: ProcessHost): Promise<Ready> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      host.ready,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('Prewarm timed out')),
          PROCESS_HOST_READY_TIMEOUT_MS,
        );
        timer.unref();
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export class ProcessHostPool {
  private owner?: symbol;
  private desired?: LaunchSpec;
  private idle?: Slot;
  private buildMismatch?: Promise<ProcessHostBuildMismatch>;

  constructor(private readonly launch = launchProcessHost) {}

  getBuildMismatch(owner: symbol) {
    if (this.owner === owner) return this.buildMismatch;
  }

  rejectBuild(owner: symbol, error: ProcessHostBuildMismatch) {
    if (this.owner !== owner) return;
    // The artifact path is the same for warm and cold launches. Do not
    // recycle it after a mismatch, and finish retirement before fallback.
    this.buildMismatch ??= Promise.resolve(
      this.idle && this.retire(this.idle),
    ).then(() => error);
    return this.buildMismatch;
  }

  async prepare(owner: symbol, cwd?: string, env?: NodeJS.ProcessEnv) {
    // A child loading the extension in full-resource mode is not a Pi root.
    if (Reflect.get(globalThis, PROCESS_HOST_SCOPE)) return;
    if (this.owner && this.owner !== owner) return;
    this.owner = owner;
    this.desired =
      cwd === undefined
        ? undefined
        : {
            cwd: path.resolve(cwd),
            env: env ? { ...env } : processHostEnvironment(),
          };
    return this.fill();
  }

  take(owner: symbol, cwd: string, env = processHostEnvironment()) {
    if (this.owner !== owner || !this.desired || this.buildMismatch) return;
    const slot = this.idle;
    const spec = { cwd: path.resolve(cwd), env };
    if (!isDeepStrictEqual(env, this.desired.env))
      this.desired = { ...this.desired, env: { ...env } };
    if (!slot) {
      void this.fill();
      return;
    }
    if (slot.closing) return;
    // Match the cold launch inputs: SDK imports happen before run's chdir,
    // but model/settings/resource discovery and trust still run per attempt.
    if (!isDeepStrictEqual(slot.spec, spec)) {
      void this.retire(slot).then(() => this.fill());
      return;
    }
    // A pending launch stays idle until ready; callers do not queue behind it.
    if (!slot.host?.available) return;
    slot.host.setKeepAlive(true);
    // Remove the lease before launching its replacement. Other attempts can
    // only take a different host, and only after it reaches ready.
    this.idle = undefined;
    void this.fill();
    return slot.host;
  }

  async dispose(owner: symbol) {
    if (this.owner !== owner) return;
    this.owner = undefined;
    this.desired = undefined;
    this.buildMismatch = undefined;
    if (this.idle) await this.retire(this.idle);
  }

  private async fill(): Promise<Ready | undefined> {
    if (this.buildMismatch) return;
    const spec = this.desired;
    if (this.idle) {
      if (!this.idle.closing && isDeepStrictEqual(this.idle.spec, spec))
        return this.idle.ready;
      await this.retire(this.idle);
      if (this.desired !== spec || this.buildMismatch) return;
    }
    if (!spec) return;
    // A competing fill can have acquired the slot while retirement completed.
    if (this.idle) return this.idle.ready;
    const launch = Promise.resolve().then(() =>
      this.launch(spec.cwd, { env: spec.env }),
    );
    const slot: Slot = {
      spec,
      launch,
      ready: launch
        .then(async (host) => {
          const ready = await waitForReady(host);
          if (slot.closing) return;
          if (!host.available) {
            await this.retire(slot);
            return;
          }
          host.setKeepAlive(false);
          slot.host = host;
          void host.unavailable.then(() => {
            if (this.idle === slot && !slot.closing)
              return this.retire(slot).then(() => this.fill());
          });
          return ready;
        })
        .catch(async (error) => {
          if (
            error instanceof ProcessHostBuildMismatch &&
            this.idle === slot &&
            !slot.closing &&
            this.owner
          )
            await this.rejectBuild(this.owner, error);
          else await this.retire(slot);
          // Ordinary startup failures still allow a later cold launch.
          return undefined;
        }),
    };
    this.idle = slot;
    return slot.ready;
  }

  private retire(slot: Slot) {
    slot.closing ??= slot.launch
      .then(
        async (host) => {
          const cleanup = await host.close();
          if (cleanup && (cleanup.unverifiedCount || cleanup.errors.length))
            console.error('[pi-subagents] Idle process host cleanup:', cleanup);
        },
        () => {},
      )
      .catch((error) => {
        console.error(
          '[pi-subagents] Idle process host cleanup failed:',
          error,
        );
      })
      .finally(() => {
        if (this.idle === slot) this.idle = undefined;
      });
    return slot.closing;
  }
}

const POOL_KEY = Symbol.for(
  `pi.subagents.processHostPool.${PROCESS_HOST_BUILD_ID}`,
);
const shared = globalThis as typeof globalThis & {
  [POOL_KEY]?: ProcessHostPool;
};
shared[POOL_KEY] ??= new ProcessHostPool();
export const processHostPool = shared[POOL_KEY];
