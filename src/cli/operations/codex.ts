import { existsSync } from 'node:fs';
import { basename } from 'node:path';
import type { ProviderEvidenceInput } from '../../harness/types';
import {
  applyCodexSetup,
  buildCodexSetupPlan,
  CODEX_MODEL_GUIDANCE,
  type CodexInstallConfig,
  type CodexSetupPlan,
  type CodexSetupPlanItem,
  installedHookEntries,
  storedHash,
} from '../codex-install';
import type { CodexInstallScope } from '../codex-paths';
import {
  applyCodexPluginSetup,
  buildCodexPluginSetupPlan,
  type CodexCommandExecutor,
  type CodexPluginSetupPlan,
  checkCodexHookCapability,
} from '../codex-plugin-install';
import {
  type FinalizeHarnessInstallOptions,
  finalizeHarnessInstall,
} from '../install-completion';
import {
  getInstallLedgerPath,
  type InstallLedgerOptions,
} from '../install-ledger';
import {
  type ExecutingPackageVersionResult,
  resolveExecutingPackageVersion,
} from '../package-version';
import {
  getRequiredSkillInstallCommand,
  getRequiredSkillPath,
  installRequiredSkill,
  REQUIRED_SKILLS,
} from '../skills';
import { getThothMemSetupCommand } from '../thoth-mem-install';
import type {
  BackupExpectation,
  HarnessAction,
  HarnessOperationAdapter,
  HarnessStatusReport,
  ManagedState,
  ManagedSurface,
  ManagedTarget,
  ModelConfigInput,
  OperationApplyResult,
  OperationContext,
  OperationPlan,
  OperationPlanItem,
  OperationWarning,
} from './types';
import {
  classifyProviderCapabilityEvidence,
  getCliManagedInstallVersionTarget,
  getInstallCompletionEvidence,
} from './types';

export interface CodexOperationContext extends OperationContext {
  trustHooks?: boolean;
  replaceLegacyAgents?: boolean;
  scope?: CodexInstallScope;
  homeDir?: string;
  codexHome?: string;
  packageRoot?: string;
  pluginId?: string;
  resolveExecutingPackageVersion?: () => ExecutingPackageVersionResult;
  codexPluginCommandExecutor?: CodexCommandExecutor;
  buildCodexPluginSetupPlan?: typeof buildCodexPluginSetupPlan;
  applyCodexPluginSetup?: typeof applyCodexPluginSetup;
  buildCodexSetupPlan?: typeof buildCodexSetupPlan;
  applyCodexSetup?: typeof applyCodexSetup;
  installRequiredSkill?: typeof installRequiredSkill;
  finalizeHarnessInstall?: (
    options: FinalizeHarnessInstallOptions,
  ) => ReturnType<typeof finalizeHarnessInstall>;
  runThothMemSetup?: FinalizeHarnessInstallOptions['runThothMemSetup'];
  installLedgerOptions?: InstallLedgerOptions;
}

const CODEX_DISPLAY_NAME = 'Codex';
const codexPlanSources = new WeakMap<
  OperationPlan,
  {
    setupPlan: CodexSetupPlan;
    pluginPlan?: CodexPluginSetupPlan;
    context: CodexOperationContext;
    version?: string;
  }
>();
const codexActions: HarnessAction[] = [
  {
    id: 'codex-doctor',
    kind: 'doctor',
    label: 'Doctor (CLI)',
    description: 'Run thoth-agents doctor --agent=codex (read-only)',
    dryRun: false,
    requiresConfirmation: false,
    supported: true,
  },
  {
    id: 'codex-uninstall',
    kind: 'uninstall',
    label: 'Uninstall (CLI)',
    description:
      'Run thoth-agents uninstall --agent=codex; preview with --dry-run',
    dryRun: true,
    requiresConfirmation: true,
    supported: true,
  },
  {
    id: 'codex-status',
    kind: 'status',
    label: 'Status',
    description: 'Inspect managed Codex setup state',
    dryRun: false,
    requiresConfirmation: false,
    supported: true,
  },
  {
    id: 'codex-list',
    kind: 'list',
    label: 'List',
    description: 'List managed Codex surfaces and actions',
    dryRun: false,
    requiresConfirmation: false,
    supported: true,
  },
  {
    id: 'codex-install',
    kind: 'install',
    label: 'Install',
    description: 'Preview native plugin installation and assisted setup',
    dryRun: true,
    requiresConfirmation: true,
    supported: true,
  },
  {
    id: 'codex-update',
    kind: 'update',
    label: 'Update',
    description: 'Preview Codex managed setup refresh',
    dryRun: true,
    requiresConfirmation: true,
    supported: true,
  },
  {
    id: 'codex-sync',
    kind: 'sync',
    label: 'Sync',
    description: 'Verify native delivery and preview legacy cleanup',
    dryRun: true,
    requiresConfirmation: true,
    supported: true,
  },
  {
    id: 'codex-model-config',
    kind: 'model-config',
    label: 'Model (native only)',
    description: CODEX_MODEL_GUIDANCE,
    disabledReason: CODEX_MODEL_GUIDANCE,
    dryRun: false,
    requiresConfirmation: false,
    supported: false,
  },
];

export const codexOperationAdapter = {
  id: 'codex',
  displayName: CODEX_DISPLAY_NAME,
  available: true,
  description: 'Native Codex plugin and legacy cleanup.',
  actions: codexActions,
} as const satisfies HarnessOperationAdapter;

function codexConfig(
  context: CodexOperationContext = { cwd: process.cwd() },
  dryRun: boolean,
): CodexInstallConfig {
  return {
    dryRun,
    reset: false,
    scope: context.scope ?? 'user',
    projectRoot: context.cwd,
    homeDir: context.homeDir,
    codexHome: context.codexHome,
    packageRoot: context.packageRoot,
    pluginId: context.pluginId,
    trustHooks: context.trustHooks,
    replaceLegacyAgents: context.replaceLegacyAgents,
    commandExecutor: context.codexPluginCommandExecutor,
  };
}

function codexDisclaimers() {
  return [
    {
      message:
        'Codex root orchestration remains ambient instructions, not a generated root/orchestrator subagent model surface.',
      code: 'codex-root-guidance-only',
    },
    {
      message:
        'Provider-per-role behavior and permissions are instruction-level or user-managed unless Codex exposes runtime controls.',
      code: 'codex-runtime-limits',
    },
  ];
}

function warning(message: string, code: string): OperationWarning {
  return { severity: 'important', message, code };
}

function targetForItem(
  item: CodexSetupPlanItem,
  state?: ManagedState,
  observed?: string,
): ManagedTarget {
  return {
    kind:
      item.kind === 'managed-model-state'
        ? 'memory-state'
        : 'generated-artifact',
    path: item.targetPath,
    label: item.role
      ? `Legacy Codex ${item.role} TOML`
      : item.kind.replaceAll('-', ' '),
    state,
    expected: item.action,
    observed,
    description: item.description,
  };
}

function surfaceForItem(item: CodexSetupPlanItem): ManagedSurface {
  return {
    id: `${item.kind}:${item.role ?? basename(item.targetPath)}`,
    label: item.role
      ? `Legacy Codex ${item.role} TOML`
      : item.kind.replaceAll('-', ' '),
    path: item.targetPath,
    description: item.description,
  };
}

function backupForItem(item: CodexSetupPlanItem): BackupExpectation {
  return {
    required: item.requiresBackup,
    strategy: item.requiresBackup ? 'managed-backup-file' : 'none',
    destinations: item.requiresBackup
      ? [
          {
            path: item.backup ?? `${item.targetPath}.bak`,
            label: 'managed backup',
          },
        ]
      : [],
  };
}

function aggregateState(states: ManagedState[]): ManagedState {
  if (states.includes('unknown')) return 'unknown';
  if (states.includes('drift')) return 'drift';
  if (states.includes('outdated')) return 'outdated';
  if (states.includes('missing')) return 'missing';
  return 'installed';
}

function statusSummary(state: ManagedState): string {
  switch (state) {
    case 'installed':
      return 'Codex managed setup surfaces are installed and current.';
    case 'missing':
      return 'Codex managed setup surfaces are missing.';
    case 'drift':
      return 'Codex managed setup exists but differs from expected managed output.';
    case 'outdated':
      return 'Codex managed setup includes an older generated package artifact.';
    case 'unknown':
      return 'Codex managed setup could not be classified safely.';
  }
}

function codexRequiredSkillStatus(context: CodexOperationContext): {
  targets: ManagedTarget[];
  diagnostics: OperationWarning[];
} {
  const targets: ManagedTarget[] = REQUIRED_SKILLS.map((skill) => {
    const path = getRequiredSkillPath(skill, 'codex', context.homeDir);
    const installed = existsSync(path);
    return {
      kind: 'skill',
      path,
      label: `Codex required skill: ${skill.name}`,
      state: installed ? 'installed' : 'missing',
      expected: 'required global Codex skill',
      observed: installed ? 'installed' : 'missing',
    };
  });
  return {
    targets,
    diagnostics: targets.some((target) => target.state === 'missing')
      ? [
          {
            severity: 'important',
            code: 'codex-required-skills-missing',
            message:
              'Required Codex skills are missing; run install, update, or sync to restore them.',
          },
        ]
      : [],
  };
}

function codexRequiredSkillPlanItem(): OperationPlanItem {
  return {
    title: 'Install required external skills for Codex',
    target: {
      kind: 'skill',
      label: 'Required Codex skills',
      expected: REQUIRED_SKILLS.map(({ name }) => name).join(', '),
    },
    preview: JSON.stringify(
      REQUIRED_SKILLS.map((skill) => ({
        name: skill.name,
        ...getRequiredSkillInstallCommand(skill, 'codex'),
      })),
      null,
      2,
    ),
  };
}

export function getCodexStatus(
  context: CodexOperationContext = { cwd: process.cwd() },
  evidence: ProviderEvidenceInput = {},
): HarnessStatusReport {
  return inspectStatus(context, evidence);
}
function inspectStatus(
  context: CodexOperationContext,
  evidence: ProviderEvidenceInput,
  preview?: CodexSetupPlan,
): HarnessStatusReport {
  const providerCapability = classifyProviderCapabilityEvidence(evidence);
  const installVersionTarget = getCliManagedInstallVersionTarget('codex', {
    env: context.env,
    homeDir: context.homeDir,
  });
  let plan: CodexSetupPlan;
  try {
    plan = preview ?? buildCodexSetupPlan(codexConfig(context, true));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      harness: 'codex',
      displayName: CODEX_DISPLAY_NAME,
      state: 'unknown',
      summary: `Codex setup plan could not be built: ${message}`,
      targets: [installVersionTarget],
      diagnostics: [
        {
          severity: 'critical',
          message,
          code: 'codex-plan-build-failed',
        },
      ],
      actions: codexActions,
      providerCapability,
      disclaimers: codexDisclaimers(),
    };
  }

  const capability = checkCodexHookCapability(plan.hookCapabilityConfig);
  const native: ManagedTarget = {
    kind: 'package',
    label: 'Native Codex plugin',
    state: capability.success ? 'installed' : 'missing',
    observed:
      capability.error ??
      'Hook-capable bundle present (trust reviewed separately)',
  };
  const legacy = plan.items.filter(
    (item) => item.action !== 'diagnose-only' && item.action !== 'trust-hooks',
  );
  const { conflicts } = plan;
  const requiredSkills = codexRequiredSkillStatus(context);
  const state = aggregateState([
    native.state ?? 'unknown',
    conflicts.length ? 'drift' : legacy.length ? 'outdated' : 'installed',
    ...requiredSkills.targets.map((target) => target.state ?? 'unknown'),
  ]);
  const diagnostics: OperationWarning[] = plan.diagnostics.map((message) => ({
    severity: conflicts.includes(message)
      ? ('important' as const)
      : ('minor' as const),
    message,
    code: conflicts.includes(message)
      ? 'codex-preserved-legacy'
      : 'codex-diagnostic',
  }));
  diagnostics.push(...requiredSkills.diagnostics);
  if (capability.error)
    diagnostics.push(
      warning(capability.error, 'codex-hook-prerequisite-failed'),
    );
  if (capability.declarations) {
    diagnostics.push(
      ...capability.diagnostics.map((message) => ({
        severity: 'minor' as const,
        message,
        code: 'codex-hook-prerequisite-passed',
      })),
    );
    try {
      for (const [key, hash] of Object.entries(
        installedHookEntries(capability.declarations, context.pluginId),
      )) {
        if (storedHash(plan.snapshot.config, key) !== hash)
          diagnostics.push(
            warning(
              `Hook ${key} untrusted or modified; delivery unavailable until reviewed in /hooks.`,
              'codex-hook-untrusted',
            ),
          );
      }
    } catch (error) {
      diagnostics.push(warning(String(error), 'codex-hook-inspection-failed'));
    }
  }
  return {
    harness: 'codex',
    displayName: CODEX_DISPLAY_NAME,
    state,
    summary:
      statusSummary(state) +
      (diagnostics.some(
        (item) =>
          item.code === 'codex-hook-untrusted' ||
          item.code === 'codex-hook-inspection-failed',
      )
        ? ' Hook delivery is not verified; review /hooks.'
        : ''),
    targets: [
      native,
      ...legacy.map((item) => targetForItem(item, 'outdated')),
      ...requiredSkills.targets,
      installVersionTarget,
    ],
    diagnostics,
    actions: codexActions,
    providerCapability,
    disclaimers: [
      ...codexDisclaimers(),
      ...plan.disclaimers.map((message) => ({ message })),
    ],
  };
}

function planItemFromSetup(item: CodexSetupPlanItem): OperationPlanItem {
  return {
    title: item.description,
    target: targetForItem(item),
    backup: backupForItem(item),
  };
}

function planItemFromPluginSetup(
  item: CodexPluginSetupPlan['items'][number],
): OperationPlanItem {
  return {
    title: item.description,
    target: {
      kind: 'package',
      path: item.targetPath,
      label: 'Codex native plugin manager target',
    },
    preview: item.command
      ? `${item.command.executable} ${item.command.args.join(' ')}`
      : `Remove exact preflight-approved Codex root ${item.cleanupRoot?.relativePath ?? item.targetPath}`,
    backup: { required: false, strategy: 'external' },
  };
}

function codexLedgerOptions(
  context: CodexOperationContext,
): InstallLedgerOptions {
  return (
    context.installLedgerOptions ?? {
      env: context.env,
      homeDir: context.homeDir,
    }
  );
}

function planFromSetup(
  id: string,
  action: OperationPlan['action'],
  title: string,
  summary: string,
  setupPlan: CodexSetupPlan,
  context: CodexOperationContext,
  completion?: { pluginPlan: CodexPluginSetupPlan; version: string },
): OperationPlan {
  const status = inspectStatus(context, {}, setupPlan);
  const hookUnavailable = status.diagnostics.some(
    (diagnostic) => diagnostic.code === 'codex-hook-prerequisite-failed',
  );
  // Preserved legacy conflicts do not authorize replacement or block unrelated safe setup.
  const canApply =
    status.state !== 'unknown' &&
    (completion?.pluginPlan.ready ?? true) &&
    !(action === 'sync' && hookUnavailable);
  const providerCommand = getThothMemSetupCommand('codex', true);
  const nativePluginItems: OperationPlanItem[] = completion
    ? completion.pluginPlan.items.length > 0
      ? completion.pluginPlan.items.map(planItemFromPluginSetup)
      : [
          {
            title: 'Verify Codex native plugin manager state',
            target: {
              kind: 'package',
              label: 'Codex native thoth-agents plugin',
            },
            preview:
              'Inspect and post-verify the canonical thoth-agents marketplace and enabled plugin.',
            backup: { required: false, strategy: 'external' },
          },
        ]
    : [];
  const completionItems: OperationPlanItem[] = completion
    ? [
        {
          title: 'Plan provider-owned thoth-mem setup for Codex',
          target: {
            kind: 'surface',
            label: 'Provider-owned thoth-mem setup',
          },
          preview: `${providerCommand.command} ${providerCommand.args.join(' ')}`,
        },
        {
          title: 'Record completed Codex CLI install',
          target: {
            kind: 'file',
            path: getInstallLedgerPath(codexLedgerOptions(context)),
            label: 'CLI-managed install version',
            expected: `recorded ${completion.version}`,
          },
          preview: JSON.stringify({
            harness: 'codex',
            version: completion.version,
          }),
        },
      ]
    : [];
  const plan: OperationPlan = {
    id,
    harness: 'codex',
    action,
    title,
    summary,
    dryRun: true,
    canApply,
    targets: status.targets,
    surfaces: setupPlan.items
      .filter((item) => item.action !== 'diagnose-only')
      .map(surfaceForItem),
    backup: {
      required: setupPlan.items.some((item) => item.requiresBackup),
      strategy: 'existing-helper',
      description:
        'Codex setup apply uses the existing installer backup behavior for files that already exist.',
    },
    items: [
      ...nativePluginItems,
      ...setupPlan.items.map(planItemFromSetup),
      codexRequiredSkillPlanItem(),
      ...completionItems,
    ],
    warnings: [
      ...status.diagnostics.map((diagnostic) =>
        action !== 'sync' &&
        diagnostic.code === 'codex-hook-prerequisite-failed'
          ? warning(
              `${diagnostic.message} Planned migration is conditional on the plugin step passing this prerequisite.`,
              'codex-hook-prerequisite-preview',
            )
          : diagnostic,
      ),
      ...(canApply
        ? []
        : [
            warning(
              `Codex state is ${status.state}; apply is disabled until the state is safely classified or repaired.`,
              'codex-unsafe-state',
            ),
          ]),
    ],
    disclaimers: [
      ...codexDisclaimers(),
      ...setupPlan.disclaimers.map((message) => ({ message })),
    ],
  };
  codexPlanSources.set(plan, {
    setupPlan,
    context,
    ...(completion
      ? {
          pluginPlan: completion.pluginPlan,
          version: completion.version,
        }
      : {}),
  });
  return plan;
}

function previewSetup(
  context: CodexOperationContext,
  action: 'install' | 'update' | 'sync',
): CodexSetupPlan | OperationPlan {
  const buildSetup = context.buildCodexSetupPlan ?? buildCodexSetupPlan;
  try {
    return buildSetup(codexConfig(context, true));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      id: `codex-${action}-preview`,
      harness: 'codex',
      action,
      title: `Blocked Codex ${action}`,
      summary: message,
      dryRun: true,
      canApply: false,
      targets: [],
      surfaces: [],
      items: [],
      backup: { required: false, strategy: 'none' },
      warnings: [
        { message, severity: 'critical', code: 'codex-plan-build-failed' },
      ],
      disclaimers: codexDisclaimers(),
    };
  }
}

function buildCompleteCodexPlan(
  action: 'install' | 'update',
  context: CodexOperationContext,
): OperationPlan {
  const resolveVersion =
    context.resolveExecutingPackageVersion ?? resolveExecutingPackageVersion;
  const packageVersion = resolveVersion();
  const buildPlugin =
    context.buildCodexPluginSetupPlan ?? buildCodexPluginSetupPlan;
  const pluginPlan = buildPlugin({
    codexHome: context.codexHome,
    dryRun: true,
    expectedVersion: packageVersion.ok ? packageVersion.version : '0.0.0',
    homeDir: context.homeDir,
    projectRoot: context.cwd,
    commandExecutor: context.codexPluginCommandExecutor,
  });
  const setupPlan = previewSetup(context, action);
  if ('canApply' in setupPlan) return setupPlan;
  const plan = planFromSetup(
    `codex-${action}-preview`,
    action,
    `${action === 'install' ? 'Install' : 'Update'} complete Codex setup`,
    `Preview Codex native plugin, legacy cleanup, required skills, provider setup, and CLI ledger ${action}.`,
    setupPlan,
    context,
    packageVersion.ok
      ? { pluginPlan, version: packageVersion.version }
      : undefined,
  );
  if (!packageVersion.ok) {
    plan.canApply = false;
    plan.warnings.push(
      warning(packageVersion.error.message, 'codex-package-version-unresolved'),
    );
  }
  if (!pluginPlan.ready) {
    plan.canApply = false;
    plan.warnings.push(
      warning(
        'Codex native plugin manager state is not safe to mutate.',
        'codex-native-plugin-not-ready',
      ),
    );
  }
  return plan;
}

export function buildCodexUpdatePlan(
  context: CodexOperationContext = { cwd: process.cwd() },
): OperationPlan {
  return buildCompleteCodexPlan('update', context);
}

export function buildCodexSyncPlan(
  context: CodexOperationContext = { cwd: process.cwd() },
): OperationPlan {
  const setupPlan = previewSetup(context, 'sync');
  if ('canApply' in setupPlan) return setupPlan;
  return planFromSetup(
    'codex-sync-preview',
    'sync',
    'Sync Codex plugin assistance',
    'Verify native plugin delivery and preview attributable legacy cleanup.',
    setupPlan,
    context,
  );
}

export function buildCodexInstallPlan(
  context: CodexOperationContext = { cwd: process.cwd() },
): OperationPlan {
  return buildCompleteCodexPlan('install', context);
}

export function buildCodexModelPlan(
  _input: ModelConfigInput,
  _context?: CodexOperationContext,
): OperationPlan {
  return {
    id: 'codex-native-model',
    harness: 'codex',
    action: 'model-config',
    title: 'Native Codex model selection',
    summary: CODEX_MODEL_GUIDANCE,
    dryRun: true,
    canApply: false,
    targets: [],
    surfaces: [],
    items: [],
    backup: { required: false, strategy: 'none' },
    warnings: [warning(CODEX_MODEL_GUIDANCE, 'codex-model-retired')],
    disclaimers: codexDisclaimers(),
  };
}

function rejectPlan(
  plan: OperationPlan,
  message: string,
  severity: OperationWarning['severity'] = 'critical',
): OperationApplyResult {
  return {
    harness: plan.harness,
    action: plan.action,
    applied: false,
    summary: message,
    changedTargets: [],
    backups: [],
    warnings: [{ severity, message }],
    disclaimers: codexDisclaimers(),
  };
}

function validateCodexPlan(plan: OperationPlan): OperationApplyResult | null {
  if (plan.harness !== 'codex') {
    return rejectPlan(plan, 'Only Codex operation plans can be applied.');
  }
  if (!plan.canApply) {
    return rejectPlan(
      plan,
      'Codex plan cannot be applied because canApply is false.',
    );
  }
  if (!['install', 'update', 'sync'].includes(plan.action)) {
    return rejectPlan(plan, `Unsupported Codex apply action: ${plan.action}.`);
  }
  if (plan.items.length === 0) {
    return rejectPlan(plan, 'Codex plan has no items to apply.');
  }
  return null;
}

export function applyCodexPlan(plan: OperationPlan): OperationApplyResult {
  const rejection = validateCodexPlan(plan);
  if (rejection) return rejection;

  const source = codexPlanSources.get(plan);
  if (!source) {
    return rejectPlan(
      plan,
      'Codex setup plan was not produced by a Codex operation plan builder in this process.',
    );
  }
  if (source.version) {
    const resolveVersion =
      source.context.resolveExecutingPackageVersion ??
      resolveExecutingPackageVersion;
    const currentVersion = resolveVersion();
    if (!currentVersion.ok || currentVersion.version !== source.version) {
      return rejectPlan(
        plan,
        currentVersion.ok
          ? `Approved package version changed from ${source.version} to ${currentVersion.version} before apply.`
          : currentVersion.error.message,
      );
    }
  }

  const changedTargets: ManagedTarget[] = [];
  const warnings: OperationWarning[] = [];
  if (source.pluginPlan) {
    const applyPlugin =
      source.context.applyCodexPluginSetup ?? applyCodexPluginSetup;
    const nativeResult = applyPlugin({
      ...source.pluginPlan,
      dryRun: false,
    });
    warnings.push(
      ...nativeResult.diagnostics.map((message) => ({
        severity: 'minor' as const,
        code: 'codex-native-plugin-diagnostic',
        message,
      })),
    );
    changedTargets.push(
      ...nativeResult.changed.map((path) => ({
        kind: 'package' as const,
        path,
        label: 'Codex native plugin manager target',
        state: 'installed' as const,
      })),
    );
    if (!nativeResult.success) {
      const message = nativeResult.error ?? 'Codex native plugin setup failed.';
      warnings.push({
        severity: 'critical',
        code: 'codex-native-plugin-failed',
        message,
      });
      return {
        harness: 'codex',
        action: plan.action,
        applied: false,
        summary: message,
        changedTargets,
        backups: [],
        warnings,
        disclaimers: codexDisclaimers(),
      };
    }
  }

  const applySetup = source.context.applyCodexSetup ?? applyCodexSetup;
  const result = applySetup({ ...source.setupPlan, dryRun: false });
  warnings.push(
    ...result.diagnostics.map((message) =>
      warning(message, 'codex-setup-diagnostic'),
    ),
  );
  const requiredSkillWarnings: OperationWarning[] = [];
  const requiredSkillTargets: ManagedTarget[] = [];
  let success = false;
  let summary: string;
  try {
    if (result.success) {
      const installSkill =
        source.context.installRequiredSkill ?? installRequiredSkill;
      for (const skill of REQUIRED_SKILLS) {
        const installed = installSkill(skill, 'codex', {
          homeDir: source.context.homeDir,
        });
        const success = installed.status !== 'failed';
        requiredSkillTargets.push({
          kind: 'skill',
          path: installed.skillPath,
          label: `Codex required skill: ${skill.name}`,
          state: success ? 'installed' : 'drift',
          observed: success ? installed.status : 'installation failed',
        });
        if (!success) {
          requiredSkillWarnings.push({
            severity: 'critical',
            code: 'codex-required-skill-failed',
            message: `Failed to install required Codex skill: ${skill.name}.`,
          });
        }
      }
    }
    success = result.success && requiredSkillWarnings.length === 0;
    summary = success
      ? `Applied Codex managed ${plan.action} plan.`
      : requiredSkillWarnings.length > 0
        ? `Required Codex skills failed to install.`
        : (result.error ?? `Failed to apply Codex ${plan.action} plan.`);
    warnings.push(...requiredSkillWarnings);
    if (!result.success) {
      warnings.push({
        severity: 'critical',
        message: result.error ?? 'Codex setup apply failed.',
      });
    }
    changedTargets.push(
      ...result.changed.map((path) => ({
        kind: path.endsWith('.json')
          ? ('memory-state' as const)
          : ('generated-artifact' as const),
        path,
        label: basename(path),
        state: existsSync(path) ? ('installed' as const) : ('missing' as const),
        observed: existsSync(path) ? 'Updated' : 'Retired legacy file',
      })),
      ...requiredSkillTargets,
    );

    if (success && source.version && plan.action !== 'sync') {
      const finalize =
        source.context.finalizeHarnessInstall ?? finalizeHarnessInstall;
      const completion = finalize({
        harness: 'codex',
        version: source.version,
        dryRun: false,
        cwd: source.context.cwd,
        runThothMemSetup: source.context.runThothMemSetup,
        ledgerOptions: codexLedgerOptions(source.context),
      });
      const completionEvidence = getInstallCompletionEvidence(completion, {
        codePrefix: 'codex',
        version: source.version,
        fallbackError: 'Codex install finalization failed.',
      });
      warnings.push(...completionEvidence.warnings);
      changedTargets.push(...completionEvidence.targets);
      if (completion.success) {
        summary = `Applied complete Codex ${plan.action} plan.`;
      } else {
        success = false;
        summary = completion.error ?? 'Codex install finalization failed.';
      }
    }
  } catch (error) {
    success = false;
    summary = `Codex assistance failed: ${error}`;
    warnings.push({ severity: 'critical', message: summary });
  }
  if (!success && result.rollback) {
    const messages = result.rollback();
    warnings.push(
      warning(
        messages.length
          ? messages.join(' ')
          : 'Rolled back local Codex setup. Native manager and external integrations are independent.',
        'codex-rollback',
      ),
    );
    if (!messages.length) {
      for (const path of result.changed) {
        const index = changedTargets.findIndex(
          (target) => target.path === path,
        );
        if (index >= 0) changedTargets.splice(index, 1);
      }
    }
  }
  return {
    harness: 'codex',
    action: plan.action,
    applied: success,
    summary,
    changedTargets,
    backups: (result.backups ?? [])
      .filter((path) => existsSync(path))
      .map((path) => ({ path, label: 'managed backup' })),
    warnings,
    disclaimers: codexDisclaimers(),
  };
}
