import { statSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';

export type InstallScope = 'user' | 'project';
export type ScopedHarnessId = 'opencode' | 'codex' | 'claude' | 'pi';

/** Raw, unresolved scope flags as parsed from the command line. */
export interface InstallScopeArgs {
  scope?: InstallScope;
  projectRoot?: string;
}

/** Resolved scope selection threaded into operation contexts. */
export interface InstallScopeSelection {
  scope: InstallScope;
  projectRoot: string;
}

export const PROJECT_STATE_DIR_NAME = '.thoth-agents';
export const PROJECT_LEDGER_FILE_NAME = 'install-state.json';
export const PROJECT_PI_RECEIPT_FILE_NAME = 'pi-package.json';

export const CODEX_GLOBAL_ONLY_MESSAGE =
  'Codex supports only user (global) scope; --scope=project is not available for Codex. Use --scope=user or omit --scope.';

/**
 * Per-harness project-scope support. Every harness starts unsupported; each
 * harness unit flips its own entry to `true` when it implements project scope.
 * Codex stays `false` permanently: it is global-only.
 */
export const PROJECT_SCOPE_SUPPORT: Record<ScopedHarnessId, boolean> = {
  claude: false,
  opencode: false,
  pi: false,
  codex: false,
};

export function parseScopeValue(value: string): InstallScope {
  if (value !== 'user' && value !== 'project') {
    throw new Error(
      `Unsupported --scope value: ${value || '(empty)'}. Supported scopes: user, project.`,
    );
  }
  return value;
}

export function parseProjectRootValue(value: string): string {
  if (!value) throw new Error('--project-root requires a value.');
  if (!isAbsolute(value)) {
    throw new Error('--project-root requires an absolute path.');
  }
  let isDirectory = false;
  try {
    isDirectory = statSync(value).isDirectory();
  } catch {
    // Reported below with the same message as a non-directory.
  }
  if (!isDirectory) {
    throw new Error(`--project-root must be an existing directory: ${value}`);
  }
  return resolve(value);
}

/**
 * Consume `--scope=` / `--project-root=` from one argument. Returns true when
 * the argument was a scope option and `target` was updated.
 */
export function applyScopeArg(arg: string, target: InstallScopeArgs): boolean {
  if (arg.startsWith('--scope=')) {
    target.scope = parseScopeValue(arg.slice('--scope='.length));
    return true;
  }
  if (arg.startsWith('--project-root=')) {
    target.projectRoot = parseProjectRootValue(
      arg.slice('--project-root='.length),
    );
    return true;
  }
  return false;
}

export function resolveInstallScope(
  args: InstallScopeArgs,
  cwd: string,
): InstallScopeSelection {
  return {
    scope: args.scope ?? 'user',
    projectRoot: args.projectRoot ?? resolve(cwd),
  };
}

export function getProjectStateDir(projectRoot: string): string {
  return join(projectRoot, PROJECT_STATE_DIR_NAME);
}

export function getProjectInstallLedgerPath(projectRoot: string): string {
  return join(getProjectStateDir(projectRoot), PROJECT_LEDGER_FILE_NAME);
}

export function getProjectPiPackageReceiptPath(projectRoot: string): string {
  return join(getProjectStateDir(projectRoot), PROJECT_PI_RECEIPT_FILE_NAME);
}

/** Error text when `scope` cannot run for `harness`, otherwise undefined. */
export function getScopeError(
  harness: ScopedHarnessId,
  scope: InstallScope | undefined,
): string | undefined {
  if (scope !== 'project') return undefined;
  if (harness === 'codex') return CODEX_GLOBAL_ONLY_MESSAGE;
  if (!PROJECT_SCOPE_SUPPORT[harness]) {
    return `Project scope is not yet supported for ${harness}; use --scope=user.`;
  }
  return undefined;
}
