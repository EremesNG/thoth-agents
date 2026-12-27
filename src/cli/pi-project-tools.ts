import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseDocument } from 'yaml';
import type { PiSpecialistName } from '../harness/pi-specialists';
import { assertSafePiManagedPath } from './pi-managed-write';

function object(value: unknown, key: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error(`${key} must be an object.`);
  return value as Record<string, unknown>;
}

// @migration-sunset 2027-03-17 pi-context7
/** A project-local denial must survive conversion of a legacy Context7 grant. */
export function projectToolRemovals(
  projectRoot: string,
  name: PiSpecialistName,
): string[] {
  const path = join(projectRoot, 'subagents.json');
  if (!existsSync(path)) return [];
  assertSafePiManagedPath(path);
  const text = new TextDecoder('utf-8', {
    fatal: true,
    ignoreBOM: true,
  }).decode(readFileSync(path));
  const config = object(JSON.parse(text), 'subagents.json');
  const parsed = parseDocument(text, { schema: 'json', uniqueKeys: true });
  if (parsed.errors.length || parsed.warnings.length)
    throw new Error('Duplicate keys or ambiguous project configuration.');
  if (config.agents === undefined) return [];
  const agents = object(config.agents, 'agents');
  if (
    Object.keys(agents).some(
      (key) => key.trim().toLowerCase() === name && key !== name,
    )
  )
    throw new Error('Ambiguous project agent names.');
  if (agents[name] === undefined) return [];
  const agent = object(agents[name], name);
  if (agent.tools === undefined) return [];
  const value = object(agent.tools, `${name}.tools`).remove;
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
    throw new Error('Invalid tools.remove patterns.');
  return value;
}
