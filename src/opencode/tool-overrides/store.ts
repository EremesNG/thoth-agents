import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { planToolsMigration } from './migration.js';
import {
  type ActionOverride,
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
  explorerBaseRules?: readonly ActionOverride[];
  /**
   * Checked on every refresh. While true the global file is read-only: it still
   * overlays, but is never migrated or rewritten by startup or refresh.
   */
  projectScoped?: () => boolean;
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

const SCOPES = ['global', 'project'] as const;
const decodeText = (raw: Buffer): string =>
  new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw);
const decodeJson = (raw: Buffer): unknown => JSON.parse(decodeText(raw));
const encodeJson = (value: unknown): Buffer =>
  Buffer.from(
    `${JSON.stringify(value, null, 2)}
`,
    'utf8',
  );

// Compare exact decimal values without requiring the same spelling (1e3 == 1000).
function decimalValue(token: string): string {
  const sign = token.startsWith('-') ? '-' : '';
  const [mantissa, exponent = '0'] = token.slice(sign.length).split(/[eE]/);
  const [integer, fraction = ''] = mantissa.split('.');
  const digits = `${integer}${fraction}`.replace(/^0+/, '');
  if (!digits) return `${sign}0`;
  let end = digits.length;
  while (digits[end - 1] === '0') end--;
  return `${sign}${digits.slice(0, end)}e${Number(exponent) - fraction.length + digits.length - end}`;
}

function checkMigrationNumbers(raw: Buffer): void {
  JSON.parse(
    decodeText(raw),
    (key, value: unknown, context?: { source?: string }) => {
      if (
        typeof value === 'number' &&
        (!Number.isFinite(value) ||
          !context?.source ||
          decimalValue(context.source) !== decimalValue(String(value)))
      )
        throw new Error(
          `Cannot round-trip JSON number at key ${JSON.stringify(key)}`,
        );
      return value;
    },
  );
}

function isWithin(root: string, file: string): boolean {
  const relative = path.relative(root, file);
  return (
    relative !== '' &&
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

function migrationPath(root: string, file: string): string {
  const outside = () => new Error(`Target is outside tools scope ${root}`);
  if (!isWithin(root, file)) throw outside();
  const realRoot = fs.realpathSync.native(root);
  for (let entry = path.resolve(file); ; entry = path.dirname(entry)) {
    if (fs.lstatSync(entry).isSymbolicLink())
      throw new Error(`Refusing linked migration path ${entry}`);
    if (path.relative(root, entry) === '') break;
  }
  const realFile = fs.realpathSync.native(file);
  if (!isWithin(realRoot, realFile)) throw outside();
  return realFile;
}

function isUnchangedDirectory(directory: string): boolean {
  try {
    return fs.realpathSync.native(directory) === directory;
  } catch {
    return false;
  }
}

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
      if (raw !== null)
        document = parseToolsDocument(decodeJson(raw), warnings);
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

  /** Migrate on context init/refresh, not on read-only RPC previews. */
  refresh(): ToolsState {
    // Both scopes participate in the deny/ask overlap check, even when only
    // one scope contains a legacy entry. Unreadable scopes cannot be compared.
    const captured = SCOPES.map((scope) => {
      let raw: Buffer | null | undefined;
      try {
        raw = this.raw(scope);
        if (raw === null) return { scope, raw };
        const value = decodeJson(raw);
        const explorer =
          parseToolsDocument(value).roles.explorer?.overrides ?? [];
        return { scope, raw, value, explorer };
      } catch {
        // resolve() reports read/validation diagnostics at the end of refresh.
        return { scope, raw };
      }
    });
    const restrictions = [
      ...(this.options.explorerBaseRules ?? []),
      ...captured.flatMap(({ explorer = [] }) => explorer),
    ].filter(({ effect }) => effect !== 'allow');
    const warnings: string[] = [];
    const globalReadOnly = this.options.projectScoped?.() === true;
    for (const entry of captured) {
      if (!entry.explorer || !entry.raw) continue;
      const { scope } = entry;
      if (scope === 'global' && globalReadOnly) continue;
      const file = this.paths[scope];
      if (
        scope === 'project' &&
        path.resolve(file) === path.resolve(this.paths.global)
      )
        continue;
      try {
        const migration = planToolsMigration(
          file,
          entry.value,
          entry.explorer,
          restrictions,
        );
        if (!migration) continue;
        checkMigrationNumbers(entry.raw);
        const next = encodeJson(migration.value);
        this.replace(
          scope,
          next,
          () => {
            // Re-check the other scope first, then the target immediately before rename.
            for (const expected of [
              ...captured.filter((item) => item !== entry),
              entry,
            ]) {
              if (expected.raw === undefined)
                throw new Error(
                  `Cannot verify ${this.paths[expected.scope]} before migration`,
                );
              const current = this.raw(expected.scope);
              if (
                current === null
                  ? expected.raw !== null
                  : !expected.raw?.equals(current)
              )
                throw new ToolsConflictError(expected.scope);
            }
          },
          this.scopeRoots[scope],
        );
        entry.raw = next;
        warnings.push(migration.warning);
      } catch (error) {
        warnings.push(
          `Cannot migrate retired role librarian (${file}): ${String(error)}`,
        );
      }
    }
    for (const warning of warnings) this.options.warn?.(warning);
    const state = this.resolve();
    return { ...state, warnings: [...warnings, ...state.warnings] };
  }

  private replace(
    scope: ToolScope,
    next: Buffer,
    compare: () => void,
    migrationRoot?: string,
  ): void {
    const configuredFile = this.paths[scope];
    const file =
      migrationRoot === undefined
        ? configuredFile
        : migrationPath(migrationRoot, configuredFile);
    const temp = `${file}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temp, next, { flag: 'wx' });
      compare();
      if (
        migrationRoot !== undefined &&
        migrationPath(migrationRoot, configuredFile) !== file
      )
        throw new ToolsConflictError(scope);
      fs.renameSync(temp, file);
    } finally {
      // Don't follow a replaced parent to remove a temp file after aborting.
      if (
        (migrationRoot === undefined ||
          isUnchangedDirectory(path.dirname(temp))) &&
        fs.existsSync(temp)
      )
        fs.unlinkSync(temp);
    }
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
    const document = raw === null ? emptyDocument() : decodeJson(raw);
    parseToolsDocument(document);
    // Preserve unknown keys, including legacy entries that migration skipped.
    update(parseToolsRoles(document));
    fs.mkdirSync(path.dirname(this.paths[scope]), { recursive: true });
    this.replace(scope, encodeJson(document), () => {
      if (revisionOf(this.raw(scope)) !== baseRevision)
        throw new ToolsConflictError(scope);
    });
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
