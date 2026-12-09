import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  isManagedOpenCodePlugin,
  parseConfigFile,
  pluginEntries,
} from '../cli/config-io';

/**
 * OpenCode collects plugin declarations from both project documents. The
 * declaration, not an install ledger, determines scope. If an existing
 * document cannot be read as config, suppress global writes rather than
 * assuming it contains no declaration.
 */
export function isProjectScopedSession(directory: string): boolean {
  return ['opencode.json', 'opencode.jsonc'].some((name) => {
    const configPath = join(directory, name);
    if (!existsSync(configPath)) return false;
    const { config } = parseConfigFile(configPath);
    return (
      !config ||
      pluginEntries(config.plugin).some(isManagedOpenCodePlugin) ||
      pluginEntries(config.plugins).some(isManagedOpenCodePlugin)
    );
  });
}
