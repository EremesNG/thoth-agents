import { createHash, randomUUID } from 'node:crypto';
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
  writePiManagedText,
} from './pi-managed-write';
import {
  migratePiProjectTools,
  projectWorkerRemovals,
} from './pi-project-tools';
import {
  matchesRetiredPiBody,
  PI_RETIRED_MIGRATION_SKIPPED,
  PI_WORKER_MIGRATION_LOCK,
  PI_WORKER_TOOL_SOURCES,
  retiredDefinition,
} from './pi-retired-tools';
import {
  assertPiProxySafe,
  CONTEXT7_PROXY,
  type PiSpecialistToolOverrides,
  RETIRED_CONTEXT7_GRANTS,
  readNativePiWorker,
  readPiSpecialistToolOverrides,
  replaceToolsField,
  selectsContext7Tool,
  UnsafePiToolSequenceError,
} from './pi-tool-config';
export { migratePiProjectTools };

// @migration-sunset 2027-03-17 pi-retired-defs
export const PI_RETIRED_MIGRATION_PLANNED =
  'Planned migration for retired role ';
// @migration-sunset 2027-03-17 pi-obsolete
const OBSOLETE_PI_SPECIALIST_NAMES = ['thoth-quick', 'thoth-deep'] as const;

interface PiRetiredSource {
  name: string;
  path: string;
  bytes: Buffer;
  grants?: string[];
}

function readRetiredSources(
  piRoot: string,
  conflicts: string[],
  diagnostics: string[],
  workerOnly = false,
): PiRetiredSource[] {
  const sources: PiRetiredSource[] = [];
  const liveNames = new Set<string>();
  const duplicates = new Set<string>();
  let shadowWorker: string | undefined;
  for (const dir of ['agents', 'subagents']) {
    const root = join(piRoot, dir);
    if (!existsSync(root)) continue;
    for (const filename of readdirSync(root).sort()) {
      if (
        filename.endsWith('.md') &&
        filename.slice(0, -3).trim().toLowerCase() === 'thoth-worker' &&
        (dir !== 'agents' || filename !== 'thoth-worker.md')
      )
        shadowWorker = join(root, filename);
      const definition = retiredDefinition(filename);
      if (!definition) continue;
      const { name, live, shippedDigest } = definition;
      const workerSource = PI_WORKER_TOOL_SOURCES.includes(name);
      if (workerOnly && (!workerSource || !live)) continue;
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
        if (
          !live &&
          (digest === shippedDigest ||
            (workerSource && matchesRetiredPiBody(name, text)))
        )
          continue;
        const { tools } = readPiSpecialistToolOverrides(text, {
          requireOwnership: workerSource,
          retired: true,
          expectedName: name,
        });
        if (
          !live ||
          (workerSource
            ? !matchesRetiredPiBody(name, text)
            : digest !== shippedDigest) ||
          filename !== `${name}.md` ||
          lstatSync(`${path}.bak`, { throwIfNoEntry: false })
        ) {
          diagnostics.push(
            `${PI_RETIRED_MIGRATION_SKIPPED} (${path}): ${live ? 'edited or ambiguous definition' : 'backup'} preserved; settings were not transferred.`,
          );
          continue;
        }
        if (workerSource && !tools?.length)
          throw new Error(
            'Missing or inherited tools; preserved for manual review.',
          );
        sources.push({
          name,
          path,
          bytes,
          grants: workerSource ? tools : undefined,
        });
      } catch (error) {
        diagnostics.push(
          `${PI_RETIRED_MIGRATION_SKIPPED} (${path}): ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }
  return sources.filter(({ name, path, grants }) => {
    if (grants && shadowWorker) {
      diagnostics.push(
        `${PI_RETIRED_MIGRATION_SKIPPED} (${path}): ambiguous Worker definition at ${shadowWorker}; preserved for manual review.`,
      );
      return false;
    }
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
export interface PiToolMigrationOptions {
  piRoot: string;
  globalPiRoot?: string;
  dryRun?: boolean;

  /** Test-only seam for exercising replacement races before retirement. */
  beforeRetireForTest?: () => void;
  beforeRemoveForTest?: (target: string) => void;
}

export interface PiSpecialistSyncOptions extends PiToolMigrationOptions {
  packageRoot: string;
  projectRoots?: readonly string[];
  /** Current trusted project's .pi directory, only during native activation. */
  activeProjectRoot?: string;
}

interface PiPreparedWrite {
  target: string;
  content: string;
  expectedBefore: string | null;
}

function verifyWorker(worker: PiPreparedWrite): void {
  assertSafePiManagedPath(worker.target);
  if (!readFileSync(worker.target).equals(Buffer.from(worker.content)))
    throw new Error(`Worker changed before retirement: ${worker.target}`);
}

// Two writers can observe identical Worker bytes even when only one of them
// committed retirement. Serialize grant writes through compensation, and
// recheck preflight snapshots inside the lock before publishing any grants.
function withWorkerMigrationLock(
  piRoot: string,
  sources: PiRetiredSource[],
  diagnostics: string[],
  commit: () => void,
): void {
  const path = join(piRoot, PI_WORKER_MIGRATION_LOCK);
  const owner = `${process.pid}:${randomUUID()}`;
  assertSafePiManagedPath(path);
  writeFileSync(path, owner, { flag: 'wx', mode: 0o600 });
  try {
    for (const source of sources) {
      assertSafePiManagedPath(source.path);
      if (
        !readFileSync(source.path).equals(source.bytes) ||
        lstatSync(`${source.path}.bak`, { throwIfNoEntry: false })
      )
        throw new Error(
          `Managed Pi obsolete role changed before migration: ${source.path}`,
        );
    }
    commit();
  } finally {
    try {
      assertSafePiManagedPath(path);
      if (readFileSync(path, 'utf8') === owner) rmSync(path);
      else
        diagnostics.push(
          `${PI_RETIRED_MIGRATION_SKIPPED} (${path}): migration lock changed and was preserved.`,
        );
    } catch (error) {
      diagnostics.push(
        `${PI_RETIRED_MIGRATION_SKIPPED} (${path}): could not release migration lock: ${String(error)}`,
      );
    }
  }
}

function retirePiSources(
  sources: PiRetiredSource[],
  changed: string[],
  diagnostics: string[],
  options: PiToolMigrationOptions,
  worker?: PiPreparedWrite,
): void {
  const journal: PiRetiredSource[] = [];
  try {
    options.beforeRetireForTest?.();
    if (worker) verifyWorker(worker);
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
      options.beforeRemoveForTest?.(target);
      assertSafePiManagedPath(target);
      assertSafePiManagedPath(backup);
      if (
        !readFileSync(target).equals(bytes) ||
        !readFileSync(backup).equals(bytes)
      )
        throw new Error(`Pi obsolete role changed after backup: ${target}`);
      if (worker) verifyWorker(worker);
      rmSync(target);
      changed.push(target);
    }
    if (worker) verifyWorker(worker);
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
    if (worker && changed.includes(worker.target)) {
      try {
        verifyWorker(worker);
        if (worker.expectedBefore === null) rmSync(worker.target);
        else
          writePiManagedText(
            worker.target,
            worker.expectedBefore,
            worker.content,
          );
        changed.splice(changed.indexOf(worker.target), 1);
      } catch (rollbackError) {
        diagnostics.push(
          `Pi Worker rollback incomplete (${worker.target}): ${String(rollbackError)}`,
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
  // Both roles inherit native default_tools when the operator omitted tools.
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
  installed: PiSpecialistToolOverrides,
  proposed: PiSpecialistToolOverrides,
  projectRoot?: string,
): string | undefined {
  // A transferred alias can first reach this upgrade on a later activation.
  // Even an existing proxy may be removed locally, leaving only the alias.
  if (projectRoot) {
    const removals = projectWorkerRemovals(projectRoot);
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
    role === 'worker' && current !== undefined && convertsAlias;
  const context7Conflict =
    convertsAlias || tools.includes(CONTEXT7_PROXY)
      ? findContext7Conflict(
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

// @migration-sunset 2027-03-17 pi-worker-tools
function appendWorkerGrants(
  content: string,
  incoming: readonly string[],
  current: string | undefined,
  projectRoot?: string,
): string {
  const before = readNativePiWorker(content);
  if (!before.tools?.length) throw new Error('Worker inherits default tools.');
  const raw = readPiSpecialistToolOverrides(content, {
    managedSync: true,
  }).tools;
  if (!raw) throw new Error('Missing explicit Worker tools.');
  const expected = [...new Set([...before.tools, ...incoming])];
  const additions = expected.slice(before.tools.length);
  const candidate = additions.length
    ? replaceToolsField(content, [...raw, ...additions])
    : content;
  const after = readNativePiWorker(candidate);
  if (
    JSON.stringify(after.tools) !== JSON.stringify(expected) ||
    JSON.stringify(after.disallowedTools) !==
      JSON.stringify(before.disallowedTools)
  )
    throw new Error(
      'The native loader would reinterpret the merged tool list.',
    );
  // Full sync can already have substituted the proxy for a legacy alias.
  // Check the final result against the installed grants, not that intermediate list.
  const installed =
    current !== undefined && current !== content
      ? readNativePiWorker(current)
      : before;
  const grants = after.tools ?? [];
  const removals =
    projectRoot && selectsContext7Tool(grants, CONTEXT7_PROXY)
      ? projectWorkerRemovals(projectRoot)
      : [];
  assertPiProxySafe(installed, grants, removals);
  return candidate;
}

// Selective migration does not refresh packaged prompts, models or other roles.
export function migratePiWorkerTools(
  options: PiToolMigrationOptions,
): PiSpecialistSyncResult {
  return synchronize(options);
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
  const result = synchronize(
    options,
    options.packageRoot,
    options.projectRoots,
    activeProject,
  );
  if (result.success && activeProject) {
    const overlay = migratePiProjectTools({
      piRoot: activeProject,
      globalPiRoot: options.globalPiRoot ?? options.piRoot,
      workerPiRoot: options.piRoot,
      dryRun: options.dryRun,
    });
    result.changed.push(...overlay.changed);
    result.diagnostics.push(...overlay.diagnostics);
  }
  for (const dir of directories)
    result.diagnostics.push(...retiredPiSettingsWarnings(dir));
  return result;
}

function synchronize(
  options: PiToolMigrationOptions,
  packageRoot?: string,
  projectRoots: readonly string[] = [],
  activeProject?: string,
): PiSpecialistSyncResult {
  // Assisted and selective project migrations target .pi directly. A global
  // installation only consults the currently activated, trusted project.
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
    let retired = readRetiredSources(
      options.piRoot,
      conflicts,
      diagnostics,
      packageRoot === undefined,
    );
    const incoming = PI_WORKER_TOOL_SOURCES.flatMap(
      (name) => retired.find((source) => source.name === name)?.grants ?? [],
    );
    let worker: PiPreparedWrite | undefined;
    if (
      packageRoot === undefined &&
      incoming.length === 0 &&
      conflicts.length === 0
    )
      return { success: true, changed, conflicts, diagnostics };
    // Preflight every write and retirement before mutating anything. A role
    // filename alone is never ownership evidence.
    for (const name of packageRoot !== undefined
      ? PI_SPECIALIST_NAMES
      : ['thoth-worker']) {
      const target = join(agentsRoot, `${name}.md`);
      assertSafePiManagedPath(target);
      if (existsSync(target)) {
        const current = readFileSync(target, 'utf8');
        if (!hasPiSpecialistOwnership(current)) conflicts.push(target);
      }
    }
    for (const name of packageRoot !== undefined
      ? OBSOLETE_PI_SPECIALIST_NAMES
      : []) {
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
      const merging = name === 'thoth-worker' && incoming.length > 0;
      if (packageRoot === undefined && !merging) continue;
      const target = join(agentsRoot, `${name}.md`);
      const current = existsSync(target)
        ? readFileSync(target, 'utf8')
        : undefined;
      let content = current;
      if (packageRoot !== undefined) {
        const source = join(packageRoot, 'pi', 'agents', `${name}.md`);
        if (!existsSync(source))
          throw new Error(
            `Missing package-owned Pi specialist asset: ${source}`,
          );
        content = readFileSync(source, 'utf8');
        if (
          field(content, 'name') !== name ||
          !hasPiSpecialistOwnership(content)
        )
          throw new Error(
            `Invalid package-owned Pi specialist asset: ${source}`,
          );
      }
      if (content === undefined) continue;
      try {
        const installed =
          current === undefined
            ? {}
            : readPiSpecialistToolOverrides(current, {
                managedSync: true,
                requireOwnership: merging,
                expectedName: name,
              });
        if (packageRoot !== undefined) {
          content = refreshManagedRole(
            role,
            target,
            content,
            current,
            installed,
            diagnostics,
            project,
          );
          if (content === undefined) continue;
        }
        if (merging) {
          try {
            content = appendWorkerGrants(content, incoming, current, project);
          } catch (error) {
            diagnostics.push(
              `${PI_RETIRED_MIGRATION_SKIPPED} (${target}): ${String(error)}`,
            );
            if (current === undefined)
              prepared.push({ target, content, expectedBefore: null });
            continue;
          }
          worker = { target, content, expectedBefore: current ?? null };
        }
      } catch (error) {
        if (error instanceof UnsafePiToolSequenceError) {
          diagnostics.push(`Preserved ${target} unchanged: ${error.message}`);
          continue;
        }
        diagnostics.push(
          `Preserved ${name} unchanged because its frontmatter override is malformed: ${error instanceof Error ? error.message : String(error)}. Fix the frontmatter explicitly before synchronizing this role.`,
        );
        continue;
      }
      if (!merging && content !== current)
        prepared.push({ target, content, expectedBefore: current ?? null });
    }
    if (!worker && incoming.length) {
      for (const { path, grants } of retired)
        if (grants)
          diagnostics.push(
            `${PI_RETIRED_MIGRATION_SKIPPED} (${path}): cannot safely resolve Worker tools; live definition preserved.`,
          );
      retired = retired.filter((source) => !source.grants);
    }
    for (const { name, path, grants } of retired) {
      diagnostics.push(
        `${PI_RETIRED_MIGRATION_PLANNED}${name.slice('thoth-'.length)} (${path}): backup: ${path}.bak; ${grants ? 'only positive tools merged into Worker' : 'unchanged packaged definition; no settings transferred'}.`,
      );
    }
    if (worker && worker.content !== worker.expectedBefore)
      prepared.push(worker);
    if (options.dryRun) {
      changed.push(
        ...prepared.map(({ target }) => target),
        ...retired.flatMap(({ path }) => [`${path}.bak`, path]),
      );
    } else {
      const commit = () => {
        for (const item of prepared) {
          writePiManagedText(item.target, item.content, item.expectedBefore);
          changed.push(item.target);
        }
        retirePiSources(retired, changed, diagnostics, options, worker);
      };
      if (worker)
        withWorkerMigrationLock(options.piRoot, retired, diagnostics, commit);
      else commit();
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
