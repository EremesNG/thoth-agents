import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Plugin } from '@opencode/plugin';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { registerAgents } from './agents';
import { loadOpenCodeDependencies } from './context';
import {
  type PermissionRule,
  translatePermissionRules,
} from './permission-rules';
import {
  evaluateAction,
  matchAction,
  SPECIALIST_ROLES,
} from './tool-overrides';

function fixture(directory: string) {
  const registered: Record<string, Record<string, unknown>> = {};
  const editor = {
    update: vi.fn(
      (id: string, update: (agent: Record<string, unknown>) => void) => {
        const agent = {
          id,
          hidden: true,
          model: { providerID: 'stale', id: 'stale' },
        };
        update(agent);
        registered[id] = agent;
      },
    ),
    default: vi.fn(),
    remove: vi.fn(),
  };
  const ctx = {
    location: { directory },
    agent: {
      transform: vi.fn(async (callback) => {
        callback(editor);
      }),
    },
  } as unknown as Plugin.Context;
  const deps = loadOpenCodeDependencies(ctx);
  return { ctx, deps, registered, editor };
}

describe('OpenCode agent registration', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'thoth-profile-agents-'));
    vi.stubEnv('OPENCODE_CONFIG_DIR', root);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
  });

  test('without override files preserves the shipped permission arrays for all five roles', async () => {
    const { ctx, deps, registered } = fixture(root);
    await registerAgents(ctx, deps);
    for (const { name } of deps.agentDefs) {
      expect(registered[name].permissions).toEqual(
        translatePermissionRules(deps.agents[name].permission),
      );
    }
  });

  test.each([
    '*',
    'subagent',
  ])('appends ordered overrides including %s allow and locks subagent without changing orchestrator', async (lockedAction) => {
    mkdirSync(join(root, 'thoth'));
    writeFileSync(
      join(root, 'thoth/tools.json'),
      JSON.stringify({
        version: 1,
        roles: Object.fromEntries(
          SPECIALIST_ROLES.map((role) => [
            role,
            {
              overrides: [
                { action: lockedAction, effect: 'allow' },
                { action: 'webfetch', effect: 'deny' },
                { action: 'webfetch', effect: 'ask' },
              ],
            },
          ]),
        ),
      }),
    );
    const { ctx, deps, registered } = fixture(root);
    await registerAgents(ctx, deps);
    for (const role of SPECIALIST_ROLES) {
      expect(registered[role].permissions).toEqual([
        ...translatePermissionRules(deps.agents[role].permission),
        { action: lockedAction, resource: '*', effect: 'allow' },
        { action: 'webfetch', resource: '*', effect: 'deny' },
        { action: 'webfetch', resource: '*', effect: 'ask' },
        { action: 'subagent', resource: '*', effect: 'deny' },
      ]);
      expect(
        evaluateAction(
          registered[role].permissions as PermissionRule[],
          undefined,
          'subagent',
        ).effect,
      ).toBe('deny');
    }
    expect(registered.orchestrator.permissions).toEqual(
      translatePermissionRules(deps.agents.orchestrator.permission),
    );
  });

  test('uses Explorer web permissions with a denial beside a stale tool override', async () => {
    mkdirSync(join(root, 'thoth'));
    writeFileSync(
      join(root, 'thoth/tools.json'),
      JSON.stringify({
        version: 1,
        roles: {
          explorer: { overrides: [{ action: 'webfetch', effect: 'deny' }] },
          librarian: null,
        },
      }),
    );
    const { ctx, deps, registered } = fixture(root);
    await registerAgents(ctx, deps);
    expect(Object.keys(registered)).not.toContain('librarian');
    const rules = registered.explorer.permissions as PermissionRule[];
    expect(rules).toContainEqual({
      action: 'webfetch',
      resource: '*',
      effect: 'allow',
    });
    expect(evaluateAction(rules, undefined, 'webfetch').effect).toBe('deny');
    expect(evaluateAction(rules, undefined, 'exa_search').effect).toBe('allow');
    expect(deps.toolState.state.warnings).toContainEqual(
      expect.stringMatching(/librarian.*merged into explorer/),
    );
  });

  test('registers global then project overrides, with project winning last-match', async () => {
    mkdirSync(join(root, 'thoth'));
    mkdirSync(join(root, '.opencode/thoth'), { recursive: true });
    const allow = { action: '*', effect: 'allow' };
    const deny = { action: 'webfetch', effect: 'deny' };
    writeFileSync(
      join(root, 'thoth/tools.json'),
      JSON.stringify({
        version: 1,
        roles: {
          explorer: { overrides: [allow] },
          worker: { overrides: [allow] },
        },
      }),
    );
    writeFileSync(
      join(root, '.opencode/thoth/tools.json'),
      JSON.stringify({
        version: 1,
        roles: {
          explorer: { overrides: [deny] },
          worker: { overrides: [] },
          oracle: { overrides: [] },
        },
      }),
    );
    const { ctx, deps, registered } = fixture(root);
    await registerAgents(ctx, deps);
    const lock = { action: 'subagent', resource: '*', effect: 'deny' };
    expect(registered.explorer.permissions).toEqual([
      ...translatePermissionRules(deps.agents.explorer.permission),
      { ...allow, resource: '*' },
      { ...deny, resource: '*' },
      lock,
    ]);
    expect(
      evaluateAction(
        registered.explorer.permissions as PermissionRule[],
        undefined,
        'webfetch',
      ).effect,
    ).toBe('deny');
    expect(registered.worker.permissions).toEqual([
      ...translatePermissionRules(deps.agents.worker.permission),
      { ...allow, resource: '*' },
      lock,
    ]);
    expect(registered.oracle.permissions).toEqual(
      translatePermissionRules(deps.agents.oracle.permission),
    );
  });

  test.each([
    'designer',
    'worker',
  ] as const)('%s matching overrides supersede the shipped resource-specific allow; unrelated overrides preserve it', async (role) => {
    const { ctx, deps, registered, editor } = fixture(root);
    await registerAgents(ctx, deps);
    const transform = vi.mocked(ctx.agent.transform).mock.calls[0][0];
    for (const [action, expected] of [
      ['external_*', 'deny'],
      ['webfetch', 'allow'],
    ] as const) {
      deps.toolState.store.save(
        'project',
        role,
        [{ action, effect: 'deny' }],
        deps.toolState.store.read('project').revision,
      );
      deps.toolState.refresh();
      await transform(editor as unknown as Parameters<typeof transform>[0]);
      const rules = registered[role].permissions as PermissionRule[];
      expect(rules).toContainEqual({
        action: 'external_directory',
        resource: '~/.config/opencode/skills/**',
        effect: 'allow',
      });
      const lastMatch = rules.findLast(
        (rule) =>
          matchAction('external_directory', rule.action) &&
          matchAction(
            '~/.config/opencode/skills/example/SKILL.md',
            rule.resource,
          ),
      );
      expect(lastMatch?.effect).toBe(expected);
    }
  });

  test('refresh re-reads changed files and the existing transform uses the new effective overrides', async () => {
    const { ctx, deps, registered, editor } = fixture(root);
    expect(deps.toolState.store.paths.global).toBe(
      join(root, 'thoth/tools.json'),
    );
    expect(deps.toolState.store.paths.project).toBe(
      join(root, '.opencode/thoth/tools.json'),
    );
    await registerAgents(ctx, deps);
    const transform = vi.mocked(ctx.agent.transform).mock.calls[0][0];
    mkdirSync(join(root, 'thoth'));
    mkdirSync(join(root, '.opencode/thoth'), { recursive: true });
    writeFileSync(
      deps.toolState.store.paths.global,
      JSON.stringify({
        version: 1,
        roles: {
          explorer: { overrides: [{ action: 'webfetch', effect: 'deny' }] },
        },
      }),
    );
    writeFileSync(
      deps.toolState.store.paths.project,
      JSON.stringify({
        version: 1,
        roles: {
          explorer: { overrides: [{ action: 'webfetch', effect: 'allow' }] },
        },
      }),
    );
    // Disk edits are applied only after refresh, not by running the transform alone.
    await transform(editor as unknown as Parameters<typeof transform>[0]);
    expect(registered.explorer.permissions).toEqual(
      translatePermissionRules(deps.agents.explorer.permission),
    );
    deps.toolState.refresh();
    expect(deps.toolState.state.effective.explorer?.origin).toBe('project');
    await transform(editor as unknown as Parameters<typeof transform>[0]);
    expect(
      evaluateAction(
        registered.explorer.permissions as PermissionRule[],
        undefined,
        'webfetch',
      ).effect,
    ).toBe('allow');
    rmSync(deps.toolState.store.paths.project);
    deps.toolState.refresh();
    expect(deps.toolState.state.effective.explorer?.origin).toBe('global');
    await transform(editor as unknown as Parameters<typeof transform>[0]);
    expect(
      evaluateAction(
        registered.explorer.permissions as PermissionRule[],
        undefined,
        'webfetch',
      ).effect,
    ).toBe('deny');
    rmSync(deps.toolState.store.paths.global);
    deps.toolState.refresh();
    await transform(editor as unknown as Parameters<typeof transform>[0]);
    expect(registered.explorer.permissions).toEqual(
      translatePermissionRules(deps.agents.explorer.permission),
    );
  });

  test('applies global profile defaults before deduplicated configured fallbacks', async () => {
    writeFileSync(
      join(root, 'thoth-agents.json'),
      JSON.stringify({
        agents: {
          worker: {
            model: [{ id: 'custom/worker', variant: 'low' }, 'custom/backup'],
          },
        },
        fallback: { chains: { worker: ['custom/backup', 'custom/last'] } },
      }),
    );
    mkdirSync(join(root, 'thoth'));
    writeFileSync(
      join(root, 'thoth/profiles.json'),
      JSON.stringify({
        version: 1,
        active: 'fast',
        profiles: {
          fast: {
            agents: {
              worker: { model: 'custom/backup', variant: 'max' },
              orchestrator: { model: 'custom/root', variant: 'high' },
            },
          },
        },
      }),
    );
    const { ctx, deps, registered } = fixture(root);
    await registerAgents(ctx, deps);
    expect(registered.worker.model).toEqual({
      providerID: 'custom',
      id: 'backup',
      variant: 'max',
    });
    expect(registered.orchestrator.model).toEqual({
      providerID: 'custom',
      id: 'root',
      variant: 'high',
    });
    expect(deps.effectiveModelArrays.worker).toEqual([
      { id: 'custom/backup', variant: 'max' },
      { id: 'custom/worker', variant: 'low' },
      { id: 'custom/last' },
    ]);
    expect(deps.runtimeChains.worker).toEqual([
      'custom/backup',
      'custom/worker',
      'custom/last',
    ]);
  });
  test('project pin beats global active and refresh updates the existing transform', async () => {
    const { ctx, deps, registered, editor } = fixture(root);
    deps.profileState.store.save('global', 'global', {
      agents: { worker: { model: 'custom/global' } },
    });
    deps.profileState.store.setGlobalActive('global');
    deps.profileState.store.save('project', 'project', {
      agents: { worker: { model: 'custom/project', variant: 'low' } },
    });
    deps.profileState.store.setProjectPin('project');
    deps.profileState.refresh();
    await registerAgents(ctx, deps);
    expect(deps.profileState.selection.name).toBe('project');
    expect(registered.worker.model).toEqual({
      providerID: 'custom',
      id: 'project',
      variant: 'low',
    });
    deps.profileState.store.setProjectPin(undefined);
    deps.profileState.refresh();
    const transform = vi.mocked(ctx.agent.transform).mock.calls[0][0];
    await transform(editor as unknown as Parameters<typeof transform>[0]);
    expect(registered.worker.model).toEqual({
      providerID: 'custom',
      id: 'global',
    });
    expect(deps.effectiveModelArrays.worker[0].id).toBe('custom/global');
    deps.profileState.store.setGlobalActive(undefined);
    deps.profileState.refresh();
    await transform(editor as unknown as Parameters<typeof transform>[0]);
    expect(registered.worker.model).toEqual({
      providerID: 'openai',
      id: 'gpt-6-luna',
      variant: 'max',
    });
    expect(deps.effectiveModelArrays.worker).toBeUndefined();
    expect(deps.runtimeChains.worker).toBeUndefined();
  });

  test('missing project and global pointers warn and fall back to default', async () => {
    for (const dir of [join(root, 'thoth'), join(root, '.opencode/thoth')]) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, 'profiles.json'),
        JSON.stringify({ version: 1, active: 'missing', profiles: {} }),
      );
    }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { ctx, deps, registered } = fixture(root);
    await registerAgents(ctx, deps);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(deps.profileState.selection.name).toBe('default');
    expect(registered.worker.model).toEqual({
      providerID: 'openai',
      id: 'gpt-6-luna',
      variant: 'max',
    });
  });

  test('virtual default preserves scalar models, variant-less arrays and retry eligibility', async () => {
    writeFileSync(
      join(root, 'thoth-agents.json'),
      JSON.stringify({
        agents: {
          worker: {
            model: ['custom/worker', { id: 'custom/backup', variant: 'low' }],
            variant: 'high',
          },
          oracle: { model: 'custom/oracle', variant: 'high' },
        },
        fallback: { chains: { oracle: ['custom/oracle', 'custom/last'] } },
      }),
    );
    const { ctx, deps, registered } = fixture(root);
    await registerAgents(ctx, deps);
    expect(registered.worker.model).toEqual({
      providerID: 'custom',
      id: 'worker',
    });
    expect(registered.oracle.model).toEqual({
      providerID: 'custom',
      id: 'oracle',
      variant: 'high',
    });
    expect(deps.effectiveModelArrays.worker).toEqual([
      { id: 'custom/worker' },
      { id: 'custom/backup', variant: 'low' },
    ]);
    expect(deps.effectiveModelArrays.oracle).toEqual([
      { id: 'custom/oracle', variant: 'high' },
      { id: 'custom/last' },
    ]);
    expect(deps.runtimeChains).toEqual({
      worker: ['custom/worker', 'custom/backup'],
      oracle: ['custom/oracle', 'custom/last'],
    });
    expect(deps.effectiveModelArrays.orchestrator).toBeUndefined();
    expect(deps.modelArrayMap.worker).toEqual([
      { id: 'custom/worker' },
      { id: 'custom/backup', variant: 'low' },
    ]);
  });

  test('registers six visible roles, their rendered systems and native fields', async () => {
    const { ctx, deps, registered, editor } = fixture(root);
    await registerAgents(ctx, deps);
    expect(editor.update.mock.calls.map(([id]) => id)).toEqual([
      'orchestrator',
      'explorer',
      'oracle',
      'designer',
      'worker',
    ]);
    expect(editor.default).toHaveBeenCalledExactlyOnceWith('orchestrator');
    expect(editor.remove.mock.calls).toEqual([['explore'], ['general']]);
    for (const [id, agent] of Object.entries(registered)) {
      expect(agent.system).toBe(deps.agents[id].prompt);
      expect(agent.description).toBe(deps.agents[id].description);
      expect(agent.mode).toBe(id === 'orchestrator' ? 'primary' : 'subagent');
      expect(agent.hidden).toBe(false);
      expect(agent.color).toMatch(/^#[0-9a-f]{6}$/i);
      expect(agent).not.toHaveProperty('temperature');
      expect(agent).not.toHaveProperty('prompt');
      expect(agent.model).toMatchObject({ providerID: 'openai' });
      expect(agent.permissions).toEqual(
        expect.arrayContaining([
          {
            action: 'subagent',
            resource: '*',
            effect: id === 'orchestrator' ? 'allow' : 'deny',
          },
        ]),
      );
    }
  });

  test('preserves scalar variants, respects omitted array variants and clears stale inherited models', async () => {
    const { ctx, deps, registered } = fixture(root);
    deps.agents.orchestrator.model = 'custom/root';
    deps.agents.orchestrator.variant = 'low';
    deps.effectiveModelArrays.worker = [{ id: 'custom/worker' }];
    deps.agents.worker.variant = 'high';
    deps.agents.oracle.model = undefined;
    await registerAgents(ctx, deps);
    expect(registered.orchestrator.model).toEqual({
      providerID: 'custom',
      id: 'root',
      variant: 'low',
    });
    expect(registered.worker.model).toEqual({
      providerID: 'custom',
      id: 'worker',
    });
    expect(registered.oracle.model).toBeUndefined();
  });

  test('uses the first effective model including variant and preserves slashes in model IDs', async () => {
    const { ctx, deps, registered } = fixture(root);
    deps.effectiveModelArrays.worker = [
      { id: 'openrouter/vendor/model', variant: 'high' },
      { id: 'openai/fallback' },
    ];
    deps.agents.worker.steps = 12;
    await registerAgents(ctx, deps);
    expect(registered.worker.model).toEqual({
      providerID: 'openrouter',
      id: 'vendor/model',
      variant: 'high',
    });
    expect(registered.worker.steps).toBe(12);
  });
});

describe('OpenCode retired tool migration', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'thoth-migrate-tools-'));
    vi.stubEnv('OPENCODE_CONFIG_DIR', root);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
  });
  function write(scope: 'global' | 'project', roles: Record<string, unknown>) {
    const directory = join(
      root,
      scope === 'global' ? 'thoth' : '.opencode/thoth',
    );
    mkdirSync(directory, { recursive: true });
    const file = join(directory, 'tools.json');
    writeFileSync(
      file,
      JSON.stringify({ version: 1, metadata: { keep: 42 }, roles }),
    );
    return file;
  }

  test('migrates both scopes on init, preserving raw Explorer, rule and unrelated fields', () => {
    const allow = { action: ' global_only ', effect: 'allow', extra: 'grant' };
    const ownAllow = { action: 'same', effect: 'allow', extra: true };
    const ownDeny = { action: 'mcp__private', effect: 'deny' };
    const unknown = { future: { keep: 'me' } };
    const worker = {
      overrides: [{ action: 'worker-only', effect: 'ask', extra: 1 }],
      keep: null,
    };
    const global = write('global', {
      explorer: { overrides: [ownAllow, ownDeny], metadata: ['keep'] },
      librarian: {
        overrides: [
          allow,
          { action: 'same', effect: 'allow' },
          { action: 'mcp__*', effect: 'allow' },
        ],
      },
      worker,
      unknown,
    });
    const grant = { action: 'local_only', effect: 'allow' };
    const projectOwn = { action: 'other', effect: 'ask' };
    const project = write('project', {
      explorer: { overrides: [projectOwn] },
      librarian: { overrides: [grant, { action: 'review', effect: 'ask' }] },
    });
    fixture(root);
    expect(JSON.parse(readFileSync(global, 'utf8'))).toEqual({
      version: 1,
      metadata: { keep: 42 },
      roles: {
        explorer: { overrides: [allow, ownAllow, ownDeny], metadata: ['keep'] },
        worker,
        unknown,
      },
    });
    expect(JSON.parse(readFileSync(project, 'utf8'))).toEqual({
      version: 1,
      metadata: { keep: 42 },
      roles: { explorer: { overrides: [grant, projectOwn] } },
    });
    expect(
      vi
        .mocked(console.warn)
        .mock.calls.flat()
        .filter((w) => w.includes('Migrated retired role')),
    ).toEqual([
      expect.stringContaining(
        `(${global}): added tools: global_only; blocked grants: mcp__*; unmigrated restrictions: none`,
      ),
      expect.stringContaining(
        `(${project}): added tools: local_only; blocked grants: none; unmigrated restrictions: ask review`,
      ),
    ]);
    const before = [readFileSync(global), readFileSync(project)];
    vi.mocked(console.warn).mockClear();
    fixture(root);
    expect([readFileSync(global), readFileSync(project)]).toEqual(before);
    expect(console.warn).not.toHaveBeenCalledWith(
      expect.stringContaining('Migrated retired role'),
    );
  });

  test('retains global Explorer denials and shipped bash in the migration scenario', async () => {
    write('global', {
      explorer: {
        overrides: [
          { action: 'webfetch', effect: 'deny' },
          { action: 'mcp__private', effect: 'deny' },
        ],
      },
    });
    const project = write('project', {
      librarian: {
        overrides: [
          { action: 'mcp__codegraph*', effect: 'allow' },
          { action: 'mcp__*', effect: 'allow' },
          { action: 'bash', effect: 'deny' },
        ],
      },
    });
    const { ctx, deps, registered } = fixture(root);
    await registerAgents(ctx, deps);
    expect(JSON.parse(readFileSync(project, 'utf8')).roles).toEqual({
      explorer: { overrides: [{ action: 'mcp__codegraph*', effect: 'allow' }] },
    });
    const rules = registered.explorer.permissions as PermissionRule[];
    for (const [action, effect] of [
      ['mcp__codegraph_query', 'allow'],
      ['webfetch', 'deny'],
      ['mcp__private', 'deny'],
      ['shell', 'allow'],
    ])
      expect(evaluateAction(rules, undefined, action).effect).toBe(effect);
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining(
        `(${project}): added tools: mcp__codegraph*; blocked grants: mcp__*; unmigrated restrictions: deny bash`,
      ),
    );
  });

  test('blocks and reports librarian grants that overlap shipped Explorer restrictions, but not implicit ask', async () => {
    const file = write('global', {
      librarian: {
        overrides: [
          { action: 'edit', effect: 'allow' },
          { action: 'custom_search', effect: 'allow' },
        ],
      },
    });
    const { ctx, deps, registered } = fixture(root);
    await registerAgents(ctx, deps);
    const rules = registered.explorer.permissions as PermissionRule[];
    expect(evaluateAction(rules, undefined, 'edit').effect).toBe('deny');
    expect(evaluateAction(rules, undefined, 'custom_search').effect).toBe(
      'allow',
    );
    expect(JSON.parse(readFileSync(file, 'utf8')).roles).toEqual({
      explorer: { overrides: [{ action: 'custom_search', effect: 'allow' }] },
    });
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining(
        'added tools: custom_search; blocked grants: edit',
      ),
    );
  });

  test('blocks intersecting glob grants using restrictions from both scopes on refresh', () => {
    const { deps } = fixture(root);
    const global = write('global', {
      explorer: { overrides: [{ action: 'mcp__private*', effect: 'deny' }] },
      librarian: { overrides: [{ action: 'other*', effect: 'allow' }] },
    });
    const project = write('project', {
      explorer: { overrides: [{ action: 'other?secret', effect: 'ask' }] },
      librarian: { overrides: [{ action: 'mcp__*search', effect: 'allow' }] },
    });
    deps.toolState.refresh();
    expect(JSON.parse(readFileSync(global, 'utf8')).roles).toEqual({
      explorer: { overrides: [{ action: 'mcp__private*', effect: 'deny' }] },
    });
    expect(JSON.parse(readFileSync(project, 'utf8')).roles).toEqual({
      explorer: { overrides: [{ action: 'other?secret', effect: 'ask' }] },
    });
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining(
        `(${global}): added tools: none; blocked grants: other*`,
      ),
    );
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining(
        `(${project}): added tools: none; blocked grants: mcp__*search`,
      ),
    );
  });

  test('diagnoses malformed input and preserves its exact bytes without preventing loading', () => {
    const file = write('global', {
      explorer: { overrides: [{ action: 'read', effect: 'allow' }] },
      librarian: { overrides: [{ action: 'bash', effect: 'invalid' }] },
    });
    const before = readFileSync(file);
    const { deps } = fixture(root);
    expect(readFileSync(file)).toEqual(before);
    expect(deps.toolState.state.effective.explorer?.overrides).toEqual([
      { action: 'read', effect: 'allow' },
    ]);
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining(
        `Cannot migrate retired role librarian (${file})`,
      ),
    );
  });
});
