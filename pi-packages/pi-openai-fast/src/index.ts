import { clampThinkingLevel } from '@earendil-works/pi-ai';
import type {
  ExtensionAPI,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import { createTierGuard, type RouteToken } from './payload.ts';
import { withTierPricing } from './pricing.ts';
import { planVariantSync, type VariantSpec, variantKey } from './variants.ts';

export default function openAiFast(pi: ExtensionAPI) {
  const guard = createTierGuard();
  let boundRequest: RouteToken | undefined;
  const reportedTiers = new Map<string, unknown>();
  // Variants this extension registered; only these are ever unregistered.
  const tracked = new Set<string>();

  function register(spec: VariantSpec) {
    pi.registerVirtualModel({
      provider: spec.provider,
      id: spec.id,
      name: spec.name,
      thinkingLevels: spec.thinkingLevels,
      contextWindow: spec.contextWindow,
      maxTokens: spec.maxTokens,
      input: spec.input,
      route(request, ctx: ExtensionContext) {
        guard.disarm();
        // A direct request must not discard an already-patched foreground request.
        if (request.reason !== 'direct') boundRequest = undefined;
        const base = ctx.modelRegistry.find(spec.provider, spec.baseId);
        if (!base) {
          throw new Error(
            `Variant ${spec.provider}/${spec.id} cannot run: base model ${spec.provider}/${spec.baseId} is no longer available.`,
          );
        }
        // Direct requests (compaction summaries, extension calls) keep the standard tier.
        if (request.reason !== 'direct') {
          guard.arm({
            provider: spec.provider,
            baseId: spec.baseId,
            api: base.api,
            serviceTier: spec.serviceTier,
            signal: request.signal,
          });
        }
        return {
          model: base,
          thinkingLevel: clampThinkingLevel(base, request.thinkingLevel),
        };
      },
    });
    tracked.add(variantKey(spec.provider, spec.id));
  }

  pi.on('session_start', (_event, ctx) => {
    // Pi refreshes its whole catalog on every registration, which dominates
    // startup. Skip providers whose variants could not be selected anyway.
    const usable = ctx.modelRegistry
      .getAll()
      .filter((model) => ctx.modelRegistry.hasConfiguredAuth(model));
    const plan = planVariantSync(usable, tracked);
    for (const { provider, id } of plan.unregister) {
      pi.unregisterVirtualModel(provider, id);
      tracked.delete(variantKey(provider, id));
    }
    for (const spec of plan.register) register(spec);
  });

  pi.on('before_provider_request', (event) => {
    const patched = guard.apply(event.payload);
    if (!patched) return;
    boundRequest = patched.token;
    return patched.payload;
  });

  pi.on('agent_end', () => {
    guard.disarm();
    boundRequest = undefined;
    reportedTiers.clear();
  });

  pi.on('provider_stream_event', (event) => {
    const marker = boundRequest;
    if (
      !marker ||
      event.provider !== marker.provider ||
      event.api !== marker.api ||
      event.model !== marker.baseId
    )
      return;
    const { data } = event;
    if (typeof data !== 'object' || !data || !('type' in data)) return;
    if (
      data.type !== 'response.completed' &&
      data.type !== 'response.incomplete' &&
      data.type !== 'response.done' &&
      data.type !== 'response.failed'
    )
      return;
    if (!('response' in data)) return;
    const { response } = data;
    if (
      typeof response === 'object' &&
      response &&
      'id' in response &&
      typeof response.id === 'string' &&
      'service_tier' in response
    ) {
      // Cache warming can finish during a foreground request. Only the
      // foreground message_end consumes its binding and looks up its tier.
      reportedTiers.set(response.id, response.service_tier);
    }
  });

  pi.on('message_end', (event, ctx) => {
    const { message } = event;
    if (message.role !== 'assistant') return;
    const reportedTier = message.responseId
      ? reportedTiers.get(message.responseId)
      : undefined;
    if (message.responseId) reportedTiers.delete(message.responseId);
    if (message.stopReason === 'error' || message.stopReason === 'aborted')
      guard.disarm();
    const marker = boundRequest;
    if (
      !marker ||
      message.api !== marker.api ||
      message.provider !== marker.provider ||
      message.model !== marker.baseId
    )
      return;
    boundRequest = undefined;
    const base = ctx.modelRegistry.find(marker.provider, marker.baseId);
    if (!base) return;
    // Codex can report "default" even when it serves a priority request.
    const useRequestedTier =
      reportedTier === undefined ||
      (reportedTier === 'default' &&
        marker.api === 'openai-codex-responses' &&
        marker.serviceTier === 'priority');
    const replacement = withTierPricing(
      message,
      base,
      useRequestedTier ? marker.serviceTier : reportedTier,
    );
    if (replacement) return { message: replacement };
  });
}
