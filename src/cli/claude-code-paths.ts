import { homedir } from 'node:os';
import { join } from 'node:path';

/** Native Claude Code writes user settings in this directory. */
export function getClaudeUserSettingsDir(
  homeDir = homedir(),
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  return env.CLAUDE_CONFIG_DIR || join(homeDir, '.claude');
}

export type ClaudeCodeInstallScope = 'project' | 'user';

export type ClaudeCodeRoleName = 'explorer' | 'oracle' | 'designer' | 'worker';

export const CLAUDE_CODE_ROLE_NAMES = [
  'explorer',
  'oracle',
  'designer',
  'worker',
] as const satisfies readonly ClaudeCodeRoleName[];
