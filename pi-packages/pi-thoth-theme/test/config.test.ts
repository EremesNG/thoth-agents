import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import thothTheme from '../src/index.ts';
import { loadConfig } from '../src/shared/config.ts';

const defaults = {
  animation: 'full',
  cacheExpiry: {
    enabled: true,
    ttlMinutes: 60,
    providerTtlMinutes: { openai: 30, 'openai-codex': 30 },
  },
  icons: 'nerd',
  statusLine: {
    enabled: true,
    subscriptionProviders: ['claude-bridge', 'antigravity', 'junie'],
  },
  tools: {
    collapsed: 'frame',
    enabled: true,
    respectPackages: ['thoth-agents', '@thoth-agents/*', 'thoth-mem'],
  },
  welcome: { enabled: true },
  timestamps: { enabled: true },
};

let agentDir: string;
let configPath: string;

beforeEach(() => {
  agentDir = mkdtempSync(join(tmpdir(), 'pi-thoth-theme-'));
  configPath = join(agentDir, 'pi-thoth-theme.json');
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(agentDir, { recursive: true, force: true });
});

describe('loadConfig', () => {
  it('uses Nerd Font icons and enables every module when the file is missing', () => {
    expect(loadConfig(configPath)).toEqual(defaults);
  });

  it.each([
    '{',
    'null',
    '[]',
    '42',
    '"ascii"',
    '{"icons":"emoji","statusLine":{"enabled":"false"},"tools":{"enabled":0},"welcome":false}',
    '{"statusLine":[],"tools":"off","welcome":{"enabled":[]}}',
    '{"timestamps":false}',
    '{"timestamps":{"enabled":"false"}}',
  ])('uses defaults for malformed or invalid configuration: %s', (contents) => {
    writeFileSync(configPath, contents);
    expect(loadConfig(configPath)).toEqual(defaults);
  });

  it('resolves the package file under PI_CODING_AGENT_DIR at each load', () => {
    vi.stubEnv('PI_CODING_AGENT_DIR', agentDir);
    writeFileSync(configPath, '{"icons":"ascii","tools":{"enabled":false}}');
    expect(loadConfig()).toEqual({
      ...defaults,
      icons: 'ascii',
      tools: { ...defaults.tools, enabled: false },
    });
    writeFileSync(configPath, '{}');
    expect(loadConfig()).toEqual(defaults);
  });

  it('keeps valid fields when neighboring fields are invalid or omitted', () => {
    writeFileSync(
      configPath,
      '{"icons":"nerd","tools":{"enabled":false},"statusLine":{"enabled":"false"},"unknown":true}',
    );
    expect(loadConfig(configPath)).toEqual({
      ...defaults,
      tools: { ...defaults.tools, enabled: false },
    });
  });

  it.each([
    'nerd',
    'unicode',
    'ascii',
  ] as const)('accepts %s icon mode', (icons) => {
    writeFileSync(configPath, JSON.stringify({ icons }));
    expect(loadConfig(configPath).icons).toBe(icons);
  });

  it.each([
    null,
    false,
    42,
    '',
    'Unicode',
    'unicode ',
    [],
    {},
  ])('defaults invalid icon value %j to Nerd', (icons) => {
    writeFileSync(configPath, JSON.stringify({ icons }));
    expect(loadConfig(configPath).icons).toBe('nerd');
  });

  it('returns independent defaults for each load', () => {
    const config = loadConfig(configPath);
    config.statusLine.enabled = false;
    config.statusLine.subscriptionProviders?.push('custom-provider');
    config.tools.respectPackages?.push('custom-package');
    expect(loadConfig(configPath)).toEqual(defaults);
  });

  it('reads icon mode and independent module toggles from the package file', () => {
    writeFileSync(
      configPath,
      JSON.stringify({
        icons: 'ascii',
        statusLine: { enabled: false },
        tools: { enabled: false },
        welcome: { enabled: false },
        timestamps: { enabled: false },
      }),
    );
    expect(loadConfig(configPath)).toEqual({
      animation: 'full',
      cacheExpiry: defaults.cacheExpiry,
      icons: 'ascii',
      statusLine: { ...defaults.statusLine, enabled: false },
      tools: { ...defaults.tools, enabled: false },
      welcome: { enabled: false },
      timestamps: { enabled: false },
    });
  });

  it.each([
    { respectPackages: ['custom-package', '@scope/*'] },
    { respectPackages: [] },
  ])('fully replaces the default tools.respectPackages with $respectPackages', ({
    respectPackages,
  }) => {
    writeFileSync(
      configPath,
      JSON.stringify({ tools: { enabled: false, respectPackages } }),
    );
    expect(loadConfig(configPath)).toEqual({
      ...defaults,
      tools: { collapsed: 'frame', enabled: false, respectPackages },
    });
  });

  it.each([
    { value: null },
    { value: false },
    { value: 42 },
    { value: 'thoth-mem' },
    { value: {} },
    { value: [''] },
    { value: ['   '] },
    { value: ['custom-package', ''] },
    { value: ['custom-package', 42] },
    { value: ['custom-package', null] },
  ])('uses the default tools.respectPackages for invalid value $value', ({
    value,
  }) => {
    writeFileSync(
      configPath,
      JSON.stringify({ tools: { enabled: false, respectPackages: value } }),
    );
    expect(loadConfig(configPath)).toEqual({
      ...defaults,
      tools: { ...defaults.tools, enabled: false },
    });
  });

  it('validates statusLine.subscriptionProviders correctly', () => {
    // Custom valid array
    writeFileSync(
      configPath,
      JSON.stringify({
        statusLine: { subscriptionProviders: ['anthropic', 'openai'] },
      }),
    );
    expect(loadConfig(configPath).statusLine.subscriptionProviders).toEqual([
      'anthropic',
      'openai',
    ]);

    // Empty array should be preserved
    writeFileSync(
      configPath,
      JSON.stringify({
        statusLine: { subscriptionProviders: [] },
      }),
    );
    expect(loadConfig(configPath).statusLine.subscriptionProviders).toEqual([]);

    // Filters non-string or empty items
    writeFileSync(
      configPath,
      JSON.stringify({
        statusLine: { subscriptionProviders: ['custom', 123, null, ''] },
      }),
    );
    expect(loadConfig(configPath).statusLine.subscriptionProviders).toEqual([
      'custom',
    ]);

    // Non-array falls back to the default subscription providers
    writeFileSync(
      configPath,
      JSON.stringify({
        statusLine: { subscriptionProviders: 'invalid' },
      }),
    );
    expect(loadConfig(configPath).statusLine.subscriptionProviders).toEqual([
      'claude-bridge',
      'antigravity',
      'junie',
    ]);
  });
});

it('loads the extension without accessing Pi settings', () => {
  vi.stubEnv('PI_CODING_AGENT_DIR', agentDir);
  const on = vi.fn();
  const settingsAccess = vi.fn(() => {
    throw new Error('Pi settings are unavailable during extension load');
  });
  const pi = {
    on,
    registerCommand: vi.fn(),
    registerMarkdownTransformer: vi.fn(),
    get getSettings() {
      return settingsAccess();
    },
  } as unknown as ExtensionAPI;

  expect(() => thothTheme(pi)).not.toThrow();
  expect(settingsAccess).not.toHaveBeenCalled();
  expect(on).toHaveBeenCalledWith('session_start', expect.any(Function));
});
