import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { THOTH_OWNED_SKILL_NAMES } from '../harness/core/owned-skills';
import {
  applyClaudeCodeSetup,
  buildClaudeCodeSetupPlan,
} from './claude-code-install';
import { applyCodexSetup, buildCodexSetupPlan } from './codex-install';
import {
  applyCodexPluginSetup,
  buildCodexPluginSetupPlan,
} from './codex-plugin-install';
import { createInstallConfig, install } from './install';
import {
  getInstallLedgerPath,
  readInstallLedger,
  recordCompletedInstall,
} from './install-ledger';
import { PI_PACKAGE_SPECS } from './pi-install';
import { resolvePiPaths } from './pi-paths';
import type { ThothMemSetupResult } from './thoth-mem-install';

const installRequiredSkillMock = vi.hoisted(() =>
  vi.fn(() => ({ status: 'installed' as const })),
);

vi.mock('./skills', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./skills')>();
  return {
    ...actual,
    installRequiredSkill: installRequiredSkillMock,
  };
});

vi.mock('./codex-plugin-install', () => ({
  buildCodexPluginSetupPlan: vi.fn(() => ({ dryRun: true })),
  formatCodexPluginSetupPlan: vi.fn(() => 'Codex plugin setup plan'),
  applyCodexPluginSetup: vi.fn(() => ({
    success: true,
    changed: [],
    diagnostics: [],
  })),
}));

vi.mock('./codex-install', () => ({
  buildCodexSetupPlan: vi.fn(() => ({ dryRun: true })),
  formatCodexSetupPlan: vi.fn(() => 'Codex setup plan'),
  applyCodexSetup: vi.fn(() => ({
    success: true,
    changed: false,
    diagnostics: [],
  })),
}));

vi.mock('./claude-code-install', () => ({
  buildClaudeCodeSetupPlan: vi.fn(() => ({ dryRun: true })),
  formatClaudeCodeSetupPlan: vi.fn(() => 'Claude setup plan'),
  applyClaudeCodeSetup: vi.fn(() => ({
    success: true,
    changed: false,
    diagnostics: [],
  })),
}));

vi.mock('./config-manager', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./config-manager')>();
  return {
    ...actual,
    isOpenCodeInstalled: vi.fn(async () => true),
    getOpenCodeVersion: vi.fn(async () => 'opencode v2.3.0'),
    getOpenCodePath: vi.fn(() => 'C:/opencode/bin/opencode'),
  };
});

function providerExitCode(
  status: ThothMemSetupResult['status'],
): number | null {
  switch (status) {
    case 'planned':
    case 'complete':
      return 0;
    case 'unsupported':
    case 'requires-user-action':
      return 1;
    case 'invalid':
      return null;
  }
}

function providerResult(
  harness: 'opencode' | 'codex' | 'claude' | 'pi',
  status: ThothMemSetupResult['status'] = 'complete',
): ThothMemSetupResult {
  return {
    success: status === 'complete' || status === 'planned',
    evidenceValid: status !== 'invalid',
    status,
    changed: false,
    harness,
    warnings: ['Provider warning'],
    restartRequired: true,
    diagnostics: [`provider ${status}`],
    actions:
      status === 'complete' ? [] : ['Review provider-owned setup state.'],
    receipt:
      status === 'requires-user-action'
        ? 'C:/receipts/provider-partial.json'
        : null,
    command: 'npx',
    args: ['-y', 'thoth-mem@>=0.7.0', 'setup', harness, '--plan', '--json'],
    exitCode: providerExitCode(status),
    ...(status === 'invalid' ? { error: 'invalid provider evidence' } : {}),
  };
}

describe('install', () => {
  test('routes Pi through package-declared skills, external skills, provider, and ledger last', async () => {
    const homeDir = mkdtempSync(join(tmpdir(), 'thoth-pi-top-install-'));
    const events: string[] = [];
    let firstPartyInstalled = false;
    const installedExternal = new Set<string>();
    const externalPaths = new Map(
      PI_PACKAGE_SPECS.map((spec) => {
        const path = join(homeDir, 'external', spec.id);
        mkdirSync(path, { recursive: true });
        writeFileSync(
          join(path, 'package.json'),
          JSON.stringify({ name: spec.packageName, version: spec.version }),
        );
        return [spec.source, path] as const;
      }),
    );
    const result = await install(
      { tui: false, agent: 'pi' },
      {
        homeDir,
        resolveExecutingPackageVersion: () => ({
          ok: true,
          version: '0.6.0',
          packageRoot: process.cwd(),
        }),
        verifyPiFirstParty: ({ source, version }) => ({
          success: true,
          receipt: {
            schemaVersion: 1,
            owner: 'thoth-agents',
            scope: 'user',
            packageName: 'thoth-agents',
            source,
            installSource: source,
            version,
            manifestSha256: 'a'.repeat(64),
            extensionSha256: 'b'.repeat(64),
          },
        }),
        piCommandExecutor: (command, args) => {
          if (command === 'node')
            return { exitCode: 0, stdout: 'v22.19.0', stderr: '' };
          if (args[0] === '--version')
            return { exitCode: 0, stdout: '1.5.0', stderr: '' };
          if (args[0] === 'list')
            return {
              exitCode: 0,
              stdout: [
                ...(firstPartyInstalled
                  ? ['npm:thoth-agents@0.6.0', `    ${process.cwd()}`]
                  : []),
                ...[...installedExternal].flatMap((source) => [
                  source,
                  `    ${externalPaths.get(source)}`,
                ]),
              ].join('\n'),
              stderr: '',
            };
          events.push(`package:${args[1]}`);
          if (args[1] === 'npm:thoth-agents@0.6.0') firstPartyInstalled = true;
          else if (args[1]) installedExternal.add(args[1]);
          return { exitCode: 0, stdout: 'installed', stderr: '' };
        },
        installRequiredSkill: (skill, harness) => {
          events.push(`external:${skill.name}`);
          return {
            skill,
            harness,
            status: 'installed',
            skillPath: join(
              homeDir,
              '.pi',
              'agent',
              'skills',
              skill.name,
              'SKILL.md',
            ),
          };
        },
        runThothMemSetup: ({ harness }) => {
          events.push('provider');
          return providerResult(harness);
        },
        installLedgerOptions: { configRoot: join(homeDir, '.config') },
      },
    );

    expect(result).toBe(0);
    expect(events).toEqual([
      'package:npm:thoth-agents@0.6.0',
      'package:npm:@thoth-agents/pi-subagents@>=0.3.0',
      'package:npm:pi-web-access@>=0.27.0',
      'package:npm:pi-mcp-adapter@>=2.32.1',
      'package:npm:@thoth-agents/pi-questions-user@>=0.3.0',
      'package:npm:@thoth-agents/pi-todo@>=0.3.0',
      'package:npm:@thoth-agents/pi-thoth-theme@>=0.3.0',
      'package:npm:@thoth-agents/pi-background-tasks@>=0.3.0',
      'package:npm:@thoth-agents/pi-sidebar@>=0.3.0',
      'package:npm:@thoth-agents/pi-contained-shell@>=0.1.0',
      'external:simplify',
      'external:tdd',
      'external:progressive-context-router',
      'external:grill-me',
      'provider',
    ]);
    expect(
      readInstallLedger({ configRoot: join(homeDir, '.config') }),
    ).toMatchObject({
      status: 'valid',
      ledger: { harnesses: { pi: { version: '0.6.0' } } },
    });
    rmSync(homeDir, { recursive: true, force: true });
  });

  test('Pi install inspects package-declared skills from the verified configured root instead of the executing root', async () => {
    const homeDir = mkdtempSync(join(tmpdir(), 'thoth-pi-install-roots-'));
    const executingRoot = process.cwd();
    const configuredRoot = join(homeDir, 'pi-installed', 'thoth-agents');
    let inspectedRoot = '';
    try {
      const result = await install(
        { tui: false, agent: 'pi' },
        {
          homeDir,
          resolveExecutingPackageVersion: () => ({
            ok: true,
            version: '0.6.0',
            packageRoot: executingRoot,
          }),
          applyPiSetup: () => ({
            success: true,
            changed: [],
            diagnostics: [],
            installedPackages: ['npm:thoth-agents@0.6.0'],
            receiptCommitted: true,
            configuredPackageRoot: configuredRoot,
          }),
          inspectPiPackageSkills: ({ packageRoot }) => {
            inspectedRoot = packageRoot;
            return {
              success: true,
              state: 'available',
              issues: [],
              skills: THOTH_OWNED_SKILL_NAMES.map((name) => ({
                name,
                sourcePath: join(packageRoot, 'skills', name),
                destinationPath: join(packageRoot, 'skills', name),
              })),
            };
          },
          installRequiredSkill: (skill, harness) => ({
            skill,
            harness,
            status: 'installed',
            skillPath: join(homeDir, '.pi', 'agent', 'skills', skill.name),
          }),
          runThothMemSetup: ({ harness, dryRun }) =>
            providerResult(harness, dryRun ? 'planned' : 'complete'),
          installLedgerOptions: { configRoot: join(homeDir, '.config') },
        },
      );

      expect(result).toBe(0);
      expect(inspectedRoot).toBe(configuredRoot);
      expect(inspectedRoot).not.toBe(executingRoot);
    } finally {
      rmSync(homeDir, { recursive: true, force: true });
    }
  });

  test('Pi dry-run previews the full pipeline with no command, file, provider, or ledger mutation', async () => {
    const homeDir = mkdtempSync(join(tmpdir(), 'thoth-pi-top-dry-'));
    let piCommands = 0;
    const result = await install(
      { tui: false, agent: 'pi', dryRun: true },
      {
        homeDir,
        resolveExecutingPackageVersion: () => ({ ok: true, version: '0.6.0' }),
        piCommandExecutor: () => {
          piCommands += 1;
          return { exitCode: 0, stdout: '', stderr: '' };
        },
        runThothMemSetup: ({ harness, dryRun }) =>
          providerResult(harness, dryRun ? 'planned' : 'complete'),
        installLedgerOptions: { configRoot: join(homeDir, '.config') },
      },
    );
    expect(result).toBe(0);
    expect(piCommands).toBe(0);
    expect(
      readInstallLedger({ configRoot: join(homeDir, '.config') }).status,
    ).toBe('missing');
    expect(existsSync(join(homeDir, '.pi'))).toBe(false);
    rmSync(homeDir, { recursive: true, force: true });
  });

  test('Pi dry-run reports an ignored global librarian backup without writing it', async () => {
    const homeDir = mkdtempSync(join(tmpdir(), 'thoth-pi-migration-dry-'));
    const agents = join(homeDir, '.pi', 'agent', 'agents');
    const retired = join(agents, 'thoth-librarian.md.bak');
    const content =
      '---\nname: thoth-librarian\nmanaged-by: thoth-agents\ntools: "read, powershell"\n---\n';
    mkdirSync(agents, { recursive: true });
    writeFileSync(retired, content);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      expect(
        await install(
          { tui: false, agent: 'pi', dryRun: true },
          {
            homeDir,
            resolveExecutingPackageVersion: () => ({
              ok: true,
              version: '0.6.0',
              packageRoot: process.cwd(),
            }),
            runThothMemSetup: ({ harness }) =>
              providerResult(harness, 'planned'),
            installLedgerOptions: { configRoot: join(homeDir, '.config') },
          },
        ),
      ).toBe(0);
      expect(
        log.mock.calls
          .flat()
          .filter(
            (line) =>
              typeof line === 'string' &&
              line.includes(
                `Skipped retired Pi specialist migration (${retired}): backup`,
              ),
          ),
      ).toHaveLength(1);
      expect(existsSync(join(agents, 'thoth-explorer.md'))).toBe(false);
      expect(readFileSync(retired, 'utf8')).toBe(content);
    } finally {
      log.mockRestore();
      rmSync(homeDir, { recursive: true, force: true });
    }
  });

  test.each([
    false,
    true,
  ])('Pi install reports the incumbent todo blocker without changing settings or completion (dryRun=%s)', async (dryRun) => {
    const homeDir = mkdtempSync(join(tmpdir(), 'thoth-pi-top-todo-blocker-'));
    const settingsPath = join(homeDir, '.pi', 'agent', 'settings.json');
    mkdirSync(join(homeDir, '.pi', 'agent'), { recursive: true });
    const settings = JSON.stringify({
      packages: [{ source: 'npm:@juicesharp/rpiv-todo@2.12.0', skills: [] }],
      theme: 'operator-theme',
    });
    writeFileSync(settingsPath, settings);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const commands: string[] = [];
    let providerCalls = 0;
    try {
      const result = await install(
        { tui: false, agent: 'pi', dryRun },
        {
          homeDir,
          resolveExecutingPackageVersion: () => ({
            ok: true,
            version: '0.6.0',
            packageRoot: process.cwd(),
          }),
          piCommandExecutor: (command, args) => {
            commands.push(`${command} ${args.join(' ')}`);
            return { exitCode: 0, stdout: '', stderr: '' };
          },
          runThothMemSetup: ({ harness }) => {
            providerCalls += 1;
            return providerResult(harness);
          },
          installLedgerOptions: { configRoot: join(homeDir, '.config') },
        },
      );

      expect(result).toBe(1);
      expect(
        [...log.mock.calls, ...error.mock.calls].flat().join('\n'),
      ).toContain('pi remove npm:@juicesharp/rpiv-todo --no-approve');
      expect(commands).toEqual([]);
      expect(providerCalls).toBe(0);
      expect(readFileSync(settingsPath, 'utf8')).toBe(settings);
      expect(
        readInstallLedger({ configRoot: join(homeDir, '.config') }).status,
      ).toBe('missing');
      expect(existsSync(join(homeDir, '.config'))).toBe(false);
    } finally {
      log.mockRestore();
      error.mockRestore();
      rmSync(homeDir, { recursive: true, force: true });
    }
  });

  test('Pi dry-run plans the explicit local package root', async () => {
    const homeDir = mkdtempSync(join(tmpdir(), 'thoth-pi-local-plan-'));
    const localPackageRoot = process.cwd();
    const localPiRuntimeRoot = join(homeDir, 'local-pi-subagents');
    mkdirSync(localPiRuntimeRoot);
    writeFileSync(
      join(localPiRuntimeRoot, 'package.json'),
      '{"name":"@thoth-agents/pi-subagents","version":"0.3.0"}',
    );
    const runProvider = vi.fn(({ harness }) => providerResult(harness));
    const lines: string[] = [];
    const originalLog = console.log;
    console.log = (message?: unknown) => lines.push(String(message));
    try {
      const result = await install(
        {
          tui: false,
          agent: 'pi',
          dryRun: true,
          localPackageRoot,
          localPiRuntimeRoot,
        },
        {
          homeDir,
          resolveExecutingPackageVersion: () => ({
            ok: true,
            version: '0.6.0',
            packageRoot: process.cwd(),
          }),
          runThothMemSetup: runProvider,
          installLedgerOptions: { configRoot: join(homeDir, '.config') },
        },
      );

      expect(result).toBe(0);
      expect(lines.join('\n')).toContain(
        `pi install ${localPackageRoot} --no-approve`,
      );
      expect(lines.join('\n')).toContain(
        `pi install ${localPiRuntimeRoot} --no-approve`,
      );
      expect(lines.join('\n')).toContain(
        'Local thoth-agents install omits thoth-mem setup',
      );
      expect(lines.join('\n')).toContain(
        'node <thoth-mem-root>/dist/index.js setup pi --local-package-root "<absolute-thoth-mem-root>"',
      );
      expect(runProvider).not.toHaveBeenCalled();
      expect(
        readInstallLedger({ configRoot: join(homeDir, '.config') }).status,
      ).toBe('missing');
    } finally {
      console.log = originalLog;
      rmSync(homeDir, { recursive: true, force: true });
    }
  });

  test('Pi local install skips provider setup and records completion', async () => {
    const homeDir = mkdtempSync(join(tmpdir(), 'thoth-pi-local-apply-'));
    const configRoot = join(homeDir, '.config');
    const localPackageRoot = process.cwd();
    const localPiRuntimeRoot = resolve('pi-packages/pi-subagents');
    const runProvider = vi.fn(({ harness }) => providerResult(harness));
    let plannedFirstPartySource: string | undefined;
    let plannedRuntimePackageRoot: string | undefined;
    try {
      const result = await install(
        {
          tui: false,
          agent: 'pi',
          localPackageRoot,
          localPiRuntimeRoot,
        },
        {
          homeDir,
          resolveExecutingPackageVersion: () => ({
            ok: true,
            version: '0.6.0',
            packageRoot: localPackageRoot,
          }),
          buildPiSetupPlan: (options) => {
            plannedFirstPartySource = options.firstPartySource;
            plannedRuntimePackageRoot = options.runtimePackageRoot;
            return {
              dryRun: false,
              ready: true,
              paths: resolvePiPaths({ homeDir, cwd: process.cwd() }),
              items: [],
              blockers: [],
              diagnostics: [],
              disclaimers: [],
              options,
            };
          },
          applyPiSetup: () => ({
            success: true,
            changed: [],
            diagnostics: [],
            installedPackages: [localPackageRoot],
            receiptCommitted: true,
            configuredPackageRoot: localPackageRoot,
          }),
          inspectPiPackageSkills: () => ({
            success: true,
            state: 'available',
            issues: [],
            skills: [],
          }),
          installRequiredSkill: (skill, harness) => ({
            skill,
            harness,
            status: 'installed',
            skillPath: join(homeDir, '.pi', 'agent', 'skills', skill.name),
          }),
          runThothMemSetup: runProvider,
          installLedgerOptions: { configRoot },
        },
      );

      expect(result).toBe(0);
      expect(plannedFirstPartySource).toBe(localPackageRoot);
      expect(plannedRuntimePackageRoot).toBe(localPiRuntimeRoot);
      expect(runProvider).not.toHaveBeenCalled();
      expect(readInstallLedger({ configRoot })).toMatchObject({
        status: 'valid',
        ledger: { harnesses: { pi: { version: '0.6.0' } } },
      });
    } finally {
      rmSync(homeDir, { recursive: true, force: true });
    }
  });

  test('createInstallConfig has no optional skill switch', () => {
    const config = createInstallConfig({
      tui: false,
      reset: false,
    });

    expect(config).not.toHaveProperty('installSkills');
    expect(config).not.toHaveProperty('installCustomSkills');
  });

  test('createInstallConfig keeps only harness install settings', () => {
    const config = createInstallConfig({
      tui: false,
      dryRun: true,
      reset: true,
    });

    expect(config).not.toHaveProperty('installSkills');
    expect(config).not.toHaveProperty('installCustomSkills');
    expect(config.dryRun).toBe(true);
    expect(config.reset).toBe(true);
  });

  test('createInstallConfig keeps OpenCode installer behavior when Codex is configured elsewhere', () => {
    const config = createInstallConfig({
      tui: false,
      dryRun: true,
      reset: false,
    });

    expect(config).not.toHaveProperty('harness');
    expect(config).not.toHaveProperty('installCustomSkills');
  });

  test('Codex installation applies the native plugin-manager plan', async () => {
    vi.clearAllMocks();
    const lines: string[] = [];
    const originalLog = console.log;
    console.log = (message?: unknown) => lines.push(String(message));
    try {
      const code = await install(
        {
          agent: 'codex',
          tui: false,
          dryRun: true,
          reset: false,
        },
        {
          runThothMemSetup: ({ dryRun }) =>
            providerResult('codex', dryRun ? 'planned' : 'complete'),
        },
      );

      expect(code).toBe(0);
      expect(buildCodexPluginSetupPlan).toHaveBeenCalledWith(
        expect.objectContaining({
          dryRun: true,
          projectRoot: process.cwd(),
        }),
      );
      expect(applyCodexPluginSetup).toHaveBeenCalledOnce();
      expect(lines.join('\n')).toContain('Codex plugin setup plan');
    } finally {
      console.log = originalLog;
    }
  });

  test('Codex installation stops before managed files when the native manager fails', async () => {
    vi.clearAllMocks();
    vi.mocked(applyCodexPluginSetup).mockReturnValueOnce({
      success: false,
      changed: [],
      diagnostics: ['manager unavailable'],
      error: 'Codex native plugin manager state is not safe to mutate.',
    });
    const lines: string[] = [];
    const originalLog = console.log;
    console.log = (message?: unknown) => lines.push(String(message));
    try {
      const code = await install(
        {
          agent: 'codex',
          tui: false,
          dryRun: false,
          reset: false,
        },
        {
          runThothMemSetup: ({ dryRun }) =>
            providerResult('codex', dryRun ? 'planned' : 'complete'),
        },
      );

      expect(code).toBe(1);
      expect(buildCodexSetupPlan).not.toHaveBeenCalled();
      expect(lines.join('\n')).toContain(
        'Codex plugin install failed: Codex native plugin manager state is not safe to mutate.',
      );
    } finally {
      console.log = originalLog;
    }
  });

  test.each([
    'opencode',
    'codex',
    'claude',
  ] as const)('%s dry-run completes only after shared thoth-mem setup planning', async (agent) => {
    const lines: string[] = [];
    const originalLog = console.log;
    const runThothMemSetup = vi.fn(({ dryRun }) =>
      providerResult(agent, dryRun ? 'planned' : 'complete'),
    );
    console.log = (message?: unknown) => lines.push(String(message));
    try {
      const code = await install(
        {
          agent,
          tui: false,
          dryRun: true,
          reset: false,
        },
        { runThothMemSetup },
      );
      const output = lines.join('\n');

      expect(code).toBe(0);
      expect(runThothMemSetup).toHaveBeenCalledOnce();
      expect(runThothMemSetup).toHaveBeenCalledWith(
        expect.objectContaining({ harness: agent, dryRun: true }),
      );
      expect(output).toContain('thoth-mem setup plan confirmed');
      expect(output).toContain('provider planned');
      expect(output).toContain('Provider warning');
      expect(output).toContain('restart required');
      expect(output).toContain('Required external skills');
    } finally {
      console.log = originalLog;
    }
  });

  test('OpenCode dry-run reports the complete combined installation contract', async () => {
    const lines: string[] = [];
    const originalLog = console.log;
    console.log = (message?: unknown) => lines.push(String(message));
    try {
      const code = await install(
        {
          agent: 'opencode',
          tui: false,
          dryRun: true,
          reset: false,
        },
        {
          runThothMemSetup: ({ dryRun }) =>
            providerResult('opencode', dryRun ? 'planned' : 'complete'),
        },
      );
      const output = lines.join('\n');

      expect(code).toBe(0);
      expect(output).toMatch(/thoth-agents (?:installation complete|updated)!/);
      expect(output).not.toContain('Delegation results persisted to disk');
      expect(output).not.toContain('thoth-mem memory defaults');
      expect(output).toContain('thoth-mem setup plan confirmed');
      expect(output).toContain(
        'thoth-mem remains the owner of hooks, MCP, skill, lifecycle, persistence, receipts, and recovery.',
      );
      expect(output).toContain('simplify');
      expect(output).toContain('tdd');
      expect(output).toContain('progressive-context-router');
      expect(output).toContain('grill-me');
      expect(output).toContain('thoth-init');
      expect(output).toContain('thoth-sdd');
      expect(output).toContain('thoth-constitution');
      expect(output).toContain('thoth-archive');
      expect(output).toContain('plan-reviewer');
      expect(output).not.toContain('playwright-cli');
      expect(output).toContain('opencode');
    } finally {
      console.log = originalLog;
    }
  });

  test('OpenCode installation rejects unresolved package identity before config mutation', async () => {
    const configRoot = mkdtempSync(join(tmpdir(), 'thoth-install-identity-'));
    const configDir = join(configRoot, 'opencode');
    const configPath = join(configDir, 'opencode.json');
    const originalXdgConfigHome = process.env.XDG_CONFIG_HOME;
    mkdirSync(configDir, { recursive: true });
    writeFileSync(configPath, '{"plugin":["user-plugin"]}');
    process.env.XDG_CONFIG_HOME = configRoot;
    const resolvePackageVersion = vi.fn(() => ({
      ok: false as const,
      error: {
        code: 'package-version-invalid' as const,
        message: 'Executing package metadata has no valid semantic version.',
      },
    }));
    const updateMainConfig = vi.fn(() => ({
      success: true,
      configPath,
    }));
    const originalLog = console.log;
    console.log = () => undefined;

    try {
      const code = await install(
        {
          agent: 'opencode',
          tui: false,
          dryRun: false,
          reset: false,
        },
        {
          resolveExecutingPackageVersion: resolvePackageVersion,
          updateOpenCodeMainConfig: updateMainConfig,
        },
      );

      expect(code).toBe(1);
      expect(resolvePackageVersion).toHaveBeenCalledOnce();
      expect(updateMainConfig).not.toHaveBeenCalled();
      expect(readFileSync(configPath, 'utf8')).toBe(
        '{"plugin":["user-plugin"]}',
      );
      expect(existsSync(`${configPath}.bak`)).toBe(false);
    } finally {
      console.log = originalLog;
      if (originalXdgConfigHome === undefined) {
        delete process.env.XDG_CONFIG_HOME;
      } else {
        process.env.XDG_CONFIG_HOME = originalXdgConfigHome;
      }
      rmSync(configRoot, { recursive: true, force: true });
    }
  });

  test('OpenCode installation passes the approved exact version to config mutation', async () => {
    const effects: string[] = [];
    const updateMainConfig = vi.fn(() => {
      effects.push('config');
      return {
        success: false,
        configPath: 'C:/opencode/opencode.json',
        error: 'stop after observing config request',
      };
    });
    const originalLog = console.log;
    console.log = () => undefined;

    try {
      const code = await install(
        {
          agent: 'opencode',
          tui: false,
          dryRun: false,
          reset: false,
        },
        {
          resolveExecutingPackageVersion: () => {
            effects.push('identity');
            return {
              ok: true,
              version: '0.4.8-beta.1',
              packageRoot: 'C:/thoth-agents',
            };
          },
          updateOpenCodeMainConfig: updateMainConfig,
        },
      );

      expect(code).toBe(1);
      expect(effects).toEqual(['identity', 'config']);
      expect(updateMainConfig).toHaveBeenCalledWith({
        ensurePlugin: true,
        pluginVersion: '0.4.8-beta.1',
      });
    } finally {
      console.log = originalLog;
    }
  });

  test.each([
    'codex',
    'claude',
  ] as const)('%s installation rejects unresolved package identity before native mutation', async (agent) => {
    vi.clearAllMocks();
    const resolvePackageVersion = vi.fn(() => ({
      ok: false as const,
      error: {
        code: 'package-version-invalid' as const,
        message: 'Executing package metadata has no valid semantic version.',
      },
    }));
    const runProvider = vi.fn(({ dryRun }) =>
      providerResult(agent, dryRun ? 'planned' : 'complete'),
    );
    const originalLog = console.log;
    console.log = () => undefined;

    try {
      const code = await install(
        {
          agent,
          tui: false,
          dryRun: false,
          reset: false,
        },
        {
          resolveExecutingPackageVersion: resolvePackageVersion,
          runThothMemSetup: runProvider,
        },
      );

      expect(code).toBe(1);
      expect(resolvePackageVersion).toHaveBeenCalledOnce();
      expect(runProvider).not.toHaveBeenCalled();
      if (agent === 'codex') {
        expect(applyCodexPluginSetup).not.toHaveBeenCalled();
      } else {
        expect(applyClaudeCodeSetup).not.toHaveBeenCalled();
      }
    } finally {
      console.log = originalLog;
    }
  });

  test('records independent versions after every explicit harness install succeeds', async () => {
    vi.clearAllMocks();
    installRequiredSkillMock.mockReturnValue({ status: 'installed' });
    const configRoot = mkdtempSync(join(tmpdir(), 'thoth-explicit-ledger-'));
    const homeDir = join(configRoot, 'home');
    const originalXdgConfigHome = process.env.XDG_CONFIG_HOME;
    const originalOpenCodeConfigDir = process.env.OPENCODE_CONFIG_DIR;
    process.env.XDG_CONFIG_HOME = configRoot;
    process.env.OPENCODE_CONFIG_DIR = join(configRoot, 'opencode');
    const originalLog = console.log;
    console.log = () => undefined;

    try {
      for (const agent of ['opencode', 'codex', 'claude'] as const) {
        const code = await install(
          {
            agent,
            tui: false,
            dryRun: false,
            reset: false,
          },
          {
            homeDir,
            resolveExecutingPackageVersion: () => ({
              ok: true,
              version: '0.4.8',
              packageRoot: process.cwd(),
            }),
            runThothMemSetup: ({ dryRun }) =>
              providerResult(agent, dryRun ? 'planned' : 'complete'),
            installLedgerOptions: { configRoot },
          },
        );
        expect(code).toBe(0);
      }

      expect(readInstallLedger({ configRoot })).toEqual({
        status: 'valid',
        path: getInstallLedgerPath({ configRoot }),
        ledger: {
          schemaVersion: 1,
          harnesses: {
            opencode: { version: '0.4.8' },
            codex: { version: '0.4.8' },
            claude: { version: '0.4.8' },
          },
        },
      });
    } finally {
      console.log = originalLog;
      if (originalXdgConfigHome === undefined) {
        delete process.env.XDG_CONFIG_HOME;
      } else {
        process.env.XDG_CONFIG_HOME = originalXdgConfigHome;
      }
      if (originalOpenCodeConfigDir === undefined) {
        delete process.env.OPENCODE_CONFIG_DIR;
      } else {
        process.env.OPENCODE_CONFIG_DIR = originalOpenCodeConfigDir;
      }
      rmSync(configRoot, { recursive: true, force: true });
    }
  });

  test('provider failure does not advance an explicit install record', async () => {
    vi.clearAllMocks();
    const rollback = vi.fn(() => []);
    vi.mocked(applyCodexSetup).mockReturnValueOnce({
      success: true,
      changed: [],
      diagnostics: [],
      rollback,
    });
    const configRoot = mkdtempSync(join(tmpdir(), 'thoth-provider-ledger-'));
    expect(
      recordCompletedInstall({
        harness: 'codex',
        version: '0.4.7',
        configRoot,
      }).success,
    ).toBe(true);
    const originalLog = console.log;
    console.log = () => undefined;

    try {
      const code = await install(
        {
          agent: 'codex',
          tui: false,
          dryRun: false,
          reset: false,
        },
        {
          resolveExecutingPackageVersion: () => ({
            ok: true,
            version: '0.4.8',
            packageRoot: process.cwd(),
          }),
          runThothMemSetup: () =>
            providerResult('codex', 'requires-user-action'),
          installLedgerOptions: { configRoot },
        },
      );

      expect(code).toBe(1);
      expect(rollback).toHaveBeenCalledOnce();
      expect(readInstallLedger({ configRoot })).toMatchObject({
        status: 'valid',
        ledger: { harnesses: { codex: { version: '0.4.7' } } },
      });
    } finally {
      console.log = originalLog;
      rmSync(configRoot, { recursive: true, force: true });
    }
  });

  test('ledger failure makes explicit installation fail without advancing the record', async () => {
    vi.clearAllMocks();
    const configRoot = mkdtempSync(join(tmpdir(), 'thoth-ledger-failure-'));
    expect(
      recordCompletedInstall({
        harness: 'claude',
        version: '0.4.7',
        configRoot,
      }).success,
    ).toBe(true);
    const ledgerPath = getInstallLedgerPath({ configRoot });
    mkdirSync(`${ledgerPath}.tmp`);
    const originalLog = console.log;
    console.log = () => undefined;

    try {
      const code = await install(
        {
          agent: 'claude',
          tui: false,
          dryRun: false,
          reset: false,
        },
        {
          resolveExecutingPackageVersion: () => ({
            ok: true,
            version: '0.4.8',
            packageRoot: process.cwd(),
          }),
          runThothMemSetup: ({ dryRun }) =>
            providerResult('claude', dryRun ? 'planned' : 'complete'),
          installLedgerOptions: { configRoot },
        },
      );

      expect(code).toBe(1);
      expect(readInstallLedger({ configRoot })).toMatchObject({
        status: 'valid',
        ledger: { harnesses: { claude: { version: '0.4.7' } } },
      });
    } finally {
      console.log = originalLog;
      rmSync(configRoot, { recursive: true, force: true });
    }
  });

  test('OpenCode stops before provider setup when the owned bundle is incomplete', async () => {
    const packageRoot = mkdtempSync(join(tmpdir(), 'thoth-owned-missing-'));
    const lines: string[] = [];
    const originalLog = console.log;
    const runThothMemSetup = vi.fn(() => providerResult('opencode'));
    console.log = (message?: unknown) => lines.push(String(message));
    try {
      const code = await install(
        {
          agent: 'opencode',
          tui: false,
          dryRun: true,
          reset: false,
        },
        { runThothMemSetup, opencodeOwnedSkillPackageRoot: packageRoot },
      );

      expect(code).toBe(1);
      expect(runThothMemSetup).not.toHaveBeenCalled();
      expect(lines.join('\n')).not.toContain('thoth-mem setup plan confirmed');
    } finally {
      console.log = originalLog;
      rmSync(packageRoot, { recursive: true, force: true });
    }
  });

  test('does not claim combined installation success for partial provider setup', async () => {
    const lines: string[] = [];
    const originalLog = console.log;
    console.log = (message?: unknown) => lines.push(String(message));
    try {
      const code = await install(
        {
          agent: 'opencode',
          tui: false,
          dryRun: true,
          reset: false,
        },
        {
          runThothMemSetup: () =>
            providerResult('opencode', 'requires-user-action'),
        },
      );
      const output = lines.join('\n');

      expect(code).toBe(1);
      expect(output).toContain(
        'thoth-mem setup is incomplete: requires-user-action',
      );
      expect(output).toContain('Review provider-owned setup state.');
      expect(output).toContain('Provider warning');
      expect(output).toContain('restart required');
      expect(output).toContain('C:/receipts/provider-partial.json');
      expect(output).not.toMatch(/installation complete!/);
    } finally {
      console.log = originalLog;
    }
  });
});

test.each([
  '1.18.2',
  '2.2.6',
  '2.3.0-beta.1',
  '2.3.0+_',
  '2.3.0+..',
  '2.3.0+build..1',
  'invalid',
  null,
  'missing',
])('OpenCode install rejects %s before any write-capable operation', async (version) => {
  const manager = await import('./config-manager');
  const getVersion = vi.mocked(manager.getOpenCodeVersion);
  const installed = vi.mocked(manager.isOpenCodeInstalled);
  getVersion.mockResolvedValueOnce(version === 'missing' ? null : version);
  installed.mockResolvedValueOnce(version !== 'missing');
  const updateMain = vi.fn(() => ({
    success: false,
    configPath: 'opencode.json',
    error: 'Unexpected config write',
  }));
  const finalize = vi.fn();
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  try {
    expect(
      await install(
        {
          agent: 'opencode',
          tui: false,
          dryRun: false,
          reset: false,
        },
        {
          updateOpenCodeMainConfig: updateMain,
          finalizeHarnessInstall: finalize,
        },
      ),
    ).toBe(1);
    expect(updateMain).not.toHaveBeenCalled();
    expect(finalize).not.toHaveBeenCalled();
    expect(log.mock.calls.flat().join('\n')).toContain(
      'OpenCode 2.3.0 or later',
    );
  } finally {
    getVersion.mockReset().mockResolvedValue('opencode v2.3.0');
    installed.mockReset().mockResolvedValue(true);
    log.mockRestore();
  }
});

test.each([
  [true, false],
  [false, false],
  [true, true],
  [false, true],
])('OpenCode install dryRun=%s explicit move=%s preserves legacy bytes', async (dryRun, moveLegacyOpenCodeSkills) => {
  const root = mkdtempSync(join(tmpdir(), 'thoth-legacy-notice-'));
  const configDir = join(root, 'custom');
  vi.stubEnv('OPENCODE_CONFIG_DIR', configDir);
  const legacy = join(configDir, 'skills', 'thoth-sdd', 'SKILL.md');
  mkdirSync(join(configDir, 'skills', 'thoth-sdd'), { recursive: true });
  writeFileSync(legacy, 'user bytes');
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  try {
    expect(
      await install(
        {
          agent: 'opencode',
          tui: false,
          dryRun,
          reset: false,
          moveLegacyOpenCodeSkills,
        },
        {
          homeDir: root,
          runThothMemSetup: ({ dryRun }) =>
            providerResult('opencode', dryRun ? 'planned' : 'complete'),
          installLedgerOptions: { configRoot: root },
        },
      ),
    ).toBe(0);
    if (moveLegacyOpenCodeSkills && !dryRun) {
      expect(existsSync(legacy)).toBe(false);
      expect(log.mock.calls.flat().join(' ')).toContain(
        'Moved legacy OpenCode skill:',
      );
    } else {
      expect(log.mock.calls.flat().join(' ')).toContain('shadow');
      expect(log.mock.calls.flat().join(' ')).toContain(
        '--move-legacy-opencode-skills',
      );
      expect(readFileSync(legacy, 'utf8')).toBe('user bytes');
    }
    expect(existsSync(join(configDir, 'skills', 'thoth-init'))).toBe(false);
  } finally {
    log.mockRestore();
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  }
});

describe('install scope', () => {
  test('createInstallConfig defaults to user scope at the resolved cwd', () => {
    const config = createInstallConfig({ tui: false });
    expect(config.scope).toBe('user');
    expect(config.projectRoot).toBe(resolve(process.cwd()));
  });

  test('createInstallConfig carries explicit project scope and root', () => {
    const projectRoot = resolve(tmpdir());
    const config = createInstallConfig({
      tui: false,
      scope: 'project',
      projectRoot,
    });
    expect(config).toMatchObject({ scope: 'project', projectRoot });
  });

  test.each([
    ['codex', 'Codex supports only user (global) scope'],
  ] as const)('install --scope=project for %s fails before any work', async (agent, message) => {
    const lines: string[] = [];
    const log = vi.spyOn(console, 'log').mockImplementation((m?: unknown) => {
      lines.push(String(m));
    });
    const finalizeHarnessInstall = vi.fn();
    const resolveExecutingPackageVersion = vi.fn();
    const piCommandExecutor = vi.fn();
    const installRequiredSkill = vi.fn();
    try {
      const code = await install(
        { tui: false, agent, scope: 'project', projectRoot: resolve(tmpdir()) },
        {
          finalizeHarnessInstall,
          resolveExecutingPackageVersion,
          piCommandExecutor,
          installRequiredSkill,
        },
      );
      expect(code).toBe(1);
      expect(lines.join('\n')).toContain(message);
      expect(finalizeHarnessInstall).not.toHaveBeenCalled();
      expect(resolveExecutingPackageVersion).not.toHaveBeenCalled();
      expect(piCommandExecutor).not.toHaveBeenCalled();
      expect(installRequiredSkill).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });
});

describe('claude project-scope install', () => {
  test('passes project scope and root to the native plan', async () => {
    vi.clearAllMocks();
    const projectRoot = resolve(tmpdir());
    const originalLog = console.log;
    console.log = () => undefined;
    try {
      await install(
        {
          agent: 'claude',
          tui: false,
          dryRun: true,
          scope: 'project',
          projectRoot,
        },
        {
          resolveExecutingPackageVersion: () => ({
            ok: true,
            version: '0.4.8',
            packageRoot: process.cwd(),
          }),
          runThothMemSetup: ({ dryRun }) =>
            providerResult('claude', dryRun ? 'planned' : 'complete'),
        },
      );
      expect(buildClaudeCodeSetupPlan).toHaveBeenCalledWith(
        expect.objectContaining({ scope: 'project', projectRoot }),
      );
    } finally {
      console.log = originalLog;
    }
  });
});
