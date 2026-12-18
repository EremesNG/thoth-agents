import { createHash } from 'node:crypto';
import { basename, dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  parseCodexToml,
  patchScalar,
  readCodexThreadsValue,
  scalarLocation,
} from './codex-config-io';
import {
  type CodexHookDeclarations,
  codexHookSource,
  codexHookTrustEntries,
} from './codex-hook-trust';
import {
  type CodexInstallScope,
  type CodexRoleName,
  resolveCodexTargets,
} from './codex-paths';
import {
  type CodexHookCapabilityConfig,
  checkCodexHookCapability,
} from './codex-plugin-install';
import {
  backupPath,
  type CodexChange,
  CodexTransaction,
  readSafeBytes,
  unchanged,
} from './codex-transaction';
import { CODEX_GLOBAL_ONLY_MESSAGE } from './install-scope';
import {
  type ManagedModelState,
  parseManagedModelStateJson,
  stableJson,
  uniqueMessages,
} from './managed-state-io';

// @migration-sunset 2027-03-17 codex-retired-flag
export const CODEX_MODEL_GUIDANCE =
  'Codex role TOMLs are retired. Choose model and effort in the native Codex session or assignment where supported. Legacy preferences are not transferred.';
export const CODEX_REPLACEMENT_RETIRED =
  '--replace-legacy-agents is retired. Review and back up legacy files manually. ' +
  CODEX_MODEL_GUIDANCE;
export interface CodexInstallConfig extends CodexHookCapabilityConfig {
  dryRun?: boolean;
  reset: boolean;
  scope: CodexInstallScope;
  packageRoot?: string;
  trustHooks?: boolean;
  replaceLegacyAgents?: boolean;
}

export interface CodexSetupPlanItem {
  kind:
    | 'role-subagent-toml'
    | 'managed-model-state'
    | 'user-config'
    | 'diagnostic';
  action:
    | 'retire-obsolete-role-toml'
    | 'update-ownership'
    | 'restore-capacity'
    | 'trust-hooks'
    | 'diagnose-only';
  targetPath: string;
  description: string;
  requiresBackup: boolean;
  backup?: string;
  role?: CodexRoleName;
}
interface CodexOwnership extends ManagedModelState {
  /** New grants record exact hashes; old ledgers stored only source-qualified keys. */
  ownedHookTrustHashes?: Record<string, string>;
}
interface Snapshot {
  statePath: string;
  stateBytes?: Buffer;
  state: CodexOwnership;
  recoveryPath: string;
  recoveryBytes?: Buffer;
  config: string;
  roles: CodexChange[];
}
export interface CodexSetupPlan {
  hookCapabilityConfig: CodexHookCapabilityConfig;
  dryRun: boolean;
  items: CodexSetupPlanItem[];
  diagnostics: string[];
  conflicts: string[];
  disclaimers: string[];
  configPath: string;
  trustHooks: boolean;
  snapshot: Snapshot;
}
export interface CodexApplyResult {
  success: boolean;
  changed: string[];
  diagnostics: string[];
  backups?: string[];
  rollback?: () => string[];
  error?: string;
}

// @migration-sunset 2027-03-17 codex-roles
// Historical values only. The retired writer sometimes folded a hand-edited
// effort into its last digest, even when configuredEfforts was empty.
const legacyEfforts: Record<CodexRoleName, readonly string[]> = {
  worker: ['gpt-6-luna:max'],
  oracle: ['gpt-6-astra:medium', 'gpt-6.1-sol:xhigh', 'gpt-6.2-sol:xhigh'],
  explorer: ['gpt-6-luna:low', 'gpt-6-luna:max'],
  designer: ['gpt-6-sol:medium', 'gpt-6-luna:max'],
  librarian: ['gpt-6-luna:high', 'gpt-6-luna:max'],
  quick: ['gpt-6-luna:medium'],
  deep: ['gpt-6-sol:medium'],
};
function fingerprint(content: Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

function decode(bytes: Buffer): string {
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
    bytes,
  );
}
function readState(path: string, bytes?: Buffer): CodexOwnership {
  if (!bytes) return { version: 1, models: {} };
  try {
    const text = decode(bytes);
    const raw = JSON.parse(text);
    const state = parseManagedModelStateJson(text, 1);
    if (
      raw.version !== state.version ||
      !isDeepStrictEqual(raw.models, state.models) ||
      !isDeepStrictEqual(raw.ownedHookTrustKeys, state.ownedHookTrustKeys) ||
      raw.priorThreadsValue !== state.priorThreadsValue ||
      (typeof state.priorThreadsValue === 'string' &&
        !/^\+?(?:0|[1-9](?:_?\d)*)$/.test(state.priorThreadsValue))
    )
      throw new Error('Invalid version, models, capacity or trust record');
    for (const field of [
      'configuredModels',
      'configuredEfforts',
      'roleDigests',
      'roleStructureDigests',
    ] as const) {
      if (
        raw[field] !== undefined &&
        !isDeepStrictEqual(raw[field], state[field] ?? {})
      )
        throw new Error(`Invalid ${field}`);
    }

    if (raw.ownedHookTrustHashes !== undefined) {
      const hashes = raw.ownedHookTrustHashes;
      if (
        !hashes ||
        typeof hashes !== 'object' ||
        Array.isArray(hashes) ||
        Object.entries(hashes).some(
          ([key, hash]) =>
            !state.ownedHookTrustKeys?.includes(key) ||
            typeof hash !== 'string' ||
            !/^sha256:[a-f0-9]{64}$/.test(hash),
        )
      )
        throw new Error('Invalid hook trust ownership hashes.');
    }
    return raw;
  } catch (cause) {
    throw new Error(`Invalid Codex managed model state; preserved ${path}`, {
      cause,
    });
  }
}
function readRecovery(bytes?: Buffer): Record<string, string> {
  if (!bytes) return {};
  const raw = JSON.parse(decode(bytes));
  if (
    raw?.version !== 1 ||
    !raw.roles ||
    typeof raw.roles !== 'object' ||
    Array.isArray(raw.roles) ||
    Object.values(raw.roles).some(
      (value) => typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value),
    )
  )
    throw new Error('Unreadable Codex recovery journal; review manually.');
  return raw.roles;
}
export function storedHash(content: string, key: string): unknown {
  const document = parseCodexToml(content);
  const hooks = document.hooks;
  if (!hooks || typeof hooks !== 'object' || Array.isArray(hooks))
    return undefined;
  const state = hooks.state;
  if (!state || typeof state !== 'object' || Array.isArray(state))
    return undefined;
  const entry = state[key];
  return entry && typeof entry === 'object' && !Array.isArray(entry)
    ? entry.trusted_hash
    : undefined;
}
function removeScalar(content: string, path: string[]): string {
  const { lines, match, sectionStart, sectionEnd } = scalarLocation(
    content,
    path,
  );
  if (match) {
    // Remove an empty hook entry header, but retain comments and unrelated fields.
    if (
      path[0] === 'hooks' &&
      sectionStart >= 0 &&
      lines
        .slice(sectionStart + 1, sectionEnd)
        .every(
          (line, index) =>
            sectionStart + 1 + index === match.index ||
            /^\s*(?:#.*)?$/.test(line.text),
        )
    )
      lines[sectionStart].text = '';
    lines.splice(match.index, 1);
  }
  return lines.map((line) => line.text + line.eol).join('');
}

export function installedHookEntries(
  declarations: CodexHookDeclarations,
  pluginId?: string,
) {
  return codexHookTrustEntries(
    declarations,
    codexHookSource(pluginId),
    process.platform,
  );
}

export function buildCodexSetupPlan(
  config: CodexInstallConfig,
): CodexSetupPlan {
  if (config.scope !== 'user') throw new Error(CODEX_GLOBAL_ONLY_MESSAGE);
  if (config.replaceLegacyAgents) throw new Error(CODEX_REPLACEMENT_RETIRED);
  const targets = resolveCodexTargets(config);
  const statePath = targets.managedModelsPath;
  const recoveryPath = join(
    dirname(statePath),
    '.thoth-agents-install-recovery.json',
  );
  const stateBytes = readSafeBytes(statePath);
  const state = readState(statePath, stateBytes);
  const recoveryBytes = readSafeBytes(recoveryPath);
  const recovery = readRecovery(recoveryBytes);
  const configBytes = readSafeBytes(targets.configPath);
  const text = configBytes ? decode(configBytes) : '';
  const items: CodexSetupPlanItem[] = [];
  const diagnostics: string[] = [];
  const roles: CodexChange[] = [];
  // @migration-sunset 2027-03-17 codex-root-trust
  for (const key of state.ownedHookTrustKeys ?? []) {
    if (key.includes(':subagent_start:'))
      diagnostics.push(
        `Preserved retired hook trust ${key}; not used by native assignments. Review /hooks manually.`,
      );
  }
  if (recoveryBytes)
    diagnostics.push(
      `Preserved interrupted install journal ${recoveryPath}; review manually. A journal alone cannot prove unchanged model preferences.`,
    );
  try {
    if (
      readSafeBytes(targets.rootInstructionsPath)?.includes(
        '<!-- thoth-agents:codex-root:',
      )
    )
      diagnostics.push(
        `Preserved legacy root markers in ${targets.rootInstructionsPath}; they may duplicate SessionStart. Back up and review manually; markers alone do not prove ownership.`,
      );
  } catch (error) {
    diagnostics.push(
      `Preserved unsafe ${targets.rootInstructionsPath}: ${error}`,
    );
  }
  for (const { role, path } of targets.roleAgentPaths) {
    const key = basename(path);
    const configured =
      state.configuredModels?.[key] !== undefined ||
      state.configuredEfforts?.[key] !== undefined;
    if (configured)
      diagnostics.push(
        `Preserved preferences for retired Codex role ${role} (${path}); not transferred.`,
      );
    try {
      const before = readSafeBytes(path);
      if (!before) {
        if (!configured && state.models[key] !== undefined)
          diagnostics.push(
            `Preserved inactive legacy model record for ${role} in ${statePath}; not transferred.`,
          );
        continue;
      }
      const backup = `${path}.bak`;
      const digest = fingerprint(before);
      const content = decode(before);
      const parsed = parseCodexToml(content);
      // Reject duplicate assignments even when their last value matches the ledger.
      scalarLocation(content, ['name']);
      scalarLocation(content, ['model']);
      scalarLocation(content, ['model_reasoning_effort']);
      const effort = parsed.model_reasoning_effort;
      if (
        configured ||
        state.roleDigests?.[key] !== digest ||
        (recovery[key] !== undefined && recovery[key] !== digest) ||
        parsed.name !== role ||
        typeof parsed.model !== 'string' ||
        parsed.model !== state.models[key] ||
        (effort !== undefined &&
          (typeof effort !== 'string' ||
            !legacyEfforts[role].includes(`${parsed.model}:${effort}`))) ||
        readSafeBytes(backup)
      ) {
        diagnostics.push(
          `Preserved retired Codex role (edited, unattributed, customized or backup collision): ${path}. Review manually.`,
        );
        continue;
      }
      roles.push({ path, before, backup });
      items.push({
        kind: 'role-subagent-toml',
        action: 'retire-obsolete-role-toml',
        targetPath: path,
        role,
        description: `Back up unchanged legacy Codex role to ${backup} before removal.`,
        requiresBackup: true,
        backup,
      });
    } catch (error) {
      diagnostics.push(
        `Preserved unsafe or ambiguous retired Codex role ${path}; review manually: ${error}`,
      );
    }
  }
  // @migration-sunset 2027-03-17 codex-capacity
  const prior = state.priorThreadsValue;
  const restore = prior !== undefined && readCodexThreadsValue(text) === '6';
  if (prior !== undefined && !restore)
    diagnostics.push(
      'Preserve operator-changed threads setting; relinquish legacy capacity ownership.',
    );
  if (restore || config.trustHooks) {
    const backup = configBytes ? backupPath(targets.configPath) : undefined;
    items.push({
      kind: 'user-config',
      action: restore ? 'restore-capacity' : 'trust-hooks',
      targetPath: targets.configPath,
      requiresBackup: !!backup,
      backup,
      description: [
        restore ? `Restore threads setting to ${prior ?? 'absent'}.` : '',
        config.trustHooks
          ? 'With consent, trust missing SessionStart and PostToolUse handlers only; hooks can run outside the sandbox.'
          : '',
        backup ? `Backup: ${backup}` : '',
      ]
        .filter(Boolean)
        .join(' '),
    });
  }
  if (roles.length || prior !== undefined || config.trustHooks) {
    const backup = stateBytes ? backupPath(statePath) : undefined;
    items.push({
      kind: 'managed-model-state',
      action: 'update-ownership',
      targetPath: statePath,
      requiresBackup: !!backup,
      backup,
      description: `Update ownership evidence only if needed; preserve inactive preferences.${backup ? ` Backup: ${backup}` : ''}`,
    });
  }
  items.push({
    kind: 'diagnostic',
    action: 'diagnose-only',
    targetPath: targets.codexHome,
    requiresBackup: false,
    description:
      'Verify native Codex plugin delivery; no agent TOMLs or AGENTS.md written.',
  });
  const conflicts = [...diagnostics];
  diagnostics.push(
    'Restart Codex and review /plugins. Native Worker and Oracle assignments require trusted SessionStart and supported native tools.',
    config.trustHooks
      ? 'Explicit consent received; existing hook trust is preserved.'
      : 'No hook trust written without consent. Review thoth-agents hooks in /hooks.',
  );
  return {
    hookCapabilityConfig: { ...config, codexHome: targets.codexHome },
    dryRun: !!config.dryRun,
    items,
    diagnostics,
    conflicts,
    configPath: targets.configPath,
    trustHooks: config.trustHooks === true,
    snapshot: {
      statePath,
      stateBytes,
      state,
      recoveryPath,
      recoveryBytes,
      config: text,
      roles,
    },
    disclaimers: [
      CODEX_MODEL_GUIDANCE,
      'Role permissions are instructions, not technical isolation.',
    ],
  };
}
export function formatCodexSetupPlan(plan: CodexSetupPlan): string {
  return [
    'Codex setup plan:',
    ...plan.items.map(
      (item) => `- ${item.action}: ${item.targetPath} (${item.description})`,
    ),
  ].join('\n');
}
const capacityPath = ['agents', 'max_concurrent_threads_per_session'];
/** Compute local edits after the manager runs, never replay a stale config snapshot. */
export function localCodexChanges(
  plan: CodexSetupPlan,
  entries: Record<string, string>,
  uninstall: boolean,
  messages: string[],
): CodexChange[] {
  const { statePath, stateBytes, state, roles, config } = plan.snapshot;
  const next = structuredClone(state);
  const changes = [...roles];
  for (const { path } of roles) {
    const key = basename(path);
    delete next.models[key];
    delete next.roleDigests?.[key];
    delete next.roleStructureDigests?.[key];
  }
  const before = readSafeBytes(plan.configPath);
  const current = before ? decode(before) : '';
  let patched = current;
  if (state.priorThreadsValue !== undefined) {
    if (readCodexThreadsValue(config) === '6') {
      if (readCodexThreadsValue(current) !== '6')
        messages.push('Preserve concurrently changed threads setting.');
      else
        patched =
          state.priorThreadsValue === null
            ? removeScalar(current, capacityPath)
            : patchScalar(current, capacityPath, state.priorThreadsValue);
    }
    delete next.priorThreadsValue;
  }
  if (uninstall) {
    for (const key of state.ownedHookTrustKeys ?? []) {
      // A slot can outlive its declaration. Its current hash is not proof of consent.
      const original = state.ownedHookTrustHashes?.[key];
      if (
        !original ||
        entries[key] !== original ||
        storedHash(config, key) !== original
      ) {
        messages.push(
          `Preserve hook trust ${key}: changed or original hash unverifiable; review in Codex.`,
        );
        continue;
      }
      if (storedHash(current, key) !== entries[key]) {
        messages.push(`Preserve concurrently changed hook trust ${key}.`);
        continue;
      }
      patched = removeScalar(patched, ['hooks', 'state', key, 'trusted_hash']);
      delete next.ownedHookTrustHashes?.[key];
      next.ownedHookTrustKeys = next.ownedHookTrustKeys?.filter(
        (candidate) => candidate !== key,
      );
      messages.push(`Remove owned hook trust ${key}`);
    }
  } else if (plan.trustHooks) {
    for (const [key, hash] of Object.entries(entries)) {
      if (
        storedHash(config, key) !== undefined ||
        storedHash(current, key) !== undefined
      ) {
        if (storedHash(current, key) !== hash)
          messages.push(
            `Preserved existing hook trust ${key}; review /hooks manually.`,
          );
        continue;
      }
      patched = patchScalar(
        patched,
        ['hooks', 'state', key, 'trusted_hash'],
        JSON.stringify(hash),
      );
      next.ownedHookTrustHashes ??= {};
      next.ownedHookTrustHashes[key] = hash;
      next.ownedHookTrustKeys = [
        ...new Set([...(next.ownedHookTrustKeys ?? []), key]),
      ];
    }
  }
  if (patched !== current) {
    parseCodexToml(patched);
    changes.push({
      path: plan.configPath,
      before,
      after: Buffer.from(patched),
      backup: before ? backupPath(plan.configPath) : undefined,
    });
  }
  if (!isDeepStrictEqual(next, state)) {
    for (const field of [
      'roleDigests',
      'roleStructureDigests',
      'ownedHookTrustKeys',
      'ownedHookTrustHashes',
    ] as const)
      if (!Object.keys(next[field] ?? {}).length) delete next[field];
    const empty = isDeepStrictEqual(next, { version: 1, models: {} });
    changes.push({
      path: statePath,
      before: stateBytes,
      after: empty ? undefined : Buffer.from(stableJson(next)),
      backup: stateBytes ? backupPath(statePath) : undefined,
    });
  }
  return changes;
}
export function assertCodexOwnership(plan: CodexSetupPlan) {
  const { statePath, stateBytes, recoveryPath, recoveryBytes } = plan.snapshot;
  for (const [path, bytes] of [
    [statePath, stateBytes],
    [recoveryPath, recoveryBytes],
  ] as const) {
    if (!unchanged(path, bytes))
      throw new Error(
        `Preserve concurrently changed ${path}; review manually.`,
      );
  }
}
export function applyCodexSetup(plan: CodexSetupPlan): CodexApplyResult {
  const diagnostics = uniqueMessages([
    ...plan.diagnostics,
    ...plan.disclaimers,
  ]);
  const capability = checkCodexHookCapability(plan.hookCapabilityConfig);
  diagnostics.push(...capability.diagnostics);
  if (plan.dryRun) {
    if (!capability.success)
      diagnostics.push(
        `${capability.error} Planned migration is conditional on the plugin step passing this prerequisite.`,
      );
    return { success: true, changed: [], diagnostics };
  }
  if (!capability.success || !capability.declarations)
    return {
      success: false,
      changed: [],
      diagnostics,
      error: capability.error,
    };
  const transaction = new CodexTransaction();
  try {
    const entries = installedHookEntries(
      capability.declarations,
      plan.hookCapabilityConfig.pluginId,
    );
    const changes = localCodexChanges(plan, entries, false, diagnostics);
    transaction.apply(changes, () => assertCodexOwnership(plan));
    return {
      success: true,
      changed: transaction.changed,
      backups: transaction.backupPaths,
      diagnostics,
      rollback: () => transaction.rollback(),
    };
  } catch (error) {
    diagnostics.push(...transaction.rollback());
    return {
      success: false,
      changed: transaction.changed,
      backups: transaction.backupPaths,
      diagnostics,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
