// @migration-sunset 2027-03-17 retired-roles
export const RETIRED_RESEARCH_ROLE = 'librarian';
export const RETIRED_ROLES = [
  RETIRED_RESEARCH_ROLE,
  'explorer',
  'designer',
] as const;
export type RetiredRole = (typeof RETIRED_ROLES)[number];
/** Pi still ships the read-only Explorer; only these Pi roles are retired. */
export const PI_RETIRED_ROLES = RETIRED_ROLES.filter(
  (role): role is Exclude<RetiredRole, 'explorer'> => role !== 'explorer',
);
export const RETIRED_ROLE_WARNING_PREFIX = 'Ignored retired role ';

export function isRetiredRole(role: string): role is RetiredRole {
  return RETIRED_ROLES.some((candidate) => role === candidate);
}

export function retiredRoleWarning(role: RetiredRole): string {
  return `${RETIRED_ROLE_WARNING_PREFIX}${role}: settings are inactive and not transferred.`;
}

export function retiredRolesIn(value: unknown): RetiredRole[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  return RETIRED_ROLES.filter((role) => Object.hasOwn(value, role));
}

export function omitRetiredRoles(value: unknown): unknown {
  if (!retiredRolesIn(value).length) return value;
  return Object.fromEntries(
    Object.entries(value as object).filter(([role]) => !isRetiredRole(role)),
  );
}

export function configRetiredRoles(
  config: Record<string, unknown> | null | undefined,
): RetiredRole[] {
  const fallback = config?.fallback;
  return [
    ...new Set(
      [
        config?.agents,
        config?.manualPlan,
        fallback && typeof fallback === 'object' && 'chains' in fallback
          ? fallback.chains
          : undefined,
      ].flatMap(retiredRolesIn),
    ),
  ];
}
