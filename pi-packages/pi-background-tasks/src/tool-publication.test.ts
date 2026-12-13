import {
  getPublishedToolDefinition,
  getToolDefinitionRegistryVersion,
} from '@thoth-agents/pi-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { lifecycleHost } from './test-support/lifecycle-harness.js';

afterEach(() => vi.unstubAllEnvs());

describe('background tool definition publication', () => {
  it('starts all tools direct and groups occasional tools with discoverable usage guidance', () => {
    const host = lifecycleHost('tool-exposure');
    for (const { name, namespace } of host.tools.values()) {
      expect(name.split('__')).toEqual([namespace.name, expect.stringMatching(/^[a-z][a-z0-9_]*$/)]);
    }
    const expected = {
      bg_tasks__spawn: 'direct', bg_tasks__watch: 'direct', bg_tasks__status: 'direct',
      bg_tasks__list: 'direct', bg_tasks__log: 'direct', bg_tasks__stop: 'direct', bg_tasks__clear: 'direct',
    };
    expect([...host.tools.keys()].sort()).toEqual(Object.keys(expected).sort());
    for (const [name, exposure] of Object.entries(expected)) {
      const definition = host.tools.get(name);
      expect(definition.exposure, name).toBe(exposure);
      expect(definition.namespace).toEqual(host.tools.get('bg_tasks__spawn').namespace);
      expect(definition.namespace.name).toBe('bg_tasks');
      for (const deferred of ['bg_tasks__list', 'bg_tasks__log', 'bg_tasks__stop', 'bg_tasks__clear']) {
        expect(definition.namespace.description).toContain(deferred);
        expect(definition.namespace.instructions).toContain(deferred);
      }
      expect(definition.namespace.instructions).toContain('tool_search');
      expect(definition.namespace.instructions).toContain('tools.bg_tasks.<verb>(...)');
      expect(definition.namespace.instructions).toContain("batch lookups with api('bg_tasks') when available");
      expect(definition.namespace.instructions).toContain('otherwise use searchTools/describeTool');
      expect(definition.namespace.instructions).toContain('terminal');
      expect(definition.namespace.instructions).toContain('all:true');
    }
  });
  it.each([
    [undefined, undefined, 'direct'],
    ['codemode', undefined, 'deferred'],
    ['tool_search', undefined, 'deferred'],
    ['codemode', 'direct', 'direct'],
  ])('reconciles exposure and preserves execution modes with %s active and override %s', async (discovery, override, exposure) => {
    vi.stubEnv('THOTH_AGENTS_PI_EXPOSURE', override);
    const host = lifecycleHost('adaptive-exposure', true);
    let active = [...host.tools.keys(), 'read', ...(discovery ? [discovery] : [])];
    host.pi.getActiveTools = () => active;
    host.pi.setActiveTools = names => { active = names; };
    const direct = host.tools.get('bg_tasks__spawn');
    try {
      await host.emit('session_start');
      expect(host.tools.get('bg_tasks__spawn')).toBe(direct);
      const modes = Object.fromEntries(
        [...host.tools].map(([name, tool]) => [name, tool.executionMode]),
      );
      expect(modes).toStrictEqual({
        bg_tasks__spawn: 'sequential',
        bg_tasks__watch: 'sequential',
        bg_tasks__stop: 'sequential',
        bg_tasks__clear: 'sequential',
        bg_tasks__status: undefined,
        bg_tasks__list: undefined,
        bg_tasks__log: undefined,
      });
      for (const name of ['bg_tasks__list', 'bg_tasks__log', 'bg_tasks__stop', 'bg_tasks__clear']) {
        expect(host.tools.get(name)).toMatchObject({ exposure, defaultActive: exposure === 'direct' });
        expect(active.includes(name)).toBe(exposure === 'direct');
        expect(getPublishedToolDefinition(name)).toBe(host.tools.get(name));
      }
      expect(active).toContain('read');
      expect(active).toContain('bg_tasks__spawn');
    } finally {
      await host.emit('session_shutdown', 'reload');
    }
  });
  it('publishes enum-only shell schemas with bash default and rejects boolean calls', async () => {
    const host = lifecycleHost('shell-enum');
    for (const name of ['bg_tasks__spawn', 'bg_tasks__watch']) {
      const shell = host.tools.get(name).parameters.properties.shell;
      expect(shell).toMatchObject({ default: 'bash' });
      expect(shell.anyOf.map((value: { const: string }) => value.const)).toEqual(['bash', 'powershell', 'none']);
      await expect(host.execute(name, { shell: false, argv: ['node'], success_when: { type: 'exit_code', equals: 0 } })).rejects.toThrow(/shell must be.*bash.*powershell.*none/);
    }
  });
  it('publishes the full host definitions only on a UI session start', async () => {
    const host = lifecycleHost('tool-publication-ui', true);
    for (const name of host.tools.keys())
      expect(getPublishedToolDefinition(name)).toBeUndefined();

    try {
      await host.emit('session_start');
      expect(host.tools.size).toBe(7);
      for (const [name, definition] of host.tools)
        expect(getPublishedToolDefinition(name)).toBe(definition);
    } finally {
      await host.emit('session_shutdown', 'reload');
    }
    for (const name of host.tools.keys())
      expect(getPublishedToolDefinition(name)).toBeUndefined();
  });
  it('never publishes headless registrations or session starts', async () => {
    const host = lifecycleHost('tool-publication-headless');
    try {
      await host.emit('session_start');
      const late = { ...host.tools.get('bg_tasks__spawn'), name: 'bg_late_headless' };
      host.pi.registerTool(late);
      expect(host.tools.get(late.name)).toBe(late);
      for (const name of host.tools.keys())
        expect(getPublishedToolDefinition(name)).toBeUndefined();
    } finally {
      await host.emit('session_shutdown', 'reload');
    }
  });

  it('publishes late host registrations immediately and withdraws them', async () => {
    const host = lifecycleHost('tool-publication-late', true);
    const late = { ...host.tools.get('bg_tasks__spawn'), name: 'bg_late_ui' };
    try {
      await host.emit('session_start');
      host.pi.registerTool(late);
      expect(host.tools.get(late.name)).toBe(late);
      expect(getPublishedToolDefinition(late.name)).toBe(late);
    } finally {
      await host.emit('session_shutdown', 'reload');
    }
    expect(getPublishedToolDefinition(late.name)).toBeUndefined();
  });

  it('starts idempotently and republishes after shutdown in the same instance', async () => {
    const host = lifecycleHost('tool-publication-restart', true);
    try {
      await host.emit('session_start');
      const version = getToolDefinitionRegistryVersion();
      await host.emit('session_start');
      expect(getToolDefinitionRegistryVersion()).toBe(version);
      await host.emit('session_shutdown', 'reload');
      await host.emit('session_start');
      for (const [name, definition] of host.tools)
        expect(getPublishedToolDefinition(name)).toBe(definition);
    } finally {
      await host.emit('session_shutdown', 'reload');
    }
    for (const name of host.tools.keys())
      expect(getPublishedToolDefinition(name)).toBeUndefined();
  });
});
