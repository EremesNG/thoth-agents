import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { cwd } from 'node:process';
import {
  applyClaudeCodeSetup,
  buildClaudeCodeSetupPlan,
  formatClaudeCodeSetupPlan,
} from './claude-code-install';
import { requestCodexHookConsent } from './codex-hook-consent';
import {
  applyCodexSetup,
  buildCodexSetupPlan,
  formatCodexSetupPlan,
} from './codex-install';
import {
  applyCodexPluginSetup,
  buildCodexPluginSetupPlan,
  formatCodexPluginSetupPlan,
} from './codex-plugin-install';
import {
  detectCurrentConfig,
  generateLiteConfig,
  getOpenCodePath,
  getOpenCodeVersion,
  isOpenCodeInstalled,
  updateOpenCodeMainConfig,
  writeLiteConfig,
} from './config-manager';
import {
  finalizeHarnessInstall,
  type HarnessInstallCompletionResult,
  type HarnessInstallLedgerCompletionResult,
  recordHarnessInstallCompletion,
} from './install-completion';
import type { InstallLedgerOptions } from './install-ledger';
import {
  assertProjectContainment,
  getProjectApplyDestinations,
  getScopeError,
  resolveInstallScope,
} from './install-scope';
import { requestOpenCodeSkillMoveConsent } from './opencode-skill-consent';
import {
  inspectPiPackageSkills,
  syncOpenCodeOwnedSkills,
} from './owned-skills';
import {
  type ExecutingPackageVersionResult,
  resolveExecutingPackageVersion,
} from './package-version';
import { getExistingLiteConfigPath, type OpenCodePathScope } from './paths';
import {
  applyPiSetup,
  buildPiSetupPlan,
  formatPiSetupPlan,
  type PiCommandExecutor,
  type PiSetupOptions,
} from './pi-install';
import {
  getRequiredSkillInstallCommand,
  installRequiredSkill,
  REQUIRED_SKILLS,
  type SkillInstallHarness,
} from './skills';
import {
  isSupportedOpenCodeVersion,
  OPENCODE_MIN_VERSION,
  OPENCODE_VERSION_REQUIREMENT,
} from './system';
import type {
  ThothMemSetupOptions,
  ThothMemSetupResult,
} from './thoth-mem-install';
import type { ConfigMergeResult, InstallArgs, InstallConfig } from './types';

export interface InstallDependencies {
  homeDir?: string;
  moveLegacyOpenCodeSkills?: boolean;
  opencodeOwnedSkillPackageRoot?: string;
  runThothMemSetup?: (options: ThothMemSetupOptions) => ThothMemSetupResult;
  resolveExecutingPackageVersion?: () => ExecutingPackageVersionResult;
  updateOpenCodeMainConfig?: typeof updateOpenCodeMainConfig;
  finalizeHarnessInstall?: typeof finalizeHarnessInstall;
  recordHarnessInstallCompletion?: typeof recordHarnessInstallCompletion;
  installLedgerOptions?: InstallLedgerOptions;
  piCommandExecutor?: PiCommandExecutor;
  buildPiSetupPlan?: typeof buildPiSetupPlan;
  applyPiSetup?: typeof applyPiSetup;
  inspectPiPackageSkills?: typeof inspectPiPackageSkills;
  verifyPiFirstParty?: PiSetupOptions['verifyFirstParty'];
  installRequiredSkill?: typeof installRequiredSkill;
}

// Colors
const GREEN = '\x1b[32m';
const BLUE = '\x1b[34m';
const YELLOW = '\x1b[33m';
const RED = '\x1b[31m';
const BOLD = '\x1b[1m';
const DIM = '\x1b[2m';
const RESET = '\x1b[0m';

const SYMBOLS = {
  check: `${GREEN}✓${RESET}`,
  cross: `${RED}✗${RESET}`,
  arrow: `${BLUE}→${RESET}`,
  bullet: `${DIM}•${RESET}`,
  info: `${BLUE}ℹ${RESET}`,
  warn: `${YELLOW}⚠${RESET}`,
  star: `${YELLOW}★${RESET}`,
};

function printHeader(isUpdate: boolean): void {
  console.log();
  console.log(`${BOLD}thoth-agents ${isUpdate ? 'Update' : 'Install'}${RESET}`);
  console.log('='.repeat(30));
  console.log();
}

function printStep(step: number, total: number, message: string): void {
  console.log(`${DIM}[${step}/${total}]${RESET} ${message}`);
}

function printSuccess(message: string): void {
  console.log(`${SYMBOLS.check} ${message}`);
}

function printError(message: string): void {
  console.log(`${SYMBOLS.cross} ${RED}${message}${RESET}`);
}

function printInfo(message: string): void {
  console.log(`${SYMBOLS.info} ${message}`);
}

function printWarning(message: string): void {
  console.log(`${SYMBOLS.warn} ${message}`);
}

async function checkOpenCodeInstalled(): Promise<{
  ok: boolean;
  version?: string;
  path?: string;
}> {
  const installed = await isOpenCodeInstalled();
  if (!installed) {
    printError(OPENCODE_VERSION_REQUIREMENT);
    printInfo('Install it with:');
    console.log(
      `     ${BLUE}curl -fsSL https://opencode.ai/install | bash${RESET}`,
    );
    console.log();
    printInfo('Or if already installed, add it to your PATH:');
    console.log(`     ${BLUE}export PATH="$HOME/.local/bin:$PATH"${RESET}`);
    console.log(`     ${BLUE}export PATH="$HOME/.opencode/bin:$PATH"${RESET}`);
    return { ok: false };
  }
  const version = await getOpenCodeVersion();
  if (!isSupportedOpenCodeVersion(version)) {
    printError(
      `${OPENCODE_VERSION_REQUIREMENT} Detected: ${version ?? 'unavailable'}.`,
    );
    return { ok: false };
  }
  const path = getOpenCodePath();
  const detectedVersion = version ?? '';
  const pathInfo = path ? ` (${DIM}${path}${RESET})` : '';
  printSuccess(`OpenCode ${detectedVersion} detected${pathInfo}`);
  return { ok: true, version: version ?? undefined, path: path ?? undefined };
}

function handleStepResult(
  result: ConfigMergeResult,
  successMsg: string,
): boolean {
  if (!result.success) {
    printError(`Failed: ${result.error}`);
    return false;
  }
  printSuccess(
    `${successMsg} ${SYMBOLS.arrow} ${DIM}${result.configPath}${RESET}`,
  );
  return true;
}

function formatConfigSummary(
  dryRun: boolean | undefined,
  projectScope: boolean,
): string {
  const lines: string[] = [];
  lines.push(`${BOLD}Configuration Summary${RESET}`);
  lines.push('');
  lines.push(`  ${BOLD}Profile:${RESET} ${BLUE}openai${RESET}`);
  lines.push(`  ${SYMBOLS.check} Three-role adaptive thoth-agents roster`);
  lines.push(`  ${SYMBOLS.check} OpenAI models by default`);
  lines.push(
    `  ${SYMBOLS.check} Proportional SDD and ID-named substantial-change records`,
  );
  if (!projectScope) {
    lines.push(
      `  ${SYMBOLS.check} ${dryRun ? 'thoth-mem setup plan confirmed' : 'thoth-mem setup completed through its provider-owned installer'}`,
    );
  }
  lines.push(
    `  ${DIM}○ thoth-mem remains the owner of hooks, MCP, skill, lifecycle, persistence, receipts, and recovery.${RESET}`,
  );
  lines.push(`  ${SYMBOLS.check} Package-provided thoth-owned OpenCode skills`);
  lines.push(`  ${SYMBOLS.check} Required external skills for this harness`);
  return lines.join('\n');
}

function installOwnedSkillsForOpenCode(
  dryRun: boolean | undefined,
  dependencies: InstallDependencies,
  target: OpenCodePathScope = {},
): boolean {
  const result = syncOpenCodeOwnedSkills({
    ...target,
    dryRun,
    moveLegacyOpenCodeSkills: dependencies.moveLegacyOpenCodeSkills,
    homeDir: dependencies.homeDir ?? homedir(),
    packageRoot: dependencies.opencodeOwnedSkillPackageRoot,
  });
  for (const skill of result.skills) {
    printInfo(`  - ${skill.name}: ${skill.sourcePath}`);
  }
  for (const notice of result.notices ?? []) {
    printInfo(notice);
  }
  if (!result.success) {
    printError(
      `Failed to inspect package-provided thoth-owned OpenCode skills: ${result.error ?? 'unknown error'}`,
    );
    return false;
  }
  printSuccess(
    dryRun
      ? 'Package-provided thoth-owned OpenCode skills planned'
      : 'Package-provided thoth-owned OpenCode skills available',
  );
  return true;
}

/** Project root for project-scope skill installs; undefined for user scope. */
function projectRootFor(config: InstallConfig): string | undefined {
  return config.scope === 'project' ? (config.projectRoot ?? cwd()) : undefined;
}

function installRequiredSkillsForHarness(
  harness: SkillInstallHarness,
  dryRun: boolean | undefined,
  homeDir = homedir(),
  projectRoot?: string,
): boolean {
  if (dryRun) {
    printInfo(`Dry run mode - required ${harness} skills:`);
    for (const skill of REQUIRED_SKILLS) {
      const { command, args } = getRequiredSkillInstallCommand(skill, harness, {
        projectRoot,
      });
      printInfo(`  - ${skill.name}: ${command} ${args.join(' ')}`);
    }
    printSuccess(`Required external skills planned for ${harness}`);
    return true;
  }

  let installed = 0;
  let alreadyInstalled = 0;
  for (const skill of REQUIRED_SKILLS) {
    printInfo(`Installing required skill ${skill.name} for ${harness}...`);
    const result = installRequiredSkill(skill, harness, {
      homeDir,
      projectRoot,
    });
    if (result.status === 'failed') {
      printError(`Failed to install required skill: ${skill.name}`);
      return false;
    }
    if (result.status === 'installed') {
      installed += 1;
      printSuccess(`Installed: ${skill.name}`);
    } else {
      alreadyInstalled += 1;
      printInfo(`Skipped: ${skill.name} (already installed)`);
    }
  }
  printSuccess(
    `${installed} required skills installed, ${alreadyInstalled} already installed`,
  );
  return true;
}

function printThothMemSetupResult(
  result: ThothMemSetupResult,
  dryRun: boolean | undefined,
): boolean {
  printInfo(`Provider command: ${result.command} ${result.args.join(' ')}`);
  for (const action of result.actions) printInfo(`thoth-mem action: ${action}`);
  for (const warning of result.warnings)
    printWarning(`thoth-mem warning: ${warning}`);
  if (result.restartRequired) printWarning('thoth-mem: restart required');
  for (const diagnostic of result.diagnostics) printInfo(diagnostic);
  if (result.receipt) printInfo(`thoth-mem receipt: ${result.receipt}`);

  if (!result.success) {
    printError(`thoth-mem setup is incomplete: ${result.status}`);
    if (result.error) printError(result.error);
    return false;
  }

  printSuccess(
    result.status === 'user-scope-active'
      ? 'thoth-mem requirement satisfied by the existing global activation'
      : dryRun
        ? 'thoth-mem setup plan confirmed'
        : 'thoth-mem setup complete through its provider-owned installer',
  );
  return true;
}

function finalizeInstallForHarness(
  harness: SkillInstallHarness,
  dryRun: boolean | undefined,
  version: string,
  dependencies: InstallDependencies,
): boolean {
  const finalize =
    dependencies.finalizeHarnessInstall ?? finalizeHarnessInstall;
  const ledgerOptions = dependencies.installLedgerOptions ?? {
    homeDir: dependencies.homeDir ?? homedir(),
  };
  const result: HarnessInstallCompletionResult = finalize({
    harness,
    version,
    dryRun,
    cwd:
      (ledgerOptions.scope === 'project' && ledgerOptions.projectRoot) || cwd(),
    runThothMemSetup: dependencies.runThothMemSetup,
    ledgerOptions,
  });
  const providerComplete = printThothMemSetupResult(result.provider, dryRun);
  if (!providerComplete) return false;
  return printInstallLedgerResult(result);
}

function printInstallLedgerResult(
  result: HarnessInstallLedgerCompletionResult,
): boolean {
  if (!result.success) {
    printError(result.error ?? 'Failed to record the completed CLI install.');
    return false;
  }
  if (result.ledger.status === 'planned') {
    printInfo(`CLI-managed install record planned: ${result.ledger.path}`);
  } else if (result.ledger.status === 'recorded') {
    printSuccess(`CLI-managed install version recorded: ${result.ledger.path}`);
  }
  return true;
}

function finalizeLocalPiInstall(
  dryRun: boolean | undefined,
  version: string,
  dependencies: InstallDependencies,
): boolean {
  printWarning(
    'Local thoth-agents install omits thoth-mem setup; install thoth-mem separately from its local checkout.',
  );
  printInfo(
    'Separate command: node <thoth-mem-root>/dist/index.js setup pi --local-package-root "<absolute-thoth-mem-root>"',
  );
  const record =
    dependencies.recordHarnessInstallCompletion ??
    recordHarnessInstallCompletion;
  return printInstallLedgerResult(
    record({
      harness: 'pi',
      version,
      dryRun,
      ledgerOptions: dependencies.installLedgerOptions ?? {
        homeDir: dependencies.homeDir ?? homedir(),
      },
    }),
  );
}

async function runInstall(
  config: InstallConfig,
  dependencies: InstallDependencies,
  pluginVersion: string,
): Promise<number> {
  const target: OpenCodePathScope =
    config.scope === 'project'
      ? { scope: 'project', projectRoot: config.projectRoot }
      : {};
  const detected = detectCurrentConfig(target);
  const isUpdate = detected.isInstalled;

  printHeader(isUpdate);

  const totalSteps = 6;

  let step = 1;

  printStep(step++, totalSteps, 'Checking OpenCode installation...');
  if (config.dryRun) {
    printInfo('Dry run mode - skipping OpenCode check');
  } else {
    const { ok } = await checkOpenCodeInstalled();
    if (!ok) return 1;
  }
  printStep(
    step++,
    totalSteps,
    `Configuring the pinned thoth-agents plugin (OpenCode ${OPENCODE_MIN_VERSION}+)...`,
  );
  if (config.dryRun) {
    printInfo('Dry run mode - skipping main config update');
  } else {
    const updateMainConfig =
      dependencies.updateOpenCodeMainConfig ?? updateOpenCodeMainConfig;
    const mainConfigResult = updateMainConfig({
      ensurePlugin: true,
      pluginVersion,
      ...target,
    });
    if (!handleStepResult(mainConfigResult, 'Main config updated')) return 1;
  }

  printStep(step++, totalSteps, 'Writing thoth-agents configuration...');
  if (config.dryRun) {
    const liteConfig = generateLiteConfig(config);
    printInfo('Dry run mode - configuration that would be written:');
    console.log(`\n${JSON.stringify(liteConfig, null, 2)}\n`);
  } else {
    const configPath = getExistingLiteConfigPath(target);
    const configExists = existsSync(configPath);

    if (configExists && !config.reset) {
      printInfo(
        `Configuration already exists at ${configPath}. ` +
          'Use --reset to overwrite.',
      );
    } else {
      const liteResult = writeLiteConfig(
        config,
        configExists ? configPath : undefined,
      );
      if (
        !handleStepResult(
          liteResult,
          configExists ? 'Config reset' : 'Config written',
        )
      )
        return 1;
    }
  }

  printStep(
    step++,
    totalSteps,
    'Inspecting package-provided thoth-owned OpenCode skills...',
  );
  // Project scope never inspects or moves the global legacy skill copies.
  dependencies = {
    ...dependencies,
    moveLegacyOpenCodeSkills:
      config.scope === 'project'
        ? false
        : await requestOpenCodeSkillMoveConsent({
            dryRun: config.dryRun,
            homeDir: dependencies.homeDir,
            moveLegacyOpenCodeSkills: dependencies.moveLegacyOpenCodeSkills,
          }),
  };
  if (!installOwnedSkillsForOpenCode(config.dryRun, dependencies, target))
    return 1;

  printStep(step++, totalSteps, 'Installing required external skills...');
  if (
    !installRequiredSkillsForHarness(
      'opencode',
      config.dryRun,
      dependencies.homeDir ?? homedir(),
      projectRootFor(config),
    )
  )
    return 1;

  printStep(step++, totalSteps, 'Configuring provider-owned thoth-mem...');
  if (
    !finalizeInstallForHarness(
      'opencode',
      config.dryRun,
      pluginVersion,
      dependencies,
    )
  ) {
    return 1;
  }

  // Summary
  console.log();
  console.log(formatConfigSummary(config.dryRun, config.scope === 'project'));
  console.log();

  const statusMsg = isUpdate
    ? 'thoth-agents updated!'
    : 'thoth-agents installation complete!';
  console.log(`${SYMBOLS.star} ${BOLD}${GREEN}${statusMsg}${RESET}`);
  console.log();
  console.log(`${BOLD}Next steps:${RESET}`);
  console.log();

  console.log(`  1. Start OpenCode:`);
  console.log(`     ${BLUE}$ opencode${RESET}`);
  console.log();
  const modelsInfo = 'Default configuration uses OpenAI models.';
  console.log(`${BOLD}${modelsInfo}${RESET}`);
  console.log(
    `  ${DIM}Includes the three-role adaptive roster, native parallel delegation, and proportional SDD governance.${RESET}`,
  );
  return 0;
}

async function runPiInstall(
  config: InstallConfig,
  dependencies: InstallDependencies,
  packageVersion: string,
  executingPackageRoot: string,
): Promise<number> {
  const buildPlan = dependencies.buildPiSetupPlan ?? buildPiSetupPlan;
  const applyPlan = dependencies.applyPiSetup ?? applyPiSetup;
  // Project scope anchors every managed path and native `-l` command at the root.
  const projectRoot =
    config.scope === 'project' ? (config.projectRoot ?? cwd()) : undefined;
  const plan = buildPlan({
    dryRun: config.dryRun,
    homeDir: dependencies.homeDir ?? homedir(),
    cwd: projectRoot ?? cwd(),
    ...(projectRoot ? { scope: 'project' as const, projectRoot } : {}),
    commandExecutor: dependencies.piCommandExecutor,
    expectedVersion: packageVersion,
    packageRoot: executingPackageRoot,
    ...(config.localPackageRoot
      ? { firstPartySource: config.localPackageRoot }
      : {}),
    ...(config.localPiRuntimeRoot
      ? { runtimePackageRoot: config.localPiRuntimeRoot }
      : {}),
    receiptOptions: projectRoot
      ? { ...dependencies.installLedgerOptions, scope: 'project', projectRoot }
      : dependencies.installLedgerOptions,
    verifyFirstParty: dependencies.verifyPiFirstParty,
  });
  if (projectRoot)
    printInfo(
      `Pi project scope: native packages use -l with one-shot --approve trust (nothing is saved); managed files are written only under ${projectRoot}.`,
    );
  console.log(formatPiSetupPlan(plan));
  for (const diagnostic of [...plan.diagnostics, ...plan.disclaimers]) {
    printInfo(diagnostic);
  }
  if (!plan.ready) {
    for (const blocker of plan.blockers) printError(blocker);
    return 1;
  }
  const applied = applyPlan(plan);
  for (const diagnostic of applied.diagnostics)
    if (!plan.diagnostics.includes(diagnostic)) printInfo(diagnostic);
  if (!applied.success) {
    printError(
      `Pi install failed after ${applied.installedPackages.length} package step(s): ${applied.error ?? 'unknown error'}`,
    );
    return 1;
  }

  if (config.dryRun) {
    printInfo(
      'Pi package-declared skills remain unavailable until the first-party package is receipt-validated.',
    );
  } else {
    if (!applied.configuredPackageRoot) {
      printError('Verified configured Pi package root is unavailable.');
      return 1;
    }
    const packageSkills = (
      dependencies.inspectPiPackageSkills ?? inspectPiPackageSkills
    )({ packageRoot: applied.configuredPackageRoot });
    for (const skill of packageSkills.skills)
      printInfo(
        `  - ${skill.name}: ${join(skill.destinationPath, 'SKILL.md')}`,
      );
    if (!packageSkills.success) {
      printError(
        `Failed to inspect package-declared Pi skills: ${packageSkills.error ?? 'unknown error'}`,
      );
      return 1;
    }
  }

  if (config.dryRun) {
    if (
      !installRequiredSkillsForHarness(
        'pi',
        true,
        dependencies.homeDir,
        projectRootFor(config),
      )
    ) {
      return 1;
    }
  } else {
    const installSkill =
      dependencies.installRequiredSkill ?? installRequiredSkill;
    for (const skill of REQUIRED_SKILLS) {
      const result = installSkill(skill, 'pi', {
        homeDir: dependencies.homeDir ?? homedir(),
        projectRoot: projectRootFor(config),
      });
      if (result.status === 'failed') {
        printError(`Failed to install required Pi skill: ${skill.name}`);
        return 1;
      }
      printInfo(`  - ${skill.name}: ${result.skillPath}`);
    }
  }

  const finalized = config.localPackageRoot
    ? finalizeLocalPiInstall(config.dryRun, packageVersion, dependencies)
    : finalizeInstallForHarness(
        'pi',
        config.dryRun,
        packageVersion,
        dependencies,
      );
  if (!finalized) {
    return 1;
  }
  const localProviderNote = config.localPackageRoot
    ? '; thoth-mem remains a separate local install'
    : '';
  printSuccess(
    config.dryRun
      ? `Pi dry-run complete; no packages, files, provider state, or ledger state changed${localProviderNote}`
      : `Complete Pi native package, agent, skill, research, and ledger setup applied${localProviderNote || (projectRoot ? ', including provider evidence' : ', including provider setup')}`,
  );
  return 0;
}

export function createInstallConfig(args: InstallArgs): InstallConfig {
  return {
    agent: args.agent ?? 'opencode',
    ...(args.localPackageRoot
      ? { localPackageRoot: args.localPackageRoot }
      : {}),
    ...(args.localPiRuntimeRoot
      ? { localPiRuntimeRoot: args.localPiRuntimeRoot }
      : {}),
    dryRun: args.dryRun,
    reset: args.reset ?? false,
    ...resolveInstallScope(args, cwd()),
  };
}

export async function install(
  args: InstallArgs,
  dependencies: InstallDependencies = {},
): Promise<number> {
  dependencies = {
    ...dependencies,
    moveLegacyOpenCodeSkills: args.moveLegacyOpenCodeSkills,
  };
  const config = createInstallConfig(args);
  const scopeError = getScopeError(config.agent, config.scope);
  if (scopeError) {
    printError(scopeError);
    return 1;
  }
  if (config.scope === 'project') {
    if (!config.dryRun && config.agent !== 'codex') {
      try {
        assertProjectContainment(
          config.projectRoot ?? cwd(),
          getProjectApplyDestinations(config.agent),
          {
            homeDir: dependencies.homeDir,
            ...dependencies.installLedgerOptions,
          },
        );
      } catch (error) {
        printError(String(error));
        return 1;
      }
    }
    dependencies = {
      ...dependencies,
      installLedgerOptions: {
        ...dependencies.installLedgerOptions,
        scope: config.scope,
        projectRoot: config.projectRoot,
      },
    };
  }
  const resolvePackageVersion =
    dependencies.resolveExecutingPackageVersion ??
    resolveExecutingPackageVersion;
  const packageVersion = resolvePackageVersion();
  if (!packageVersion.ok) {
    printError(
      `Could not resolve the executing thoth-agents package version: ${packageVersion.error.message}`,
    );
    return 1;
  }

  if (config.agent === 'codex') {
    const projectRoot = cwd();
    const pluginPlan = buildCodexPluginSetupPlan({
      dryRun: config.dryRun,
      expectedVersion: packageVersion.version,
      homeDir: dependencies.homeDir,
      projectRoot,
    });
    console.log(formatCodexPluginSetupPlan(pluginPlan));
    const pluginResult = applyCodexPluginSetup(pluginPlan);
    for (const diagnostic of pluginResult.diagnostics) printInfo(diagnostic);
    if (!pluginResult.success) {
      printError(`Codex plugin install failed: ${pluginResult.error}`);
      return 1;
    }

    const trustHooks = await requestCodexHookConsent(args);
    try {
      const plan = buildCodexSetupPlan({
        trustHooks,
        dryRun: config.dryRun,
        reset: config.reset,
        scope: 'user',
        projectRoot,
        homeDir: dependencies.homeDir ?? homedir(),
      });
      console.log(formatCodexSetupPlan(plan));
      const result = applyCodexSetup(plan);
      for (const diagnostic of result.diagnostics) printInfo(diagnostic);
      if (!result.success) {
        printError(`Codex install failed: ${result.error}`);
        return 1;
      }
      try {
        if (
          !installRequiredSkillsForHarness(
            'codex',
            config.dryRun,
            dependencies.homeDir ?? homedir(),
          ) ||
          !finalizeInstallForHarness(
            'codex',
            config.dryRun,
            packageVersion.version,
            dependencies,
          )
        )
          throw new Error('Required skills or provider setup failed.');
      } catch (error) {
        for (const message of result.rollback?.() ?? []) printError(message);
        throw error;
      }
      printSuccess(
        config.dryRun
          ? 'Codex dry-run complete; no files written'
          : 'Codex plugin installed as thoth-agents@thoth-plugins (restart Codex and review /hooks)',
      );
      return 0;
    } catch (error) {
      printError(
        `Codex assistance failed: ${error}. Native plugin management is independent.`,
      );
      return 1;
    }
  }
  if (config.agent === 'claude') {
    const plan = buildClaudeCodeSetupPlan({
      dryRun: config.dryRun,
      reset: config.reset,
      scope: config.scope ?? 'user',
      projectRoot: config.projectRoot ?? cwd(),
    });
    console.log(formatClaudeCodeSetupPlan(plan));
    const result = applyClaudeCodeSetup(plan);
    for (const diagnostic of result.diagnostics) printInfo(diagnostic);
    if (!result.success) {
      printError(`Claude Code install failed: ${result.error}`);
      return 1;
    }
    if (
      !installRequiredSkillsForHarness(
        'claude',
        config.dryRun,
        dependencies.homeDir ?? homedir(),
        projectRootFor(config),
      )
    )
      return 1;
    if (
      !finalizeInstallForHarness(
        'claude',
        config.dryRun,
        packageVersion.version,
        dependencies,
      )
    ) {
      return 1;
    }
    printSuccess(
      config.dryRun
        ? 'Claude Code dry-run complete; no files written'
        : 'Claude Code plugin installed as thoth-agents@thoth-plugins through the native manager (restart Claude Code or run /reload-plugins to activate)',
    );
    return 0;
  }
  if (config.agent === 'pi') {
    return runPiInstall(
      config,
      dependencies,
      packageVersion.version,
      packageVersion.packageRoot,
    );
  }
  return runInstall(config, dependencies, packageVersion.version);
}
