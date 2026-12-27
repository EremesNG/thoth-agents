import {
  isRetiredRole,
  retiredRoleWarning,
} from '../../config/retired-role.js';
import {
  type ActionOverride,
  SPECIALIST_ROLES,
  type SpecialistRole,
  type ToolsDocument,
} from './types.js';

export function isJsonObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function parseActionOverrides(value: unknown): ActionOverride[] {
  if (!Array.isArray(value)) throw new Error('Expected an overrides array');
  return value.map((entry) => {
    if (
      !isJsonObject(entry) ||
      typeof entry.action !== 'string' ||
      !entry.action.trim()
    )
      throw new Error('Action must be a non-empty pattern');
    if (
      entry.effect !== 'allow' &&
      entry.effect !== 'ask' &&
      entry.effect !== 'deny'
    )
      throw new Error('Effect must be allow, ask or deny');
    return { action: entry.action.trim(), effect: entry.effect };
  });
}

export function validateSpecialistRole(role: string): SpecialistRole {
  const canonical = SPECIALIST_ROLES.find((name) => name === role);
  if (!canonical) throw new Error(`Unknown specialist role: ${role}`);
  return canonical;
}

export function parseToolsRoles(value: unknown) {
  if (!isJsonObject(value) || value.version !== 1 || !isJsonObject(value.roles))
    throw new Error('Expected version 1 and a roles object');
  return value.roles;
}

/** Never discard other roles' denials because of a formerly ignored Designer entry. */
export function parseToolsDocument(
  value: unknown,
  warnings: string[] = [],
): ToolsDocument {
  const roles: ToolsDocument['roles'] = {};
  for (const [role, entry] of Object.entries(parseToolsRoles(value))) {
    const canonical = SPECIALIST_ROLES.find((name) => name === role);
    if (!canonical) {
      warnings.push(
        isRetiredRole(role)
          ? retiredRoleWarning(role)
          : `Unknown specialist role ignored: ${role}`,
      );
      continue;
    }
    try {
      if (!isJsonObject(entry))
        throw new Error(`Invalid overrides for ${role}`);
      roles[canonical] = { overrides: parseActionOverrides(entry.overrides) };
    } catch (error) {
      if (canonical !== 'designer') throw error;
      warnings.push(`Ignored invalid designer overrides: ${String(error)}`);
    }
  }
  return { version: 1, roles };
}
