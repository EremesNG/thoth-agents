import { describe, expect, test } from 'vitest';
import { getShippedModelRoles } from './model-defaults';

describe('shipped model previews per harness', () => {
  test('previews Designer only on Pi and OpenCode and Explorer only on Pi', () => {
    const roles = (harness: Parameters<typeof getShippedModelRoles>[0]) =>
      getShippedModelRoles(harness).map(({ role }) => role);
    expect(roles('pi')).toEqual(['explorer', 'designer', 'oracle', 'worker']);
    expect(roles('claude')).toEqual(['oracle', 'worker']);
    expect(roles('opencode')).toEqual([
      'orchestrator',
      'designer',
      'oracle',
      'worker',
    ]);
    expect(roles('codex')).toEqual([]);
  });

  test.each([
    'pi',
    'opencode',
  ] as const)('defaults Designer to Astra medium on %s', (harness) => {
    expect(
      getShippedModelRoles(harness).find(({ role }) => role === 'designer'),
    ).toMatchObject({
      model: expect.stringMatching(/\/gpt-6\.3-astra$/),
      effort: { kind: 'effort', value: 'medium' },
    });
  });

  test('ships Explorer only on Pi with its own default', () => {
    expect(
      getShippedModelRoles('pi').find(({ role }) => role === 'explorer'),
    ).toEqual({
      role: 'explorer',
      model: 'openai-codex/gpt-6.2-sol',
      effort: { kind: 'effort', value: 'low' },
    });
  });
});
