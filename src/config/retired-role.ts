export const RETIRED_RESEARCH_ROLE = 'librarian';
export const RETIRED_RESEARCH_ROLE_WARNING =
  'Ignored retired role librarian: librarian was merged into explorer.';

export const RETIRED_RESEARCH_MIGRATION_WARNING =
  'Migrated retired role librarian into explorer';

export function formatRetiredResearchMigration({
  path,
  added,
  blocked,
  restrictions,
}: {
  path: string;
  added: readonly string[];
  blocked: readonly string[];
  restrictions: readonly string[];
}): string {
  const list = (items: readonly string[]) => items.join(', ') || 'none';
  return `${RETIRED_RESEARCH_MIGRATION_WARNING} (${path}): added tools: ${list(added)}; blocked grants: ${list(blocked)}; unmigrated restrictions: ${list(restrictions)}. Librarian was merged into explorer; other librarian settings were not migrated.`;
}

export function hasRetiredResearchRole(
  value: unknown,
): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === 'object' &&
    Object.hasOwn(value, RETIRED_RESEARCH_ROLE)
  );
}

export function omitRetiredResearchRole(value: unknown): unknown {
  if (!hasRetiredResearchRole(value)) return value;
  const { [RETIRED_RESEARCH_ROLE]: _, ...active } = value;
  return active;
}

export function configHasRetiredResearchRole(
  config: Record<string, unknown> | null | undefined,
): boolean {
  const fallback = config?.fallback;
  return [
    config?.agents,
    config?.manualPlan,
    fallback && typeof fallback === 'object' && 'chains' in fallback
      ? fallback.chains
      : undefined,
  ].some(hasRetiredResearchRole);
}
