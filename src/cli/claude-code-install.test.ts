import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  applyClaudeCodeSetup,
  buildClaudeCodeSetupPlan,
  type ClaudeCodeInstallConfig,
  type ClaudeCommandExecutor,
  isClaudeCodeModelAlias,
} from './claude-code-install';

interface ManagerState {
  marketplace: boolean;
  plugin: boolean;
  enabled: boolean;
  legacy?: boolean;
  source?: string;
  failMutation?: boolean;
  failInspection?: boolean;
  mutations: string[];
}

let projectRoot: string;

function executor(state: ManagerState): ClaudeCommandExecutor {
  return (_command, args) => {
    const key = args.join(' ');
    if (key === 'plugin marketplace list --json') {
      if (state.failInspection) {
        return { exitCode: 1, stdout: '', stderr: 'inspection failed' };
      }
      return {
        exitCode: 0,
        stdout: JSON.stringify([
          ...(state.marketplace
            ? [
                {
                  name: 'thoth-plugins',
                  source: 'github',
                  repo:
                    state.source ??
                    'https://github.com/EremesNG/thoth-plugins.git',
                },
              ]
            : []),
          ...(state.legacy
            ? [
                {
                  name: 'thoth-agents-claude',
                  source: 'github',
                  repo: 'EremesNG/thoth-agents',
                },
              ]
            : []),
        ]),
        stderr: '',
      };
    }
    if (key === 'plugin list --json') {
      if (state.failInspection) {
        return { exitCode: 1, stdout: '', stderr: 'inspection failed' };
      }
      return {
        exitCode: 0,
        stdout: JSON.stringify([
          ...(state.plugin
            ? [
                {
                  id: 'thoth-agents@thoth-plugins',
                  scope: 'user',
                  enabled: state.enabled,
                },
              ]
            : []),
          ...(state.legacy
            ? [
                {
                  id: 'thoth-agents@thoth-agents-claude',
                  scope: 'user',
                  enabled: true,
                },
              ]
            : []),
        ]),
        stderr: '',
      };
    }
    state.mutations.push(key);
    if (state.failMutation) {
      return {
        exitCode: 17,
        stdout: '',
        stderr: `native mutation failed for ${key}`,
      };
    }
    if (key.startsWith('plugin marketplace add ')) {
      state.marketplace = true;
      state.source = 'https://github.com/EremesNG/thoth-plugins.git';
    }
    if (key.startsWith('plugin install ')) {
      state.plugin = true;
      state.enabled = true;
    }
    if (key.startsWith('plugin enable ')) state.enabled = true;
    return { exitCode: 0, stdout: 'ok', stderr: '' };
  };
}

function config(
  state: ManagerState,
  overrides: Partial<ClaudeCodeInstallConfig> = {},
): ClaudeCodeInstallConfig {
  return {
    dryRun: false,
    reset: false,
    scope: 'user',
    projectRoot,
    commandExecutor: executor(state),
    ...overrides,
  };
}

beforeEach(() => {
  projectRoot = mkdtempSync(join(tmpdir(), 'cc-native-install-'));
});

afterEach(() => {
  rmSync(projectRoot, { recursive: true, force: true });
});

describe('claude-code-install', () => {
  test('recognizes only documented Claude model aliases', () => {
    expect(isClaudeCodeModelAlias('opus')).toBe(true);
    expect(isClaudeCodeModelAlias('gpt-5.4')).toBe(false);
  });

  test('dry-run plans native marketplace operations without mutating manager state', () => {
    const state: ManagerState = {
      marketplace: false,
      plugin: false,
      enabled: false,
      mutations: [],
    };
    const plan = buildClaudeCodeSetupPlan(config(state, { dryRun: true }));

    expect(plan.items.map((item) => item.action)).toEqual([
      'register-marketplace',
      'install-plugin',
    ]);
    expect(applyClaudeCodeSetup(plan)).toMatchObject({
      success: true,
      changed: [],
    });
    expect(state.mutations).toEqual([]);
    expect(existsSync(join(projectRoot, '.claude', 'skills'))).toBe(false);
  });

  test('installs through the native manager and becomes an exact no-op', () => {
    const state: ManagerState = {
      marketplace: false,
      plugin: false,
      enabled: false,
      mutations: [],
    };

    const first = applyClaudeCodeSetup(buildClaudeCodeSetupPlan(config(state)));
    expect(first).toMatchObject({
      success: true,
      changed: [
        'claude://marketplaces/thoth-plugins',
        'claude://plugins/thoth-agents@thoth-plugins',
      ],
    });
    expect(state.mutations).toEqual([
      'plugin marketplace add https://github.com/EremesNG/thoth-plugins.git --scope user',
      'plugin install thoth-agents@thoth-plugins --scope user',
    ]);
    expect(existsSync(join(projectRoot, '.claude', 'skills'))).toBe(false);

    state.mutations.length = 0;
    const secondPlan = buildClaudeCodeSetupPlan(config(state));
    expect(secondPlan.items).toEqual([]);
    expect(applyClaudeCodeSetup(secondPlan)).toMatchObject({
      success: true,
      changed: [],
    });
    expect(state.mutations).toEqual([]);
  });

  test('enables an installed disabled plugin without reinstalling it', () => {
    const state: ManagerState = {
      marketplace: true,
      plugin: true,
      enabled: false,
      mutations: [],
    };
    const plan = buildClaudeCodeSetupPlan(config(state));

    expect(plan.items.map((item) => item.action)).toEqual(['enable-plugin']);
    expect(applyClaudeCodeSetup(plan).success).toBe(true);
    expect(state.mutations).toEqual([
      'plugin enable thoth-agents@thoth-plugins --scope user',
    ]);
  });

  test('refreshes an installed plugin through the native manager', () => {
    const state: ManagerState = {
      marketplace: true,
      plugin: true,
      enabled: true,
      mutations: [],
    };
    const plan = buildClaudeCodeSetupPlan(config(state, { refresh: true }));

    expect(plan.items.map((item) => item.action)).toEqual(['update-plugin']);
    expect(applyClaudeCodeSetup(plan).success).toBe(true);
    expect(state.mutations).toEqual([
      'plugin update thoth-agents@thoth-plugins --scope user',
    ]);
  });

  test('installs the central identity while preserving host-specific legacy manager state', () => {
    const state: ManagerState = {
      marketplace: false,
      plugin: false,
      enabled: false,
      legacy: true,
      mutations: [],
    };

    const result = applyClaudeCodeSetup(
      buildClaudeCodeSetupPlan(config(state)),
    );

    expect(result.success).toBe(true);
    expect(result.diagnostics.join('\n')).toContain('Legacy Claude');
    expect(state.mutations).toEqual([
      'plugin marketplace add https://github.com/EremesNG/thoth-plugins.git --scope user',
      'plugin install thoth-agents@thoth-plugins --scope user',
    ]);
    expect(
      state.mutations.some((mutation) =>
        /\b(?:remove|uninstall)\b/u.test(mutation),
      ),
    ).toBe(false);
  });

  test('fails closed for unreadable or conflicting marketplace state', () => {
    const unreadable: ManagerState = {
      marketplace: false,
      plugin: false,
      enabled: false,
      failInspection: true,
      mutations: [],
    };
    const unreadablePlan = buildClaudeCodeSetupPlan(config(unreadable));
    expect(unreadablePlan.ready).toBe(false);
    expect(applyClaudeCodeSetup(unreadablePlan).success).toBe(false);
    expect(unreadable.mutations).toEqual([]);

    const conflict: ManagerState = {
      marketplace: true,
      plugin: false,
      enabled: false,
      source: 'other/thoth-agents',
      mutations: [],
    };
    const conflictPlan = buildClaudeCodeSetupPlan(config(conflict));
    expect(conflictPlan.ready).toBe(false);
    expect(applyClaudeCodeSetup(conflictPlan).success).toBe(false);
    expect(conflict.mutations).toEqual([]);
  });

  test('reports bounded native command failure without writing plugin files', () => {
    const state: ManagerState = {
      marketplace: false,
      plugin: false,
      enabled: false,
      failMutation: true,
      mutations: [],
    };

    const result = applyClaudeCodeSetup(
      buildClaudeCodeSetupPlan(config(state)),
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('exited with code 17');
    expect(existsSync(join(projectRoot, '.claude', 'skills'))).toBe(false);
  });

  describe('project scope', () => {
    const SOURCE = 'https://github.com/EremesNG/thoth-plugins.git';
    let home: string;
    let savedHome: Record<string, string | undefined>;
    let calls: { args: string; cwd: string }[];

    function userSettings() {
      return join(home, '.claude', 'settings.json');
    }

    function declare(source = SOURCE) {
      mkdirSync(join(projectRoot, '.claude'), { recursive: true });
      writeFileSync(
        join(projectRoot, '.claude', 'settings.json'),
        JSON.stringify({
          extraKnownMarketplaces: {
            'thoth-plugins': { source: { source: 'git', url: source } },
          },
        }),
      );
    }

    /** Simulates native `--scope project`: declares in the project settings. */
    function projectExecutor(
      fetched: boolean,
      plugin: { enabled: boolean; projectPath?: string } | null,
    ): ClaudeCommandExecutor {
      const state = { fetched, plugin };
      return (_command, args, options) => {
        const key = args.join(' ');
        calls.push({ args: key, cwd: options.cwd });
        if (key === 'plugin marketplace list --json') {
          return {
            exitCode: 0,
            stdout: JSON.stringify(
              state.fetched
                ? [{ name: 'thoth-plugins', source: 'github', repo: SOURCE }]
                : [],
            ),
            stderr: '',
          };
        }
        if (key === 'plugin list --json') {
          return {
            exitCode: 0,
            stdout: JSON.stringify(
              state.plugin
                ? [
                    {
                      id: 'thoth-agents@thoth-plugins',
                      scope: 'project',
                      projectPath: state.plugin.projectPath ?? projectRoot,
                      enabled: state.plugin.enabled,
                    },
                  ]
                : [],
            ),
            stderr: '',
          };
        }
        if (key.startsWith('plugin marketplace add ')) {
          state.fetched = true;
          declare();
        }
        if (key.startsWith('plugin install ')) {
          state.plugin = { enabled: true };
        }
        if (key.startsWith('plugin enable ')) {
          state.plugin = {
            enabled: true,
            projectPath: state.plugin?.projectPath,
          };
        }
        return { exitCode: 0, stdout: 'ok', stderr: '' };
      };
    }

    function projectConfig(
      commandExecutor: ClaudeCommandExecutor,
      overrides: Partial<ClaudeCodeInstallConfig> = {},
    ): ClaudeCodeInstallConfig {
      return {
        dryRun: false,
        reset: false,
        scope: 'project',
        projectRoot,
        commandExecutor,
        ...overrides,
      };
    }

    beforeEach(() => {
      calls = [];
      home = mkdtempSync(join(tmpdir(), 'cc-native-home-'));
      savedHome = {
        HOME: process.env.HOME,
        USERPROFILE: process.env.USERPROFILE,
      };
      process.env.HOME = home;
      process.env.USERPROFILE = home;
    });

    afterEach(() => {
      for (const [key, value] of Object.entries(savedHome)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      rmSync(home, { recursive: true, force: true });
    });

    test('install runs native --scope project commands with cwd=root and never touches user settings', () => {
      const plan = buildClaudeCodeSetupPlan(
        projectConfig(projectExecutor(false, null)),
      );
      expect(plan.items.map((item) => item.command.args.join(' '))).toEqual([
        `plugin marketplace add ${SOURCE} --scope project`,
        'plugin install thoth-agents@thoth-plugins --scope project',
      ]);
      expect(plan.items.every((item) => item.command.cwd === projectRoot)).toBe(
        true,
      );

      const result = applyClaudeCodeSetup(plan);
      expect(result.success).toBe(true);
      const mutations = calls.filter(
        (call) => !call.args.endsWith('list --json'),
      );
      expect(mutations).toHaveLength(2);
      expect(mutations.every((call) => call.cwd === projectRoot)).toBe(true);
      expect(calls.every((call) => call.cwd === projectRoot)).toBe(true);
      expect(existsSync(userSettings())).toBe(false);
      expect(existsSync(join(home, '.claude'))).toBe(false);
    });

    test('a fetched marketplace that is not declared in the project is still added with project scope', () => {
      const plan = buildClaudeCodeSetupPlan(
        projectConfig(projectExecutor(true, null)),
      );
      expect(plan.items.map((item) => item.action)).toEqual([
        'register-marketplace',
        'install-plugin',
      ]);
    });

    test('a declared marketplace and matching enabled plugin is a no-op', () => {
      declare();
      const plan = buildClaudeCodeSetupPlan(
        projectConfig(projectExecutor(true, { enabled: true })),
      );
      expect(plan.items).toEqual([]);
      expect(applyClaudeCodeSetup(plan).success).toBe(true);
    });

    test('a plugin entry whose projectPath is another root does not count', () => {
      declare();
      const plan = buildClaudeCodeSetupPlan(
        projectConfig(
          projectExecutor(true, {
            enabled: true,
            projectPath: join(tmpdir(), 'some-other-project'),
          }),
        ),
      );
      expect(plan.items.map((item) => item.action)).toEqual(['install-plugin']);
    });

    test('update and enable carry --scope project', () => {
      declare();
      const disabled = buildClaudeCodeSetupPlan(
        projectConfig(projectExecutor(true, { enabled: false }), {
          refresh: true,
        }),
      );
      expect(disabled.items.map((item) => item.command.args.join(' '))).toEqual(
        [
          'plugin enable thoth-agents@thoth-plugins --scope project',
          'plugin update thoth-agents@thoth-plugins --scope project',
        ],
      );
    });

    test('a project declaration from a different source fails closed', () => {
      declare('https://github.com/other/thoth-plugins.git');
      const plan = buildClaudeCodeSetupPlan(
        projectConfig(projectExecutor(true, null)),
      );
      expect(plan.ready).toBe(false);
      expect(plan.items).toEqual([]);
    });

    test('malformed project settings fail closed', () => {
      mkdirSync(join(projectRoot, '.claude'), { recursive: true });
      writeFileSync(join(projectRoot, '.claude', 'settings.json'), '{nope');
      const plan = buildClaudeCodeSetupPlan(
        projectConfig(projectExecutor(true, null)),
      );
      expect(plan.ready).toBe(false);
    });
  });
});
