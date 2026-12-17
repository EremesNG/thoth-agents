import {
  ALL_AGENT_NAMES,
  getDefaultOpenCodeModel,
  getDefaultOpenCodeVariant,
} from '../../config';
import type {
  HarnessId,
  ProviderCapabilityEvidence,
  ProviderEvidenceInput,
} from '../../harness/types';
import { parseConfig } from '../config-io';
import type { InstallScope } from '../install-scope';
import { getShippedModelRoles } from '../model-defaults';
import { effectiveOpenCodeProfile } from '../opencode-profiles';
import {
  applyClaudeCodePlan,
  buildClaudeCodeInstallPlan,
  buildClaudeCodeModelPlan,
  buildClaudeCodeSyncPlan,
  buildClaudeCodeUpdatePlan,
  type ClaudeCodeOperationContext,
  defaultClaudeCodeModelRoles,
  getClaudeCodeStatus,
} from '../operations/claude-code';
import {
  applyCodexPlan,
  buildCodexInstallPlan,
  buildCodexModelPlan,
  buildCodexSyncPlan,
  buildCodexUpdatePlan,
  type CodexOperationContext,
  getCodexStatus,
} from '../operations/codex';
import {
  applyOpenCodePlan,
  buildOpenCodeInstallPlan,
  buildOpenCodeModelPlan,
  buildOpenCodeSyncPlan,
  buildOpenCodeUpdatePlan,
  getOpenCodeStatus,
} from '../operations/opencode';
import {
  applyPiPlan,
  buildPiInstallPlan,
  buildPiModelPlan,
  buildPiSyncPlan,
  buildPiUpdatePlan,
  defaultPiModelRoles,
  getPiStatus,
} from '../operations/pi';
import type {
  HarnessStatusReport,
  ModelRoleInput,
  OperationApplyResult,
  OperationContext,
  OperationPlan,
} from '../operations/types';
import { inspectLegacyOpenCodeSkills } from '../owned-skills';
import { getExistingLiteConfigPath } from '../paths';
import { getModelOptions, type ModelOption } from './model-catalog';

export type TuiAction =
  | 'status'
  | 'list'
  | 'install'
  | 'update'
  | 'sync'
  | 'model';

/** Scope picked in the TUI; Codex never receives it. */
export interface TuiScope {
  scope: InstallScope;
  projectRoot: string;
}

export interface TuiOperations {
  legacyOpenCodeSkillCopies?: () => string[];
  status(
    harness: HarnessId,
    evidence?: ProviderEvidenceInput,
    scope?: TuiScope,
  ): HarnessStatusReport;
  providerCapability?(harness: HarnessId): Promise<ProviderCapabilityEvidence>;
  modelRoles(harness: HarnessId): ModelRoleInput[];
  modelOptions(harness: HarnessId): Promise<ModelOption[]>;
  plan(
    harness: HarnessId,
    action: Exclude<TuiAction, 'status' | 'list'>,
    options?: {
      trustHooks?: boolean;
      moveLegacyOpenCodeSkills?: boolean;
      scope?: TuiScope;
    },
  ): OperationPlan;
  modelPlan(harness: HarnessId, roles: ModelRoleInput[]): OperationPlan;
  restoreModelPlan(
    harness: HarnessId,
    options: readonly ModelOption[],
  ): OperationPlan;
  apply(plan: OperationPlan): OperationApplyResult;
}

const context: OperationContext = { cwd: process.cwd() };
const codexContext: CodexOperationContext = { cwd: process.cwd() };
const claudeCodeContext: ClaudeCodeOperationContext = {
  cwd: process.cwd(),
  scope: 'user',
};

/**
 * Add project scope to a non-Codex operation context. User scope (or no
 * selection) returns the context unchanged so default flows are identical.
 */
function withScope<T extends OperationContext>(base: T, scope?: TuiScope): T {
  if (scope?.scope !== 'project') return base;
  return { ...base, scope: 'project', projectRoot: scope.projectRoot };
}

export const opencodeModelRoles: ModelRoleInput[] = ALL_AGENT_NAMES.map(
  (role) => ({
    role,
    model: getDefaultOpenCodeModel(role),
    effort: { kind: 'effort', value: getDefaultOpenCodeVariant(role) },
  }),
);

export function getCodexModelRoles(
  _source?: CodexOperationContext,
): ModelRoleInput[] {
  return [];
}

export function getClaudeCodeModelRoles(
  _source: ClaudeCodeOperationContext = claudeCodeContext,
): ModelRoleInput[] {
  return defaultClaudeCodeModelRoles();
}

export function getPiModelRoles(): ModelRoleInput[] {
  return defaultPiModelRoles(context);
}

export function getOpenCodeModelRoles(): ModelRoleInput[] {
  const parsed = parseConfig(getExistingLiteConfigPath());
  const profile = effectiveOpenCodeProfile(parsed.config);
  return ALL_AGENT_NAMES.map((role) => {
    const value = profile.agents[role];
    return {
      role,
      model: value?.model ?? getDefaultOpenCodeModel(role),
      effort: value?.variant
        ? { kind: 'effort' as const, value: value.variant }
        : { kind: 'inherit' as const },
    };
  });
}

function buildTuiModelPlan(
  harness: HarnessId,
  roles: ModelRoleInput[],
  source: OperationContext = context,
): OperationPlan {
  if (harness === 'opencode') {
    return buildOpenCodeModelPlan({ harness, dryRun: true, roles }, source);
  }
  if (harness === 'claude') {
    return buildClaudeCodeModelPlan({ harness, dryRun: true, roles }, source);
  }
  if (harness === 'pi') {
    return buildPiModelPlan({ harness, dryRun: true, roles }, source);
  }
  return buildCodexModelPlan({ harness, dryRun: true, roles }, source);
}

export function buildRestoreModelPlan(
  harness: HarnessId,
  options: readonly ModelOption[],
  source: OperationContext = context,
): OperationPlan {
  if (harness === 'codex') return buildTuiModelPlan(harness, [], source);
  const roles = getShippedModelRoles(harness).map((role) => {
    const catalogId =
      harness === 'pi'
        ? role.model.replace(/^openai-codex\//, 'openai/')
        : role.model;
    const option =
      options.find((candidate) => candidate.id === role.model) ??
      options.find((candidate) => candidate.catalogId === catalogId);
    return {
      ...role,
      ...(option
        ? {
            provider: option.provider,
            catalogId: option.catalogId,
            availableEfforts: [...option.efforts],
          }
        : {}),
    };
  });
  // Preserve the issued plan's identity and contents for native apply validation.
  return buildTuiModelPlan(harness, roles, source);
}

export const defaultTuiOperations: TuiOperations = {
  legacyOpenCodeSkillCopies: () =>
    inspectLegacyOpenCodeSkills().map((copy) => copy.sourcePath),
  status(harness, evidence, scope) {
    if (harness === 'opencode') {
      return getOpenCodeStatus(withScope(context, scope), evidence);
    }
    if (harness === 'claude') {
      return getClaudeCodeStatus(withScope(claudeCodeContext, scope), evidence);
    }
    if (harness === 'pi')
      return getPiStatus(withScope(context, scope), evidence);
    return getCodexStatus(codexContext, evidence);
  },
  modelRoles(harness) {
    if (harness === 'opencode') return getOpenCodeModelRoles();
    if (harness === 'claude') {
      return getClaudeCodeModelRoles(claudeCodeContext);
    }
    if (harness === 'pi') return getPiModelRoles();
    return getCodexModelRoles(codexContext);
  },
  modelOptions(harness) {
    if (harness === 'codex') return Promise.resolve([]);
    return getModelOptions(harness);
  },
  plan(harness, action, options) {
    const scoped = withScope(context, options?.scope);
    const scopedClaude = withScope(claudeCodeContext, options?.scope);
    if (harness === 'opencode') {
      const consentContext = {
        ...scoped,
        moveLegacyOpenCodeSkills: options?.moveLegacyOpenCodeSkills === true,
      };
      if (action === 'install') return buildOpenCodeInstallPlan(consentContext);
      if (action === 'update') return buildOpenCodeUpdatePlan(consentContext);
      if (action === 'sync') return buildOpenCodeSyncPlan(scoped);
      return buildTuiModelPlan(harness, getOpenCodeModelRoles());
    }

    if (harness === 'claude') {
      if (action === 'install') {
        return buildClaudeCodeInstallPlan(scopedClaude);
      }
      if (action === 'update') {
        return buildClaudeCodeUpdatePlan(scopedClaude);
      }
      if (action === 'sync') return buildClaudeCodeSyncPlan(scopedClaude);
      return buildTuiModelPlan(harness, getClaudeCodeModelRoles(scopedClaude));
    }

    if (harness === 'pi') {
      if (action === 'install') return buildPiInstallPlan(scoped);
      if (action === 'update') return buildPiUpdatePlan(scoped);
      if (action === 'sync') return buildPiSyncPlan(scoped);
      return buildTuiModelPlan(harness, getPiModelRoles());
    }

    const consentContext = {
      ...codexContext,
      trustHooks: options?.trustHooks === true,
    };
    if (action === 'install') return buildCodexInstallPlan(consentContext);
    if (action === 'update') return buildCodexUpdatePlan(consentContext);
    if (action === 'sync') return buildCodexSyncPlan(codexContext);
    return buildTuiModelPlan(harness, getCodexModelRoles(codexContext));
  },
  modelPlan(harness, roles) {
    return buildTuiModelPlan(harness, roles);
  },
  restoreModelPlan(harness, options) {
    return buildRestoreModelPlan(harness, options);
  },
  apply(plan) {
    if (plan.harness === 'opencode') return applyOpenCodePlan(plan);
    if (plan.harness === 'claude') return applyClaudeCodePlan(plan);
    if (plan.harness === 'pi') return applyPiPlan(plan);
    return applyCodexPlan(plan);
  },
};
