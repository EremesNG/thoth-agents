/**
 * S-10 / R-1: cross-host isolation of project-scope flows.
 *
 * For each of claude-code, opencode and pi, a project-scope install, update
 * (apply) and sync run through the real CLI entry points (`install()` and
 * `runCliCommand`) against sandboxed HOME/XDG/host roots that were seeded with
 * realistic pre-existing global Thoth state. Only native executors (claude, pi,
 * `npx skills`, thoth-mem) are replaced, at their injection seams. Every file
 * under the user roots is digested before and after; any Thoth-owned create,
 * modify or delete there fails the run.
 */
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import type { Plugin } from '@opencode/plugin';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { THOTH_OWNED_SKILL_NAMES } from '../harness/core/owned-skills';
import { PI_ROOT_END, PI_ROOT_START } from '../harness/writers/pi-agent';
import { loadOpenCodeDependencies } from '../opencode/context';
import piExtension from '../pi';

type NativeCall = {
  command: string;
  args: string[];
  cwd?: string;
  piHome?: string;
};
const native = vi.hoisted(() => ({
  calls: [] as NativeCall[],
  handler: undefined as
    | undefined
    | ((call: NativeCall) => {
        status: number;
        stdout: string;
        stderr: string;
      }),
}));

// Single native boundary for Claude, Pi, `npx skills` and `npx thoth-mem`.
vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  spawnSync: (
    command: string,
    args: readonly string[] = [],
    options: { cwd?: string | URL; env?: NodeJS.ProcessEnv } = {},
  ) => {
    const call = {
      command,
      args: [...args],
      cwd: options.cwd?.toString(),
      piHome: options.env?.PI_CODING_AGENT_DIR,
    };
    native.calls.push(call);
    const result = native.handler?.(call) ?? {
      status: 0,
      stdout: '',
      stderr: '',
    };
    return { ...result, error: undefined, pid: 0, output: [], signal: null };
  },
}));
vi.mock('./system', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./system')>()),
  getOpenCodeVersionSync: vi.fn(() => 'opencode v2.3.0'),
}));
vi.mock('./config-manager', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./config-manager')>()),
  isOpenCodeInstalled: vi.fn(async () => true),
  getOpenCodeVersion: vi.fn(async () => 'opencode v2.3.0'),
  getOpenCodePath: vi.fn(() => 'opencode'),
}));

import { runCliCommand } from './commands';
import { install } from './install';
import { readInstallLedger } from './install-ledger';
import { getProjectInstallLedgerPath } from './install-scope';
import { resolveExecutingPackageVersion } from './package-version';
import { parseCliArgs } from './parser';
import { getConfigDir } from './paths';
import { PI_PACKAGE_SPECS } from './pi-install';
import { readPiPackageReceipt } from './pi-package-receipt';
import { PI_SPECIALIST_NAMES } from './pi-resources';
import {
  getRequiredSkillPath,
  REQUIRED_SKILLS,
  type SkillInstallHarness,
} from './skills';

const EXECUTING = resolveExecutingPackageVersion();
if (!EXECUTING.ok) throw new Error(EXECUTING.error.message);
const VERSION = EXECUTING.version;
const OPENCODE_PLUGIN = `thoth-agents@${VERSION}`;
const CLAUDE_SOURCE = 'https://github.com/EremesNG/thoth-plugins.git';
const PI_SOURCE = `npm:thoth-agents@${VERSION}`;

// ---------------------------------------------------------------------------
// Filesystem helpers
// ---------------------------------------------------------------------------

function walk(root: string): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? walk(join(root, entry.name))
      : [join(root, entry.name)],
  );
}

/** Hash file bytes or link targets without following directory links. */
function digest(root: string): Record<string, string> {
  return Object.fromEntries(
    walk(root)
      .sort()
      .map((path) => [
        relative(root, path).replaceAll('\\', '/'),
        createHash('sha256')
          .update(
            lstatSync(path).isSymbolicLink()
              ? readlinkSync(path)
              : readFileSync(path),
          )
          .digest('hex'),
      ]),
  );
}

function put(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

// ---------------------------------------------------------------------------
// Sandbox
// ---------------------------------------------------------------------------

const bases: string[] = [];
const quiet = {
  log: vi.spyOn(console, 'log'),
  info: vi.spyOn(console, 'info'),
  warn: vi.spyOn(console, 'warn'),
  error: vi.spyOn(console, 'error'),
};

interface Sandbox {
  base: string;
  /** Every user-scope root lives below this directory. */
  userRoot: string;
  home: string;
  xdgConfig: string;
  xdgData: string;
  opencodeDir: string;
  piDir: string;
  claudeDir: string;
  project: string;
  /** Executing thoth-agents package root (also Pi's installed first-party path). */
  packageRoot: string;
}

function createSandbox(): Sandbox {
  const base = mkdtempSync(join(tmpdir(), 'thoth-isolation-'));
  bases.push(base);
  const userRoot = join(base, 'user');
  const sandbox: Sandbox = {
    base,
    userRoot,
    home: join(userRoot, 'home'),
    xdgConfig: join(userRoot, 'xdg-config'),
    xdgData: join(userRoot, 'xdg-data'),
    opencodeDir: join(userRoot, 'opencode-config'),
    piDir: join(userRoot, 'pi-agent'),
    claudeDir: join(userRoot, 'claude-config'),
    project: join(base, 'project'),
    packageRoot: join(
      base,
      'project',
      '.pi',
      'npm',
      'node_modules',
      'thoth-agents',
    ),
  };
  for (const dir of [
    sandbox.home,
    sandbox.xdgConfig,
    sandbox.xdgData,
    sandbox.opencodeDir,
    sandbox.piDir,
    sandbox.claudeDir,
    sandbox.project,
  ])
    mkdirSync(dir, { recursive: true });
  vi.stubEnv('HOME', sandbox.home);
  vi.stubEnv('USERPROFILE', sandbox.home);
  vi.stubEnv('XDG_CONFIG_HOME', sandbox.xdgConfig);
  vi.stubEnv('XDG_DATA_HOME', sandbox.xdgData);
  vi.stubEnv('OPENCODE_CONFIG_DIR', sandbox.opencodeDir);
  vi.stubEnv('PI_CODING_AGENT_DIR', sandbox.piDir);
  vi.stubEnv('CLAUDE_CONFIG_DIR', sandbox.claudeDir);
  seedGlobalState(sandbox);
  seedPiPackage(sandbox);
  return sandbox;
}

const LEGACY_TOOLS = JSON.stringify({
  version: 1,
  roles: { librarian: { overrides: [{ action: 'read', effect: 'allow' }] } },
});

/** Realistic pre-existing user-scope Thoth state a project flow must not touch. */
function seedGlobalState(sandbox: Sandbox): void {
  // Global completion ledger covering every host.
  put(
    join(sandbox.xdgConfig, 'thoth-agents', 'install-state.json'),
    `${JSON.stringify({
      schemaVersion: 1,
      harnesses: {
        opencode: { version: '0.0.1' },
        claude: { version: '0.0.1' },
        pi: { version: '0.0.1' },
      },
    })}\n`,
  );
  // OpenCode: global config, lite config and migratable tools.json.
  put(
    join(sandbox.opencodeDir, 'opencode.json'),
    '{"plugins":["thoth-agents@0.0.1"],"theme":"user"}\n',
  );
  put(join(sandbox.opencodeDir, 'thoth-agents.json'), '{"user":true}\n');
  put(join(sandbox.opencodeDir, 'thoth', 'tools.json'), LEGACY_TOOLS);
  put(
    join(sandbox.opencodeDir, 'thoth', 'profiles.json'),
    '{"active":"user","profiles":{}}\n',
  );
  for (const skill of THOTH_OWNED_SKILL_NAMES)
    put(
      join(sandbox.home, '.config', 'opencode', 'skills', skill, 'SKILL.md'),
      `---\nname: ${skill}\n---\n`,
    );
  // Pi: settings, overlay, retired librarian, specialist, APPEND_SYSTEM, MCP.
  const retired = readFileSync(
    new URL('./fixtures/pi-v0.18-retired-librarian.md', import.meta.url),
    'utf8',
  );
  put(join(sandbox.piDir, 'settings.json'), '{"theme":"user"}\n');
  put(join(sandbox.piDir, 'subagents.json'), '{"user":true}\n');
  put(join(sandbox.piDir, 'agents', 'thoth-librarian.md'), retired);
  put(
    join(sandbox.piDir, 'agents', 'thoth-explorer.md'),
    '---\nname: thoth-explorer\nmanaged-by: thoth-agents\ntools: read\n---\n',
  );
  put(
    join(sandbox.piDir, 'APPEND_SYSTEM.md'),
    `keep\n${PI_ROOT_START}\nlegacy root\n${PI_ROOT_END}\n`,
  );
  put(
    join(sandbox.xdgConfig, 'mcp', 'mcp.json'),
    '{"mcpServers":{"user":{"url":"https://user.example"}}}\n',
  );
  // Claude: user settings with a global thoth plugin.
  put(
    join(sandbox.claudeDir, 'settings.json'),
    '{"enabledPlugins":{"thoth-agents@thoth-plugins":true}}\n',
  );
  put(join(sandbox.home, '.claude.json'), '{"userID":"user"}\n');
}

/**
 * The executing package, laid out like a Pi project-local npm install so the
 * real ownership verification can hash it.
 */
function seedPiPackage(sandbox: Sandbox): void {
  const root = sandbox.packageRoot;
  put(join(root, 'dist', 'pi.js'), 'export default () => {}');
  put(
    join(root, 'package.json'),
    JSON.stringify({
      name: 'thoth-agents',
      version: VERSION,
      pi: { extensions: ['./dist/pi.js'], skills: ['./skills'] },
    }),
  );
  for (const name of THOTH_OWNED_SKILL_NAMES)
    put(
      join(root, 'skills', name, 'SKILL.md'),
      `---\nname: ${name}\ndescription: Test ${name}\n---\n`,
    );
  const files: Record<string, string> = {};
  for (const name of PI_SPECIALIST_NAMES) {
    const content = `---\nname: ${name}\nmanaged-by: thoth-agents\n---\n${name}\n`;
    put(join(root, 'pi', 'agents', `${name}.md`), content);
    files[`agents/${name}.md`] = createHash('sha256')
      .update(content)
      .digest('hex');
  }
  put(
    join(root, 'pi', '.thoth-agents-assets.json'),
    JSON.stringify({ schemaVersion: 1, owner: 'thoth-agents', files }),
  );
}

// ---------------------------------------------------------------------------
// Native executors (mock seams)
// ---------------------------------------------------------------------------

type Host = 'claude' | 'opencode' | 'pi';
const HOSTS: readonly Host[] = ['claude', 'opencode', 'pi'];
const SKILL_HARNESS: Record<Host, SkillInstallHarness> = {
  claude: 'claude',
  opencode: 'opencode',
  pi: 'pi',
};

function ok(stdout = '') {
  return { status: 0, stdout, stderr: '' };
}

/** On Windows `npx` runs as `cmd.exe /d /s /c "npx ..."`; match on the joined line. */
const commandLine = (call: Pick<NativeCall, 'command' | 'args'>): string =>
  [call.command, ...call.args].join(' ');
const isSkillsCall = (call: NativeCall): boolean =>
  /\bskills add\b/.test(commandLine(call));
const isProviderCall = (call: NativeCall): boolean =>
  /\bthoth-mem@/.test(commandLine(call));
const isPiProbe = ({ command, args }: NativeCall): boolean =>
  command === 'pi' && args[0] === '--mode';

/** `npx skills add ...`: writes the skill where the CLI would for this scope. */
function fakeSkillsCli(sandbox: Sandbox, host: Host, call: NativeCall) {
  const line = commandLine(call);
  const skill = REQUIRED_SKILLS.find((candidate) =>
    line.includes(`--skill ${candidate.skillName} `),
  );
  if (skill) {
    const global = line.includes('--global');
    const path = getRequiredSkillPath(
      skill,
      SKILL_HARNESS[host],
      sandbox.home,
      global ? undefined : (call.cwd ?? sandbox.project),
    );
    put(path, `---\nname: ${skill.skillName}\n---\n`);
  }
  return ok();
}

/** Stateful native `claude` plugin manager honouring `--scope project`. */
function fakeClaude(sandbox: Sandbox) {
  const state = { fetched: false, plugin: false };
  return (call: NativeCall) => {
    const key = call.args.join(' ');
    if (key === 'plugin marketplace list --json')
      return ok(
        JSON.stringify(
          state.fetched
            ? [{ name: 'thoth-plugins', source: 'github', repo: CLAUDE_SOURCE }]
            : [],
        ),
      );
    if (key === 'plugin list --json')
      return ok(
        JSON.stringify(
          state.plugin
            ? [
                {
                  id: 'thoth-agents@thoth-plugins',
                  scope: 'project',
                  projectPath: sandbox.project,
                  enabled: true,
                },
              ]
            : [],
        ),
      );
    if (key.startsWith('plugin marketplace add ')) {
      state.fetched = true;
      put(
        join(call.cwd ?? sandbox.project, '.claude', 'settings.json'),
        JSON.stringify({
          extraKnownMarketplaces: {
            'thoth-plugins': { source: { source: 'git', url: CLAUDE_SOURCE } },
          },
        }),
      );
    }
    if (key.startsWith('plugin install ')) state.plugin = true;
    return ok('ok');
  };
}

/** Native `pi` modelling `-l` as project-local settings + npm installs. */
function fakePi(sandbox: Sandbox) {
  const settingsPath = join(sandbox.project, '.pi', 'settings.json');
  const installed = new Map<string, string>();
  const writeSettings = () =>
    put(
      settingsPath,
      `${JSON.stringify({ packages: [...installed.keys()] })}\n`,
    );
  return (call: NativeCall) => {
    const { command, args } = call;
    if (command === 'node') return ok('v22.19.0');
    if (args[0] === '--version') return ok('1.5.0');
    if (args[0] === '--mode') {
      const hash = (path: string) =>
        createHash('sha256').update(readFileSync(path)).digest('hex');
      return ok(
        JSON.stringify({
          systemPrompt: `${PI_ROOT_START}probe${PI_ROOT_END}`,
          hookCount: 1,
          manifestSha256: hash(join(sandbox.packageRoot, 'package.json')),
          extensionSha256: hash(join(sandbox.packageRoot, 'dist', 'pi.js')),
        }),
      );
    }
    if (args[0] === 'install') {
      const source = args[1] ?? '';
      const spec = PI_PACKAGE_SPECS.find((pkg) => pkg.source === source);
      let path = sandbox.packageRoot;
      if (spec) {
        path = join(
          sandbox.project,
          '.pi',
          'npm',
          'node_modules',
          spec.packageName,
        );
        put(
          join(path, 'package.json'),
          JSON.stringify({ name: spec.packageName, version: spec.version }),
        );
      }
      // Pi serializes a local path relative to the project settings dir.
      const configuredSource =
        source === sandbox.packageRoot
          ? relative(dirname(settingsPath), source)
          : source;
      installed.set(configuredSource, path);
      writeSettings();
    }
    if (args[0] === 'remove') {
      installed.delete(args[1] ?? '');
      writeSettings();
    }
    if (args[0] === 'list')
      return ok(
        [
          'Project packages:',
          ...[...installed].flatMap(([source, path]) => [
            `  ${source}`,
            `    ${path}`,
          ]),
        ].join('\n'),
      );
    return ok();
  };
}

function globalProviderWarning(host: Host): string {
  return `${host} already has a user-scope thoth-mem activation; project scope setup was not applied`;
}

function fakeProvider(
  sandbox: Sandbox,
  host: Host,
  call: NativeCall,
  globalActive: boolean,
) {
  const plan = commandLine(call).includes(' --plan ');
  const core = {
    host,
    scope: 'project',
    projectRoot: realpathSync.native(sandbox.project),
    changed: false,
    actions: [],
    recovered: false,
    receiptPath: null,
  };
  if (globalActive) {
    return {
      ...ok(
        JSON.stringify({
          ...core,
          status: 'user-scope-active',
          warnings: [globalProviderWarning(host)],
        }),
      ),
      status: 1,
    };
  }
  const nativePackage = { source: 'thoth-mem', version: '0.9.0' };
  const fields = {
    opencode: {
      plugin: 'thoth-mem@0.9.0',
      opencodeVersion: '2.3.0',
      configPath: join(sandbox.project, 'opencode.json'),
      skillPath: null,
      providerConfigPath: null,
    },
    claude: {
      ...nativePackage,
      strategy: 'plugin_manager',
      diagnostics: [],
      restartRequired: false,
      verification: { marketplace: true, plugin: true, enabled: true },
    },
    pi: {
      ...nativePackage,
      piVersion: '1.5.0',
      verification: { package: true, source: true, manifest: true },
    },
  };
  return ok(
    JSON.stringify({
      ...core,
      ...fields[host],
      status: plan ? 'planned' : 'complete',
      warnings: [],
    }),
  );
}

function nativeHandler(
  sandbox: Sandbox,
  host: Host,
  globalProviderActive = false,
) {
  const claude = fakeClaude(sandbox);
  const pi = fakePi(sandbox);
  return (call: NativeCall) => {
    if (isProviderCall(call))
      return fakeProvider(sandbox, host, call, globalProviderActive);
    if (isSkillsCall(call)) return fakeSkillsCli(sandbox, host, call);
    if (call.command === 'claude') return claude(call);
    if (call.command === 'pi' || call.command === 'node') return pi(call);
    if (call.command === 'where.exe') return { ...ok(), status: 1 };
    return ok();
  };
}

// ---------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------

function scopeArgs(sandbox: Sandbox, host: Host): string[] {
  return [
    `--agent=${host}`,
    '--scope=project',
    `--project-root=${sandbox.project}`,
  ];
}

/** Dependencies for `install()`. */
function installDependencies(sandbox: Sandbox, host: Host) {
  return {
    homeDir: sandbox.home,
    resolveExecutingPackageVersion: () => ({
      ok: true as const,
      version: VERSION,
      packageRoot: host === 'pi' ? sandbox.packageRoot : sandbox.base,
    }),
    ...(host === 'pi'
      ? {
          inspectPiPackageSkills: () =>
            ({ success: true, skills: [], issues: [] }) as never,
        }
      : {}),
  };
}

async function runInstall(
  sandbox: Sandbox,
  host: Host,
  ...extraArgs: string[]
): Promise<number> {
  const parsed = parseCliArgs([
    'install',
    ...scopeArgs(sandbox, host),
    '--no-tui',
    ...extraArgs,
  ]);
  if (parsed.command !== 'install') throw new Error('Expected install args');
  return install(parsed.installArgs, installDependencies(sandbox, host));
}

/** `update --apply` / `sync --apply` through `runCliCommand`. */
async function runOperation(
  sandbox: Sandbox,
  host: Host,
  command: 'update' | 'sync' | 'status',
  apply = true,
): Promise<number> {
  const parsed = parseCliArgs([
    command,
    ...scopeArgs(sandbox, host),
    ...(apply ? ['--apply'] : []),
  ]);
  const operationContext = () => ({
    cwd: process.cwd(),
    env: {
      HOME: sandbox.home,
      USERPROFILE: sandbox.home,
      XDG_CONFIG_HOME: sandbox.xdgConfig,
      PI_CODING_AGENT_DIR: sandbox.piDir,
    },
    homeDir: sandbox.home,
    ...(host === 'pi'
      ? {
          packageRoot: sandbox.packageRoot,
          inspectPiPackageSkills: () => ({
            success: true,
            skills: [],
            issues: [],
          }),
        }
      : {}),
  });
  return runCliCommand(parsed, {
    operationContext,
    modelRoles: () => [],
    modelOptions: async () => [],
  } as never);
}

// ---------------------------------------------------------------------------
// Assertions
// ---------------------------------------------------------------------------

function projectFiles(sandbox: Sandbox): string[] {
  return walk(sandbox.project).map((path) =>
    relative(sandbox.project, path).replaceAll('\\', '/'),
  );
}

function expectProjectFiles(
  sandbox: Sandbox,
  host: Host,
  piSource = PI_SOURCE,
): void {
  const files = projectFiles(sandbox);
  const expectFile = (path: string) =>
    expect(files, `missing project file ${path}`).toContain(path);
  // Every host records its completion in the project ledger.
  expectFile('.thoth-agents/install-state.json');
  const ledger = readInstallLedger({
    scope: 'project',
    projectRoot: sandbox.project,
  });
  expect(ledger.status).toBe('valid');
  if (ledger.status === 'valid')
    expect(ledger.ledger.harnesses[host]?.version).toBe(VERSION);
  expect(existsSync(getProjectInstallLedgerPath(sandbox.project))).toBe(true);

  if (host === 'claude') {
    // Activation (native project-scope declaration) plus project skills.
    expectFile('.claude/settings.json');
    for (const skill of REQUIRED_SKILLS)
      expectFile(`.claude/skills/${skill.skillName}/SKILL.md`);
  }
  if (host === 'opencode') {
    // Activation, configuration and profiles.
    expectFile('opencode.json');
    expectFile('.opencode/thoth-agents.json');
    expectFile('.opencode/thoth/profiles.json');
    expect(
      JSON.parse(readFileSync(join(sandbox.project, 'opencode.json'), 'utf8'))
        .plugins,
    ).toEqual([OPENCODE_PLUGIN]);
    for (const skill of REQUIRED_SKILLS)
      expectFile(`.agents/skills/${skill.skillName}/SKILL.md`);
  }
  if (host === 'pi') {
    // Activation, configuration, specialists, MCP and the ownership receipt.
    expectFile('.pi/settings.json');
    expectFile('.pi/subagents.json');
    expectFile('.mcp.json');
    expectFile('.thoth-agents/pi-package.json');
    for (const name of PI_SPECIALIST_NAMES) expectFile(`.pi/agents/${name}.md`);
    expect(
      readPiPackageReceipt({ scope: 'project', projectRoot: sandbox.project })
        .status,
    ).toBe('valid');
    expect(
      JSON.parse(
        readFileSync(join(sandbox.project, '.pi', 'settings.json'), 'utf8'),
      ).packages,
    ).toContain(piSource);
  }
}

const MUTATING_CLAUDE =
  /^plugin (marketplace add|install|enable|update|disable|uninstall)\b/;

/** Every captured native command is root-pinned and carries project-scope flags. */
function expectNativeCommandsAreProjectScoped(
  sandbox: Sandbox,
  host: Host,
  calls: readonly NativeCall[],
): void {
  expect(calls.length).toBeGreaterThan(0);
  for (const call of calls) {
    const line = commandLine(call);
    expect(line, line).not.toContain('--global');
    if (!isPiProbe(call)) expect(line, line).not.toContain('--no-approve');
    expect(line, line).not.toContain('--scope user');
    if (isSkillsCall(call)) {
      // npx skills add ... (project install: no --global, root-pinned)
      expect(call.cwd, line).toBe(sandbox.project);
      continue;
    }
    if (call.command === 'claude') {
      expect(call.cwd, line).toBe(sandbox.project);
      const subcommand = call.args.join(' ');
      if (MUTATING_CLAUDE.test(subcommand))
        expect(call.args.slice(-2), line).toEqual(['--scope', 'project']);
      continue;
    }
    if (call.command === 'pi') {
      expect(call.cwd, line).toBe(sandbox.project);
      const mutation = ['install', 'remove', 'update'].includes(
        call.args[0] ?? '',
      );
      if (mutation) expect(call.args, line).toContain('-l');
      if (mutation || call.args[0] === 'list')
        expect(call.args, line).toContain('--approve');
    }
  }
  const nativeHost = calls.filter(
    (call) => call.command === (host === 'claude' ? 'claude' : 'pi'),
  );
  if (host !== 'opencode') expect(nativeHost.length).toBeGreaterThan(0);
  const skillCalls = calls.filter(isSkillsCall);
  expect(skillCalls.length).toBeGreaterThan(0);
}

function expectNoGlobalWrites(
  sandbox: Sandbox,
  before: Record<string, string>,
): void {
  const after = digest(sandbox.userRoot);
  const created = Object.keys(after).filter((path) => !(path in before));
  const deleted = Object.keys(before).filter((path) => !(path in after));
  const modified = Object.keys(before).filter(
    (path) => path in after && after[path] !== before[path],
  );
  expect({ created, deleted, modified }).toEqual({
    created: [],
    deleted: [],
    modified: [],
  });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

beforeEach(() => {
  native.calls.length = 0;
  native.handler = undefined;
  for (const spy of Object.values(quiet))
    spy.mockClear().mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  native.handler = undefined;
  for (const base of bases.splice(0))
    rmSync(base, { recursive: true, force: true });
});

describe.each(HOSTS)('project-scope isolation: %s', (host) => {
  test('install, update (apply) and sync write only under the project root', async () => {
    const sandbox = createSandbox();
    expect(sandbox.project).not.toBe(process.cwd());
    native.handler = nativeHandler(sandbox, host);
    const before = digest(sandbox.userRoot);
    expect(Object.keys(before).length).toBeGreaterThan(0);

    const steps: Array<[string, () => Promise<number>]> = [
      ['install', () => runInstall(sandbox, host)],
      ['update', () => runOperation(sandbox, host, 'update')],
      [
        'sync',
        async () => {
          // Claude sync is only applicable when something drifted: remove one
          // project skill so the native reconciliation really runs.
          if (host === 'claude')
            rmSync(
              join(
                sandbox.project,
                '.claude',
                'skills',
                REQUIRED_SKILLS[0].skillName,
              ),
              { recursive: true, force: true },
            );
          return runOperation(sandbox, host, 'sync');
        },
      ],
    ];
    for (const [name, step] of steps) {
      const code = await step();
      const output = quiet.log.mock.calls
        .concat(quiet.error.mock.calls)
        .flat()
        .join('\n');
      expect(code, `${name} exit code\n${output}`).toBe(0);
      // Each step is checked on its own so a leak names the offending flow.
      expectNoGlobalWrites(sandbox, before);
    }

    expectProjectFiles(sandbox, host);
    expectNativeCommandsAreProjectScoped(sandbox, host, native.calls);

    expectProviderCalls(sandbox, host, [false, false]);
  });

  test('the global ledger is untouched while the project ledger records the install', async () => {
    const sandbox = createSandbox();
    native.handler = nativeHandler(sandbox, host);
    const globalLedger = join(
      sandbox.xdgConfig,
      'thoth-agents',
      'install-state.json',
    );
    const globalBefore = readFileSync(globalLedger, 'utf8');

    expect(await runInstall(sandbox, host)).toBe(0);

    expect(readFileSync(globalLedger, 'utf8')).toBe(globalBefore);
    expect(
      readInstallLedger({ scope: 'project', projectRoot: sandbox.project })
        .status,
    ).toBe('valid');
  });
});

test.each([
  '.opencode',
  '.thoth-agents',
])('rejects an OpenCode project install when %s links to global config', async (destination) => {
  const sandbox = createSandbox();
  native.handler = nativeHandler(sandbox, 'opencode');
  const global =
    destination === '.opencode'
      ? sandbox.opencodeDir
      : join(sandbox.xdgConfig, 'thoth-agents');
  symlinkSync(
    global,
    join(sandbox.project, destination),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  const before = digest(sandbox.userRoot);
  const beforeProject = digest(sandbox.project);

  expect(await runInstall(sandbox, 'opencode')).toBe(1);
  expect(consoleOutput()).toContain('outside the project root');
  expectNoGlobalWrites(sandbox, before);
  expect(digest(sandbox.project)).toEqual(beforeProject);
  expect(native.calls).toEqual([]);
});

test.each(
  HOSTS,
)('rejects a %s project update before writes when its skills directory escapes', async (host) => {
  const sandbox = createSandbox();
  native.handler = nativeHandler(sandbox, host);
  const destination = join(
    sandbox.project,
    host === 'claude' ? '.claude' : '.agents',
    'skills',
  );
  const globalSkills = join(sandbox.piDir, 'skills');
  mkdirSync(dirname(destination), { recursive: true });
  put(join(globalSkills, 'unrelated', 'SKILL.md'), 'global skill');
  symlinkSync(
    globalSkills,
    destination,
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  const before = digest(sandbox.userRoot);
  const beforeProject = digest(sandbox.project);

  expect(await runOperation(sandbox, host, 'update')).toBe(1);
  expect(consoleOutput()).toContain('outside the project root');
  expectNoGlobalWrites(sandbox, before);
  expect(digest(sandbox.project)).toEqual(beforeProject);
});

test
  .runIf(process.platform === 'win32')
  .each(['equal to', 'inside', 'containing'])(
  'rejects an OpenCode project install %s the USERPROFILE config when HOME differs',
  async (overlap) => {
    const sandbox = createSandbox();
    native.handler = nativeHandler(sandbox, 'opencode');
    const profile = join(sandbox.userRoot, 'windows-profile');
    vi.stubEnv('USERPROFILE', profile);
    vi.stubEnv('OPENCODE_CONFIG_DIR', undefined);
    vi.stubEnv('XDG_CONFIG_HOME', undefined);
    const globalConfig = getConfigDir();
    expect(globalConfig).toBe(join(profile, '.config', 'opencode'));
    put(join(globalConfig, 'opencode.json'), '{"theme":"user"}\n');
    sandbox.project =
      overlap === 'equal to'
        ? globalConfig
        : overlap === 'inside'
          ? join(globalConfig, 'nested-project')
          : dirname(globalConfig);
    mkdirSync(sandbox.project, { recursive: true });
    const before = digest(sandbox.userRoot);
    const beforeEntries = readdirSync(sandbox.project).sort();

    expect(await runInstall(sandbox, 'opencode')).toBe(1);
    expect(consoleOutput()).toContain('overlaps protected global directory');
    expectNoGlobalWrites(sandbox, before);
    expect(readdirSync(sandbox.project).sort()).toEqual(beforeEntries);
    expect(native.calls).toEqual([]);
  },
);

test('Pi first-party native verification uses --project-root without changing probe isolation', async () => {
  const sandbox = createSandbox();
  expect(sandbox.project).not.toBe(process.cwd());
  native.handler = nativeHandler(sandbox, 'pi');

  expect(await runInstall(sandbox, 'pi')).toBe(0);

  const probes = native.calls.filter(isPiProbe);
  expect(probes).toEqual([
    expect.objectContaining({
      cwd: sandbox.project,
      args: expect.arrayContaining([
        '--no-approve',
        '--offline',
        '--no-extensions',
      ]),
      piHome: expect.stringContaining('thoth-pi-observer-'),
    }),
  ]);
});

describe('project-scope isolation: runtime startup', () => {
  const opencodeContext = (sandbox: Sandbox) =>
    ({ location: { directory: sandbox.project } }) as unknown as Plugin.Context;

  function startOpenCode(sandbox: Sandbox): void {
    const deps = loadOpenCodeDependencies(opencodeContext(sandbox));
    deps.toolState.refresh();
  }

  function startPi(sandbox: Sandbox) {
    const handlers = new Map<string, (...args: never[]) => unknown>();
    const notify = vi.fn();
    piExtension(
      { on: (name, handler) => handlers.set(name, handler as never) } as never,
      { packageRoot: sandbox.packageRoot, piRoot: sandbox.piDir },
    );
    (handlers.get('session_start') as unknown as (...a: unknown[]) => void)(
      {},
      { cwd: sandbox.project, isProjectTrusted: () => true, ui: { notify } },
    );
    return notify;
  }

  test('OpenCode: a project-declared plugin without a ledger never touches global files', () => {
    const sandbox = createSandbox();
    put(
      join(sandbox.project, 'opencode.json'),
      `{"plugins":["${OPENCODE_PLUGIN}"]}`,
    );
    put(
      join(sandbox.project, '.opencode', 'thoth', 'tools.json'),
      LEGACY_TOOLS,
    );
    const before = digest(sandbox.userRoot);

    startOpenCode(sandbox);

    expect(existsSync(getProjectInstallLedgerPath(sandbox.project))).toBe(
      false,
    );
    expectNoGlobalWrites(sandbox, before);
    const migrated = JSON.parse(
      readFileSync(
        join(sandbox.project, '.opencode', 'thoth', 'tools.json'),
        'utf8',
      ),
    );
    expect(migrated).toEqual(JSON.parse(LEGACY_TOOLS));
  });

  test('OpenCode: startup after a full project install leaves global files byte-identical', async () => {
    const sandbox = createSandbox();
    native.handler = nativeHandler(sandbox, 'opencode');
    expect(await runInstall(sandbox, 'opencode')).toBe(0);
    const before = digest(sandbox.userRoot);

    startOpenCode(sandbox);

    expectNoGlobalWrites(sandbox, before);
  });

  test('Pi: a project-declared package without a receipt or ledger never touches global files', () => {
    const sandbox = createSandbox();
    put(
      join(sandbox.project, '.pi', 'settings.json'),
      JSON.stringify({ packages: [PI_SOURCE] }),
    );
    const before = digest(sandbox.userRoot);

    const notify = startPi(sandbox);

    expect(existsSync(join(sandbox.project, '.thoth-agents'))).toBe(false);
    expect(existsSync(join(sandbox.project, '.pi', 'agents'))).toBe(false);
    expect(notify).toHaveBeenCalledWith(
      expect.stringContaining('receipt'),
      'warning',
    );
    expectNoGlobalWrites(sandbox, before);
  });

  test('Pi: startup after a full project install keeps global agents and APPEND_SYSTEM byte-identical', async () => {
    const sandbox = createSandbox();
    native.handler = nativeHandler(sandbox, 'pi');
    expect(await runInstall(sandbox, 'pi')).toBe(0);
    const before = digest(sandbox.userRoot);

    startPi(sandbox);
    startPi(sandbox);

    expectNoGlobalWrites(sandbox, before);
    expect(
      existsSync(join(sandbox.piDir, 'agents', 'thoth-librarian.md')),
    ).toBe(true);
  });
});

function expectProviderCalls(sandbox: Sandbox, host: Host, dryRuns: boolean[]) {
  const calls = native.calls.filter(isProviderCall);
  expect(calls).toHaveLength(dryRuns.length);
  for (const [index, dryRun] of dryRuns.entries()) {
    const call = calls[index];
    expect(call.cwd).toBe(sandbox.project);
    const tail = [
      `--scope=project`,
      `--project-root=${sandbox.project}`,
      ...(dryRun ? ['--plan'] : []),
      '--json',
    ];
    if (process.platform === 'win32') {
      expect(call.args).toEqual([
        expect.stringContaining(
          `npx -y "thoth-mem@>=0.9.0" setup ${host} ${tail.map((arg) => (arg.startsWith('--project-root=') ? `"${arg}"` : arg)).join(' ')}"`,
        ),
      ]);
    } else {
      expect(call.command).toBe('npx');
      expect(call.args).toEqual([
        '-y',
        'thoth-mem@>=0.9.0',
        'setup',
        host,
        ...tail,
      ]);
    }
  }
}

function consoleOutput(): string {
  return Object.values(quiet)
    .flatMap((spy) => spy.mock.calls)
    .flat()
    .join('\n');
}

test('explicit local Pi project install omits provider setup and still records completion', async () => {
  const sandbox = createSandbox();
  native.handler = nativeHandler(sandbox, 'pi');
  expect(
    await runInstall(
      sandbox,
      'pi',
      `--local-package-root=${sandbox.packageRoot}`,
    ),
    consoleOutput(),
  ).toBe(0);
  expectProviderCalls(sandbox, 'pi', []);
  expect(consoleOutput()).toContain(
    'Local thoth-agents install omits thoth-mem setup',
  );
  expectProjectFiles(
    sandbox,
    'pi',
    join('npm', 'node_modules', 'thoth-agents'),
  );
});

describe.each(HOSTS)('project-scope provider contract: %s', (host) => {
  test('reports existing global activation and records install and update completion', async () => {
    const sandbox = createSandbox();
    native.handler = nativeHandler(sandbox, host, true);
    const before = digest(sandbox.userRoot);
    expect(await runInstall(sandbox, host), consoleOutput()).toBe(0);
    expect(consoleOutput()).toContain(globalProviderWarning(host));
    expect(consoleOutput()).not.toContain(
      'thoth-mem setup completed through its provider-owned installer',
    );
    expect(consoleOutput()).not.toContain(
      'thoth-mem setup complete through its provider-owned installer',
    );
    expectProjectFiles(sandbox, host);

    rmSync(getProjectInstallLedgerPath(sandbox.project));
    for (const spy of Object.values(quiet)) spy.mockClear();
    expect(await runOperation(sandbox, host, 'update'), consoleOutput()).toBe(
      0,
    );
    expect(consoleOutput()).toContain('user-scope-active');
    expect(consoleOutput()).toContain(globalProviderWarning(host));
    expectProjectFiles(sandbox, host);
    expectProviderCalls(sandbox, host, [false, false]);
    expectNoGlobalWrites(sandbox, before);
  });

  test('dry-run probes with --plan without recording completion', async () => {
    const sandbox = createSandbox();
    native.handler = nativeHandler(sandbox, host);
    expect(await runInstall(sandbox, host, '--dry-run'), consoleOutput()).toBe(
      0,
    );
    expectProviderCalls(sandbox, host, [true]);
    expect(existsSync(getProjectInstallLedgerPath(sandbox.project))).toBe(
      false,
    );
  });

  test('operation preview displays the project probe without running it', async () => {
    const sandbox = createSandbox();
    native.handler = nativeHandler(sandbox, host);
    expect(
      await runOperation(sandbox, host, 'update', false),
      consoleOutput(),
    ).toBe(0);
    expect(consoleOutput()).toContain('thoth-mem@>=0.9.0');
    expect(consoleOutput()).toContain(`--project-root=${sandbox.project}`);
    expect(consoleOutput()).toMatch(/--scope=project.*--plan --json/);
    expectProviderCalls(sandbox, host, []);
    expect(
      await runOperation(sandbox, host, 'status', false),
      consoleOutput(),
    ).toBe(0);
    expectProviderCalls(sandbox, host, []);
  });
});
