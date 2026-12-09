import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import type { InstallScope } from './install-scope';

export interface PiPathOptions {
  homeDir?: string;
  cwd?: string;
  env?: Readonly<Record<string, string | undefined>>;
  /** Defaults to user. Project scope resolves every managed path under `projectRoot`. */
  scope?: InstallScope;
  /** Absolute project root; defaults to `cwd` in project scope. */
  projectRoot?: string;
}

export interface PiPaths {
  scope: InstallScope;
  /** Present in project scope only. */
  projectRoot?: string;
  homeDir: string;
  piRoot: string;
  defaultPiRoot: string;
  customPiRoot: boolean;
  skillsDestinationCompatible: boolean;
  appendSystemPath: string;
  agentsRoot: string;
  alternateAgentsRoot: string;
  ownedSkillsRoot: string;
  settingsPath: string;
  subagentsConfigPath: string;
  mcpConfigPath: string;
  projectAgentRoots: string[];
  projectMcpPaths: string[];
}

/**
 * Project scope: every managed Pi surface lives under the project root, and
 * the research MCP entries use the adapter's shared project file `.mcp.json`
 * (the project counterpart of `~/.config/mcp/mcp.json`). Nothing resolves to
 * the user's Pi agent dir, XDG config or home.
 */
function resolveProjectPiPaths(
  homeDir: string,
  options: PiPathOptions,
): PiPaths {
  const projectRoot = resolve(
    options.projectRoot ?? options.cwd ?? process.cwd(),
  );
  const piRoot = join(projectRoot, '.pi');
  return {
    scope: 'project',
    projectRoot,
    homeDir,
    piRoot,
    defaultPiRoot: piRoot,
    customPiRoot: false,
    skillsDestinationCompatible: true,
    appendSystemPath: join(piRoot, 'APPEND_SYSTEM.md'),
    agentsRoot: join(piRoot, 'agents'),
    alternateAgentsRoot: join(piRoot, 'subagents'),
    ownedSkillsRoot: join(piRoot, 'skills'),
    settingsPath: join(piRoot, 'settings.json'),
    subagentsConfigPath: join(piRoot, 'subagents.json'),
    mcpConfigPath: join(projectRoot, '.mcp.json'),
    // The target roots are the project roots; there is no shadowed global state.
    projectAgentRoots: [],
    projectMcpPaths: [],
  };
}

export function resolvePiPaths(options: PiPathOptions = {}): PiPaths {
  const env = options.env ?? process.env;
  const homeDir = resolve(
    options.homeDir ?? env.HOME ?? env.USERPROFILE ?? homedir(),
  );
  const defaultPiRoot = join(homeDir, '.pi', 'agent');
  const configured = env.PI_CODING_AGENT_DIR?.trim();
  const piRoot = configured ? resolve(configured) : defaultPiRoot;
  const cwd = resolve(options.cwd ?? process.cwd());
  if (options.scope === 'project')
    return resolveProjectPiPaths(homeDir, options);
  const configRoot = env.XDG_CONFIG_HOME?.trim()
    ? resolve(env.XDG_CONFIG_HOME)
    : join(homeDir, '.config');
  return {
    scope: 'user',
    homeDir,
    piRoot,
    defaultPiRoot,
    customPiRoot: piRoot !== defaultPiRoot,
    skillsDestinationCompatible: piRoot === defaultPiRoot,
    appendSystemPath: join(piRoot, 'APPEND_SYSTEM.md'),
    agentsRoot: join(piRoot, 'agents'),
    alternateAgentsRoot: join(piRoot, 'subagents'),
    ownedSkillsRoot: join(piRoot, 'skills'),
    settingsPath: join(piRoot, 'settings.json'),
    subagentsConfigPath: join(piRoot, 'subagents.json'),
    mcpConfigPath: join(configRoot, 'mcp', 'mcp.json'),
    projectAgentRoots: [
      join(cwd, '.pi', 'agents'),
      join(cwd, '.pi', 'subagents'),
    ],
    projectMcpPaths: [join(cwd, '.mcp.json'), join(cwd, '.pi', 'mcp.json')],
  };
}
