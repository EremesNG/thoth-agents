import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { isMap, isNode, isScalar, isSeq, parseDocument } from 'yaml';
import { previousOpenAIPresets } from '../config/constants';
import { PI_RETIRED_ROLES, retiredRoleWarning } from '../config/retired-role';
import {
  PI_SPECIALIST_ROLES,
  piSpecialistName,
} from '../harness/pi-specialists';
import { PI_EFFORT_VALUES } from './pi-effort';
import {
  assertSafePiManagedPath,
  prunePiManagedBackups,
  writePiManagedText,
} from './pi-managed-write';
import { projectToolRemovals } from './pi-project-tools';
import {
  PI_RETIRED_MIGRATION_SKIPPED,
  retiredDefinition,
} from './pi-retired-tools';
import {
  CONTEXT7_PROXY,
  type PiSpecialistToolOverrides,
  RETIRED_CONTEXT7_GRANTS,
  readPiSpecialistToolOverrides,
  replaceToolsField,
  selectsContext7Tool,
  UnsafePiToolSequenceError,
} from './pi-tool-config';

// @migration-sunset 2027-03-17 pi-retired-defs
export const PI_RETIRED_MIGRATION_PLANNED =
  'Planned migration for retired role ';
// @migration-sunset 2027-03-17 pi-obsolete
/** Each package update can add one backup per specialist. */
const KEPT_SPECIALIST_BACKUPS = 3;

const OBSOLETE_PI_SPECIALIST_NAMES = ['thoth-quick', 'thoth-deep'] as const;

interface PiRetiredSource {
  name: string;
  path: string;
  bytes: Buffer;
}

function readRetiredSources(
  piRoot: string,
  conflicts: string[],
  diagnostics: string[],
): PiRetiredSource[] {
  const sources: PiRetiredSource[] = [];
  const liveNames = new Set<string>();
  const duplicates = new Set<string>();
  for (const dir of ['agents', 'subagents']) {
    const root = join(piRoot, dir);
    if (!existsSync(root)) continue;
    for (const filename of readdirSync(root).sort()) {
      const definition = retiredDefinition(filename);
      if (!definition) continue;
      const { name, live, shippedDigest } = definition;
      if (live) {
        if (liveNames.has(name)) duplicates.add(name);
        liveNames.add(name);
      }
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
        if (!live && digest === shippedDigest) continue;
        readPiSpecialistToolOverrides(text, {
          retired: true,
          expectedName: name,
        });
        if (
          !live ||
          digest !== shippedDigest ||
          filename !== `${name}.md` ||
          lstatSync(`${path}.bak`, { throwIfNoEntry: false })
        ) {
          diagnostics.push(
            `${PI_RETIRED_MIGRATION_SKIPPED} (${path}): ${live ? 'edited or ambiguous definition' : 'backup'} preserved; settings were not transferred.`,
          );
          continue;
        }
        sources.push({ name, path, bytes });
      } catch (error) {
        diagnostics.push(
          `${PI_RETIRED_MIGRATION_SKIPPED} (${path}): ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }
  return sources.filter(({ name, path }) => {
    if (!duplicates.has(name)) return true;
    diagnostics.push(
      `${PI_RETIRED_MIGRATION_SKIPPED} (${path}): conflicting retired definitions; preserved for manual review.`,
    );
    return false;
  });
}

export function retiredPiSettingsWarnings(piRoot: string): string[] {
  const warnings: string[] = [];
  for (const file of ['subagents.json', 'thoth/profiles.json']) {
    const path = join(piRoot, file);
    try {
      if (!existsSync(path)) continue;
      assertSafePiManagedPath(path);
      const document = JSON.parse(readFileSync(path, 'utf8'));
      const entries =
        file === 'subagents.json'
          ? [document]
          : Object.values<{ agents?: unknown }>(document.profiles);
      const agents = new Set(
        entries.flatMap((entry) =>
          Object.keys(entry.agents ?? {}).map((name) =>
            name.trim().toLowerCase(),
          ),
        ),
      );
      const retired = PI_RETIRED_ROLES.filter(
        (role) => agents.has(role) || agents.has(`thoth-${role}`),
      );
      if (retired.length)
        warnings.push(`${retired.map(retiredRoleWarning).join(' ')} (${path})`);
    } catch (error) {
      warnings.push(
        `${PI_RETIRED_MIGRATION_SKIPPED} (${path}): ${String(error)}`,
      );
    }
  }
  return warnings;
}

export const PI_SPECIALIST_NAMES = PI_SPECIALIST_ROLES.map(piSpecialistName);
export interface PiSpecialistSyncOptions {
  piRoot: string;
  globalPiRoot?: string;
  packageRoot: string;
  dryRun?: boolean;
  projectRoots?: readonly string[];
  /** Current trusted project's .pi directory, only during native activation. */
  activeProjectRoot?: string;
  /** Test-only seam for exercising replacement races before retirement. */
  beforeRetireForTest?: () => void;
}

interface PiPreparedWrite {
  target: string;
  content: string;
  expectedBefore: string | null;
}

function retirePiSources(
  sources: PiRetiredSource[],
  changed: string[],
  diagnostics: string[],
  options: PiSpecialistSyncOptions,
): void {
  const journal: PiRetiredSource[] = [];
  try {
    options.beforeRetireForTest?.();
    for (const source of sources) {
      const { path: target, bytes } = source;
      assertSafePiManagedPath(target);
      if (!existsSync(target) || !readFileSync(target).equals(bytes))
        throw new Error(
          `Managed Pi obsolete role changed before retirement and was preserved: ${target}`,
        );
      const backup = `${target}.bak`;
      writeFileSync(backup, bytes, { flag: 'wx', mode: 0o600 });
      journal.push(source);
      changed.push(backup);
      assertSafePiManagedPath(target);
      assertSafePiManagedPath(backup);
      if (
        !readFileSync(target).equals(bytes) ||
        !readFileSync(backup).equals(bytes)
      )
        throw new Error(`Pi obsolete role changed after backup: ${target}`);
      rmSync(target);
      changed.push(target);
    }
  } catch (error) {
    for (const { path: target, bytes } of journal.reverse()) {
      const backup = `${target}.bak`;
      try {
        assertSafePiManagedPath(target);
        const removed = changed.indexOf(target);
        if (removed >= 0) {
          writeFileSync(target, bytes, { flag: 'wx', mode: 0o600 });
          changed.splice(removed, 1);
        }
        assertSafePiManagedPath(backup);
        if (
          !readFileSync(target).equals(bytes) ||
          !readFileSync(backup).equals(bytes)
        )
          throw new Error(
            'live definition or backup changed; preserved for manual review',
          );
        rmSync(backup);
        changed.splice(changed.indexOf(backup), 1);
      } catch (rollbackError) {
        diagnostics.push(
          `Pi retirement rollback incomplete (${target}): ${String(rollbackError)}`,
        );
      }
    }
    throw error;
  }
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

// Normalize native YAML into the single-line fields the Pi model editor reads.
function installedModel(node: unknown): string | undefined {
  if (node === undefined) return undefined;
  if (isMap(node)) {
    const provider = node.get('provider');
    const id = node.get('id');
    if (
      typeof provider === 'string' &&
      typeof id === 'string' &&
      provider.trim() &&
      id.trim() &&
      !provider.includes('/') &&
      !/[\r\n]/.test(provider + id)
    )
      return JSON.stringify(`${provider.trim()}/${id.trim()}`);
  }
  if (isScalar(node) && typeof node.value === 'string') {
    const model = node.value.trim();
    const separator = model.indexOf('/');
    if (model === 'default' || model === 'inherit') return '"inherit"';
    if (
      separator > 0 &&
      model.slice(separator + 1).trim() &&
      !/[\r\n]/.test(model)
    )
      return node.type === 'PLAIN' && /^[\w./-]+$/.test(model)
        ? model
        : JSON.stringify(model);
  }
  throw new Error('Cannot safely represent model as provider/id or inherit.');
}

function installedEffort(node: unknown): string | undefined {
  if (node === undefined) return undefined;
  if (isScalar(node) && typeof node.value === 'string') {
    const effort = node.value.trim().toLowerCase();
    if (effort === 'default' || effort === 'inherit') return undefined;
    if (PI_EFFORT_VALUES.some((value) => value === effort))
      return node.type === 'PLAIN' ? effort : JSON.stringify(effort);
  }
  throw new Error('Cannot safely represent effort or thinking override.');
}

function preserveOverrides(
  next: string,
  current: string,
  role: (typeof PI_SPECIALIST_ROLES)[number],
  toolOverrides: PiSpecialistToolOverrides,
): string {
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
  if (end < 0) return next;
  let frontmatter = next.slice(0, end);

  if (skills !== undefined)
    frontmatter = replaceField(frontmatter, 'skills', JSON.stringify(skills));

  // @migration-sunset 2027-03-17 pi-model-shape
  const oldModel = installedModel(document.get('model', true));
  const oldEffort = installedEffort(
    document.get('effort', true) ??
      document.get('thinking_level', true) ??
      document.get('thinkingLevel', true) ??
      document.get('thinking', true),
  );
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
    frontmatter = replaceField(frontmatter, 'model', oldModel ?? '"inherit"');

  // Legacy thinking participates in pair comparison, then migrates to effort.
  // An omitted effort is inheritance, even on pre-effort owned definitions.
  const effort = advancesLegacy ? field(next, 'effort') : oldEffort;
  frontmatter = replaceField(frontmatter, 'effort', effort);
  frontmatter = replaceField(frontmatter, 'thinking', undefined);
  const tools = toolOverrides.tools;
  // Roles inherit native default_tools when the operator omitted tools.
  frontmatter = replaceField(
    frontmatter,
    'tools',
    tools ? JSON.stringify(tools.join(', ')) : undefined,
  );
  if (toolOverrides.disallowedTools !== undefined)
    frontmatter = replaceField(
      frontmatter,
      'disallowed_tools',
      JSON.stringify(toolOverrides.disallowedTools.join(', ')),
    );

  return `${frontmatter}${next.slice(end)}`;
}

// @migration-sunset 2027-03-17 pi-tool-aliases
export const RENAMED_TOOLS: ReadonlyMap<string, string> = new Map([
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
  // Never trigger native default tools by emptying an explicit list.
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

// @migration-sunset 2027-03-17 pi-context7
function migrateContext7Grants(
  content: string,
  tools: readonly string[],
): string {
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

function findContext7Conflict(
  role: (typeof PI_SPECIALIST_ROLES)[number],
  installed: PiSpecialistToolOverrides,
  proposed: PiSpecialistToolOverrides,
  projectRoot?: string,
): string | undefined {
  // Even an existing proxy may be removed locally, leaving only the alias.
  if (projectRoot) {
    const removals = projectToolRemovals(projectRoot, piSpecialistName(role));
    const removed = [CONTEXT7_PROXY, ...RETIRED_CONTEXT7_GRANTS].find((name) =>
      selectsContext7Tool(removals, name),
    );
    if (removed) return removed;
  }
  if (installed.tools?.includes(CONTEXT7_PROXY)) return;
  // The proxy dispatches both operations, not just the alias being replaced.
  return (installed.disallowedTools ?? proposed.disallowedTools)?.find(
    (tool) => tool === CONTEXT7_PROXY || RETIRED_CONTEXT7_GRANTS.has(tool),
  );
}

function refreshManagedRole(
  role: (typeof PI_SPECIALIST_ROLES)[number],
  target: string,
  content: string,
  current: string | undefined,
  installed: PiSpecialistToolOverrides,
  diagnostics: string[],
  projectRoot?: string,
): string | undefined {
  if (current !== undefined)
    content = preserveOverrides(content, current, role, installed);
  const proposed = readPiSpecialistToolOverrides(content);
  const tools = proposed.tools ?? [];
  const convertsAlias = tools.some((tool) => RETIRED_CONTEXT7_GRANTS.has(tool));
  const checkProject =
    (role === 'worker' || role === 'designer') &&
    current !== undefined &&
    convertsAlias;
  const context7Conflict =
    convertsAlias || tools.includes(CONTEXT7_PROXY)
      ? findContext7Conflict(
          role,
          installed,
          proposed,
          checkProject ? projectRoot : undefined,
        )
      : undefined;
  if (context7Conflict) {
    diagnostics.push(
      `Skipped Context7 tool grant migration (${target}): ${context7Conflict} is explicitly denied; replacing aliases with ${CONTEXT7_PROXY} could change effective access.`,
    );
    if (current === undefined) return;
    content = current;
  } else if (convertsAlias) content = migrateContext7Grants(content, tools);
  const migrated = migrateManagedTools(content, installed);
  if (migrated === undefined) {
    diagnostics.push(
      `Preserved ${target} unchanged: omitting denied tool replacements would leave the explicit tools list empty.`,
    );
    return;
  }
  return migrated;
}

export function syncPiSpecialists(
  options: PiSpecialistSyncOptions,
): PiSpecialistSyncResult {
  const directories = new Set([
    options.piRoot,
    ...(options.projectRoots ?? []).map(dirname),
  ]);
  const activeProject =
    options.activeProjectRoot && directories.has(options.activeProjectRoot)
      ? options.activeProjectRoot
      : undefined;
  const result = synchronize(options, activeProject);
  for (const dir of directories)
    result.diagnostics.push(...retiredPiSettingsWarnings(dir));
  return result;
}

function synchronize(
  options: PiSpecialistSyncOptions,
  activeProject?: string,
): PiSpecialistSyncResult {
  const { packageRoot, projectRoots = [] } = options;
  // A global installation only consults the currently activated, trusted project.
  const directProject =
    !projectRoots.length &&
    basename(resolve(options.piRoot)) === '.pi' &&
    (!options.globalPiRoot ||
      resolve(options.globalPiRoot) !== resolve(options.piRoot));
  const project = activeProject ?? (directProject ? options.piRoot : undefined);
  const agentsRoot = join(options.piRoot, 'agents');
  const changed: string[] = [];
  const conflicts: string[] = [];
  const diagnostics: string[] = [];
  for (const root of projectRoots) {
    if (!existsSync(root)) continue;
    diagnostics.push(
      `Project-local Pi specialists may shadow package-owned global definitions: ${root}. Prefer the project tool overlay in .pi/subagents.json (agents.<name>.tools); use /subagents-tools Project scope and c to convert a shadowing copy.`,
    );
    // Global synchronization must not retire project files. Report their
    // locations without inspecting or importing their contents.
    try {
      if (lstatSync(root).isDirectory()) {
        for (const filename of readdirSync(root).sort()) {
          if (retiredDefinition(filename))
            diagnostics.push(
              `${PI_RETIRED_MIGRATION_SKIPPED} (${join(root, filename)}): project-local definition outside the selected scope; review manually.`,
            );
        }
      }
    } catch (error) {
      diagnostics.push(
        `${PI_RETIRED_MIGRATION_SKIPPED} (${root}): ${String(error)}`,
      );
    }
  }
  try {
    const prepared: PiPreparedWrite[] = [];
    const retired = readRetiredSources(options.piRoot, conflicts, diagnostics);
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
      else
        diagnostics.push(
          `Preserved obsolete Pi specialist (${target}): no unchanged package digest available; no settings transferred.`,
        );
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
      const target = join(agentsRoot, `${name}.md`);
      const current = existsSync(target)
        ? readFileSync(target, 'utf8')
        : undefined;
      const source = join(packageRoot, 'pi', 'agents', `${name}.md`);
      if (!existsSync(source))
        throw new Error(`Missing package-owned Pi specialist asset: ${source}`);
      const packaged = readFileSync(source, 'utf8');
      if (
        field(packaged, 'name') !== name ||
        !hasPiSpecialistOwnership(packaged)
      )
        throw new Error(`Invalid package-owned Pi specialist asset: ${source}`);
      try {
        const installed =
          current === undefined
            ? {}
            : readPiSpecialistToolOverrides(current, {
                managedSync: true,
                expectedName: name,
              });
        const content = refreshManagedRole(
          role,
          target,
          packaged,
          current,
          installed,
          diagnostics,
          project,
        );
        if (content !== undefined && content !== current)
          prepared.push({ target, content, expectedBefore: current ?? null });
      } catch (error) {
        if (error instanceof UnsafePiToolSequenceError) {
          diagnostics.push(`Preserved ${target} unchanged: ${error.message}`);
          continue;
        }
        diagnostics.push(
          `Preserved ${name} unchanged because its frontmatter override is malformed: ${error instanceof Error ? error.message : String(error)}. Fix the frontmatter explicitly before synchronizing this role.`,
        );
      }
    }
    for (const { name, path } of retired) {
      diagnostics.push(
        `${PI_RETIRED_MIGRATION_PLANNED}${name.slice('thoth-'.length)} (${path}): backup: ${path}.bak; unchanged packaged definition; no settings transferred.`,
      );
    }
    if (options.dryRun) {
      changed.push(
        ...prepared.map(({ target }) => target),
        ...retired.flatMap(({ path }) => [`${path}.bak`, path]),
      );
    } else {
      for (const item of prepared) {
        writePiManagedText(item.target, item.content, item.expectedBefore);
        changed.push(item.target);
      }
      retirePiSources(retired, changed, diagnostics, options);
      for (const name of PI_SPECIALIST_NAMES)
        prunePiManagedBackups(
          join(agentsRoot, `${name}.md`),
          KEPT_SPECIALIST_BACKUPS,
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
