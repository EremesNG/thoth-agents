import { createHash } from 'node:crypto';
import {
  existsSync,
  linkSync,
  readdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { isNode, isSeq, parseDocument } from 'yaml';
import { previousOpenAIPresets } from '../config/constants';
import {
  formatRetiredResearchMigration,
  hasRetiredResearchRole,
  RETIRED_RESEARCH_MIGRATION_WARNING,
  RETIRED_RESEARCH_ROLE_WARNING,
} from '../config/retired-role';
import {
  PI_SPECIALIST_ROLES,
  piSpecialistName,
} from '../harness/pi-specialists';
import { getPiSpecialistDefaultTools } from '../harness/writers/pi-agent';
import {
  assertSafePiManagedPath,
  writePiManagedText,
} from './pi-managed-write';
import {
  globalPiExplorerShadow,
  mergePiRetiredToolGrants,
  PI_RETIRED_MIGRATION_SKIPPED,
  projectPiExplorer,
  RETIRED_PI_RESEARCH_NAME,
} from './pi-retired-tools';
import {
  type PiSpecialistToolOverrides,
  readPiSpecialistToolOverrides,
  replaceToolsField,
  UnsafePiToolSequenceError,
} from './pi-tool-config';

export { RETIRED_PI_RESEARCH_NAME } from './pi-retired-tools';
export const RETIRED_PI_BACKUP_WARNING =
  'Backed up edited retired Pi specialist';
export const PI_EXPLORER_ADVANCEMENT_BLOCKED =
  'Pi Explorer default tool advancement';
export const PI_RETIRED_MIGRATION_PLANNED =
  'Planned migration for retired role librarian';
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
const LIBRARIAN_MIGRATIONS_FIELD = 'thoth-librarian-tool-migrations';
const CONTEXT7_PROXY = 'mcp__context7';
const RETIRED_CONTEXT7_GRANTS = new Set([
  'mcp__context7__query_docs',
  'mcp__context7__resolve_library_id',
]);

function librarianMigrationIds(node: unknown): string[] {
  if (node === undefined) return [];
  const value: unknown = isSeq(node) ? node.toJSON() : node;
  if (
    !Array.isArray(value) ||
    value.some((id) => typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id))
  )
    throw new Error(
      `${LIBRARIAN_MIGRATIONS_FIELD} must list SHA-256 source identities.`,
    );
  return value;
}

interface PiLibrarianSource {
  path: string;
  bytes: Buffer;
  digest: string;
  live: boolean;
  grants: string[];
  restrictions: string[];
}

function readLibrarianSources(
  piRoot: string,
  conflicts: string[],
  diagnostics: string[],
): PiLibrarianSource[] {
  const sources: PiLibrarianSource[] = [];
  for (const dir of ['agents', 'subagents']) {
    const root = join(piRoot, dir);
    if (!existsSync(root)) continue;
    for (const filename of readdirSync(root).sort()) {
      const live = isRetiredPiSpecialistFilename(filename);
      const backup = /^(.*\.md)\.bak(?:\.\d+)?$/.exec(filename);
      if (!live && (!backup?.[1] || !isRetiredPiSpecialistFilename(backup[1])))
        continue;
      const path = join(root, filename);
      try {
        assertSafePiManagedPath(path);
        const bytes = readFileSync(path);
        const text = new TextDecoder('utf-8', {
          fatal: true,
          ignoreBOM: true,
        }).decode(bytes);
        if (!hasPiSpecialistOwnership(text)) {
          if (live) conflicts.push(path);
          else
            diagnostics.push(
              `${PI_RETIRED_MIGRATION_SKIPPED} (${path}): backup is unowned.`,
            );
          continue;
        }
        const digest = createHash('sha256').update(bytes).digest('hex');
        const { tools = [], disallowedTools = [] } =
          readPiSpecialistToolOverrides(text, {
            retired: true,
            expectedName: RETIRED_PI_RESEARCH_NAME,
          });
        sources.push({
          path,
          bytes,
          digest,
          live,
          grants: tools,
          restrictions: disallowedTools,
        });
      } catch (error) {
        diagnostics.push(
          `${PI_RETIRED_MIGRATION_SKIPPED} (${path}): ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }
  return sources;
}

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
  /** Disable when the caller migrates the project overlay and reports its own diagnostics. */
  inspectProjectOverlays?: boolean;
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
  const pattern = new RegExp(`^${name}:[^\\r\\n]*(\\r?\\n)?`, 'm');
  if (value === undefined) return frontmatter.replace(pattern, '');
  return pattern.test(frontmatter)
    ? frontmatter.replace(
        pattern,
        (_match, newline) => `${name}: ${value}${newline ?? ''}`,
      )
    : `${frontmatter}\n${name}: ${value}`;
}

function preserveOverrides(
  next: string,
  current: string,
  role: (typeof PI_SPECIALIST_ROLES)[number],
  toolOverrides: PiSpecialistToolOverrides,
): { content: string; blockedAdvancement: string[] } {
  // Tool parsing above also rejects malformed YAML and unsupported aliases.
  const source =
    /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(current)?.[1] ?? '';
  const document = parseDocument(source);
  const skillsNode = document.get('skills', true);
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
  if (end < 0) return { content: next, blockedAdvancement: [] };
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
  const marker =
    role === 'explorer' ? document.get(LIBRARIAN_MIGRATIONS_FIELD) : undefined;
  let tools = toolOverrides.tools;
  let blockedAdvancement: string[] = [];
  if (
    tools &&
    role === 'explorer' &&
    marker === undefined &&
    tools.join(', ') === PRE_MERGE_EXPLORER_TOOLS
  ) {
    const previousTools = tools;
    tools = undefined;
    if (toolOverrides.disallowedTools?.length) {
      const bundledTools =
        readPiSpecialistToolOverrides(next).tools ??
        getPiSpecialistDefaultTools('explorer');
      const newTools = bundledTools.filter(
        (tool) => !previousTools.includes(tool),
      );
      const { blocked } = mergePiRetiredToolGrants(
        [],
        newTools,
        toolOverrides.disallowedTools,
      );
      if (blocked.length > 0) {
        blockedAdvancement = blocked;
        tools = bundledTools.filter((tool) => !blocked.includes(tool));
      }
    }
  }
  if (tools)
    frontmatter = replaceField(
      frontmatter,
      'tools',
      JSON.stringify(tools.join(', ')),
    );
  if (toolOverrides.disallowedTools !== undefined)
    frontmatter = replaceField(
      frontmatter,
      'disallowed_tools',
      JSON.stringify(toolOverrides.disallowedTools.join(', ')),
    );

  if (marker !== undefined)
    frontmatter = replaceField(
      frontmatter,
      LIBRARIAN_MIGRATIONS_FIELD,
      JSON.stringify(librarianMigrationIds(marker)),
    );
  return { content: `${frontmatter}${next.slice(end)}`, blockedAdvancement };
}

const RENAMED_TOOLS = new Map([
  ['bg_task_spawn', 'bg_tasks__spawn'],
  ['bg_task_watch', 'bg_tasks__watch'],
  ['bg_task_list', 'bg_tasks__list'],
  ['bg_task_status', 'bg_tasks__status'],
  ['bg_task_log', 'bg_tasks__log'],
  ['bg_task_stop', 'bg_tasks__stop'],
  ['bg_task_clear', 'bg_tasks__clear'],
  ['AskAntigravity', 'agy__ask'],
  ['agy_web_search', 'agy__web_search'],
  ['agy_read_url', 'agy__read_url'],
  ['AskCodex', 'codex__ask'],
  ['mem_recall', 'thoth_mem__mem_recall'],
  ['mem_get', 'thoth_mem__mem_get'],
]);
const MIGRATION_TARGETS = new Set(RENAMED_TOOLS.values());

// Match Pi's parseInlineTools without changing unrelated operator spellings.
function inlineToolName(token: string): string {
  return token.trim().replace(/^['"]|['"]$/g, '');
}

function migrateToolNames(
  names: readonly string[],
  denied: readonly string[] = [],
  installed: readonly string[] = [],
  inline = false,
): string[] {
  const result = new Map<string, string>();
  for (const token of names) {
    const name = inline ? inlineToolName(token) : token;
    const target = RENAMED_TOOLS.get(name) ?? name;
    if (!MIGRATION_TARGETS.has(target)) {
      result.set(token, token);
      continue;
    }
    // A target already installed remains operator-owned, even if also denied.
    if (name === target && installed.includes(token)) result.set(target, token);
    else if (!denied.includes(target) && !result.has(target))
      result.set(target, target);
  }
  return [...result.values()];
}

function replaceDenials(content: string, denials: string[]): string {
  // A Context7 conflict retains the installed YAML (including block lists),
  // rather than the canonical one-line fields produced by preserveOverrides.
  const header = /^---\r?\n/.exec(content)?.[0] ?? '';
  const source = content
    .slice(header.length)
    .split(/\r?\n---(?:\r?\n|$)/, 1)[0];
  const node = parseDocument(source).get('disallowed_tools', true);
  if (!isNode(node) || !node.range)
    throw new Error('Missing disallowed_tools source range.');
  const range = node.range;
  const start = header.length + range[0];
  const end = header.length + range[1];
  const newline = content.slice(start, end).match(/\r?\n$/)?.[0] ?? '';
  // Unlike a block sequence, a scalar on the following line must be
  // indented beyond its key. The range begins at the first dash.
  const indent = isSeq(node) && !node.flow ? '  ' : '';
  const next =
    content.slice(0, start) +
    indent +
    JSON.stringify(denials.join(', ')) +
    newline +
    content.slice(end);
  if (
    readPiSpecialistToolOverrides(next).disallowedTools?.join(', ') !==
    denials.join(', ')
  )
    throw new Error('Cannot safely migrate disallowed_tools.');
  return next;
}

// Mirror native parseInlineTools and sanitizeTools before an empty list
// triggers defaults. Sequence entries are already literal tool names.
function migrateGrants(
  tools: readonly string[],
  inline: boolean | undefined,
  denied: readonly string[],
  installed: readonly string[] | undefined,
): string[] | undefined {
  const grants = migrateToolNames(tools, denied, installed, inline);
  const effective = grants.some((grant) => {
    const name = inline ? inlineToolName(grant) : grant;
    return name.length > 0 && !name.startsWith('subagent_');
  });
  return effective ? grants : undefined;
}

function migrateManagedTools(
  content: string,
  installed: PiSpecialistToolOverrides,
): string | undefined {
  const {
    tools,
    inlineTools,
    disallowedTools = [],
  } = readPiSpecialistToolOverrides(content, { managedSync: true });
  const denied = migrateToolNames(disallowedTools);
  // A Librarian merge must not mask the loss of every installed grant.
  if (
    installed.tools &&
    !migrateGrants(
      installed.tools,
      installed.inlineTools,
      denied,
      installed.tools,
    )
  )
    return undefined;
  if (tools) {
    const grants = migrateGrants(tools, inlineTools, denied, installed.tools);
    if (!grants) return undefined;
    if (grants.join(', ') !== tools.join(', '))
      content = replaceToolsField(content, grants);
  }
  return denied.join(', ') === disallowedTools.join(', ')
    ? content
    : replaceDenials(content, denied);
}

function migrateContext7Grants(content: string): string {
  const { tools } = readPiSpecialistToolOverrides(content);
  if (!tools?.some((tool) => RETIRED_CONTEXT7_GRANTS.has(tool))) return content;

  const migrated: string[] = [];
  let proxyGranted = false;
  for (const tool of tools) {
    if (tool === CONTEXT7_PROXY || RETIRED_CONTEXT7_GRANTS.has(tool)) {
      if (!proxyGranted) migrated.push(CONTEXT7_PROXY);
      proxyGranted = true;
    } else {
      migrated.push(tool);
    }
  }
  return replaceToolsField(content, migrated);
}

function findIntroducedContext7Denial(
  installed: PiSpecialistToolOverrides,
  proposed: PiSpecialistToolOverrides,
): string | undefined {
  if (
    installed.tools?.includes(CONTEXT7_PROXY) ||
    !proposed.tools?.includes(CONTEXT7_PROXY)
  )
    return undefined;
  // The proxy dispatches both operations, not just the alias being replaced.
  return (installed.disallowedTools ?? proposed.disallowedTools)?.find(
    (tool) => tool === CONTEXT7_PROXY || RETIRED_CONTEXT7_GRANTS.has(tool),
  );
}

// Report the final names without changing the historical merge inputs.
function migratedGrantNotice(
  tools: readonly string[],
  added: readonly string[],
  blocked: readonly string[],
  denied: readonly string[],
) {
  const present = new Set(migrateToolNames(tools));
  const candidates = migrateToolNames(added).filter(
    (tool) => !present.has(tool),
  );
  const granted = migrateToolNames(candidates, migrateToolNames(denied));
  return {
    added: granted,
    blocked: migrateToolNames([
      ...blocked,
      ...candidates.filter((tool) => !granted.includes(tool)),
    ]).filter((tool) => !present.has(tool)),
  };
}

function planExplorerMigration(
  content: string,
  sources: readonly PiLibrarianSource[],
  projectExplorer: string | undefined,
) {
  const scopeNote = projectExplorer
    ? ` Project-local Explorer (${projectExplorer}) was not modified; added tools apply to the global Explorer only.`
    : '';
  const notices = new Map<string, string>();
  const source =
    /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content)?.[1] ?? '';
  const ids = new Set(
    librarianMigrationIds(
      parseDocument(source).get(LIBRARIAN_MIGRATIONS_FIELD),
    ),
  );
  const overrides = readPiSpecialistToolOverrides(content, {
    managedSync: true,
  });
  const tools = [
    ...(overrides.tools ?? getPiSpecialistDefaultTools('explorer')),
  ];
  const originalLength = tools.length;
  const denied = overrides.disallowedTools ?? [];
  for (const item of sources) {
    if (ids.has(item.digest)) continue;
    const { added, blocked } = mergePiRetiredToolGrants(
      tools,
      item.grants,
      denied,
    );
    ids.add(item.digest);
    notices.set(
      item.path,
      formatRetiredResearchMigration({
        path: item.path,
        ...migratedGrantNotice(
          overrides.inlineTools ? tools.map(inlineToolName) : tools,
          added,
          blocked,
          denied,
        ),
        restrictions: item.restrictions,
      }) + scopeNote,
    );
    tools.push(...added);
  }
  if (notices.size === 0) return { content, notices };
  if (tools.length > originalLength && overrides.tools)
    content = replaceToolsField(content, tools);
  const end = content.indexOf('\n---', 4);
  let frontmatter = content.slice(0, end);
  if (tools.length > originalLength && !overrides.tools)
    frontmatter = replaceField(
      frontmatter,
      'tools',
      JSON.stringify(tools.join(', ')),
    );
  frontmatter = replaceField(
    frontmatter,
    LIBRARIAN_MIGRATIONS_FIELD,
    JSON.stringify([...ids]),
  );
  return { content: `${frontmatter}${content.slice(end)}`, notices };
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
    ...(options.inspectProjectOverlays === false
      ? []
      : (options.projectRoots ?? []).map(dirname)),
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
    const librarianSources = readLibrarianSources(
      options.piRoot,
      conflicts,
      diagnostics,
    );
    let notices = new Map<string, string>();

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
    for (const name of OBSOLETE_PI_SPECIALIST_NAMES) {
      const target = join(agentsRoot, `${name}.md`);
      assertSafePiManagedPath(target);
      if (!existsSync(target)) continue;
      const current = readFileSync(target);
      if (!hasPiSpecialistOwnership(current.toString('utf8')))
        conflicts.push(target);
      else retired.push({ target, content: current, edited: false });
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
      try {
        const installed =
          current === undefined
            ? {}
            : readPiSpecialistToolOverrides(current, {
                managedSync: true,
                expectedName: role === 'explorer' ? name : undefined,
              });
        let blockedAdvancement: string[] = [];
        if (current !== undefined)
          ({ content, blockedAdvancement } = preserveOverrides(
            content,
            current,
            role,
            installed,
          ));
        const canMergeLibrarian =
          role === 'explorer' && librarianSources.length > 0;
        const shadow = canMergeLibrarian
          ? globalPiExplorerShadow(options.piRoot, target)
          : undefined;
        const migration =
          canMergeLibrarian && !shadow
            ? planExplorerMigration(
                content,
                librarianSources,
                projectPiExplorer(options.projectRoots),
              )
            : undefined;
        // Compare the on-disk grants with the final proposal before queuing
        // any writes or retirements, regardless of which step added the proxy.
        content = migrateContext7Grants(migration?.content ?? content);
        const context7Conflict = findIntroducedContext7Denial(
          installed,
          readPiSpecialistToolOverrides(content),
        );
        if (context7Conflict) {
          diagnostics.push(
            `Skipped Context7 tool grant migration (${target}): ${context7Conflict} is explicitly denied; introducing ${CONTEXT7_PROXY} would bypass the restriction.`,
          );
          if (current === undefined) continue;
          content = current;
        }
        const migrated = migrateManagedTools(content, installed);
        if (migrated === undefined) {
          diagnostics.push(
            `Preserved ${target} unchanged: omitting denied tool replacements would leave the explicit tools list empty.`,
          );
          continue;
        }
        content = migrated;
        if (!context7Conflict && shadow)
          diagnostics.push(
            `${PI_RETIRED_MIGRATION_SKIPPED} (${target}): ${shadow} shadows the managed global Explorer; retired definitions were preserved for retry.`,
          );
        if (!context7Conflict && migration) {
          notices = migration.notices;
          for (const item of librarianSources)
            if (item.live)
              retired.push({
                target: item.path,
                content: item.bytes,
                edited: item.digest !== RETIRED_PI_RESEARCH_DIGEST,
              });
        }
        if (!context7Conflict && blockedAdvancement.length > 0)
          diagnostics.push(
            `${PI_EXPLORER_ADVANCEMENT_BLOCKED} (${target}): blocked grants: ${blockedAdvancement.join(', ')}.`,
          );
      } catch (error) {
        if (error instanceof UnsafePiToolSequenceError) {
          diagnostics.push(`Preserved ${target} unchanged: ${error.message}`);
          continue;
        }
        diagnostics.push(
          `Preserved ${name} unchanged because its tool, disallowed_tools, or skills override is malformed: ${error instanceof Error ? error.message : String(error)}. Fix the frontmatter explicitly before synchronizing this role.`,
        );
        if (role === 'explorer' && librarianSources.length > 0)
          diagnostics.push(
            `${PI_RETIRED_MIGRATION_SKIPPED} (${target}): Explorer is malformed; retired definitions were preserved.`,
          );
        continue;
      }
      if (content !== current)
        prepared.push({ target, content, expectedBefore: current ?? null });
    }
    if (!options.dryRun) {
      // Write the complete current roster before retiring obsolete assets so an
      // interrupted run remains recoverable by an idempotent retry.
      for (const item of prepared) {
        writePiManagedText(item.target, item.content, item.expectedBefore);
        changed.push(item.target);
        if (item.target === join(agentsRoot, 'thoth-explorer.md'))
          diagnostics.push(...notices.values());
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
          const message = `${RETIRED_PI_BACKUP_WARNING} to ${backup}.`;
          const notice = notices.get(target);
          if (notice)
            diagnostics[diagnostics.indexOf(notice)] = `${notice} ${message}`;
          else
            diagnostics.push(`${message} Librarian was merged into explorer.`);
        }
        rmSync(target);
        changed.push(target);
      }
    } else {
      diagnostics.push(
        ...[...notices.values()].map((notice) =>
          notice.replace(
            RETIRED_RESEARCH_MIGRATION_WARNING,
            `${PI_RETIRED_MIGRATION_PLANNED} into explorer`,
          ),
        ),
      );
      changed.push(
        ...prepared.map(({ target }) => target),
        ...retired.map(({ target }) => target),
      );
    }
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
