import type { RequestedTier } from './variants.ts';

export interface RouteToken {
  provider: string;
  baseId: string;
  api: string;
  serviceTier: RequestedTier;
  signal?: AbortSignal;
}

/**
 * A route is followed immediately by the request it produced, so the first payload
 * after arming either matches the routed base model or proves the token stale (the
 * routed request failed before reaching the provider, or another package sent an
 * unrelated request). Any payload therefore consumes the token: a stale token can
 * never grant priority to a later request for the same base model, for example one
 * chosen by a compaction-model package.
 */
export function createTierGuard() {
  let token: RouteToken | undefined;
  function disarm() {
    token?.signal?.removeEventListener('abort', disarm);
    token = undefined;
  }
  return {
    arm(next: RouteToken) {
      disarm();
      if (next.signal?.aborted) return;
      token = next;
      next.signal?.addEventListener('abort', disarm, { once: true });
    },
    disarm,
    apply(payload: unknown) {
      const armed = token;
      disarm();
      if (!armed || typeof payload !== 'object' || payload === null)
        return undefined;
      const record = payload as Record<string, unknown>;
      if (record.model !== armed.baseId) return undefined;
      return {
        token: armed,
        payload: { ...record, service_tier: armed.serviceTier },
      };
    },
  };
}
