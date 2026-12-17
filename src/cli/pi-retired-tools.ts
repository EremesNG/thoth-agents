import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RETIRED_RESEARCH_ROLE } from '../config/retired-role';
import { assertSafePiManagedPath } from './pi-managed-write';
import { readPiSpecialistToolOverrides } from './pi-tool-config';

export const RETIRED_PI_RESEARCH_NAME = `thoth-${RETIRED_RESEARCH_ROLE}`;
const PI_EXPLORER_NAME = 'thoth-explorer';

export const PI_RETIRED_MIGRATION_SKIPPED =
  'Skipped retired Pi librarian tool migration';

function explorerCandidatesInRoot(root: string): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root)
    .filter(
      (entry) =>
        entry.endsWith('.md') &&
        entry.slice(0, -3).trim().toLowerCase() === PI_EXPLORER_NAME,
    )
    .sort()
    .map((entry) => join(root, entry));
}

function explorerCandidates(base: string): string[] {
  // Native Pi uses normalized filename identities and subagents wins over
  // agents, even when an invalid higher-priority definition masks the name.
  for (const dir of ['subagents', 'agents']) {
    const paths = explorerCandidatesInRoot(join(base, dir));
    if (paths.length > 0) return paths;
  }
  return [];
}

function readExplorerDenials(path: string): string[] {
  try {
    assertSafePiManagedPath(path);
    const text = readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
    if (!text.startsWith('---')) return [];
    return (
      readPiSpecialistToolOverrides(text, {
        expectedName: PI_EXPLORER_NAME,
      }).disallowedTools ?? []
    );
  } catch (error) {
    throw new Error(
      `Cannot resolve Explorer at ${path}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

export function globalPiExplorerShadow(
  piRoot: string,
  canonical: string,
): string | undefined {
  const candidates = explorerCandidates(piRoot);
  const winner = candidates.at(-1);
  if (winner !== canonical) return winner;
  // A malformed same-directory duplicate also masks the canonical name.
  for (const path of candidates.slice(0, -1)) readExplorerDenials(path);
}
