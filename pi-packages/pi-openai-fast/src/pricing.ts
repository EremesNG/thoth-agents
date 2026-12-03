import {
  type Api,
  type AssistantMessage,
  calculateCost,
  type Model,
} from '@earendil-works/pi-ai';

// Midnight March 1 in America/Los_Angeles (PST).
const PROMOTION_END = Date.parse('2027-03-01T08:00:00Z');
const promotionalRate = (timestamp: number) =>
  timestamp < PROMOTION_END ? 3 : 6;
const TIER_RATES = new Map<
  string,
  {
    priority: number;
    ultrafast?: number | ((timestamp: number) => number);
  }
>([
  ['gpt-5.5', { priority: 2.5 }],
  ['gpt-6.2-astra', { priority: 2, ultrafast: promotionalRate }],
  ['gpt-6.2-sol', { priority: 2, ultrafast: promotionalRate }],
  ['gpt-6-astra', { priority: 2, ultrafast: 6 }],
  ['gpt-6.1-sol', { priority: 2, ultrafast: 6 }],
]);

export function supportsUltrafast(modelId: string): boolean {
  return TIER_RATES.get(modelId)?.ultrafast !== undefined;
}

function tierMultiplier(
  modelId: string,
  serviceTier: unknown,
  timestamp: number,
): number {
  const rates = TIER_RATES.get(modelId);
  if (serviceTier === 'priority' || serviceTier === 'fast')
    return rates?.priority ?? 2;
  if (serviceTier !== 'ultrafast') return 1;
  const rate = rates?.ultrafast;
  return typeof rate === 'function' ? rate(timestamp) : (rate ?? 1);
}

export function withTierPricing(
  message: AssistantMessage,
  base: Model<Api>,
  serviceTier: unknown,
): AssistantMessage | undefined {
  // A provider-billed total is authoritative, even if it matches the catalog estimate.
  if (message.usage.cost.totalFromProvider) return undefined;
  const multiplier = tierMultiplier(base.id, serviceTier, message.timestamp);
  const nativeFlex = serviceTier === 'flex';
  if (multiplier === 1 && !nativeFlex) return undefined;
  // calculateCost mutates usage.cost, so calculate the standard tier on a copy.
  const standardCost = calculateCost(base, {
    ...message.usage,
    cost: { ...message.usage.cost },
  });
  const existing = message.usage.cost;
  const matches = (total: number) => Math.abs(existing.total - total) <= 1e-12;
  if (nativeFlex) {
    // Pi applies a native flex discount; our explicit non-Fast tier rule is
    // Standard. Only undo the known discount, not arbitrary custom pricing.
    if (matches(standardCost.total) || !matches(standardCost.total * 0.5))
      return undefined;
    return { ...message, usage: { ...message.usage, cost: standardCost } };
  }
  if (!matches(standardCost.total)) return undefined;
  const cost = {
    ...existing,
    input: existing.input * multiplier,
    output: existing.output * multiplier,
    cacheRead: existing.cacheRead * multiplier,
    cacheWrite: existing.cacheWrite * multiplier,
    total: existing.total * multiplier,
  };
  return { ...message, usage: { ...message.usage, cost } };
}
