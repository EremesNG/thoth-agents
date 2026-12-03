import {
  formatRetiredResearchMigration,
  RETIRED_RESEARCH_ROLE,
} from '../../config/retired-role.js';
import type { ActionOverride } from './types.js';
import {
  isJsonObject,
  parseActionOverrides,
  parseToolsRoles,
} from './validation.js';
import { actionPatternsOverlap, sameActionPattern } from './wildcard.js';

/** Plan only after both scopes' active rules have been read and validated. */
export function planToolsMigration(
  file: string,
  value: unknown,
  explorer: readonly ActionOverride[],
  restrictions: readonly ActionOverride[],
): { value: unknown; warning: string } | undefined {
  const roles = parseToolsRoles(value);
  if (!Object.hasOwn(roles, RETIRED_RESEARCH_ROLE)) return;
  const librarian = roles[RETIRED_RESEARCH_ROLE];
  if (!isJsonObject(librarian) || !Array.isArray(librarian.overrides))
    throw new Error('Invalid librarian overrides: expected an overrides array');
  const rawRules = librarian.overrides;
  const grants: unknown[] = [];
  const added: string[] = [];
  const blocked: string[] = [];
  const unmigrated: string[] = [];
  for (const [index, { action, effect }] of parseActionOverrides(
    rawRules,
  ).entries()) {
    if (effect !== 'allow') unmigrated.push(`${effect} ${action}`);
    else if (
      restrictions.some((rule) => actionPatternsOverlap(action, rule.action))
    )
      blocked.push(action);
    else if (!explorer.some((rule) => sameActionPattern(action, rule.action))) {
      grants.push(rawRules[index]);
      added.push(action);
    }
  }
  if (grants.length) {
    const own = roles.explorer;
    if (isJsonObject(own) && Array.isArray(own.overrides))
      own.overrides = [...grants, ...own.overrides];
    else roles.explorer = { overrides: grants };
  }
  delete roles[RETIRED_RESEARCH_ROLE];
  return {
    value,
    warning: formatRetiredResearchMigration({
      path: file,
      added,
      blocked,
      restrictions: unmigrated,
    }),
  };
}
