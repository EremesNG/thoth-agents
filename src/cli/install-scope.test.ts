import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  applyScopeArg,
  CODEX_GLOBAL_ONLY_MESSAGE,
  getProjectInstallLedgerPath,
  getProjectPiPackageReceiptPath,
  getProjectStateDir,
  getScopeError,
  type InstallScopeArgs,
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

  test('guards project scope per harness and Codex permanently', () => {
    expect(getScopeError('claude', 'user')).toBeUndefined();
    expect(getScopeError('claude', undefined)).toBeUndefined();
    expect(getScopeError('codex', 'project')).toBe(CODEX_GLOBAL_ONLY_MESSAGE);
    for (const harness of ['claude', 'opencode', 'pi'] as const) {
      expect(getScopeError(harness, 'project')).toContain('not yet supported');
    }
  });
});
