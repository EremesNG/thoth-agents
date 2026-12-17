import { createHash } from 'node:crypto';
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
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { ProviderEvidenceInput } from '../../harness/types';
import { applyCodexSetup, buildCodexSetupPlan } from '../codex-install';
import type { CodexCommandExecutor } from '../codex-plugin-install';
import { finalizeHarnessInstall } from '../install-completion';
import { readInstallLedger, recordCompletedInstall } from '../install-ledger';

import { resolveExecutingPackageVersion } from '../package-version';
import { buildRestoreModelPlan } from '../tui/operations';
import {
  applyCodexPlan,
  buildCodexInstallPlan,
  buildCodexModelPlan,
  buildCodexSyncPlan,
  buildCodexUpdatePlan,
  getCodexStatus,
} from './codex';
import type { HarnessStatusReport } from './types';

const installRequiredSkillMock = vi.hoisted(() => vi.fn());

vi.mock('../skills', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../skills')>();
  return { ...actual, installRequiredSkill: installRequiredSkillMock };
});

const PACKAGE_ROOT = process.cwd();
const PACKAGE_VERSION_RESULT = resolveExecutingPackageVersion();
const PACKAGE_VERSION = PACKAGE_VERSION_RESULT.ok
  ? PACKAGE_VERSION_RESULT.version
  : '0.0.0';

function requiredSkillPath(home: string, name: string): string {
  return join(home, '.agents', 'skills', name, 'SKILL.md');
}

function writeRequiredSkills(home: string): void {
  for (const name of [
    'simplify',
    'tdd',
    'progressive-context-router',
    'grill-me',
  ]) {
    const path = requiredSkillPath(home, name);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, `---\nname: ${name}\n---\n`);
  }
}

function codexProviderResult() {
  return {
    success: true,
    evidenceValid: true,
    status: 'complete' as const,
    changed: true,
    harness: 'codex' as const,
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

const installedCodexManagerExecutor: CodexCommandExecutor = (
  _command,
  args,
) => {
  const key = args.join(' ');
  if (key === 'plugin marketplace list --json') {
    return {
      exitCode: 0,
      stdout: JSON.stringify({
        marketplaces: [
          {
            name: 'thoth-plugins',
            source: 'https://github.com/EremesNG/thoth-plugins.git',
          },
        ],
      }),
      stderr: '',
    };
  }
  if (key === 'plugin list --available --json') {
    return {
      exitCode: 0,
      stdout: JSON.stringify({
        installed: [
          {
            pluginId: 'thoth-agents@thoth-plugins',
            enabled: true,
            version: PACKAGE_VERSION,
          },
        ],
      }),
      stderr: '',
    };
  }
  return { exitCode: 1, stdout: '', stderr: 'unexpected native mutation' };
};

beforeEach(() => {
  installRequiredSkillMock.mockReset();
  installRequiredSkillMock.mockImplementation((skill, harness, options) => {
    const path = requiredSkillPath(options.homeDir, skill.skillName);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, `---\nname: ${skill.skillName}\n---\n`);
    return { skill, harness, skillPath: path, status: 'installed' };
  });
});

function context(dir: string, home: string, hookCapable = true) {
  if (hookCapable) seedHookBundle(home);
  return {
    cwd: dir,
    env: {},
    homeDir: home,
    packageRoot: PACKAGE_ROOT,
    codexPluginCommandExecutor: installedCodexManagerExecutor,
    runThothMemSetup: () => codexProviderResult(),
    installLedgerOptions: { homeDir: home, env: {} },
  };
}

const getCodexStatusWithEvidence = getCodexStatus as unknown as (
  operationContext: ReturnType<typeof context>,
  evidence?: ProviderEvidenceInput,
) => HarnessStatusReport;

function setup(dir: string, home: string): void {
  seedHookBundle(home);
  const result = applyCodexSetup(
    buildCodexSetupPlan({
      dryRun: false,
      reset: false,
      scope: 'user',
      projectRoot: dir,
      homeDir: home,
      packageRoot: PACKAGE_ROOT,
      commandExecutor: installedCodexManagerExecutor,
    }),
  );
  expect(result.success).toBe(true);
  writeRequiredSkills(home);
}

function rolePath(home: string, role: string): string {
  return join(home, '.codex', 'agents', `thoth-agents-${role}.toml`);
}

function managedModelsPath(home: string): string {
  return join(home, '.codex', 'agents', '.thoth-agents-managed-models.json');
}

describe('Codex operations adapter', () => {
  test.each([
    ['install', buildCodexInstallPlan],
    ['update', buildCodexUpdatePlan],
  ] as const)('%s runs native manager before managed setup, skills, provider, and ledger', (action, buildPlan) => {
    const dir = mkdtempSync(join(tmpdir(), 'thoth-codex-parity-'));
    try {
      const home = join(dir, 'home');
      const effects: string[] = [];
      let marketplace = false;
      let plugin = false;
      const commandExecutor: CodexCommandExecutor = (_command, args) => {
        const key = args.join(' ');
        if (key === 'plugin marketplace list --json') {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              marketplaces: marketplace
                ? [
                    {
                      name: 'thoth-plugins',
                      source: 'https://github.com/EremesNG/thoth-plugins.git',
                    },
                  ]
                : [],
            }),
            stderr: '',
          };
        }
        if (key === 'plugin list --available --json') {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              installed: plugin
                ? [
                    {
                      pluginId: 'thoth-agents@thoth-plugins',
                      enabled: true,
                      version: '0.4.8',
                    },
                  ]
                : [],
            }),
            stderr: '',
          };
        }
        effects.push(
          key.startsWith('plugin marketplace add')
            ? 'native-marketplace'
            : 'native-plugin',
        );
        if (key.startsWith('plugin marketplace add')) marketplace = true;
        if (key.startsWith('plugin add')) plugin = true;
        return { exitCode: 0, stdout: '{}', stderr: '' };
      };
      const applyManagedSetup = vi.fn(() => {
        effects.push('agent-pack');
        return { success: true, changed: [], diagnostics: [] };
      });
      const installSkill = vi.fn((skill: { name: string }) => {
        effects.push(`external:${skill.name}`);
        return {
          status: 'installed' as const,
          skillPath: join(home, '.agents', 'skills', skill.name),
        };
      });
      const finalize = vi.fn((options) => {
        effects.push('provider-ledger');
        return finalizeHarnessInstall(options);
      });
      const operationContext = {
        ...context(dir, home),
        resolveExecutingPackageVersion: () => ({
          ok: true as const,
          version: '0.4.8',
          packageRoot: process.cwd(),
        }),
        codexPluginCommandExecutor: commandExecutor,
        applyCodexSetup: applyManagedSetup,
        installRequiredSkill: installSkill,
        finalizeHarnessInstall: finalize,
        installLedgerOptions: { homeDir: home, env: {} },
      };

      const plan = buildPlan(operationContext);
      const titles = plan.items.map(({ title }) => title);

      expect(plan.action).toBe(action);
      expect(titles[0]).toContain('marketplace');
      expect(titles).toEqual(
        expect.arrayContaining([
          'Install required external skills for Codex',
          'Plan provider-owned thoth-mem setup for Codex',
          'Record completed Codex CLI install',
        ]),
      );
      expect(effects).toEqual([]);
      expect(applyManagedSetup).not.toHaveBeenCalled();
      expect(installSkill).not.toHaveBeenCalled();
      expect(finalize).not.toHaveBeenCalled();

      const result = applyCodexPlan(plan);

      expect(result.applied).toBe(true);
      expect(effects).toEqual([
        'native-marketplace',
        'native-plugin',
        'agent-pack',
        ...['simplify', 'tdd', 'progressive-context-router', 'grill-me'].map(
          (name) => `external:${name}`,
        ),
        'provider-ledger',
      ]);
      expect(readInstallLedger({ homeDir: home, env: {} })).toMatchObject({
        status: 'valid',
        ledger: { harnesses: { codex: { version: '0.4.8' } } },
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('fails before Codex managed files when native manager apply fails', () => {
    const dir = mkdtempSync(join(tmpdir(), 'thoth-codex-native-fail-'));
    try {
      const home = join(dir, 'home');
      const commandExecutor: CodexCommandExecutor = (_command, args) => {
        const key = args.join(' ');
        if (key.includes(' list')) {
          return {
            exitCode: 0,
            stdout: key.startsWith('plugin marketplace')
              ? '{"marketplaces":[]}'
              : '{"installed":[]}',
            stderr: '',
          };
        }
        return { exitCode: 1, stdout: '', stderr: 'native failure' };
      };
      const applyManagedSetup = vi.fn();
      const finalize = vi.fn();
      const operationContext = {
        ...context(dir, home),
        resolveExecutingPackageVersion: () => ({
          ok: true as const,
          version: '0.4.8',
          packageRoot: process.cwd(),
        }),
        codexPluginCommandExecutor: commandExecutor,
        applyCodexSetup: applyManagedSetup,
        finalizeHarnessInstall: finalize,
      };

      const result = applyCodexPlan(buildCodexUpdatePlan(operationContext));

      expect(result.applied).toBe(false);
      expect(result.warnings).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            message: expect.stringContaining('native failure'),
          }),
        ]),
      );
      expect(applyManagedSetup).not.toHaveBeenCalled();
      expect(finalize).not.toHaveBeenCalled();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('reports the authoritative CLI-managed version independently of native marketplace state', () => {
    const dir = mkdtempSync(join(tmpdir(), 'thoth-codex-ledger-status-'));
    try {
      const home = join(dir, 'home');
      const executing = resolveExecutingPackageVersion();
      expect(executing.ok).toBe(true);
      if (!executing.ok) return;
      const versionTarget = () =>
        getCodexStatus(context(dir, home)).targets.find(
          ({ label }) => label === 'CLI-managed install version',
        );

      expect(versionTarget()).toMatchObject({
        state: 'missing',
        expected: `executing ${executing.version}`,
        observed: 'recorded missing',
      });

      const recordedVersion = executing.version === '0.4.7' ? '0.4.6' : '0.4.7';
      expect(
        recordCompletedInstall({
          harness: 'codex',
          version: recordedVersion,
          homeDir: home,
          env: {},
        }).success,
      ).toBe(true);
      expect(versionTarget()).toMatchObject({
        state: 'outdated',
        expected: `executing ${executing.version}`,
        observed: `recorded ${recordedVersion}`,
      });

      setup(dir, home);
      expect(getCodexStatus(context(dir, home)).state).toBe('installed');
      expect(versionTarget()).toMatchObject({
        state: 'outdated',
        observed: `recorded ${recordedVersion}`,
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('Codex status classifies managed runtime surfaces and native plugin capability', () => {
    const dir = mkdtempSync(join(tmpdir(), 'thoth-codex-ops-'));
    try {
      const home = join(dir, 'home');
      expect(getCodexStatus(context(dir, home)).state).toBe('missing');

      setup(dir, home);
      expect(getCodexStatus(context(dir, home)).state).toBe('installed');

      mkdirSync(join(home, '.codex', 'agents'), { recursive: true });
      writeFileSync(rolePath(home, 'worker'), '# custom');
      const report = getCodexStatus(context(dir, home));
      expect(
        report.diagnostics.map((item) => item.message).join(' '),
      ).toContain(rolePath(home, 'worker'));
      expect(report.state).toBe('drift');
      writeFileSync(managedModelsPath(home), '{ invalid json');
      const unknown = getCodexStatus(context(dir, home));
      expect(unknown.state).toBe('unknown');
      expect(
        unknown.diagnostics.some((diagnostic) =>
          diagnostic.message.includes('Invalid Codex managed model state'),
        ),
      ).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('reports degraded provider evidence without degrading installed consumer state', () => {
    const dir = mkdtempSync(join(tmpdir(), 'thoth-codex-evidence-'));
    try {
      const home = join(dir, 'home');
      setup(dir, home);
      const providerEvidence = {
        state: 'degraded' as const,
        source: 'harness' as const,
        basis: ['persistence evidenced; continuity not evidenced'],
      };

      const status = getCodexStatusWithEvidence(context(dir, home), {
        providerEvidence,
      });

      expect(status.state).toBe('installed');
      expect(status.providerCapability).toEqual(providerEvidence);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('Codex update and sync plans wrap setup dry-runs without writing files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'thoth-codex-ops-'));
    try {
      const home = join(dir, 'home');
      const update = buildCodexUpdatePlan(context(dir, home));
      const sync = buildCodexSyncPlan(context(dir, home));

      expect(update.harness).toBe('codex');
      expect(update.action).toBe('update');
      expect(update.dryRun).toBe(true);
      expect(update.canApply).toBe(true);
      expect(update.warnings.map((item) => item.message).join('\n')).toContain(
        '/plugins',
      );
      expect(
        update.disclaimers.map((item) => item.message).join('\n'),
      ).toContain('Role permissions');
      expect(sync.action).toBe('sync');
      expect(
        sync.items.some((item) =>
          item.title.includes('Materialize Codex role'),
        ),
      ).toBe(false);
      expect(existsSync(join(home, '.codex', 'config.toml'))).toBe(false);

      expect(applyCodexPlan(sync).applied).toBe(true);
      expect(readInstallLedger({ homeDir: home, env: {} }).status).toBe(
        'missing',
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('Codex install plan wraps setup dry-run and can be applied', () => {
    const dir = mkdtempSync(join(tmpdir(), 'thoth-codex-ops-'));
    try {
      const home = join(dir, 'home');
      const plan = buildCodexInstallPlan(context(dir, home));

      expect(plan.harness).toBe('codex');
      expect(plan.action).toBe('install');
      expect(plan.dryRun).toBe(true);
      expect(plan.canApply).toBe(true);
      expect(plan.title).toContain('Install');
      expect(plan.items[0]?.title).toBe(
        'Verify Codex native plugin manager state',
      );
      expect(plan.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            title: 'Install required external skills for Codex',
          }),
        ]),
      );
      expect(existsSync(join(home, '.codex', 'config.toml'))).toBe(false);

      const applied = applyCodexPlan(plan);
      expect(applied.applied).toBe(true);
      expect(existsSync(rolePath(home, 'worker'))).toBe(false);
      expect(installRequiredSkillMock).toHaveBeenCalledTimes(4);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('Codex install is incomplete when a required skill fails', () => {
    const dir = mkdtempSync(join(tmpdir(), 'thoth-codex-required-skill-'));
    try {
      const home = join(dir, 'home');
      installRequiredSkillMock.mockReturnValue({ status: 'failed' });

      const applied = applyCodexPlan(buildCodexInstallPlan(context(dir, home)));

      expect(applied.applied).toBe(false);
      expect(applied.warnings).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            severity: 'critical',
            code: 'codex-required-skill-failed',
          }),
        ]),
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('retired model and restore plans cannot be applied', () => {
    const dir = mkdtempSync(join(tmpdir(), 'codex-model-'));
    try {
      const source = context(dir, dir);
      for (const plan of [
        buildCodexModelPlan(
          {
            harness: 'codex',
            dryRun: true,
            roles: [{ role: 'worker', model: 'mine' }],
          },
          source,
        ),
        buildRestoreModelPlan('codex', [], source),
      ]) {
        expect(plan.canApply).toBe(false);
        expect(plan.summary).toContain('native Codex');
        expect(applyCodexPlan(plan).applied).toBe(false);
      }
      expect(existsSync(rolePath(dir, 'worker'))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Codex hook migration operations', () => {
  test.each([
    'missing',
    'disabled',
    'legacy',
  ])('sync rejects a %s plugin and preserves the root file', (kind) => {
    const dir = mkdtempSync(join(tmpdir(), 'codex-sync-gate-'));
    const home = join(dir, 'home');
    const target = join(home, '.codex', 'AGENTS.md');
    const legacy =
      '<!-- thoth-agents:codex-root:start -->old<!-- thoth-agents:codex-root:end -->';
    try {
      mkdirSync(join(target, '..'), { recursive: true });
      writeFileSync(target, legacy);
      const commandExecutor: CodexCommandExecutor = (_command, args) => ({
        exitCode: 0,
        stderr: '',
        stdout: JSON.stringify(
          args.includes('marketplace')
            ? { marketplaces: [] }
            : {
                installed:
                  kind === 'missing'
                    ? []
                    : [
                        {
                          pluginId: 'thoth-agents@thoth-plugins',
                          enabled: kind !== 'disabled',
                          version: PACKAGE_VERSION,
                        },
                      ],
              },
        ),
      });
      const plan = buildCodexSyncPlan({
        ...context(dir, home, false),
        codexPluginCommandExecutor: commandExecutor,
      });
      expect(plan.canApply).toBe(false);
      expect(plan.warnings.map((w) => w.message).join('\n')).toContain(
        'thoth-agents update --agent=codex',
      );
      expect(applyCodexPlan(plan).applied).toBe(false);
      expect(readFileSync(target, 'utf8')).toBe(legacy);
      expect(existsSync(rolePath(home, 'worker'))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

function seedHookBundle(home: string): void {
  const root = join(
    home,
    '.codex/plugins/cache/thoth-plugins/thoth-agents',
    PACKAGE_VERSION,
    'codex-hooks',
  );
  mkdirSync(join(root, 'payloads'), { recursive: true });
  mkdirSync(join(root, '../thoth-hooks'), { recursive: true });
  writeFileSync(join(root, '../thoth-hooks/gate-verdict.mjs'), 'fixture');
  for (const file of [
    'hooks.json',
    'context.cjs',
    ...['root', 'oracle', 'worker'].map((role) => `payloads/${role}.md`),
  ])
    writeFileSync(
      join(root, file),
      readFileSync(join(PACKAGE_ROOT, 'plugin', 'codex-hooks', file)),
    );
}

describe('Codex migration execution ordering', () => {
  test.each([
    'install',
    'update',
  ] as const)('%s verifies the hook bundle only after the plugin step and preserves the legacy block', (action) => {
    const dir = mkdtempSync(join(tmpdir(), 'codex-migration-order-'));
    const home = join(dir, 'home');
    const target = join(home, '.codex/AGENTS.md');
    const events: string[] = [];
    try {
      mkdirSync(join(target, '..'), { recursive: true });
      writeFileSync(
        target,
        'operator\r\n<!-- thoth-agents:codex-root:start -->legacy<!-- thoth-agents:codex-root:end -->\r\n',
      );
      const operationContext = {
        ...context(dir, home, false),
        codexPluginCommandExecutor: ((command, args, options) => {
          events.push(args.join(' '));
          return installedCodexManagerExecutor(command, args, options);
        }) as CodexCommandExecutor,
        applyCodexPluginSetup: () => {
          events.push('plugin-step');
          seedHookBundle(home);
          return { success: true, changed: [], diagnostics: [] };
        },
      };
      const plan = (
        action === 'install' ? buildCodexInstallPlan : buildCodexUpdatePlan
      )(operationContext);
      events.length = 0;
      const result = applyCodexPlan(plan);
      expect(result.applied).toBe(true);
      expect(events).toEqual([
        'plugin-step',
        'plugin marketplace list --json',
        'plugin list --available --json',
      ]);
      expect(readFileSync(target, 'utf8')).toContain('legacy');
      expect(existsSync(`${target}.bak`)).toBe(false);
      const sync = buildCodexSyncPlan(operationContext);
      expect(sync.canApply).toBe(true);
      expect(applyCodexPlan(sync).applied).toBe(true);
      expect(readFileSync(target, 'utf8')).toContain('legacy');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

test.each([
  buildCodexSyncPlan,
  buildCodexInstallPlan,
  buildCodexUpdatePlan,
])('retirement preview and idempotent apply via %s', (build) => {
  const home = mkdtempSync(join(tmpdir(), 'codex-legacy-'));
  try {
    const source = context(home, home);
    const path = rolePath(home, 'worker');
    const legacy = 'name = "worker"\nmodel = "old"\n';
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, legacy);
    const key = 'thoth-agents-worker.toml';
    writeFileSync(
      managedModelsPath(home),
      JSON.stringify({
        version: 1,
        models: { [key]: 'old' },
        roleDigests: {
          [key]: createHash('sha256').update(legacy).digest('hex'),
        },
      }),
    );
    const plan = build(source);
    expect(plan.canApply).toBe(true);
    expect(plan.items.map((item) => item.title).join(' ')).toContain(
      `${path}.bak`,
    );
    expect(readFileSync(path, 'utf8')).toBe(legacy);
    const applied = applyCodexPlan(plan);
    expect(applied.applied).toBe(true);
    expect(readFileSync(`${path}.bak`, 'utf8')).toBe(legacy);
    expect(existsSync(path)).toBe(false);
    expect(applyCodexPlan(build(source)).applied).toBe(true);
    expect(existsSync(path)).toBe(false);
    expect(existsSync(join(home, '.codex', 'config.toml'))).toBe(false);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test.each([
  'skill error',
  'provider error',
  'thrown skill',
  'thrown provider',
])('restores local files after %s without claiming to revert native changes', (kind) => {
  const home = mkdtempSync(join(tmpdir(), 'codex-rollback-'));
  try {
    const source = context(home, home);
    const path = rolePath(home, 'designer');
    const key = 'thoth-agents-designer.toml';
    const legacy = 'name = "designer"\nmodel = "old"\n';
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, legacy);
    const state = JSON.stringify({
      version: 1,
      models: { [key]: 'old' },
      roleDigests: { [key]: createHash('sha256').update(legacy).digest('hex') },
    });
    writeFileSync(managedModelsPath(home), state);
    if (kind === 'skill error')
      installRequiredSkillMock.mockReturnValueOnce({ status: 'failed' });
    if (kind === 'thrown skill')
      installRequiredSkillMock.mockImplementationOnce(() => {
        throw new Error('skill failed');
      });
    const plan = buildCodexUpdatePlan({
      ...source,
      trustHooks: true,
      runThothMemSetup: () => {
        if (kind === 'thrown provider') throw new Error('provider failed');
        return {
          ...codexProviderResult(),
          success: false,
          status: 'failed' as const,
          error: 'provider failed',
        };
      },
    });
    const result = applyCodexPlan(plan);
    expect(result.applied).toBe(false);
    expect(result.warnings.map((w) => w.code)).toContain('codex-rollback');
    expect(readFileSync(path, 'utf8')).toBe(legacy);
    expect(existsSync(`${path}.bak`)).toBe(false);
    expect(readFileSync(managedModelsPath(home), 'utf8')).toBe(state);
    expect(existsSync(join(home, '.codex', 'config.toml'))).toBe(false);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
