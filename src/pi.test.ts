import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { PI_ROOT_END, PI_ROOT_START } from './harness/writers/pi-agent';
import piExtension, { type PiExtensionApi } from './pi';

type PiHandler = Parameters<PiExtensionApi['on']>[1];

function capturePiHandlers(): Map<string, PiHandler> {
  const handlers = new Map<string, PiHandler>();
  piExtension({ on: (name, handler) => handlers.set(name, handler) });
  return handlers;
}

const PI_SPECIALIST_ROLES = ['explorer', 'oracle', 'worker'] as const;

function seedPackageSpecialists(packageRoot: string): void {
  mkdirSync(join(packageRoot, 'pi', 'agents'), { recursive: true });
  for (const role of PI_SPECIALIST_ROLES)
    writeFileSync(
      join(packageRoot, 'pi', 'agents', `thoth-${role}.md`),
      `---\nname: thoth-${role}\nmanaged-by: thoth-agents\n---\n`,
    );
}

describe('native Pi extension', () => {
  beforeEach(() => vi.stubEnv('PI_SUBAGENT_CHILD', ''));
  afterEach(() => vi.unstubAllEnvs());

  test('does not infer session ownership from the obsolete child-process marker', () => {
    vi.stubEnv('PI_SUBAGENT_CHILD', '1');
    const handlers = new Map<string, PiHandler>();
    const on: PiExtensionApi['on'] = (name, handler) => {
      handlers.set(name, handler);
    };
    const registerCommand = vi.fn();
    const api = { on, registerCommand } satisfies PiExtensionApi;

    piExtension(api);

    expect([...handlers.keys()]).toEqual([
      'tool_result',
      'context',
      'before_agent_start',
      'session_start',
      'session_tree',
    ]);
    expect(registerCommand).not.toHaveBeenCalledWith(
      'thoth-agents:models',
      expect.anything(),
    );
  });
  test('returns no conversation message for an idle interactive prompt', async () => {
    const handlers = capturePiHandlers();
    const text = 'Revisa este cambio';
    await handlers.get('input')?.(
      { source: 'interactive', text },
      { isIdle: () => true },
    );

    const result = (await handlers.get('before_agent_start')?.({
      prompt: text,
      systemPromptOptions: { appendSystemPrompt: '' },
    })) as { message?: unknown } | undefined;

    expect(result?.message).toBeUndefined();
  });
  test('appends the adaptive-root block without forcing or replacing a custom prompt', async () => {
    const handlers = new Map<
      string,
      (event: Record<string, unknown>) => unknown
    >();
    piExtension({ on: (name, handler) => handlers.set(name, handler) });
    const systemPromptOptions = {
      customPrompt: 'user replacement prompt',
      appendSystemPrompt: '',
    };
    const event = {
      systemPrompt: 'user replacement prompt',
      systemPromptOptions,
    };

    expect(await handlers.get('before_agent_start')?.(event)).toBeUndefined();
    expect(systemPromptOptions.appendSystemPrompt).toContain(PI_ROOT_START);
    expect(systemPromptOptions.appendSystemPrompt).toContain(PI_ROOT_END);
    expect(systemPromptOptions.appendSystemPrompt).toContain('<pi-runtime>');
    expect(systemPromptOptions.appendSystemPrompt).toContain(
      '`codemode`: batch/chain any tool calls, incl. edits; not `subagent_*`/questions.',
    );
    expect(systemPromptOptions.customPrompt).toBe('user replacement prompt');
    expect(systemPromptOptions).not.toHaveProperty('forceSystemPrompt');
    expect(event.systemPrompt).toBe('user replacement prompt');
  });
  test('preserves an existing system-prompt append before the adaptive-root block', async () => {
    const handlers = new Map<
      string,
      (event: Record<string, unknown>) => unknown
    >();
    piExtension({ on: (name, handler) => handlers.set(name, handler) });
    const systemPromptOptions = { appendSystemPrompt: 'existing append\n' };

    expect(
      await handlers.get('before_agent_start')?.({
        systemPrompt: 'host prompt',
        systemPromptOptions,
      }),
    ).toBeUndefined();
    expect(
      systemPromptOptions.appendSystemPrompt.startsWith(
        `existing append\n\n\n${PI_ROOT_START}`,
      ),
    ).toBe(true);
    expect(systemPromptOptions.appendSystemPrompt).toContain(PI_ROOT_END);
    expect(systemPromptOptions.appendSystemPrompt).not.toContain('host prompt');
  });
  test('appends the adaptive-root block exactly once across turns in the same session', async () => {
    const handlers = new Map<
      string,
      (event: Record<string, unknown>) => unknown
    >();
    piExtension({ on: (name, handler) => handlers.set(name, handler) });
    const injectRoot = handlers.get('before_agent_start');
    const systemPromptOptions = { appendSystemPrompt: '' };

    expect(
      await injectRoot?.({ systemPrompt: 'host prompt', systemPromptOptions }),
    ).toBeUndefined();
    const firstAppend = systemPromptOptions.appendSystemPrompt;
    // Another extension can add instructions after Thoth without losing them next turn.
    systemPromptOptions.appendSystemPrompt += '\n\nother extension append';
    const expectedAppend = systemPromptOptions.appendSystemPrompt;
    expect(
      await injectRoot?.({
        systemPrompt: `host prompt\n\n${firstAppend}`,
        systemPromptOptions,
      }),
    ).toBeUndefined();
    expect(
      systemPromptOptions.appendSystemPrompt.match(
        new RegExp(PI_ROOT_START, 'g'),
      ),
    ).toHaveLength(1);
    expect(
      systemPromptOptions.appendSystemPrompt.match(
        new RegExp(PI_ROOT_END, 'g'),
      ),
    ).toHaveLength(1);
    expect(systemPromptOptions.appendSystemPrompt).toBe(expectedAppend);
  });
  test('carries one model-family overlay for the serving model and replaces it on a model switch', async () => {
    const handlers = new Map<
      string,
      (event: Record<string, unknown>, ctx?: unknown) => unknown
    >();
    piExtension({ on: (name, handler) => handlers.set(name, handler) });
    const injectRoot = handlers.get('before_agent_start');
    const systemPromptOptions = { appendSystemPrompt: 'before\n' };
    const openai = { model: { provider: 'openai-codex', id: 'gpt-6-luna' } };
    const claude = {
      model: { provider: 'claude-bridge', id: 'claude-opus-5-5-high' },
    };

    await injectRoot?.({ systemPrompt: 'host', systemPromptOptions }, openai);
    expect(systemPromptOptions.appendSystemPrompt).toContain(
      '<model-profile family="openai">',
    );
    systemPromptOptions.appendSystemPrompt += '\n\nother extension append';
    await injectRoot?.({ systemPrompt: 'host', systemPromptOptions }, claude);
    const append = systemPromptOptions.appendSystemPrompt;
    expect(append.match(/<model-profile /g)).toHaveLength(1);
    expect(append).toContain('<model-profile family="claude">');
    expect(append.match(new RegExp(PI_ROOT_START, 'g'))).toHaveLength(1);
    expect(append.startsWith('before\n')).toBe(true);
    expect(append.endsWith('other extension append')).toBe(true);
    expect(append.indexOf('<model-profile')).toBeLessThan(
      append.indexOf(PI_ROOT_END),
    );

    await injectRoot?.({ systemPrompt: 'host', systemPromptOptions }, {});
    expect(systemPromptOptions.appendSystemPrompt).not.toContain(
      '<model-profile',
    );
    expect(systemPromptOptions.appendSystemPrompt).toContain(PI_ROOT_END);
  });
  test('legacy forced-prompt path also follows the serving model', async () => {
    const handlers = new Map<
      string,
      (event: unknown, ctx?: unknown) => unknown
    >();
    piExtension({ on: (name, handler) => handlers.set(name, handler) });
    const injectRoot = handlers.get('before_agent_start');
    const first = (await injectRoot?.(
      { systemPrompt: 'host prompt' },
      { model: { provider: 'antigravity', id: 'gemini-3.1-pro' } },
    )) as { systemPrompt: string };
    expect(first.systemPrompt).toContain('<model-profile family="gemini">');
    const second = (await injectRoot?.(
      { systemPrompt: first.systemPrompt },
      { model: { provider: 'google', id: 'gemma-4-31b-it' } },
    )) as { systemPrompt: string };
    expect(second.systemPrompt).not.toContain('<model-profile');
    expect(
      second.systemPrompt.match(new RegExp(PI_ROOT_START, 'g')),
    ).toHaveLength(1);
    expect(second.systemPrompt).toContain('host prompt');
  });
  test('falls back to one returned adaptive-root block when older Pi omits prompt options', async () => {
    const handlers = new Map<string, (event: unknown) => unknown>();
    const api = {
      on: vi.fn((name: string, handler: (event: unknown) => unknown) =>
        handlers.set(name, handler),
      ),
    };
    piExtension(api);
    expect([...handlers.keys()]).toEqual([
      'tool_result',
      'context',
      'before_agent_start',
      'session_start',
      'session_tree',
    ]);
    const injectRoot = handlers.get('before_agent_start');
    const first = (await injectRoot?.({ systemPrompt: 'host prompt' })) as {
      systemPrompt: string;
    };
    const second = (await injectRoot?.({
      systemPrompt: first.systemPrompt,
    })) as {
      systemPrompt: string;
    };
    expect(
      second.systemPrompt.match(new RegExp(PI_ROOT_START, 'g')),
    ).toHaveLength(1);
    expect(
      second.systemPrompt.match(new RegExp(PI_ROOT_END, 'g')),
    ).toHaveLength(1);
    expect(second.systemPrompt).toContain('host prompt');
  });
  test('session start converges package specialists without rejecting the session', async () => {
    const root = mkdtempSync(join(tmpdir(), 'thoth-pi-extension-'));
    try {
      const packageRoot = join(root, 'package');
      seedPackageSpecialists(packageRoot);
      const handlers = new Map<
        string,
        (event: Record<string, unknown>) => unknown
      >();
      piExtension(
        { on: (name, handler) => handlers.set(name, handler) },
        { packageRoot, piRoot: join(root, 'home') },
      );
      await expect(
        Promise.resolve(handlers.get('session_start')?.({})),
      ).resolves.toBeUndefined();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('activates only the trusted current project overlay, preserving restrictions and unrelated fields', () => {
    const root = mkdtempSync(join(tmpdir(), 'thoth-pi-activation-'));
    try {
      const packageRoot = join(root, 'package');
      const piRoot = join(root, 'home');
      seedPackageSpecialists(packageRoot);
      const handlers = new Map<string, PiHandler>();
      piExtension(
        { on: (name, handler) => handlers.set(name, handler) },
        { packageRoot, piRoot },
      );
      const start = (cwd: string, trusted = true) =>
        handlers.get('session_start')?.(
          {},
          { cwd, isProjectTrusted: () => trusted },
        );
      const projects = ['one', 'two'].map((name) => {
        const cwd = join(root, name);
        const path = join(cwd, '.pi/subagents.json');
        const other = {
          explorer: { tools: { add: ['ignored'] } },
          'thoth-explorer': { tools: { add: ['research_only'] } },
          custom: { model: 'model' },
          'thoth-oracle': { tools: { remove: ['foo'] } },
        };
        const worker = {
          model: 'mine',
          tools: { add: ['shared*'], remove: ['private*'], future: 1 },
        };
        const before = JSON.stringify({
          enable_continue: true,
          agents: {
            ...other,
            'thoth-worker': worker,
            'thoth-designer': {
              model: 'legacy',
              tools: { add: [name, 'shared*', name], remove: ['read'] },
            },
          },
        });
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, before);
        return { cwd, path, before, other, worker, name };
      });
      start(projects[0].cwd, false);
      expect(readFileSync(projects[0].path, 'utf8')).toBe(projects[0].before);
      for (const { cwd, path, before, other, worker, name } of projects) {
        expect(readFileSync(path, 'utf8')).toBe(before);
        start(cwd);
        start(cwd);
        const migrated = JSON.parse(readFileSync(path, 'utf8'));
        expect(migrated).toEqual({
          enable_continue: true,
          agents: {
            ...other,
            'thoth-worker': {
              ...worker,
              tools: { ...worker.tools, add: ['shared*', name] },
            },
            'thoth-designer': { model: 'legacy' },
          },
        });
        const backups = readdirSync(dirname(path)).filter((name) =>
          name.startsWith('subagents.json.bak-'),
        );
        expect(backups).toHaveLength(1);
        expect(readFileSync(join(dirname(path), backups[0]), 'utf8')).toBe(
          before,
        );
        migrated.agents['thoth-worker'] = worker;
        writeFileSync(path, JSON.stringify(migrated));
        start(cwd);
        expect(readFileSync(path, 'utf8')).toBe(JSON.stringify(migrated));
      }
      expect(
        readFileSync(join(piRoot, 'agents/thoth-worker.md'), 'utf8'),
      ).not.toContain('shared*');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('preserves both retired startup overlay keys without transferring settings', () => {
    const root = mkdtempSync(join(tmpdir(), 'thoth-pi-overlay-'));
    try {
      const packageRoot = join(root, 'package');
      const piRoot = join(root, 'home');
      seedPackageSpecialists(packageRoot);
      mkdirSync(join(root, '.pi'));
      const overlay = join(root, '.pi/subagents.json');
      writeFileSync(
        overlay,
        JSON.stringify({
          default_tools: ['read'],
          agents: {
            'thoth-librarian': {
              model: 'old',
              tools: {
                add: ['powershell', 'private*search'],
                remove: ['bash'],
              },
            },
            librarian: {
              tools: { add: ['powershell', 'custom_docs', 'globally_denied'] },
            },
            'thoth-explorer': {
              model: 'keep',
              tools: { add: ['read'], remove: ['private_search'], future: 17 },
            },
            'another-agent': { anything: true },
          },
        }),
      );
      const explorer = join(piRoot, 'agents/thoth-explorer.md');
      mkdirSync(dirname(explorer), { recursive: true });
      writeFileSync(
        explorer,
        '---\nname: thoth-explorer\nmanaged-by: thoth-agents\ndisallowed_tools: globally_denied\n---\n',
      );
      const handlers = new Map<string, PiHandler>();
      piExtension(
        { on: (name, handler) => handlers.set(name, handler) },
        { packageRoot, piRoot },
      );
      const notify = vi.fn();
      const start = () =>
        handlers.get('session_start')?.({}, { cwd: root, ui: { notify } });
      const before = readFileSync(overlay);
      start();
      start();
      expect(readFileSync(overlay)).toEqual(before);
      expect(notify).toHaveBeenCalledWith(
        expect.stringContaining(overlay),
        'warning',
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test.each([
    '{broken',
    '{"agents":{"librarian":{"tools":{"add":42}}}}',
  ])('startup reports and preserves a malformed project overlay: %s', (content) => {
    const root = mkdtempSync(join(tmpdir(), 'thoth-pi-invalid-overlay-'));
    try {
      const packageRoot = join(root, 'package');
      seedPackageSpecialists(packageRoot);
      const overlay = join(root, '.pi/subagents.json');
      mkdirSync(dirname(overlay));
      writeFileSync(overlay, content);
      const handlers = new Map<string, PiHandler>();
      piExtension(
        { on: (name, handler) => handlers.set(name, handler) },
        { packageRoot, piRoot: join(root, 'home') },
      );
      const notify = vi.fn();
      expect(() =>
        handlers.get('session_start')?.({}, { cwd: root, ui: { notify } }),
      ).not.toThrow();
      expect(readFileSync(overlay, 'utf8')).toBe(content);
      expect(notify).toHaveBeenCalledWith(
        expect.stringContaining(`(${overlay})`),
        'warning',
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('session start scopes the global librarian migration warning when the project has an Explorer', () => {
    const root = mkdtempSync(join(tmpdir(), 'thoth-pi-local-explorer-'));
    try {
      const packageRoot = join(root, 'package');
      const piRoot = join(root, 'home');
      seedPackageSpecialists(packageRoot);
      const librarian = join(piRoot, 'agents', 'thoth-librarian.md');
      const local = join(root, '.pi', 'subagents', 'thoth-explorer.md');
      const localContent =
        '---\nname: thoth-explorer\ntools: read\ndisallowed_tools: startup_search\n---\n';
      mkdirSync(dirname(librarian), { recursive: true });
      writeFileSync(
        librarian,
        '---\nname: thoth-librarian\nmanaged-by: thoth-agents\ntools: startup_search\n---\n',
      );
      mkdirSync(dirname(local), { recursive: true });
      writeFileSync(local, localContent);
      const handlers = new Map<string, PiHandler>();
      piExtension(
        { on: (name, handler) => handlers.set(name, handler) },
        { packageRoot, piRoot },
      );
      const notify = vi.fn();
      handlers.get('session_start')?.({}, { cwd: root, ui: { notify } });
      expect(notify).toHaveBeenCalledWith(
        expect.stringContaining(librarian),
        'warning',
      );
      expect(
        readFileSync(join(piRoot, 'agents/thoth-worker.md'), 'utf8'),
      ).not.toContain('startup_search');
      expect(notify).not.toHaveBeenCalledWith(
        expect.stringContaining(local),
        'warning',
      );
      expect(readFileSync(local, 'utf8')).toBe(localContent);
      expect(existsSync(librarian)).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('session start warns where edited retired specialists were preserved', () => {
    const root = mkdtempSync(join(tmpdir(), 'thoth-pi-retired-backup-'));
    try {
      const packageRoot = join(root, 'package');
      const piRoot = join(root, 'home');
      seedPackageSpecialists(packageRoot);
      const targets = ['agents', 'subagents'].map((dir) =>
        join(piRoot, dir, 'thoth-librarian.md'),
      );
      for (const target of targets) {
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(
          target,
          '---\nname: thoth-librarian\nmanaged-by: thoth-agents\n---\nOperator edit\n',
        );
      }
      const handlers = new Map<string, PiHandler>();
      piExtension(
        { on: (name, handler) => handlers.set(name, handler) },
        { packageRoot, piRoot },
      );
      const notify = vi.fn();
      for (let i = 0; i < 2; i++)
        handlers.get('session_start')?.({}, { cwd: root, ui: { notify } });
      for (const target of targets) {
        expect(readFileSync(target, 'utf8')).toContain('Operator edit');
        expect(notify).toHaveBeenCalledWith(
          expect.stringContaining(target),
          'warning',
        );
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('j0k3r lean child resources filter lifecycle hooks after Thoth activation', async () => {
    const root = mkdtempSync(join(tmpdir(), 'thoth-pi-lean-session-'));
    try {
      const packageRoot = join(root, 'package');
      const piRoot = join(root, 'home');
      seedPackageSpecialists(packageRoot);

      const handlers = new Map<string, PiHandler>();
      const on: PiExtensionApi['on'] = (name, handler) => {
        handlers.set(name, handler);
      };
      const registerCommand = vi.fn();
      const api = { on, registerCommand } satisfies PiExtensionApi;
      const leanExtensionEvents = new Set([
        'tool_call',
        'tool_result',
        'user_bash',
      ]);
      const dispatchLeanEvent = (
        name: string,
        event: Record<string, unknown>,
      ): unknown => {
        if (!leanExtensionEvents.has(name)) return undefined;
        return handlers.get(name)?.(event);
      };

      piExtension(api, { packageRoot, piRoot });

      expect([...handlers.keys()]).toEqual([
        'tool_result',
        'context',
        'before_agent_start',
        'session_start',
        'session_tree',
      ]);
      expect(registerCommand).not.toHaveBeenCalled();
      expect(
        dispatchLeanEvent('input', {
          source: 'interactive',
          text: 'child prompt',
        }),
      ).toBeUndefined();
      expect(
        dispatchLeanEvent('before_agent_start', {
          systemPrompt: 'child prompt',
        }),
      ).toBeUndefined();
      expect(dispatchLeanEvent('session_start', {})).toBeUndefined();
      expect(existsSync(join(piRoot, 'agents'))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('tools command ownership handoff', () => {
  const key = Symbol.for('thoth-agents.pi-subagents.tools-panel.v1');
  const shared = globalThis as typeof globalThis & { [key]?: any };
  let piRoot: string;
  beforeEach(() => {
    piRoot = mkdtempSync(join(tmpdir(), 'thoth-pi-tool-ownership-'));
    vi.stubEnv('PI_CODING_AGENT_DIR', piRoot);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(piRoot, { recursive: true, force: true });
    delete shared[key];
  });
  test('root registers only the optional adapter, not the tools command', () => {
    const registerCommand = vi.fn();
    piExtension({ on: vi.fn(), registerCommand });
    expect(registerCommand).not.toHaveBeenCalled();
    expect(shared[key]).toMatchObject({
      version: 1,
      adapter: {
        version: 1,
        appliesTo: expect.any(Function),
        validate: expect.any(Function),
        defaultTools: expect.any(Function),
      },
    });
  });
  test('new root diagnoses absent or unsupported command ownership once with upgrade guidance', () => {
    delete shared[key];
    const handlers = capturePiHandlers();
    const notify = vi.fn();
    handlers.get('session_start')?.({}, { isIdle: () => true, ui: { notify } });
    handlers.get('session_start')?.({}, { isIdle: () => true, ui: { notify } });
    expect(notify).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenCalledWith(
      expect.stringContaining('@thoth-agents/pi-subagents >=0.3.0'),
      'warning',
    );
  });
  test.each([
    'root-first',
    'subagents-first',
  ])('new pair shares adapter and ownership in either load order (%s)', (order) => {
    delete shared[key];
    const handlers = new Map<string, PiHandler>();
    const publish = () => {
      shared[key] = {
        ...shared[key],
        version: 1,
        capability: { version: 1, command: 'subagents-tools' },
      };
    };
    if (order === 'subagents-first') publish();
    piExtension({
      on: (name, handler) => handlers.set(name, handler),
      getCommands: () => [{ name: 'subagents-tools', source: 'extension' }],
    });
    if (order === 'root-first') publish();
    const notify = vi.fn();
    handlers.get('session_start')?.({}, { isIdle: () => true, ui: { notify } });
    expect(shared[key]?.adapter?.version).toBe(1);
    expect(notify).not.toHaveBeenCalled();
  });
  test('a stale ownership marker after reload cannot hide live command loss', () => {
    shared[key] = {
      version: 1,
      capability: { version: 1, command: 'subagents-tools' },
    };
    const handlers = new Map<string, PiHandler>();
    piExtension({
      on: (name, handler) => handlers.set(name, handler),
      getCommands: () => [],
    });
    const notify = vi.fn();
    handlers.get('session_start')?.({}, { isIdle: () => true, ui: { notify } });
    expect(notify).toHaveBeenCalledWith(
      expect.stringContaining('@thoth-agents/pi-subagents >=0.3.0'),
      'warning',
    );
  });
  test('root tolerates incompatible registry versions without accepting their capability', () => {
    shared[key] = {
      version: 2,
      capability: { version: 2, command: 'subagents-tools' },
    };
    const handlers = capturePiHandlers();
    const notify = vi.fn();
    handlers.get('session_start')?.({}, { isIdle: () => true, ui: { notify } });
    expect(notify).toHaveBeenCalledOnce();
  });
});
