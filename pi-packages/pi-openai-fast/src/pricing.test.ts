import type { Api, AssistantMessage, Model } from '@earendil-works/pi-ai';
import { describe, expect, it } from 'vitest';
import { withTierPricing } from './pricing.ts';

function pricedRequest(modelId: string) {
  const base: Model<Api> = {
    id: modelId,
    provider: 'openai-codex',
    api: 'openai-codex-responses',
    name: modelId,
    baseUrl: 'https://example.test',
    reasoning: true,
    input: ['text'],
    contextWindow: 1_000_000,
    maxTokens: 100_000,
    cost: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 },
  };
  const message: AssistantMessage = {
    role: 'assistant',
    provider: base.provider,
    api: base.api,
    model: base.id,
    content: [],
    stopReason: 'stop',
    timestamp: 0,
    usage: {
      input: 100_000,
      output: 100_000,
      cacheRead: 100_000,
      cacheWrite: 100_000,
      totalTokens: 400_000,
      cost: {
        input: 0.1,
        output: 0.2,
        cacheRead: 0.3,
        cacheWrite: 0.4,
        total: 1,
      },
    },
  };
  return { base, message };
}

describe('tier pricing', () => {
  it.each([
    ['gpt-6.2-astra', 'priority', '2027-03-01T08:00:00.000Z', 2],
    ['gpt-6.2-sol', 'priority', '2027-03-01T07:59:59.999Z', 2],
    ['gpt-6-astra', 'priority', '2027-03-01T08:00:00.000Z', 2],
    ['gpt-6.1-sol', 'priority', '2027-03-01T07:59:59.999Z', 2],
    ['gpt-5.5', 'priority', '2027-03-01T08:00:00.000Z', 2.5],
    ['gpt-6.2-astra', 'ultrafast', '2027-03-01T07:59:59.999Z', 3],
    ['gpt-6.2-astra', 'ultrafast', '2027-03-01T08:00:00.000Z', 6],
    ['gpt-6.2-sol', 'ultrafast', '2027-03-01T07:59:59.999Z', 3],
    ['gpt-6.2-sol', 'ultrafast', '2027-03-01T08:00:00.000Z', 6],
    ['gpt-6.2-sol', 'ultrafast', '2027-03-01T08:00:00.001Z', 6],
    ['gpt-6-astra', 'ultrafast', '2027-03-01T07:59:59.999Z', 6],
    ['gpt-6.1-sol', 'ultrafast', '2027-03-01T07:59:59.999Z', 6],
  ] as const)('prices %s at %s on %s as ×%s Standard', (modelId, tier, time, total) => {
    const { base, message } = pricedRequest(modelId);
    message.timestamp = Date.parse(time);
    expect(withTierPricing(message, base, tier)?.usage.cost.total).toBe(total);
  });

  it('scales Pi’s long-context Standard components for Ultrafast', () => {
    const { base, message } = pricedRequest('gpt-6.2-sol');
    base.cost.tiers = [
      {
        inputTokensAbove: 272_000,
        input: 2,
        output: 3,
        cacheRead: 6,
        cacheWrite: 8,
      },
    ];
    message.usage.input = 200_000;
    message.usage.totalTokens = 500_000;
    message.usage.cost = {
      input: 0.4,
      output: 0.3,
      cacheRead: 0.6,
      cacheWrite: 0.8,
      total: 2.1,
    };
    message.timestamp = Date.parse('2027-03-01T08:00:00Z');
    const result = withTierPricing(message, base, 'ultrafast');
    expect(result?.usage.cost).toEqual({
      input: expect.closeTo(2.4),
      output: expect.closeTo(1.8),
      cacheRead: expect.closeTo(3.6),
      cacheWrite: expect.closeTo(4.8),
      total: expect.closeTo(12.6),
    });
  });
});
