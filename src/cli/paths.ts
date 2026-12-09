import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { InstallScope } from './install-scope';

function getDefaultOpenCodeConfigDir(homeDir: string): string {
  const userConfigDir = process.env.XDG_CONFIG_HOME
    ? process.env.XDG_CONFIG_HOME
    : join(homeDir, '.config');

  return join(userConfigDir, 'opencode');
}

function getCustomOpenCodeConfigDir(): string | undefined {
  const configDir = process.env.OPENCODE_CONFIG_DIR?.trim();
  return configDir || undefined;
}

/**
 * Get the OpenCode plugin config directory.
 *
 * Resolution order:
 * 1. OPENCODE_CONFIG_DIR (custom OpenCode directory)
 * 2. XDG_CONFIG_HOME/opencode
 * 3. ~/.config/opencode
 */
export function getConfigDir(homeDir = homedir()): string {
  const customConfigDir = getCustomOpenCodeConfigDir();
  if (customConfigDir) {
    return customConfigDir;
  }

  return getDefaultOpenCodeConfigDir(homeDir);
}

/**
 * Selects where OpenCode state lives. Omitted (or `user`) means the global
 * OpenCode config directory; `project` resolves everything under `projectRoot`.
 */
export interface OpenCodePathScope {
  scope?: InstallScope;
  projectRoot?: string;
}

function projectRootOf(target: OpenCodePathScope): string | undefined {
  if (target.scope !== 'project') return undefined;
  if (!target.projectRoot) {
    throw new Error('Project-scope OpenCode paths require a project root.');
  }
  return target.projectRoot;
}

/** Directory holding the lite config, profiles and managed-model state. */
function getStateDir(target: OpenCodePathScope): string {
  const root = projectRootOf(target);
  return root ? join(root, '.opencode') : getConfigDir();
}

/** Directory holding OpenCode's own `opencode.json(c)`. */
function getMainConfigDir(target: OpenCodePathScope): string {
  return projectRootOf(target) ?? getConfigDir();
}

export function getOpenCodeConfigPaths(
  target: OpenCodePathScope = {},
): string[] {
  const configDir = getMainConfigDir(target);
  return [join(configDir, 'opencode.json'), join(configDir, 'opencode.jsonc')];
}

export function getConfigJson(target: OpenCodePathScope = {}): string {
  return getOpenCodeConfigPaths(target)[0];
}

export function getConfigJsonc(target: OpenCodePathScope = {}): string {
  return getOpenCodeConfigPaths(target)[1];
}

export function getLiteConfig(target: OpenCodePathScope = {}): string {
  return join(getStateDir(target), 'thoth-agents.json');
}

export function getLiteConfigJsonc(target: OpenCodePathScope = {}): string {
  return join(getStateDir(target), 'thoth-agents.jsonc');
}

export function getOpenCodeManagedModelStatePath(
  target: OpenCodePathScope = {},
): string {
  return join(getStateDir(target), '.thoth-agents-managed-models.json');
}

/** User scope prefers `.json`; project scope prefers `.jsonc`, like the runtime loader. */
function firstExisting(
  json: string,
  jsonc: string,
  target: OpenCodePathScope,
): string {
  const [first, second] =
    target.scope === 'project' ? [jsonc, json] : [json, jsonc];
  if (existsSync(first)) return first;
  if (existsSync(second)) return second;
  return json;
}

export function getExistingLiteConfigPath(
  target: OpenCodePathScope = {},
): string {
  return firstExisting(
    getLiteConfig(target),
    getLiteConfigJsonc(target),
    target,
  );
}

export function getExistingConfigPath(target: OpenCodePathScope = {}): string {
  return firstExisting(getConfigJson(target), getConfigJsonc(target), target);
}

export function ensureConfigDir(target: OpenCodePathScope = {}): void {
  mkdirSync(getStateDir(target), { recursive: true });
}

/**
 * Ensure the directory for OpenCode's main config file exists.
 */
export function ensureOpenCodeConfigDir(target: OpenCodePathScope = {}): void {
  mkdirSync(getMainConfigDir(target), { recursive: true });
}
