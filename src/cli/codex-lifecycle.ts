import { spawnSync } from 'node:child_process';
import { parseCodexToml, readCodexThreadsValue } from './codex-config-io';
import { inspectThothCodexAgents } from './codex-custom-agents';
import { codexHookSource } from './codex-hook-trust';
import {
  assertCodexOwnership,
  buildCodexSetupPlan,
  installedHookEntries,
  localCodexChanges,
  storedHash,
} from './codex-install';
import {
  CODEX_PLUGIN_ID,
  type CodexHookCapabilityConfig,
  checkCodexHookCapability,
  defaultCommandExecutor,
} from './codex-plugin-install';
import {
  CodexTransaction,
  readSafeBytes,
  unchanged,
} from './codex-transaction';
import { readInstallLedger } from './install-ledger';
import { CODEX_GLOBAL_ONLY_MESSAGE } from './install-scope';

import type { CodexOperationContext } from './operations/codex';
export interface CodexLifecycleContext extends CodexOperationContext {
  pluginId?: string;
  localPluginBundlePath?: CodexHookCapabilityConfig['localPluginBundlePath'];
  nodeAvailable?: () => boolean;
}
export interface CodexLifecycleResult {
  success: boolean;
  messages: string[];
}
function repairCommand(context: CodexLifecycleContext): string {
  return context.localPluginBundlePath ||
    context.pluginId === 'thoth-agents@personal'
    ? 'pnpm run setup:codex:local'
    : 'thoth-agents update --agent=codex --apply';
}

function localPlan(context: CodexLifecycleContext) {
  return buildCodexSetupPlan({
    scope: 'user',
    reset: false,
    projectRoot: context.cwd,
    homeDir: context.homeDir,
    codexHome: context.codexHome,
    pluginId: context.pluginId,
    localPluginBundlePath: context.localPluginBundlePath,
    commandExecutor: context.codexPluginCommandExecutor,
  });
}
function trust(context: CodexLifecycleContext) {
  const capability = checkCodexHookCapability({
    projectRoot: context.cwd,
    homeDir: context.homeDir,
    codexHome: context.codexHome,
    commandExecutor: context.codexPluginCommandExecutor,
    pluginId: context.pluginId,
    localPluginBundlePath: context.localPluginBundlePath,
  });

  return {
    capability,
    entries: capability.declarations
      ? installedHookEntries(capability.declarations, context.pluginId)
      : {},
  };
}
export function uninstallCodex(
  context: CodexLifecycleContext,
  dryRun = false,
): CodexLifecycleResult {
  if (context.scope === 'project')
    return { success: false, messages: [CODEX_GLOBAL_ONLY_MESSAGE] };
  const messages: string[] = [];
  const transaction = new CodexTransaction();
  try {
    const plan = localPlan(context);
    const { state } = plan.snapshot;
    const ledger = readInstallLedger(
      context.installLedgerOptions ?? {
        homeDir: context.homeDir,
        env: context.env,
      },
    );
    if (ledger.status === 'invalid') throw new Error(ledger.error);
    const ledgerBytes =
      ledger.status === 'valid' ? readSafeBytes(ledger.path) : undefined;
    const entries = state.ownedHookTrustKeys?.length
      ? trust(context).entries
      : {};
    const preview = localCodexChanges(plan, entries, true, messages);
    messages.push(
      ...plan.conflicts,
      ...plan.items
        .filter((item) => item.action === 'restore-capacity')
        .map((item) => item.description),
    );
    for (const change of preview)
      messages.push(
        `${change.after ? 'Update' : 'Remove'} ${change.path}; backup: ${change.backup}`,
      );
    if (ledger.status === 'valid' && ledger.ledger.harnesses.codex)
      messages.push('Remove codex install ledger entry');
    messages.push(
      `Run codex plugin remove ${context.pluginId ?? CODEX_PLUGIN_ID} --json`,
      'Preserve marketplace: registration ownership/other consumers not determinable.',
      'Not removed: provider-owned thoth-mem surfaces and external skills.',
    );
    if (dryRun) return { success: true, messages };
    const execute =
      context.codexPluginCommandExecutor ?? defaultCommandExecutor;
    const result = execute(
      'codex',
      ['plugin', 'remove', context.pluginId ?? CODEX_PLUGIN_ID, '--json'],
      {
        cwd: context.cwd,
      },
    );
    if (result.exitCode !== 0) {
      // A repeated removal is safe only with independent native confirmation.
      let absent = false;
      if (/not installed|already removed/i.test(result.stderr)) {
        const list = execute('codex', ['plugin', 'list', '--json'], {
          cwd: context.cwd,
        });
        if (list.exitCode === 0) {
          const installed: unknown = JSON.parse(list.stdout).installed;
          absent =
            Array.isArray(installed) &&
            installed.every(
              (item) =>
                typeof item?.pluginId === 'string' &&
                item.pluginId !== (context.pluginId ?? CODEX_PLUGIN_ID),
            );
        }
      }
      if (!absent)
        throw new Error(
          `Native plugin removal failed: ${result.stderr}; local ownership state retained.`,
        );
      messages.push('Native plugin already absent.');
    }

    // The native manager may also change config. Recompute only authorized scalar edits.
    try {
      assertCodexOwnership(plan);
      for (const change of plan.snapshot.roles)
        if (!unchanged(change.path, change.before))
          throw new Error(
            `Preserve concurrently changed ${change.path}; review manually.`,
          );
    } catch (error) {
      return { success: true, messages: [...messages, String(error)] };
    }
    let changes: ReturnType<typeof localCodexChanges>;
    try {
      changes = localCodexChanges(plan, entries, true, messages);
    } catch (error) {
      return {
        success: false,
        messages: [
          ...messages,
          `Preserve concurrently changed ${plan.configPath}; review manually: ${error}`,
        ],
      };
    }
    if (ledger.status === 'valid' && ledger.ledger.harnesses.codex) {
      const next = {
        ...ledger.ledger,
        harnesses: { ...ledger.ledger.harnesses },
      };
      delete next.harnesses.codex;
      if (unchanged(ledger.path, ledgerBytes))
        changes.unshift({
          path: ledger.path,
          before: ledgerBytes,
          after: Buffer.from(`${JSON.stringify(next, null, 2)}\n`),
        });
      else
        messages.push(
          `Preserve concurrently changed ${ledger.path}; review manually.`,
        );
    }
    transaction.apply(changes, () => assertCodexOwnership(plan));
    return { success: true, messages: [...new Set(messages)] };
  } catch (error) {
    return {
      success: false,
      messages: [...messages, String(error), ...transaction.rollback()],
    };
  }
}
export function doctorCodex(
  context: CodexLifecycleContext,
): CodexLifecycleResult {
  if (context.scope === 'project') {
    return { success: false, messages: [CODEX_GLOBAL_ONLY_MESSAGE] };
  }
  const messages: string[] = [];
  let success = true;
  let fix = repairCommand(context);
  function finding(label: string, ok: boolean, fix: string) {
    messages.push(ok ? label : `${label}; Fix: ${fix}`);
    if (!ok) success = false;
  }
  try {
    const executor =
      context.codexPluginCommandExecutor ?? defaultCommandExecutor;
    let selectedContext = context;
    let pluginKnown = false;
    try {
      const result = executor('codex', ['plugin', 'list', '--json'], {
        cwd: context.cwd,
      });
      if (result.exitCode !== 0)
        throw new Error(
          `codex plugin list --json exited ${result.exitCode}; stderr: ${result.stderr || '(empty)'}; stdout: ${result.stdout || '(empty)'}`,
        );
      const plugins: unknown = JSON.parse(result.stdout).installed;
      if (!Array.isArray(plugins))
        throw new Error('Unreadable native installed plugin list.');
      const candidates = plugins.filter(
        (item) =>
          item &&
          typeof item.pluginId === 'string' &&
          item.pluginId.startsWith('thoth-agents@'),
      );
      const plugin = candidates.length === 1 ? candidates[0] : undefined;
      if (plugin) {
        pluginKnown = true;
        selectedContext = {
          ...context,
          pluginId: plugin.pluginId,
          localPluginBundlePath:
            plugin.source?.source === 'local' &&
            typeof plugin.source.path === 'string'
              ? plugin.source.path
              : context.localPluginBundlePath,
        };
      }
      fix = repairCommand(selectedContext);
      finding(
        `Plugin: ${candidates.length > 1 ? `ambiguous (${candidates.map((item) => `${item.pluginId}, enabled=${item.enabled}`).join('; ')})` : plugin ? `installed (${plugin.pluginId})` : 'missing'}, enabled=${plugin?.enabled ?? false}, version=${plugin?.version ?? 'unknown'}`,
        !!plugin?.enabled,
        candidates.length > 1
          ? 'Select exactly one thoth-agents plugin in Codex native plugin management.'
          : fix,
      );
    } catch (error) {
      finding(
        `Plugin inspection failed: ${String(error)}`,
        false,
        'Run codex plugin list --json; resolve the captured native error.',
      );
    }

    const plan = localPlan(selectedContext);
    const { config, state } = plan.snapshot;
    parseCodexToml(config);
    const { capability, entries } = pluginKnown
      ? trust(selectedContext)
      : { capability: { success: false }, entries: {} };
    finding(
      `Hook capability: ${capability.success ? 'available' : 'unavailable'}`,
      capability.success,
      fix,
    );
    if (!Object.keys(entries).length)
      for (const event of ['session_start', 'post_tool_use'])
        finding(
          `Hook ${codexHookSource(selectedContext.pluginId)}:${event}:0:0: not applicable (no hook-capable bundle)`,
          true,
          fix,
        );
    for (const [key, hash] of Object.entries(entries)) {
      const raw = storedHash(config, key);
      const status =
        raw === undefined ? 'untrusted' : raw === hash ? 'trusted' : 'modified';
      finding(
        `Hook ${key}: ${status}`,
        status === 'trusted',
        `Review and trust this handler in Codex native hook review; refresh declarations if needed with ${fix}.`,
      );
    }
    const node =
      context.nodeAvailable?.() ??
      spawnSync('node', ['--version'], { encoding: 'utf8', timeout: 10000 })
        .status === 0;
    finding(
      `Node on PATH: ${node ? 'available' : 'missing'}`,
      node,
      'Install Node.js >=22.19 and restart Codex with Node on PATH.',
    );

    // Optional, user-owned: report only; never a failure or a write.
    const agents = inspectThothCodexAgents({
      projectRoot: context.cwd,
      homeDir: context.homeDir,
      codexHome: context.codexHome,
    });
    if (!agents.length)
      messages.push(
        'Thoth custom agents: none (optional); run $thoth-codex-agents in Codex to choose role models',
      );
    for (const agent of agents)
      messages.push(
        agent.error
          ? `Custom agent ${agent.scope} ${agent.name}: unreadable (${agent.error}); review ${agent.path}`
          : `Custom agent ${agent.scope} ${agent.name}: model=${agent.model ?? 'inherited'}, effort=${agent.effort ?? 'inherited'}`,
      );

    for (const message of plan.conflicts)
      finding(message, false, `Back up and review manually; ${fix}.`);
    for (const role of plan.snapshot.roles)
      finding(`Legacy role: ${role.path} (unchanged, owned)`, false, fix);
    const threads = readCodexThreadsValue(config);
    const managed = state.priorThreadsValue !== undefined && threads === '6';
    finding(
      `Threads: ${managed ? 'managed' : 'native'} (${threads ?? 'default'})`,
      !managed,
      fix,
    );
  } catch (error) {
    success = false;
    messages.push(
      `${String(error)} Fix: inspect state/config manually, then ${fix}.`,
    );
  }
  return { success, messages };
}
