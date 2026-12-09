import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { PI_ROOT_END, PI_ROOT_START } from '../harness/writers/pi-agent';
import { install } from './install';
import { readInstallLedger } from './install-ledger';
import {
  applyPiSetup,
  buildPiSetupPlan,
  PI_PACKAGE_SPECS,
  type PiCommandExecutor,
  type PiSetupOptions,
} from './pi-install';
import { readPiPackageReceipt } from './pi-package-receipt';
import { PI_SPECIALIST_NAMES } from './pi-resources';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

const VERSION = '0.3.12';
const SOURCE = `npm:thoth-agents@${VERSION}`;

function walk(root: string): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? walk(join(root, entry.name))
      : [join(root, entry.name)],
  );
}

/** Byte snapshot of every file below `root`, keyed by relative path. */
function snapshot(root: string): Record<string, string> {
  return Object.fromEntries(
    walk(root)
      .sort()
      .map((path) => [
        relative(root, path),
        readFileSync(path).toString('hex'),
      ]),
  );
}

function sandbox() {
  const base = mkdtempSync(join(tmpdir(), 'thoth-pi-project-install-'));
  roots.push(base);
  const homeDir = join(base, 'home');
  const piAgentDir = join(base, 'pi-agent');
  const xdg = join(base, 'xdg');
  const projectRoot = join(base, 'project');
  const packageRoot = join(base, 'root-package');
  mkdirSync(projectRoot, { recursive: true });
  mkdirSync(join(packageRoot, 'pi', 'agents'), { recursive: true });
  writeFileSync(
    join(packageRoot, 'package.json'),
    JSON.stringify({ name: 'thoth-agents', version: VERSION }),
  );
  for (const name of PI_SPECIALIST_NAMES)
    writeFileSync(
      join(packageRoot, 'pi', 'agents', `${name}.md`),
      `---\nname: ${name}\nmanaged-by: thoth-agents\n---\n${name}\n`,
    );
  // Pre-existing user-scope state that a project install must never touch.
  const retired = readFileSync(
    new URL('./fixtures/pi-v0.18-retired-librarian.md', import.meta.url),
    'utf8',
  );
  const userFiles: Array<[string, string]> = [
    [join(piAgentDir, 'settings.json'), '{"theme":"user"}\n'],
    [join(piAgentDir, 'subagents.json'), '{"user":true}\n'],
    [join(piAgentDir, 'agents', 'thoth-librarian.md'), retired],
    [
      join(piAgentDir, 'agents', 'thoth-explorer.md'),
      '---\nname: thoth-explorer\nmanaged-by: thoth-agents\ntools: read\n---\n',
    ],
    [
      join(piAgentDir, 'APPEND_SYSTEM.md'),
      `keep\n${PI_ROOT_START}\nlegacy root\n${PI_ROOT_END}\n`,
    ],
    [join(xdg, 'mcp', 'mcp.json'), '{"mcpServers":{"user":{"url":"u"}}}\n'],
  ];
  for (const [path, content] of userFiles) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
  const env = {
    HOME: homeDir,
    USERPROFILE: homeDir,
    PI_CODING_AGENT_DIR: piAgentDir,
    XDG_CONFIG_HOME: xdg,
  };
  return { base, homeDir, piAgentDir, xdg, projectRoot, packageRoot, env };
}

type Sandbox = ReturnType<typeof sandbox>;

/** Mock of native Pi that models `-l` as writing <root>/.pi/settings.json. */
function nativePi(paths: Sandbox, { userCopy = false } = {}) {
  const settingsPath = join(paths.projectRoot, '.pi', 'settings.json');
  const calls: string[][] = [];
  const installed = new Map<string, string>();
  const writeSettings = () => {
    mkdirSync(dirname(settingsPath), { recursive: true });
    const current = existsSync(settingsPath)
      ? JSON.parse(readFileSync(settingsPath, 'utf8'))
      : {};
    writeFileSync(
      settingsPath,
      `${JSON.stringify({ ...current, packages: [...installed.keys()] })}\n`,
    );
  };
  const executor = (command: string, args: readonly string[]) => {
    calls.push([command, ...args]);
    if (command === 'node')
      return { exitCode: 0, stdout: 'v22.19.0', stderr: '' };
    if (args[0] === '--version')
      return { exitCode: 0, stdout: '1.5.0', stderr: '' };
    if (args[0] === 'install') {
      const source = args[1] ?? '';
      const spec = PI_PACKAGE_SPECS.find((pkg) => pkg.source === source);
      let installedPath = paths.packageRoot;
      if (spec) {
        installedPath = join(paths.projectRoot, '.pi', 'npm', spec.id);
        mkdirSync(installedPath, { recursive: true });
        writeFileSync(
          join(installedPath, 'package.json'),
          JSON.stringify({ name: spec.packageName, version: spec.version }),
        );
      }
      installed.set(source, installedPath);
      writeSettings();
    }
    if (args[0] === 'remove') {
      installed.delete(args[1] ?? '');
      writeSettings();
    }
    if (args[0] === 'list')
      return {
        exitCode: 0,
        stdout: [
          ...(userCopy
            ? [
                'User packages:',
                '  npm:thoth-agents@0.0.1',
                `    ${join(paths.piAgentDir, 'npm', 'thoth-agents')}`,
              ]
            : []),
          'Project packages:',
          ...[...installed].flatMap(([source, path]) => [
            `  ${source}`,
            `    ${path}`,
          ]),
        ].join('\n'),
        stderr: '',
      };
    return { exitCode: 0, stdout: '', stderr: '' };
  };
  return { calls, installed, executor, settingsPath };
}

function projectOptions(
  paths: Sandbox,
  executor: PiCommandExecutor,
): PiSetupOptions {
  return {
    scope: 'project',
    projectRoot: paths.projectRoot,
    cwd: paths.base,
    homeDir: paths.homeDir,
    env: paths.env,
    packageRoot: paths.packageRoot,
    expectedVersion: VERSION,
    commandExecutor: executor,
    receiptOptions: { scope: 'project', projectRoot: paths.projectRoot },
    verifyFirstParty: (input: { source: string; installSource: string }) => ({
      success: true as const,
      receipt: {
        schemaVersion: 1 as const,
        owner: 'thoth-agents' as const,
        scope: 'project' as const,
        packageName: 'thoth-agents' as const,
        source: input.source,
        installSource: input.installSource,
        version: VERSION,
        manifestSha256: 'a'.repeat(64),
        extensionSha256: 'b'.repeat(64),
      },
    }),
  };
}

const inside = (root: string, path: string) =>
  relative(root, path).split(/[\\/]/)[0] !== '..' &&
  !relative(root, path).includes(':');

describe('Pi project-scope setup', () => {
  test('plans native -l installs and project-only targets', () => {
    const paths = sandbox();
    const native = nativePi(paths);
    const plan = buildPiSetupPlan(projectOptions(paths, native.executor));

    expect(plan.blockers).toEqual([]);
    const commands = plan.items.flatMap((item) =>
      item.command ? [item.command.args] : [],
    );
    expect(commands).toEqual([
      ['install', SOURCE, '-l', '--approve'],
      ...PI_PACKAGE_SPECS.map((spec) => [
        'install',
        spec.source,
        '-l',
        '--approve',
      ]),
    ]);
    expect(JSON.stringify(commands)).not.toContain('--no-approve');
    const targets = plan.items
      .filter((item) => !item.command && item.kind !== 'preflight')
      .map((item) => item.target);
    expect(targets).toEqual(
      expect.arrayContaining([
        join(paths.projectRoot, '.pi', 'settings.json'),
        join(paths.projectRoot, '.pi', 'subagents.json'),
        join(paths.projectRoot, '.mcp.json'),
        ...PI_SPECIALIST_NAMES.map((name) =>
          join(paths.projectRoot, '.pi', 'agents', `${name}.md`),
        ),
      ]),
    );
    for (const target of targets)
      expect(inside(paths.projectRoot, target)).toBe(true);
    // Planning mutates nothing.
    expect(native.calls.filter(([, name]) => name === 'install')).toEqual([]);
  });

  test('applies project-only writes, skips global migrations, leaves user state untouched', () => {
    const paths = sandbox();
    const native = nativePi(paths);
    const userBefore = {
      agent: snapshot(paths.piAgentDir),
      xdg: snapshot(paths.xdg),
      home: snapshot(paths.homeDir),
    };

    const result = applyPiSetup(
      buildPiSetupPlan(projectOptions(paths, native.executor)),
    );

    expect(result.error).toBeUndefined();
    expect(result.success).toBe(true);
    // Native commands: every mutation is project-local with one-shot trust.
    const mutations = native.calls.filter(([, name]) =>
      ['install', 'remove'].includes(name ?? ''),
    );
    expect(mutations.map((call) => call.slice(1))).toEqual([
      ['install', SOURCE, '-l', '--approve'],
      ...PI_PACKAGE_SPECS.map((spec) => [
        'install',
        spec.source,
        '-l',
        '--approve',
      ]),
    ]);
    for (const call of native.calls) {
      expect(call).not.toContain('--no-approve');
    }
    // Project files.
    const settings = JSON.parse(
      readFileSync(join(paths.projectRoot, '.pi', 'settings.json'), 'utf8'),
    );
    expect(settings.defaultTools).toEqual(['+codemode', '+tool_search']);
    expect(settings.codemode).toEqual({ mode: 'on' });
    expect(settings.packages).toContain(SOURCE);
    expect(
      JSON.parse(
        readFileSync(join(paths.projectRoot, '.pi', 'subagents.json'), 'utf8'),
      ),
    ).toEqual({ session_resources: 'lean', enable_continue: false });
    const mcp = JSON.parse(
      readFileSync(join(paths.projectRoot, '.mcp.json'), 'utf8'),
    );
    expect(Object.keys(mcp.mcpServers).sort()).toEqual(['context7', 'grep']);
    expect(mcp.mcpServers.grep.url).toBe('https://mcp.grep.app');
    for (const name of PI_SPECIALIST_NAMES)
      expect(
        existsSync(join(paths.projectRoot, '.pi', 'agents', `${name}.md`)),
      ).toBe(true);
    // Project receipt, none for the user.
    const receipt = readPiPackageReceipt({
      scope: 'project',
      projectRoot: paths.projectRoot,
    });
    expect(receipt.status).toBe('valid');
    expect(receipt.path).toBe(
      join(paths.projectRoot, '.thoth-agents', 'pi-package.json'),
    );
    expect(result.receiptCommitted).toBe(true);
    // Every reported change is project-local.
    for (const path of result.changed)
      expect(inside(paths.projectRoot, path)).toBe(true);
    // User-scope state, including migratable legacy artifacts, is byte-identical.
    expect({
      agent: snapshot(paths.piAgentDir),
      xdg: snapshot(paths.xdg),
      home: snapshot(paths.homeDir),
    }).toEqual(userBefore);
  });

  test('a user-scope thoth-agents copy does not block or get touched by a project install', () => {
    const paths = sandbox();
    const native = nativePi(paths, { userCopy: true });
    const before = snapshot(paths.piAgentDir);

    const result = applyPiSetup(
      buildPiSetupPlan(projectOptions(paths, native.executor)),
    );

    expect(result.error).toBeUndefined();
    expect(result.success).toBe(true);
    expect(
      native.calls.some(
        (call) =>
          call[1] === 'remove' && call.includes('npm:thoth-agents@0.0.1'),
      ),
    ).toBe(false);
    expect(snapshot(paths.piAgentDir)).toEqual(before);
  });

  test('removes a project-declared replaced package with -l and never touches the user declaration', () => {
    const paths = sandbox();
    const native = nativePi(paths);
    const incumbent = 'npm:@upstash/context7-pi@0.1.2';
    const incumbentPath = join(
      paths.projectRoot,
      '.pi',
      'npm',
      'node_modules',
      '@upstash',
      'context7-pi',
    );
    mkdirSync(incumbentPath, { recursive: true });
    writeFileSync(
      join(incumbentPath, 'package.json'),
      JSON.stringify({ name: '@upstash/context7-pi', version: '0.1.2' }),
    );
    native.installed.set(incumbent, incumbentPath);
    mkdirSync(join(paths.projectRoot, '.pi'), { recursive: true });
    writeFileSync(
      native.settingsPath,
      JSON.stringify({ packages: [incumbent] }),
    );
    // The same incumbent configured for the user must stay untouched.
    const userSettings = join(paths.piAgentDir, 'settings.json');
    writeFileSync(userSettings, JSON.stringify({ packages: [incumbent] }));
    const before = snapshot(paths.piAgentDir);

    const execute = vi.fn<PiCommandExecutor>(native.executor);
    const plan = buildPiSetupPlan(projectOptions(paths, execute));
    expect(plan.blockers).toEqual([]);
    expect(
      plan.items.filter((item) => item.command?.args[0] === 'remove'),
    ).toEqual([
      expect.objectContaining({
        command: {
          command: 'pi',
          args: ['remove', incumbent, '-l', '--approve'],
        },
      }),
    ]);
    const result = applyPiSetup(plan);

    expect(result.error).toBeUndefined();
    expect(result.success).toBe(true);
    expect(
      execute.mock.calls.filter(([, args]) => args[0] === 'remove'),
    ).toEqual([
      [
        'pi',
        ['remove', incumbent, '-l', '--approve'],
        { cwd: paths.projectRoot },
      ],
    ]);
    expect(snapshot(paths.piAgentDir)).toEqual(before);
  });
});

describe('Pi project-scope install command', () => {
  test('installs with -l, records the project receipt and ledger, and leaves user state untouched', async () => {
    const paths = sandbox();
    const native = nativePi(paths);
    const userBefore = {
      agent: snapshot(paths.piAgentDir),
      xdg: snapshot(paths.xdg),
      home: snapshot(paths.homeDir),
    };
    const { verifyFirstParty: verify } = projectOptions(paths, native.executor);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const installSkill = vi.fn(() => ({
      status: 'installed' as const,
      skillPath: join(paths.base, 'skill'),
    }));
    try {
      const code = await install(
        {
          tui: false,
          agent: 'pi',
          scope: 'project',
          projectRoot: paths.projectRoot,
        },
        {
          homeDir: paths.homeDir,
          resolveExecutingPackageVersion: () => ({
            ok: true,
            version: VERSION,
            packageRoot: paths.packageRoot,
          }),
          piCommandExecutor: native.executor as never,
          verifyPiFirstParty: verify,
          inspectPiPackageSkills: () =>
            ({ success: true, skills: [], issues: [] }) as never,
          installRequiredSkill: installSkill as never,
          runThothMemSetup: () =>
            ({
              success: true,
              evidenceValid: true,
              status: 'complete',
              changed: false,
              harness: 'pi',
              warnings: [],
              restartRequired: false,
              diagnostics: [],
              actions: [],
              receipt: null,
              command: 'npx',
              args: [],
              exitCode: 0,
            }) as never,
        },
      );
      expect(code).toBe(0);
    } finally {
      log.mockRestore();
    }
    const mutations = native.calls
      .filter(([, name]) => name === 'install')
      .map((call) => call.slice(1));
    expect(mutations[0]).toEqual(['install', SOURCE, '-l', '--approve']);
    for (const call of native.calls) expect(call).not.toContain('--no-approve');
    // Required external skills install into the project, never the user home.
    expect(installSkill).toHaveBeenCalled();
    for (const call of installSkill.mock.calls as unknown as [
      unknown,
      unknown,
      { homeDir: string; projectRoot?: string },
    ][])
      expect(call[2].projectRoot).toBe(paths.projectRoot);
    expect(
      readPiPackageReceipt({ scope: 'project', projectRoot: paths.projectRoot })
        .status,
    ).toBe('valid');
    const ledger = readInstallLedger({
      scope: 'project',
      projectRoot: paths.projectRoot,
    });
    expect(ledger.status).toBe('valid');
    expect(
      existsSync(
        join(paths.projectRoot, '.thoth-agents', 'install-state.json'),
      ),
    ).toBe(true);
    expect({
      agent: snapshot(paths.piAgentDir),
      xdg: snapshot(paths.xdg),
      home: snapshot(paths.homeDir),
    }).toEqual(userBefore);
  });
});
