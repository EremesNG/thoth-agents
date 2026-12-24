import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

function manifest(relativePath: string) {
  return JSON.parse(
    fs.readFileSync(new URL(relativePath, import.meta.url), 'utf8'),
  );
}

const sdkVersions = {
  '@earendil-works/pi-coding-agent': '1.11.0',
  '@earendil-works/pi-tui': '1.11.0',
  '@earendil-works/pi-ai': '1.11.0',
};

describe('Pi ecosystem package manifests', () => {
  it('ships a public TS-source library and its bundled extension on one SDK generation', () => {
    const core = manifest('../package.json');
    const todo = manifest('../../pi-todo/package.json');

    for (const [name, pkg] of [
      ['@thoth-agents/pi-core', core],
      ['@thoth-agents/pi-todo', todo],
    ] as const) {
      expect(pkg).toMatchObject({
        name,
        version: expect.stringMatching(/^\d+\.\d+\.\d+$/),
        type: 'module',
        license: 'MIT',
        engines: { node: '>=22.19.0' },
        peerDependencies: { '@earendil-works/pi-coding-agent': '>=1.5.0' },
        devDependencies: {
          ...sdkVersions,
          typescript: '^5.8.0',
          vitest: '^4.1.9',
        },
        scripts: { typecheck: 'tsc --noEmit', test: 'vitest run' },
        publishConfig: { access: 'public' },
      });
      expect(pkg.private).not.toBe(true);
      expect(pkg.keywords).toContain('pi-package');
      expect(pkg.files).not.toContain('test');
      expect(pkg.files).not.toContain('node_modules');
      if (pkg === core) {
        expect(
          pkg.files.some(
            (entry: string) =>
              entry.startsWith('!') && entry.endsWith('*.test.ts'),
          ),
        ).toBe(true);
      }
    }

    expect(core.main).toBe('./src/index.ts');
    expect(core.exports).toEqual({
      '.': './src/index.ts',
      './history-panel': './src/history-panel.ts',
      './panel': './src/panel.ts',
      './testing': './src/testing.ts',
      './windows-job': './src/windows-job/index.ts',
    });
    expect(core.files).toEqual([
      'src/**/*.ts',
      'src/windows-job/launcher.cs',
      'src/windows-job/launcher.ps1',
      '!src/**/*.test.ts',
      'README.md',
      'CHANGELOG.md',
      'LICENSE',
    ]);
    expect(core.dependencies).toBeUndefined();
    expect(core.pi?.extensions).toBeUndefined();
    expect(core.peerDependenciesMeta).toEqual({
      '@earendil-works/pi-coding-agent': { optional: true },
      '@earendil-works/pi-tui': { optional: true },
    });
    expect(core.peerDependencies['@earendil-works/pi-tui']).toBe('>=1.5.0');
    for (const name of [
      'pi-thoth-theme',
      'pi-background-tasks',
      'pi-subagents',
      'pi-claude-bridge',
      'pi-antigravity-bridge',
    ]) {
      const consumer = manifest(`../../${name}/package.json`);
      expect(consumer.devDependencies['@thoth-agents/pi-core']).toBe(
        'workspace:^',
      );
      expect(consumer.dependencies?.['@thoth-agents/pi-core']).toBeUndefined();
    }
    expect(todo.dependencies).toBeUndefined();
    expect(todo.devDependencies['@thoth-agents/pi-core']).toBe('workspace:^');
    expect(todo.peerDependencies).toEqual({
      '@earendil-works/pi-coding-agent': '>=1.5.0',
      '@earendil-works/pi-tui': '>=1.5.0',
      '@earendil-works/pi-ai': '>=1.5.0',
      typebox: '*',
    });
    expect(todo.devDependencies.typebox).toBe('^1.3.4');
    expect(todo.main).toBe('./dist/index.ts');
    expect(todo.pi).toEqual({ extensions: ['./dist/index.ts'] });
    expect(todo.keywords).toContain('pi-extension');
    expect(todo.files).toEqual([
      'dist',
      'README.md',
      'CHANGELOG.md',
      'LICENSE',
    ]);
  });
});
