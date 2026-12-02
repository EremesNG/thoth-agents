export type ClaudeCodeInstallScope = 'project' | 'user';

export type ClaudeCodeRoleName = 'explorer' | 'oracle' | 'designer' | 'worker';

export const CLAUDE_CODE_ROLE_NAMES = [
  'explorer',
  'oracle',
  'designer',
  'worker',
] as const satisfies readonly ClaudeCodeRoleName[];
