export const PI_RETIRED_MIGRATION_SKIPPED =
  'Skipped retired Pi specialist migration';

// The ownership marker alone cannot distinguish a published definition
// from an operator edit. Only exact bytes from these releases qualify.
const RETIRED_DIGESTS = new Map([
  // v0.18.0
  [
    'thoth-librarian',
    '4fb255ec6310a63fa28529c0af5f1ba6a3c0a40f29ba2cddbdaeda90efb2d76c',
  ],
  // v0.21.0
  [
    'thoth-explorer',
    '94b26f2114948978516a0f7e7807ad79012d0b6e14fda9ccfbf03ead32924ec2',
  ],
  [
    'thoth-designer',
    'f21ed98b330491da96e54096d1227202727e662d6ba4982ddaa236f672b02834',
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
