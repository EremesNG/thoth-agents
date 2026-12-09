import { createHash } from 'node:crypto';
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
import { afterEach, describe, expect, test } from 'vitest';
import { THOTH_OWNED_SKILL_NAMES } from '../../harness/core/owned-skills';
import { PI_ROOT_END, PI_ROOT_START } from '../../harness/writers/pi-agent';
import { PI_PACKAGE_SPECS } from '../pi-install';
import { writePiPackageReceipt } from '../pi-package-receipt';
import { PI_SPECIALIST_NAMES } from '../pi-resources';
import {
  applyPiPlan,
  buildPiInstallPlan,
  buildPiSyncPlan,
  getPiStatus,
  type PiOperationContext,
} from './pi';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

const SOURCE = 'npm:thoth-agents@1.0.0';

function walk(root: string): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? walk(join(root, entry.name))
      : [join(root, entry.name)],
  );
}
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

function projectFixture() {
  const base = mkdtempSync(join(tmpdir(), 'thoth-pi-op-project-'));
  roots.push(base);
  const projectRoot = join(base, 'project');
  const homeDir = join(base, 'home');
  const piAgentDir = join(base, 'pi-agent');
  const xdg = join(base, 'xdg');
  const npmRoot = join(projectRoot, '.pi', 'npm', 'node_modules');
  const packageRoot = join(npmRoot, 'thoth-agents');
  mkdirSync(join(packageRoot, 'dist'), { recursive: true });
  writeFileSync(join(packageRoot, 'dist', 'pi.js'), 'export default () => {}');
  writeFileSync(
    join(packageRoot, 'package.json'),
    '{"name":"thoth-agents","version":"1.0.0"}',
  );
  for (const name of THOTH_OWNED_SKILL_NAMES) {
    mkdirSync(join(packageRoot, 'skills', name), { recursive: true });
    writeFileSync(
      join(packageRoot, 'skills', name, 'SKILL.md'),
      `---\nname: ${name}\ndescription: Test ${name}\n---\n`,
    );
  }
  mkdirSync(join(packageRoot, 'pi', 'agents'), { recursive: true });
  for (const name of PI_SPECIALIST_NAMES)
    writeFileSync(
      join(packageRoot, 'pi', 'agents', `${name}.md`),
      `---\nname: ${name}\nmanaged-by: thoth-agents\n---\n${name}\n`,
    );
  for (const spec of PI_PACKAGE_SPECS) {
    const path = join(npmRoot, spec.packageName);
    mkdirSync(path, { recursive: true });
    writeFileSync(
      join(path, 'package.json'),
      JSON.stringify({ name: spec.packageName, version: spec.version }),
    );
  }
  writeFileSync(
    join(projectRoot, '.pi', 'settings.json'),
    JSON.stringify({
      packages: [SOURCE, ...PI_PACKAGE_SPECS.map((spec) => spec.source)],
    }),
  );
  const sha256 = (path: string) =>
    createHash('sha256').update(readFileSync(path)).digest('hex');
  expect(
    writePiPackageReceipt(
      {
        schemaVersion: 1,
        owner: 'thoth-agents',
        scope: 'project',
        packageName: 'thoth-agents',
        source: SOURCE,
        installSource: SOURCE,
        version: '1.0.0',
        manifestSha256: sha256(join(packageRoot, 'package.json')),
        extensionSha256: sha256(join(packageRoot, 'dist', 'pi.js')),
      },
      { scope: 'project', projectRoot },
    ).success,
  ).toBe(true);
  // Migratable user-scope artifacts a project operation must never touch.
  const retired = readFileSync(
    new URL('../fixtures/pi-v0.18-retired-librarian.md', import.meta.url),
    'utf8',
  );
  for (const [path, content] of [
    [join(piAgentDir, 'agents', 'thoth-librarian.md'), retired],
    [
      join(piAgentDir, 'agents', 'thoth-explorer.md'),
      '---\nname: thoth-explorer\nmanaged-by: thoth-agents\ntools: read\n---\n',
    ],
    [
      join(piAgentDir, 'APPEND_SYSTEM.md'),
      `keep\n${PI_ROOT_START}\nlegacy\n${PI_ROOT_END}\n`,
    ],
    [join(xdg, 'mcp', 'mcp.json'), '{"mcpServers":{}}\n'],
  ] as const) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
  const calls: Array<{
    command: string;
    args: readonly string[];
    cwd?: string;
  }> = [];
  const context: PiOperationContext = {
    cwd: base,
    scope: 'project',
    projectRoot,
    homeDir,
    env: { PI_CODING_AGENT_DIR: piAgentDir, XDG_CONFIG_HOME: xdg },
    packageRoot,
    piCommandExecutor: (command, args, options) => {
      calls.push({ command, args, cwd: options?.cwd });
      if (command === 'node')
        return { exitCode: 0, stdout: 'v24.20.0', stderr: '' };
      return { exitCode: 0, stdout: '1.5.0', stderr: '' };
    },
    inspectPiPackageSkills: () => ({ success: true, skills: [], issues: [] }),
  } as PiOperationContext;
  return {
    base,
    projectRoot,
    homeDir,
    piAgentDir,
    xdg,
    packageRoot,
    calls,
    context,
  };
}

describe('Pi project-scope operations', () => {
  test('status reads the project receipt and settings without asking Pi to trust the project', () => {
    const fixture = projectFixture();

    const status = getPiStatus(fixture.context);

    const byLabel = (label: string) =>
      status.targets.find((target) => target.label === label);
    expect(byLabel('First-party Pi package ownership')?.observed).toBe(
      'owned-current',
    );
    expect(byLabel('First-party Pi ownership receipt')).toMatchObject({
      path: join(fixture.projectRoot, '.thoth-agents', 'pi-package.json'),
      state: 'installed',
    });
    expect(byLabel('First-party Pi configured source')?.state).toBe(
      'installed',
    );
    // Read-only: probe only the runtime, without native package listing or trust.
    expect(fixture.calls.filter(({ command }) => command === 'pi')).toEqual([
      { command: 'pi', args: ['--version'], cwd: fixture.projectRoot },
    ]);
    // Managed targets are project-local.
    const mcp = status.targets.find((target) =>
      target.label?.includes('MCP entry'),
    );
    expect(mcp?.path).toBe(join(fixture.projectRoot, '.mcp.json'));
  });

  test('status reports a missing project receipt as unowned even with a user receipt', () => {
    const fixture = projectFixture();
    rmSync(join(fixture.projectRoot, '.thoth-agents'), { recursive: true });

    const status = getPiStatus(fixture.context);

    expect(
      status.targets.find(
        (target) => target.label === 'First-party Pi ownership receipt',
      )?.state,
    ).toBe('missing');
  });

  test('install plans required skills without --global at the project root', () => {
    const fixture = projectFixture();

    const plan = buildPiInstallPlan(fixture.context);

    const item = plan.items.find((candidate) =>
      candidate.title.includes('required external skills'),
    );
    const commands = JSON.parse(item?.preview ?? '[]') as {
      args: string[];
      cwd?: string;
    }[];
    expect(commands.length).toBeGreaterThan(0);
    for (const command of commands) {
      expect(command.args.join(' ')).not.toContain('--global');
      expect(command.args.join(' ')).toContain('--copy');
      expect(command.cwd).toBe(fixture.projectRoot);
    }
  });

  test('sync writes MCP and specialists under the project and skips global migrations', () => {
    const fixture = projectFixture();
    const before = {
      agent: snapshot(fixture.piAgentDir),
      xdg: snapshot(fixture.xdg),
      home: snapshot(fixture.homeDir),
    };

    const plan = buildPiSyncPlan(fixture.context);
    expect(plan.canApply).toBe(true);
    const result = applyPiPlan(plan);

    expect(result.applied).toBe(true);
    expect(
      Object.keys(
        JSON.parse(readFileSync(join(fixture.projectRoot, '.mcp.json'), 'utf8'))
          .mcpServers,
      ).sort(),
    ).toEqual(['context7', 'grep']);
    for (const name of PI_SPECIALIST_NAMES)
      expect(
        existsSync(join(fixture.projectRoot, '.pi', 'agents', `${name}.md`)),
      ).toBe(true);
    for (const target of result.changedTargets)
      expect(
        relative(fixture.projectRoot, target.path ?? '').startsWith('..'),
      ).toBe(false);
    expect({
      agent: snapshot(fixture.piAgentDir),
      xdg: snapshot(fixture.xdg),
      home: snapshot(fixture.homeDir),
    }).toEqual(before);
  });
});
