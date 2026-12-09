import { lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from 'node:path';
import { getClaudeUserSettingsDir } from './claude-code-paths';
import { getConfigDir, getDefaultOpenCodeConfigDir } from './paths';
import { resolvePiPaths } from './pi-paths';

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

const USER_STATE_DIR_NAME = 'thoth-agents';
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
  claude: true,
  opencode: true,
  pi: true,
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

/** Project paths a CLI apply can write, including native installers and sidecars. */
export function getProjectApplyDestinations(
  harness: Exclude<ScopedHarnessId, 'codex'>,
  action: 'install' | 'update' | 'sync' | 'model-config' = 'install',
): string[] {
  if (harness === 'pi' && (action === 'sync' || action === 'model-config')) {
    const agents = join('.pi', 'agents');
    return action === 'sync' ? [agents, '.mcp.json'] : [agents];
  }
  const destinations =
    harness === 'claude'
      ? ['.claude']
      : harness === 'pi'
        ? ['.pi']
        : ['.opencode'];
  if (action === 'model-config') return destinations;
  if (harness === 'opencode') {
    for (const name of ['opencode.json', 'opencode.jsonc']) {
      destinations.push(name, `${name}.tmp`, `${name}.bak`);
    }
  }
  if (harness === 'pi') destinations.push('.mcp.json');
  destinations.push(join('.agents', 'skills'), 'skills-lock.json');
  if (action !== 'sync')
    destinations.push(PROJECT_STATE_DIR_NAME, '.thoth-mem');
  return destinations;
}

interface UserInstallStatePathOptions {
  configRoot?: string;
  env?: Readonly<Record<string, string | undefined>>;
  homeDir?: string;
}

export function getUserInstallLedgerPath(
  options: UserInstallStatePathOptions,
): string {
  const env = options.env ?? process.env;
  const configuredRoot = env.XDG_CONFIG_HOME?.trim();
  const homeDir = options.homeDir ?? env.HOME ?? env.USERPROFILE ?? homedir();
  const configRoot =
    options.configRoot ?? (configuredRoot || join(homeDir, '.config'));
  return join(configRoot, USER_STATE_DIR_NAME, PROJECT_LEDGER_FILE_NAME);
}

export function getUserPiPackageReceiptPath(
  options: UserInstallStatePathOptions,
): string {
  const env = options.env ?? process.env;
  const configRoot =
    options.configRoot ??
    env.XDG_CONFIG_HOME?.trim() ??
    join(options.homeDir ?? homedir(), '.config');
  return join(configRoot, USER_STATE_DIR_NAME, PROJECT_PI_RECEIPT_FILE_NAME);
}

function protectedGlobalDirs(options: UserInstallStatePathOptions): string[] {
  const env = options.env ?? process.env;
  // Native homedir() and HOME can disagree, especially on Windows. Run the
  // writer resolvers for each home source without changing their usual defaults.
  const homes = new Set([
    homedir(),
    env.HOME,
    env.USERPROFILE,
    options.homeDir,
  ]);
  const directories = [];
  for (const homeDir of homes) {
    if (homeDir === undefined) continue;
    const paths = resolvePiPaths({ env, homeDir });
    const stateOptions = { env, homeDir, configRoot: options.configRoot };
    directories.push(
      getConfigDir(homeDir, env),
      getDefaultOpenCodeConfigDir(homeDir, env),
      paths.piRoot,
      paths.defaultPiRoot,
      dirname(paths.mcpConfigPath),
      getClaudeUserSettingsDir(homeDir, env),
      getClaudeUserSettingsDir(homeDir, {}),
      dirname(getUserInstallLedgerPath(stateOptions)),
      dirname(getUserPiPackageReceiptPath(stateOptions)),
    );
  }
  return directories;
}

/** Resolve an existing path, or resolve its nearest existing ancestor first. */
function resolveWithMissingSuffix(path: string): string {
  const parent = dirname(path);
  if (parent === path || lstatSync(path, { throwIfNoEntry: false })) {
    return realpathSync.native(path);
  }
  return join(resolveWithMissingSuffix(parent), basename(path));
}

function isWithin(root: string, path: string): boolean {
  const suffix = relative(root, path);
  return (
    suffix !== '..' && !suffix.startsWith(`..${sep}`) && !isAbsolute(suffix)
  );
}

/** Read-only preflight; a directory destination includes its existing subtree. */
export function assertProjectContainment(
  projectRoot: string,
  destinations: readonly string[],
  options: UserInstallStatePathOptions = {},
): void {
  try {
    const root = resolve(projectRoot);
    const physicalRoot = realpathSync.native(root);
    if (!statSync(physicalRoot).isDirectory()) {
      throw new Error(`Project root is not a directory: ${root}`);
    }
    // Native commands inherit process.env even when a plan supplies a separate environment.
    const protectedDirs = new Set(
      [...protectedGlobalDirs(options), ...protectedGlobalDirs({})].map(
        (path) => resolve(path),
      ),
    );
    for (const path of protectedDirs) {
      const physicalPath = resolveWithMissingSuffix(path);
      if (
        isWithin(root, path) ||
        isWithin(path, root) ||
        isWithin(physicalRoot, physicalPath) ||
        isWithin(physicalPath, physicalRoot)
      ) {
        throw new Error(
          `Project root ${root} overlaps protected global directory ${path}.`,
        );
      }
    }

    const visited = new Set<string>();
    function check(path: string, subtree: boolean): boolean {
      const entry = lstatSync(path, { throwIfNoEntry: false });
      if (!entry) return false;
      const physicalPath = realpathSync.native(path);
      if (!isWithin(physicalRoot, physicalPath)) {
        throw new Error(
          `Destination ${path} resolves outside the project root ${physicalRoot}: ${physicalPath}`,
        );
      }
      if (
        subtree &&
        !visited.has(physicalPath) &&
        (entry.isDirectory() ||
          (entry.isSymbolicLink() && statSync(physicalPath).isDirectory()))
      ) {
        visited.add(physicalPath);
        for (const child of readdirSync(physicalPath))
          check(join(physicalPath, child), true);
      }
      return true;
    }

    for (const destination of destinations) {
      const path = resolve(root, destination);
      const suffix = relative(root, path);
      if (!suffix || !isWithin(root, path)) {
        throw new Error(
          `Destination ${destination} is outside the project root ${root}.`,
        );
      }
      const parts = suffix.split(sep);
      let component = root;
      for (const [index, part] of parts.entries()) {
        component = join(component, part);
        // A missing entry cannot hide another component; its parent has been checked.
        if (!check(component, index === parts.length - 1)) break;
      }
    }
  } catch (error) {
    throw new Error(
      `Cannot verify project containment: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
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
