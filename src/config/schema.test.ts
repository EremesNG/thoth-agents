import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import {
  AgentNameSchema,
  ManualPlanSchema,
  PluginConfigSchema,
} from './schema';

const plan = {
  primary: 'openai/primary',
  fallback1: 'openai/fallback-1',
  fallback2: 'openai/fallback-2',
  fallback3: 'openai/fallback-3',
};

describe('v0.3 agent configuration schema', () => {
  test('accepts only the five active built-in roles', () => {
    for (const name of [
      'orchestrator',
      'explorer',
      'oracle',
      'designer',
      'worker',
    ]) {
      expect(AgentNameSchema.safeParse(name).success, name).toBe(true);
    }

    for (const removed of [
      'librarian',
      'quick',
      'deep',
      'sdd-specify',
      'sdd-plan',
      'sdd-tasks',
    ]) {
      expect(AgentNameSchema.safeParse(removed).success, removed).toBe(false);
    }
  });

  test.each([
    { agents: { deep: { model: 'openai/model' } } },
    { fallback: { chains: { quick: ['openai/model'] } } },
  ])('runtime and published schemas reject removed role keys: %#', (config) => {
    expect(PluginConfigSchema.safeParse(config).success).toBe(false);
    const published = JSON.parse(
      readFileSync('thoth-agents.schema.json', 'utf8'),
    );
    expect(z.fromJSONSchema(published).safeParse(config).success).toBe(false);
  });

  test('runtime and published schemas preserve supported custom keys', () => {
    const config = {
      agents: { custom: { model: 'openai/model' } },
      fallback: { chains: { custom: ['openai/model'] } },
    };
    expect(PluginConfigSchema.safeParse(config).success).toBe(true);
    const published = JSON.parse(
      readFileSync('thoth-agents.schema.json', 'utf8'),
    );
    expect(z.fromJSONSchema(published).safeParse(config).success).toBe(true);
  });

  test('models manual plans for the five active roles', () => {
    expect(
      ManualPlanSchema.parse({
        orchestrator: plan,
        explorer: plan,
        librarian: false,
        oracle: plan,
        designer: plan,
        worker: plan,
      }),
    ).toEqual({
      orchestrator: plan,
      explorer: plan,
      oracle: plan,
      designer: plan,
      worker: plan,
    });
  });
});

test('accepts optional Pi role skill names/globs and empty catalogs', () => {
  for (const skills of [undefined, [], ['tdd', 'plan-*']]) {
    expect(
      PluginConfigSchema.parse({ agents: { worker: { skills } } }).agents
        ?.worker.skills,
    ).toEqual(skills);
  }
  for (const skills of ['tdd', [1], [''], ['  ']]) {
    expect(
      PluginConfigSchema.safeParse({ agents: { worker: { skills } } }).success,
    ).toBe(false);
  }
});

test.each([
  { tmux: { enabled: true, layout: 'tiled' } },
  { tmux: 'obsolete config is not validated' },
  { auto_update: true, autoUpdate: false, update_check: null },
])('ignores removed runtime feature settings: %#', (removedSettings) => {
  expect(
    PluginConfigSchema.parse({
      ...removedSettings,
      agents: { worker: { model: 'openai/worker' } },
    }),
  ).toEqual({ agents: { worker: { model: 'openai/worker' } } });
});

// Unsupported legacy-key values are deliberately not validated.
test.each([
  { preset: 'old' },
  { presets: { old: { quick: { temperature: 100 } } } },
  { preset: 42, presets: null },
])('strips unsupported legacy keys from runtime config: %#', (legacy) => {
  expect(
    PluginConfigSchema.parse({
      ...legacy,
      agents: { oracle: { model: 'root/model' } },
    }),
  ).toEqual({ agents: { oracle: { model: 'root/model' } } });
});

test('published schema omits removed config keys', () => {
  const published = JSON.parse(
    readFileSync('thoth-agents.schema.json', 'utf8'),
  );
  expect(Object.keys(published.properties)).not.toContain('preset');
  expect(Object.keys(published.properties)).not.toContain('presets');
});
