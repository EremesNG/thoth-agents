import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import {
  applyCodexSetup,
  buildCodexSetupPlan,
  formatCodexSetupPlan,
} from './codex-install';
import { uninstallCodex } from './codex-lifecycle';
import * as atomic from './safe-atomic-write';

const homes: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const home of homes.splice(0))
    rmSync(home, { recursive: true, force: true });
});
const roles = [
  'worker',
  'oracle',
  'designer',
  'explorer',
  'quick',
  'deep',
  'librarian',
];
function fixture() {
  const home = mkdtempSync(join(tmpdir(), 'codex-assist-'));
  homes.push(home);
  const agents = join(home, 'agents');
  const state = join(agents, '.thoth-agents-managed-models.json');
  const root = join(home, 'AGENTS.md');
  const config = join(home, 'config.toml');
  const options = {
    scope: 'user' as const,
    reset: false,
    projectRoot: home,
    codexHome: home,
    homeDir: home,
    pluginId: 'thoth-agents@personal',
    localPluginBundlePath: resolve('plugin'),
  };
  const role = (name: string) => join(agents, `thoth-agents-${name}.toml`);
  function seed(names = roles) {
    mkdirSync(agents, { recursive: true });
    const models: Record<string, string> = {};
    const roleDigests: Record<string, string> = {};
    for (const name of names) {
      const path = role(name);
      const text = `name = "${name}"\nmodel = "old"\n`;
      writeFileSync(path, text);
      models[basename(path)] = 'old';
      roleDigests[basename(path)] = createHash('sha256')
        .update(text)
        .digest('hex');
    }
    const ledger = { version: 1, models, roleDigests };
    writeFileSync(state, JSON.stringify(ledger));
    return ledger;
  }
  const plan = (extra = {}) => buildCodexSetupPlan({ ...options, ...extra });
  const run = (extra = {}) => applyCodexSetup(plan(extra));
  return { home, agents, state, root, config, role, seed, plan, run, options };
}
test('fresh install needs no AGENTS, role, state, trust, feature or capacity writes', () => {
  const f = fixture();
  expect(f.run()).toMatchObject({ success: true, changed: [] });
  expect(readdirSync(f.home)).toEqual([]);
  const original =
    '[features]\ndefault_mode_request_user_input = false\n[agents]\nmax_concurrent_threads_per_session = 2\n';
  writeFileSync(f.config, original);
  expect(f.run({ reset: true }).changed).toEqual([]);
  expect(readFileSync(f.config, 'utf8')).toBe(original);
});
test('trust is explicit, hook-only, reversible, and does not adopt operator hashes', () => {
  const f = fixture();
  expect(f.run({ dryRun: true, trustHooks: true }).changed).toEqual([]);
  expect(readdirSync(f.home)).toEqual([]);
  const original =
    '[hooks.state."thoth-agents@personal:codex-hooks/hooks.json:session_start:0:0"]\ntrusted_hash = "operator"\n';
  writeFileSync(f.config, original);
  expect(f.run({ trustHooks: true }).success).toBe(true);
  const text = readFileSync(f.config, 'utf8');
  expect(text).toContain(original);
  expect(text).toContain('post_tool_use');
  expect(text).not.toMatch(/features|max_concurrent|subagent_start/);
  expect(
    JSON.parse(readFileSync(f.state, 'utf8')).ownedHookTrustKeys,
  ).toHaveLength(1);
  const granted = JSON.parse(readFileSync(f.state, 'utf8'));
  const [key] = granted.ownedHookTrustKeys;
  expect(granted.ownedHookTrustHashes[key]).toMatch(/^sha256:[a-f0-9]{64}$/);
  expect(f.run({ trustHooks: true }).changed).toEqual([]);
  expect(f.run().changed).toEqual([]);
  expect(
    uninstallCodex({
      ...f.options,
      cwd: f.home,
      installLedgerOptions: { homeDir: f.home, env: {} },
      codexPluginCommandExecutor: () => ({
        exitCode: 0,
        stdout: '{}',
        stderr: '',
      }),
    }).success,
  ).toBe(true);
  expect(readFileSync(f.config, 'utf8')).toContain(original);
  expect(readFileSync(f.config, 'utf8')).not.toContain('post_tool_use');
});
test.each([
  'edited',
  '<!-- thoth-agents:codex-root:end -->',
])('preserves even marked legacy root bytes (%s)', (payload) => {
  const f = fixture();
  const bytes = Buffer.concat([
    Buffer.from([0x80]),
    Buffer.from(
      `<!-- thoth-agents:codex-root:start -->${payload}<!-- thoth-agents:codex-root:end -->`,
    ),
  ]);
  writeFileSync(f.root, bytes);
  const result = f.run();
  expect(result.changed).toEqual([]);
  expect(result.diagnostics.join(' ')).toContain(f.root);
  expect(result.diagnostics.join(' ')).toMatch(/duplicate.*SessionStart/i);
  expect(readFileSync(f.root)).toEqual(bytes);
});
test('previews, backs up and retires all exact role digests and prior capacity once', () => {
  const f = fixture();
  f.seed();
  const original = '[agents]\nmax_concurrent_threads_per_session = 6 # keep\n';
  writeFileSync(f.config, original);
  const ledger = {
    ...JSON.parse(readFileSync(f.state, 'utf8')),
    priorThreadsValue: '3',
    extension: { custom: true },
  };
  writeFileSync(f.state, JSON.stringify(ledger));
  const preview = f.plan({ dryRun: true });
  expect(applyCodexSetup(preview).changed).toEqual([]);
  for (const name of roles) {
    expect(formatCodexSetupPlan(preview)).toContain(`${f.role(name)}.bak`);
    expect(existsSync(f.role(name))).toBe(true);
  }
  expect(readFileSync(f.config, 'utf8')).toBe(original);
  expect(f.run().success).toBe(true);
  for (const name of roles) {
    expect(existsSync(f.role(name))).toBe(false);
    expect(readFileSync(`${f.role(name)}.bak`, 'utf8')).toContain(name);
  }
  expect(readFileSync(f.config, 'utf8')).toContain('= 3 # keep');
  expect(JSON.parse(readFileSync(f.state, 'utf8'))).toEqual({
    version: 1,
    models: {},
    extension: { custom: true },
  });
  expect(f.run().changed).toEqual([]);
});
test.each([
  'edited',
  'unowned',
  'wrong-model',
  'wrong-name',
  'custom-model',
  'custom-effort',
  'backup',
  'symlink',
  'structure-only',
  'invalid-utf8',
  'journal',
])('preserves and reports %s legacy roles without transfer', (kind) => {
  const f = fixture();
  const ledger = f.seed(['worker']);
  const path = f.role('worker');
  const key = basename(path);
  const custom = 'my-agent.toml';
  const settings: Record<string, unknown> = {
    ...ledger,
    configuredModels: { [custom]: 'private' },
  };
  if (kind === 'edited')
    writeFileSync(path, 'name = "worker"\nmodel = "edited"');
  if (kind === 'wrong-model') ledger.models[key] = 'other';
  if (kind === 'wrong-name' || kind === 'invalid-utf8') {
    writeFileSync(
      path,
      kind === 'wrong-name'
        ? 'name = "custom"\nmodel = "old"'
        : Buffer.from([0x80]),
    );
    ledger.roleDigests[key] = createHash('sha256')
      .update(readFileSync(path))
      .digest('hex');
  }
  if (kind === 'unowned') delete settings.roleDigests;
  if (kind === 'structure-only') {
    settings.roleStructureDigests = ledger.roleDigests;
    delete settings.roleDigests;
  }
  if (kind === 'custom-model')
    settings.configuredModels = { [key]: 'old', [custom]: 'private' };
  if (kind === 'custom-effort') settings.configuredEfforts = { [key]: 'high' };
  if (kind === 'backup') writeFileSync(`${path}.bak`, 'private');
  if (kind === 'symlink') {
    rmSync(path);
    symlinkSync(f.state, path);
  }
  if (kind === 'journal')
    writeFileSync(
      join(f.agents, '.thoth-agents-install-recovery.json'),
      JSON.stringify({ version: 1, roles: { [key]: '0'.repeat(64) } }),
    );
  writeFileSync(f.state, JSON.stringify(settings));
  const before = readFileSync(path);
  const result = f.run({ reset: true });
  expect(result.diagnostics.join(' ')).toContain(path);
  expect(readFileSync(path)).toEqual(before);
  expect(JSON.parse(readFileSync(f.state, 'utf8'))).toEqual(settings);
  expect(existsSync(f.role('oracle'))).toBe(false);
});
test.each([
  'state',
  'role',
  'journal',
  'backup',
])('rejects a %s race before mutation', (kind) => {
  const f = fixture();
  f.seed();
  const plan = f.plan();
  const target = {
    state: f.state,
    role: f.role('deep'),
    backup: `${f.role('deep')}.bak`,
    journal: join(f.agents, '.thoth-agents-install-recovery.json'),
  }[kind];
  writeFileSync(target, 'concurrent');
  expect(applyCodexSetup(plan)).toMatchObject({ success: false, changed: [] });
  expect(readFileSync(target, 'utf8')).toBe('concurrent');
  expect(existsSync(f.role('worker'))).toBe(true);
});
test('rolls back role removal, capacity and backups when ownership commit fails; retry succeeds', () => {
  const f = fixture();
  const ledger = { ...f.seed(), extension: true, priorThreadsValue: null };
  writeFileSync(f.state, JSON.stringify(ledger));
  const original = '[agents]\nmax_concurrent_threads_per_session = 6\n';
  writeFileSync(f.config, original);
  const real = atomic.safeAtomicWriteFileSync;
  const spy = vi
    .spyOn(atomic, 'safeAtomicWriteFileSync')
    .mockImplementation((path, content) => {
      if (path === f.state) throw new Error('disk failure');
      real(path, content);
    });
  expect(f.run()).toMatchObject({
    success: false,
    changed: [],
    error: expect.stringContaining('disk failure'),
  });
  spy.mockRestore();
  expect(readFileSync(f.config, 'utf8')).toBe(original);
  for (const name of roles) {
    expect(existsSync(f.role(name))).toBe(true);
    expect(existsSync(`${f.role(name)}.bak`)).toBe(false);
  }
  expect(f.run().success).toBe(true);
  expect(readFileSync(f.config, 'utf8')).not.toContain('max_concurrent');
});
test.each([
  '{broken',
  JSON.stringify({ version: 1, models: {}, roleDigests: { bad: 'x' } }),
  JSON.stringify({ version: 1, models: {}, priorThreadsValue: '1__2' }),
])('fails closed on corrupt state %s', (text) => {
  const f = fixture();
  f.seed();
  writeFileSync(f.state, text);
  expect(() => f.plan()).toThrow(/managed model state/i);
  expect(readFileSync(f.state, 'utf8')).toBe(text);
});
test('blocks legacy replacement and project scope without touching disk', () => {
  const f = fixture();
  expect(() => f.plan({ replaceLegacyAgents: true })).toThrow(/retired/);
  expect(() => f.plan({ scope: 'project' })).toThrow(/only user/);
  expect(readdirSync(f.home)).toEqual([]);
});

test.each([
  ['worker', 'gpt-6-luna', 'max'],
  ['oracle', 'gpt-6.2-sol', 'xhigh'],
  ['explorer', 'gpt-6-luna', 'max'],
  ['designer', 'gpt-6-luna', 'max'],
])('distinguishes shipped %s effort from edits carried into the last writer digest', (name, model, effort) => {
  for (const selected of [effort, 'high']) {
    const f = fixture();
    const ledger = f.seed([name]);
    const path = f.role(name);
    const key = basename(path);
    const content = `name = "${name}"\nmodel = "${model}"\nmodel_reasoning_effort = "${selected}"\n`;
    writeFileSync(path, content);
    ledger.models[key] = model;
    ledger.roleDigests[key] = createHash('sha256')
      .update(content)
      .digest('hex');
    writeFileSync(f.state, JSON.stringify(ledger));
    const result = f.run();
    expect(result.success).toBe(true);
    expect(existsSync(path)).toBe(selected !== effort);
    if (selected !== effort)
      expect(result.diagnostics.join(' ')).toContain(path);
  }
});
test('reports orphaned model preferences without deleting or applying them', () => {
  const f = fixture();
  f.seed(['designer']);
  const before = readFileSync(f.state);
  rmSync(f.role('designer'));
  const result = f.run();
  expect(result.diagnostics.join(' ')).toContain('designer');
  expect(readFileSync(f.state)).toEqual(before);
  expect(result.changed).toEqual([]);
});
test('never follows an unsafe agents ancestor or a symlink introduced after planning', () => {
  const f = fixture();
  const external = fixture();
  external.seed();
  symlinkSync(external.agents, f.agents, 'junction');
  expect(() => f.plan()).toThrow(/unsafe/i);
  expect(existsSync(external.role('oracle'))).toBe(true);
  const second = fixture();
  second.seed();
  const plan = second.plan();
  rmSync(second.role('worker'));
  symlinkSync(external.role('worker'), second.role('worker'));
  expect(applyCodexSetup(plan)).toMatchObject({ success: false, changed: [] });
  expect(existsSync(external.role('worker'))).toBe(true);
});
