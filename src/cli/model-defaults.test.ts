import { describe, expect, test } from 'vitest';
import { getShippedModelRoles } from './model-defaults';

describe('shipped model previews per harness', () => {
  test('previews Explorer only on Pi and keeps other inventories unchanged', () => {
    const roles = (harness: Parameters<typeof getShippedModelRoles>[0]) =>
      getShippedModelRoles(harness).map(({ role }) => role);
    expect(roles('pi')).toEqual(['explorer', 'oracle', 'worker']);
    expect(roles('claude')).toEqual(['oracle', 'worker']);
    expect(roles('opencode')).toEqual(['orchestrator', 'oracle', 'worker']);
    expect(roles('codex')).toEqual([]);
  });

  test('restores the v0.21.0 Pi Explorer default', () => {
    expect(
      getShippedModelRoles('pi').find(({ role }) => role === 'explorer'),
    ).toEqual({
      role: 'explorer',
      model: 'openai-codex/gpt-6-luna',
      effort: { kind: 'effort', value: 'max' },
    });
  });
});
