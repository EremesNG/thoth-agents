import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  getNpxCommand,
  type NpxCommand,
  type NpxCommandOptions,
} from './npx-command';

export type SkillInstallHarness = 'opencode' | 'codex' | 'claude' | 'pi';

/** An external skill required by every supported thoth-agents harness. */
export interface RequiredSkill {
  name: string;
  repo: string;
  skillName: string;
  description: string;
}

export type RequiredSkillInstallStatus =
  | 'installed'
  | 'already-installed'
  | 'failed';

export interface RequiredSkillInstallResult {
  skill: RequiredSkill;
  harness: SkillInstallHarness;
  status: RequiredSkillInstallStatus;
  skillPath: string;
  error?: unknown;
}

interface InstallRequiredSkillOptions extends NpxCommandOptions {
  homeDir?: string;
  /** Install into this project root instead of the user's global roots. */
  projectRoot?: string;
}

/** Install command; `cwd` is set only for project-scope installs. */
export type RequiredSkillInstallCommand = NpxCommand & { cwd?: string };

const SKILLS_CLI_AGENT: Record<SkillInstallHarness, string> = {
  opencode: 'opencode',
  codex: 'codex',
  claude: 'claude-code',
  pi: 'pi',
};

const GLOBAL_SKILL_ROOTS: Record<
  SkillInstallHarness,
  readonly (readonly string[])[]
> = {
  opencode: [
    ['.config', 'opencode', 'skills'],
    ['.agents', 'skills'],
  ],
  codex: [['.agents', 'skills']],
  claude: [['.claude', 'skills']],
  pi: [['.pi', 'agent', 'skills']],
};

/** Project root a scoped operation installs skills into; undefined for user scope. */
export function requiredSkillProjectRoot(context: {
  scope?: 'user' | 'project';
  projectRoot?: string;
  cwd: string;
}): string | undefined {
  return context.scope === 'project'
    ? (context.projectRoot ?? context.cwd)
    : undefined;
}

/** Project destinations written by `skills add` without `--global`. */
const PROJECT_SKILL_ROOTS: Record<SkillInstallHarness, readonly string[]> = {
  opencode: ['.agents', 'skills'],
  codex: ['.agents', 'skills'],
  claude: ['.claude', 'skills'],
  pi: ['.agents', 'skills'],
};

export const REQUIRED_SKILLS: readonly RequiredSkill[] = [
  {
    name: 'simplify',
    repo: 'https://github.com/EremesNG/skills',
    skillName: 'simplify',
    description: 'YAGNI code simplification expert',
  },
  {
    name: 'tdd',
    repo: 'https://github.com/mattpocock/skills',
    skillName: 'tdd',
    description: 'Test-driven development workflow',
  },
  {
    name: 'progressive-context-router',
    repo: 'https://github.com/EremesNG/skills',
    skillName: 'progressive-context-router',
    description: 'Repository instruction and on-demand context routing',
  },
  {
    name: 'grill-me',
    repo: 'https://github.com/EremesNG/skills',
    skillName: 'grill-me',
    description: 'Relentless interview/grilling of plans and decisions',
  },
];

export function getRequiredSkillPaths(
  skill: RequiredSkill,
  harness: SkillInstallHarness,
  homeDir?: string,
  projectRoot?: string,
): string[] {
  const roots = projectRoot
    ? [PROJECT_SKILL_ROOTS[harness]]
    : GLOBAL_SKILL_ROOTS[harness];
  const base = projectRoot ?? homeDir ?? homedir();
  return roots.map((root) => join(base, ...root, skill.skillName, 'SKILL.md'));
}

export function getRequiredSkillPath(
  skill: RequiredSkill,
  harness: SkillInstallHarness,
  homeDir?: string,
  projectRoot?: string,
): string {
  const [primaryPath] = getRequiredSkillPaths(
    skill,
    harness,
    homeDir,
    projectRoot,
  );
  if (!primaryPath) {
    throw new Error(`No skill root is configured for ${harness}.`);
  }
  return primaryPath;
}

export function getInstalledRequiredSkillPath(
  skill: RequiredSkill,
  harness: SkillInstallHarness,
  homeDir?: string,
  projectRoot?: string,
): string | undefined {
  return getRequiredSkillPaths(skill, harness, homeDir, projectRoot).find(
    (path) => existsSync(path),
  );
}

export function isRequiredSkillInstalled(
  skill: RequiredSkill,
  harness: SkillInstallHarness,
  options: InstallRequiredSkillOptions = {},
): boolean {
  return Boolean(
    getInstalledRequiredSkillPath(
      skill,
      harness,
      options.homeDir,
      options.projectRoot,
    ),
  );
}

export function getRequiredSkillInstallCommand(
  skill: RequiredSkill,
  harness: SkillInstallHarness,
  options: NpxCommandOptions & { projectRoot?: string } = {},
): RequiredSkillInstallCommand {
  const { projectRoot, ...npxOptions } = options;
  const command = getNpxCommand(
    [
      '--yes',
      'skills',
      'add',
      skill.repo,
      '--skill',
      skill.skillName,
      ...(projectRoot ? [] : ['--global']),
      '--agent',
      SKILLS_CLI_AGENT[harness],
      '--yes',
      ...(harness === 'pi' ? ['--copy'] : []),
    ],
    npxOptions,
  );
  return projectRoot ? { ...command, cwd: projectRoot } : command;
}

/** Install one mandatory skill into the harness's global (or project) skill root. */
export function installRequiredSkill(
  skill: RequiredSkill,
  harness: SkillInstallHarness,
  options: InstallRequiredSkillOptions = {},
): RequiredSkillInstallResult {
  const { homeDir, projectRoot } = options;
  const skillPath = getRequiredSkillPath(skill, harness, homeDir, projectRoot);
  const installedPath = getInstalledRequiredSkillPath(
    skill,
    harness,
    homeDir,
    projectRoot,
  );
  if (installedPath) {
    return {
      skill,
      harness,
      status: 'already-installed',
      skillPath: installedPath,
    };
  }

  const { command, args, cwd } = getRequiredSkillInstallCommand(
    skill,
    harness,
    options,
  );
  try {
    const result = spawnSync(command, args, {
      windowsHide: true,
      stdio: 'inherit',
      ...(cwd ? { cwd } : {}),
    });
    if (result.status === 0) {
      return {
        skill,
        harness,
        status: 'installed',
        skillPath:
          getInstalledRequiredSkillPath(skill, harness, homeDir, projectRoot) ??
          skillPath,
      };
    }
    const recoveredPath = getInstalledRequiredSkillPath(
      skill,
      harness,
      homeDir,
      projectRoot,
    );
    if (recoveredPath) {
      return {
        skill,
        harness,
        status: 'already-installed',
        skillPath: recoveredPath,
      };
    }
    return { skill, harness, status: 'failed', skillPath, error: result.error };
  } catch (error) {
    return { skill, harness, status: 'failed', skillPath, error };
  }
}

export function installRequiredSkills(
  harness: SkillInstallHarness,
  options: InstallRequiredSkillOptions = {},
): RequiredSkillInstallResult[] {
  return REQUIRED_SKILLS.map((skill) =>
    installRequiredSkill(skill, harness, options),
  );
}
