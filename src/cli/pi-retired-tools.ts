import { createHash } from 'node:crypto';

export const PI_WORKER_MIGRATION_LOCK = '.thoth-worker-tools.lock';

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

// v0.21.0 prompt bodies, excluding frontmatter and its closing delimiter.
// Operators configure tools and model preferences in the mutable header.
const WORKER_SOURCES = new Map<string, string[]>([
  [
    'thoth-explorer',
    [
      '37ccfac67974f7496d03bb6249a88d4a68d4245ecc89c6488876e322dcc8ecaf',
      // Direct-first routing (8f8a853d), before Explorer was retired.
      'a12da2a40f912c088852592b68b8c545c3a999943f7ba42334b514c621b00fde',
    ],
  ],
  [
    'thoth-designer',
    ['429f7b88fdc4498ff95568dac1605c1df97a3a80d3824a4acb32b578431a4bfd'],
  ],
]);

export const PI_WORKER_TOOL_SOURCES = [...WORKER_SOURCES.keys()];

export function matchesRetiredPiBody(name: string, text: string): boolean {
  const header = /^---\r?\n[\s\S]*?\r?\n---\r?\n/.exec(text);
  if (!header) return false;
  const body = text.slice(header[0].length).replaceAll('\r\n', '\n');
  const digest = createHash('sha256').update(body).digest('hex');
  return WORKER_SOURCES.get(name)?.includes(digest) ?? false;
}
