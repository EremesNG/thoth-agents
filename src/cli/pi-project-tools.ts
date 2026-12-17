import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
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
  PI_WORKER_TOOL_SOURCES,
} from './pi-retired-tools';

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

function mergeOverlay(text: string): string | undefined {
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
  if (config.agents === undefined) return;
  const agents = object(config.agents, 'agents');
  const sources = PI_WORKER_TOOL_SOURCES.filter((name) =>
    Object.hasOwn(agents, name),
  );
  if (!sources.length) return;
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
  const incoming = new Set<string>();
  let consumed = false;
  for (const name of sources) {
    const agent = object(agents[name], name);
    if (agent.tools === undefined) continue;
    const tools = object(agent.tools, `${name}.tools`);
    if (tools.add === undefined) continue;
    for (const pattern of patterns(tools, 'add')) incoming.add(pattern);
    patterns(tools, 'remove');
    consumed = true;
    delete tools.add;
    delete tools.remove;
    if (!Object.keys(tools).length) delete agent.tools;
    if (!Object.keys(agent).length) delete agents[name];
  }
  if (!consumed) return;
  const worker = object(
    agents['thoth-worker'] === undefined ? {} : agents['thoth-worker'],
    'thoth-worker',
  );
  const tools = object(
    worker.tools === undefined ? {} : worker.tools,
    'thoth-worker.tools',
  );
  const add = patterns(tools, 'add');
  patterns(tools, 'remove');
  if (incoming.size) {
    for (const grant of add) incoming.delete(grant);
    tools.add = [...add, ...incoming];
    worker.tools = tools;
    agents['thoth-worker'] = worker;
  }
  return `${JSON.stringify(config, null, 2)}\n`;
}

/** Only call for the current trusted project's .pi directory. */
export function migratePiProjectTools(
  options: PiToolMigrationOptions,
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
    assertSafePiManagedPath(path);
    const before = new TextDecoder('utf-8', {
      fatal: true,
      ignoreBOM: true,
    }).decode(readFileSync(path));
    const content = mergeOverlay(before);
    if (!content) return result;
    if (!options.dryRun) {
      options.beforeRetireForTest?.();
      // A single backed-up replacement commits grants and retirement together.
      writePiManagedText(path, content, before);
    }
    result.changed.push(path);
  } catch (error) {
    result.success = false;
    result.error = `${PI_RETIRED_MIGRATION_SKIPPED} (${path}): ${String(error)}`;
    result.diagnostics.push(result.error);
  }
  return result;
}
