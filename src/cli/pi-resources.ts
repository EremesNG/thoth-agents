import { createHash } from 'node:crypto';
import {
  existsSync,
  linkSync,
  readdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { isSeq, parseDocument } from 'yaml';
import { previousOpenAIPresets } from '../config/constants';
import {
  hasRetiredResearchRole,
  RETIRED_RESEARCH_ROLE,
  RETIRED_RESEARCH_ROLE_WARNING,
} from '../config/retired-role';
import {
  PI_SPECIALIST_ROLES,
  piSpecialistName,
} from '../harness/pi-specialists';
import {
  assertSafePiManagedPath,
  writePiManagedText,
} from './pi-managed-write';
import { readPiSpecialistToolOverrides } from './pi-tool-config';

export const RETIRED_PI_RESEARCH_NAME = `thoth-${RETIRED_RESEARCH_ROLE}`;
export const RETIRED_PI_BACKUP_WARNING =
  'Backed up edited retired Pi specialist';
const OBSOLETE_PI_SPECIALIST_NAMES = ['thoth-quick', 'thoth-deep'] as const;

export function isRetiredPiSpecialistFilename(filename: string): boolean {
  // Match the native loader's .md filter and normalized filename identity.
  return (
    filename.endsWith('.md') &&
    filename.slice(0, -'.md'.length).trim().toLowerCase() ===
      RETIRED_PI_RESEARCH_NAME
  );
}
// Exact globally installed definition shipped in thoth-agents v0.18.0. The
// ownership marker alone cannot distinguish the shipped text from an edit.
const RETIRED_PI_RESEARCH_DIGEST =
  '4fb255ec6310a63fa28529c0af5f1ba6a3c0a40f29ba2cddbdaeda90efb2d76c';
const PRE_MERGE_EXPLORER_TOOLS =
  'read, bash, grep, find, ls, mem_recall, mem_get, codemode';

function retiredOverlayWarning(path: string): string | undefined {
  try {
    const { agents } = JSON.parse(readFileSync(path, 'utf8'));
    if (
      hasRetiredResearchRole(agents) ||
      (agents && Object.hasOwn(agents, RETIRED_PI_RESEARCH_NAME))
    ) {
      return `${RETIRED_RESEARCH_ROLE_WARNING} (${path})`;
    }
  } catch {
    // The native subagents runtime owns diagnostics for unreadable/invalid overlays.
  }
}

export const PI_SPECIALIST_NAMES = PI_SPECIALIST_ROLES.map(piSpecialistName);
export interface PiSpecialistSyncOptions {
  packageRoot: string;
  piRoot: string;
  dryRun?: boolean;
  projectRoots?: readonly string[];
  /** Test-only seam for exercising replacement races before retirement. */
  beforeRetireForTest?: () => void;
}
export interface PiSpecialistSyncResult {
  success: boolean;
  changed: string[];
  conflicts: string[];
  diagnostics: string[];
  error?: string;
}

function field(content: string, name: string): string | undefined {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(
    content,
  )?.[1];
  const match = frontmatter?.match(new RegExp(`^${name}:[\\t ]*(.+)$`, 'm'));
  return match?.[1]?.trim();
}
export function hasPiSpecialistOwnership(content: string): boolean {
  return field(content, 'managed-by') === 'thoth-agents';
}

function isSentinel(value: string, sentinel: string): boolean {
  return (
    value === sentinel || value === `"${sentinel}"` || value === `'${sentinel}'`
  );
}

function replaceField(
  frontmatter: string,
  name: string,
  value: string | undefined,
): string {
  const pattern = new RegExp(`^${name}:.*\\r?\\n?`, 'm');
  if (value === undefined) return frontmatter.replace(pattern, '');
  return pattern.test(frontmatter)
    ? frontmatter.replace(pattern, `${name}: ${value}\n`)
    : `${frontmatter}\n${name}: ${value}`;
}

function preserveOverrides(
  next: string,
  current: string,
  role: (typeof PI_SPECIALIST_ROLES)[number],
): string {
  const toolOverrides = readPiSpecialistToolOverrides(current);
  // Tool parsing above also rejects malformed YAML and unsupported aliases.
  const source =
    /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(current)?.[1] ?? '';
  const skillsNode = parseDocument(source).get('skills', true);
  if (skillsNode !== undefined && !isSeq(skillsNode))
    throw new Error('skills must be a list of nonempty names or globs.');
  const skills = isSeq(skillsNode) ? skillsNode.toJSON() : undefined;
  if (
    skills !== undefined &&
    (!Array.isArray(skills) ||
      skills.some(
        (skill: unknown) =>
          typeof skill !== 'string' || !skill.trim() || skill !== skill.trim(),
      ))
  )
    throw new Error('skills must be a list of nonempty names or globs.');
  const end = next.indexOf('\n---', 4);
  if (end < 0) return next;
  let frontmatter = next.slice(0, end);

  if (skills !== undefined)
    frontmatter = replaceField(frontmatter, 'skills', JSON.stringify(skills));

  const oldModel = field(current, 'model');
  const oldEffort = field(current, 'effort') ?? field(current, 'thinking');
  const advancesLegacy = previousOpenAIPresets(role).some(
    ({ model, effort }) =>
      isSentinel(oldModel ?? '', `openai-codex/${model}`) &&
      isSentinel(oldEffort ?? '', effort),
  );
  const transitionalModelInherit = isSentinel(
    field(current, 'thoth-model-inherit') ?? '',
    'true',
  );
  if (!advancesLegacy && (oldModel || transitionalModelInherit))
    frontmatter = replaceField(
      frontmatter,
      'model',
      !oldModel || isSentinel(oldModel, 'default') ? '"inherit"' : oldModel,
    );

  // Legacy thinking participates in pair comparison, then migrates to effort.
  // An omitted effort is inheritance, even on pre-effort owned definitions.
  const effort = advancesLegacy
    ? field(next, 'effort')
    : oldEffort &&
        !isSentinel(oldEffort, 'default') &&
        !isSentinel(oldEffort, 'inherit')
      ? oldEffort
      : undefined;
  frontmatter = replaceField(frontmatter, 'effort', effort);
  frontmatter = replaceField(frontmatter, 'thinking', undefined);
  if (
    toolOverrides.tools &&
    !(
      role === 'explorer' &&
      toolOverrides.tools.join(', ') === PRE_MERGE_EXPLORER_TOOLS
    )
  )
    frontmatter = replaceField(
      frontmatter,
      'tools',
      JSON.stringify(toolOverrides.tools.join(', ')),
    );
  if (toolOverrides.disallowedTools !== undefined)
    frontmatter = replaceField(
      frontmatter,
      'disallowed_tools',
      JSON.stringify(toolOverrides.disallowedTools.join(', ')),
    );

  return `${frontmatter}${next.slice(end)}`;
}

function linkRetiredPiBackup(target: string): string {
  // Unlike renameSync, a hard link never replaces an existing destination.
  // Unlink the discovery name only after the backup name has been secured.
  for (let suffix = 0; ; suffix += 1) {
    const backup = `${target}.bak${suffix === 0 ? '' : `.${suffix}`}`;
    try {
      linkSync(target, backup);
      return backup;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
}

export function syncPiSpecialists(
  options: PiSpecialistSyncOptions,
): PiSpecialistSyncResult {
  const agentsRoot = join(options.piRoot, 'agents');
  const changed: string[] = [];
  const conflicts: string[] = [];
  const diagnostics: string[] = [];
  for (const root of options.projectRoots ?? [])
    if (existsSync(root))
      diagnostics.push(
        `Project-local Pi specialists may shadow package-owned global definitions: ${root}. Prefer the project tool overlay in .pi/subagents.json (agents.<name>.tools); use /subagents-tools Project scope and c to convert a shadowing copy.`,
      );
  const overlayDirs = new Set([
    options.piRoot,
    ...(options.projectRoots ?? []).map(dirname),
  ]);
  for (const dir of overlayDirs) {
    const warning = retiredOverlayWarning(join(dir, 'subagents.json'));
    if (warning) diagnostics.push(warning);
  }
  try {
    const prepared: Array<{
      target: string;
      content: string;
      expectedBefore: string | null;
    }> = [];
    const retired: Array<{ target: string; content: Buffer; edited: boolean }> =
      [];

    // Preflight every write and retirement before mutating anything. A role
    // filename alone is never ownership evidence.
    for (const name of PI_SPECIALIST_NAMES) {
      const target = join(agentsRoot, `${name}.md`);
      assertSafePiManagedPath(target);
      if (existsSync(target)) {
        const current = readFileSync(target, 'utf8');
        if (!hasPiSpecialistOwnership(current)) conflicts.push(target);
      }
    }
    const obsoleteTargets = OBSOLETE_PI_SPECIALIST_NAMES.map((name) => ({
      target: join(agentsRoot, `${name}.md`),
      isResearchRole: false,
    }));
    // The native loader reads both global roots; quick/deep cleanup is unchanged.
    for (const root of [agentsRoot, join(options.piRoot, 'subagents')]) {
      if (!existsSync(root)) continue;
      for (const filename of readdirSync(root).filter(
        isRetiredPiSpecialistFilename,
      ))
        obsoleteTargets.push({
          target: join(root, filename),
          isResearchRole: true,
        });
    }
    for (const { target, isResearchRole } of obsoleteTargets) {
      assertSafePiManagedPath(target);
      if (!existsSync(target)) continue;
      const current = readFileSync(target);
      if (!hasPiSpecialistOwnership(current.toString('utf8'))) {
        conflicts.push(target);
        continue;
      }
      const edited =
        isResearchRole &&
        createHash('sha256').update(current).digest('hex') !==
          RETIRED_PI_RESEARCH_DIGEST;
      retired.push({ target, content: current, edited });
    }
    if (conflicts.length > 0)
      return {
        success: false,
        changed,
        conflicts,
        diagnostics,
        error:
          'Unowned canonical or obsolete Pi specialist definitions block synchronization; remove or rename them explicitly before retrying.',
      };

    for (const role of PI_SPECIALIST_ROLES) {
      const name = piSpecialistName(role);
      const source = join(options.packageRoot, 'pi', 'agents', `${name}.md`);
      const target = join(agentsRoot, `${name}.md`);
      if (!existsSync(source))
        throw new Error(`Missing package-owned Pi specialist asset: ${source}`);
      let content = readFileSync(source, 'utf8');
      if (field(content, 'name') !== name || !hasPiSpecialistOwnership(content))
        throw new Error(`Invalid package-owned Pi specialist asset: ${source}`);
      const current = existsSync(target)
        ? readFileSync(target, 'utf8')
        : undefined;
      if (current !== undefined) {
        try {
          content = preserveOverrides(content, current, role);
        } catch (error) {
          diagnostics.push(
            `Preserved ${name} unchanged because its tool, disallowed_tools, or skills override is malformed: ${error instanceof Error ? error.message : String(error)}. Fix the frontmatter explicitly before synchronizing this role.`,
          );
          continue;
        }
        if (content === current) continue;
      }
      prepared.push({ target, content, expectedBefore: current ?? null });
    }
    if (!options.dryRun) {
      // Write the complete current roster before retiring obsolete assets so an
      // interrupted run remains recoverable by an idempotent retry.
      for (const item of prepared) {
        writePiManagedText(item.target, item.content, item.expectedBefore);
        changed.push(item.target);
      }
      options.beforeRetireForTest?.();
      for (const { target, content, edited } of retired) {
        assertSafePiManagedPath(target);
        const current = existsSync(target) ? readFileSync(target) : undefined;
        if (!current?.equals(content))
          throw new Error(
            `Managed Pi obsolete role changed before retirement and was preserved: ${target}`,
          );
        if (edited) {
          const backup = linkRetiredPiBackup(target);
          changed.push(backup);
          diagnostics.push(
            `${RETIRED_PI_BACKUP_WARNING} to ${backup}. Librarian was merged into explorer.`,
          );
        }
        rmSync(target);
        changed.push(target);
      }
    } else
      changed.push(
        ...prepared.map(({ target }) => target),
        ...retired.map(({ target }) => target),
      );
    return { success: true, changed, conflicts, diagnostics };
  } catch (error) {
    return {
      success: false,
      changed,
      conflicts,
      diagnostics,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
