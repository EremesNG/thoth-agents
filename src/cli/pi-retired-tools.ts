// @migration-sunset 2027-03-17 pi-retired-defs
export const PI_RETIRED_MIGRATION_SKIPPED =
  'Skipped retired Pi specialist migration';

// The ownership marker alone cannot distinguish a published definition
// from an operator edit. These digests identify unmodified files.
const RETIRED_DIGESTS = new Map([
  // v0.18.0
  [
    'thoth-librarian',
    '4fb255ec6310a63fa28529c0af5f1ba6a3c0a40f29ba2cddbdaeda90efb2d76c',
  ],
]);

export function retiredPiSpecialistName(
  value: string | undefined,
): string | undefined {
  if (!value) return;
  const name = value.trim().toLowerCase();
  return RETIRED_DIGESTS.has(name) ? name : undefined;
}
// Match native filename identity as well as numbered and editor backups.
export function retiredDefinition(filename: string) {
  const match = /^(.*)\.md(\.bak(?:\.\d+|-[\w-]+)?)?$/.exec(filename);
  const name = retiredPiSpecialistName(match?.[1]);
  if (!name) return;
  return { name, live: !match?.[2], shippedDigest: RETIRED_DIGESTS.get(name) };
}
