import { expect, it } from 'vitest';
import {
  combineSessionAndSubagentCost,
  computeSessionCost,
} from '../src/index.js';

it('aggregates every supported usage entry but classifies by the current provider, not entry providers', () => {
  const entries = [
    {
      type: 'message',
      message: { role: 'user', usage: { cost: { total: 99 } } },
    },
    {
      type: 'message',
      message: {
        role: 'assistant',
        provider: 'claude-bridge',
        usage: { cost: { total: 0.3 } },
      },
    },
    {
      type: 'message',
      message: { role: 'toolResult', usage: { cost: { total: 0.02 } } },
    },
    { type: 'compaction', usage: { cost: { total: 0.1 } } },
    { type: 'branch_summary', usage: { cost: { total: 0.1 } } },
    {
      type: 'usage',
      provider: 'claude-bridge',
      usage: { cost: { total: 0.05 } },
    },
    { type: 'custom', usage: { cost: { total: 99 } } },
    { type: 'message', message: { role: 'assistant' } },
  ];
  let provider = 'anthropic';
  const options = {
    subscriptionProviders: ['claude-bridge'],
    providerOf: () => provider,
  };
  expect(computeSessionCost(entries, options).cost).toBeCloseTo(0.57);
  expect(computeSessionCost(entries, options).isSubscription).toBe(false);
  provider = 'claude-bridge';
  expect(computeSessionCost(entries, options).isSubscription).toBe(true);
  expect(
    computeSessionCost(entries, { ...options, subscriptionProviders: [] })
      .isSubscription,
  ).toBe(false);
});
it('counts owned native subagent spend exactly once and keeps inherited usage', () => {
  // Native cost includes $0.20 parent, $0.30 owned and $0.10 inherited.
  const snapshot = { totalCost: 0.8, runCount: 1, nativeCost: 0.3 };
  expect(combineSessionAndSubagentCost(0.6, snapshot)).toBeCloseTo(1.1);
});
it('keeps native session spend visible before any usage snapshot', () => {
  expect(combineSessionAndSubagentCost(0.6)).toBe(0.6);
});
it('adds a legacy numeric subagent cost', () => {
  expect(combineSessionAndSubagentCost(1, 0.25)).toBe(1.25);
});
it('uses the latest v1 cumulative snapshot as a fully additive cost', () => {
  expect(
    combineSessionAndSubagentCost(0.3, { totalCost: 0.7, runCount: 1 }),
  ).toBe(1);
  expect(
    combineSessionAndSubagentCost(0.3, { totalCost: 0.2, runCount: 1 }),
  ).toBe(0.5);
});
it('returns zero and no subscription classification for missing entries/provider', () => {
  expect(computeSessionCost([])).toEqual({ cost: 0, isSubscription: false });
  expect(computeSessionCost(null)).toEqual({ cost: 0, isSubscription: false });
  expect(computeSessionCost(undefined)).toEqual({
    cost: 0,
    isSubscription: false,
  });
});
