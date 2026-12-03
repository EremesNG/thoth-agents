import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { resolveCli } from './cli.js';
import { buildIsolatedEnv } from './environment.js';
import { runOpenCode } from './runner.js';

function withScratch(check: (root: string) => void) {
  const root = mkdtempSync(join(tmpdir(), 'thoth-opencode-guards-'));
  try {
    check(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('constructs isolated path directories and inherits only platform essentials', () => {
  withScratch((root) => {
    const { cwd, env } = buildIsolatedEnv(root, {
      HOME: 'host-home',
      OPENCODE_CONFIG_DIR: 'host-opencode-config',
      XDG_DATA_HOME: 'host-data',
      OPENCODE_DISABLE_PROJECT_CONFIG: '0',
      OPENCODE_CONFIG_CONTENT: 'host-config-override',
      OPENAI_API_KEY: 'host-auth-token',
      HTTPS_PROXY: 'host-proxy',
      PATH: 'platform-path',
    });
    expect(cwd).toBe(join(root, 'config', 'opencode'));
    expect(env).toMatchObject({
      PATH: 'platform-path',
      HOME: join(root, 'home'),
      XDG_DATA_HOME: join(root, 'data'),
      OPENCODE_CONFIG_DIR: cwd,
      OPENCODE_DISABLE_PROJECT_CONFIG: '1',
      OPENCODE_DISABLE_CLAUDE_CODE: '1',
      OPENCODE_DISABLE_MODELS_FETCH: '1',
    });
    for (const key of [
      'OPENCODE_CONFIG_CONTENT',
      'OPENAI_API_KEY',
      'HTTPS_PROXY',
    ]) {
      expect(env).not.toHaveProperty(key);
    }
    expect(existsSync(cwd)).toBe(true);
    expect(existsSync(env.XDG_DATA_HOME)).toBe(true);
  });
});

test('prefers the explicit CLI override and reports an invalid override without falling back', () => {
  expect(resolveCli({ OPENCODE_E2E_BIN: process.execPath })).toBe(
    process.execPath,
  );
  const path = join(tmpdir(), 'not-an-opencode-executable', 'opencode.exe');
  expect(() => resolveCli({ OPENCODE_E2E_BIN: path })).toThrow(
    /OpenCode CLI 2\.4\.4 not found/,
  );
});

test('a wrong version fails the lane explicitly before launching a scenario', async () => {
  await expect(
    runOpenCode({
      parentEnv: { ...process.env, OPENCODE_E2E_BIN: process.execPath },
      onStart: () => {
        throw new Error('Should not start before passing the version check');
      },
    }),
  ).rejects.toThrow(/Expected OpenCode CLI 2\.4\.4.*reported "v\d/);
});
