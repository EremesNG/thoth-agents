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
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { THOTH_OWNED_SKILL_NAMES } from '../harness/core/owned-skills';
import { getProjectInstallLedgerPath } from './install-scope';

const installRequiredSkillMock = vi.hoisted(() =>
  vi.fn(() => ({ status: 'installed' as const })),
);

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
vi.mock('./skills', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./skills')>()),
  installRequiredSkill: installRequiredSkillMock,
}));

import { updateOpenCodeMainConfig } from './config-io';
import { install } from './install';
import { PROJECT_SCOPE_SUPPORT } from './install-scope';
import {
  applyOpenCodePlan,
  buildOpenCodeInstallPlan,
  buildOpenCodeModelPlan,
  buildOpenCodeSyncPlan,
  getOpenCodeStatus,
} from './operations/opencode';
import { resolveExecutingPackageVersion } from './package-version';
import {
  getExistingConfigPath,
  getExistingLiteConfigPath,
  getOpenCodeManagedModelStatePath,
} from './paths';
import { REQUIRED_SKILLS } from './skills';

const EXECUTING = resolveExecutingPackageVersion();
if (!EXECUTING.ok) throw new Error(EXECUTING.error.message);
const PLUGIN = `thoth-agents@${EXECUTING.version}`;

function listTree(root: string): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
}

describe('OpenCode project scope', () => {
  let sandbox: string;
  let globalDir: string;
  let home: string;
  let root: string;
  const saved = { ...process.env };

  beforeEach(() => {
    installRequiredSkillMock.mockClear();
    sandbox = mkdtempSync(join(tmpdir(), 'thoth-opencode-project-'));
    globalDir = join(sandbox, 'global-opencode');
    home = join(sandbox, 'home');
    root = join(sandbox, 'project');
    for (const dir of [globalDir, home, root])
      mkdirSync(dir, { recursive: true });
    process.env.OPENCODE_CONFIG_DIR = globalDir;
    process.env.XDG_CONFIG_HOME = join(sandbox, 'xdg');
    seedRequiredSkills();
  });
  afterEach(() => {
    process.env = { ...saved };
    rmSync(sandbox, { recursive: true, force: true });
  });

  const provider = () => ({
    success: true,
    evidenceValid: true,
    status: 'complete' as const,
    changed: true,
    harness: 'opencode' as const,
    warnings: [],
    restartRequired: false,
    diagnostics: [],
    actions: [],
    receipt: null,
    command: 'npx',
    args: ['thoth-mem'],
    exitCode: 0,
  });
  const context = () => ({
    cwd: root,
    scope: 'project' as const,
    projectRoot: root,
    env: { HOME: home, USERPROFILE: home },
    runThothMemSetup: provider,
  });
  // Required external skills install into the project; owned skills are
  // satisfied separately. Seed both so the status gate reflects only the
  // surfaces under test.
  function seedRequiredSkills(): void {
    const seed = (base: string, skill: string) => {
      const dir = join(base, skill);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${skill}\n---\n`);
    };
    for (const { skillName } of REQUIRED_SKILLS)
      seed(join(root, '.agents', 'skills'), skillName);
    for (const skill of THOTH_OWNED_SKILL_NAMES)
      seed(join(home, '.config', 'opencode', 'skills'), skill);
  }
  const noGlobalWrites = () => {
    expect(listTree(globalDir)).toEqual([]);
    expect(listTree(join(sandbox, 'xdg'))).toEqual([]);
    expect(
      listTree(join(home, '.config')).filter(
        (file) => !file.endsWith('SKILL.md'),
      ),
    ).toEqual([]);
  };

  test('opts OpenCode into project scope', () => {
    expect(PROJECT_SCOPE_SUPPORT.opencode).toBe(true);
  });

  test('install writes the pin, lite config, profiles and ledger under the root only', () => {
    const result = applyOpenCodePlan(buildOpenCodeInstallPlan(context()));
    expect(result.applied, JSON.stringify(result.warnings)).toBe(true);

    expect(
      JSON.parse(readFileSync(join(root, 'opencode.json'), 'utf8')).plugins,
    ).toEqual([PLUGIN]);
    expect(existsSync(join(root, '.opencode', 'thoth-agents.json'))).toBe(true);
    const profiles = JSON.parse(
      readFileSync(join(root, '.opencode', 'thoth', 'profiles.json'), 'utf8'),
    );
    expect(profiles.active).toBe('openai');
    expect(Object.keys(profiles.profiles)).toContain('openai');
    expect(existsSync(getProjectInstallLedgerPath(root))).toBe(true);
    noGlobalWrites();
  });

  test('required skills install into and verify the project, never the home', () => {
    const plan = buildOpenCodeInstallPlan(context());
    const item = plan.items.find((candidate) =>
      candidate.title.includes('required external skills'),
    );
    const commands = JSON.parse(item?.preview ?? '[]') as {
      args: string[];
      cwd?: string;
    }[];
    expect(commands.length).toBe(REQUIRED_SKILLS.length);
    for (const command of commands) {
      expect(command.args.join(' ')).not.toContain('--global');
      expect(command.cwd).toBe(root);
    }
    applyOpenCodePlan(plan);
    for (const call of installRequiredSkillMock.mock.calls)
      expect(call[2]).toMatchObject({ projectRoot: root });
    const skillPaths = getOpenCodeStatus(context())
      .targets.filter((target) => target.kind === 'skill')
      .map((target) => target.path);
    for (const { skillName } of REQUIRED_SKILLS)
      expect(skillPaths).toContain(
        join(root, '.agents', 'skills', skillName, 'SKILL.md'),
      );
    // Removing the project copies reports them missing even though the home has none.
    rmSync(join(root, '.agents'), { recursive: true });
    expect(
      getOpenCodeStatus(context()).diagnostics.map((d) => d.code),
    ).toContain('opencode-required-skills-missing');
  });

  test('sync and status resolve the same project paths', () => {
    expect(applyOpenCodePlan(buildOpenCodeSyncPlan(context())).applied).toBe(
      true,
    );
    const status = getOpenCodeStatus(context());
    const paths = status.targets.map((target) => target.path);
    expect(paths).toEqual(
      expect.arrayContaining([
        join(root, 'opencode.json'),
        join(root, '.opencode', 'thoth-agents.json'),
        join(root, '.opencode', 'thoth', 'profiles.json'),
      ]),
    );
    expect(status.state).toBe('installed');
    noGlobalWrites();
  });

  test('prefers an existing project opencode.jsonc and thoth-agents.jsonc', () => {
    mkdirSync(join(root, '.opencode'), { recursive: true });
    writeFileSync(
      join(root, 'opencode.jsonc'),
      '{\n  // mine\n  "theme": "x",\n  "plugins": ["thoth-agents@0.0.1"]\n}\n',
    );
    writeFileSync(join(root, '.opencode', 'thoth-agents.jsonc'), '{}\n');
    const result = applyOpenCodePlan(buildOpenCodeInstallPlan(context()));
    expect(result.applied, JSON.stringify(result.warnings)).toBe(true);
    expect(existsSync(join(root, 'opencode.json'))).toBe(false);
    const written = JSON.parse(
      readFileSync(join(root, 'opencode.jsonc'), 'utf8'),
    );
    expect(written).toMatchObject({ theme: 'x', plugins: [PLUGIN] });
    expect(existsSync(join(root, '.opencode', 'thoth-agents.json'))).toBe(
      false,
    );
    noGlobalWrites();
  });

  test('model apply activates the project pin and leaves global profiles alone', () => {
    applyOpenCodePlan(buildOpenCodeInstallPlan(context()));
    const plan = buildOpenCodeModelPlan(
      {
        harness: 'opencode',
        roles: [{ role: 'explorer', model: 'openai/custom-model' }],
      },
      context(),
    );
    expect(plan.canApply, JSON.stringify(plan.warnings)).toBe(true);
    const result = applyOpenCodePlan(plan);
    expect(result.applied, JSON.stringify(result.warnings)).toBe(true);
    const profiles = JSON.parse(
      readFileSync(join(root, '.opencode', 'thoth', 'profiles.json'), 'utf8'),
    );
    expect(profiles.active).toBe('agents');
    expect(profiles.profiles.agents.agents.explorer.model).toBe(
      'openai/custom-model',
    );
    noGlobalWrites();
  });

  test('the install command writes project files and skips the legacy skill prompt', async () => {
    const legacy = join(globalDir, 'skills', THOTH_OWNED_SKILL_NAMES[0]);
    mkdirSync(legacy, { recursive: true });
    writeFileSync(join(legacy, 'SKILL.md'), '---\nname: legacy\n---\n');
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const code = await install(
      {
        tui: false,
        agent: 'opencode',
        scope: 'project',
        projectRoot: root,
        moveLegacyOpenCodeSkills: true,
      },
      {
        homeDir: home,
        runThothMemSetup: provider,
        moveLegacyOpenCodeSkills: true,
      },
    );
    expect(code).toBe(0);
    expect(
      JSON.parse(readFileSync(join(root, 'opencode.json'), 'utf8')).plugins,
    ).toEqual([PLUGIN]);
    expect(existsSync(join(root, '.opencode', 'thoth-agents.json'))).toBe(true);
    expect(existsSync(join(root, '.opencode', 'thoth', 'profiles.json'))).toBe(
      true,
    );
    expect(existsSync(getProjectInstallLedgerPath(root))).toBe(true);
    expect(existsSync(join(legacy, 'SKILL.md'))).toBe(true);
    expect(listTree(globalDir)).toEqual([join(legacy, 'SKILL.md')]);
  });

  test('never runs the global legacy skill migration', () => {
    const legacy = join(globalDir, 'skills', THOTH_OWNED_SKILL_NAMES[0]);
    mkdirSync(legacy, { recursive: true });
    writeFileSync(join(legacy, 'SKILL.md'), '---\nname: legacy\n---\n');
    const result = applyOpenCodePlan(
      buildOpenCodeInstallPlan({
        ...context(),
        moveLegacyOpenCodeSkills: true,
      }),
    );
    expect(result.applied, JSON.stringify(result.warnings)).toBe(true);
    expect(existsSync(join(legacy, 'SKILL.md'))).toBe(true);
    expect(
      result.warnings.some(({ code }) => code === 'opencode-legacy-skill-copy'),
    ).toBe(false);
  });

  test('path getters and main-config updates stay in user scope without a target', () => {
    expect(getExistingConfigPath()).toBe(join(globalDir, 'opencode.json'));
    expect(getExistingLiteConfigPath()).toBe(
      join(globalDir, 'thoth-agents.json'),
    );
    expect(getOpenCodeManagedModelStatePath()).toBe(
      join(globalDir, '.thoth-agents-managed-models.json'),
    );
    const result = updateOpenCodeMainConfig({
      ensurePlugin: true,
      pluginVersion: EXECUTING.version,
      scope: 'project',
      projectRoot: root,
    });
    expect(result.configPath).toBe(join(root, 'opencode.json'));
    noGlobalWrites();
  });
});
