import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import {
  getPublishedToolDefinition,
  type ToolDefinitionLike,
} from '@thoth-agents/pi-core';
import { afterEach, expect, it, vi } from 'vitest';
import askCodex from '../src/index.js';

afterEach(() => vi.unstubAllEnvs());

it.each([
  [undefined, undefined, 'direct'],
  ['codemode', undefined, 'deferred'],
  ['tool_search', undefined, 'deferred'],
  ['codemode', 'direct', 'direct'],
])('publishes adaptive codex__ask with %s active and override %s', async (discovery, override, exposure) => {
  vi.stubEnv('ASKCODEX_ENABLED', '1');
  vi.stubEnv('THOTH_AGENTS_PI_EXPOSURE', override);
  const handlers = new Map<string, Array<(...args: any[]) => unknown>>();
  const tools = new Map<string, ToolDefinitionLike>();
  let active = ['read', ...(discovery ? [discovery] : [])];
  askCodex({
    registerTool: (tool) => {
      if (tool.namespace) {
        expect(tool.name.split('__')).toEqual([
          tool.namespace.name,
          expect.stringMatching(/^[a-z][a-z0-9_]*$/),
        ]);
      }
      tools.set(tool.name, tool);
    },
    on: (name, handler) => {
      handlers.set(name, [...(handlers.get(name) ?? []), handler]);
    },
    getActiveTools: () => active,
    setActiveTools: (names) => {
      active = names;
    },
  } as ExtensionAPI);
  expect([...tools.keys()]).toEqual(['codex__ask']);
  expect(tools.get('codex__ask')).toMatchObject({
    exposure: 'direct',
    defaultActive: true,
    executionMode: 'sequential',
  });
  expect(getPublishedToolDefinition('codex__ask')).toBeUndefined();
  active.push('codex__ask');
  try {
    for (const handler of handlers.get('session_start') ?? [])
      await handler({}, { hasUI: true });
    expect(tools.get('codex__ask')).toMatchObject({
      exposure,
      defaultActive: exposure === 'direct',
      executionMode: 'sequential',
    });
    expect(active.includes('codex__ask')).toBe(exposure === 'direct');
    expect(active).toContain('read');
    expect(getPublishedToolDefinition('codex__ask')).toBe(
      tools.get('codex__ask'),
    );
  } finally {
    for (const handler of handlers.get('session_shutdown') ?? [])
      await handler({}, {});
  }
});
