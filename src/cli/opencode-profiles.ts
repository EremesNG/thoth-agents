import { previousOpenAIPresets } from '../config/constants';
import { configRetiredRoles, retiredRoleWarning } from '../config/retired-role';
import {
  DEFAULT_PROFILE,
  type EffectiveRoster,
  ModelProfileStore,
  type NamedModelProfile,
  PROFILE_ROLES,
  parseRoleProfile,
  resolveModelPair,
  resolveRoleProfile,
} from '../opencode/profiles';
import { getConfigDir, type OpenCodePathScope } from './paths';
import { MODEL_MAPPINGS } from './providers';

/**
 * User scope edits global installation state, not a project's pin or shadow.
 * Project scope is rooted at the install's project root, so its profiles and
 * pin live under `<root>/.opencode/thoth/profiles.json`.
 */
export function openCodeProfileStore(
  roster?: EffectiveRoster,
  target: OpenCodePathScope = {},
): ModelProfileStore {
  return new ModelProfileStore({
    cwd:
      target.scope === 'project' && target.projectRoot
        ? target.projectRoot
        : process.cwd(),
    configDir: getConfigDir(),
    roster,
    warn: (message) => console.warn(`[thoth-agents] ${message}`),
  });
}

export function activeOpenCodeProfile(target: OpenCodePathScope = {}): {
  name?: string;
  profile?: NamedModelProfile;
} {
  const store = openCodeProfileStore(undefined, target);
  if (target.scope === 'project') {
    const { name, profile } = store.resolve();
    return { name, profile };
  }
  const document = store.read('global');
  const name = document.active;
  return {
    name,
    profile:
      name === DEFAULT_PROFILE
        ? store.defaultProfile()
        : name
          ? document.profiles[name]
          : undefined,
  };
}

/** Configured pairs first, then the shipped defaults. */
function configuredRoster(configured: EffectiveRoster): EffectiveRoster {
  return Object.fromEntries(
    PROFILE_ROLES.map((role) => [
      role,
      resolveModelPair(
        usableOverride(configured[role]),
        MODEL_MAPPINGS.openai[role],
      ),
    ]),
  );
}

/** Raw config may hold values that the runtime loader ignores. */
function usableOverride(
  value: EffectiveRoster[keyof EffectiveRoster],
): typeof value {
  const { model, variant } = value || {};
  const valid =
    (model === undefined ||
      typeof model === 'string' ||
      Array.isArray(model)) &&
    (variant === undefined || typeof variant === 'string');
  return valid ? value : undefined;
}

export function effectiveOpenCodeProfile(
  config: Record<string, unknown> | null,
  target: OpenCodePathScope = {},
): NamedModelProfile {
  for (const role of configRetiredRoles(config)) {
    console.warn(
      `[thoth-agents] ${retiredRoleWarning(role)} (thoth-agents.json configuration)`,
    );
  }
  const roster = configuredRoster((config?.agents ?? {}) as EffectiveRoster);
  const selected = activeOpenCodeProfile(target).profile ?? { agents: {} };
  return {
    agents: Object.fromEntries(
      PROFILE_ROLES.map((role) => [
        role,
        resolveRoleProfile(role, selected, roster),
      ]),
    ),
  };
}

/** Complete the managed profiles without hiding the operator's own choices. */
export function syncOpenCodeProfile(
  reset = false,
  target: OpenCodePathScope = {},
  configured: EffectiveRoster = {},
): void {
  const store = openCodeProfileStore(undefined, target);
  const scope = target.scope === 'project' ? 'project' : 'global';
  const document = store.read(scope);
  const roster = configuredRoster(configured);
  const names = ['openai'];
  if (document.active === 'agents' && document.profiles.agents)
    names.push('agents');
  for (const name of names) {
    const previous = document.profiles[name]?.agents ?? {};
    const inactive = store.inactiveRoles(scope, name);
    const agents = Object.fromEntries(
      PROFILE_ROLES.flatMap((role) => {
        const current = previous[role];
        const advance = previousOpenAIPresets(role).some(
          ({ model, effort }) =>
            current?.model === `openai/${model}` && current.variant === effort,
        );
        if ((reset && name === 'openai') || advance)
          return [[role, MODEL_MAPPINGS.openai[role]]];
        // Completing an invalid stored value would erase it.
        if (inactive.includes(role)) return [];
        const complete = resolveRoleProfile(role, { agents: previous }, roster);
        // A config may name a model without its provider; a profile cannot.
        // Leave the role inherited instead of replacing the operator's choice.
        if (!isRoleProfile(complete)) return current ? [[role, current]] : [];
        return [[role, complete]];
      }),
    );
    store.save(scope, name, { agents });
  }
  if (
    !document.active ||
    !store.lookup(document.active, scope === 'global' ? scope : undefined)
  )
    store.setActive(scope, 'openai');
}

function isRoleProfile(value: unknown): boolean {
  try {
    parseRoleProfile(value);
    return true;
  } catch {
    return false;
  }
}

// @migration-sunset 2027-03-17 opencode-presets
export function withoutLegacyPresets(
  config: Record<string, unknown>,
): Record<string, unknown> {
  const { preset: _preset, presets: _presets, ...rest } = config;
  return rest;
}
