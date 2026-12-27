import { homedir } from 'node:os';
import { join } from 'node:path';
import { SHARED_SUBAGENT_NAMES } from '../config/role-names';

/** Native Claude Code writes user settings in this directory. */
export function getClaudeUserSettingsDir(
  homeDir = homedir(),
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  return env.CLAUDE_CONFIG_DIR || join(homeDir, '.claude');
}

export type ClaudeCodeInstallScope = 'project' | 'user';

export const CLAUDE_CODE_ROLE_NAMES = SHARED_SUBAGENT_NAMES;
export type ClaudeCodeRoleName = (typeof CLAUDE_CODE_ROLE_NAMES)[number];
