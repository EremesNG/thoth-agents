import type { SessionEntry } from '@earendil-works/pi-coding-agent';
import {
  type CacheExpiryConfig,
  DEFAULT_CACHE_TTL_MINUTES,
  usableTtlMinutes,
} from '../shared/config.ts';

/** Request start of the assistant message that last wrote the prompt cache. */
export interface CacheAnchor {
  /** Unix milliseconds when that request started. */
  readonly timestamp: number;
  readonly provider?: string;
  readonly model?: string;
}

/**
 * Branch id chain from the leaf to the root. A `null` leaf means the current
 * branch is empty (`resetLeaf`), and an unresolvable id cannot be trusted: both
 * hide the counter instead of borrowing another branch's request.
 */
function branchIds(
  entries: readonly SessionEntry[],
  leafId: string | null,
): Set<string> | undefined {
  if (leafId === null) return undefined;
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  if (!byId.has(leafId)) return undefined;
  const ids = new Set<string>();
  for (
    let entry = byId.get(leafId);
    entry !== undefined && !ids.has(entry.id);
    entry = entry.parentId === null ? undefined : byId.get(entry.parentId)
  ) {
    ids.add(entry.id);
  }
  return ids;
}

/**
 * Latest assistant request in the session branch: its `timestamp` is when the
 * prompt cache was written, so a later request can reuse it. Entries without a
 * usable timestamp (legacy messages) and other message roles are skipped. A
 * branch that cannot be resolved (no leaf after `resetLeaf`, or an unknown
 * leaf) yields no anchor.
 */
export function findCacheAnchor(
  entries: readonly SessionEntry[] | undefined | null,
  leafId: string | null,
): CacheAnchor | undefined {
  if (!entries?.length) return undefined;
  const branch = branchIds(entries, leafId);
  if (!branch) return undefined;
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index];
    if (!branch.has(entry.id)) continue;
    if (entry.type !== 'message' || entry.message?.role !== 'assistant')
      continue;
    const message = entry.message;
    const timestamp = message.timestamp;
    if (typeof timestamp !== 'number' || !Number.isFinite(timestamp)) continue;
    return {
      timestamp,
      provider:
        typeof message.provider === 'string' ? message.provider : undefined,
      model: typeof message.model === 'string' ? message.model : undefined,
    };
  }
  return undefined;
}

export interface CacheAge {
  elapsedMs: number;
  color: 'success' | 'warning' | 'error';
}

function thresholdMinutes(
  provider: string | undefined,
  settings: CacheExpiryConfig | undefined,
  subscription: boolean,
): number {
  const override =
    provider && usableTtlMinutes(settings?.providerTtlMinutes?.[provider]);
  if (override) return override;
  if (subscription || provider === 'openai-codex')
    return DEFAULT_CACHE_TTL_MINUTES;
  if (provider === 'anthropic') return 5;
  if (provider === 'openai') return 30;
  return usableTtlMinutes(settings?.ttlMinutes) ?? DEFAULT_CACHE_TTL_MINUTES;
}

/** Keep the snapshot stable within each second, even after the threshold. */
export function cacheAge(
  anchor: CacheAnchor | undefined,
  settings: CacheExpiryConfig | undefined,
  now: number,
  subscription = false,
): CacheAge | undefined {
  if (!anchor || settings?.enabled === false) return undefined;
  const threshold =
    thresholdMinutes(anchor.provider, settings, subscription) * 60_000;
  const elapsedMs = Math.max(
    0,
    Math.floor((now - anchor.timestamp) / 1000) * 1000,
  );
  const color =
    elapsedMs >= threshold
      ? 'error'
      : elapsedMs >= threshold * 0.75
        ? 'warning'
        : 'success';
  return { elapsedMs, color };
}
