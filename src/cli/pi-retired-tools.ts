import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  formatRetiredResearchMigration,
  RETIRED_RESEARCH_ROLE,
} from '../config/retired-role';
import {
  assertSafePiManagedPath,
  writePiManagedText,
} from './pi-managed-write';
import { readPiSpecialistToolOverrides } from './pi-tool-config';

export const RETIRED_PI_RESEARCH_NAME = `thoth-${RETIRED_RESEARCH_ROLE}`;
const PI_EXPLORER_NAME = 'thoth-explorer';

// Pi tool selectors are case-sensitive and only '*' is special. Walk the
// product of the two patterns: a star can be skipped or consume a character.
function patternsOverlap(left: string, right: string): boolean {
  const pending: [number, number][] = [[0, 0]];
  const seen = new Set<number>();
  for (const [i, j] of pending) {
    const state = i * (right.length + 1) + j;
    if (seen.has(state)) continue;
    seen.add(state);
    if (i === left.length && j === right.length) return true;
    const a = left[i];
    const b = right[j];
    if (a === '*') pending.push([i + 1, j]);
    if (b === '*') pending.push([i, j + 1]);
    if (
      a !== undefined &&
      b !== undefined &&
      (a === b || a === '*' || b === '*')
    )
      pending.push([a === '*' ? i : i + 1, b === '*' ? j : j + 1]);
  }
  return false;
}

export const PI_RETIRED_MIGRATION_SKIPPED =
  'Skipped retired Pi librarian tool migration';

export function mergePiRetiredToolGrants(
  current: readonly string[],
  grants: readonly string[],
  deniedNames: readonly string[],
  removedPatterns: readonly string[] = [],
): { added: string[]; blocked: string[] } {
  const present = new Set(current);
  const added: string[] = [];
  const blocked: string[] = [];
  for (const grant of new Set(grants)) {
    if (
      deniedNames.some((denied) => patternsOverlap(grant, denied)) ||
      removedPatterns.some((removed) => patternsOverlap(grant, removed))
    )
      blocked.push(grant);
    else if (!present.has(grant)) added.push(grant);
  }
  return { added, blocked };
}

function jsonObject(value: unknown, label: string): Record<string, unknown> {
  if (value === undefined) return {};
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new Error(`${label} must be an object`);
  return value as Record<string, unknown>;
}

function readPiOverlayPatterns(
  tools: Record<string, unknown>,
  key: 'add' | 'remove',
  label: string,
): string[] {
  if (!Object.hasOwn(tools, key)) return [];
  const value = tools[key];
  if (
    !Array.isArray(value) ||
    value.some(
      (item) =>
        typeof item !== 'string' || !item.trim() || item.trim() === '@active',
    )
  )
    throw new Error(`${label}.tools.${key} must be a list of Pi tool patterns`);
  return value;
}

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

export function projectPiExplorer(
  roots: readonly string[] = [],
): string | undefined {
  for (const root of [...roots].reverse()) {
    try {
      const path = explorerCandidatesInRoot(root).at(-1);
      if (path) return path;
    } catch {
      // Project discovery only informs the warning; it must not block a global merge.
    }
  }
}

function explorerDenials(piRoot: string, cwd: string): string[] {
  const project = explorerCandidates(join(cwd, '.pi'));
  const paths = project.length > 0 ? project : explorerCandidates(piRoot);
  // Native Pi blocks the name if any same-directory copy is malformed;
  // otherwise the last sorted copy supplies the effective denials.
  return paths.map(readExplorerDenials).at(-1) ?? [];
}

function normalizeJsonNumber(token: string): string {
  const [coefficient, exponent = '0'] = token.toLowerCase().split('e');
  const [integer, fraction = ''] = coefficient.split('.');
  const digits = `${integer.replace(/^-/, '')}${fraction}`.replace(/^0+/, '');
  const sign = coefficient.startsWith('-') ? '-' : '';
  if (!digits) return `${sign}0`;
  let end = digits.length;
  while (digits[end - 1] === '0') end--;
  const power = Number(exponent) - fraction.length + digits.length - end;
  return `${sign}${digits.slice(0, end)}e${power}`;
}

export function migratePiProjectLibrarianTools({
  cwd,
  piRoot,
  beforeReplaceForTest,
}: {
  cwd: string;
  piRoot: string;
  beforeReplaceForTest?: () => void;
}): string | undefined {
  const path = join(cwd, '.pi', 'subagents.json');
  try {
    assertSafePiManagedPath(path);
    let before: string;
    try {
      before = new TextDecoder('utf-8', {
        fatal: true,
        ignoreBOM: true,
      }).decode(readFileSync(path));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    let lossyNumber = false;
    const raw = jsonObject(
      JSON.parse(
        before,
        (_key, value: unknown, context?: { source?: string }) => {
          // Compare decimal values, not spellings (e.g. 1.2e2 and 120).
          if (
            typeof value === 'number' &&
            (!Number.isFinite(value) ||
              !context?.source ||
              normalizeJsonNumber(context.source) !==
                normalizeJsonNumber(JSON.stringify(value)))
          )
            lossyNumber = true;
          return value;
        },
      ),
      'Pi project overlay',
    );
    const agents = jsonObject(raw.agents, 'agents');
    const retiredKeys = [
      RETIRED_PI_RESEARCH_NAME,
      RETIRED_RESEARCH_ROLE,
    ].filter((key) => Object.hasOwn(agents, key));
    if (retiredKeys.length === 0) return;
    if (lossyNumber)
      throw new Error(
        'A JSON number cannot round-trip without changing its value.',
      );

    const grants: string[] = [];
    const restrictions: string[] = [];
    for (const key of retiredKeys) {
      const entry = jsonObject(agents[key], key);
      const tools = jsonObject(entry.tools, `${key}.tools`);
      grants.push(...readPiOverlayPatterns(tools, 'add', key));
      restrictions.push(...readPiOverlayPatterns(tools, 'remove', key));
    }
    const explorer = jsonObject(agents[PI_EXPLORER_NAME], PI_EXPLORER_NAME);
    const tools = jsonObject(explorer.tools, `${PI_EXPLORER_NAME}.tools`);
    const current = readPiOverlayPatterns(tools, 'add', PI_EXPLORER_NAME);
    const remove = readPiOverlayPatterns(tools, 'remove', PI_EXPLORER_NAME);
    const { added, blocked } = mergePiRetiredToolGrants(
      current,
      grants,
      grants.length > 0 ? explorerDenials(piRoot, cwd) : [],
      remove,
    );
    if (added.length > 0)
      agents[PI_EXPLORER_NAME] = {
        ...explorer,
        tools: { ...tools, add: [...current, ...added] },
      };
    for (const key of retiredKeys) delete agents[key];
    beforeReplaceForTest?.();
    writePiManagedText(path, `${JSON.stringify(raw, null, 2)}\n`, before);
    return formatRetiredResearchMigration({
      path,
      added,
      blocked,
      restrictions: [...new Set(restrictions)],
    });
  } catch (error) {
    return `${PI_RETIRED_MIGRATION_SKIPPED} (${path}): ${error instanceof Error ? error.message : String(error)}`;
  }
}
