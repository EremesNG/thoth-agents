import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  applyScopeArg,
  assertProjectContainment,
  CODEX_GLOBAL_ONLY_MESSAGE,
  getProjectInstallLedgerPath,
  getProjectPiPackageReceiptPath,
  getProjectStateDir,
  getScopeError,
  type InstallScopeArgs,
  PROJECT_SCOPE_SUPPORT,
  parseProjectRootValue,
  parseScopeValue,
  resolveInstallScope,
} from './install-scope';

describe('install scope', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'thoth-scope-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  test('parses scope values and rejects unknown ones', () => {
    expect(parseScopeValue('user')).toBe('user');
    expect(parseScopeValue('project')).toBe('project');
    expect(() => parseScopeValue('local')).toThrow('Unsupported --scope');
    expect(() => parseScopeValue('')).toThrow('Unsupported --scope');
  });

  test('accepts only existing absolute directories as project root', () => {
    expect(parseProjectRootValue(root)).toBe(resolve(root));
    expect(() => parseProjectRootValue('relative/dir')).toThrow('absolute');
    expect(() => parseProjectRootValue('')).toThrow('requires a value');
    expect(() => parseProjectRootValue(join(root, 'missing'))).toThrow(
      'existing directory',
    );
    const file = join(root, 'file.txt');
    writeFileSync(file, 'x');
    expect(() => parseProjectRootValue(file)).toThrow('existing directory');
  });

  test('applyScopeArg consumes only scope options', () => {
    const target: InstallScopeArgs = {};
    expect(applyScopeArg('--scope=project', target)).toBe(true);
    expect(applyScopeArg(`--project-root=${root}`, target)).toBe(true);
    expect(applyScopeArg('--dry-run', target)).toBe(false);
    expect(target).toEqual({ scope: 'project', projectRoot: resolve(root) });
  });

  test('resolves defaults to user scope and resolved cwd', () => {
    expect(resolveInstallScope({}, root)).toEqual({
      scope: 'user',
      projectRoot: resolve(root),
    });
    expect(
      resolveInstallScope({ scope: 'project', projectRoot: '/x' }, root),
    ).toEqual({ scope: 'project', projectRoot: '/x' });
  });

  test('derives project state paths under .thoth-agents', () => {
    expect(getProjectStateDir(root)).toBe(join(root, '.thoth-agents'));
    expect(getProjectInstallLedgerPath(root)).toBe(
      join(root, '.thoth-agents', 'install-state.json'),
    );
    expect(getProjectPiPackageReceiptPath(root)).toBe(
      join(root, '.thoth-agents', 'pi-package.json'),
    );
  });

  describe('project containment', () => {
    const linkDir = (target: string, link: string) =>
      symlinkSync(
        target,
        link,
        process.platform === 'win32' ? 'junction' : 'dir',
      );

    test('allows a project root alias and missing destinations below an in-project link', () => {
      const project = join(root, 'project');
      const alias = join(root, 'alias');
      mkdirSync(join(project, 'config'), { recursive: true });
      linkDir(project, alias);
      linkDir(join(project, 'config'), join(project, '.opencode'));
      expect(() =>
        assertProjectContainment(alias, ['.opencode/thoth/profiles.json']),
      ).not.toThrow();
    });

    test('rejects nested links outside the project even when the destination is missing', () => {
      const project = join(root, 'project');
      const outside = join(root, 'project-sibling');
      mkdirSync(join(project, '.opencode'), { recursive: true });
      mkdirSync(outside);
      linkDir(outside, join(project, '.opencode', 'thoth'));
      for (const destination of ['.opencode', '.opencode/thoth/missing.json']) {
        expect(() => assertProjectContainment(project, [destination])).toThrow(
          'outside the project root',
        );
      }
    });

    test('rejects a dangling project destination link', () => {
      linkDir(join(root, 'missing'), join(root, '.thoth-agents'));
      expect(() => assertProjectContainment(root, ['.thoth-agents'])).toThrow(
        'Cannot verify project containment',
      );
    });

    test.each([
      ['user ledger', 'xdg/thoth-agents'],
      ['custom ledger', 'ledger-config/thoth-agents'],
      ['custom OpenCode', 'custom-opencode'],
      ['XDG OpenCode', 'xdg/opencode'],
      ['custom Pi', 'custom-pi'],
      ['default Pi', 'home/.pi/agent'],
      ['custom Claude', 'custom-claude'],
      ['default Claude', 'home/.claude'],
      ['XDG MCP', 'xdg/mcp'],
    ])('rejects projects at or inside the protected %s directory', (_label, config) => {
      const options = {
        env: {
          HOME: join(root, 'home'),
          XDG_CONFIG_HOME: join(root, 'xdg'),
          OPENCODE_CONFIG_DIR: join(root, 'custom-opencode'),
          PI_CODING_AGENT_DIR: join(root, 'custom-pi'),
          CLAUDE_CONFIG_DIR: join(root, 'custom-claude'),
        },
        ...(config.startsWith('ledger-config')
          ? { configRoot: join(root, 'ledger-config') }
          : {}),
      };
      const global = join(root, config);
      const inside = join(global, 'inside');
      mkdirSync(inside, { recursive: true });
      const alias = join(root, 'alias');
      linkDir(global, alias);
      for (const selection of [alias, inside]) {
        expect(() => assertProjectContainment(selection, [], options)).toThrow(
          'overlaps protected global directory',
        );
      }
    });

    test.each([
      '.config/opencode',
      '.pi/agent',
      '.claude',
      '.config/thoth-agents',
      '.config/mcp',
    ])('protects %s under both HOME and USERPROFILE', (relativePath) => {
      const env = {
        HOME: join(root, 'home'),
        USERPROFILE: join(root, 'profile'),
      };
      for (const home of [env.HOME, env.USERPROFILE]) {
        const globalDir = join(home, relativePath);
        mkdirSync(globalDir, { recursive: true });
        expect(() => assertProjectContainment(globalDir, [], { env })).toThrow(
          'overlaps protected global directory',
        );
      }
    });

    test('rejects projects physically enclosing a missing protected directory', () => {
      const project = join(root, 'project');
      const xdg = join(root, 'xdg');
      mkdirSync(join(project, 'config'), { recursive: true });
      linkDir(join(project, 'config'), xdg);
      expect(() =>
        assertProjectContainment(project, [], {
          env: { XDG_CONFIG_HOME: xdg },
        }),
      ).toThrow('overlaps protected global directory');
    });
  });

  test('guards project scope per harness and Codex permanently', () => {
    expect(getScopeError('claude', 'user')).toBeUndefined();
    expect(getScopeError('claude', undefined)).toBeUndefined();
    expect(getScopeError('codex', 'project')).toBe(CODEX_GLOBAL_ONLY_MESSAGE);
    expect(PROJECT_SCOPE_SUPPORT.pi).toBe(true);
    expect(getScopeError('pi', 'project')).toBeUndefined();
  });
});
