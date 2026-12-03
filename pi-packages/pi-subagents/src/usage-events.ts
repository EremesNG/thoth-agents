import type { Usage } from '@earendil-works/pi-ai';
import type { EventBus, UsageRecord } from '@earendil-works/pi-coding-agent';
import {
  onRequest,
  publish,
  SUBAGENTS_USAGE_CHANNEL_V2,
  SUBAGENTS_USAGE_REQUEST,
} from '@thoth-agents/pi-core';
import type { SubagentAssistantAccountingMessage } from './types.js';

/** Session checkpoint totals; the bus payload is defined by pi-core. */
export type SubagentUsageSnapshot = {
  parentSessionId: string;
  totalCost: number;
  /** Distinct child tasks with assistant messages; continuations share a task. */
  runCount: number;
};

function messageIdentity(
  message: SubagentAssistantAccountingMessage,
): string | undefined {
  if (message.id) return `id:${message.id}`;
  // Equal usage alone cannot distinguish a replay from another priced message.
  if (message.timestamp === undefined) return undefined;
  const usage = message.usage;
  return `timestamp:${JSON.stringify([
    message.timestamp,
    usage?.input,
    usage?.output,
    usage?.cacheRead,
    usage?.cacheWrite,
    usage?.totalTokens,
    usage?.cost?.total,
  ])}`;
}

function messageTimestamp(
  message: SubagentAssistantAccountingMessage,
): number | undefined {
  const timestamp =
    typeof message.timestamp === 'string'
      ? Date.parse(message.timestamp)
      : message.timestamp;
  return typeof timestamp === 'number' && Number.isFinite(timestamp)
    ? timestamp
    : undefined;
}

// Keep this persisted discriminator stable; it is not a bus channel.
const usageEntryType = 'thoth:subagent-usage';
const persistIntervalMs = 5_000;
const nativeNotePrefix = 'thoth-subagent:';
const nativeNotePattern = /^thoth-subagent:([^:]+):([^:]+):(.+)$/s;

// The message key consumes the rest of the note; escape separators only in
// the two preceding fields (agent filenames can contain colons on Unix).
function notePart(id: string): string {
  return id.replace(/[%:]/g, (char) => (char === ':' ? '%3A' : '%25'));
}

function parseNotePart(part: string): string {
  return part.replace(/%3A|%25/g, (encoded) => (encoded === '%3A' ? ':' : '%'));
}

type RunUsage = {
  totalCost: number;
  seen: Set<string>;
  throughTimestamp: number | null;
  throughKeys: Set<string>;
  untimedKeys: Set<string>;
  nativeKeys: Set<string>;
  restoredThroughTimestamp: number | null;
};
type ParentUsage = {
  customCost: number;
  nativeCost: number;
  inheritedKeys: Map<string, Set<string>>;
  runs: Map<string, RunUsage>;
  dirty: boolean;
};
type PersistedUsage = SubagentUsageSnapshot & {
  version: 1;
  runs: {
    runId: string;
    totalCost: number;
    throughTimestamp: number | null;
    throughKeys: string[];
    untimedKeys: string[];
    nativeKeys?: string[];
  }[];
};
type UsageEntry = {
  type: string;
  customType?: string;
  data?: unknown;
  kind?: string;
  note?: string;
  usage?: { cost?: { total?: number } };
};

function newRun(): RunUsage {
  return {
    totalCost: 0,
    seen: new Set(),
    throughTimestamp: null,
    throughKeys: new Set(),
    untimedKeys: new Set(),
    nativeKeys: new Set(),
    restoredThroughTimestamp: null,
  };
}

function isFullUsage(
  usage: SubagentAssistantAccountingMessage['usage'],
): usage is Usage {
  if (!usage) return false;
  return (
    (
      ['input', 'output', 'cacheRead', 'cacheWrite', 'totalTokens'] as const
    ).every((key) => isNonNegativeCost(usage[key])) &&
    (['input', 'output', 'cacheRead', 'cacheWrite', 'total'] as const).every(
      (key) => isNonNegativeCost(usage.cost?.[key]),
    )
  );
}

export function isStaleContextError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return (
    message.includes('extension ctx is stale') ||
    message.includes('stale after session replacement or reload')
  );
}

function isNonNegativeCost(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every((key) => typeof key === 'string' && key.length > 0)
  );
}

function isPersistedUsage(
  value: unknown,
  parentSessionId: string,
): value is PersistedUsage {
  if (!value || typeof value !== 'object') return false;
  const data = value as Partial<PersistedUsage>;
  if (
    data.version !== 1 ||
    data.parentSessionId !== parentSessionId ||
    !isNonNegativeCost(data.totalCost) ||
    !Array.isArray(data.runs) ||
    data.runCount !== data.runs.length
  )
    return false;
  const runIds = new Set<string>();
  return data.runs.every((run) => {
    if (
      !run ||
      typeof run.runId !== 'string' ||
      !run.runId ||
      runIds.has(run.runId) ||
      !isNonNegativeCost(run.totalCost) ||
      (run.throughTimestamp !== null &&
        (typeof run.throughTimestamp !== 'number' ||
          !Number.isFinite(run.throughTimestamp))) ||
      !isStringArray(run.throughKeys) ||
      !isStringArray(run.untimedKeys) ||
      (run.nativeKeys !== undefined && !isStringArray(run.nativeKeys))
    )
      return false;
    runIds.add(run.runId);
    return true;
  });
}

export class SubagentUsageEvents {
  private readonly parents = new Map<string, ParentUsage>();
  private activeSessionId: string | undefined;
  private lastPersistedAt = Number.NEGATIVE_INFINITY;
  private persistTimer: ReturnType<typeof setTimeout> | undefined;
  private sessionReady: boolean;
  private staleApi = false;
  private readonly pendingRequests = new Set<string>();
  private readonly offRequest: () => void;

  constructor(
    private readonly events: EventBus,
    private readonly appendEntry?: (customType: string, data: unknown) => void,
    private readonly appendUsage?: (
      parentSessionId: string,
      record: UsageRecord,
    ) => boolean,
  ) {
    this.sessionReady = !appendEntry;
    this.offRequest = onRequest(events, SUBAGENTS_USAGE_REQUEST, {
      onRequest: ({ sessionId }) => {
        if (this.sessionReady) this.publish(sessionId);
        else this.pendingRequests.add(sessionId);
      },
    });
  }

  startSession(
    parentSessionId: string | undefined,
    entries: readonly UsageEntry[],
  ): void {
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = undefined;
    this.lastPersistedAt = Number.NEGATIVE_INFINITY;
    this.staleApi = false;
    this.activeSessionId = parentSessionId;
    if (parentSessionId) {
      if (!this.parents.has(parentSessionId))
        this.restoreParent(parentSessionId, entries);
      this.restoreNativeUsage(parentSessionId, entries);
    }
    this.sessionReady = true;
    if (parentSessionId) this.publish(parentSessionId);
    for (const requestedParent of this.pendingRequests) {
      if (requestedParent !== parentSessionId) this.publish(requestedParent);
    }
    this.pendingRequests.clear();
  }

  flush(): void {
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = undefined;
    const { appendEntry, activeSessionId } = this;
    if (!appendEntry || !activeSessionId) return;
    const parent = this.parents.get(activeSessionId);
    if (!parent?.dirty) return;
    this.withLiveApi(activeSessionId, () => {
      appendEntry(usageEntryType, {
        version: 1,
        parentSessionId: activeSessionId,
        totalCost: parent.customCost,
        runCount: parent.runs.size,
        runs: Array.from(parent.runs, ([runId, run]) => ({
          runId,
          totalCost: run.totalCost,
          throughTimestamp: run.throughTimestamp,
          throughKeys: [...run.throughKeys],
          untimedKeys: [...run.untimedKeys],
          ...(run.nativeKeys.size ? { nativeKeys: [...run.nativeKeys] } : {}),
        })),
      } satisfies PersistedUsage);
      parent.dirty = false;
      this.lastPersistedAt = Date.now();
    });
  }

  recordAssistantMessage(
    parentSessionId: string | undefined,
    runId: string,
    message: SubagentAssistantAccountingMessage,
  ): void {
    if (!parentSessionId) return;
    const parent = this.parentUsage(parentSessionId);
    const previousRun = parent.runs.get(runId);
    const identity = messageIdentity(message);
    const timestamp = messageTimestamp(message);
    const restoredThrough = previousRun?.restoredThroughTimestamp;
    if (
      (identity &&
        (previousRun?.seen.has(identity) ||
          parent.inheritedKeys.get(runId)?.has(identity))) ||
      (timestamp !== undefined &&
        restoredThrough != null &&
        timestamp < restoredThrough)
    )
      return;

    const run = this.runUsage(parent, runId);
    if (identity) run.seen.add(identity);
    const { provider, model, usage } = message;
    if (
      identity &&
      provider &&
      model &&
      isFullUsage(usage) &&
      this.withLiveApi(parentSessionId, () =>
        this.appendUsage?.(parentSessionId, {
          kind: 'subagent',
          provider,
          model,
          usage,
          note: `${nativeNotePrefix}${notePart(parentSessionId)}:${notePart(runId)}:${identity}`,
        }),
      )
    ) {
      run.nativeKeys.add(identity);
      parent.nativeCost += usage.cost.total;
    } else {
      this.recordCustomUsage(
        parent,
        run,
        timestamp,
        identity,
        usage?.cost?.total,
      );
    }
    parent.dirty = true;
    this.publish(parentSessionId);
    this.scheduleFlush(parentSessionId);
  }

  private recordCustomUsage(
    parent: ParentUsage,
    run: RunUsage,
    timestamp: number | undefined,
    identity: string | undefined,
    cost: number | undefined,
  ): void {
    // Preserve the compact legacy timestamp boundary for custom-only messages.
    if (timestamp !== undefined) {
      if (run.throughTimestamp === null || timestamp > run.throughTimestamp) {
        run.throughTimestamp = timestamp;
        run.throughKeys.clear();
      }
      if (identity && timestamp === run.throughTimestamp)
        run.throughKeys.add(identity);
    } else if (identity) {
      run.untimedKeys.add(identity);
    }
    if (isNonNegativeCost(cost)) {
      parent.customCost += cost;
      run.totalCost += cost;
    }
  }

  private withLiveApi<T>(
    parentSessionId: string,
    operation: () => T,
  ): T | undefined {
    if (this.staleApi) return undefined;
    try {
      return operation();
    } catch (error) {
      if (!isStaleContextError(error)) throw error;
      this.staleApi = true;
      if (this.persistTimer) clearTimeout(this.persistTimer);
      this.persistTimer = undefined;
      console.warn(
        `[pi-subagents] Usage API is stale for parent ${parentSessionId}; changes remain in memory.`,
        error,
      );
      return undefined;
    }
  }

  private parentUsage(parentSessionId: string): ParentUsage {
    let parent = this.parents.get(parentSessionId);
    if (!parent) {
      parent = {
        customCost: 0,
        nativeCost: 0,
        inheritedKeys: new Map(),
        runs: new Map(),
        dirty: false,
      };
      this.parents.set(parentSessionId, parent);
    }
    return parent;
  }

  private runUsage(parent: ParentUsage, runId: string): RunUsage {
    let run = parent.runs.get(runId);
    if (!run) {
      run = newRun();
      parent.runs.set(runId, run);
    }
    return run;
  }

  dispose(): void {
    try {
      this.flush();
    } finally {
      this.offRequest();
      this.pendingRequests.clear();
      this.parents.clear();
      this.activeSessionId = undefined;
    }
  }

  private restoreParent(
    parentSessionId: string,
    entries: readonly UsageEntry[],
  ): void {
    // The last valid checkpoint wins, even when it is off the active branch:
    // this cost is session-wide, not a sum of messages on the selected branch.
    for (let index = entries.length - 1; index >= 0; index--) {
      const entry = entries[index];
      if (entry.type !== 'custom' || entry.customType !== usageEntryType)
        continue;
      const data = entry.data;
      if (!isPersistedUsage(data, parentSessionId)) continue;
      this.parents.set(parentSessionId, {
        customCost: data.totalCost,
        nativeCost: 0,
        inheritedKeys: new Map(),
        runs: new Map(
          data.runs.map((run) => [
            run.runId,
            {
              totalCost: run.totalCost,
              seen: new Set([
                ...run.throughKeys,
                ...run.untimedKeys,
                ...(run.nativeKeys ?? []),
              ]),
              throughTimestamp: run.throughTimestamp,
              throughKeys: new Set(run.throughKeys),
              untimedKeys: new Set(run.untimedKeys),
              nativeKeys: new Set(run.nativeKeys),
              restoredThroughTimestamp: run.throughTimestamp,
            },
          ]),
        ),
        dirty: false,
      });
      return;
    }
  }

  private restoreNativeUsage(
    parentSessionId: string,
    entries: readonly UsageEntry[],
  ): void {
    const parent = this.parentUsage(parentSessionId);
    parent.nativeCost = 0;
    parent.inheritedKeys.clear();
    for (const entry of entries) {
      if (entry.type !== 'usage' || entry.kind !== 'subagent' || !entry.note)
        continue;
      const match = nativeNotePattern.exec(entry.note);
      if (!match) continue;
      const [, origin, encodedRunId, identity] = match;
      const runId = parseNotePart(encodedRunId);
      if (parseNotePart(origin) === parentSessionId) {
        const run = this.runUsage(parent, runId);
        run.seen.add(identity);
        run.nativeKeys.add(identity);
        const cost = entry.usage?.cost?.total;
        if (isNonNegativeCost(cost)) parent.nativeCost += cost;
      } else {
        // Inherited native records gate replay without creating an owned run.
        const keys = parent.inheritedKeys.get(runId) ?? new Set<string>();
        keys.add(identity);
        parent.inheritedKeys.set(runId, keys);
      }
    }
  }

  private scheduleFlush(parentSessionId: string): void {
    if (
      this.staleApi ||
      !this.appendEntry ||
      parentSessionId !== this.activeSessionId
    )
      return;
    const delay = this.lastPersistedAt + persistIntervalMs - Date.now();
    if (delay <= 0) this.flush();
    else if (!this.persistTimer) {
      this.persistTimer = setTimeout(() => this.flush(), delay);
      this.persistTimer.unref?.();
    }
  }

  private publish(parentSessionId: string): void {
    const parent = this.parents.get(parentSessionId);
    const nativeCost = parent?.nativeCost ?? 0;
    this.withLiveApi(parentSessionId, () =>
      publish(this.events, SUBAGENTS_USAGE_CHANNEL_V2, {
        source: '@thoth-agents/pi-subagents',
        sessionId: parentSessionId,
        data: {
          totalCost: (parent?.customCost ?? 0) + nativeCost,
          runCount: parent?.runs.size ?? 0,
          nativeCost,
        },
      }),
    );
  }
}
