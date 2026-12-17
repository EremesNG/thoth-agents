import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkEditorNumbers, replaceScopedJson } from '../scoped-json.js';
import {
  SPECIALIST_ROLES,
  type SpecialistRole,
  type ToolScope,
  type ToolsDocument,
  type ToolsRevision,
  type ToolsSnapshot,
  type ToolsState,
} from './types.js';
import {
  isJsonObject,
  parseActionOverrides,
  parseToolsDocument,
  parseToolsRoles,
  validateSpecialistRole,
} from './validation.js';

export type ToolsOverrideStoreOptions = {
  cwd: string;
  configDir?: string;
  homeDir?: string;
  env?: Record<string, string | undefined>;
  paths?: { global: string; project: string };
  warn?: (message: string) => void;
};

function globalConfigDir(options: ToolsOverrideStoreOptions): string {
  const env = options.env ?? process.env;
  return (
    options.configDir ??
    (env.OPENCODE_CONFIG_DIR?.trim() ||
      path.join(
        env.XDG_CONFIG_HOME ||
          path.join(options.homeDir ?? os.homedir(), '.config'),
        'opencode',
      ))
  );
}

export function toolsOverridePaths(options: ToolsOverrideStoreOptions): {
  global: string;
  project: string;
} {
  if (options.paths) return { ...options.paths };
  return {
    global: path.join(globalConfigDir(options), 'thoth', 'tools.json'),
    project: path.join(options.cwd, '.opencode', 'thoth', 'tools.json'),
  };
}

const emptyDocument = (): ToolsDocument => ({ version: 1, roles: {} });
const revisionOf = (raw: Buffer | null): ToolsRevision =>
  raw === null ? 'missing' : createHash('sha256').update(raw).digest('hex');

const decodeText = (raw: Buffer): string =>
  new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw);
const decodeJson = (raw: Buffer): unknown => JSON.parse(decodeText(raw));
const encodeJson = (value: unknown): Buffer =>
  Buffer.from(
    `${JSON.stringify(value, null, 2)}
`,
    'utf8',
  );

export class ToolsConflictError extends Error {
  readonly code = 'TOOLS_CONFLICT';
  constructor(readonly scope: ToolScope) {
    super(`Tools changed on disk: ${scope}; reload before saving.`);
    this.name = 'ToolsConflictError';
  }
}

/** Synchronous host-neutral store with per-file optimistic revisions. */
export class ToolsOverrideStore {
  readonly paths: { global: string; project: string };
  private readonly scopeRoots: Record<ToolScope, string>;
  constructor(private readonly options: ToolsOverrideStoreOptions) {
    this.paths = toolsOverridePaths(options);
    this.scopeRoots = {
      global: globalConfigDir(options),
      project: options.cwd,
    };
  }

  private raw(scope: ToolScope): Buffer | null {
    try {
      return fs.readFileSync(this.paths[scope]);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  read(scope: ToolScope): ToolsSnapshot {
    const warnings: string[] = [];
    let raw: Buffer | null = null;
    let document = emptyDocument();
    try {
      raw = this.raw(scope);
      if (raw !== null) {
        document = parseToolsDocument(decodeJson(raw), warnings);
        for (const [index, message] of warnings.entries())
          warnings[index] = `${message} (${scope}: ${this.paths[scope]})`;
      }
    } catch (error) {
      warnings.push(`Cannot read tools ${this.paths[scope]}: ${String(error)}`);
    }
    for (const warning of warnings) this.options.warn?.(warning);
    return { document, revision: revisionOf(raw), warnings };
  }

  resolve(): ToolsState {
    const global = this.read('global');
    const project = this.read('project');
    const effective: ToolsState['effective'] = {};
    for (const role of SPECIALIST_ROLES) {
      const globalRules = global.document.roles[role]?.overrides ?? [];
      const projectRules = project.document.roles[role]?.overrides ?? [];
      if (globalRules.length || projectRules.length) {
        effective[role] = {
          origin: projectRules.length ? 'project' : 'global',
          projectStart: globalRules.length,
          overrides: [...globalRules, ...projectRules],
        };
      }
    }
    return {
      global,
      project,
      effective,
      warnings: [...global.warnings, ...project.warnings],
    };
  }

  /** Startup and refresh never rewrite either scope or replay retired grants. */
  refresh(): ToolsState {
    return this.resolve();
  }

  private mutate(
    scope: ToolScope,
    role: SpecialistRole,
    baseRevision: ToolsRevision,
    update: (roles: Record<string, unknown>) => void,
  ): ToolsSnapshot {
    validateSpecialistRole(role);
    const raw = this.raw(scope);
    if (revisionOf(raw) !== baseRevision) throw new ToolsConflictError(scope);
    // Unlike tolerant runtime reads, mutation must never erase an invalid file.
    if (raw) checkEditorNumbers(raw);
    const document = raw === null ? emptyDocument() : decodeJson(raw);
    parseToolsDocument(document);
    // Preserve unknown keys, including retired settings.
    update(parseToolsRoles(document));
    replaceScopedJson(
      this.scopeRoots[scope],
      this.paths,
      scope,
      encodeJson(document),
      () => {
        if (revisionOf(this.raw(scope)) !== baseRevision)
          throw new ToolsConflictError(scope);
      },
    );
    return this.read(scope);
  }

  /** Save ordered rules losslessly, including duplicates; other roles survive. */
  save(
    scope: ToolScope,
    role: SpecialistRole,
    overrides: unknown,
    baseRevision: ToolsRevision,
  ): ToolsSnapshot {
    const next = parseActionOverrides(overrides);
    return this.mutate(scope, role, baseRevision, (roles) => {
      const entry = roles[role];
      if (isJsonObject(entry)) entry.overrides = next;
      else roles[role] = { overrides: next };
    });
  }

  /** Remove a scope's role entry (project reset resumes global inheritance). */
  reset(
    scope: ToolScope,
    role: SpecialistRole,
    baseRevision: ToolsRevision,
  ): ToolsSnapshot {
    return this.mutate(scope, role, baseRevision, (roles) => {
      delete roles[role];
    });
  }
}
