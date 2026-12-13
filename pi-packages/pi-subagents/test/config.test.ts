import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import extension, {
  completionMessage,
  createSubagentsPanelKeyMatcher,
  resolveRegisteredToolDefinition,
  sendSubagentCompletionMessage,
} from '../index.js';
import {
  loadSubagents,
  parseFrontmatter,
  readSubagentsConfig,
  resolveEffectiveSubagentMode,
  subagentSourceWarnings,
} from '../src/config.js';
import {
  isSubagentsDebugEnabled,
  writeSubagentsDebugLog,
} from '../src/debug.js';
import {
  deriveErrorString,
  normalizeErrorMetadata,
  parseErrorMetadata,
  SubagentStructuredError,
  safeErrorMetadataDetails,
  serializeErrorMetadata,
} from '../src/error-metadata.js';
import {
  resolveSubagentHistoryDbPath,
  resolveSubagentsHistoryHome,
  SubagentHistoryStore,
} from '../src/history.js';
import { SubagentManager } from '../src/manager.js';
import {
  buildNonTuiModelProfilesMessage,
  createSubagentModelProfilesModal,
  globalSubagentsConfigPath,
  groupAvailableModelsByProvider,
  runSubagentModelsCommand,
} from '../src/model-profiles-ui.js';
import { resolveEffectiveSubagentProfile } from '../src/profile-resolver.js';
import {
  createSubagentsRenderLogger,
  DEFAULT_RENDER_DEBUG_LOG_PATH,
} from '../src/render-debug.js';
import { buildPrompt, ThreadSnapshotBuilder } from '../src/runner.js';
import {
  boundThreadSnapshot,
  isValidThreadSnapshot,
  registerSubagentRuntimeToolDefinition,
  renderThreadBody,
  resetPiComponentCacheForTests,
} from '../src/thread-view.js';
import {
  expandToolPatterns,
  matchesToolPattern,
} from '../src/tool-patterns.js';
import { registerSubagentTools } from '../src/tools.js';
import { readToolsFields } from '../src/tools-panel/frontmatter.js';
import type {
  EffectiveSubagentProfile,
  SubagentErrorMetadata,
  SubagentModelProfiles,
  SubagentRunner,
  SubagentTask,
} from '../src/types.js';
import { SubagentsHistoryPanel } from '../src/ui.js';

const require = createRequire(import.meta.url);

let tmp: string;
let oldAgentDir: string | undefined;
let oldHistoryDbPath: string | undefined;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-subagents-test-'));
  oldAgentDir = process.env.PI_CODING_AGENT_DIR;
  oldHistoryDbPath = process.env.PI_SUBAGENTS_HISTORY_DB_PATH;
  process.env.PI_CODING_AGENT_DIR = path.join(tmp, 'isolated-agent');
  process.env.PI_SUBAGENTS_HISTORY_DB_PATH = path.join(
    tmp,
    'global-agent',
    'subagents-history.sqlite',
  );
  fs.mkdirSync(path.join(tmp, '.pi', 'subagents'), { recursive: true });
});
afterEach(() => {
  if (oldAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = oldAgentDir;
  if (oldHistoryDbPath === undefined)
    delete process.env.PI_SUBAGENTS_HISTORY_DB_PATH;
  else process.env.PI_SUBAGENTS_HISTORY_DB_PATH = oldHistoryDbPath;
  fs.rmSync(tmp, { recursive: true, force: true });
});

function writeAgent(name: string, body = '# Agent\nhello') {
  fs.writeFileSync(
    path.join(tmp, '.pi', 'subagents', `${name}.md`),
    `---\nname: ${name}\ndescription: ${name} agent\ntools:\n  - read\n  - memory_search\n---\n${body}`,
  );
}

function mockRunner(delay = 0): SubagentRunner {
  return async ({ definition, task }) => {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    return {
      result: `${definition.name} handled ${task}`,
      model: 'mock/model',
      fallback_used: false,
    };
  };
}

function statusSnapshot(text: string) {
  return {
    version: 1 as const,
    source: 'events' as const,
    items: [{ type: 'status' as const, text }],
  };
}

function stripAnsi(text: string): string {
  return text
    .replace(/\u001b\[[0-9;]*m/g, '')
    .replace(/\u001b\][^\u001b]*(?:\u001b\\|\u0007)/g, '');
}

function renderText(
  snapshot: unknown,
  overrides: Partial<Parameters<typeof renderThreadBody>[1]> = {},
): string {
  const context = {
    cwd: tmp,
    visibleWidth: (text: string) => stripAnsi(text).length,
    truncateToWidth: (text: string, width: number) =>
      text.length > width ? `${text.slice(0, Math.max(0, width - 1))}…` : text,
    ...overrides,
  };
  return stripAnsi(renderThreadBody(snapshot, context).join('\n'))
    .replace(/\s+/g, ' ')
    .trim();
}

function withAgentDir<T>(agentDir: string, run: () => T): T {
  const old = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  try {
    return run();
  } finally {
    if (old === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = old;
  }
}

function readJsonl(file: string): any[] {
  return fs
    .readFileSync(file, 'utf8')
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

describe('config and workflow loading', () => {
  it('defaults history detail retention to 14 days and honors global/project non-negative numbers', () => {
    expect(readSubagentsConfig(tmp).history_detail_retention_days).toBe(14);
    const agentDir = process.env.PI_CODING_AGENT_DIR!;
    fs.mkdirSync(agentDir, { recursive: true });
    fs.writeFileSync(
      path.join(agentDir, 'subagents.json'),
      JSON.stringify({ history_detail_retention_days: 30 }),
    );
    expect(readSubagentsConfig(tmp).history_detail_retention_days).toBe(30);
    for (const [value, expected] of [
      [0, 0],
      [0.5, 0.5],
      [-1, 14],
      ['7', 14],
      [null, 14],
      [true, 14],
    ] as const) {
      fs.writeFileSync(
        path.join(tmp, '.pi', 'subagents.json'),
        JSON.stringify({ history_detail_retention_days: value }),
      );
      expect(readSubagentsConfig(tmp).history_detail_retention_days).toBe(
        expected,
      );
    }
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      '{"history_detail_retention_days":1e309}',
    );
    expect(readSubagentsConfig(tmp).history_detail_retention_days).toBe(14);
  });
  it('parses markdown agents with multiline or comma-separated inline tools', () => {
    const multiline = parseFrontmatter(
      '---\nname: analyst\ntools:\n  - read\n  - write\n---\n# Body',
    );
    expect(multiline.data.name).toBe('analyst');
    expect(multiline.data.tools).toEqual(['read', 'write']);
    expect(multiline.body).toContain('# Body');

    const inline = parseFrontmatter(
      '---\nname: analyst\ndescription: reads, writes, and reviews\ntools: read, write, bash\n---\n# Body',
    );
    expect(inline.data.description).toBe('reads, writes, and reviews');
    expect(inline.data.tools).toEqual(['read', 'write', 'bash']);
    expect(inline.body).toContain('# Body');
  });

  it('loads comma-separated inline tools as the effective allowlist', () => {
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents', 'worker.md'),
      `---\nname: worker\ntools: read, write, bash\n---\n# Worker`,
    );

    expect(
      loadSubagents(tmp).find((agent) => agent.name === 'worker')?.tools,
    ).toEqual(['read', 'write', 'bash']);
  });

  it.each([
    ['absent', '', []],
    ['empty value', 'disallowed_tools:\n', []],
    ['empty string', 'disallowed_tools: ""\n', []],
    ['empty list', 'disallowed_tools: []\n', []],
    ['quoted-key empty string', '"disallowed_tools": ""\n', []],
    ['quoted-key empty list', '"disallowed_tools": []\n', []],
    [
      'comma string',
      'disallowed_tools: ask_orchestrator, bash\n',
      ['ask_orchestrator', 'bash'],
    ],
    [
      'quoted comma string',
      'disallowed_tools: "ask_orchestrator, bash"\n',
      ['ask_orchestrator', 'bash'],
    ],
    [
      'quoted-key string',
      '"disallowed_tools": ask_orchestrator\n',
      ['ask_orchestrator'],
    ],
    [
      'quoted-key YAML list',
      '"disallowed_tools":\n  - ask_orchestrator\n  - bash\n',
      ['ask_orchestrator', 'bash'],
    ],
    [
      'single-quoted-key string',
      "'disallowed_tools': ask_orchestrator, bash\n",
      ['ask_orchestrator', 'bash'],
    ],
    [
      'single-quoted-key YAML list',
      "'disallowed_tools':\n  - ask_orchestrator\n  - bash\n",
      ['ask_orchestrator', 'bash'],
    ],
    [
      'YAML list',
      'disallowed_tools:\n  - ask_orchestrator\n  - bash\n',
      ['ask_orchestrator', 'bash'],
    ],
    [
      'flow list',
      'disallowed_tools: ["ask_orchestrator", bash]\n',
      ['ask_orchestrator', 'bash'],
    ],
    ['plain flow list', 'disallowed_tools: [a, b]\n', ['a', 'b']],
    [
      'commented list',
      'disallowed_tools: # exact names\n  - ask_orchestrator # child tool\n  - bash\n',
      ['ask_orchestrator', 'bash'],
    ],
    [
      'commented string with trailing colon',
      'disallowed_tools: ask_orchestrator # child tool:\n',
      ['ask_orchestrator'],
    ],
    [
      'CRLF list',
      'disallowed_tools:\r\n  - ask_orchestrator\r\n  - bash\r\n',
      ['ask_orchestrator', 'bash'],
    ],
  ])('loads %s disallowed_tools as exact denials', (_label, frontmatter, expected) => {
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents', 'worker.md'),
      `---\nname: worker\ntools: read\n${frontmatter}---\n# Worker`,
    );

    expect(loadSubagents(tmp)[0]).toMatchObject({ disallowed_tools: expected });
    expect(subagentSourceWarnings(tmp)).toEqual([]);
  });

  it.each([
    ['*', ['*']],
    ['read, ask_*', ['read', 'ask_*']],
  ])('preserves tools %s from valid YAML values', (tools, expected) => {
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents', 'worker.md'),
      `---\nname: worker\ndescription: "worker: reads and reviews"\ntools: ${JSON.stringify(tools)}\n"disallowed_tools": [ask_orchestrator]\n---\n# Worker`,
    );

    expect(loadSubagents(tmp)[0]).toMatchObject({
      description: 'worker: reads and reviews',
      tools: expected,
      disallowed_tools: ['ask_orchestrator'],
    });
    expect(subagentSourceWarnings(tmp)).toEqual([]);
  });

  it.each([
    'disallowed_tools: 42',
    'disallowed_tools: 0xFF',
    'disallowed_tools: .inf',
    'disallowed_tools: false',
    '"disallowed_tools": false',
    '"disallowed_tools": 42',
    '"disallowed_tools": null',
    '"disallowed_tools": {}',
    '"disallowed_tools": [ask_orchestrator, false]',
    '"disallowed_tools":\n  - ask_orchestrator:',
    '"disallowed_tools": ask_*',
    '"disallowed_tools": ["ask_*"]',
    "'disallowed_tools': false",
    'disallowed_tools: null',
    'disallowed_tools: {}',
    'disallowed_tools: ask_*',
    'disallowed_tools: [read, 42]',
    'disallowed_tools:\n  - read\n  - false',
    'disallowed_tools:\n  - read\n  - [bash]',
    'disallowed_tools:\n  - read\n  - nested: bash',
    'disallowed_tools:\n  - ask_orchestrator:',
    'disallowed_tools:\n  nested: bash',
    'disallowed_tools:\n  - read\n    nested: bash',
    'disallowed_tools: read\n  - bash',
    'disallowed_tools: read\ndisallowed_tools: bash',
    'disallowed_tools:\n  -',
    'disallowed_tools: "[read]"',
    'disallowed_tools: "read',
    'disallowed_tools:\n  - read\n    - bash',
    'disallowed_tools:\n  - null',
  ])('fails closed with a source diagnostic for malformed denials: %s', (frontmatter) => {
    const agentDir = path.join(tmp, 'global-agent');
    fs.mkdirSync(path.join(agentDir, 'subagents'), { recursive: true });
    fs.writeFileSync(
      path.join(agentDir, 'subagents', 'worker.md'),
      '---\nname: worker\ntools: read\n---\nGlobal worker',
    );
    const file = path.join(tmp, '.pi', 'subagents', 'worker.md');
    fs.writeFileSync(
      file,
      `---\nname: worker\n${frontmatter}\n---\nProject worker`,
    );
    withAgentDir(agentDir, () => {
      expect(loadSubagents(tmp)).toEqual([]);
      expect(subagentSourceWarnings(tmp)).toEqual([
        expect.stringContaining('invalid frontmatter'),
      ]);
      expect(subagentSourceWarnings(tmp)[0]).toContain(file);
      expect(subagentSourceWarnings(tmp)[0]).toContain('worker');
    });
  });

  it('parses Windows CRLF frontmatter', () => {
    const parsed = parseFrontmatter(
      '---\r\nname: analyst\r\ntools: read, write\r\n---\r\n# Body',
    );

    expect(parsed.data.name).toBe('analyst');
    expect(parsed.data.tools).toEqual(['read', 'write']);
    expect(parsed.body).toBe('# Body');
  });

  it('parses fallback_models from definition frontmatter and default_fallback_models from config', () => {
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents', 'analyst.md'),
      `---\nname: analyst\ndescription: analyst agent\nmodel: openai/gpt-5.2\nfallback_models:\n  - anthropic/claude-sonnet-4-5\n  - bogus\n  - openrouter/a/b\n  - anthropic/claude-sonnet-4-5\n---\n# Agent`,
    );
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({
        default_fallback_models: ['google/gemini', 'nope', 'google/gemini'],
      }),
    );
    expect(loadSubagents(tmp)[0].fallback_models).toEqual([
      { provider: 'anthropic', id: 'claude-sonnet-4-5' },
      { provider: 'openrouter', id: 'a/b' },
    ]);
    expect(readSubagentsConfig(tmp).default_fallback_models).toEqual([
      { provider: 'google', id: 'gemini' },
    ]);
  });

  it('leaves fallback models undefined when unconfigured', () => {
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents', 'analyst.md'),
      `---\nname: analyst\ndescription: analyst agent\n---\n# Agent`,
    );
    expect(loadSubagents(tmp)[0].fallback_models).toBeUndefined();
    expect(readSubagentsConfig(tmp).default_fallback_models).toBeUndefined();
  });

  it('loads agent names from markdown files and config default model/effort', () => {
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents', 'analyst.md'),
      `---\nname: analyst\ndescription: analyst agent\nmodel: anthropic/claude-sonnet-4-5\neffort: high\ntools:\n  - read\n---\n# Agent`,
    );
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({
        default_model: 'openai/gpt-5.2',
        default_effort: 'medium',
        stall_timeout_ms: 10,
      }),
    );
    const agents = loadSubagents(tmp);
    const config = readSubagentsConfig(tmp);
    expect(agents.map((a) => a.name)).toEqual(['analyst']);
    expect(agents[0].model).toEqual({
      provider: 'anthropic',
      id: 'claude-sonnet-4-5',
    });
    expect(agents[0].effort).toBe('high');
    expect(config.default_model).toEqual({ provider: 'openai', id: 'gpt-5.2' });
    expect(config.default_effort).toBe('medium');
    expect(config.stall_timeout_ms).toBe(10);
  });

  it('parses model ids that contain slashes by splitting on the first separator', () => {
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents', 'analyst.md'),
      `---\nname: analyst\ndescription: analyst agent\nmodel: openrouter/stealth/ox-alpha\n---\n# Agent`,
    );
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({ default_model: 'openrouter/meta-llama/llama-4-scout' }),
    );
    const agents = loadSubagents(tmp);
    const config = readSubagentsConfig(tmp);
    expect(agents[0].model).toEqual({
      provider: 'openrouter',
      id: 'stealth/ox-alpha',
    });
    expect(config.default_model).toEqual({
      provider: 'openrouter',
      id: 'meta-llama/llama-4-scout',
    });
  });

  it.each([
    'task',
    'background',
    'sidecar',
    { invalid: true },
  ])('silently ignores legacy default_mode in global and project config: %j', (value) => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const agentDir = path.join(tmp, 'global-agent');
    fs.mkdirSync(agentDir, { recursive: true });
    fs.writeFileSync(
      path.join(agentDir, 'subagents.json'),
      JSON.stringify({ default_mode: value }),
    );

    try {
      withAgentDir(agentDir, () => {
        expect(readSubagentsConfig(tmp)).not.toHaveProperty('default_mode');
        fs.writeFileSync(
          path.join(tmp, '.pi', 'subagents.json'),
          JSON.stringify({ default_mode: value }),
        );
        expect(readSubagentsConfig(tmp)).not.toHaveProperty('default_mode');
        expect(warning).not.toHaveBeenCalled();
      });
    } finally {
      warning.mockRestore();
    }
  });

  it('inherits global isolation unless the project explicitly sets it', () => {
    expect(readSubagentsConfig(tmp).isolation).toBe('process');
    const agentDir = path.join(tmp, 'global-agent');
    fs.mkdirSync(agentDir, { recursive: true });
    fs.writeFileSync(
      path.join(agentDir, 'subagents.json'),
      JSON.stringify({ isolation: 'inline' }),
    );
    withAgentDir(agentDir, () => {
      expect(readSubagentsConfig(tmp).isolation).toBe('inline');
      fs.writeFileSync(
        path.join(tmp, '.pi', 'subagents.json'),
        JSON.stringify({ isolation: 'process' }),
      );
      expect(readSubagentsConfig(tmp).isolation).toBe('process');
    });
  });

  it.each([
    ['other'],
    ['PROCESS'],
    [false],
    [null],
    [['process']],
  ])('rejects invalid isolation %j with a config warning', (isolation) => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      fs.writeFileSync(
        path.join(tmp, '.pi', 'subagents.json'),
        JSON.stringify({ isolation }),
      );
      expect(readSubagentsConfig(tmp).isolation).toBe('process');
      expect(warning).toHaveBeenCalledWith(
        expect.stringMatching(/^subagents: isolation.*process.*inline/),
      );
    } finally {
      warning.mockRestore();
    }
  });

  it('defaults lifecycle passthrough to bridges, background jobs, fast variants and image generation and lets project arrays replace global arrays', () => {
    expect(readSubagentsConfig(tmp).lifecycle_passthrough).toEqual([
      '@thoth-agents/pi-claude-bridge',
      '@thoth-agents/pi-antigravity-bridge',
      '@thoth-agents/pi-junie-bridge',
      '@thoth-agents/pi-background-tasks',
      '@thoth-agents/pi-openai-fast',
      '@thoth-agents/pi-image-gen',
    ]);
    const agentDir = path.join(tmp, 'global-agent');
    fs.mkdirSync(agentDir, { recursive: true });
    fs.writeFileSync(
      path.join(agentDir, 'subagents.json'),
      JSON.stringify({ lifecycle_passthrough: ['@fixture/global'] }),
    );
    withAgentDir(agentDir, () => {
      expect(readSubagentsConfig(tmp).lifecycle_passthrough).toEqual([
        '@fixture/global',
      ]);
      fs.writeFileSync(
        path.join(tmp, '.pi', 'subagents.json'),
        JSON.stringify({ lifecycle_passthrough: ['@fixture/project'] }),
      );
      expect(readSubagentsConfig(tmp).lifecycle_passthrough).toEqual([
        '@fixture/project',
      ]);
      fs.writeFileSync(
        path.join(tmp, '.pi', 'subagents.json'),
        JSON.stringify({ lifecycle_passthrough: [] }),
      );
      expect(readSubagentsConfig(tmp).lifecycle_passthrough).toEqual([]);
    });
  });

  it('rejects the adaptive-root package from lifecycle passthrough with a warning', () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      fs.writeFileSync(
        path.join(tmp, '.pi', 'subagents.json'),
        JSON.stringify({
          lifecycle_passthrough: ['@fixture/trusted', 'thoth-agents'],
        }),
      );
      expect(readSubagentsConfig(tmp).lifecycle_passthrough).toEqual([
        '@fixture/trusted',
      ]);
      expect(warning).toHaveBeenCalledWith(
        expect.stringMatching(/lifecycle_passthrough.*thoth-agents/),
      );
    } finally {
      warning.mockRestore();
    }
  });

  it('warns and ignores non-string lifecycle passthrough entries without coercion', () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      fs.writeFileSync(
        path.join(tmp, '.pi', 'subagents.json'),
        JSON.stringify({
          lifecycle_passthrough: ['@fixture/valid', 42, null, {}],
        }),
      );
      expect(readSubagentsConfig(tmp).lifecycle_passthrough).toEqual([
        '@fixture/valid',
      ]);
      expect(warning).toHaveBeenCalledWith(
        expect.stringContaining('lifecycle_passthrough'),
      );
      warning.mockClear();
      fs.writeFileSync(
        path.join(tmp, '.pi', 'subagents.json'),
        JSON.stringify({ lifecycle_passthrough: '@fixture/not-an-array' }),
      );
      expect(readSubagentsConfig(tmp).lifecycle_passthrough).toEqual([]);
      expect(warning).toHaveBeenCalledWith(
        expect.stringContaining('lifecycle_passthrough'),
      );
    } finally {
      warning.mockRestore();
    }
  });

  it('runs in background unless the invocation explicitly requests task mode', () => {
    expect(resolveEffectiveSubagentMode({})).toBe('background');
    expect(resolveEffectiveSubagentMode({ invocationMode: 'background' })).toBe(
      'background',
    );
    expect(resolveEffectiveSubagentMode({ invocationMode: 'task' })).toBe(
      'task',
    );
  });

  it('enables orchestrator channels by default and cascades the reply timeout and feature gate', () => {
    expect(readSubagentsConfig(tmp)).toMatchObject({
      enable_ask_orchestrator: true,
      enable_notify_orchestrator: true,
      ask_timeout_ms: 600000,
    });
    const agentDir = path.join(tmp, 'global-agent');
    fs.mkdirSync(agentDir, { recursive: true });
    fs.writeFileSync(
      path.join(agentDir, 'subagents.json'),
      JSON.stringify({
        enable_ask_orchestrator: false,
        enable_notify_orchestrator: false,
        ask_timeout_ms: 12000,
      }),
    );
    withAgentDir(agentDir, () => {
      expect(readSubagentsConfig(tmp)).toMatchObject({
        enable_ask_orchestrator: false,
        enable_notify_orchestrator: false,
        ask_timeout_ms: 12000,
      });
      fs.writeFileSync(
        path.join(tmp, '.pi', 'subagents.json'),
        JSON.stringify({
          enable_ask_orchestrator: true,
          enable_notify_orchestrator: true,
          ask_timeout_ms: 2500,
        }),
      );
      expect(readSubagentsConfig(tmp)).toMatchObject({
        enable_ask_orchestrator: true,
        enable_notify_orchestrator: true,
        ask_timeout_ms: 2500,
      });
    });
  });

  it.each([
    0,
    -1,
    1.5,
    'invalid',
    null,
  ])('falls back for invalid ask_timeout_ms %s', (value) => {
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({ ask_timeout_ms: value }),
    );
    expect(readSubagentsConfig(tmp).ask_timeout_ms).toBe(600000);
  });

  it('loads enable_continue through the global/project config cascade with a default of false', () => {
    expect(readSubagentsConfig(tmp).enable_continue).toBe(false);

    const agentDir = path.join(tmp, 'global-agent');
    fs.mkdirSync(agentDir, { recursive: true });
    fs.writeFileSync(
      path.join(agentDir, 'subagents.json'),
      JSON.stringify({ enable_continue: true }),
    );

    withAgentDir(agentDir, () => {
      expect(readSubagentsConfig(tmp).enable_continue).toBe(true);

      fs.writeFileSync(
        path.join(tmp, '.pi', 'subagents.json'),
        JSON.stringify({}),
      );
      expect(readSubagentsConfig(tmp).enable_continue).toBe(true);

      fs.writeFileSync(
        path.join(tmp, '.pi', 'subagents.json'),
        JSON.stringify({ enable_continue: false }),
      );
      expect(readSubagentsConfig(tmp).enable_continue).toBe(false);

      fs.writeFileSync(
        path.join(tmp, '.pi', 'subagents.json'),
        JSON.stringify({ enable_continue: true }),
      );
      expect(readSubagentsConfig(tmp).enable_continue).toBe(true);
    });
  });

  it.each([
    'task',
    'background',
    'sidecar',
    '{}',
  ])('silently ignores legacy subagent_mode frontmatter: %s', (value) => {
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents', 'analyst.md'),
      `---
name: analyst
subagent_mode: ${value}
tools: read
---
# Agent`,
    );
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const agents = loadSubagents(tmp);
      expect(agents).toHaveLength(1);
      expect(agents[0]).not.toHaveProperty('subagent_mode');
      expect(subagentSourceWarnings(tmp)).toEqual([]);
      expect(warning).not.toHaveBeenCalled();
    } finally {
      warning.mockRestore();
    }
  });

  it.each([
    'task',
    'background',
    'sidecar',
    '{}',
  ])('tools panel ignores legacy subagent_mode frontmatter: %s', (value) => {
    expect(
      readToolsFields(
        `---\nsubagent_mode: ${value}\ntools: read\n---\n# Agent`,
      ),
    ).toEqual({ tools: ['read'] });
  });

  it('defaults, cascades, normalizes and floors tool stall budgets', () => {
    expect(readSubagentsConfig(tmp).tool_stall_timeout_ms).toBe(900000);
    const agentDir = process.env.PI_CODING_AGENT_DIR!;
    fs.mkdirSync(agentDir, { recursive: true });
    fs.writeFileSync(
      path.join(agentDir, 'subagents.json'),
      JSON.stringify({ tool_stall_timeout_ms: 7000 }),
    );
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({ stall_timeout_ms: 1000 }),
    );
    expect(readSubagentsConfig(tmp).tool_stall_timeout_ms).toBe(7000);
    for (const [value, expected] of [
      [8000, 8000],
      ['2345', 2345],
      [3456.9, 3456],
      [0.5, 1000],
      [-1, 900000],
      [0, 900000],
      [null, 900000],
      ['bad', 900000],
      ['Infinity', 900000],
    ] as const) {
      fs.writeFileSync(
        path.join(tmp, '.pi', 'subagents.json'),
        JSON.stringify({
          stall_timeout_ms: 1000,
          tool_stall_timeout_ms: value,
        }),
      );
      expect(readSubagentsConfig(tmp).tool_stall_timeout_ms).toBe(expected);
    }
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({ stall_timeout_ms: 1000000 }),
    );
    expect(readSubagentsConfig(tmp).tool_stall_timeout_ms).toBe(1000000);
  });

  it('defaults the stall suspension safety ceiling to fifteen minutes', () => {
    expect(readSubagentsConfig(tmp).stall_suspend_max_ms).toBe(900000);
  });

  it.each([
    [-1, 900000],
    [0, 900000],
    [null, 900000],
    ['bad', 900000],
    ['Infinity', 900000],
    [1234, 1234],
    ['2345', 2345],
    [3456.9, 3456],
    [0.5, 1],
  ])('normalizes stall suspension ceiling %j to %i like stall inactivity', (value, expected) => {
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({ stall_suspend_max_ms: value }),
    );
    expect(readSubagentsConfig(tmp).stall_suspend_max_ms).toBe(expected);
  });

  it('cascades the stall suspension ceiling from global to project config', () => {
    const agentDir = process.env.PI_CODING_AGENT_DIR!;
    fs.mkdirSync(agentDir, { recursive: true });
    fs.writeFileSync(
      path.join(agentDir, 'subagents.json'),
      JSON.stringify({ stall_suspend_max_ms: 7000 }),
    );
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({ stall_timeout_ms: 1000 }),
    );
    expect(readSubagentsConfig(tmp).stall_suspend_max_ms).toBe(7000);
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({ stall_suspend_max_ms: 8000 }),
    );
    expect(readSubagentsConfig(tmp).stall_suspend_max_ms).toBe(8000);
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({ stall_suspend_max_ms: -1 }),
    );
    expect(readSubagentsConfig(tmp).stall_suspend_max_ms).toBe(900000);
  });

  it('normalizes and cascades bounded timeout settings', () => {
    expect(readSubagentsConfig(tmp)).toMatchObject({
      timeout_ms: 1800000,
      timeout_warning_ms: 180000,
      max_total_timeout_ms: 3600000,
      max_timeout_extensions: 3,
    });
    fs.mkdirSync(process.env.PI_CODING_AGENT_DIR!, { recursive: true });
    fs.writeFileSync(
      path.join(process.env.PI_CODING_AGENT_DIR!, 'subagents.json'),
      JSON.stringify({ timeout_warning_ms: 10, max_timeout_extensions: 2 }),
    );
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({
        timeout_ms: 100,
        timeout_warning_ms: 100,
        max_total_timeout_ms: 50,
      }),
    );
    expect(readSubagentsConfig(tmp)).toMatchObject({
      timeout_warning_ms: 0,
      max_total_timeout_ms: 100,
      max_timeout_extensions: 2,
    });
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({
        timeout_warning_ms: 'bad',
        max_total_timeout_ms: -1,
        max_timeout_extensions: -1,
      }),
    );
    expect(readSubagentsConfig(tmp)).toMatchObject({
      timeout_warning_ms: 180000,
      max_total_timeout_ms: 3600000,
      max_timeout_extensions: 3,
    });
  });

  it('defaults to the native Pi tools and minimal memory-read tools', () => {
    expect(readSubagentsConfig(tmp).default_tools).toEqual([
      'read',
      'bash',
      'edit',
      'write',
      'grep',
      'find',
      'ls',
      'mem_recall',
      'mem_get',
    ]);
  });

  it.each([
    ['omitted', ''],
    ['empty', 'tools: []\n'],
  ])('resolves %s definition tools through the default_tools cascade', (_label, tools) => {
    const globalDir = process.env.PI_CODING_AGENT_DIR!;
    fs.mkdirSync(path.join(globalDir, 'agents'), { recursive: true });
    fs.writeFileSync(
      path.join(globalDir, 'agents', 'global.md'),
      `---\nname: global\n${tools}---\nGlobal agent`,
    );
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents', 'local.md'),
      `---\nname: local\n${tools}---\nLocal agent`,
    );
    expect(loadSubagents(tmp).map((agent) => agent.tools)).toEqual([
      [
        'read',
        'bash',
        'edit',
        'write',
        'grep',
        'find',
        'ls',
        'mem_recall',
        'mem_get',
      ],
      [
        'read',
        'bash',
        'edit',
        'write',
        'grep',
        'find',
        'ls',
        'mem_recall',
        'mem_get',
      ],
    ]);

    fs.writeFileSync(
      path.join(globalDir, 'subagents.json'),
      JSON.stringify({ default_tools: ['read', 'grep', 'subagent_run'] }),
    );
    expect(loadSubagents(tmp).map((agent) => agent.tools)).toEqual([
      ['read', 'grep'],
      ['read', 'grep'],
    ]);

    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({ default_tools: ['bash', 'mem_get'] }),
    );
    expect(loadSubagents(tmp).map((agent) => agent.tools)).toEqual([
      ['bash', 'mem_get'],
      ['bash', 'mem_get'],
    ]);

    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({ default_tools: [] }),
    );
    expect(loadSubagents(tmp).map((agent) => agent.tools)).toEqual([[], []]);
  });

  it('falls back for invalid numeric config values', () => {
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({
        max_concurrency: 'bad',
        timeout_ms: 'bad',
        stall_timeout_ms: -1,
      }),
    );
    const config = readSubagentsConfig(tmp);
    expect(config.max_concurrency).toBe(5);
    expect(config.timeout_ms).toBe(1800000);
    expect(config.stall_timeout_ms).toBe(240000);
  });

  it('loads global subagents and lets project-local agents/config override them', () => {
    const agentDir = path.join(tmp, 'global-agent');
    fs.mkdirSync(path.join(agentDir, 'subagents'), { recursive: true });
    fs.writeFileSync(
      path.join(agentDir, 'subagents', 'analyst.md'),
      `---\nname: analyst\ndescription: global analyst\ntools:\n  - read\n---\n# Global Analyst`,
    );
    fs.writeFileSync(
      path.join(agentDir, 'subagents', 'reviewer.md'),
      `---\nname: reviewer\ndescription: global reviewer\ntools:\n  - read\n---\n# Global Reviewer`,
    );
    fs.writeFileSync(
      path.join(agentDir, 'subagents.json'),
      JSON.stringify({ max_concurrency: 1, default_tools: ['read'] }),
    );
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents', 'analyst.md'),
      `---\nname: analyst\ndescription: project analyst\ntools:\n  - memory_search\n---\n# Project Analyst`,
    );
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({ max_concurrency: 2 }),
    );
    const old = process.env.PI_CODING_AGENT_DIR;
    process.env.PI_CODING_AGENT_DIR = agentDir;
    const agents = loadSubagents(tmp);
    const config = readSubagentsConfig(tmp);
    if (old === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = old;
    expect(agents.map((a) => `${a.name}:${a.description}`).sort()).toEqual([
      'analyst:project analyst',
      'reviewer:global reviewer',
    ]);
    expect(config.max_concurrency).toBe(2);
    expect(config.default_tools).toEqual(['read']);
  });

  it('loads agents and subagents sources with project-local definitions taking precedence', () => {
    const agentDir = path.join(tmp, 'global-agent');
    fs.mkdirSync(path.join(agentDir, 'agents'), { recursive: true });
    fs.mkdirSync(path.join(agentDir, 'subagents'), { recursive: true });
    fs.mkdirSync(path.join(tmp, '.pi', 'agents'), { recursive: true });
    fs.writeFileSync(
      path.join(agentDir, 'agents', 'shared.md'),
      `---\nname: shared\ndescription: global agents shared\ntools:\n  - read\n---\n# Global Agents Shared`,
    );
    fs.writeFileSync(
      path.join(agentDir, 'subagents', 'shared.md'),
      `---\nname: shared\ndescription: global subagents shared\ntools:\n  - read\n---\n# Global Subagents Shared`,
    );
    fs.writeFileSync(
      path.join(agentDir, 'agents', 'global-only.md'),
      `---\nname: global-only\ndescription: global agents only\ntools:\n  - read\n---\n# Global Agents Only`,
    );
    fs.writeFileSync(
      path.join(tmp, '.pi', 'agents', 'shared.md'),
      `---\nname: shared\ndescription: project agents shared\ntools:\n  - read\n---\n# Project Agents Shared`,
    );
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents', 'shared.md'),
      `---\nname: shared\ndescription: project subagents shared\ntools:\n  - read\n---\n# Project Subagents Shared`,
    );
    fs.writeFileSync(
      path.join(tmp, '.pi', 'agents', 'project-only.md'),
      `---\nname: project-only\ndescription: project agents only\ntools:\n  - read\n---\n# Project Agents Only`,
    );

    const agents = withAgentDir(agentDir, () => loadSubagents(tmp));

    expect(agents.map((a) => `${a.name}:${a.description}`).sort()).toEqual([
      'global-only:global agents only',
      'project-only:project agents only',
      'shared:project subagents shared',
    ]);
  });

  it('blocks ambiguous mixed tools definitions and reports the affected subagent', () => {
    const agentDir = path.join(tmp, 'global-agent');
    fs.mkdirSync(path.join(agentDir, 'subagents'), { recursive: true });
    fs.writeFileSync(
      path.join(agentDir, 'subagents', 'worker.md'),
      `---\nname: worker\ntools:\n  - read\n---\n# Global Worker`,
    );
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents', 'worker.md'),
      `---\nname: worker\ntools: read, write\n  - bash\n---\n# Project Worker`,
    );

    const agents = withAgentDir(agentDir, () => loadSubagents(tmp));
    const warnings = withAgentDir(agentDir, () => subagentSourceWarnings(tmp));

    expect(agents.find((agent) => agent.name === 'worker')).toBeUndefined();
    expect(warnings).toContainEqual(
      expect.stringContaining('Subagent "worker"'),
    );
    expect(warnings).toContainEqual(
      expect.stringContaining(path.join(tmp, '.pi', 'subagents', 'worker.md')),
    );
    expect(warnings).toContainEqual(
      expect.stringContaining(
        'choose either comma-separated inline tools or a multiline YAML tools list',
      ),
    );
    expect(warnings).toContainEqual(expect.stringContaining('not loaded'));
  });

  it('blocks repeated tools declarations that use both supported formats', () => {
    const filePath = path.join(tmp, '.pi', 'subagents', 'worker.md');
    fs.writeFileSync(
      filePath,
      `---\nname: worker\ntools: read, write\ntools:\n  - bash\n---\n# Worker`,
    );

    expect(
      loadSubagents(tmp).find((agent) => agent.name === 'worker'),
    ).toBeUndefined();
    expect(subagentSourceWarnings(tmp)).toContainEqual(
      expect.stringContaining('Subagent "worker"'),
    );
  });

  it('reports duplicate names between agents and subagents at the same scope', () => {
    const agentDir = path.join(tmp, 'global-agent');
    fs.mkdirSync(path.join(agentDir, 'agents'), { recursive: true });
    fs.mkdirSync(path.join(agentDir, 'subagents'), { recursive: true });
    fs.mkdirSync(path.join(tmp, '.pi', 'agents'), { recursive: true });
    fs.writeFileSync(
      path.join(agentDir, 'agents', 'dup.md'),
      `---\nname: dup\ndescription: global agents dup\n---\n# Dup`,
    );
    fs.writeFileSync(
      path.join(agentDir, 'subagents', 'dup.md'),
      `---\nname: dup\ndescription: global subagents dup\n---\n# Dup`,
    );
    fs.writeFileSync(
      path.join(tmp, '.pi', 'agents', 'local-dup.md'),
      `---\nname: local-dup\ndescription: project agents dup\n---\n# Dup`,
    );
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents', 'local-dup.md'),
      `---\nname: local-dup\ndescription: project subagents dup\n---\n# Dup`,
    );

    const warnings = withAgentDir(agentDir, () => subagentSourceWarnings(tmp));

    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toContain('global');
    expect(warnings[0]).toContain('dup');
    expect(warnings[0]).toContain('agents');
    expect(warnings[0]).toContain('subagents');
    expect(warnings[1]).toContain('project');
    expect(warnings[1]).toContain('local-dup');
  });

  it('ignores obsolete model_profiles in subagents.json', () => {
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({ model_profiles: { analyst: { effort: 'max' } } }),
    );
    expect(readSubagentsConfig(tmp)).not.toHaveProperty('model_profiles');
  });

  it('defaults nested subagent sessions to lean resources and preserves legacy config behavior', () => {
    const agentDir = path.join(tmp, 'isolated-global-agent');
    fs.mkdirSync(agentDir, { recursive: true });
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({
        default_model: 'openai/gpt-5.2',
        default_effort: 'medium',
        timeout_ms: 123,
        stall_timeout_ms: 45,
        max_concurrency: 3,
        default_tools: ['read', 'subagent_run', 'memory_search'],
      }),
    );

    const config = withAgentDir(agentDir, () => readSubagentsConfig(tmp));

    expect(config).not.toHaveProperty('model_profiles');
    expect(config.default_model).toEqual({ provider: 'openai', id: 'gpt-5.2' });
    expect(config.default_effort).toBe('medium');
    expect(config.timeout_ms).toBe(123);
    expect(config.stall_timeout_ms).toBe(45);
    expect(config.max_concurrency).toBe(3);
    expect(config.default_tools).toEqual(['read', 'memory_search']);
    expect(config.session_resources).toBe('lean');
    expect(config.lean_skills).toBe(true);
  });

  it('project lean_skills overrides global and definitions carry a skill list', () => {
    const agentDir = path.join(tmp, 'catalog-global');
    fs.mkdirSync(agentDir, { recursive: true });
    fs.writeFileSync(
      path.join(agentDir, 'subagents.json'),
      JSON.stringify({ lean_skills: false }),
    );
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({ lean_skills: true }),
    );
    fs.mkdirSync(path.join(tmp, '.pi', 'subagents'), { recursive: true });
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents', 'catalog.md'),
      `---
name: catalog
skills: [tdd, "review-*"]
---
Specialist`,
    );
    withAgentDir(agentDir, () => {
      expect(readSubagentsConfig(tmp).lean_skills).toBe(true);
      expect(
        loadSubagents(tmp).find((agent) => agent.name === 'catalog')?.skills,
      ).toEqual(['tdd', 'review-*']);
      fs.writeFileSync(path.join(tmp, '.pi', 'subagents.json'), '{}');
      expect(readSubagentsConfig(tmp).lean_skills).toBe(false);
    });
  });

  it('allows explicitly opting nested subagent sessions back into full resource loading', () => {
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({ session_resources: 'full' }),
    );

    expect(readSubagentsConfig(tmp).session_resources).toBe('full');

    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({ sessionResources: 'full' }),
    );

    expect(readSubagentsConfig(tmp).session_resources).toBe('full');

    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({ session_resources: 'invalid' }),
    );

    expect(readSubagentsConfig(tmp).session_resources).toBe('lean');
  });

  it('ignores legacy ui mode config values', () => {
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({ mode: 'claude' }),
    );
    expect(readSubagentsConfig(tmp)).not.toHaveProperty('mode');

    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({ mode: 'opencode' }),
    );
    expect(readSubagentsConfig(tmp)).not.toHaveProperty('mode');

    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({ mode: 'invalid' }),
    );
    expect(readSubagentsConfig(tmp)).not.toHaveProperty('mode');
  });

  it('supports configurable background handoff shortcuts with ctrl+h fallback', () => {
    expect(readSubagentsConfig(tmp).background_handoff_shortcut).toBe('ctrl+h');

    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({ background_handoff_shortcut: 'ctrl+b' }),
    );
    expect(readSubagentsConfig(tmp).background_handoff_shortcut).toBe('ctrl+b');

    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({ backgroundHandoffShortcut: 'CTRL+X' }),
    );
    expect(readSubagentsConfig(tmp).background_handoff_shortcut).toBe('ctrl+x');

    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({ background_handoff_shortcut: 'alt+b' }),
    );
    expect(readSubagentsConfig(tmp).background_handoff_shortcut).toBe('ctrl+h');
  });

  it('supports configurable history and detail cancel shortcuts', () => {
    expect(readSubagentsConfig(tmp).history_panel_shortcut).toBe('ctrl+,');
    expect(readSubagentsConfig(tmp).detail_cancel_shortcut).toBe('x');

    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({
        history_panel_shortcut: 'CTRL+P',
        detail_cancel_shortcut: 'x',
      }),
    );
    expect(readSubagentsConfig(tmp).history_panel_shortcut).toBe('ctrl+p');
    expect(readSubagentsConfig(tmp).detail_cancel_shortcut).toBe('x');

    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({
        history_panel_shortcut: 'ctrl+shift+,',
        detailCancelShortcut: 'CTRL+SHIFT+Q',
      }),
    );
    expect(readSubagentsConfig(tmp).history_panel_shortcut).toBe(
      'ctrl+shift+,',
    );
    expect(readSubagentsConfig(tmp).detail_cancel_shortcut).toBe(
      'ctrl+shift+q',
    );

    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({
        historyPanelShortcut: 'shift+alt+,',
        detailCancelShortcut: 'alt+w',
      }),
    );
    expect(readSubagentsConfig(tmp).history_panel_shortcut).toBe('shift+alt+,');
    expect(readSubagentsConfig(tmp).detail_cancel_shortcut).toBe('x');

    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({
        historyPanelShortcut: 'plain',
        detailCancelShortcut: 'alt+w',
      }),
    );
    expect(readSubagentsConfig(tmp).history_panel_shortcut).toBe('ctrl+,');
    expect(readSubagentsConfig(tmp).detail_cancel_shortcut).toBe('x');
  });

  it('filters delegation tools from subagent tool allowlists', () => {
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents', 'analyst.md'),
      `---\nname: analyst\ntools:\n  - read\n  - subagent_run\n  - subagent_result\n  - subagent_extend\n  - memory_search\n---\n# Agent`,
    );
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({
        default_tools: [
          'read',
          'subagent_run',
          'subagent_extend',
          'memory_search',
        ],
      }),
    );
    const agents = loadSubagents(tmp);
    const config = readSubagentsConfig(tmp);
    expect(agents[0].tools).toEqual(['read', 'memory_search']);
    expect(config.default_tools).toEqual(['read', 'memory_search']);
  });

  it('allows sdd agents to receive memory write tools while still blocking delegation tools', () => {
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents', 'sdd-explore.md'),
      `---\nname: sdd-explore\ntools:\n  - read\n  - memory_search\n  - memory_get\n  - memory_add\n  - memory_update\n  - subagent_run\n---\n# SDD Explore`,
    );
    const agents = loadSubagents(tmp);
    expect(agents[0].tools).toEqual([
      'read',
      'memory_search',
      'memory_get',
      'memory_add',
      'memory_update',
    ]);
  });

  it('keeps wildcard entries in config and expands them against registered tools', () => {
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents', 'worker.md'),
      `---\nname: worker\ntools: tool_*, read, subagent_*\n---\n# Worker`,
    );
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({ default_tools: ['context7_*', 'read'] }),
    );

    expect(
      loadSubagents(tmp).find((agent) => agent.name === 'worker')?.tools,
    ).toEqual(['tool_*', 'read']);
    expect(readSubagentsConfig(tmp).default_tools).toEqual([
      'context7_*',
      'read',
    ]);
    expect(
      expandToolPatterns(
        ['tool_*', 'read', 'subagent_*'],
        ['tool_lookup', 'tool_write', 'subagent_run', 'read'],
      ),
    ).toEqual(['tool_lookup', 'tool_write', 'read']);
    expect(expandToolPatterns(['tool_*'], ['read'])).toEqual([]);
    expect(
      expandToolPatterns(
        ['*'],
        [
          'read',
          'AskClaude',
          'AskAntigravity',
          'ask_user_question',
          'todo',
          'subagent_run',
        ],
      ),
    ).toEqual([
      'read',
      'AskClaude',
      'AskAntigravity',
      'ask_user_question',
      'todo',
    ]);
    expect(expandToolPatterns(['*'], [])).toEqual([]);
    expect(expandToolPatterns(['AskClaude', 'AskAntigravity'])).toEqual([
      'AskClaude',
      'AskAntigravity',
    ]);
    expect(matchesToolPattern('tool_lookup', 'tool_*')).toBe(true);
    expect(matchesToolPattern('tool_lookup', 'tool_?')).toBe(false);
  });

  it.each([
    'ask_orchestrator',
    'ask_user_question',
    'todo',
    'AskClaude',
    'AskAntigravity',
    'bg_delegate',
    'bg_run_pi_attested',
    'bg_result',
    'fusion_reason',
    'fusion_investigate',
    'fusion_research',
    'fusion_validate',
  ])('keeps non-native tool %s selectable under the * glob', (toolName) => {
    expect(expandToolPatterns(['*'], ['read', toolName, 'bash'])).toEqual([
      'read',
      toolName,
      'bash',
    ]);
    expect(expandToolPatterns(['*', 'read'], [toolName])).toEqual([
      toolName,
      'read',
    ]);
  });

  it('keeps delegation tools selectable through explicit lists', () => {
    const delegationTools = [
      'AskClaude',
      'AskAntigravity',
      'bg_delegate',
      'bg_run_pi_attested',
      'bg_result',
      'fusion_reason',
      'fusion_investigate',
      'fusion_research',
      'fusion_validate',
    ];
    expect(
      expandToolPatterns(
        [...delegationTools, 'subagent_run', 'ask_user_question', 'todo'],
        [],
      ),
    ).toEqual([...delegationTools, 'ask_user_question', 'todo']);
  });

  it.each([
    {
      pattern: 'bg_*',
      expected: ['bg_delegate', 'bg_run_pi_attested', 'bg_result'],
    },
    {
      pattern: 'fusion_*',
      expected: [
        'fusion_reason',
        'fusion_investigate',
        'fusion_research',
        'fusion_validate',
      ],
    },
  ])('keeps delegation tools selectable through $pattern', ({
    pattern,
    expected,
  }) => {
    expect(
      expandToolPatterns(
        [pattern],
        [
          'read',
          'bg_delegate',
          'bg_run_pi_attested',
          'bg_result',
          'fusion_reason',
          'fusion_investigate',
          'fusion_research',
          'fusion_validate',
          'subagent_run',
          'ask_user_question',
          'todo',
        ],
      ),
    ).toEqual(expected);
  });

  it('treats * mixed with other selectors as an ordinary registered-tool glob', () => {
    const delegationTools = [
      'AskClaude',
      'AskAntigravity',
      'bg_delegate',
      'bg_run_pi_attested',
      'bg_result',
      'fusion_reason',
      'fusion_investigate',
      'fusion_research',
      'fusion_validate',
    ];
    expect(
      expandToolPatterns(
        ['*', 'bg_*', 'read'],
        [
          'read',
          ...delegationTools,
          'subagent_run',
          'ask_user_question',
          'todo',
          'read',
        ],
      ),
    ).toEqual(['read', ...delegationTools, 'ask_user_question', 'todo']);
  });

  it.each([
    'bg_run',
    'bg_status',
    'bg_logs',
    'bg_kill',
  ])('keeps shell task tool %s selectable under the * glob', (toolName) => {
    expect(expandToolPatterns(['*'], ['read', toolName])).toEqual([
      'read',
      toolName,
    ]);
  });

  it('preserves removed selectors for an explicit launch diagnostic rather than silently using defaults', () => {
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents', 'worker.md'),
      '---\nname: worker\ntools: "@active"\n---\n# Worker',
    );
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({ default_tools: ['@active'] }),
    );
    expect(loadSubagents(tmp)[0].tools).toEqual(['@active']);
    expect(readSubagentsConfig(tmp).default_tools).toEqual(['@active']);
    expect(() => expandToolPatterns(['read', '@active'])).toThrow(
      /@active.*removed.*exact tool names.*ordinary glob.*active and inactive/,
    );
  });

  it.each([
    '*',
    'agent_browser_*',
  ])('keeps exact names when %s has no registered inventory', (glob) => {
    expect(expandToolPatterns([glob, 'read', 'read', 'subagent_run'])).toEqual([
      'read',
    ]);
    expect(expandToolPatterns([glob, 'read'], [])).toEqual(['read']);
    expect(expandToolPatterns([glob])).toEqual([]);
  });

  it('excludes only native subagent controls from explicit child tool configuration', () => {
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents', 'worker.md'),
      `---\nname: worker\ntools: ask_user_question, todo, read, subagent_run\n---\n# Worker`,
    );
    fs.writeFileSync(
      path.join(tmp, '.pi', 'subagents.json'),
      JSON.stringify({
        default_tools: ['ask_user_question', 'todo', 'read', 'subagent_run'],
      }),
    );

    expect(loadSubagents(tmp)[0].tools).toEqual([
      'ask_user_question',
      'todo',
      'read',
    ]);
    expect(readSubagentsConfig(tmp).default_tools).toEqual([
      'ask_user_question',
      'todo',
      'read',
    ]);
  });

  it('keeps orchestrator context in the delegated user prompt when supplied', () => {
    const prompt = buildPrompt(
      {
        name: 'sdd-explore',
        description: 'sdd',
        filePath: 'sdd-explore.md',
        instructions: '# SDD Explore',
        tools: ['read'],
      },
      'explore feature',
      'CWD: /tmp/project',
      ['read'],
    );
    expect(prompt).toBe(
      '## orchestrator context\nCWD: /tmp/project\n\n## delegated task\nexplore feature',
    );
  });

  it('loads configured workflow subagents with no delegation tools and memory writes only for phase agents', () => {
    const writeConfiguredSubagent = (name: string, tools: string[]) => {
      fs.writeFileSync(
        path.join(tmp, '.pi', 'subagents', `${name}.md`),
        [
          '---',
          `name: ${name}`,
          `description: ${name} agent`,
          'tools:',
          ...tools.map((tool) => `  - ${tool}`),
          '---',
          `# ${name}`,
        ].join('\n'),
      );
    };
    writeConfiguredSubagent('discovery', [
      'read',
      'bash',
      'memory_search',
      'memory_get',
      'subagent_run',
    ]);
    writeConfiguredSubagent('prd-review', [
      'read',
      'bash',
      'memory_search',
      'memory_get',
      'memory_add',
      'memory_update',
      'subagent_cancel',
    ]);
    writeConfiguredSubagent('sdd-explore', [
      'read',
      'bash',
      'skill_registry_resolve',
      'context7_status',
      'context7_search_library',
      'context7_get_context',
      'context7_resolve_and_get_context',
      'write',
      'edit',
      'memory_search',
      'memory_get',
      'memory_add',
      'memory_update',
      'subagent_status',
    ]);
    writeConfiguredSubagent('tool-smoke', [
      'read',
      'bash',
      'skill_registry_resolve',
      'context7_status',
      'subagent_result',
    ]);

    const agents = loadSubagents(tmp);
    expect(agents.map((agent) => agent.name).sort()).toEqual([
      'discovery',
      'prd-review',
      'sdd-explore',
      'tool-smoke',
    ]);
    const toolSmoke = agents.find((agent) => agent.name === 'tool-smoke');
    expect(toolSmoke?.tools).toEqual([
      'read',
      'bash',
      'skill_registry_resolve',
      'context7_status',
    ]);
    const sddExplore = agents.find((agent) => agent.name === 'sdd-explore');
    expect(sddExplore?.tools).toEqual([
      'read',
      'bash',
      'skill_registry_resolve',
      'context7_status',
      'context7_search_library',
      'context7_get_context',
      'context7_resolve_and_get_context',
      'write',
      'edit',
      'memory_search',
      'memory_get',
      'memory_add',
      'memory_update',
    ]);
    for (const agent of agents) {
      if (agent.name.startsWith('sdd-') || agent.name === 'prd-review') {
        expect(agent.tools).toContain('memory_add');
        expect(agent.tools).toContain('memory_update');
        expect(agent.tools).not.toContain('memory_context');
        expect(agent.tools).not.toContain('memory_recall');
      } else {
        expect(agent.tools).not.toContain('memory_add');
        expect(agent.tools).not.toContain('memory_update');
      }
      expect(agent.tools.some((tool) => tool.startsWith('subagent_'))).toBe(
        false,
      );
    }
  });
});
