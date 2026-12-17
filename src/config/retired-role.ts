export const RETIRED_RESEARCH_ROLE = 'librarian';
export const RETIRED_RESEARCH_ROLE_WARNING =
  'Ignored retired role librarian: librarian was merged into explorer.';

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
