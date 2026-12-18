import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseCodexToml } from './codex-config-io';
import { getCodexHome } from './codex-paths';

/** User-created Codex custom agents written by the thoth-codex-agents skill. */
export const THOTH_CODEX_AGENT_NAMES = [
  'thoth-explorer',
  'thoth-worker',
  'thoth-oracle',
] as const;

export interface ThothCodexAgentReport {
  scope: 'global' | 'project';
  name: (typeof THOTH_CODEX_AGENT_NAMES)[number];
  path: string;
  model?: string;
  effort?: string;
  error?: string;
}

/** Read-only: report which thoth-* custom agents exist in each scope. */
export function inspectThothCodexAgents(options: {
  projectRoot: string;
  homeDir?: string;
  codexHome?: string;
}): ThothCodexAgentReport[] {
  const scopes = [
    { scope: 'global' as const, dir: join(getCodexHome(options), 'agents') },
    {
      scope: 'project' as const,
      dir: join(options.projectRoot, '.codex', 'agents'),
    },
  ].filter(
    (entry, index, all) =>
      all.findIndex((other) => resolve(other.dir) === resolve(entry.dir)) ===
      index,
  );
  return scopes.flatMap(({ scope, dir }) =>
    THOTH_CODEX_AGENT_NAMES.flatMap((name): ThothCodexAgentReport[] => {
      const path = join(dir, `${name}.toml`);
      if (!existsSync(path)) return [];
      try {
        const document = parseCodexToml(readFileSync(path, 'utf8'));
        const text = (key: string) =>
          typeof document[key] === 'string' ? document[key] : undefined;
        return [
          {
            scope,
            name,
            path,
            model: text('model'),
            effort: text('model_reasoning_effort'),
          },
        ];
      } catch (error) {
        return [{ scope, name, path, error: String(error) }];
      }
    }),
  );
}
