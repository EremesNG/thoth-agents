import { describe, expect, it } from 'vitest';
import { createTierGuard, type RouteToken } from './payload.ts';

function token(
  baseId: string,
  serviceTier: RouteToken['serviceTier'] = 'priority',
): RouteToken {
  return { provider: 'openai', api: 'openai-responses', baseId, serviceTier };
}

describe('createTierGuard', () => {
  it('returns undefined when nothing is armed', () => {
    const guard = createTierGuard();
    expect(guard.apply({ model: 'gpt-5' })).toBeUndefined();
  });

  it('applies priority on a shallow copy for the armed base model and clears the token', () => {
    const guard = createTierGuard();
    guard.arm(token('gpt-5'));
    const payload = { model: 'gpt-5', input: [1] };
    const patched = guard.apply(payload)?.payload;
    expect(patched).toEqual({
      model: 'gpt-5',
      input: [1],
      service_tier: 'priority',
    });
    expect(patched).not.toBe(payload);
    expect(payload).not.toHaveProperty('service_tier');
    expect(guard.apply({ model: 'gpt-5' })).toBeUndefined();
  });

  it('leaves a mismatched payload unchanged and drops the stale token', () => {
    const guard = createTierGuard();
    guard.arm(token('gpt-5'));
    expect(guard.apply({ model: 'other' })).toBeUndefined();
    expect(guard.apply({ model: 'gpt-5' })).toBeUndefined();
  });

  it('patches the requested ultrafast tier without changing the physical model', () => {
    const guard = createTierGuard();
    guard.arm(token('gpt-6.2-sol', 'ultrafast'));
    expect(guard.apply({ model: 'gpt-6.2-sol' })?.payload).toEqual({
      model: 'gpt-6.2-sol',
      service_tier: 'ultrafast',
    });
  });

  it('ignores non-object payloads', () => {
    const guard = createTierGuard();
    guard.arm(token('gpt-5'));
    expect(guard.apply('text')).toBeUndefined();
    expect(guard.apply(null)).toBeUndefined();
  });

  it('replaces a previous token on re-arm and can be disarmed', () => {
    const guard = createTierGuard();
    guard.arm(token('a'));
    guard.arm(token('b'));
    expect(guard.apply({ model: 'a' })).toBeUndefined();
    guard.arm(token('b'));
    guard.disarm();
    expect(guard.apply({ model: 'b' })).toBeUndefined();
  });
});
