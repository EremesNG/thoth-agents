import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ToolsConflictError,
  ToolsOverrideStore,
  toolsOverridePaths,
} from './store.js';
import { SPECIALIST_ROLES } from './types.js';

let dir: string;
let store: ToolsOverrideStore;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'thoth-tools-'));
  store = new ToolsOverrideStore({
    cwd: dir,
    configDir: path.join(dir, 'config'),
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});
const allow = [{ action: 'read', effect: 'allow' }] as const;
const deny = [{ action: 'read', effect: 'deny' }] as const;
function raw(scope: 'global' | 'project', content: string) {
  fs.mkdirSync(path.dirname(store.paths[scope]), { recursive: true });
  fs.writeFileSync(store.paths[scope], content);
}

it('resolves hermetic paths with the CLI precedence', () => {
  expect(
    toolsOverridePaths({ cwd: '/project', homeDir: '/home', env: {} }),
  ).toEqual({
    global: path.join('/home', '.config/opencode/thoth/tools.json'),
    project: path.join('/project', '.opencode/thoth/tools.json'),
  });
  expect(
    toolsOverridePaths({
      cwd: dir,
      env: { OPENCODE_CONFIG_DIR: ' /custom ', XDG_CONFIG_HOME: '/xdg' },
    }).global,
  ).toBe(path.join('/custom', 'thoth/tools.json'));
  expect(
    toolsOverridePaths({
      cwd: dir,
      env: { OPENCODE_CONFIG_DIR: ' ', XDG_CONFIG_HOME: '/xdg' },
    }).global,
  ).toBe(path.join('/xdg', 'opencode/thoth/tools.json'));
  expect(
    toolsOverridePaths({ cwd: dir, paths: { global: 'g', project: 'p' } }),
  ).toEqual({ global: 'g', project: 'p' });
  expect([...SPECIALIST_ROLES].sort()).toEqual([
    'designer',
    'oracle',
    'worker',
  ]);
});

it('preserves Oracle rules and warns about the retired role in a mixed document', () => {
  const overrides = [{ action: 'webfetch', effect: 'deny' }];
  raw(
    'global',
    JSON.stringify({
      version: 1,
      roles: { oracle: { overrides }, librarian: false },
    }),
  );
  const state = store.resolve();
  expect(state.effective).toEqual({
    oracle: { origin: 'global', projectStart: 1, overrides },
  });
  expect(state.warnings).toEqual([
    expect.stringMatching(/librarian.*not transferred/),
  ]);
});

it.each([
  'librarian',
  'explorer',
])('retains Worker denials and reports inert %s grants across editor saves', (role) => {
  const worker = [{ action: 'webfetch', effect: 'deny' }];
  const inactive = {
    overrides: [
      { action: '*', effect: 'allow' },
      { action: 'read', effect: 'deny' },
    ],
  };
  raw(
    'global',
    JSON.stringify({ version: 1, roles: { worker: { overrides: worker } } }),
  );
  raw('project', JSON.stringify({ version: 1, roles: { [role]: inactive } }));
  const state = store.refresh();
  expect(state.effective.worker?.overrides).toEqual(worker);
  const saved = store.save('project', 'worker', allow, state.project.revision);
  expect(saved.warnings.join(' ')).toContain(store.paths.project);
  expect(saved.warnings.join(' ')).toContain('project');
  expect(store.refresh().effective.worker?.overrides).toEqual([
    ...worker,
    ...allow,
  ]);
  expect(
    JSON.parse(fs.readFileSync(store.paths.project, 'utf8')).roles[role],
  ).toEqual(inactive);
});

it.each([
  false,
  { overrides: [null] },
])('isolates malformed Designer settings from Worker denials (%j)', (designer) => {
  raw(
    'global',
    JSON.stringify({
      version: 1,
      roles: { designer, worker: { overrides: deny } },
    }),
  );
  const state = store.resolve();
  expect(state.effective.worker?.overrides).toEqual(deny);
  expect(state.effective.designer).toBeUndefined();
  expect(state.warnings.join(' ')).toMatch(/designer/i);
  store.save('global', 'oracle', allow, state.global.revision);
  expect(
    JSON.parse(fs.readFileSync(store.paths.global, 'utf8')).roles.designer,
  ).toEqual(designer);
});

it('appends project rules to global rules and inherits global for empty or absent project entries', () => {
  expect(store.read('global').warnings).toEqual([]);
  store.save('global', 'worker', allow, store.read('global').revision);
  store.save('global', 'oracle', deny, store.read('global').revision);
  store.save('project', 'worker', [], store.read('project').revision);
  expect(store.resolve().effective).toMatchObject({
    worker: { origin: 'global', overrides: allow },
    oracle: { origin: 'global', overrides: deny },
  });
  store.save('project', 'worker', deny, store.read('project').revision);
  expect(store.resolve().effective.worker).toMatchObject({
    origin: 'project',
    overrides: [...allow, ...deny],
  });
  store.reset('project', 'worker', store.read('project').revision);
  expect(store.resolve().effective.worker).toEqual({
    origin: 'global',
    projectStart: 1,
    overrides: allow,
  });
  store.reset('global', 'worker', store.read('global').revision);
  expect(store.resolve().effective.worker).toBeUndefined();
});

it('preserves ordered duplicate rules on read and save without changing other roles', () => {
  raw(
    'global',
    JSON.stringify({
      version: 1,
      roles: {
        worker: { overrides: [...allow, ...deny] },
        oracle: { overrides: allow },
        unknown: null,
        orchestrator: null,
      },
    }),
  );
  const snapshot = store.read('global');
  expect(snapshot.document.roles.worker?.overrides).toEqual([
    ...allow,
    ...deny,
  ]);
  expect(snapshot.warnings).toHaveLength(2);
  expect(snapshot.document.roles).not.toHaveProperty('orchestrator');
  store.save('global', 'worker', [...allow, ...deny], snapshot.revision);
  expect(store.read('global').document.roles).toEqual({
    worker: { overrides: [...allow, ...deny] },
    oracle: { overrides: allow },
  });
});

describe('invalid file handling', () => {
  it.each([
    '{broken',
    JSON.stringify({ version: 2, roles: {} }),
    JSON.stringify({ version: 1, roles: [] }),
    JSON.stringify({
      version: 1,
      roles: { worker: { overrides: [{ action: '  ', effect: 'deny' }] } },
    }),
    JSON.stringify({
      version: 1,
      roles: { worker: { overrides: [{ action: 'read', effect: 'maybe' }] } },
    }),
    JSON.stringify({ version: 1, roles: { worker: { overrides: 'read' } } }),
  ])('warns and treats %s as empty; mutations never overwrite it', (content) => {
    raw('global', content);
    const snapshot = store.read('global');
    expect(snapshot.document).toEqual({ version: 1, roles: {} });
    expect(snapshot.warnings.length).toBeGreaterThan(0);
    expect(() =>
      store.save('global', 'worker', allow, snapshot.revision),
    ).toThrow();
    expect(() => store.reset('global', 'worker', snapshot.revision)).toThrow();
    expect(fs.readFileSync(store.paths.global, 'utf8')).toBe(content);
  });
});

it('warns on unreadable paths and falls back from an invalid project file', () => {
  store.save('global', 'worker', allow, store.read('global').revision);
  fs.mkdirSync(store.paths.project, { recursive: true });
  const state = store.refresh();
  expect(fs.statSync(store.paths.project).isDirectory()).toBe(true);
  expect(state.project.warnings).toHaveLength(1);
  expect(state.effective.worker).toEqual({
    origin: 'global',
    projectStart: 1,
    overrides: allow,
  });
  expect(() =>
    store.reset('project', 'worker', state.project.revision),
  ).toThrow();
});

it('rejects invalid mutation inputs and trims nonempty patterns', () => {
  const revision = store.read('global').revision;
  expect(() =>
    store.save('global', 'worker', [{ action: '', effect: 'deny' }], revision),
  ).toThrow();
  expect(() =>
    store.save(
      'global',
      'worker',
      [{ action: 'read', effect: 'unknown' }],
      revision,
    ),
  ).toThrow();
  store.save(
    'global',
    'worker',
    [{ action: ' read ', effect: 'ask' }],
    revision,
  );
  expect(store.read('global').document.roles.worker?.overrides).toEqual([
    { action: 'read', effect: 'ask' },
  ]);
});

it('detects stale file tokens even when another role changed, for save and reset', () => {
  const revision = store.read('global').revision;
  store.save('global', 'oracle', allow, revision);
  expect(() => store.save('global', 'worker', deny, revision)).toThrow(
    ToolsConflictError,
  );
  try {
    store.reset('global', 'worker', revision);
  } catch (error) {
    expect(error).toMatchObject({ code: 'TOOLS_CONFLICT', scope: 'global' });
  }
  expect(store.read('global').document.roles).toEqual({
    oracle: { overrides: allow },
  });
  expect(store.read('project').revision).toBe(revision);
});

it('rechecks revisions after preparing the temporary file and preserves external edits', () => {
  const revision = store.read('global').revision;
  const write = fs.writeFileSync.bind(fs);
  const external = JSON.stringify({
    version: 1,
    roles: { oracle: { overrides: allow } },
  });
  vi.spyOn(fs, 'writeFileSync').mockImplementation((file, data, options) => {
    write(file, data, options);
    if (String(file).endsWith('.tmp')) write(store.paths.global, external);
  });
  expect(() => store.save('global', 'worker', deny, revision)).toThrow(
    ToolsConflictError,
  );
  expect(fs.readFileSync(store.paths.global, 'utf8')).toBe(external);
  expect(fs.readdirSync(path.dirname(store.paths.global))).toEqual([
    'tools.json',
  ]);
});

it('atomically renames a complete temporary file, cleaning it on success and failure', () => {
  store.save('global', 'worker', allow, store.read('global').revision);
  const before = fs.readFileSync(store.paths.global, 'utf8');
  const rename = fs.renameSync.bind(fs);
  const spy = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
    expect(to).toBe(store.paths.global);
    expect(String(from)).not.toBe(to);
    expect(fs.readFileSync(to, 'utf8')).toBe(before);
    expect(
      JSON.parse(fs.readFileSync(from, 'utf8')).roles.worker.overrides,
    ).toEqual(deny);
    rename(from, to);
  });
  store.save('global', 'worker', deny, store.read('global').revision);
  expect(spy).toHaveBeenCalledOnce();
  expect(fs.readdirSync(path.dirname(store.paths.global))).toEqual([
    'tools.json',
  ]);
  spy.mockImplementation(() => {
    throw new Error('rename failed');
  });
  const revision = store.read('global').revision;
  expect(() => store.reset('global', 'worker', revision)).toThrow(
    'rename failed',
  );
  expect(store.read('global').revision).toBe(revision);
  expect(fs.readdirSync(path.dirname(store.paths.global))).toEqual([
    'tools.json',
  ]);
});

function directoryLink(
  target: string,
  link: string,
  skip: (note: string) => never,
) {
  try {
    fs.symlinkSync(
      target,
      link,
      process.platform === 'win32' ? 'junction' : 'dir',
    );
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (
      code === 'EPERM' ||
      code === 'EACCES' ||
      code === 'ENOSYS' ||
      code === 'ENOTSUP'
    )
      skip(`Directory links unavailable: ${code}`);
    throw error;
  }
}

const legacyTools = JSON.stringify({
  version: 1,
  roles: { oracle: { overrides: deny }, librarian: { overrides: allow } },
});

it.for([
  'project',
  'global',
] as const)('reads a linked %s file without staging migration outside its scope', (scope, {
  skip,
}) => {
  store = new ToolsOverrideStore({
    cwd: path.join(dir, 'project'),
    configDir: path.join(dir, 'config'),
  });
  const outside = path.join(dir, 'outside');
  const file = path.join(outside, 'tools.json');
  const linked = path.dirname(store.paths[scope]);
  fs.mkdirSync(outside);
  fs.mkdirSync(path.dirname(linked), { recursive: true });
  fs.writeFileSync(file, legacyTools);
  directoryLink(outside, linked, skip);
  const stage = vi.spyOn(fs, 'writeFileSync');

  const state = store.refresh();

  expect(state.effective.oracle?.overrides).toEqual(deny);
  expect(fs.readFileSync(file, 'utf8')).toBe(legacyTools);
  expect(stage).not.toHaveBeenCalled();
  expect(state.warnings).toContainEqual(
    expect.stringContaining('Ignored retired role librarian'),
  );
});

it('does not rename a staged edit after its directory is replaced by a link', ({
  skip,
}) => {
  store = new ToolsOverrideStore({
    cwd: path.join(dir, 'project'),
    configDir: path.join(dir, 'config'),
  });
  const outside = path.join(dir, 'outside');
  const swap = path.join(dir, 'swap');
  const target = path.dirname(store.paths.project);
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'tools.json'), legacyTools);
  directoryLink(outside, swap, skip);
  raw('project', legacyTools);
  const write = fs.writeFileSync.bind(fs);
  const rename = fs.renameSync.bind(fs);
  const replace = vi.spyOn(fs, 'renameSync');
  vi.spyOn(fs, 'writeFileSync').mockImplementation((file, data, options) => {
    write(file, data, options);
    if (String(file).endsWith('.tmp')) {
      rename(target, `${target}.old`);
      rename(swap, target);
    }
  });

  const state = store.refresh();

  expect(() =>
    store.save('project', 'worker', allow, state.project.revision),
  ).toThrow(/linked/);
  expect(replace).not.toHaveBeenCalled();
  expect(state.effective.oracle?.overrides).toEqual(deny);
  expect(fs.readFileSync(path.join(outside, 'tools.json'), 'utf8')).toBe(
    legacyTools,
  );
  expect(state.warnings).toContainEqual(
    expect.stringContaining('Ignored retired role librarian'),
  );
});

it('rejects an editor save when the file changes after staging', () => {
  const warn = vi.fn();
  store = new ToolsOverrideStore({
    cwd: dir,
    configDir: path.join(dir, 'config'),
    warn,
  });
  const librarian = { overrides: allow };
  raw('global', JSON.stringify({ version: 1, roles: { librarian } }));
  const external = JSON.stringify({
    version: 1,
    roles: { librarian, oracle: { overrides: deny } },
  });
  const write = fs.writeFileSync.bind(fs);
  vi.spyOn(fs, 'writeFileSync').mockImplementation((file, data, options) => {
    write(file, data, options);
    if (String(file).endsWith('.tmp')) write(store.paths.global, external);
  });
  const state = store.refresh();
  expect(() =>
    store.save('global', 'worker', allow, state.global.revision),
  ).toThrow(/changed on disk/);
  expect(fs.readFileSync(store.paths.global, 'utf8')).toBe(external);
  expect(fs.readdirSync(path.dirname(store.paths.global))).toEqual([
    'tools.json',
  ]);

  expect(warn).not.toHaveBeenCalledWith(
    expect.stringContaining('Migrated retired role'),
  );
});

it.each([
  '9007199254740993',
  '1e400',
  '1e-400',
  '0.10000000000000001',
])('leaves migration input untouched when unrelated number %s would change', (number) => {
  const content = `{"metadata":{"number":${number}},${legacyTools.slice(1)}`;
  raw('project', content);

  const state = store.refresh();

  expect(fs.readFileSync(store.paths.project, 'utf8')).toBe(content);
  expect(state.effective.oracle?.overrides).toEqual(deny);
  expect(() =>
    store.save('project', 'worker', allow, state.project.revision),
  ).toThrow(/number/);
});

it('saves without transferring permissions when different number spellings would preserve their values', () => {
  raw(
    'project',
    `{"metadata":[0.1000,42e-1,1E+03,"1e400"],${legacyTools.slice(1)}`,
  );

  store.save('project', 'worker', allow, store.refresh().project.revision);

  expect(JSON.parse(fs.readFileSync(store.paths.project, 'utf8'))).toEqual({
    version: 1,
    metadata: [0.1, 4.2, 1000, '1e400'],
    roles: {
      oracle: { overrides: deny },
      librarian: { overrides: allow },
      worker: { overrides: allow },
    },
  });
});

it('keeps an unmigrated legacy entry when saving another role', () => {
  const librarian = { overrides: [{ action: 'read', effect: 'invalid' }] };
  raw('global', JSON.stringify({ version: 1, roles: { librarian } }));
  const state = store.refresh();
  store.save('global', 'worker', allow, state.global.revision);
  expect(JSON.parse(fs.readFileSync(store.paths.global, 'utf8')).roles).toEqual(
    {
      librarian,
      worker: { overrides: allow },
    },
  );
});

it('refuses project tool saves when both scopes address one file', () => {
  store = new ToolsOverrideStore({
    cwd: dir,
    configDir: path.join(dir, '.opencode'),
  });
  raw('global', legacyTools);
  const revision = store.read('project').revision;
  expect(() => store.save('project', 'worker', allow, revision)).toThrow(
    /scope/i,
  );
  expect(fs.readFileSync(store.paths.global, 'utf8')).toBe(legacyTools);
});
