import { homedir } from 'node:os';
import { join } from 'node:path';
import { SHARED_SUBAGENT_NAMES } from '../config/role-names';

export type CodexInstallScope = 'project' | 'user';
export const CODEX_ROLE_NAMES = SHARED_SUBAGENT_NAMES;
// @migration-sunset 2027-03-17 codex-roles
// Cleanup is a closed historical allowlist, never expanded by a future roster.
const LEGACY_ROLE_NAMES = [
  'oracle',
  'worker',
  'librarian',
  'explorer',
  'designer',
  'quick',
  'deep',
] as const;
export type CodexRoleName = (typeof LEGACY_ROLE_NAMES)[number];

export interface CodexTargetResolverOptions {
  scope: CodexInstallScope;
  projectRoot: string;
  homeDir?: string;
  codexHome?: string;
}

export interface CodexResolvedTargets {
  scope: CodexInstallScope;
  codexHome: string;
  configPath: string;
  rootInstructionsPath: string;
  roleAgentPaths: { role: CodexRoleName; path: string }[];
  managedModelsPath: string;
  skillsDir: string;
  packageRoot: string;
}

export function getCodexHome(
  options: { homeDir?: string; codexHome?: string } = {},
): string {
  const explicit = options.codexHome ?? process.env.CODEX_HOME?.trim();
  return explicit || join(options.homeDir ?? homedir(), '.codex');
}

export function resolveCodexTargets(
  options: CodexTargetResolverOptions,
): CodexResolvedTargets {
  const codexHome = getCodexHome(options);
  const agentsDir =
    options.scope === 'project'
      ? join(options.projectRoot, '.codex', 'agents')
      : join(codexHome, 'agents');

  return {
    scope: options.scope,
    codexHome,
    configPath: join(codexHome, 'config.toml'),
    rootInstructionsPath: join(codexHome, 'AGENTS.md'),
    roleAgentPaths: LEGACY_ROLE_NAMES.map((role) => ({
      role,
      path: join(agentsDir, `thoth-agents-${role}.toml`),
    })),
    managedModelsPath: join(
      codexHome,
      'agents',
      '.thoth-agents-managed-models.json',
    ),
    skillsDir:
      options.scope === 'project'
        ? join(options.projectRoot, '.agents', 'skills')
        : join(options.homeDir ?? homedir(), '.agents', 'skills'),
    packageRoot: join(options.projectRoot, '.codex-plugin'),
  };
}
