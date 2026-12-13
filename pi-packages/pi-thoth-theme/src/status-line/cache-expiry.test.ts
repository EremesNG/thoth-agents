import type { SessionEntry } from '@earendil-works/pi-coding-agent';
import { describe, expect, it } from 'vitest';
import { cacheAge, findCacheAnchor } from './cache-expiry.ts';

const NOW = 1_800_000_000_000;

function assistant(
  id: string,
  parentId: string | null,
  timestamp: unknown,
  provider?: string,
): SessionEntry {
  return {
    type: 'message',
    id,
    parentId,
    timestamp: '2026-10-02T10:00:00Z',
    message: {
      role: 'assistant',
      content: [],
      ...(timestamp === undefined ? {} : { timestamp }),
      ...(provider === undefined ? {} : { provider }),
    },
  } as unknown as SessionEntry;
}

function user(id: string, parentId: string | null): SessionEntry {
  return {
    type: 'message',
    id,
    parentId,
    timestamp: '2026-10-02T10:00:00Z',
    message: { role: 'user', content: [] },
  } as unknown as SessionEntry;
}

describe('findCacheAnchor', () => {
  it('uses the latest assistant request start and its provider', () => {
    const entries = [
      user('1', null),
      assistant('2', '1', NOW - 600_000, 'openai'),
      assistant('3', '2', NOW - 30_000, 'anthropic'),
    ];
    expect(findCacheAnchor(entries, '3')).toEqual({
      timestamp: NOW - 30_000,
      provider: 'anthropic',
    });
  });

  it('skips user messages and legacy messages without a numeric timestamp', () => {
    const entries = [
      assistant('1', null, NOW - 60_000, 'openai'),
      assistant('2', '1', undefined),
      user('3', '2'),
      assistant('4', '3', 'not-a-number'),
    ];
    expect(findCacheAnchor(entries, '4')).toEqual({
      timestamp: NOW - 60_000,
      provider: 'openai',
    });
  });

  it('reports no anchor for an empty, missing or user-only history', () => {
    expect(findCacheAnchor([], '1')).toBeUndefined();
    expect(findCacheAnchor(undefined, '1')).toBeUndefined();
    expect(findCacheAnchor([user('1', null)], '1')).toBeUndefined();
  });

  it('reports no anchor for a null leaf, which is an empty branch after resetLeaf', () => {
    // SessionManager.resetLeaf() leaves the entries in place but clears the
    // leaf, so the current branch is empty and nothing is cached for it.
    const entries = [
      user('1', null),
      assistant('2', '1', NOW - 60_000, 'openai'),
    ];
    expect(findCacheAnchor(entries, null)).toBeUndefined();
  });

  it('restricts the anchor to the branch that ends at the leaf', () => {
    // 1 → 2 (main, older) and 1 → 3 (side branch, newer assistant message).
    const entries = [
      user('1', null),
      assistant('2', '1', NOW - 900_000, 'anthropic'),
      assistant('3', '1', NOW - 1000, 'openai'),
    ];
    expect(findCacheAnchor(entries, '2')).toEqual({
      timestamp: NOW - 900_000,
      provider: 'anthropic',
    });
    expect(findCacheAnchor(entries, '3')).toEqual({
      timestamp: NOW - 1000,
      provider: 'openai',
    });
    // An unresolvable leaf hides the counter rather than borrowing another
    // branch's request.
    expect(findCacheAnchor(entries, 'missing')).toBeUndefined();
  });

  it('tolerates a cyclic parent chain without hanging', () => {
    const entries = [assistant('1', '2', NOW), assistant('2', '1', NOW - 1000)];
    expect(findCacheAnchor(entries, '1')).toEqual({ timestamp: NOW - 1000 });
  });
});

describe('cacheAge', () => {
  it.each([
    ['openai-codex', false, 60],
    ['claude-bridge', true, 60],
    ['anthropic', true, 60],
    ['anthropic', false, 5],
    ['openai', false, 30],
    ['custom', false, 15],
    ['custom', true, 60],
    [undefined, false, 15],
  ] as const)('uses the threshold for %s (subscription %s)', (provider, subscription, minutes) => {
    const anchor = { timestamp: NOW, provider };
    const config = { enabled: true, ttlMinutes: 15 };
    const at = (ratio: number) =>
      cacheAge(anchor, config, NOW + minutes * 60000 * ratio, subscription)
        ?.color;
    expect(at(0)).toBe('success');
    expect(at(0.74)).toBe('success');
    expect(at(0.75)).toBe('warning');
    expect(at(0.99)).toBe('warning');
    expect(at(1)).toBe('error');
    expect(at(2)).toBe('error');
  });
  it.each([
    'openai-codex',
    'anthropic',
    'custom',
  ])('prioritizes explicit %s minutes even on subscription', (provider) => {
    expect(
      cacheAge(
        { timestamp: NOW, provider },
        {
          enabled: true,
          ttlMinutes: 60,
          providerTtlMinutes: { [provider]: 2 },
        },
        NOW + 120000,
        true,
      )?.color,
    ).toBe('error');
  });
  it('clamps future timestamps, floors seconds and hides missing or disabled anchors', () => {
    const anchor = { timestamp: NOW };
    expect(cacheAge(anchor, undefined, NOW - 3000)?.elapsedMs).toBe(0);
    expect(cacheAge(anchor, undefined, NOW + 1999)?.elapsedMs).toBe(1000);
    expect(cacheAge(undefined, undefined, NOW)).toBeUndefined();
    expect(
      cacheAge(anchor, { enabled: false, ttlMinutes: 5 }, NOW),
    ).toBeUndefined();
  });
});
