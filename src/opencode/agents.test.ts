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
import { writeLiteConfig } from '../cli/config-io';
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

function isolateConfig(root: string) {
  vi.stubEnv('OPENCODE_CONFIG_DIR', root);
  vi.stubEnv('XDG_CONFIG_HOME', join(root, 'xdg'));
  vi.stubEnv('HOME', join(root, 'home'));
  vi.stubEnv('USERPROFILE', join(root, 'home'));
}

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
    isolateConfig(root);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
  });

  test('loads profiles and tool rules only from the isolated global and project paths', () => {
    const { deps } = fixture(root);
    for (const [store, file] of [
      [deps.profileState.store, 'profiles.json'],
      [deps.toolState.store, 'tools.json'],
    ] as const) {
      expect(store.paths.global).toBe(join(root, 'thoth', file));
      expect(store.paths.project).toBe(join(root, '.opencode', 'thoth', file));
    }
  });

  test.each([
    ['openai', { designer: { variant: 'low' } }],
    ['agents', { designer: { variant: 'low' } }],
    ['openai', {}],
    ['openai', undefined],
  ] as const)('sync keeps configured models effective behind the active %s profile %j', async (active, agents) => {
    mkdirSync(join(root, 'thoth'));
    const config = {
      agents: {
        designer: { model: 'custom/art', variant: 'high' },
        worker: { model: ['custom/first', 'custom/backup'] },
      },
    };
    writeFileSync(join(root, 'thoth-agents.json'), JSON.stringify(config));
    if (agents)
      writeFileSync(
        join(root, 'thoth/profiles.json'),
        JSON.stringify({
          version: 1,
          active,
          profiles: { [active]: { agents } },
        }),
      );
    const models = async () => {
      const { ctx, deps, registered } = fixture(root);
      await registerAgents(ctx, deps);
      return Object.fromEntries(
        Object.entries(registered).map(([name, agent]) => [name, agent.model]),
      );
    };
    const before = await models();
    expect(before.designer).toMatchObject({ providerID: 'custom', id: 'art' });
    for (let sync = 0; sync < 2; sync++) {
      expect(writeLiteConfig({ reset: false }).success).toBe(true);
      expect(await models()).toMatchObject({
        designer: before.designer,
        worker: before.worker,
      });
    }
  });

  describe.each([
    'user',
    'project',
  ] as const)('%s sync registers the models that were effective before it', (scope) => {
    const art = { model: 'custom/art', variant: 'high' };
    test.each([
      ['a bare model ID', { designer: { model: 'bare' } }],
      ['a model without variant', { designer: { model: 'custom/art' } }],
      ['a variant alone', { designer: { variant: 'high' } }],
      ['a model list', { designer: { model: ['custom/art', 'custom/next'] } }],
      ['a variant the schema drops', { designer: { ...art, variant: 7 } }],
      ['invalid steps', { designer: { ...art, steps: 0 } }],
      ['an invalid list entry', { designer: { model: ['custom/art', false] } }],
      ['an invalid model', { designer: { model: 7, variant: 'low' } }],
      ['an invalid role value', { designer: false }],
      ['an invalid Worker', { designer: art, worker: { model: 7 } }],
    ])('with %s', async (_label, agents) => {
      const worker = { model: 'custom/worker', variant: 'high' };
      for (const project of [
        undefined,
        {},
        { agents: { designer: { variant: 'medium' } } },
        { agents: { designer: { model: 'project/art' } } },
        { agents: { designer: { steps: 0, model: 'project/art' } } },
      ])
        for (const profile of [undefined, {}, { variant: 'low' }]) {
          for (const dir of ['thoth', '.opencode'])
            rmSync(join(root, dir), { recursive: true, force: true });
          mkdirSync(join(root, 'thoth'));
          mkdirSync(join(root, '.opencode/thoth'), { recursive: true });
          const userFile = join(root, 'thoth-agents.json');
          writeFileSync(
            userFile,
            JSON.stringify({ agents: { worker, ...agents } }),
          );
          if (project)
            writeFileSync(
              join(root, '.opencode/thoth-agents.json'),
              JSON.stringify(project),
            );
          if (profile)
            writeFileSync(
              join(
                root,
                scope === 'project' ? '.opencode' : '',
                'thoth/profiles.json',
              ),
              JSON.stringify({
                version: 1,
                active: 'agents',
                profiles: { agents: { agents: { designer: profile } } },
              }),
            );
          const models = async () => {
            const { ctx, deps, registered } = fixture(root);
            await registerAgents(ctx, deps);
            return [registered.designer.model, registered.worker.model];
          };
          const before = await models();
          const user = readFileSync(userFile, 'utf8');
          for (let sync = 0; sync < 2; sync++) {
            expect(
              writeLiteConfig({
                reset: false,
                ...(scope === 'project' ? { scope, projectRoot: root } : {}),
              }).success,
            ).toBe(true);
            // Completing a global profile cannot see one project's overrides.
            if (scope === 'project' || !project?.agents)
              expect(
                await models(),
                JSON.stringify({ project, profile }),
              ).toEqual(before);
          }
          if (scope === 'project')
            expect(readFileSync(userFile, 'utf8')).toBe(user);
        }
    });
  });

  test.each([
    false,
    null,
    { model: 'no-provider' },
  ])('a malformed Designer profile entry %j never drops other active models or blocks sync', async (designer) => {
    mkdirSync(join(root, 'thoth'));
    const file = join(root, 'thoth/profiles.json');
    writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        active: 'mine',
        profiles: {
          mine: {
            agents: {
              worker: { model: 'custom/worker' },
              oracle: { model: 'custom/oracle' },
            },
          },
          idle: { agents: { designer, worker: { model: 'idle/worker' } } },
          openai: { agents: { designer } },
        },
      }),
    );
    for (let sync = 0; sync < 2; sync++) {
      const { ctx, deps, registered } = fixture(root);
      await registerAgents(ctx, deps);
      expect(registered.worker.model).toMatchObject({ id: 'worker' });
      expect(registered.oracle.model).toMatchObject({ id: 'oracle' });
      expect(writeLiteConfig({ reset: false }).success).toBe(true);
      const { profiles } = JSON.parse(readFileSync(file, 'utf8'));
      expect(profiles.idle.agents.designer).toEqual(designer);
      expect(profiles.openai.agents.designer).toEqual(designer);
    }
    expect(writeLiteConfig({ reset: true }).success).toBe(true);
    const { profiles } = JSON.parse(readFileSync(file, 'utf8'));
    expect(profiles.openai.agents.designer).toHaveProperty('variant');
    expect(profiles.idle.agents.designer).toEqual(designer);
  });

  test('without override files preserves the shipped permission arrays for all four roles', async () => {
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
    'edit',
    'todowrite',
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
    expect(SPECIALIST_ROLES).toContain('designer');
    for (const role of SPECIALIST_ROLES) {
      expect(registered[role].permissions).toEqual([
        ...translatePermissionRules(deps.agents[role].permission),
        { action: lockedAction, resource: '*', effect: 'allow' },
        { action: 'webfetch', resource: '*', effect: 'deny' },
        { action: 'webfetch', resource: '*', effect: 'ask' },
        ...(role === 'oracle'
          ? ['edit', 'todowrite', 'ast_grep_replace', 'lsp_rename'].map(
              (action) => ({ action, resource: '*', effect: 'deny' }),
            )
          : []),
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

  test('uses Worker web permissions with a denial beside a stale tool override', async () => {
    mkdirSync(join(root, 'thoth'));
    writeFileSync(
      join(root, 'thoth/tools.json'),
      JSON.stringify({
        version: 1,
        roles: {
          worker: { overrides: [{ action: 'webfetch', effect: 'deny' }] },
          librarian: null,
        },
      }),
    );
    const { ctx, deps, registered } = fixture(root);
    await registerAgents(ctx, deps);
    expect(Object.keys(registered)).not.toContain('librarian');
    const rules = registered.worker.permissions as PermissionRule[];
    expect(rules).toContainEqual({
      action: 'webfetch',
      resource: '*',
      effect: 'allow',
    });
    expect(evaluateAction(rules, undefined, 'webfetch').effect).toBe('deny');
    expect(evaluateAction(rules, undefined, 'exa_search').effect).toBe('allow');
    expect(deps.toolState.state.warnings).toContainEqual(
      expect.stringMatching(/librarian.*not transferred/),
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
          worker: { overrides: [allow] },
        },
      }),
    );
    writeFileSync(
      join(root, '.opencode/thoth/tools.json'),
      JSON.stringify({
        version: 1,
        roles: {
          worker: { overrides: [deny] },
          oracle: { overrides: [] },
        },
      }),
    );
    const { ctx, deps, registered } = fixture(root);
    await registerAgents(ctx, deps);
    const lock = { action: 'subagent', resource: '*', effect: 'deny' };
    expect(registered.worker.permissions).toEqual([
      ...translatePermissionRules(deps.agents.worker.permission),
      { ...allow, resource: '*' },
      { ...deny, resource: '*' },
      lock,
    ]);
    expect(
      evaluateAction(
        registered.worker.permissions as PermissionRule[],
        undefined,
        'webfetch',
      ).effect,
    ).toBe('deny');
    expect(registered.oracle.permissions).toEqual(
      translatePermissionRules(deps.agents.oracle.permission),
    );
  });

  test('Worker matching overrides supersede the shipped resource-specific allow; unrelated overrides preserve it', async () => {
    const role = 'worker';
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
          worker: { overrides: [{ action: 'webfetch', effect: 'deny' }] },
        },
      }),
    );
    writeFileSync(
      deps.toolState.store.paths.project,
      JSON.stringify({
        version: 1,
        roles: {
          worker: { overrides: [{ action: 'webfetch', effect: 'allow' }] },
        },
      }),
    );
    // Disk edits are applied only after refresh, not by running the transform alone.
    await transform(editor as unknown as Parameters<typeof transform>[0]);
    expect(registered.worker.permissions).toEqual(
      translatePermissionRules(deps.agents.worker.permission),
    );
    deps.toolState.refresh();
    expect(deps.toolState.state.effective.worker?.origin).toBe('project');
    await transform(editor as unknown as Parameters<typeof transform>[0]);
    expect(
      evaluateAction(
        registered.worker.permissions as PermissionRule[],
        undefined,
        'webfetch',
      ).effect,
    ).toBe('allow');
    rmSync(deps.toolState.store.paths.project);
    deps.toolState.refresh();
    expect(deps.toolState.state.effective.worker?.origin).toBe('global');
    await transform(editor as unknown as Parameters<typeof transform>[0]);
    expect(
      evaluateAction(
        registered.worker.permissions as PermissionRule[],
        undefined,
        'webfetch',
      ).effect,
    ).toBe('deny');
    rmSync(deps.toolState.store.paths.global);
    deps.toolState.refresh();
    await transform(editor as unknown as Parameters<typeof transform>[0]);
    expect(registered.worker.permissions).toEqual(
      translatePermissionRules(deps.agents.worker.permission),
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
      id: 'gpt-6.3-astra',
      variant: 'low',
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
      id: 'gpt-6.3-astra',
      variant: 'low',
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

  test('registers four visible roles, their rendered systems and native fields', async () => {
    const { ctx, deps, registered, editor } = fixture(root);
    await registerAgents(ctx, deps);
    expect(editor.update.mock.calls.map(([id]) => id)).toEqual([
      'orchestrator',
      'designer',
      'oracle',
      'worker',
    ]);
    expect(registered.orchestrator.model).toMatchObject({
      id: 'gpt-6.2-sol',
      variant: 'high',
    });
    expect(registered.designer.model).toMatchObject({
      id: 'gpt-6.3-astra',
      variant: 'medium',
    });
    expect(registered.oracle.model).toMatchObject({
      id: 'gpt-6.3-astra',
      variant: 'high',
    });
    expect(registered.worker.model).toMatchObject({
      id: 'gpt-6.3-astra',
      variant: 'low',
    });
    expect(editor.default).toHaveBeenCalledExactlyOnceWith('orchestrator');
    expect(editor.remove.mock.calls).toEqual([['general']]);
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
    isolateConfig(root);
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

  test('startup and refresh leave both scopes intact and ignore retired rules', () => {
    const allow = { action: ' global_only ', effect: 'allow', extra: 'grant' };
    const ownAllow = { action: 'same', effect: 'allow', extra: true };
    const ownDeny = { action: 'mcp__private', effect: 'deny' };
    const unknown = { future: { keep: 'me' } };
    const worker = {
      overrides: [{ action: 'worker-only', effect: 'ask', extra: 1 }],
      keep: null,
    };
    const global = write('global', {
      oracle: { overrides: [ownAllow, ownDeny], metadata: ['keep'] },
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
      oracle: { overrides: [projectOwn] },
      librarian: { overrides: [grant, { action: 'review', effect: 'ask' }] },
    });
    const before = [readFileSync(global), readFileSync(project)];
    const { deps } = fixture(root);
    deps.toolState.refresh();
    expect([readFileSync(global), readFileSync(project)]).toEqual(before);
    expect(deps.toolState.state.effective.oracle?.overrides).toEqual([
      { action: 'same', effect: 'allow' },
      ownDeny,
      projectOwn,
    ]);
    expect(deps.toolState.state.effective.worker?.overrides).toEqual([
      { action: 'worker-only', effect: 'ask' },
    ]);
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining('Ignored retired role librarian'),
    );
  });
  test('does not grant or deny Worker actions from the retired role', async () => {
    write('global', {
      worker: { overrides: [{ action: 'webfetch', effect: 'deny' }] },
    });
    write('project', {
      explorer: { overrides: [{ action: '*', effect: 'allow' }] },
      designer: { overrides: [{ action: 'shell', effect: 'deny' }] },
      librarian: {
        overrides: [
          { action: '*', effect: 'allow' },
          { action: 'bash', effect: 'deny' },
        ],
      },
    });
    const { ctx, deps, registered } = fixture(root);
    await registerAgents(ctx, deps);
    const rules = registered.worker.permissions as PermissionRule[];
    expect(evaluateAction(rules, undefined, 'webfetch').effect).toBe('deny');
    for (const role of ['explorer', 'librarian']) {
      expect(deps.toolState.state.warnings).toContainEqual(
        expect.stringContaining(
          `Ignored retired role ${role}: settings are inactive and not transferred. (project: ${deps.toolState.store.paths.project})`,
        ),
      );
    }
    expect(evaluateAction(rules, undefined, 'custom_search').effect).toBe(
      'ask',
    );
    expect(evaluateAction(rules, undefined, 'shell').effect).toBe('allow');
    expect(
      evaluateAction(
        registered.designer.permissions as PermissionRule[],
        undefined,
        'shell',
      ).effect,
    ).toBe('deny');
  });
});
