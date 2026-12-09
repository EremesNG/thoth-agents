import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type {
  HarnessId,
  ProviderCapabilityEvidence,
  ProviderEvidenceInput,
} from '../../harness/types';
import { loadModelsDevCatalog } from '../model-catalog';
import { openCodeProfileStore } from '../opencode-profiles';
import type {
  HarnessStatusReport,
  OperationApplyResult,
  OperationPlan,
} from '../operations';

const parseConfigMock = vi.hoisted(() => vi.fn());
const operationDispatchSpies = vi.hoisted(() => ({
  opencodeUpdate: vi.fn(),
  codexUpdate: vi.fn(),
  claudeUpdate: vi.fn(),
  piInstall: vi.fn(),
  piUpdate: vi.fn(),
  opencodeApply: vi.fn(),
  codexApply: vi.fn(),
  claudeApply: vi.fn(),
  piApply: vi.fn(),
}));

vi.mock('../operations/opencode', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('../operations/opencode')>();
  return {
    ...original,
    buildOpenCodeUpdatePlan: (context?: unknown) => {
      operationDispatchSpies.opencodeUpdate(context);
      return completeDispatchPlan('opencode');
    },
    applyOpenCodePlan: (
      plan: Parameters<typeof original.applyOpenCodePlan>[0],
    ) => {
      operationDispatchSpies.opencodeApply(plan);
      if (plan.id === 'tui-dispatch-test') {
        return dispatchApplyResult('opencode', 'OpenCode');
      }
      return original.applyOpenCodePlan(plan);
    },
  };
});

vi.mock('../operations/codex', async (importOriginal) => {
  const original = await importOriginal<typeof import('../operations/codex')>();
  return {
    ...original,
    buildCodexUpdatePlan: (context?: unknown) => {
      operationDispatchSpies.codexUpdate(context);
      return completeDispatchPlan('codex');
    },
    applyCodexPlan: (plan: Parameters<typeof original.applyCodexPlan>[0]) => {
      operationDispatchSpies.codexApply(plan);
      if (plan.id === 'tui-dispatch-test') {
        return dispatchApplyResult('codex', 'Codex');
      }
      return original.applyCodexPlan(plan);
    },
  };
});

vi.mock('../operations/claude-code', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('../operations/claude-code')>();
  return {
    ...original,
    buildClaudeCodeUpdatePlan: (context?: unknown) => {
      operationDispatchSpies.claudeUpdate(context);
      return completeDispatchPlan('claude');
    },
    applyClaudeCodePlan: (
      plan: Parameters<typeof original.applyClaudeCodePlan>[0],
    ) => {
      operationDispatchSpies.claudeApply(plan);
      if (plan.id === 'tui-dispatch-test') {
        return dispatchApplyResult('claude', 'Claude');
      }
      return original.applyClaudeCodePlan(plan);
    },
  };
});

vi.mock('../operations/pi', async (importOriginal) => {
  const original = await importOriginal<typeof import('../operations/pi')>();
  return {
    ...original,
    buildPiInstallPlan: (context?: unknown) => {
      operationDispatchSpies.piInstall(context);
      return completeDispatchPlan('pi', 'install');
    },
    buildPiUpdatePlan: (context?: unknown) => {
      operationDispatchSpies.piUpdate(context);
      return completeDispatchPlan('pi');
    },
    applyPiPlan: (plan: Parameters<typeof original.applyPiPlan>[0]) => {
      operationDispatchSpies.piApply(plan);
      if (plan.id === 'tui-dispatch-test') {
        return dispatchApplyResult('pi', 'Pi');
      }
      return original.applyPiPlan(plan);
    },
  };
});

vi.mock('../paths', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../paths')>()),
  getExistingLiteConfigPath: vi.fn(() => 'managed-thoth-agents.json'),
}));

vi.mock('../config-io', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../config-io')>()),
  parseConfig: parseConfigMock,
}));

vi.mock('../model-catalog', () => ({
  loadModelsDevCatalog: vi.fn(),
}));

function completeDispatchPlan(
  harness: HarnessId,
  action: 'install' | 'update' = 'update',
): OperationPlan {
  return {
    id: `${harness}-complete-${action}`,
    harness,
    action,
    title: `${action === 'install' ? 'Install' : 'Update'} complete ${harness} setup`,
    summary: 'Preview the complete shared operation update.',
    dryRun: true,
    canApply: true,
    targets: [],
    surfaces: [],
    backup: { required: false, strategy: 'none' },
    items: [
      {
        title: 'Plan provider setup',
        target: {
          kind: 'surface',
          label: 'Provider-owned thoth-mem setup',
        },
      },
      {
        title: 'Record completed CLI install',
        target: {
          kind: 'file',
          label: 'CLI-managed install version',
        },
      },
    ],
    warnings: [],
    disclaimers: [],
  };
}

function dispatchApplyResult(
  harness: HarnessId,
  displayName: string,
): OperationApplyResult {
  return {
    harness,
    action: 'update',
    applied: false,
    summary: `${displayName} shared apply boundary reached.`,
    changedTargets: [],
    backups: [],
    warnings: [],
    disclaimers: [],
  };
}

const checkedAt = '2026-07-11T00:00:00.000Z';

function useOpenCodeConfig(config: unknown): void {
  parseConfigMock.mockReturnValue({ config });
}

function loadDeterministicModelCatalog() {
  vi.mocked(loadModelsDevCatalog).mockResolvedValue({
    models: [
      {
        id: 'claude-sonnet-4-5',
        catalogId: 'anthropic/claude-sonnet-4-5',
        label: 'Claude Sonnet 4.5',
        provider: 'anthropic',
        efforts: ['low', 'medium', 'high'],
        source: 'remote',
      },
    ],
    source: 'remote',
    stale: false,
    checkedAt,
    warnings: [],
  });
}

describe('TUI operations', () => {
  let profileRoot: string;
  let originalConfigDir: string | undefined;
  beforeEach(() => {
    originalConfigDir = process.env.OPENCODE_CONFIG_DIR;
    profileRoot = mkdtempSync(join(tmpdir(), 'tui-opencode-profiles-'));
    process.env.OPENCODE_CONFIG_DIR = profileRoot;
    vi.clearAllMocks();
    loadDeterministicModelCatalog();
    useOpenCodeConfig({
      preset: 'openai',
      agents: {
        explorer: { model: 'openai/current-explorer', variant: 'high' },
        worker: { model: 'openai/current-worker' },
      },
      presets: {
        openai: {
          worker: { model: 'openai/current-worker' },
        },
      },
    });
  });

  afterEach(() => {
    if (originalConfigDir === undefined) delete process.env.OPENCODE_CONFIG_DIR;
    else process.env.OPENCODE_CONFIG_DIR = originalConfigDir;
    rmSync(profileRoot, { recursive: true, force: true });
  });

  test('OpenCode model roles read the installed plugin config when present', async () => {
    const { getOpenCodeModelRoles } = await import('./operations');

    const roles = getOpenCodeModelRoles();

    expect(roles).toContainEqual({
      role: 'explorer',
      model: 'openai/current-explorer',
      effort: { kind: 'effort', value: 'high' },
    });
    expect(roles).toContainEqual({
      role: 'worker',
      model: 'openai/current-worker',
      effort: { kind: 'inherit' },
    });
  });

  test('OpenCode model roles use canonical orchestrator defaults without config', async () => {
    useOpenCodeConfig(undefined);
    const { getOpenCodeModelRoles } = await import('./operations');

    expect(
      getOpenCodeModelRoles().find(({ role }) => role === 'orchestrator'),
    ).toEqual({
      role: 'orchestrator',
      model: 'openai/gpt-6.2-sol',
      effort: { kind: 'effort', value: 'high' },
    });
  });

  test('OpenCode readback prefers the active profile pair and variant-only overrides', async () => {
    useOpenCodeConfig({
      agents: {
        explorer: { model: 'root/explorer' },
        worker: { model: 'root/worker', variant: 'root-worker-variant' },
      },
    });
    const store = openCodeProfileStore();
    store.save('global', 'custom', {
      agents: {
        explorer: { variant: 'custom-explorer-variant' },
        worker: { model: 'custom/worker', variant: 'custom-worker-variant' },
      },
    });
    store.setGlobalActive('custom');
    const { getOpenCodeModelRoles } = await import('./operations');
    const roles = getOpenCodeModelRoles();
    expect(roles.find(({ role }) => role === 'explorer')).toEqual({
      role: 'explorer',
      model: 'root/explorer',
      effort: { kind: 'effort', value: 'custom-explorer-variant' },
    });
    expect(roles.find(({ role }) => role === 'worker')).toEqual({
      role: 'worker',
      model: 'custom/worker',
      effort: { kind: 'effort', value: 'custom-worker-variant' },
    });
  });

  test.each([
    [
      'absent',
      {
        agents: {
          explorer: { model: 'root/explorer', variant: 'root-variant' },
        },
        presets: {
          openai: {
            worker: { model: 'wrong/worker', variant: 'wrong-worker-variant' },
          },
        },
      },
    ],
    [
      'missing',
      {
        preset: 'missing',
        agents: {
          explorer: { model: 'root/explorer', variant: 'root-variant' },
        },
        presets: {
          openai: {
            worker: { model: 'wrong/worker', variant: 'wrong-worker-variant' },
          },
        },
      },
    ],
  ] as const)('OpenCode model roles ignore legacy preset %s and use root overrides and defaults', async (_state, config) => {
    useOpenCodeConfig(config);
    const { getOpenCodeModelRoles } = await import('./operations');

    const roles = getOpenCodeModelRoles();

    expect(roles.find(({ role }) => role === 'explorer')).toEqual({
      role: 'explorer',
      model: 'root/explorer',
      effort: { kind: 'effort', value: 'root-variant' },
    });
    expect(roles.find(({ role }) => role === 'worker')).toEqual({
      role: 'worker',
      model: 'openai/gpt-6-luna',
      effort: { kind: 'effort', value: 'max' },
    });
  });

  test('Codex current effort comes from installed artifacts, not stale sidecar state', async () => {
    const root = mkdtempSync(join(tmpdir(), 'tui-codex-current-'));
    const home = join(root, 'home');
    const agents = join(home, '.codex', 'agents');
    try {
      mkdirSync(agents, { recursive: true });
      writeFileSync(
        join(agents, 'thoth-agents-worker.toml'),
        'name = "worker"\nmodel = "gpt-5.6-terra"\nmodel_reasoning_effort = "high"\n',
      );
      writeFileSync(
        join(agents, 'thoth-agents-explorer.toml'),
        'name = "explorer"\nmodel = "gpt-5.6-luna"\n',
      );
      writeFileSync(
        join(agents, '.thoth-agents-managed-models.json'),
        JSON.stringify({
          version: 1,
          models: { 'thoth-agents-worker.toml': 'gpt-6-luna' },
          configuredEfforts: {
            'thoth-agents-explorer.toml': 'high',
          },
        }),
      );

      const { getCodexModelRoles } = await import('./operations');
      const roles = getCodexModelRoles({
        cwd: root,
        homeDir: home,
        packageRoot: process.cwd(),
        scope: 'user',
      });

      expect(roles.find((role) => role.role === 'worker')).toMatchObject({
        model: 'gpt-5.6-terra',
        effort: { kind: 'effort', value: 'high' },
      });
      expect(roles.find((role) => role.role === 'explorer')).toMatchObject({
        model: 'gpt-5.6-luna',
        effort: { kind: 'inherit' },
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('Claude model display ignores manager-owned cache files', async () => {
    const root = mkdtempSync(join(tmpdir(), 'tui-claude-current-'));
    const home = join(root, 'home');
    const plugin = join(home, '.claude', 'skills', 'thoth-agents');
    const agents = join(plugin, 'agents');
    try {
      mkdirSync(agents, { recursive: true });
      writeFileSync(
        join(agents, 'worker.md'),
        '---\nname: worker\nmodel: opus\neffort: high\n---\nbody\n',
      );
      writeFileSync(
        join(agents, 'explorer.md'),
        '---\nname: explorer\nmodel: haiku\n---\nbody\n',
      );
      writeFileSync(
        join(plugin, '.thoth-agents-managed-models.json'),
        JSON.stringify({
          version: 1,
          models: {},
          configuredEfforts: { explorer: 'max' },
        }),
      );

      const { getClaudeCodeModelRoles } = await import('./operations');
      const roles = getClaudeCodeModelRoles({
        cwd: root,
        homeDir: home,
        packageRoot: process.cwd(),
        scope: 'user',
      });

      expect(roles.find((role) => role.role === 'worker')).toMatchObject({
        model: 'sonnet',
      });
      expect(
        roles.find((role) => role.role === 'worker')?.effort,
      ).toBeUndefined();
      expect(roles.find((role) => role.role === 'explorer')).toMatchObject({
        model: 'sonnet',
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('missing artifacts use each renderer recommendation', async () => {
    const root = mkdtempSync(join(tmpdir(), 'tui-missing-current-'));
    try {
      const { getClaudeCodeModelRoles, getCodexModelRoles } = await import(
        './operations'
      );
      const codex = getCodexModelRoles({
        cwd: root,
        homeDir: join(root, 'codex-home'),
        packageRoot: process.cwd(),
        scope: 'user',
      });
      const claude = getClaudeCodeModelRoles({
        cwd: root,
        homeDir: join(root, 'claude-home'),
        packageRoot: process.cwd(),
        scope: 'user',
      });

      expect(codex.find((role) => role.role === 'worker')).toMatchObject({
        model: 'gpt-6-luna',
        effort: { kind: 'effort', value: 'max' },
      });
      expect(claude.find((role) => role.role === 'worker')).toMatchObject({
        model: 'sonnet',
      });
      expect(
        claude.find((role) => role.role === 'worker')?.effort,
      ).toBeUndefined();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('routes the Claude Code harness to its own adapter, not Codex', async () => {
    const { defaultTuiOperations, getClaudeCodeModelRoles } = await import(
      './operations'
    );

    // Status and model roles for claude must come from the Claude Code
    // adapter (harness id 'claude'), never fall through to Codex.
    expect(defaultTuiOperations.status('claude').harness).toBe('claude');

    const roles = getClaudeCodeModelRoles();
    expect(roles.map((role) => role.role)).toEqual([
      'explorer',
      'oracle',
      'designer',
      'worker',
    ]);
    for (const role of roles) {
      expect(['sonnet', 'opus', 'haiku', 'inherit']).toContain(role.model);
    }

    // Claude aliases stay available while the catalog adds concrete Anthropic models.
    expect(
      (await defaultTuiOperations.modelOptions('claude')).map((o) => o.id),
    ).toEqual([
      'sonnet',
      'opus',
      'haiku',
      'inherit',
      'anthropic/claude-sonnet-4-5',
    ]);
  });

  test.each([
    ['opencode', 'opencodeUpdate', 'opencodeApply'],
    ['codex', 'codexUpdate', 'codexApply'],
    ['claude', 'claudeUpdate', 'claudeApply'],
    ['pi', 'piUpdate', 'piApply'],
  ] as const)('routes %s Update planning and apply through its complete shared operation service', async (harness, planSpy, applySpy) => {
    const { defaultTuiOperations } = await import('./operations');

    const updatePlan = defaultTuiOperations.plan(harness, 'update');
    expect(operationDispatchSpies[planSpy]).toHaveBeenCalledTimes(1);
    expect(updatePlan.title).toContain('complete');
    expect(updatePlan.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          target: expect.objectContaining({
            label: 'Provider-owned thoth-mem setup',
          }),
        }),
        expect.objectContaining({
          target: expect.objectContaining({
            label: 'CLI-managed install version',
          }),
        }),
      ]),
    );

    const dispatchPlan = { ...updatePlan, id: 'tui-dispatch-test' };
    const result = defaultTuiOperations.apply(dispatchPlan);
    expect(operationDispatchSpies[applySpy]).toHaveBeenCalledWith(dispatchPlan);
    expect(result.summary).toContain('shared apply boundary reached');
  });

  test.each([
    ['opencode', 'opencodeUpdate'],
    ['claude', 'claudeUpdate'],
    ['pi', 'piUpdate'],
  ] as const)('passes project scope and root into the %s context', async (harness, planSpy) => {
    const { defaultTuiOperations } = await import('./operations');
    const projectRoot = join(tmpdir(), 'tui-project-root');

    defaultTuiOperations.plan(harness, 'update', {
      scope: { scope: 'project', projectRoot },
    });
    expect(operationDispatchSpies[planSpy]).toHaveBeenLastCalledWith(
      expect.objectContaining({ scope: 'project', projectRoot }),
    );

    operationDispatchSpies[planSpy].mockClear();
    defaultTuiOperations.plan(harness, 'update');
    const userContext = operationDispatchSpies[planSpy].mock.calls[0]?.[0] as
      | { scope?: string; projectRoot?: string }
      | undefined;
    expect(userContext?.scope ?? 'user').toBe('user');
    expect(userContext?.projectRoot).toBeUndefined();
  });

  test('never passes project scope to Codex', async () => {
    const { defaultTuiOperations } = await import('./operations');

    defaultTuiOperations.plan('codex', 'update', {
      scope: { scope: 'project', projectRoot: join(tmpdir(), 'x') },
    });
    const codexContext = operationDispatchSpies.codexUpdate.mock
      .calls[0]?.[0] as { scope?: string; projectRoot?: string } | undefined;
    expect(codexContext?.scope).not.toBe('project');
    expect(codexContext?.projectRoot).toBeUndefined();
  });

  test('routes Pi Install planning and apply through Pi instead of Codex', async () => {
    const { defaultTuiOperations } = await import('./operations');

    const installPlan = defaultTuiOperations.plan('pi', 'install');
    expect(operationDispatchSpies.piInstall).toHaveBeenCalledTimes(1);
    expect(operationDispatchSpies.codexUpdate).not.toHaveBeenCalled();
    expect(installPlan).toMatchObject({ harness: 'pi', action: 'install' });

    const dispatchPlan = { ...installPlan, id: 'tui-dispatch-test' };
    const result = defaultTuiOperations.apply(dispatchPlan);
    expect(operationDispatchSpies.piApply).toHaveBeenCalledWith(dispatchPlan);
    expect(operationDispatchSpies.codexApply).not.toHaveBeenCalled();
    expect(result.summary).toContain('Pi shared apply boundary reached');
  });

  test.each([
    {
      label: 'supported provider evidence',
      evidence: {
        state: 'supported',
        source: 'provider',
        basis: ['Provider reported persistence and recovery availability.'],
      },
    },
    {
      label: 'degraded harness evidence',
      evidence: {
        state: 'degraded',
        source: 'harness',
        basis: ['Harness reported persistence but not recovery availability.'],
      },
    },
  ] satisfies ReadonlyArray<{
    label: string;
    evidence: ProviderCapabilityEvidence;
  }>)('forwards $label without changing consumer-managed state', async ({
    evidence,
  }) => {
    const { defaultTuiOperations } = await import('./operations');
    const statusWithEvidence = defaultTuiOperations.status as unknown as (
      harness: 'opencode',
      input: ProviderEvidenceInput,
    ) => HarnessStatusReport;

    const report = statusWithEvidence('opencode', {
      providerEvidence: evidence,
    });

    expect(report.providerCapability).toEqual(evidence);
    expect(report.state).not.toBe(evidence.state);
  });

  test('defaults omitted provider evidence to unsupported without failing consumer status', async () => {
    const { defaultTuiOperations } = await import('./operations');
    const report = defaultTuiOperations.status('opencode');

    expect(report.providerCapability).toEqual({
      state: 'unsupported',
      source: 'none',
      basis: [],
    });
    expect(report.state).not.toBe('unknown');
  });
});

describe('shipped model restoration', () => {
  test('projects exact defaults for each harness independently of installed roles', async () => {
    const { getShippedModelRoles } = await import('../model-defaults');
    const expected = [
      ['explorer', 'gpt-6-luna', 'max'],
      ['oracle', 'gpt-6.2-sol', 'xhigh'],
      ['designer', 'gpt-6-luna', 'max'],
      ['worker', 'gpt-6-luna', 'max'],
    ];
    const compact = (harness: HarnessId) =>
      getShippedModelRoles(harness).map(({ role, model, effort }) => [
        role,
        model,
        effort?.kind === 'effort' ? effort.value : 'inherit',
      ]);
    expect(compact('codex')).toEqual(expected);
    expect(compact('pi')).toEqual(
      expected.map(([role, model, effort]) => [
        role,
        `openai-codex/${model}`,
        effort,
      ]),
    );
    expect(compact('opencode')).toEqual([
      ['orchestrator', 'openai/gpt-6.2-sol', 'high'],
      ...expected.map(([role, model, effort]) => [
        role,
        `openai/${model}`,
        effort,
      ]),
    ]);
    expect(compact('claude')).toEqual([
      ['explorer', 'sonnet', 'medium'],
      ['oracle', 'opus', 'high'],
      ['designer', 'sonnet', 'medium'],
      ['worker', 'sonnet', 'medium'],
    ]);
    const mutated = getShippedModelRoles('codex');
    const first = mutated[0];
    if (!first) throw new Error('Missing first default role');
    first.model = 'custom';
    if (first.effort?.kind === 'effort') first.effort.value = 'max';
    expect(compact('codex')).toEqual(expected);
  });
});

test('restore plans retain missing or unsupported Codex effort diagnostics', async () => {
  const { buildRestoreModelPlan } = await import('./operations');
  const root = mkdtempSync(join(tmpdir(), 'restore-model-plan-'));
  try {
    const source = {
      cwd: root,
      homeDir: root,
      codexHome: join(root, '.codex'),
      packageRoot: process.cwd(),
    };
    const missing = buildRestoreModelPlan('codex', [], source);
    expect(missing.canApply).toBe(false);
    expect(
      missing.warnings.some(
        ({ code }) => code === 'codex-effort-model-unsupported',
      ),
    ).toBe(true);
    const catalog = ['gpt-6-luna', 'gpt-6.2-sol'].map((model) => ({
      id: model,
      catalogId: `openai/${model}`,
      label: model,
      provider: 'openai',
      efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      source: 'remote' as const,
    }));
    const ready = buildRestoreModelPlan('codex', catalog, source);
    expect(ready.canApply).toBe(true);
    expect(
      ready.items.map(({ preview }) => JSON.parse(preview ?? '{}')),
    ).toEqual([
      { role: 'explorer', model: 'gpt-6-luna', effort: 'max' },
      { role: 'oracle', model: 'gpt-6.2-sol', effort: 'xhigh' },
      { role: 'designer', model: 'gpt-6-luna', effort: 'max' },
      { role: 'worker', model: 'gpt-6-luna', effort: 'max' },
    ]);
    expect(existsSync(join(root, '.codex'))).toBe(false);
    const unsupported = buildRestoreModelPlan(
      'codex',
      catalog.map((option) => ({ ...option, efforts: ['low'] })),
      source,
    );
    expect(unsupported.canApply).toBe(false);
    const claude = buildRestoreModelPlan('claude', [], source);
    expect(claude.canApply).toBe(false);
    expect(claude.items).toHaveLength(4);
    expect(
      claude.warnings.some(
        ({ code }) => code === 'claude-code-model-cache-owned',
      ),
    ).toBe(true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
