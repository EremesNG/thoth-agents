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

function explorerDenials(piRoot: string, cwd: string): string[] {
  // Match native definition precedence, including project-local shadows.
  for (const base of [join(cwd, '.pi'), piRoot]) {
    for (const dir of ['subagents', 'agents']) {
      const root = join(base, dir);
      if (!existsSync(root)) continue;
      const file = readdirSync(root)
        .sort()
        .findLast(
          (entry) =>
            entry.endsWith('.md') &&
            entry.slice(0, -3).trim().toLowerCase() === PI_EXPLORER_NAME,
        );
      if (!file) continue;
      const path = join(root, file);
      assertSafePiManagedPath(path);
      return (
        readPiSpecialistToolOverrides(readFileSync(path, 'utf8'), {
          expectedName: PI_EXPLORER_NAME,
        }).disallowedTools ?? []
      );
    }
  }
  return [];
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
    const raw = jsonObject(JSON.parse(before), 'Pi project overlay');
    const agents = jsonObject(raw.agents, 'agents');
    const retiredKeys = [
      RETIRED_PI_RESEARCH_NAME,
      RETIRED_RESEARCH_ROLE,
    ].filter((key) => Object.hasOwn(agents, key));
    if (retiredKeys.length === 0) return;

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
