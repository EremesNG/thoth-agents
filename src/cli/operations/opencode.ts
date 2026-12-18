import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ALL_AGENT_NAMES } from '../../config';
import type { ProviderEvidenceInput } from '../../harness/types';
import {
  isManagedOpenCodePlugin,
  type OpenCodeMainConfigUpdate,
  parseConfig,
  pluginEntries,
  updateOpenCodeMainConfig,
  writeConfig,
  writeLiteConfig,
} from '../config-io';
import {
  type FinalizeHarnessInstallOptions,
  finalizeHarnessInstall,
} from '../install-completion';
import {
  getInstallLedgerPath,
  type InstallLedgerOptions,
} from '../install-ledger';
import {
  assertProjectContainment,
  getProjectApplyDestinations,
} from '../install-scope';
import {
  readManagedModelState,
  writeManagedModelState,
} from '../managed-state-io';
import { resolveOpenCodeEffort } from '../opencode-effort';
import {
  activeOpenCodeProfile,
  effectiveOpenCodeProfile,
  openCodeProfileStore,
  withoutLegacyPresets,
} from '../opencode-profiles';
import {
  getLegacyOpenCodeSkillBackupRoot,
  getOpenCodeOwnedSkillEntries,
  inspectLegacyOpenCodeSkills,
  type OpenCodeOwnedSkillSyncOptions,
  type OpenCodeOwnedSkillSyncResult,
  syncOpenCodeOwnedSkills,
} from '../owned-skills';
import {
  type ExecutingPackageVersionResult,
  resolveExecutingPackageVersion,
} from '../package-version';
import {
  ensureConfigDir,
  getExistingConfigPath,
  getExistingLiteConfigPath,
  getOpenCodeManagedModelStatePath,
  type OpenCodePathScope,
} from '../paths';
import { generateLiteConfig, MODEL_MAPPINGS } from '../providers';
import {
  getInstalledRequiredSkillPath,
  getRequiredSkillInstallCommand,
  getRequiredSkillPath,
  installRequiredSkill,
  REQUIRED_SKILLS,
  requiredSkillProjectRoot,
} from '../skills';
import {
  getOpenCodeVersionSync,
  isSupportedOpenCodeVersion,
  OPENCODE_MIN_VERSION,
  OPENCODE_VERSION_REQUIREMENT,
} from '../system';
import { getThothMemSetupCommand } from '../thoth-mem-install';
import type { ConfigMergeResult, OpenCodeConfig } from '../types';
import type {
  HarnessAction,
  HarnessOperationAdapter,
  HarnessStatusReport,
  ManagedState,
  ManagedTarget,
  ModelConfigInput,
  ModelRoleInput,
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

const PACKAGE_NAME = 'thoth-agents';
const EXECUTING_PACKAGE_VERSION = resolveExecutingPackageVersion();
const EXPECTED_PLUGIN = EXECUTING_PACKAGE_VERSION.ok
  ? `${PACKAGE_NAME}@${EXECUTING_PACKAGE_VERSION.version}`
  : null;
const OPENAI_PROFILE = 'openai';
const APPLIED_MODELS_PROFILE = 'agents';
const ROLE_NAMES = [...ALL_AGENT_NAMES];

interface NormalizedOpenCodeRoleOverride {
  readonly role: string;
  readonly model: string;
  readonly variant: string | null;
}

export interface OpenCodeOperationContext extends OperationContext {
  getOpenCodeVersion?: () => string | null;
  resolveExecutingPackageVersion?: () => ExecutingPackageVersionResult;
  updateOpenCodeMainConfig?: (
    update: OpenCodeMainConfigUpdate,
  ) => ConfigMergeResult;
  writeLiteConfig?: typeof writeLiteConfig;
  syncOpenCodeOwnedSkills?: (
    options: OpenCodeOwnedSkillSyncOptions,
  ) => OpenCodeOwnedSkillSyncResult;
  installRequiredSkill?: typeof installRequiredSkill;
  finalizeHarnessInstall?: (
    options: FinalizeHarnessInstallOptions,
  ) => ReturnType<typeof finalizeHarnessInstall>;
  runThothMemSetup?: FinalizeHarnessInstallOptions['runThothMemSetup'];
  installLedgerOptions?: InstallLedgerOptions;
}

type IssuedOpenCodePayload =
  | {
      readonly kind: 'fixed';
      readonly action: 'install' | 'update' | 'sync';
      readonly version: string;
    }
  | {
      readonly kind: 'model';
      readonly roles: readonly NormalizedOpenCodeRoleOverride[];
    };

interface IssuedOpenCodePlan {
  readonly planDigest: string;
  readonly liveStatusDigest: string;
  readonly harness: 'opencode';
  readonly action: 'install' | 'update' | 'sync' | 'model-config';
  readonly context: OperationContext;
  readonly runtimeContext: OpenCodeOperationContext;
  readonly payload: IssuedOpenCodePayload;
}

const issuedOpenCodePlans = new WeakMap<OperationPlan, IssuedOpenCodePlan>();

interface CanonicalDigestResult {
  ok: boolean;
  digest?: string;
}

class NonCanonicalDataError extends Error {}

function rejectSerializationHook(
  value: object,
  prototype: object | null,
): void {
  if (Object.getOwnPropertyDescriptor(value, 'toJSON')) {
    throw new NonCanonicalDataError('Own toJSON hooks are not canonical data.');
  }
  let current = prototype;
  while (current) {
    if (Object.getOwnPropertyDescriptor(current, 'toJSON')) {
      throw new NonCanonicalDataError(
        'Inherited toJSON hooks are not canonical data.',
      );
    }
    current = Object.getPrototypeOf(current);
  }
}

function canonicalData(value: unknown, active: Set<object>): string {
  if (value === null) return 'null';
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new NonCanonicalDataError('Non-finite numbers are not canonical.');
    }
    return JSON.stringify(value);
  }
  if (typeof value !== 'object') {
    throw new NonCanonicalDataError('Only JSON-like data is canonical.');
  }
  if (active.has(value)) {
    throw new NonCanonicalDataError('Cycles are not canonical.');
  }

  const prototype = Object.getPrototypeOf(value);
  const array = Array.isArray(value);
  if (
    (array && prototype !== Array.prototype) ||
    (!array && prototype !== Object.prototype && prototype !== null)
  ) {
    throw new NonCanonicalDataError('Non-plain prototypes are not canonical.');
  }
  rejectSerializationHook(value, prototype);

  const ownKeys = Reflect.ownKeys(value);
  if (ownKeys.some((key) => typeof key === 'symbol')) {
    throw new NonCanonicalDataError('Symbol keys are not canonical.');
  }
  const keys = ownKeys as string[];
  active.add(value);
  try {
    if (array) {
      const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
      if (!lengthDescriptor || !('value' in lengthDescriptor)) {
        throw new NonCanonicalDataError('Array length must be data.');
      }
      const length = lengthDescriptor.value;
      if (!Number.isSafeInteger(length) || length < 0) {
        throw new NonCanonicalDataError('Array length is invalid.');
      }
      const indexKeys = keys.filter((key) => key !== 'length');
      if (
        indexKeys.length !== length ||
        indexKeys.some(
          (key) =>
            !/^(0|[1-9]\d*)$/.test(key) ||
            Number(key) >= length ||
            String(Number(key)) !== key,
        )
      ) {
        throw new NonCanonicalDataError(
          'Sparse arrays and extra array properties are not canonical.',
        );
      }
      const parts: string[] = [];
      for (let index = 0; index < length; index += 1) {
        const descriptor = Object.getOwnPropertyDescriptor(
          value,
          String(index),
        );
        if (!descriptor || !('value' in descriptor)) {
          throw new NonCanonicalDataError('Array accessors are not canonical.');
        }
        parts.push(canonicalData(descriptor.value, active));
      }
      return `[${parts.join(',')}]`;
    }

    const parts: string[] = [];
    for (const key of keys.sort()) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !('value' in descriptor)) {
        throw new NonCanonicalDataError('Accessors are not canonical.');
      }
      parts.push(
        `${JSON.stringify(key)}:${canonicalData(descriptor.value, active)}`,
      );
    }
    return `{${parts.join(',')}}`;
  } finally {
    active.delete(value);
  }
}

function canonicalDigest(value: unknown): CanonicalDigestResult {
  try {
    const serialized = canonicalData(value, new Set());
    return {
      ok: true,
      digest: createHash('sha256').update(serialized).digest('hex'),
    };
  } catch {
    return { ok: false };
  }
}

function liveStatusDigest(status: HarnessStatusReport): CanonicalDigestResult {
  return canonicalDigest({
    state: status.state,
    diagnostics: status.diagnostics,
    targets: status.targets,
  });
}

function immutableContext(context: OperationContext): OperationContext {
  return Object.freeze({
    cwd: context.cwd,
    ...(context.scope ? { scope: context.scope } : {}),
    ...(context.projectRoot ? { projectRoot: context.projectRoot } : {}),
    ...(context.env ? { env: Object.freeze({ ...context.env }) } : {}),
  });
}

function issueOpenCodePlan(
  plan: OperationPlan,
  status: HarnessStatusReport,
  context: OpenCodeOperationContext,
  payload: IssuedOpenCodePayload,
): OperationPlan {
  const planDigest = canonicalDigest(plan);
  const statusDigest = liveStatusDigest(status);
  if (
    !planDigest.ok ||
    !planDigest.digest ||
    !statusDigest.ok ||
    !statusDigest.digest
  ) {
    return plan;
  }
  const immutablePayload: IssuedOpenCodePayload =
    payload.kind === 'fixed'
      ? Object.freeze({
          kind: 'fixed',
          action: payload.action,
          version: payload.version,
        })
      : Object.freeze({
          kind: 'model',
          roles: Object.freeze(
            payload.roles.map((role) => Object.freeze({ ...role })),
          ),
        });
  issuedOpenCodePlans.set(plan, {
    planDigest: planDigest.digest,
    liveStatusDigest: statusDigest.digest,
    harness: 'opencode',
    action: payload.kind === 'model' ? 'model-config' : payload.action,
    context: immutableContext(context),
    runtimeContext: context,
    payload: immutablePayload,
  });
  return plan;
}

const openCodeActions: HarnessAction[] = [
  {
    id: 'opencode-status',
    kind: 'status',
    label: 'Status',
    description: 'Inspect managed OpenCode config state',
    dryRun: false,
    requiresConfirmation: false,
    supported: true,
  },
  {
    id: 'opencode-list',
    kind: 'list',
    label: 'List',
    description: 'List managed OpenCode surfaces and actions',
    dryRun: false,
    requiresConfirmation: false,
    supported: true,
  },
  {
    id: 'opencode-install',
    kind: 'install',
    label: 'Install',
    description: 'Preview OpenCode install with required external skills',
    dryRun: true,
    requiresConfirmation: true,
    supported: true,
  },
  {
    id: 'opencode-update',
    kind: 'update',
    label: 'Update',
    description: 'Preview OpenCode plugin entry updates',
    dryRun: true,
    requiresConfirmation: true,
    supported: true,
  },
  {
    id: 'opencode-sync',
    kind: 'sync',
    label: 'Sync',
    description: 'Preview OpenCode managed configuration sync',
    dryRun: true,
    requiresConfirmation: true,
    supported: true,
  },
  {
    id: 'opencode-model-config',
    kind: 'model-config',
    label: 'Model',
    description: 'Preview OpenCode role model override changes',
    dryRun: true,
    requiresConfirmation: true,
    supported: true,
  },
];

export const opencodeOperationAdapter = {
  id: 'opencode',
  displayName: 'OpenCode',
  available: true,
  description: `OpenCode ${OPENCODE_MIN_VERSION} or later: pinned plugin and configuration surfaces.`,
  actions: openCodeActions,
} as const satisfies HarnessOperationAdapter;

/** Path selection for a context: project scope roots everything at the project. */
function pathScope(context: OperationContext): OpenCodePathScope {
  return context.scope === 'project'
    ? { scope: 'project', projectRoot: context.projectRoot ?? context.cwd }
    : {};
}

function targetForMainConfig(
  target: OpenCodePathScope,
  state?: ManagedState,
): ManagedTarget {
  return {
    kind: 'config',
    path: getExistingConfigPath(target),
    label: 'OpenCode config',
    ...(state ? { state } : {}),
    expected: EXPECTED_PLUGIN
      ? `plugins includes ${EXPECTED_PLUGIN}`
      : 'plugins version unavailable',
  };
}

function targetForLiteConfig(
  target: OpenCodePathScope,
  state?: ManagedState,
): ManagedTarget {
  return {
    kind: 'config',
    path: getExistingLiteConfigPath(target),
    label: 'thoth-agents config',
    ...(state ? { state } : {}),
    expected: `three-role ${OPENAI_PROFILE} roster`,
  };
}

function targetForProfiles(target: OpenCodePathScope): ManagedTarget {
  return {
    kind: 'config',
    path: openCodeProfileStore(undefined, target).paths[
      target.scope === 'project' ? 'project' : 'global'
    ],
    label: 'OpenCode model profiles',
    expected: 'complete active model profile',
  };
}

function shippedProfilePlanItem(target: OpenCodePathScope): OperationPlanItem {
  return {
    title:
      'Sync built-in OpenAI model profile (preserve customized roles and valid active selection)',
    target: targetForProfiles(target),
    preview: JSON.stringify(
      { version: 1, profiles: { openai: { agents: MODEL_MAPPINGS.openai } } },
      null,
      2,
    ),
  };
}

function titleCaseSkillName(value: string): string {
  return value
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => {
      const normalized = part.toLowerCase();
      if (normalized === 'cli') return 'CLI';
      if (normalized === 'mcp') return 'MCP';
      if (normalized === 'sdd') return 'SDD';
      if (normalized === 'opencode') return 'OpenCode';
      return `${part.charAt(0).toUpperCase()}${part.slice(1).toLowerCase()}`;
    })
    .join('-');
}

function homeDirFromContext(context: OperationContext): string | undefined {
  return (
    context.env?.HOME ??
    context.env?.USERPROFILE ??
    (context.scope !== 'project' && context.cwd !== process.cwd()
      ? join(context.cwd, 'home')
      : undefined)
  );
}

function openCodeSkillTargets(context: OperationContext): {
  targets: ManagedTarget[];
  diagnostics: OperationWarning[];
} {
  const homeDir = homeDirFromContext(context);
  const projectRoot = requiredSkillProjectRoot(context);
  const requiredTargets: ManagedTarget[] = REQUIRED_SKILLS.map((skill) => {
    const installedPath = getInstalledRequiredSkillPath(
      skill,
      'opencode',
      homeDir,
      projectRoot,
    );
    const path =
      installedPath ??
      getRequiredSkillPath(skill, 'opencode', homeDir, projectRoot);
    const installed = installedPath !== undefined;
    return {
      kind: 'skill',
      path,
      label: titleCaseSkillName(skill.skillName),
      state: installed ? 'installed' : 'missing',
      expected: `required ${projectRoot ? 'project' : 'global'} OpenCode skill`,
      observed: installed
        ? `required ${projectRoot ? 'project' : 'global'} skill installed`
        : `required ${projectRoot ? 'project' : 'global'} skill missing`,
    };
  });
  // Project scope never inspects or migrates the global legacy skill copies.
  const legacyCopies =
    context.scope === 'project' ? [] : inspectLegacyOpenCodeSkills(homeDir);
  const ownedTargets: ManagedTarget[] = getOpenCodeOwnedSkillEntries({
    homeDir,
    ...pathScope(context),
  }).map((skill) => {
    const path = join(skill.sourcePath, 'SKILL.md');
    const installed = existsSync(path);
    return {
      kind: 'skill',
      path,
      label: titleCaseSkillName(skill.name),
      state: installed ? 'installed' : 'missing',
      expected: 'package-provided OpenCode skill',
      observed: `${installed ? 'package-provided skill available' : 'package-provided skill missing'}${legacyCopies
        .filter((copy) => copy.name === skill.name)
        .map(
          (copy) =>
            `; Warning: ${copy.sourcePath} shadows packaged skills; planned move to ${getLegacyOpenCodeSkillBackupRoot(homeDir)}/<new-run>/${copy.label}/${copy.name}; confirm with --move-legacy-opencode-skills`,
        )
        .join('')}`,
    };
  });
  const diagnostics: OperationWarning[] = [];
  if (
    [...requiredTargets, ...ownedTargets].some(
      (target) => target.state === 'missing',
    )
  ) {
    diagnostics.push({
      severity: 'important',
      message:
        'Required OpenCode global skills are missing; run install or sync to restore them.',
      code: 'opencode-required-skills-missing',
    });
  }
  return {
    targets: [...requiredTargets, ...ownedTargets],
    diagnostics,
  };
}

function configPluginMarker(config: OpenCodeConfig | null): string {
  return `plugins: ${JSON.stringify(pluginEntries(config?.plugins))}; legacy plugin: ${JSON.stringify(pluginEntries(config?.plugin))}`;
}

function hasExpectedPlugin(config: OpenCodeConfig | null): boolean {
  const current = pluginEntries(config?.plugins);
  return (
    EXPECTED_PLUGIN !== null &&
    current.filter(isManagedOpenCodePlugin).length === 1 &&
    current.includes(EXPECTED_PLUGIN) &&
    !pluginEntries(config?.plugin).some(isManagedOpenCodePlugin)
  );
}

function hasManagedPluginDrift(config: OpenCodeConfig | null): boolean {
  return (
    [...pluginEntries(config?.plugins), ...pluginEntries(config?.plugin)].some(
      isManagedOpenCodePlugin,
    ) && !hasExpectedPlugin(config)
  );
}

function liteConfigMarker(
  _config: OpenCodeConfig | null,
  target: OpenCodePathScope,
): string {
  const { name, profile } = activeOpenCodeProfile(target);
  const roles = ROLE_NAMES.filter((role) => role in (profile?.agents ?? {}));
  return `profile: ${name ?? 'none'}; observed roles: ${roles.join(', ')}`;
}

function hasManagedProfile(
  _config: OpenCodeConfig | null,
  target: OpenCodePathScope,
): boolean {
  const { name, profile } = activeOpenCodeProfile(target);
  return (
    (name === OPENAI_PROFILE || name === APPLIED_MODELS_PROFILE) &&
    hasCompleteAgentRoster(profile?.agents)
  );
}

function hasSelectedNamedProfile(
  _config: OpenCodeConfig | null,
  target: OpenCodePathScope,
): boolean {
  const { name, profile } = activeOpenCodeProfile(target);
  return (
    !!profile && name !== OPENAI_PROFILE && name !== APPLIED_MODELS_PROFILE
  );
}

// @migration-sunset 2027-03-17 opencode-roster
function hasLegacySevenAgentRoster(
  config: OpenCodeConfig | null,
  target: OpenCodePathScope,
): boolean {
  return (
    !hasManagedProfile(config, target) && hasCompleteAgentRoster(config?.agents)
  );
}

const ACTIVE_PROFILE_SELECTED_CODE = 'opencode-active-profile-selected';

function activeProfileSelectedDiagnostic(): OperationWarning {
  return {
    severity: 'important',
    message:
      'A valid named profile is active; model configuration preserves it while sync or install may repair the managed roster.',
    code: ACTIVE_PROFILE_SELECTED_CODE,
  };
}

const REPAIRABLE_DIAGNOSTIC_CODES = new Set([
  'opencode-plugin-drift',
  'opencode-main-config-missing',
  'opencode-lite-config-missing',
  'opencode-roster-drift',
  ACTIVE_PROFILE_SELECTED_CODE,
  'opencode-required-skills-missing',
]);

const MODEL_PRECONFIG_SKILL_CODES = new Set([
  'opencode-required-skills-missing',
]);

interface BlockingDetails {
  diagnostics: OperationWarning[];
  targets: ManagedTarget[];
}

function uniqueTargets(targets: ManagedTarget[]): ManagedTarget[] {
  const seen = new Set<string>();
  return targets.filter((target) => {
    const key = JSON.stringify([
      target.kind,
      target.path,
      target.label,
      target.state,
      target.expected,
      target.observed,
    ]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function targetsForBlockingDiagnostic(
  diagnostic: OperationWarning,
  status: HarnessStatusReport,
): ManagedTarget[] {
  const main = status.targets.find(
    (target) => target.label === 'OpenCode config',
  );
  const lite = status.targets.find(
    (target) => target.label === 'thoth-agents config',
  );
  const code = diagnostic.code;
  if (
    code === 'opencode-plugin-drift' ||
    code === 'opencode-main-config-missing' ||
    code === 'opencode-config-parse-error' ||
    code === 'opencode-unmanaged-config'
  ) {
    return main ? [main] : [];
  }
  if (
    code === 'opencode-roster-drift' ||
    code === ACTIVE_PROFILE_SELECTED_CODE ||
    code === 'opencode-lite-config-missing' ||
    code === 'thoth-config-parse-error' ||
    code === 'opencode-roster-unrecognized'
  ) {
    return lite ? [lite] : [];
  }
  if (code === 'opencode-required-skills-missing') {
    return status.targets.filter(
      (target) => target.kind === 'skill' && target.state !== 'installed',
    );
  }
  return [
    {
      kind: 'unknown',
      label: 'Unknown OpenCode blocker',
      state: 'unknown',
      observed: code ? `${code}: ${diagnostic.message}` : diagnostic.message,
    },
  ];
}

function blockingDetails(
  action: OperationPlan['action'],
  status: HarnessStatusReport,
  includeRepairable = false,
): BlockingDetails {
  const main = status.targets.find(
    (target) => target.label === 'OpenCode config',
  );
  const lite = status.targets.find(
    (target) => target.label === 'thoth-agents config',
  );
  const allowModelPreconfiguration =
    action === 'model-config' &&
    main?.state === 'missing' &&
    lite?.state === 'missing';
  const diagnostics = status.diagnostics.filter((diagnostic) => {
    if (diagnostic.severity === 'critical') return true;
    if (diagnostic.severity === 'minor') return false;
    if (
      !includeRepairable &&
      action === 'model-config' &&
      diagnostic.code === ACTIVE_PROFILE_SELECTED_CODE
    ) {
      return false;
    }
    if (
      !includeRepairable &&
      allowModelPreconfiguration &&
      diagnostic.code !== undefined &&
      MODEL_PRECONFIG_SKILL_CODES.has(diagnostic.code)
    ) {
      return false;
    }
    return (
      includeRepairable ||
      !(
        (action === 'sync' || action === 'install') &&
        diagnostic.code !== undefined &&
        REPAIRABLE_DIAGNOSTIC_CODES.has(diagnostic.code)
      )
    );
  });
  return {
    diagnostics,
    targets: uniqueTargets(
      diagnostics.flatMap((diagnostic) =>
        targetsForBlockingDiagnostic(diagnostic, status),
      ),
    ),
  };
}

function canApplyToManagedHealth(
  action: OperationPlan['action'],
  status: HarnessStatusReport,
): boolean {
  return blockingDetails(action, status).diagnostics.length === 0;
}

function getOpenCodeManagedStatus(
  context: OperationContext = { cwd: process.cwd() },
): HarnessStatusReport {
  const target = pathScope(context);
  const mainPath = getExistingConfigPath(target);
  const litePath = getExistingLiteConfigPath(target);
  const main = parseConfig(mainPath);
  const lite = parseConfig(litePath);
  const diagnostics: OperationWarning[] = [];
  const skillStatus = openCodeSkillTargets(context);

  if (!EXECUTING_PACKAGE_VERSION.ok) {
    diagnostics.push({
      severity: 'critical',
      message: EXECUTING_PACKAGE_VERSION.error.message,
      code: 'opencode-package-version-unresolved',
    });
  }

  if (main.error) {
    diagnostics.push({
      severity: 'critical',
      message: `Failed to parse OpenCode config: ${main.error}`,
      code: 'opencode-config-parse-error',
    });
  }
  if (lite.error) {
    diagnostics.push({
      severity: 'critical',
      message: `Failed to parse thoth-agents config: ${lite.error}`,
      code: 'thoth-config-parse-error',
    });
  }

  if (diagnostics.some((diagnostic) => diagnostic.severity === 'critical')) {
    return {
      harness: 'opencode',
      displayName: 'OpenCode',
      state: 'unknown',
      summary: 'OpenCode managed state could not be classified safely.',
      targets: [
        {
          ...targetForMainConfig(target, 'unknown'),
          observed: main.error ?? 'unparsed',
        },
        {
          ...targetForLiteConfig(target, 'unknown'),
          observed: lite.error ?? 'unparsed',
        },
        ...skillStatus.targets,
      ],
      diagnostics: [...diagnostics, ...skillStatus.diagnostics],
      actions: openCodeActions,
    };
  }

  const mainExists = existsSync(mainPath);
  const liteExists = existsSync(litePath);
  const mainTarget = {
    ...targetForMainConfig(target),
    observed: configPluginMarker(main.config),
  };
  const liteTarget = {
    ...targetForLiteConfig(target),
    observed: liteConfigMarker(lite.config, target),
  };

  if (!mainExists || !hasExpectedPlugin(main.config)) {
    if (hasManagedPluginDrift(main.config)) {
      const currentRoster = hasManagedProfile(lite.config, target);
      const legacyRoster = hasLegacySevenAgentRoster(lite.config, target);
      const selectedNamedProfile = hasSelectedNamedProfile(lite.config, target);
      const recognizedRoster =
        currentRoster || legacyRoster || selectedNamedProfile;
      let liteState: ManagedState = 'unknown';
      if (!liteExists) {
        liteState = 'missing';
      } else if (currentRoster) {
        liteState = 'installed';
      } else if (legacyRoster || selectedNamedProfile) {
        liteState = 'drift';
      }
      return {
        harness: 'opencode',
        displayName: 'OpenCode',
        state: 'drift',
        summary:
          'OpenCode config has a managed thoth-agents plugin entry that does not match the executing CLI release.',
        targets: [
          { ...mainTarget, state: 'drift' },
          {
            ...liteTarget,
            state: liteState,
          },
          ...skillStatus.targets,
        ],
        diagnostics: [
          {
            severity: 'important',
            message:
              'Managed plugin drift requires an explicit repair before applying sync plans.',
            code: 'opencode-plugin-drift',
          },
          ...(legacyRoster
            ? [
                {
                  severity: 'important' as const,
                  message:
                    'Roster drift requires repair before applying generated plans.',
                  code: 'opencode-roster-drift',
                },
              ]
            : []),
          ...(selectedNamedProfile && !currentRoster
            ? [activeProfileSelectedDiagnostic()]
            : []),
          ...(!liteExists
            ? [
                {
                  severity: 'important' as const,
                  message:
                    'The managed thoth-agents config is missing and must be restored by install or sync.',
                  code: 'opencode-lite-config-missing',
                },
              ]
            : []),
          ...(!liteExists
            ? [
                {
                  severity: 'important' as const,
                  message:
                    'The managed thoth-agents config is missing and must be restored by install or sync.',
                  code: 'opencode-lite-config-missing',
                },
              ]
            : []),
          ...(liteExists && !recognizedRoster
            ? [
                {
                  severity: 'critical' as const,
                  message:
                    'Existing thoth-agents config has an unrecognized roster shape.',
                  code: 'opencode-roster-unrecognized',
                },
              ]
            : []),
          ...skillStatus.diagnostics,
        ],
        actions: openCodeActions,
      };
    }

    if (!mainExists && liteExists) {
      const currentRoster = hasManagedProfile(lite.config, target);
      const legacyRoster = hasLegacySevenAgentRoster(lite.config, target);
      const selectedNamedProfile = hasSelectedNamedProfile(lite.config, target);
      if (!currentRoster && !legacyRoster && !selectedNamedProfile) {
        return {
          harness: 'opencode',
          displayName: 'OpenCode',
          state: 'unknown',
          summary:
            'Existing thoth-agents config has an unrecognized roster shape.',
          targets: [
            { ...mainTarget, state: 'missing' },
            { ...liteTarget, state: 'unknown' },
            ...skillStatus.targets,
          ],
          diagnostics: [
            {
              severity: 'critical',
              message:
                'Existing thoth-agents config is not a recognized current or legacy managed roster.',
              code: 'opencode-roster-unrecognized',
            },
            ...skillStatus.diagnostics,
          ],
          actions: openCodeActions,
        };
      }
      if (selectedNamedProfile && !currentRoster) {
        return {
          harness: 'opencode',
          displayName: 'OpenCode',
          state: 'drift',
          summary:
            'OpenCode plugin is missing and a valid named profile is active.',
          targets: [
            { ...mainTarget, state: 'missing' },
            { ...liteTarget, state: 'drift' },
            ...skillStatus.targets,
          ],
          diagnostics: [
            {
              severity: 'important',
              message:
                'The managed OpenCode main config is missing and must be restored by install or sync.',
              code: 'opencode-main-config-missing',
            },
            activeProfileSelectedDiagnostic(),
            ...skillStatus.diagnostics,
          ],
          actions: openCodeActions,
        };
      }
      if (legacyRoster) {
        return {
          harness: 'opencode',
          displayName: 'OpenCode',
          state: 'drift',
          summary:
            'OpenCode plugin is missing and the managed roster uses the recognized legacy layout.',
          targets: [
            { ...mainTarget, state: 'missing' },
            { ...liteTarget, state: 'drift' },
            ...skillStatus.targets,
          ],
          diagnostics: [
            {
              severity: 'important',
              message:
                'The managed OpenCode main config is missing and must be restored by install or sync.',
              code: 'opencode-main-config-missing',
            },
            {
              severity: 'important',
              message:
                'Roster drift requires repair before applying generated plans.',
              code: 'opencode-roster-drift',
            },
            ...skillStatus.diagnostics,
          ],
          actions: openCodeActions,
        };
      }
      return {
        harness: 'opencode',
        displayName: 'OpenCode',
        state: 'missing',
        summary:
          'The managed roster is present, but the OpenCode main config is missing.',
        targets: [
          { ...mainTarget, state: 'missing' },
          { ...liteTarget, state: 'installed' },
          ...skillStatus.targets,
        ],
        diagnostics: [
          {
            severity: 'important',
            message:
              'The managed OpenCode main config is missing and must be restored by install or sync.',
            code: 'opencode-main-config-missing',
          },
          ...skillStatus.diagnostics,
        ],
        actions: openCodeActions,
      };
    }

    return {
      harness: 'opencode',
      displayName: 'OpenCode',
      state: 'missing',
      summary:
        'OpenCode does not include the managed thoth-agents plugin entry.',
      targets: [
        { ...mainTarget, state: 'missing' },
        { ...liteTarget, state: liteExists ? 'installed' : 'missing' },
        ...skillStatus.targets,
      ],
      diagnostics: [
        ...diagnostics,
        ...(mainExists
          ? [
              {
                severity: 'critical' as const,
                message:
                  'Existing OpenCode config is not positively attributed to thoth-agents management.',
                code: 'opencode-unmanaged-config',
              },
            ]
          : []),
        ...skillStatus.diagnostics,
      ],
      actions: openCodeActions,
    };
  }

  if (!liteExists) {
    return {
      harness: 'opencode',
      displayName: 'OpenCode',
      state: 'missing',
      summary:
        'OpenCode plugin is present, but thoth-agents config is missing.',
      targets: [
        { ...mainTarget, state: 'installed' },
        { ...liteTarget, state: 'missing' },
        ...skillStatus.targets,
      ],
      diagnostics: [
        ...diagnostics,
        {
          severity: 'important',
          message:
            'The managed thoth-agents config is missing and must be restored by install or sync.',
          code: 'opencode-lite-config-missing',
        },
        ...skillStatus.diagnostics,
      ],
      actions: openCodeActions,
    };
  }

  if (!hasManagedProfile(lite.config, target)) {
    const selectedNamedProfile = hasSelectedNamedProfile(lite.config, target);
    return {
      harness: 'opencode',
      displayName: 'OpenCode',
      state: 'drift',
      summary: selectedNamedProfile
        ? 'A valid named OpenCode profile is active outside the managed three-role roster.'
        : 'thoth-agents config does not match the expected three-role roster.',
      targets: [
        { ...mainTarget, state: 'installed' },
        { ...liteTarget, state: 'drift' },
        ...skillStatus.targets,
      ],
      diagnostics: [
        selectedNamedProfile
          ? activeProfileSelectedDiagnostic()
          : {
              severity: 'important',
              message:
                'Roster drift requires repair before applying generated plans.',
              code: 'opencode-roster-drift',
            },
        ...skillStatus.diagnostics,
      ],
      actions: openCodeActions,
    };
  }

  const requiredSkillsMissing = skillStatus.targets.some(
    (skill) => skill.state === 'missing',
  );
  return {
    harness: 'opencode',
    displayName: 'OpenCode',
    state: requiredSkillsMissing ? 'drift' : 'installed',
    summary: requiredSkillsMissing
      ? 'OpenCode configuration is installed, but required global skills are missing.'
      : 'OpenCode managed thoth-agents configuration is installed.',
    targets: [
      { ...mainTarget, state: 'installed' },
      { ...liteTarget, state: 'installed' },
      ...skillStatus.targets,
    ],
    diagnostics: [...diagnostics, ...skillStatus.diagnostics],
    actions: openCodeActions,
  };
}

export function getOpenCodeStatus(
  context: OperationContext = { cwd: process.cwd() },
  evidence: ProviderEvidenceInput = {},
): HarnessStatusReport {
  const managedStatus = getOpenCodeManagedStatus(context);
  const target = pathScope(context);
  return {
    ...managedStatus,
    summary: `${managedStatus.summary} Requires OpenCode ${OPENCODE_MIN_VERSION} or later.`,
    targets: [
      ...managedStatus.targets,
      {
        ...targetForProfiles(target),
        observed: JSON.stringify({
          active: activeOpenCodeProfile(target).name ?? 'default',
          agents: effectiveOpenCodeProfile(
            parseConfig(getExistingLiteConfigPath(target)).config,
            target,
          ).agents,
        }),
      },
      getCliManagedInstallVersionTarget('opencode', {
        ...context,
        ...target,
      }),
    ],
    providerCapability: classifyProviderCapabilityEvidence(evidence),
  };
}

function defaultBackup(path: string) {
  return {
    required: true,
    strategy: 'managed-backup-file' as const,
    destinations: [{ path: `${path}.bak`, label: 'managed backup' }],
  };
}

function backupFromItems(
  items: readonly OperationPlanItem[],
): OperationPlan['backup'] {
  const backups = items.flatMap((item) => (item.backup ? [item.backup] : []));
  const primary = backups.find((backup) => backup.required) ?? backups[0];
  const destinations: NonNullable<OperationPlan['backup']['destinations']> = [];
  const seenPaths = new Set<string>();
  for (const backup of backups) {
    for (const destination of backup.destinations ?? []) {
      if (seenPaths.has(destination.path)) continue;
      seenPaths.add(destination.path);
      destinations.push(destination);
    }
  }

  return {
    required: backups.some((backup) => backup.required),
    strategy: primary?.strategy ?? 'none',
    ...(destinations.length > 0 ? { destinations } : {}),
    ...(primary?.description ? { description: primary.description } : {}),
  };
}

function defaultDisclaimers() {
  return [
    {
      message:
        'Preview generation does not inspect OpenCode plugin cache internals or write files.',
      code: 'opencode-cache-not-inspected',
    },
  ];
}

function planFromItems(
  id: string,
  action: OperationPlan['action'],
  title: string,
  summary: string,
  items: OperationPlanItem[],
  context: OperationContext,
): { plan: OperationPlan; status: HarnessStatusReport } {
  const status = getOpenCodeStatus(context);
  const target = pathScope(context);
  const blockers = blockingDetails(action, status);
  const safe = blockers.diagnostics.length === 0;
  const warnings = safe
    ? status.diagnostics
    : [
        ...status.diagnostics,
        {
          severity: 'important' as const,
          message: `OpenCode state is ${status.state}; apply is disabled until the state is repaired or safely classified.`,
          code: 'opencode-unsafe-state',
        },
      ];

  return {
    status,
    plan: {
      id,
      harness: 'opencode',
      action,
      title,
      summary,
      dryRun: true,
      canApply: safe,
      targets: status.targets,
      blockerTargets: blockers.targets,
      surfaces: [
        {
          id: 'opencode-config',
          label:
            context.scope === 'project'
              ? 'OpenCode project config'
              : 'OpenCode user config',
          path: getExistingConfigPath(target),
          state: status.targets[0]?.state,
        },
        {
          id: 'thoth-agents-config',
          label: 'thoth-agents plugin config',
          path: getExistingLiteConfigPath(target),
          state: status.targets[1]?.state,
        },
      ],
      backup: backupFromItems(items),
      items,
      warnings,
      disclaimers: defaultDisclaimers(),
    },
  };
}

function packageVersionForContext(
  context: OpenCodeOperationContext,
): ExecutingPackageVersionResult {
  return (
    context.resolveExecutingPackageVersion ?? resolveExecutingPackageVersion
  )();
}

function ledgerOptionsForContext(
  context: OpenCodeOperationContext,
): InstallLedgerOptions {
  const options = context.installLedgerOptions ?? {
    env: context.env,
    homeDir: homeDirFromContext(context),
  };
  return context.scope === 'project'
    ? { ...options, ...pathScope(context) }
    : options;
}

function failedPackageVersionPlan(
  action: 'install' | 'update' | 'sync',
  context: OpenCodeOperationContext,
  error: string,
): OperationPlan {
  const { plan } = planFromItems(
    `opencode-${action}-version-unavailable`,
    action,
    `${action === 'install' ? 'Install' : action === 'update' ? 'Update' : 'Sync'} OpenCode`,
    'The executing package version could not be approved.',
    [
      {
        title: 'Resolve exact thoth-agents package version',
        target: { kind: 'package', label: 'Executing thoth-agents package' },
        state: 'unknown',
        preview: error,
      },
    ],
    context,
  );
  plan.canApply = false;
  plan.warnings.push({
    severity: 'critical',
    code: 'opencode-package-version-unresolved',
    message: error,
  });
  return plan;
}

function buildOpenCodeCompletePlan(
  action: 'install' | 'update',
  context: OpenCodeOperationContext,
): OperationPlan {
  const packageVersion = packageVersionForContext(context);
  if (!packageVersion.ok) {
    return failedPackageVersionPlan(
      action,
      context,
      packageVersion.error.message,
    );
  }
  const version = packageVersion.version;
  const target = pathScope(context);
  const expectedPlugin = `${PACKAGE_NAME}@${version}`;
  const generatedConfig = generateLiteConfig({
    agent: 'opencode',
    dryRun: true,
    reset: false,
  });
  const syncOwned = context.syncOpenCodeOwnedSkills ?? syncOpenCodeOwnedSkills;
  const ownedSkills = syncOwned({
    dryRun: true,
    homeDir: homeDirFromContext(context),
    ...target,
  });
  const providerCommand = getThothMemSetupCommand('opencode', true, {
    projectRoot: target.projectRoot,
  });
  const ledgerPath = getInstallLedgerPath(ledgerOptionsForContext(context));
  const { plan, status } = planFromItems(
    `opencode-${action}-preview`,
    action,
    `${action === 'install' ? 'Install' : 'Update'} complete OpenCode setup`,
    `Preview complete OpenCode refresh pinned to ${expectedPlugin}.`,
    [
      {
        title: `Ensure OpenCode plugin points at ${expectedPlugin}`,
        target: {
          ...targetForMainConfig(target),
          expected: `plugins includes ${expectedPlugin}`,
        },
        state: getOpenCodeStatus(context).state,
        preview: `plugins: ["${expectedPlugin}"]`,
        backup: defaultBackup(getExistingConfigPath(target)),
      },
      {
        title: 'Write thoth-agents three-role config',
        target: targetForLiteConfig(target),
        preview: JSON.stringify(generatedConfig, null, 2),
        backup: defaultBackup(getExistingLiteConfigPath(target)),
      },
      shippedProfilePlanItem(target),
      {
        title: 'Inspect package-provided thoth-owned OpenCode skills',
        target: {
          kind: 'skill',
          label: 'Thoth-owned OpenCode skills',
          expected: ownedSkills.skills.map(({ name }) => name).join(', '),
        },
        preview: JSON.stringify(ownedSkills, null, 2),
      },
      {
        title: 'Install required external skills',
        target: {
          kind: 'skill',
          label: 'Required OpenCode skills',
          expected: REQUIRED_SKILLS.map(({ name }) => name).join(', '),
        },
        preview: JSON.stringify(
          REQUIRED_SKILLS.map((skill) => ({
            name: skill.name,
            ...getRequiredSkillInstallCommand(skill, 'opencode', {
              projectRoot: requiredSkillProjectRoot(context),
            }),
          })),
          null,
          2,
        ),
      },
      {
        title: 'Plan provider-owned thoth-mem setup',
        target: {
          kind: 'surface',
          label: 'Provider-owned thoth-mem setup',
        },
        preview: `${providerCommand.command} ${providerCommand.args.join(' ')}`,
      },
      {
        title: 'Record completed OpenCode CLI install',
        target: {
          kind: 'file',
          path: ledgerPath,
          label: 'CLI-managed install version',
          expected: `recorded ${version}`,
        },
        preview: JSON.stringify({ harness: 'opencode', version }),
      },
    ],
    context,
  );
  plan.canApply = canApplyToManagedHealth('install', status);
  return issueOpenCodePlan(plan, status, context, {
    kind: 'fixed',
    action,
    version,
  });
}

export function buildOpenCodeUpdatePlan(
  context: OpenCodeOperationContext = { cwd: process.cwd() },
): OperationPlan {
  return buildOpenCodeCompletePlan('update', context);
}

export function buildOpenCodeSyncPlan(
  context: OpenCodeOperationContext = { cwd: process.cwd() },
): OperationPlan {
  const packageVersion = packageVersionForContext(context);
  if (!packageVersion.ok) {
    return failedPackageVersionPlan(
      'sync',
      context,
      packageVersion.error.message,
    );
  }
  const generatedConfig = generateLiteConfig({
    agent: 'opencode',
    dryRun: true,
    reset: false,
  });
  const target = pathScope(context);
  const litePath = getExistingLiteConfigPath(target);
  const ownedSkills = syncOpenCodeOwnedSkills({
    dryRun: true,
    homeDir: homeDirFromContext(context),
    ...target,
  });

  const { plan, status } = planFromItems(
    'opencode-sync-preview',
    'sync',
    'Sync OpenCode managed configuration',
    `Preview pinned OpenCode plugins and thoth-agents config sync (requires OpenCode ${OPENCODE_MIN_VERSION} or later).`,
    [
      {
        title: `Ensure OpenCode plugin points at ${PACKAGE_NAME}@${packageVersion.version}`,
        target: targetForMainConfig(target),
        state: getOpenCodeStatus(context).state,
        preview: `plugins: ["${PACKAGE_NAME}@${packageVersion.version}"]`,
        backup: defaultBackup(getExistingConfigPath(target)),
      },
      {
        title: 'Write thoth-agents three-role config',
        target: targetForLiteConfig(target),
        preview: JSON.stringify(generatedConfig, null, 2),
        backup: defaultBackup(litePath),
      },
      shippedProfilePlanItem(target),
      {
        title: 'Inspect package-provided thoth-owned OpenCode skills',
        target: {
          kind: 'skill',
          label: 'Thoth-owned OpenCode skills',
          expected: ownedSkills.skills.map(({ name }) => name).join(', '),
        },
        preview: JSON.stringify(ownedSkills, null, 2),
      },
      {
        title: 'Install required external skills',
        target: {
          kind: 'skill',
          label: 'Required OpenCode skills',
          expected: REQUIRED_SKILLS.map(({ name }) => name).join(', '),
        },
        preview: JSON.stringify(
          REQUIRED_SKILLS.map((skill) => ({
            name: skill.name,
            ...getRequiredSkillInstallCommand(skill, 'opencode', {
              projectRoot: requiredSkillProjectRoot(context),
            }),
          })),
          null,
          2,
        ),
      },
    ],
    context,
  );
  return issueOpenCodePlan(plan, status, context, {
    kind: 'fixed',
    action: 'sync',
    version: packageVersion.version,
  });
}

export function buildOpenCodeInstallPlan(
  context: OpenCodeOperationContext = { cwd: process.cwd() },
): OperationPlan {
  return buildOpenCodeCompletePlan('install', context);
}

function normalizeRoleModel(input: ModelRoleInput): string {
  if (input.provider && !input.model.includes('/')) {
    return `${input.provider}/${input.model}`;
  }
  return input.model;
}

export function buildOpenCodeModelPlan(
  input: ModelConfigInput,
  _context: OperationContext = { cwd: process.cwd() },
): OperationPlan {
  const target = pathScope(_context);
  const normalizedRoles = input.roles.map((role) => {
    const model = normalizeRoleModel(role);
    const effort = resolveOpenCodeEffort(role);
    return Object.freeze({
      role: role.role,
      model,
      variant: effort.ok ? (effort.variant ?? null) : null,
      effort,
    });
  });
  const items = normalizedRoles.map(({ role, model, variant, effort }) => {
    return {
      title: `Set ${role} OpenCode model override`,
      target: targetForProfiles(target),
      preview: JSON.stringify({
        [role]: {
          model,
          variant,
        },
      }),
      backup: defaultBackup(getExistingLiteConfigPath(target)),
      ...(!effort.ok
        ? {
            warnings: [
              {
                severity: 'critical' as const,
                code: effort.code,
                message: effort.message,
              },
            ],
          }
        : {}),
    };
  });
  const { plan, status } = planFromItems(
    'opencode-model-config-preview',
    'model-config',
    'Configure OpenCode role model overrides',
    `Preview complete agents profile materialization and ${target.scope === 'project' ? 'project' : 'global'} activation.`,
    [
      ...items,
      {
        title: `Materialize and ${target.scope === 'project' ? 'activate in the project' : 'globally activate'} the complete agents profile`,
        target: targetForProfiles(target),
        preview: 'All three effective roles; active: agents',
      },
      {
        title: 'Remove unsupported preset keys, preserving root configuration',
        target: targetForLiteConfig(target),
        preview: 'Retain unrelated config keys; remove preset/presets',
        backup: defaultBackup(getExistingLiteConfigPath(target)),
      },
    ],
    _context,
  );
  const effortWarnings = items.flatMap((item) => item.warnings ?? []);
  if (effortWarnings.length > 0) {
    plan.canApply = false;
    plan.warnings.push(...effortWarnings);
  }

  if (input.harness !== 'opencode') {
    return {
      ...plan,
      canApply: false,
      warnings: [
        ...plan.warnings,
        {
          severity: 'critical' as const,
          message: 'Model plan target harness must be opencode.',
          code: 'opencode-model-harness-mismatch',
        },
      ],
    };
  }

  const unsupportedRoles = input.roles.filter(
    (role) => !ROLE_NAMES.includes(role.role as (typeof ROLE_NAMES)[number]),
  );
  if (unsupportedRoles.length > 0) {
    return {
      ...plan,
      canApply: false,
      warnings: [
        ...plan.warnings,
        {
          severity: 'critical' as const,
          message: `Unsupported OpenCode model role(s): ${unsupportedRoles.map((role) => role.role).join(', ')}.`,
          code: 'opencode-model-roster-incomplete',
        },
      ],
    };
  }

  if (effortWarnings.length > 0) {
    return plan;
  }

  const payloadRoles = Object.freeze(
    normalizedRoles.map(({ role, model, variant }) =>
      Object.freeze({ role, model, variant }),
    ),
  );
  if (!plan.canApply || invalidModelPayloadReason(payloadRoles)) {
    return plan;
  }

  return issueOpenCodePlan(plan, status, _context, {
    kind: 'model',
    roles: payloadRoles,
  });
}

function rejectPlan(
  plan: OperationPlan,
  message: string,
  severity: OperationWarning['severity'] = 'critical',
  code = 'opencode-plan-rejected',
  context: OperationContext = { cwd: process.cwd() },
): OperationApplyResult {
  const issued = issuedOpenCodePlans.get(plan);
  const actionDescriptor = Object.getOwnPropertyDescriptor(plan, 'action');
  const describedAction =
    actionDescriptor &&
    'value' in actionDescriptor &&
    typeof actionDescriptor.value === 'string'
      ? actionDescriptor.value
      : undefined;
  const action =
    issued?.action ??
    (describedAction === 'install' ||
    describedAction === 'update' ||
    describedAction === 'sync' ||
    describedAction === 'model-config'
      ? describedAction
      : 'repair');
  const liveStatus = getOpenCodeStatus(context);
  const blockers = blockingDetails(
    action,
    liveStatus,
    code === 'opencode-plan-live-state-changed',
  );
  return {
    harness: issued?.harness ?? 'opencode',
    action,
    applied: false,
    summary: message,
    changedTargets: [],
    diagnosticTargets: blockers.targets,
    backups: [],
    warnings: [...liveStatus.diagnostics, { severity, code, message }],
    disclaimers: defaultDisclaimers(),
  };
}

function validateApplyPlan(plan: OperationPlan): OperationApplyResult | null {
  const issued = issuedOpenCodePlans.get(plan);
  if (!issued) {
    return rejectPlan(
      plan,
      'OpenCode plan was not issued by this process.',
      'critical',
      'opencode-plan-unissued',
    );
  }
  const planDigest = canonicalDigest(plan);
  if (!planDigest.ok || !planDigest.digest) {
    return rejectPlan(
      plan,
      'OpenCode plan contains noncanonical data and cannot be applied.',
      'critical',
      'opencode-plan-noncanonical',
      issued.context,
    );
  }
  if (planDigest.digest !== issued.planDigest) {
    return rejectPlan(
      plan,
      'OpenCode plan changed after it was issued.',
      'critical',
      'opencode-plan-mutated',
      issued.context,
    );
  }
  const liveStatus = getOpenCodeStatus(issued.context);
  const statusDigest = liveStatusDigest(liveStatus);
  if (
    !statusDigest.ok ||
    !statusDigest.digest ||
    statusDigest.digest !== issued.liveStatusDigest
  ) {
    return rejectPlan(
      plan,
      'OpenCode managed state changed after plan preview.',
      'critical',
      'opencode-plan-live-state-changed',
      issued.context,
    );
  }
  if (plan.harness !== 'opencode') {
    return rejectPlan(
      plan,
      'Only OpenCode operation plans can be applied.',
      'critical',
      'opencode-plan-harness-mismatch',
      issued.context,
    );
  }
  if (!plan.canApply) {
    return rejectPlan(
      plan,
      'OpenCode plan cannot be applied because canApply is false.',
      'critical',
      'opencode-plan-blocked',
      issued.context,
    );
  }
  if (!['install', 'update', 'sync', 'model-config'].includes(plan.action)) {
    return rejectPlan(
      plan,
      `Unsupported OpenCode apply action: ${plan.action}.`,
      'critical',
      'opencode-plan-action-unsupported',
      issued.context,
    );
  }
  if (plan.items.length === 0) {
    return rejectPlan(
      plan,
      'OpenCode plan has no items to apply.',
      'critical',
      'opencode-plan-empty',
      issued.context,
    );
  }
  return null;
}

function invalidModelPayloadReason(
  roles: readonly NormalizedOpenCodeRoleOverride[],
): string | undefined {
  if (!Array.isArray(roles)) {
    return 'Model payload must be a role override array.';
  }
  const seen = new Set<string>();
  for (const role of roles) {
    if (
      !role ||
      typeof role !== 'object' ||
      typeof role.role !== 'string' ||
      !ROLE_NAMES.includes(role.role as (typeof ROLE_NAMES)[number])
    ) {
      return 'Model payload contains an unsupported role.';
    }
    if (seen.has(role.role)) {
      return `Model payload contains duplicate role ${role.role}.`;
    }
    seen.add(role.role);
    if (typeof role.model !== 'string' || role.model.trim().length === 0) {
      return `Model payload for ${role.role} has an empty model.`;
    }
    if (role.variant !== null && typeof role.variant !== 'string') {
      return `Model payload for ${role.role} has an invalid variant.`;
    }
  }
  return undefined;
}

function configRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function hasCompleteAgentRoster(value: unknown): boolean {
  const roles = configRecord(value);
  return ROLE_NAMES.every(
    (role) => typeof configRecord(roles[role]).model === 'string',
  );
}

function applyModelPlan(
  roles: readonly NormalizedOpenCodeRoleOverride[],
  target: OpenCodePathScope,
): OperationApplyResult {
  ensureConfigDir(target);
  const targetPath = getExistingLiteConfigPath(target);
  const parsed = parseConfig(targetPath);
  if (parsed.error) throw new Error(parsed.error);
  const base =
    parsed.config ?? generateLiteConfig({ agent: 'opencode', reset: false });
  const profile = effectiveOpenCodeProfile(base, target);
  const statePath = getOpenCodeManagedModelStatePath(target);
  const state = readManagedModelState(statePath, 1);
  const configuredEfforts = { ...(state.configuredEfforts ?? {}) };
  const warnings: OperationWarning[] = [];
  for (const override of roles) {
    const role = override.role as keyof typeof profile.agents;
    profile.agents[role] = {
      model: override.model,
      ...(override.variant !== null ? { variant: override.variant } : {}),
    };
    if (override.variant === null) delete configuredEfforts[role];
    else configuredEfforts[role] = override.variant;
  }
  const store = openCodeProfileStore(undefined, target);
  const profileScope = target.scope === 'project' ? 'project' : 'global';
  store.save(profileScope, APPLIED_MODELS_PROFILE, profile);
  store.setActive(profileScope, APPLIED_MODELS_PROFILE);
  writeConfig(targetPath, withoutLegacyPresets(base));
  writeManagedModelState(statePath, 1, {
    models: state.models,
    configuredEfforts: Object.keys(configuredEfforts).length
      ? configuredEfforts
      : undefined,
  });

  return {
    harness: 'opencode',
    action: 'model-config',
    applied: true,
    summary: 'Applied OpenCode role model overrides.',
    changedTargets: [
      {
        ...targetForLiteConfig(target, 'installed'),
        observed:
          'root configuration preserved; unsupported preset keys removed',
      },
      {
        ...targetForProfiles(target),
        observed: 'complete agents profile activated',
      },
    ],
    backups: existsSync(`${targetPath}.bak`)
      ? [{ path: `${targetPath}.bak`, label: 'managed backup' }]
      : [],
    warnings,
    disclaimers: defaultDisclaimers(),
  };
}

function applyRequiredSkills(context: OpenCodeOperationContext): {
  success: boolean;
  warnings: OperationWarning[];
} {
  const warnings: OperationWarning[] = [];
  const homeDir = homeDirFromContext(context);
  const installSkill = context.installRequiredSkill ?? installRequiredSkill;
  for (const skill of REQUIRED_SKILLS) {
    try {
      const result = installSkill(skill, 'opencode', {
        homeDir,
        projectRoot: requiredSkillProjectRoot(context),
      });
      if (result.status !== 'failed') continue;
      warnings.push({
        severity: 'critical',
        code: 'opencode-required-skill-failed',
        message: `Failed to install required OpenCode skill: ${skill.name}.`,
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      warnings.push({
        severity: 'critical',
        code: 'opencode-required-skill-failed',
        message: `Failed to install required OpenCode skill ${skill.name}: ${reason}.`,
      });
    }
  }
  return { success: warnings.length === 0, warnings };
}

function applyOwnedSkills(context: OpenCodeOperationContext): {
  success: boolean;
  warnings: OperationWarning[];
} {
  const syncOwned = context.syncOpenCodeOwnedSkills ?? syncOpenCodeOwnedSkills;
  const result = syncOwned({
    moveLegacyOpenCodeSkills: context.moveLegacyOpenCodeSkills,
    homeDir: homeDirFromContext(context),
    ...pathScope(context),
  });
  if (result.success)
    return {
      success: true,
      warnings: (result.notices ?? []).map((message) => ({
        severity: 'minor',
        code: 'opencode-legacy-skill-copy',
        message,
      })),
    };
  return {
    success: false,
    warnings: [
      {
        severity: 'critical',
        code: 'opencode-owned-skills-sync-failed',
        message: `Failed to inspect package-provided thoth-owned OpenCode skills: ${result.error ?? 'unknown error'}.`,
      },
    ],
  };
}

export function applyOpenCodePlan(plan: OperationPlan): OperationApplyResult {
  const rejection = validateApplyPlan(plan);
  if (rejection) return rejection;
  const issued = issuedOpenCodePlans.get(plan);
  if (!issued) {
    return rejectPlan(
      plan,
      'OpenCode plan provenance was lost before apply.',
      'critical',
      'opencode-plan-unissued',
    );
  }

  const target = pathScope(issued.context);
  if (target.projectRoot !== undefined) {
    try {
      if (
        issued.payload.kind === 'fixed' &&
        pathScope(issued.runtimeContext).projectRoot !== target.projectRoot
      ) {
        throw new Error(
          'OpenCode project scope or root changed after plan preview.',
        );
      }
      assertProjectContainment(
        target.projectRoot,
        getProjectApplyDestinations('opencode', issued.action),
        ledgerOptionsForContext(issued.runtimeContext),
      );
    } catch (error) {
      return rejectPlan(
        plan,
        String(error),
        'critical',
        'opencode-project-containment',
        issued.context,
      );
    }
  }

  if (issued.payload.kind === 'fixed') {
    const currentPackageVersion = packageVersionForContext(
      issued.runtimeContext,
    );
    if (!currentPackageVersion.ok) {
      return rejectPlan(
        plan,
        currentPackageVersion.error.message,
        'critical',
        'opencode-package-version-unresolved',
        issued.context,
      );
    }
    if (currentPackageVersion.version !== issued.payload.version) {
      return rejectPlan(
        plan,
        `Approved package version changed from ${issued.payload.version} to ${currentPackageVersion.version} before apply.`,
        'critical',
        'opencode-package-version-changed',
        issued.context,
      );
    }
  }

  const status = getOpenCodeStatus(issued.context);
  const healthAction =
    issued.payload.kind === 'fixed' &&
    (issued.payload.action === 'install' || issued.payload.action === 'update')
      ? 'install'
      : plan.action;
  if (!canApplyToManagedHealth(healthAction, status)) {
    return rejectPlan(
      plan,
      `OpenCode state is ${status.state}; refusing to apply plan without a safe status.`,
      'critical',
      'opencode-plan-live-state-blocked',
      issued.context,
    );
  }

  const hostVersion = (
    issued.runtimeContext.getOpenCodeVersion ?? getOpenCodeVersionSync
  )();
  if (!isSupportedOpenCodeVersion(hostVersion)) {
    return rejectPlan(
      plan,
      `${OPENCODE_VERSION_REQUIREMENT} Detected: ${hostVersion ?? 'unavailable'}.`,
      'critical',
      'opencode-host-version-unsupported',
      issued.context,
    );
  }

  if (issued.payload.kind === 'model') {
    const invalidPayload = invalidModelPayloadReason(issued.payload.roles);
    if (invalidPayload) {
      return rejectPlan(
        plan,
        invalidPayload,
        'critical',
        'opencode-model-payload-invalid',
        issued.context,
      );
    }
    try {
      return applyModelPlan(issued.payload.roles, target);
    } catch (error) {
      return rejectPlan(
        plan,
        `Failed to apply OpenCode model profile: ${String(error)}`,
        'critical',
        'opencode-profile-write-failed',
        issued.context,
      );
    }
  }

  const changedTargets: ManagedTarget[] = [];
  const backups = [];
  const warnings: OperationWarning[] = [];

  const updateMainConfig =
    issued.runtimeContext.updateOpenCodeMainConfig ?? updateOpenCodeMainConfig;
  const mainConfigResult = updateMainConfig({
    ensurePlugin: true,
    pluginVersion: issued.payload.version,
    ...target,
  });
  if (!mainConfigResult.success) {
    return rejectPlan(
      plan,
      mainConfigResult.error ?? 'Failed to update OpenCode main config.',
      'critical',
      'opencode-main-config-update-failed',
      issued.context,
    );
  }
  changedTargets.push({
    ...targetForMainConfig(target, 'installed'),
    observed: `plugins includes ${PACKAGE_NAME}@${issued.payload.version}`,
  });
  if (existsSync(`${mainConfigResult.configPath}.bak`)) {
    backups.push({
      path: `${mainConfigResult.configPath}.bak`,
      label: 'OpenCode config backup',
    });
  }

  const writeLite = issued.runtimeContext.writeLiteConfig ?? writeLiteConfig;
  const liteResult = writeLite(
    {
      agent: 'opencode',
      dryRun: false,
      reset: false,
      ...target,
    },
    getExistingLiteConfigPath(target),
  );
  if (!liteResult.success) {
    return rejectPlan(
      plan,
      liteResult.error ?? 'Failed to write thoth-agents config.',
    );
  }
  changedTargets.push({
    ...targetForLiteConfig(target, 'installed'),
    observed: 'three-role roster written',
  });
  changedTargets.push({
    ...targetForProfiles(target),
    observed: 'built-in openai profile synchronized',
  });
  if (existsSync(`${liteResult.configPath}.bak`)) {
    backups.push({
      path: `${liteResult.configPath}.bak`,
      label: 'thoth-agents config backup',
    });
  }

  const ownedSkills = applyOwnedSkills(issued.runtimeContext);
  warnings.push(...ownedSkills.warnings);
  changedTargets.push({
    kind: 'skill',
    label: 'Thoth-owned OpenCode skills',
    state: ownedSkills.success ? 'installed' : 'drift',
    observed: ownedSkills.success
      ? 'package-provided skills available'
      : 'package-provided skill inspection failed',
  });
  if (!ownedSkills.success) {
    return {
      harness: 'opencode',
      action: plan.action,
      applied: false,
      summary:
        'OpenCode configuration was written, but package-provided skills failed inspection.',
      changedTargets,
      backups,
      warnings,
      disclaimers: defaultDisclaimers(),
    };
  }

  const requiredSkills = applyRequiredSkills(issued.runtimeContext);
  warnings.push(...requiredSkills.warnings);
  changedTargets.push({
    kind: 'skill',
    label: 'Required OpenCode skills',
    state: requiredSkills.success ? 'installed' : 'drift',
    observed: requiredSkills.success
      ? 'required external skills installed'
      : 'required external skill installation failed',
  });
  if (!requiredSkills.success) {
    return {
      harness: 'opencode',
      action: plan.action,
      applied: false,
      summary:
        'OpenCode configuration was written, but required skills failed to install.',
      changedTargets,
      backups,
      warnings,
      disclaimers: defaultDisclaimers(),
    };
  }

  if (
    issued.payload.action === 'install' ||
    issued.payload.action === 'update'
  ) {
    const finalize =
      issued.runtimeContext.finalizeHarnessInstall ?? finalizeHarnessInstall;
    const completion = finalize({
      harness: 'opencode',
      version: issued.payload.version,
      dryRun: false,
      cwd: issued.runtimeContext.cwd,
      runThothMemSetup: issued.runtimeContext.runThothMemSetup,
      ledgerOptions: ledgerOptionsForContext(issued.runtimeContext),
    });
    const completionEvidence = getInstallCompletionEvidence(completion, {
      codePrefix: 'opencode',
      version: issued.payload.version,
      fallbackError: 'OpenCode install finalization failed.',
    });
    warnings.push(...completionEvidence.warnings);
    changedTargets.push(...completionEvidence.targets);
    if (!completion.success) {
      return {
        harness: 'opencode',
        action: plan.action,
        applied: false,
        summary: completion.error ?? 'OpenCode install finalization failed.',
        changedTargets,
        backups,
        warnings,
        disclaimers: defaultDisclaimers(),
      };
    }
  }

  return {
    harness: 'opencode',
    action: plan.action,
    applied: true,
    summary:
      plan.action === 'install'
        ? 'Applied OpenCode install plan.'
        : plan.action === 'sync'
          ? 'Applied OpenCode managed configuration sync.'
          : 'Applied complete OpenCode update plan.',
    changedTargets,
    backups,
    warnings,
    disclaimers: defaultDisclaimers(),
  };
}
