import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
  vi,
} from 'vitest';
import { publishMarketplace } from '../../scripts/publish-marketplace.mjs';

const CENTRAL_SOURCE = resolve(
  process.env.THOTH_PLUGINS_ROOT ?? join(process.cwd(), '..', 'thoth-plugins'),
);
const temporaryRoots: string[] = [];

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
  }).trim();
}

function workflowExpression(value: string): string {
  return ['$', '{{ ', value, ' }}'].join('');
}

function initializeWorkingRepository(root: string): void {
  git(root, ['init', '-b', 'main']);
  git(root, ['config', 'user.name', 'Marketplace Test']);
  git(root, ['config', 'user.email', 'marketplace-test@example.invalid']);
}

function initializeBareRepository(root: string, path: string): void {
  git(root, ['init', '--bare', '--initial-branch=main', path]);
}

function commitAll(root: string, message: string): void {
  git(root, ['add', '.']);
  git(root, ['commit', '-m', message]);
}

function setCatalogBaseline(root: string, publishedVersion: string): void {
  const registryPath = join(root, 'catalog', 'plugins.json');
  const registry = JSON.parse(readFileSync(registryPath, 'utf8')) as {
    plugins: Array<{
      name: string;
      version: string;
      ref: string;
      requiredSkills: string[];
    }>;
  };
  const plugin = registry.plugins.find(({ name }) => name === 'thoth-agents');
  if (!plugin) throw new Error('Central fixture is missing thoth-agents');

  const baselineVersion = publishedVersion === '0.0.0' ? '0.0.1' : '0.0.0';
  plugin.version = baselineVersion;
  plugin.ref = `v${baselineVersion}`;
  // Keep the previous release inventory distinct from the bundle being published.
  plugin.requiredSkills = [
    'plan-reviewer',
    'thoth-archive',
    'thoth-constitution',
    'thoth-init',
    'thoth-sdd',
  ];
  writeFileSync(registryPath, `${JSON.stringify(registry, null, 2)}\n`);
  execFileSync(process.execPath, ['scripts/render.mjs'], {
    cwd: root,
    windowsHide: true,
  });
}

interface Fixture {
  root: string;
  centralRemote: string;
  pluginRemote: string;
  pluginWork: string;
  initialRegistry: {
    plugins: Array<{
      name: string;
      version: string;
      ref: string;
      requiredSkills: string[];
    }>;
  };
}

function createFixture(version = '0.3.12', createTag = true): Fixture {
  const root = mkdtempSync(join(tmpdir(), 'thoth-agents-marketplace-release-'));
  temporaryRoots.push(root);

  const centralWork = join(root, 'central-work');
  cpSync(CENTRAL_SOURCE, centralWork, {
    recursive: true,
    filter: (source) => !['.git', 'node_modules'].includes(basename(source)),
  });
  setCatalogBaseline(centralWork, version);
  initializeWorkingRepository(centralWork);
  commitAll(centralWork, 'central fixture');
  const centralRemote = join(root, 'central.git');
  initializeBareRepository(root, centralRemote);
  git(centralWork, ['remote', 'add', 'origin', centralRemote]);
  git(centralWork, ['push', '-u', 'origin', 'main']);

  const pluginWork = join(root, 'plugin-work');
  mkdirSync(join(pluginWork, 'plugin', '.codex-plugin'), { recursive: true });
  mkdirSync(join(pluginWork, 'plugin', '.claude-plugin'), { recursive: true });
  const requiredSkills = [
    'final-verifier',
    'plan-reviewer',
    'thoth-archive',
    'thoth-constitution',
    'thoth-init',
    'thoth-sdd',
  ];
  for (const skill of requiredSkills) {
    mkdirSync(join(pluginWork, 'plugin', 'skills', skill), { recursive: true });
  }
  writeFileSync(
    join(pluginWork, 'package.json'),
    `${JSON.stringify({ name: 'thoth-agents', version }, null, 2)}\n`,
  );
  const manifest = `${JSON.stringify({ name: 'thoth-agents', version }, null, 2)}\n`;
  writeFileSync(
    join(pluginWork, 'plugin', '.codex-plugin', 'plugin.json'),
    manifest,
  );
  writeFileSync(
    join(pluginWork, 'plugin', '.claude-plugin', 'plugin.json'),
    manifest,
  );
  for (const skill of requiredSkills) {
    writeFileSync(
      join(pluginWork, 'plugin', 'skills', skill, 'SKILL.md'),
      `# ${skill}\n`,
    );
  }
  initializeWorkingRepository(pluginWork);
  commitAll(pluginWork, 'plugin fixture');
  if (createTag) git(pluginWork, ['tag', `v${version}`]);
  const pluginRemote = join(root, 'plugin.git');
  initializeBareRepository(root, pluginRemote);
  git(pluginWork, ['remote', 'add', 'origin', pluginRemote]);
  git(pluginWork, ['push', '-u', 'origin', 'main']);
  if (createTag) git(pluginWork, ['push', 'origin', `v${version}`]);

  return {
    root,
    centralRemote,
    pluginRemote,
    pluginWork,
    initialRegistry: JSON.parse(
      readFileSync(join(centralWork, 'catalog', 'plugins.json'), 'utf8'),
    ) as Fixture['initialRegistry'],
  };
}

function cloneCentral(fixture: Fixture, name: string): string {
  const checkout = join(fixture.root, name);
  git(fixture.root, ['clone', '--quiet', fixture.centralRemote, checkout]);
  return checkout;
}

beforeAll(() => {
  // Include script-created clones without changing the user's Git configuration.
  const configIndex = Number(process.env.GIT_CONFIG_COUNT ?? 0);
  vi.stubEnv('GIT_CONFIG_COUNT', String(configIndex + 1));
  vi.stubEnv(`GIT_CONFIG_KEY_${configIndex}`, 'core.autocrlf');
  vi.stubEnv(`GIT_CONFIG_VALUE_${configIndex}`, 'false');
});

afterAll(() => {
  vi.unstubAllEnvs();
});

function runMarketplaceCli(fixture: Fixture) {
  const scripts = join(fixture.pluginWork, 'scripts');
  mkdirSync(scripts);
  const script = join(scripts, 'publish-marketplace.mjs');
  cpSync(join(process.cwd(), 'scripts', 'publish-marketplace.mjs'), script);
  return spawnSync(process.execPath, [script], {
    cwd: fixture.pluginWork,
    encoding: 'utf8',
    env: {
      ...process.env,
      THOTH_MARKETPLACE_REPOSITORY: fixture.centralRemote,
      THOTH_PLUGIN_REPOSITORY: fixture.pluginRemote,
    },
    timeout: 30_000,
    windowsHide: true,
  });
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe('thoth-agents marketplace publication', () => {
  test('publishes from the release workflow with a scoped GitHub App token', () => {
    const workflow = readFileSync(
      join(process.cwd(), '.github', 'workflows', 'release.yml'),
      'utf8',
    ).replaceAll('\r\n', '\n');
    const createRelease = workflow.indexOf('- name: Create GitHub release');
    const createToken = workflow.indexOf('- name: Create marketplace token');
    const publishMarketplace = workflow.indexOf(
      '- name: Publish marketplace version',
    );

    expect(createRelease).toBeGreaterThan(-1);
    expect(createToken).toBeGreaterThan(createRelease);
    expect(publishMarketplace).toBeGreaterThan(createToken);

    const tokenStep = workflow.slice(createToken, publishMarketplace);
    expect(tokenStep).toContain('uses: actions/create-github-app-token@v3');
    expect(tokenStep).toContain(
      `client-id: ${workflowExpression('secrets.THOTH_RELEASE_APP_CLIENT_ID')}`,
    );
    expect(tokenStep).toContain(
      `private-key: ${workflowExpression('secrets.THOTH_RELEASE_APP_PRIVATE_KEY')}`,
    );
    expect(tokenStep).toContain(
      `owner: ${workflowExpression('github.repository_owner')}`,
    );
    expect(tokenStep).toContain('repositories: thoth-plugins');
    expect(tokenStep).toContain('permission-contents: write');

    const publicationStep = workflow.slice(publishMarketplace);
    expect(publicationStep).toContain(
      `GH_TOKEN: ${workflowExpression('steps.marketplace-token.outputs.token')}`,
    );
    expect(publicationStep).toContain('gh auth setup-git');
    expect(publicationStep).toContain('pnpm run release:marketplace');
    expect(publicationStep).not.toContain(
      `GH_TOKEN: ${workflowExpression('github.token')}`,
    );
  });

  test('keeps manual publication separate from the version tag push', () => {
    const manifest = JSON.parse(
      readFileSync(join(process.cwd(), 'package.json'), 'utf8'),
    ) as { scripts: Record<string, string> };
    expect(manifest.scripts['release:marketplace']).toBe(
      'node scripts/publish-marketplace.mjs',
    );
    for (const level of ['patch', 'minor', 'major']) {
      expect(manifest.scripts[`release:${level}`]).toBe(
        `npm version ${level} --ignore-scripts=false && git push --follow-tags`,
      );
    }
  });

  test('publishes only thoth-agents and retries without another version or commit', async () => {
    const fixture = createFixture();
    const packageBefore = readFileSync(
      join(fixture.pluginWork, 'package.json'),
      'utf8',
    );
    expect(
      await publishMarketplace({
        projectRoot: fixture.pluginWork,
        pluginName: 'thoth-agents',
        centralRepository: fixture.centralRemote,
        pluginRepository: fixture.pluginRemote,
      }),
    ).toMatchObject({ status: 'published', version: '0.3.12' });

    const checkout = cloneCentral(fixture, 'published-checkout');
    const registry = JSON.parse(
      readFileSync(join(checkout, 'catalog', 'plugins.json'), 'utf8'),
    ) as Fixture['initialRegistry'];
    expect(
      registry.plugins.find(({ name }) => name === 'thoth-agents')
        ?.requiredSkills,
    ).toEqual([
      'final-verifier',
      'plan-reviewer',
      'thoth-archive',
      'thoth-constitution',
      'thoth-init',
      'thoth-sdd',
    ]);
    expect(
      registry.plugins.find(({ name }) => name === 'thoth-agents'),
    ).toMatchObject({
      version: '0.3.12',
      ref: 'v0.3.12',
    });
    expect(registry.plugins.find(({ name }) => name === 'thoth-mem')).toEqual(
      fixture.initialRegistry.plugins.find(({ name }) => name === 'thoth-mem'),
    );
    expect(
      git(checkout, [
        'diff-tree',
        '--no-commit-id',
        '--name-only',
        '-r',
        'HEAD',
      ])
        .split(/\r?\n/u)
        .sort(),
    ).toEqual([
      '.agents/plugins/marketplace.json',
      '.claude-plugin/marketplace.json',
      'catalog/plugins.json',
    ]);
    const commit = git(checkout, ['rev-parse', 'HEAD']);

    expect(
      await publishMarketplace({
        projectRoot: fixture.pluginWork,
        pluginName: 'thoth-agents',
        centralRepository: fixture.centralRemote,
        pluginRepository: fixture.pluginRemote,
        beforePush: async () => {
          throw new Error('An already-current catalog must not push');
        },
      }),
    ).toMatchObject({ status: 'current', version: '0.3.12' });
    const retry = cloneCentral(fixture, 'retry-checkout');
    expect(git(retry, ['rev-parse', 'HEAD'])).toBe(commit);
    expect(readFileSync(join(fixture.pluginWork, 'package.json'), 'utf8')).toBe(
      packageBefore,
    );
  }, 60_000);

  test('reports bounded, redacted git diagnostics after a CLI push rejection', () => {
    const fixture = createFixture();
    const secrets = [
      'url-credential-fixture',
      'ghs_' + 'appfixture123',
      'gho_' + 'oauthfixture456',
      'github_pat_' + 'finegrainedfixture789',
      'encoded-header-fixture',
    ];
    writeFileSync(
      join(fixture.centralRemote, 'hooks', 'pre-receive'),
      [
        '#!/bin/sh',
        "echo 'old diagnostic' >&2",
        ...Array.from({ length: 50 }, () => "echo 'padding line' >&2"),
        `echo '${'x'.repeat(6_000)}' >&2`,
        `echo 'https://x-access-token:${secrets[0]}@example.invalid/catalog' >&2`,
        `echo '${secrets.slice(1, 4).join(' ')}' >&2`,
        `echo 'Authorization: Basic ${secrets[4]}' >&2`,
        "echo 'fixture: catalog rules rejected the update' >&2",
        'exit 1',
        '',
      ].join('\n'),
      { mode: 0o755 },
    );

    const result = runMarketplaceCli(fixture);
    expect(result.status).toBe(1);
    expect(result.stderr.split('\n')[0]).toContain(
      'Marketplace publication failed: Marketplace push was rejected;',
    );
    expect(result.stderr).toContain(
      'fixture: catalog rules rejected the update',
    );
    expect(result.stderr).toContain('example.invalid/catalog');
    expect(result.stderr).not.toContain('old diagnostic');
    expect(Buffer.byteLength(result.stderr)).toBeLessThan(5_000);
    for (const secret of secrets) expect(result.stderr).not.toContain(secret);
  }, 45_000);

  test('reports a failing git clone without leaking credentials from its command', () => {
    const fixture = createFixture();
    const secret = 'invalid-clone-credential';
    const result = runMarketplaceCli({
      ...fixture,
      centralRemote: `file:///nonexistent/x-access-token:${secret}@invalid-repository`,
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(
      /^Marketplace publication failed: git clone /u,
    );
    expect(result.stderr).toContain('stderr:');
    expect(result.stderr).not.toContain(secret);
  }, 45_000);

  test('fails clearly when the package tag is not visible', async () => {
    const fixture = createFixture('0.3.13', false);
    await expect(
      publishMarketplace({
        projectRoot: fixture.pluginWork,
        pluginName: 'thoth-agents',
        centralRepository: fixture.centralRemote,
        pluginRepository: fixture.pluginRemote,
      }),
    ).rejects.toThrow(/tag v0\.3\.13 is not visible/u);
  });

  test('validates synchronized required skills against the released tag', async () => {
    const fixture = createFixture();
    const extraSkill = join(
      fixture.pluginWork,
      'plugin',
      'skills',
      'unreleased-skill',
    );
    mkdirSync(extraSkill);
    writeFileSync(
      join(extraSkill, 'SKILL.md'),
      '# Local artifact not present in the release tag\n',
    );
    await expect(
      publishMarketplace({
        projectRoot: fixture.pluginWork,
        pluginName: 'thoth-agents',
        centralRepository: fixture.centralRemote,
        pluginRepository: fixture.pluginRemote,
      }),
    ).rejects.toThrow(/required Skill unreleased-skill is missing/u);
    const checkout = cloneCentral(fixture, 'rejected-checkout');
    expect(
      JSON.parse(
        readFileSync(join(checkout, 'catalog', 'plugins.json'), 'utf8'),
      ),
    ).toEqual(fixture.initialRegistry);
  }, 30_000);

  test('rejects a central main race through a normal non-force push', async () => {
    const fixture = createFixture();
    await expect(
      publishMarketplace({
        projectRoot: fixture.pluginWork,
        pluginName: 'thoth-agents',
        centralRepository: fixture.centralRemote,
        pluginRepository: fixture.pluginRemote,
        beforePush: async () => {
          const racer = cloneCentral(fixture, 'racer');
          git(racer, ['config', 'user.name', 'Marketplace Racer']);
          git(racer, ['config', 'user.email', 'racer@example.invalid']);
          writeFileSync(join(racer, 'race.txt'), 'advance central main\n');
          commitAll(racer, 'advance central main');
          git(racer, ['push', 'origin', 'main']);
        },
      }),
    ).rejects.toThrow(/central main advanced|push was rejected/u);

    const checkout = cloneCentral(fixture, 'race-checkout');
    const registry = JSON.parse(
      readFileSync(join(checkout, 'catalog', 'plugins.json'), 'utf8'),
    ) as Fixture['initialRegistry'];
    expect(
      registry.plugins.find(({ name }) => name === 'thoth-agents'),
    ).toEqual(
      fixture.initialRegistry.plugins.find(
        ({ name }) => name === 'thoth-agents',
      ),
    );
  }, 20_000);
});
