import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseDocument } from 'yaml';
import {
  assertSafePiManagedPath,
  writePiManagedText,
} from './pi-managed-write';
import type {
  PiSpecialistSyncResult,
  PiToolMigrationOptions,
} from './pi-resources';
import {
  PI_RETIRED_MIGRATION_SKIPPED,
  PI_WORKER_MIGRATION_LOCK,
  PI_WORKER_TOOL_SOURCES,
} from './pi-retired-tools';
import { assertPiProxySafe, readNativePiWorker } from './pi-tool-config';

// @migration-sunset 2027-03-17 pi-project-tools
export interface PiProjectToolMigrationOptions extends PiToolMigrationOptions {
  /** Global definitions are still visible to a project-local package. */
  globalPiRoot: string;
  /** Only the canonical Worker in the active installation may receive grants. */
  workerPiRoot?: string;
}

interface OverlayPlan {
  content: string;
  sources: string[];
  existing: string[];
  incoming: string[];
  removals: string[];
}

// Mirror the native loader's filename identity and four search directories.
// A surviving role still relies on its overlay, especially tools.remove.
function verifyOverlayRoles(
  options: PiProjectToolMigrationOptions,
  plan: OverlayPlan,
): void {
  const project = resolve(options.piRoot);
  const global = resolve(options.globalPiRoot);
  const active = resolve(options.workerPiRoot ?? global);
  if (active !== project && active !== global)
    throw new Error('Unknown active Worker scope.');
  const worker = join(active, 'agents', 'thoth-worker.md');
  let discoveredWorker = false;
  for (const root of new Set([global, project])) {
    const lock = join(root, PI_WORKER_MIGRATION_LOCK);
    if (existsSync(lock))
      throw new Error(`Worker retirement is unresolved: ${lock}`);
    for (const kind of ['agents', 'subagents']) {
      const dir = join(root, kind);
      if (!existsSync(dir)) continue;
      assertSafePiManagedPath(join(dir, 'thoth-worker.md'));
      for (const file of readdirSync(dir)) {
        if (!file.endsWith('.md')) continue;
        const name = file.slice(0, -3).trim().toLowerCase();
        const path = join(dir, file);
        if (path === worker) discoveredWorker = true;
        if (plan.sources.includes(name))
          throw new Error(`Live definition still uses this overlay: ${path}`);
        if (
          name === 'thoth-worker' &&
          path !== worker &&
          (root === project || root === active)
        )
          throw new Error(`Shadowing Worker definition: ${path}`);
      }
    }
  }
  // On case-insensitive filesystems a direct read can open .MD, which Pi
  // ignores. Never migrate onto a different lower-priority definition.
  if (!discoveredWorker)
    throw new Error(
      `Native Pi discovery did not find the managed Worker: ${worker}`,
    );
  assertSafePiManagedPath(worker);
  const installed = readNativePiWorker(readFileSync(worker, 'utf8'));
  assertPiProxySafe(
    { ...installed, tools: [...(installed.tools ?? []), ...plan.existing] },
    plan.incoming,
    plan.removals,
  );
}

function object(value: unknown, key: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error(`${key} must be an object.`);
  return value as Record<string, unknown>;
}

function patterns(
  tools: Record<string, unknown>,
  key: 'add' | 'remove',
): string[] {
  const value = tools[key];
  if (value === undefined) return [];
  if (
    !Array.isArray(value) ||
    value.some(
      (pattern) =>
        typeof pattern !== 'string' ||
        !pattern.trim() ||
        pattern.trim() === '@active',
    )
  )
    throw new Error(`Invalid tools.${key} patterns.`);
  return value;
}

function overlayAgents(text: string) {
  const config = object(
    JSON.parse(text, (_key, value: unknown) => {
      if (
        typeof value === 'number' &&
        (!Number.isFinite(value) ||
          (Number.isInteger(value) && !Number.isSafeInteger(value)))
      )
        throw new Error('Unsafe numeric value; refusing a lossy JSON rewrite.');
      return value;
    }),
    'subagents.json',
  );
  const agents =
    config.agents === undefined ? {} : object(config.agents, 'agents');
  // JSON.parse silently accepts duplicate keys. Refuse an ambiguous rewrite.
  const parsed = parseDocument(text, { schema: 'json', uniqueKeys: true });
  if (parsed.errors.length || parsed.warnings.length)
    throw new Error('Duplicate keys or ambiguous project configuration.');
  const names = [...PI_WORKER_TOOL_SOURCES, 'thoth-worker'];
  if (
    Object.keys(agents).some(
      (key) => names.includes(key.trim().toLowerCase()) && !names.includes(key),
    )
  )
    throw new Error('Ambiguous project agent names.');
  return { config, agents };
}

function workerOverlay(agents: Record<string, unknown>) {
  const worker = object(
    agents['thoth-worker'] === undefined ? {} : agents['thoth-worker'],
    'thoth-worker',
  );
  const tools = object(
    worker.tools === undefined ? {} : worker.tools,
    'thoth-worker.tools',
  );
  return { worker, tools, removals: patterns(tools, 'remove') };
}

function readOverlay(path: string): string {
  assertSafePiManagedPath(path);
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
    readFileSync(path),
  );
}

/** A project may deny an operation without having any retired JSON entries. */
export function projectWorkerRemovals(projectRoot: string): string[] {
  const path = join(projectRoot, 'subagents.json');
  if (!existsSync(path)) return [];
  const { agents } = overlayAgents(readOverlay(path));
  return workerOverlay(agents).removals;
}

function mergeOverlay(text: string): OverlayPlan | undefined {
  const { config, agents } = overlayAgents(text);
  const incoming = new Set<string>();
  const consumed: string[] = [];
  for (const name of PI_WORKER_TOOL_SOURCES) {
    if (!Object.hasOwn(agents, name)) continue;
    const agent = object(agents[name], name);
    if (agent.tools === undefined) continue;
    const tools = object(agent.tools, `${name}.tools`);
    if (tools.add === undefined) continue;
    for (const pattern of patterns(tools, 'add')) incoming.add(pattern);
    patterns(tools, 'remove');
    consumed.push(name);
    delete tools.add;
    delete tools.remove;
    if (!Object.keys(tools).length) delete agent.tools;
    if (!Object.keys(agent).length) delete agents[name];
  }
  if (!consumed.length) return;
  const { worker, tools, removals } = workerOverlay(agents);
  const add = patterns(tools, 'add');
  if (incoming.size) {
    for (const grant of add) incoming.delete(grant);
    tools.add = [...add, ...incoming];
    worker.tools = tools;
    agents['thoth-worker'] = worker;
  }
  return {
    content: `${JSON.stringify(config, null, 2)}\n`,
    sources: consumed,
    existing: add,
    removals,
    incoming: [...incoming],
  };
}

/** Only call for the current trusted project's .pi directory. */
export function migratePiProjectTools(
  options: PiProjectToolMigrationOptions,
): PiSpecialistSyncResult {
  const path = join(options.piRoot, 'subagents.json');
  const result: PiSpecialistSyncResult = {
    success: true,
    changed: [],
    conflicts: [],
    diagnostics: [],
  };
  try {
    if (!existsSync(path)) return result;
    const before = readOverlay(path);
    const plan = mergeOverlay(before);
    if (!plan) return result;
    if (!options.dryRun) options.beforeRetireForTest?.();
    verifyOverlayRoles(options, plan);
    if (!options.dryRun) {
      // A single backed-up replacement commits grants and retirement together.
      writePiManagedText(path, plan.content, before);
    }
    result.changed.push(path);
  } catch (error) {
    result.success = false;
    result.error = `${PI_RETIRED_MIGRATION_SKIPPED} (${path}): ${String(error)}`;
    result.diagnostics.push(result.error);
  }
  return result;
}
