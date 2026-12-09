import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  isManagedOpenCodePlugin,
  parseConfigFile,
  pluginEntries,
} from '../cli/config-io';

/**
 * A session is project-scoped whenever the project's own `opencode.json(c)`
 * declares the thoth-agents plugin. Detection reads only that file, never a
 * completion ledger, so a half-finished project install still protects the
 * user's global Thoth files.
 */
export function isProjectScopedSession(directory: string): boolean {
  const configPath = ['opencode.jsonc', 'opencode.json']
    .map((name) => join(directory, name))
    .find(existsSync);
  if (!configPath) return false;
  const { config } = parseConfigFile(configPath);
  if (!config) return false;
  return [
    ...pluginEntries(config.plugin),
    ...pluginEntries(config.plugins),
  ].some(isManagedOpenCodePlugin);
}
