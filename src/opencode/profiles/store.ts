import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  isRetiredRole,
  retiredRoleWarning,
} from '../../config/retired-role.js';
import { checkEditorNumbers, replaceScopedJson } from '../scoped-json.js';
import { defaultModelProfile } from './resolver.js';
import {
  type EffectiveRoster,
  type ModelProfileSelection,
  type ModelProfilesDocument,
  type NamedModelProfile,
  PROFILE_ROLES,
  type ProfileScope,
  type RoleProfile,
} from './types.js';

export const DEFAULT_PROFILE = 'default';
export type ModelProfileStoreOptions = {
  cwd: string;
  configDir?: string;
  homeDir?: string;
  env?: Record<string, string | undefined>;
  /** Injected effective thoth-agents.json roster, including shipped defaults. */
  roster?: EffectiveRoster;
  warn?: (message: string) => void;
  paths?: { global: string; project: string };
};

export function modelProfilePaths(options: ModelProfileStoreOptions): {
  global: string;
  project: string;
} {
  if (options.paths) return { ...options.paths };
  const env = options.env ?? process.env;
  const configDir =
    options.configDir ??
    (env.OPENCODE_CONFIG_DIR?.trim() ||
      path.join(
        env.XDG_CONFIG_HOME ||
          path.join(options.homeDir ?? os.homedir(), '.config'),
        'opencode',
      ));
  return {
    global: path.join(configDir, 'thoth', 'profiles.json'),
    project: path.join(options.cwd, '.opencode', 'thoth', 'profiles.json'),
  };
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function validateProfileName(value: unknown, writable = false): string {
  if (typeof value !== 'string' || !value.trim())
    throw new Error('Profile name must be non-empty');
  const name = value.trim();
  if (writable && name === DEFAULT_PROFILE)
    throw new Error('default is a reserved read-only virtual profile');
  return name;
}

export function parseRoleProfile(value: unknown): RoleProfile {
  if (!object(value)) throw new Error('Role override must be an object');
  if (
    value.model !== undefined &&
    (typeof value.model !== 'string' ||
      !/^[^/\s#]+\/[^\s#]+$/.test(value.model))
  )
    throw new Error('Invalid model; expected provider/id without #variant');
  if (
    value.variant !== undefined &&
    (typeof value.variant !== 'string' || !/^[^\s#]+$/.test(value.variant))
  )
    throw new Error(
      'Invalid variant; expected a non-empty string without whitespace or #',
    );
  return {
    ...(value.model !== undefined ? { model: value.model as string } : {}),
    ...(value.variant !== undefined
      ? { variant: value.variant as string }
      : {}),
  };
}

export function parseNamedModelProfile(
  value: unknown,
  warn?: (message: string) => void,
  persisted = false,
): NamedModelProfile {
  if (!object(value) || !object(value.agents))
    throw new Error('Profile must contain an agents object');
  const agents: NamedModelProfile['agents'] = {};
  for (const [role, override] of Object.entries(value.agents)) {
    // @migration-sunset 2027-03-17 retired-profiles
    if (isRetiredRole(role)) {
      warn?.(retiredRoleWarning(role));
      continue;
    }
    const canonical = PROFILE_ROLES.find((name) => name === role);
    if (!canonical) throw new Error(`Unknown profile role: ${role}`);
    try {
      agents[canonical] = parseRoleProfile(override);
    } catch (error) {
      // A stored Designer used to be inert, so a broken one must not disable
      // the other roles. Editors still reject it.
      if (!persisted || canonical !== 'designer') throw error;
      warn?.(`Ignored invalid designer profile: ${String(error)}`);
    }
  }
  return { agents };
}

/** Strict parser for editors; runtime readers catch errors and warn instead. */
export function parseModelProfilesDocument(
  raw: unknown,
  warn?: (message: string) => void,
  persisted = false,
): ModelProfilesDocument {
  if (!object(raw) || raw.version !== 1 || !object(raw.profiles))
    throw new Error('Expected version 1 and a profiles object');
  const profiles: ModelProfilesDocument['profiles'] = Object.create(null);
  for (const [key, value] of Object.entries(raw.profiles)) {
    const name = validateProfileName(key, true);
    if (Object.hasOwn(profiles, name))
      throw new Error(`Duplicate profile: ${name}`);
    profiles[name] = parseNamedModelProfile(
      value,
      (message) => warn?.(`${message} (profile: ${name})`),
      persisted,
    );
  }
  return {
    version: 1,
    ...(raw.active !== undefined
      ? { active: validateProfileName(raw.active) }
      : {}),
    profiles,
  };
}

const emptyDocument = (): ModelProfilesDocument => ({
  version: 1,
  profiles: Object.create(null),
});

/** Identifiable optimistic-concurrency failure for RPC/TUI reload prompts. */
export class ProfileConflictError extends Error {
  readonly code = 'PROFILE_CONFLICT';
  constructor(
    readonly scope: ProfileScope,
    readonly profileName: string,
  ) {
    super(
      `Profile changed on disk: ${scope}:${profileName}; reload before saving.`,
    );
    this.name = 'ProfileConflictError';
  }
}

interface ProfileEdit {
  document: ModelProfilesDocument;
  /** Raw retired or invalid role values, by profile. */
  inactive: Map<string, Record<string, unknown>>;
  before?: Buffer;
}

/** Synchronous, host-neutral file store. Runtime reads never throw for bad files. */
export class ModelProfileStore {
  readonly paths: { global: string; project: string };
  constructor(private readonly options: ModelProfileStoreOptions) {
    this.paths = modelProfilePaths(options);
  }

  defaultProfile(): NamedModelProfile {
    return defaultModelProfile(this.options.roster ?? {});
  }

  private load(
    scope: ProfileScope,
    warn = this.options.warn,
    edit?: ProfileEdit,
  ): ModelProfilesDocument {
    try {
      const bytes = fs.readFileSync(this.paths[scope]);
      if (edit) {
        checkEditorNumbers(bytes);
        edit.before = bytes;
      }
      const raw = JSON.parse(bytes.toString('utf8'));
      const document = parseModelProfilesDocument(
        raw,
        (message) => warn?.(`${message} (${scope}: ${this.paths[scope]})`),
        true,
      );
      if (edit)
        for (const name of Object.keys(raw.profiles)) {
          const key = validateProfileName(name, true);
          const active = document.profiles[key].agents;
          const inactive = Object.entries(raw.profiles[name].agents).filter(
            ([role]) => !Object.hasOwn(active, role),
          );
          if (inactive.length)
            edit.inactive.set(key, Object.fromEntries(inactive));
        }
      return document;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        return emptyDocument();
      throw new Error(
        `Cannot read model profiles ${this.paths[scope]}: ${String(error)}`,
        { cause: error },
      );
    }
  }

  read(scope: ProfileScope, warnings: string[] = []): ModelProfilesDocument {
    try {
      return this.load(scope, (warning) => {
        warnings.push(warning);
        this.options.warn?.(warning);
      });
    } catch (error) {
      const warning = String(error);
      warnings.push(warning);
      this.options.warn?.(warning);
      return emptyDocument();
    }
  }

  lookup(
    name: string,
    scope?: ProfileScope,
  ): { profile: NamedModelProfile; scope?: ProfileScope } | undefined {
    const key = validateProfileName(name);
    if (key === DEFAULT_PROFILE) return { profile: this.defaultProfile() };
    for (const source of scope ? [scope] : (['project', 'global'] as const)) {
      const profiles = this.read(source).profiles;
      if (Object.hasOwn(profiles, key))
        return { profile: profiles[key], scope: source };
    }
    return undefined;
  }

  /** Roles stored with a value that is kept on disk but never used. */
  inactiveRoles(scope: ProfileScope, name: string): string[] {
    return Object.keys(this.edit(scope).inactive.get(name) ?? {});
  }

  // Keep inactive values outside runtime snapshots and editor baselines. Only
  // the same file's write may reattach them to the same profile.
  private edit(scope: ProfileScope): ProfileEdit {
    const edit: ProfileEdit = {
      document: emptyDocument(),
      inactive: new Map(),
    };
    edit.document = this.load(scope, this.options.warn, edit);
    return edit;
  }

  private write(
    scope: ProfileScope,
    { document, inactive, before }: ProfileEdit,
  ): void {
    const validated = parseModelProfilesDocument(document);
    for (const [name, value] of inactive) {
      const profile = validated.profiles[name];
      // A valid value saved for the same role replaces the invalid one.
      if (profile) profile.agents = { ...value, ...profile.agents };
    }
    const file = this.paths[scope];
    const root =
      scope === 'project' ? this.options.cwd : path.dirname(path.dirname(file));
    replaceScopedJson(
      root,
      this.paths,
      scope,
      `${JSON.stringify(validated, null, 2)}\n`,
      () => {
        if (
          before ? !fs.readFileSync(file).equals(before) : fs.existsSync(file)
        )
          throw new Error(
            `Profile file changed on disk: ${file}; reload before saving.`,
          );
      },
    );
  }

  /** Re-read before writing. An expected baseline enables same-profile conflict detection. */
  save(
    scope: ProfileScope,
    name: string,
    value: unknown,
    options: { expected?: NamedModelProfile | null } = {},
  ): void {
    const key = validateProfileName(name, true);
    const next = parseNamedModelProfile(value, this.options.warn);
    const edit = this.edit(scope);
    const { document } = edit;
    const existing = Object.hasOwn(document.profiles, key)
      ? document.profiles[key]
      : null;
    if (
      Object.hasOwn(options, 'expected') &&
      !isDeepStrictEqual(existing, options.expected)
    )
      throw new ProfileConflictError(scope, key);
    document.profiles[key] = next;
    this.write(scope, edit);
  }

  create(scope: ProfileScope, name: string, value: unknown): void {
    const key = validateProfileName(name, true);
    if (Object.hasOwn(this.load(scope).profiles, key))
      throw new Error(`Profile already exists: ${key}`);
    this.save(scope, key, value, { expected: null });
  }

  /** Pins that actually resolved to a global profile follow rename/delete. */
  private projectPointsToGlobal(name: string): boolean {
    const project = this.load('project');
    return project.active === name && !Object.hasOwn(project.profiles, name);
  }

  rename(scope: ProfileScope, source: string, target: string): void {
    const from = validateProfileName(source, true);
    const to = validateProfileName(target, true);
    const edit = this.edit(scope);
    const { document } = edit;
    if (!Object.hasOwn(document.profiles, from))
      throw new Error(`Profile not found: ${from}`);
    if (Object.hasOwn(document.profiles, to))
      throw new Error(`Profile already exists: ${to}`);
    const followPin = scope === 'global' && this.projectPointsToGlobal(from);
    const inactive = edit.inactive.get(from);
    if (inactive) edit.inactive.set(to, inactive);
    document.profiles[to] = document.profiles[from];
    delete document.profiles[from];
    if (document.active === from) document.active = to;
    this.write(scope, edit);
    if (followPin) this.setProjectPin(to);
  }

  delete(scope: ProfileScope, name: string): { clearedActive: boolean } {
    const key = validateProfileName(name, true);
    const edit = this.edit(scope);
    const { document } = edit;
    if (!Object.hasOwn(document.profiles, key))
      throw new Error(`Profile not found: ${key}`);
    const clearPin = scope === 'global' && this.projectPointsToGlobal(key);
    delete document.profiles[key];
    const clearedActive = document.active === key;
    if (clearedActive) delete document.active;
    this.write(scope, edit);
    if (clearPin) this.setProjectPin();
    return { clearedActive };
  }

  setActive(scope: ProfileScope, name?: string): void {
    const edit = this.edit(scope);
    const { document } = edit;
    if (name === undefined) delete document.active;
    else {
      const key = validateProfileName(name);
      if (
        key !== DEFAULT_PROFILE &&
        !(scope === 'global'
          ? Object.hasOwn(document.profiles, key)
          : this.lookup(key))
      )
        throw new Error(`Profile not found: ${key}`);
      document.active = key;
    }
    this.write(scope, edit);
  }

  setGlobalActive(name?: string): void {
    this.setActive('global', name);
  }
  setProjectPin(name?: string): void {
    this.setActive('project', name);
  }

  resolve(sessionSelection?: string): ModelProfileSelection {
    const warnings: string[] = [];
    const documents = {
      global: this.read('global', warnings),
      project: this.read('project', warnings),
    };
    for (const [level, name] of [
      ['session', sessionSelection],
      ['project', documents.project.active],
      ['global', documents.global.active],
    ] as const) {
      if (!name) continue;
      if (name === DEFAULT_PROFILE)
        return { name, profile: this.defaultProfile(), warnings };
      const scope = Object.hasOwn(documents.project.profiles, name)
        ? 'project'
        : 'global';
      if (
        Object.hasOwn(documents[scope].profiles, name) &&
        (level !== 'global' || Object.hasOwn(documents.global.profiles, name))
      )
        return {
          name,
          scope,
          profile: documents[scope].profiles[name],
          warnings,
        };
      const warning = `Missing ${level} model profile "${name}"; falling back.`;
      warnings.push(warning);
      this.options.warn?.(warning);
    }
    return { name: DEFAULT_PROFILE, profile: this.defaultProfile(), warnings };
  }
}
