import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ALL_AGENT_NAMES } from '../../config';
import { THOTH_OWNED_SKILL_NAMES } from '../../harness/core/owned-skills';
import { finalizeHarnessInstall } from '../install-completion';
import {
  getInstallLedgerPath,
  readInstallLedger,
  recordCompletedInstall,
} from '../install-ledger';
import { getShippedModelRoles } from '../model-defaults';
import {
  effectiveOpenCodeProfile,
  openCodeProfileStore,
} from '../opencode-profiles';
import { resolveExecutingPackageVersion } from '../package-version';
import { generateLiteConfig, MODEL_MAPPINGS } from '../providers';
import {
  buildRestoreModelPlan,
  getOpenCodeModelRoles,
} from '../tui/operations';

const installRequiredSkillMock = vi.hoisted(() =>
  vi.fn(() => ({ status: 'installed' as const })),
);

vi.mock('../system', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../system')>()),
  getOpenCodeVersionSync: vi.fn(() => 'opencode v2.3.0'),
}));

vi.mock('../skills', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../skills')>();
  return {
    ...actual,
    REQUIRED_SKILLS: [
      {
        name: 'simplify',
        repo: 'https://example.test/simplify',
        skillName: 'simplify',
        description: 'test skill',
      },
      {
        name: 'tdd',
        repo: 'https://example.test/tdd',
        skillName: 'tdd',
        description: 'test skill',
      },
      {
        name: 'progressive-context-router',
        repo: 'https://example.test/progressive-context-router',
        skillName: 'progressive-context-router',
        description: 'test skill',
      },
      {
        name: 'grill-me',
        repo: 'https://github.com/EremesNG/skills',
        skillName: 'grill-me',
        description: 'test skill',
      },
    ],
    installRequiredSkill: installRequiredSkillMock,
  };
});

import {
  applyOpenCodePlan,
  buildOpenCodeInstallPlan,
  buildOpenCodeModelPlan,
  buildOpenCodeSyncPlan,
  buildOpenCodeUpdatePlan,
  getOpenCodeStatus,
} from './opencode';

const EXECUTING_PACKAGE = resolveExecutingPackageVersion();
if (!EXECUTING_PACKAGE.ok) {
  throw new Error(EXECUTING_PACKAGE.error.message);
}
const EXECUTING_PLUGIN = `thoth-agents@${EXECUTING_PACKAGE.version}`;

describe('OpenCode operations adapter v0.3', () => {
  let configRoot: string;
  let tempRoot: string;
  let originalConfigDir: string | undefined;
  let originalXdgConfigHome: string | undefined;

  beforeEach(() => {
    installRequiredSkillMock.mockReset();
    installRequiredSkillMock.mockReturnValue({ status: 'installed' });
    originalConfigDir = process.env.OPENCODE_CONFIG_DIR;
    originalXdgConfigHome = process.env.XDG_CONFIG_HOME;
    tempRoot = mkdtempSync(join(tmpdir(), 'thoth-opencode-v03-'));
    configRoot = join(tempRoot, 'opencode');
    mkdirSync(configRoot, { recursive: true });
    process.env.OPENCODE_CONFIG_DIR = configRoot;
    process.env.XDG_CONFIG_HOME = tempRoot;
  });

  afterEach(() => {
    if (originalConfigDir === undefined) {
      delete process.env.OPENCODE_CONFIG_DIR;
    } else {
      process.env.OPENCODE_CONFIG_DIR = originalConfigDir;
    }
    if (originalXdgConfigHome === undefined) {
      delete process.env.XDG_CONFIG_HOME;
    } else {
      process.env.XDG_CONFIG_HOME = originalXdgConfigHome;
    }
    rmSync(tempRoot, { recursive: true, force: true });
  });

  const context = () => ({
    cwd: configRoot,
    env: {
      HOME: join(configRoot, 'home'),
      XDG_CONFIG_HOME: tempRoot,
    },
    runThothMemSetup: () => completeProviderResult(),
    installLedgerOptions: { configRoot: tempRoot },
  });

  const mainConfigPath = () => join(configRoot, 'opencode.json');
  const liteConfigPath = () => join(configRoot, 'thoth-agents.json');

  function writeJson(path: string, value: unknown): void {
    writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
  }

  function validLiteConfig(): Record<string, unknown> {
    return generateLiteConfig({
      agent: 'opencode',
      dryRun: false,
      reset: false,
    });
  }

  function writeManagedConfig(): void {
    writeJson(mainConfigPath(), { plugins: [EXECUTING_PLUGIN] });
    writeJson(liteConfigPath(), validLiteConfig());
    const store = openCodeProfileStore();
    store.save('global', 'openai', { agents: MODEL_MAPPINGS.openai });
    store.setGlobalActive('openai');
  }

  function writeRequiredSkill(
    name: string,
    root: 'opencode' | 'agents' = 'opencode',
  ): string {
    const rootSegments =
      root === 'opencode'
        ? ['.config', 'opencode', 'skills']
        : ['.agents', 'skills'];
    const path = join(configRoot, 'home', ...rootSegments, name, 'SKILL.md');
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, `---\nname: ${name}\n---\n`);
    return path;
  }

  function writeAllRequiredSkills(): void {
    writeRequiredSkill('simplify');
    writeRequiredSkill('tdd');
    writeRequiredSkill('progressive-context-router');
    writeRequiredSkill('grill-me');
    for (const skillName of THOTH_OWNED_SKILL_NAMES) {
      writeRequiredSkill(skillName);
    }
  }

  test('restores OpenCode defaults while preserving unrelated configuration', () => {
    writeManagedConfig();
    writeAllRequiredSkills();
    const custom = JSON.parse(readFileSync(liteConfigPath(), 'utf8'));
    custom.agents = {
      explorer: { model: 'custom/model', variant: 'high', temperature: 0.3 },
    };
    custom.customRuntime = { enabled: true };
    writeJson(liteConfigPath(), custom);
    const before = readFileSync(liteConfigPath(), 'utf8');
    const mainBefore = readFileSync(mainConfigPath(), 'utf8');
    const plan = buildRestoreModelPlan(
      'opencode',
      ['gpt-6-luna', 'gpt-6.2-sol'].map((model) => ({
        id: `openai/${model}`,
        catalogId: `openai/${model}`,
        label: model,
        provider: 'openai',
        source: 'remote' as const,
        efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      })),
      context(),
    );
    expect(plan.canApply).toBe(true);
    expect(readFileSync(liteConfigPath(), 'utf8')).toBe(before);
    const result = applyOpenCodePlan(plan);
    expect(result.applied, JSON.stringify(result.warnings)).toBe(true);
    expect(
      getOpenCodeModelRoles().map(({ role, model, effort }) => ({
        role,
        model,
        effort,
      })),
    ).toEqual(getShippedModelRoles('opencode'));
    const after = JSON.parse(readFileSync(liteConfigPath(), 'utf8'));
    expect(after.agents.explorer.temperature).toBe(0.3);
    expect(after.customRuntime).toEqual({ enabled: true });
    expect(readFileSync(mainConfigPath(), 'utf8')).toBe(mainBefore);
  });

  function cataloguedOpenCodeRoles() {
    return getOpenCodeModelRoles().map((role) =>
      role.effort?.kind === 'effort'
        ? {
            ...role,
            catalogId: role.model,
            availableEfforts: [role.effort.value],
          }
        : role,
    );
  }

  function completeProviderResult() {
    return {
      success: true,
      evidenceValid: true,
      status: 'complete' as const,
      changed: true,
      harness: 'opencode' as const,
      warnings: ['Provider warning'],
      restartRequired: true,
      diagnostics: ['provider complete'],
      actions: [],
      receipt: null,
      command: 'npx',
      args: ['thoth-mem@>=0.7.0'],
      exitCode: 0,
    };
  }

  test.each([
    ['install', buildOpenCodeInstallPlan],
    ['update', buildOpenCodeUpdatePlan],
  ] as const)('%s preview is complete and apply preserves required effect order', (action, buildPlan) => {
    const effects: string[] = [];
    const updateMainConfig = vi.fn(() => {
      effects.push('config');
      return { success: true, configPath: mainConfigPath() };
    });
    const writeLite = vi.fn(() => {
      effects.push('lite-config');
      return { success: true, configPath: liteConfigPath() };
    });
    const syncOwnedSkills = vi.fn((options: { dryRun?: boolean }) => {
      if (!options.dryRun) effects.push('owned-skills');
      return {
        success: true,
        status: options.dryRun ? ('planned' as const) : ('installed' as const),
        skills: [
          {
            name: 'thoth-sdd' as const,
            sourcePath: 'C:/package/skills/thoth-sdd',
            destinationPath: 'C:/home/skills/thoth-sdd',
          },
        ],
      };
    });
    const installSkill = vi.fn((skill: { name: string }) => {
      effects.push(`external:${skill.name}`);
      return {
        status: 'installed' as const,
        skillPath: `C:/skills/${skill.name}`,
      };
    });
    const finalize = vi.fn((options) => {
      effects.push('provider-ledger');
      return finalizeHarnessInstall(options);
    });
    const operationContext = {
      ...context(),
      resolveExecutingPackageVersion: () => ({
        ok: true as const,
        version: '0.4.8',
        packageRoot: process.cwd(),
      }),
      updateOpenCodeMainConfig: updateMainConfig,
      writeLiteConfig: writeLite,
      syncOpenCodeOwnedSkills: syncOwnedSkills,
      installRequiredSkill: installSkill,
      finalizeHarnessInstall: finalize,
      installLedgerOptions: { configRoot: tempRoot },
    };

    const plan = buildPlan(operationContext);
    const titles = plan.items.map(({ title }) => title);

    expect(plan.action).toBe(action);
    expect(titles).toEqual(
      expect.arrayContaining([
        'Ensure OpenCode plugin points at thoth-agents@0.4.8',
        'Write thoth-agents six-role config',
        'Inspect package-provided thoth-owned OpenCode skills',
        'Install required external skills',
        'Plan provider-owned thoth-mem setup',
        'Record completed OpenCode CLI install',
      ]),
    );
    expect(updateMainConfig).not.toHaveBeenCalled();
    expect(writeLite).not.toHaveBeenCalled();
    expect(installSkill).not.toHaveBeenCalled();
    expect(finalize).not.toHaveBeenCalled();

    const result = applyOpenCodePlan(plan);

    expect(result.applied).toBe(true);
    expect(updateMainConfig).toHaveBeenCalledWith({
      ensurePlugin: true,
      pluginVersion: '0.4.8',
    });
    expect(effects).toEqual([
      'config',
      'lite-config',
      'owned-skills',
      ...['simplify', 'tdd', 'progressive-context-router', 'grill-me'].map(
        (name) => `external:${name}`,
      ),
      'provider-ledger',
    ]);
    expect(readInstallLedger({ configRoot: tempRoot })).toMatchObject({
      status: 'valid',
      ledger: { harnesses: { opencode: { version: '0.4.8' } } },
    });
  });

  test.each([
    '1.18.2',
    '2.2.6',
    '2.3.0-beta.1',
    '2.3.0+_',
    '2.3.0+..',
    '2.3.0+build..1',
    'invalid',
    null,
  ])('rejects host %s before Update/apply writes', (version) => {
    writeManagedConfig();
    const before = readFileSync(mainConfigPath(), 'utf8');
    const updateMain = vi.fn(() => ({
      success: false,
      configPath: mainConfigPath(),
      error: 'Unexpected config write',
    }));
    const writeLite = vi.fn();
    const plan = buildOpenCodeUpdatePlan({
      ...context(),
      getOpenCodeVersion: () => version,
      updateOpenCodeMainConfig: updateMain,
      writeLiteConfig: writeLite,
    });
    const result = applyOpenCodePlan(plan);
    expect(result.applied).toBe(false);
    expect(updateMain).not.toHaveBeenCalled();
    expect(writeLite).not.toHaveBeenCalled();
    expect(result.summary).toContain('OpenCode 2.3.0 or later');
    expect(readFileSync(mainConfigPath(), 'utf8')).toBe(before);
  });

  test('rejects changed exact-version provenance before OpenCode mutation', () => {
    let version = '0.4.8';
    const updateMainConfig = vi.fn(() => ({
      success: true,
      configPath: mainConfigPath(),
    }));
    const operationContext = {
      ...context(),
      resolveExecutingPackageVersion: () => ({
        ok: true as const,
        version,
        packageRoot: process.cwd(),
      }),
      updateOpenCodeMainConfig: updateMainConfig,
    };
    const plan = buildOpenCodeUpdatePlan(operationContext);
    version = '0.4.9';

    const result = applyOpenCodePlan(plan);

    expect(result.applied).toBe(false);
    expect(result.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'opencode-package-version-changed' }),
      ]),
    );
    expect(updateMainConfig).not.toHaveBeenCalled();
  });

  test('reports provider failure and does not claim OpenCode update completion', () => {
    const finalize = vi.fn(() => ({
      success: false,
      provider: {
        ...completeProviderResult(),
        success: false,
        status: 'requires-user-action' as const,
        diagnostics: ['provider partial'],
        actions: ['Run provider recovery.'],
        receipt: 'C:/provider/partial.json',
        exitCode: 1,
      },
      ledger: {
        status: 'not-attempted' as const,
        path: getInstallLedgerPath({ configRoot: tempRoot }),
      },
      error: 'provider incomplete',
    }));
    const operationContext = {
      ...context(),
      resolveExecutingPackageVersion: () => ({
        ok: true as const,
        version: '0.4.8',
        packageRoot: process.cwd(),
      }),
      finalizeHarnessInstall: finalize,
      installLedgerOptions: { configRoot: tempRoot },
    };

    const result = applyOpenCodePlan(buildOpenCodeUpdatePlan(operationContext));

    expect(result.applied).toBe(false);
    expect(result.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ message: 'provider partial' }),
        expect.objectContaining({ message: 'Provider warning' }),
      ]),
    );
    expect(result.changedTargets).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ observed: 'Run provider recovery.' }),
      ]),
    );
    expect(result.summary).toContain('provider incomplete');
  });

  test('reports matching, mismatched, missing, and invalid CLI-managed versions', () => {
    const executing = resolveExecutingPackageVersion();
    expect(executing.ok).toBe(true);
    if (!executing.ok) return;
    const versionTarget = () =>
      getOpenCodeStatus(context()).targets.find(
        ({ label }) => label === 'CLI-managed install version',
      );
    const ledgerOptions = { configRoot: tempRoot };

    expect(versionTarget()).toMatchObject({
      kind: 'file',
      path: getInstallLedgerPath(ledgerOptions),
      state: 'missing',
      expected: `executing ${executing.version}`,
      observed: 'recorded missing',
    });

    expect(
      recordCompletedInstall({
        harness: 'opencode',
        version: executing.version,
        ...ledgerOptions,
      }).success,
    ).toBe(true);
    expect(versionTarget()).toMatchObject({
      state: 'installed',
      expected: `executing ${executing.version}`,
      observed: `recorded ${executing.version}`,
    });

    const priorVersion = executing.version === '0.4.7' ? '0.4.6' : '0.4.7';
    expect(
      recordCompletedInstall({
        harness: 'opencode',
        version: priorVersion,
        ...ledgerOptions,
      }).success,
    ).toBe(true);
    expect(versionTarget()).toMatchObject({
      state: 'outdated',
      expected: `executing ${executing.version}`,
      observed: `recorded ${priorVersion}`,
    });

    writeFileSync(getInstallLedgerPath(ledgerOptions), '{ malformed');
    expect(versionTarget()).toMatchObject({
      state: 'unknown',
      expected: `executing ${executing.version}`,
      observed: 'recorded unknown (invalid ledger)',
    });
  });

  test('classifies missing required skills as managed drift', () => {
    writeManagedConfig();
    const status = getOpenCodeStatus(context());

    expect(status.state).toBe('drift');
    expect(status.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          severity: 'important',
          code: 'opencode-required-skills-missing',
        }),
      ]),
    );
    expect(
      status.diagnostics.some(({ code }) => code?.includes('bundled-skills')),
    ).toBe(false);
  });

  test('reports all owned and external global skills', () => {
    writeManagedConfig();
    writeRequiredSkill('simplify');

    const status = getOpenCodeStatus(context());
    const skills = status.targets.filter(({ kind }) => kind === 'skill');

    expect(skills).toHaveLength(9);
    expect(skills).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: 'Simplify', state: 'installed' }),
        expect.objectContaining({ label: 'Tdd', state: 'missing' }),
        expect.objectContaining({ label: 'Thoth-SDD', state: 'installed' }),
        expect.objectContaining({ label: 'Plan-Reviewer', state: 'installed' }),
      ]),
    );
    expect(
      skills.filter(({ observed }) =>
        observed?.includes('package-provided skill'),
      ),
    ).toHaveLength(5);
  });

  test('status reports superseded legacy copies only when present, without modifying them', () => {
    writeManagedConfig();
    expect(JSON.stringify(getOpenCodeStatus(context()))).not.toContain(
      '--move-legacy-opencode-skills',
    );
    const legacyPath = join(configRoot, 'skills', 'thoth-sdd');
    mkdirSync(legacyPath, { recursive: true });
    writeFileSync(join(legacyPath, 'SKILL.md'), 'user bytes');
    const status = getOpenCodeStatus(context());
    expect(JSON.stringify(status)).toContain('shadow');
    expect(JSON.stringify(status)).toContain('--move-legacy-opencode-skills');
    expect(readFileSync(join(legacyPath, 'SKILL.md'), 'utf8')).toBe(
      'user bytes',
    );
  });

  test('accepts required external skills from both OpenCode global roots', () => {
    writeManagedConfig();
    const expectedPaths = [
      writeRequiredSkill('simplify'),
      writeRequiredSkill('tdd', 'agents'),
      writeRequiredSkill('progressive-context-router'),
      writeRequiredSkill('grill-me', 'agents'),
      ...THOTH_OWNED_SKILL_NAMES.map((name) =>
        join(process.cwd(), 'skills', name, 'SKILL.md'),
      ),
    ];

    const status = getOpenCodeStatus(context());
    const skills = status.targets.filter(({ kind }) => kind === 'skill');

    expect(status.state).toBe('installed');
    expect(skills.map(({ path }) => path)).toEqual(expectedPaths);
    expect(
      status.diagnostics.some(
        ({ code }) => code === 'opencode-required-skills-missing',
      ),
    ).toBe(false);
  });

  test('previews six-role sync and all global skill installation', () => {
    const sync = buildOpenCodeSyncPlan(context());
    const install = buildOpenCodeInstallPlan(context());
    const previews = [...sync.items, ...install.items]
      .map(({ preview }) => preview ?? '')
      .join('\n');

    expect(previews).not.toMatch(/sdd-(?:specify|plan|tasks)/);
    expect(previews).toContain('orchestrator');
    expect(previews).toContain('oracle');
    expect([...sync.items, ...install.items]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          title: 'Inspect package-provided thoth-owned OpenCode skills',
        }),
      ]),
    );
    expect(previews).not.toContain('installCustomSkills');
    expect(previews).toContain('simplify');
    expect(previews).toContain('tdd');
    expect(previews).toContain('progressive-context-router');
    expect(previews).toContain('grill-me');
    for (const skillName of THOTH_OWNED_SKILL_NAMES) {
      expect(previews).toContain(skillName);
    }
    expect(previews).not.toContain('playwright-cli');
    expect(existsSync(mainConfigPath())).toBe(false);
    expect(existsSync(liteConfigPath())).toBe(false);
  });

  test('applies an install with the complete canonical roster', () => {
    const result = applyOpenCodePlan(buildOpenCodeInstallPlan(context()));
    const written = JSON.parse(readFileSync(liteConfigPath(), 'utf8')) as {
      preset: string;
      presets: { openai: Record<string, unknown> };
    };

    expect(result.applied).toBe(true);
    expect(written).not.toHaveProperty('preset');
    expect(written).not.toHaveProperty('presets');
    expect(openCodeProfileStore().read('global').active).toBe('openai');
    expect(
      openCodeProfileStore().read('global').profiles.openai.agents,
    ).toEqual(MODEL_MAPPINGS.openai);
    expect(result.changedTargets).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ observed: 'six-role roster written' }),
        expect.objectContaining({ label: 'Required OpenCode skills' }),
      ]),
    );
    expect(installRequiredSkillMock).toHaveBeenCalledTimes(4);
    expect(installRequiredSkillMock).toHaveBeenCalledWith(
      expect.objectContaining({ skillName: 'tdd' }),
      'opencode',
      expect.any(Object),
    );
    for (const skillName of THOTH_OWNED_SKILL_NAMES) {
      expect(
        existsSync(
          join(
            configRoot,
            'home',
            '.config',
            'opencode',
            'skills',
            skillName,
            'SKILL.md',
          ),
        ),
        skillName,
      ).toBe(false);
    }
    expect(installRequiredSkillMock).toHaveBeenCalledWith(
      expect.objectContaining({ skillName: 'grill-me' }),
      'opencode',
      expect.any(Object),
    );
  });

  test('applies sync with the built-in OpenAI profile active', () => {
    const result = applyOpenCodePlan(buildOpenCodeSyncPlan(context()));
    const written = JSON.parse(readFileSync(liteConfigPath(), 'utf8')) as {
      preset: string;
      presets: { openai: Record<string, unknown> };
    };

    expect(result.applied).toBe(true);
    expect(written).not.toHaveProperty('preset');
    expect(written).not.toHaveProperty('presets');
    expect(openCodeProfileStore().read('global').active).toBe('openai');
    expect(
      openCodeProfileStore().read('global').profiles.openai.agents,
    ).toEqual(MODEL_MAPPINGS.openai);
    expect(readInstallLedger({ configRoot: tempRoot }).status).toBe('missing');
  });

  test('blocks completion when a required skill cannot be installed', () => {
    installRequiredSkillMock.mockReturnValue({ status: 'failed' });

    const result = applyOpenCodePlan(buildOpenCodeInstallPlan(context()));

    expect(result.applied).toBe(false);
    expect(result.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          severity: 'critical',
          code: 'opencode-required-skill-failed',
        }),
      ]),
    );
  });

  test('materializes a complete active profile preserving root keys and unrelated profiles', () => {
    writeManagedConfig();
    writeAllRequiredSkills();
    const store = openCodeProfileStore();
    store.save('global', 'custom', {
      agents: {
        librarian: { model: 'custom/librarian', variant: 'selected-librarian' },
        worker: { model: 'custom/worker' },
        explorer: { variant: 'profile-explorer' },
      },
    });
    store.setGlobalActive('custom');
    const root = {
      explorer: { variant: 'root-explorer', temperature: 0.25 },
      worker: { temperature: 0.75 },
    };
    writeJson(liteConfigPath(), {
      ...validLiteConfig(),
      agents: root,
      customRuntime: { enabled: true },
      preset: 'ignored',
      presets: {},
    });
    const plan = buildOpenCodeModelPlan(
      {
        harness: 'opencode',
        dryRun: true,
        roles: [{ role: 'worker', model: 'openai/gpt-5.6-terra' }],
      },
      context(),
    );
    expect(
      plan.items.some(({ target }) => target.path === store.paths.global),
    ).toBe(true);
    expect(applyOpenCodePlan(plan).applied).toBe(true);
    const document = store.read('global');
    expect(document.active).toBe('agents');
    expect(Object.keys(document.profiles.agents.agents).sort()).toEqual(
      [...ALL_AGENT_NAMES].sort(),
    );
    expect(document.profiles.agents.agents.explorer).toEqual({
      model: 'openai/gpt-6-luna',
      variant: 'profile-explorer',
    });
    expect(document.profiles.agents.agents.worker).toEqual({
      model: 'openai/gpt-5.6-terra',
    });
    expect(document.profiles.agents.agents.librarian).toEqual({
      model: 'custom/librarian',
      variant: 'selected-librarian',
    });
    expect(document.profiles.custom.agents.worker).toEqual({
      model: 'custom/worker',
    });
    const written = JSON.parse(readFileSync(liteConfigPath(), 'utf8'));
    expect(written).not.toHaveProperty('preset');
    expect(written).not.toHaveProperty('presets');
    expect(written.agents).toEqual(root);
    expect(written.customRuntime).toEqual({ enabled: true });
  });

  test('clears the final managed effort without losing unrelated state', () => {
    writeManagedConfig();
    writeAllRequiredSkills();
    const statePath = join(configRoot, '.thoth-agents-managed-models.json');
    writeJson(statePath, {
      version: 1,
      models: {},
      configuredEfforts: { worker: 'high' },
      futureField: { keep: true },
    });
    const config = validLiteConfig();
    writeJson(liteConfigPath(), {
      ...config,
      agents: { worker: { model: 'openai/gpt-5', variant: 'high' } },
    });
    const plan = buildOpenCodeModelPlan(
      {
        harness: 'opencode',
        dryRun: true,
        roles: [{ role: 'worker', provider: 'openai', model: 'gpt-5.6-terra' }],
      },
      context(),
    );
    expect(applyOpenCodePlan(plan).applied).toBe(true);
    const state = JSON.parse(readFileSync(statePath, 'utf8'));
    expect(state).not.toHaveProperty('configuredEfforts');
    expect(state.futureField).toEqual({ keep: true });
    const written = JSON.parse(readFileSync(liteConfigPath(), 'utf8'));
    expect(
      openCodeProfileStore().read('global').profiles.agents.agents.worker,
    ).not.toHaveProperty('variant');
    expect(written.agents.worker.variant).toBe('high');
  });

  test('array model readback and materialization ignore the root scalar variant like runtime defaults', () => {
    writeManagedConfig();
    writeAllRequiredSkills();
    openCodeProfileStore().setGlobalActive(undefined);
    writeJson(liteConfigPath(), {
      ...validLiteConfig(),
      agents: { worker: { model: ['openai/gpt-6-luna'], variant: 'high' } },
    });
    expect(
      getOpenCodeModelRoles().find(({ role }) => role === 'worker')?.effort,
    ).toEqual({ kind: 'inherit' });
    expect(
      effectiveOpenCodeProfile(
        JSON.parse(readFileSync(liteConfigPath(), 'utf8')),
      ).agents.worker,
    ).toEqual({ model: 'openai/gpt-6-luna' });
  });

  test('applying with no role edits materializes every effective role and activates agents', () => {
    writeManagedConfig();
    writeAllRequiredSkills();
    const before = getOpenCodeModelRoles();
    const profilePath = openCodeProfileStore().paths.global;
    const contents = readFileSync(profilePath, 'utf8');
    const plan = buildOpenCodeModelPlan(
      { harness: 'opencode', dryRun: true, roles: [] },
      context(),
    );
    expect(readFileSync(profilePath, 'utf8')).toBe(contents);
    expect(plan.canApply).toBe(true);
    expect(applyOpenCodePlan(plan).applied).toBe(true);
    expect(openCodeProfileStore().read('global').active).toBe('agents');
    expect(getOpenCodeModelRoles()).toEqual(before);
  });

  test('activates all unchanged displayed roles as the agents profile', () => {
    writeManagedConfig();
    writeAllRequiredSkills();
    const displayedRoles = cataloguedOpenCodeRoles();
    const plan = buildOpenCodeModelPlan(
      { harness: 'opencode', dryRun: true, roles: displayedRoles },
      context(),
    );

    expect(displayedRoles).toHaveLength(ALL_AGENT_NAMES.length);
    expect(plan.canApply, JSON.stringify(plan.warnings)).toBe(true);
    const result = applyOpenCodePlan(plan);
    expect(result.applied, JSON.stringify(result.warnings)).toBe(true);
    const written = JSON.parse(readFileSync(liteConfigPath(), 'utf8')) as {
      preset: string;
      presets: Record<string, Record<string, Record<string, unknown>>>;
      agents: Record<string, Record<string, unknown>>;
    };

    expect(written).not.toHaveProperty('preset');
    expect(written).not.toHaveProperty('presets');
    expect(openCodeProfileStore().read('global').active).toBe('agents');
    for (const role of displayedRoles) {
      const persisted =
        openCodeProfileStore().read('global').profiles.agents.agents[
          role.role as keyof typeof MODEL_MAPPINGS.openai
        ];
      expect(persisted?.model).toBe(role.model);
      if (role.effort?.kind === 'effort') {
        expect(persisted?.variant).toBe(role.effort.value);
      } else {
        expect(persisted).not.toHaveProperty('variant');
      }
    }
  });

  test('prefers a complete agents profile over the root-only legacy shape', () => {
    writeManagedConfig();
    writeAllRequiredSkills();
    const plan = buildOpenCodeModelPlan(
      {
        harness: 'opencode',
        dryRun: true,
        roles: cataloguedOpenCodeRoles(),
      },
      context(),
    );
    expect(applyOpenCodePlan(plan).applied).toBe(true);

    writeJson(mainConfigPath(), { plugin: ['thoth-agents@0.3.0'] });
    const pluginDrift = getOpenCodeStatus(context());
    expect(pluginDrift.state).toBe('drift');
    expect(pluginDrift.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'opencode-plugin-drift' }),
      ]),
    );
    expect(pluginDrift.diagnostics).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'opencode-roster-drift' }),
      ]),
    );

    rmSync(mainConfigPath());
    const missingMain = getOpenCodeStatus(context());
    expect(missingMain.state).toBe('missing');
    expect(missingMain.diagnostics).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'opencode-roster-drift' }),
      ]),
    );

    openCodeProfileStore().delete('global', 'agents');
    openCodeProfileStore().setGlobalActive();
    writeJson(mainConfigPath(), { plugins: [EXECUTING_PLUGIN] });
    const rootOnlyLegacy = getOpenCodeStatus(context());
    expect(rootOnlyLegacy.state).toBe('drift');
    expect(rootOnlyLegacy.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'opencode-roster-drift' }),
      ]),
    );
  });

  test('recognizes and reapplies the activated agents profile', () => {
    writeManagedConfig();
    writeAllRequiredSkills();
    const firstPlan = buildOpenCodeModelPlan(
      {
        harness: 'opencode',
        dryRun: true,
        roles: [
          {
            role: 'explorer',
            model: 'openai/gpt-5.6-luna',
            effort: { kind: 'inherit' },
          },
          { role: 'worker', model: 'openai/gpt-5.6-terra' },
        ],
      },
      context(),
    );

    expect(applyOpenCodePlan(firstPlan).applied).toBe(true);
    const beforeSecondApply = getOpenCodeModelRoles();
    const status = getOpenCodeStatus(context());

    expect(status.state).toBe('installed');
    expect(status.diagnostics).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'opencode-roster-drift' }),
      ]),
    );
    expect(beforeSecondApply.find(({ role }) => role === 'worker')).toEqual({
      role: 'worker',
      model: 'openai/gpt-5.6-terra',
      effort: { kind: 'inherit' },
    });
    expect(beforeSecondApply.find(({ role }) => role === 'explorer')).toEqual({
      role: 'explorer',
      model: 'openai/gpt-5.6-luna',
      effort: { kind: 'inherit' },
    });

    const secondPlan = buildOpenCodeModelPlan(
      {
        harness: 'opencode',
        dryRun: true,
        roles: [{ role: 'worker', model: 'openai/gpt-5.6-sol' }],
      },
      context(),
    );
    expect(secondPlan.canApply).toBe(true);
    expect(applyOpenCodePlan(secondPlan).applied).toBe(true);

    const afterSecondApply = getOpenCodeModelRoles();
    expect(afterSecondApply.filter(({ role }) => role !== 'worker')).toEqual(
      beforeSecondApply.filter(({ role }) => role !== 'worker'),
    );
    expect(afterSecondApply.find(({ role }) => role === 'worker')).toEqual({
      role: 'worker',
      model: 'openai/gpt-5.6-sol',
      effort: { kind: 'inherit' },
    });
    expect(
      openCodeProfileStore().read('global').profiles.agents.agents.explorer,
    ).not.toHaveProperty('variant');
  });

  test('rejects unissued or mutated plans before writing', () => {
    const update = buildOpenCodeUpdatePlan(context());
    update.summary = 'tampered';

    const result = applyOpenCodePlan(update);

    expect(result.applied).toBe(false);
    expect(result.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ severity: 'critical' }),
      ]),
    );
    expect(existsSync(mainConfigPath())).toBe(false);
  });
});
