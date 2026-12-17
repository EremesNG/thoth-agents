import { isAbsolute, resolve } from 'node:path';
import { CODEX_REPLACEMENT_RETIRED } from './codex-install';
import {
  applyScopeArg,
  CODEX_GLOBAL_ONLY_MESSAGE,
  type InstallScopeArgs,
} from './install-scope';
import { normalizeEffortSelection } from './model-effort';
import { isInteractiveRuntime, type RuntimeContext } from './runtime';
import type {
  CliModelRoleArg,
  CliOperationCommand,
  CliParseResult,
  GenerateArgs,
  InstallArgs,
  OperationArgs,
  OperationHarnessArg,
} from './types';

const defaultRuntimeContext: RuntimeContext = {
  stdinIsTTY: false,
  stdoutIsTTY: false,
  env: {},
};

const operationCommands = new Set<CliOperationCommand>([
  'uninstall',
  'doctor',
  'status',
  'list',
  'update',
  'sync',
  'model',
]);

function parseOperationHarness(value: string): OperationHarnessArg {
  if (
    value !== 'opencode' &&
    value !== 'codex' &&
    value !== 'claude' &&
    value !== 'pi'
  ) {
    throw new Error(
      `Unsupported operation harness: ${value}. Supported harnesses: opencode, codex, claude, pi.`,
    );
  }
  return value;
}

function assertSupportedRoleName(role: string): void {
  if (role === 'quick' || role === 'deep')
    throw new Error(`Unsupported removed agent role: ${role}. Use worker.`);
}

function parseRoleModel(value: string): { role: string; model: string } {
  const separator = value.includes('=') ? '=' : ':';
  const [role, ...modelParts] = value.split(separator);
  const model = modelParts.join(separator);
  if (!role || !model) {
    throw new Error(
      '--role-model must use role=model or role:model, for example --role-model=worker=openai/gpt-5.4-mini.',
    );
  }
  assertSupportedRoleName(role);
  return { role, model };
}

function parseRoleEffort(value: string): {
  role: string;
  effort: ReturnType<typeof normalizeEffortSelection>;
} {
  const separator = value.includes('=') ? '=' : ':';
  const [role, ...effortParts] = value.split(separator);
  const effort = effortParts.join(separator);
  if (!role || !effort) {
    throw new Error(
      '--role-effort must use role=effort or role:effort, for example --role-effort=worker=high.',
    );
  }
  assertSupportedRoleName(role);
  return { role, effort: normalizeEffortSelection(effort) };
}

const scopedOperationCommands = new Set<CliOperationCommand>([
  'update',
  'sync',
  'status',
  'doctor',
  'uninstall',
]);

export function parseOperationArgs(
  args: string[],
  command?: CliOperationCommand,
): OperationArgs {
  const result: OperationArgs = { roles: [] };
  let pendingRole: string | undefined;
  let pendingProvider: string | undefined;

  function upsertRole(input: CliModelRoleArg): void {
    const existing = result.roles.find((role) => role.role === input.role);
    if (!existing) {
      result.roles.push(input);
      return;
    }
    if (
      existing.effort &&
      input.effort &&
      JSON.stringify(existing.effort) !== JSON.stringify(input.effort)
    ) {
      throw new Error(`Conflicting --role-effort values for ${input.role}.`);
    }
    Object.assign(existing, input);
  }

  function pushPendingRole(model: string): void {
    if (!pendingRole) {
      throw new Error(
        '--model requires --role, or pass --role-model=role=model.',
      );
    }
    upsertRole({
      role: pendingRole,
      model,
      provider: pendingProvider,
    });
    pendingRole = undefined;
    pendingProvider = undefined;
  }

  for (const arg of args) {
    if (arg.startsWith('--scope=') || arg.startsWith('--project-root=')) {
      if (command && !scopedOperationCommands.has(command)) {
        throw new Error(`${command} does not support ${arg.split('=')[0]}.`);
      }
      applyScopeArg(arg, result as InstallScopeArgs);
    } else if (arg.startsWith('--harness=')) {
      result.harness = parseOperationHarness(arg.split('=')[1] ?? '');
    } else if (arg.startsWith('--agent=')) {
      result.harness = parseOperationHarness(arg.split('=')[1] ?? '');
    } else if (arg === '--all') {
      result.all = true;
    } else if (arg === '--apply') {
      result.apply = true;
    } else if (arg === '--replace-legacy-agents') {
      throw new Error(CODEX_REPLACEMENT_RETIRED);
    } else if (arg === '--move-legacy-opencode-skills') {
      result.moveLegacyOpenCodeSkills = true;
    } else if (arg === '--trust-hooks') {
      result.trustHooks = true;
    } else if (arg === '--dry-run') {
      result.dryRun = true;
    } else if (arg.startsWith('--role=')) {
      pendingRole = arg.split('=')[1] ?? '';
      if (!pendingRole) throw new Error('--role requires a value.');
      assertSupportedRoleName(pendingRole);
    } else if (arg.startsWith('--provider=')) {
      pendingProvider = arg.split('=')[1] ?? '';
      if (!pendingProvider) throw new Error('--provider requires a value.');
    } else if (arg.startsWith('--model=')) {
      pushPendingRole(arg.split('=')[1] ?? '');
    } else if (arg.startsWith('--role-model=')) {
      const parsed = parseRoleModel(arg.slice('--role-model='.length));
      upsertRole({
        ...parsed,
        provider: pendingProvider,
      });
      pendingProvider = undefined;
    } else if (arg.startsWith('--role-effort=')) {
      upsertRole(parseRoleEffort(arg.slice('--role-effort='.length)));
    } else if (arg === '-h' || arg === '--help') {
      throw new Error('help');
    } else {
      throw new Error(`Unsupported operation option: ${arg}`);
    }
  }

  if (pendingRole) {
    throw new Error('--role requires a matching --model.');
  }

  if (result.all && result.harness) {
    throw new Error('--all cannot be combined with --harness or --agent.');
  }
  if (result.scope === 'project' && result.harness === 'codex') {
    throw new Error(CODEX_GLOBAL_ONLY_MESSAGE);
  }

  return result;
}

export function parseInstallArgs(args: string[]): InstallArgs {
  const result: InstallArgs = {
    tui: true,
    agent: 'opencode',
  };

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === undefined) break;
    if (arg === '--replace-legacy-agents')
      throw new Error(CODEX_REPLACEMENT_RETIRED);
    if (arg === '--no-tui') {
      result.tui = false;
    } else if (arg === '--move-legacy-opencode-skills') {
      result.moveLegacyOpenCodeSkills = true;
    } else if (arg === '--trust-hooks') {
      result.trustHooks = true;
    } else if (arg === '--dry-run') {
      result.dryRun = true;
    } else if (arg === '--reset') {
      result.reset = true;
    } else if (
      arg.startsWith('--scope=') ||
      arg.startsWith('--project-root=')
    ) {
      applyScopeArg(arg, result as InstallScopeArgs);
    } else if (arg.startsWith('--agent=')) {
      const agent = arg.split('=')[1];
      if (
        agent !== 'opencode' &&
        agent !== 'codex' &&
        agent !== 'claude' &&
        agent !== 'pi'
      ) {
        throw new Error(
          `Unsupported install agent: ${agent}. Supported agents: opencode, codex, claude, pi.`,
        );
      }
      result.agent = agent;
    } else if (
      arg === '--local-package-root' ||
      arg.startsWith('--local-package-root=')
    ) {
      if (result.localPackageRoot !== undefined) {
        throw new Error('--local-package-root cannot be repeated.');
      }
      let localPackageRoot: string | undefined;
      if (arg === '--local-package-root') {
        index += 1;
        localPackageRoot = args[index];
      } else {
        localPackageRoot = arg.slice('--local-package-root='.length);
      }
      if (!localPackageRoot || localPackageRoot.startsWith('--')) {
        throw new Error('--local-package-root requires a value.');
      }
      if (
        !isAbsolute(localPackageRoot) ||
        resolve(localPackageRoot) !== localPackageRoot
      ) {
        throw new Error(
          '--local-package-root requires a normalized absolute path.',
        );
      }
      result.localPackageRoot = localPackageRoot;
    } else if (
      arg === '--local-pi-runtime-root' ||
      arg.startsWith('--local-pi-runtime-root=')
    ) {
      if (result.localPiRuntimeRoot !== undefined) {
        throw new Error('--local-pi-runtime-root cannot be repeated.');
      }
      let localPiRuntimeRoot: string | undefined;
      if (arg === '--local-pi-runtime-root') {
        index += 1;
        localPiRuntimeRoot = args[index];
      } else {
        localPiRuntimeRoot = arg.slice('--local-pi-runtime-root='.length);
      }
      if (!localPiRuntimeRoot || localPiRuntimeRoot.startsWith('--')) {
        throw new Error('--local-pi-runtime-root requires a value.');
      }
      if (
        !isAbsolute(localPiRuntimeRoot) ||
        resolve(localPiRuntimeRoot) !== localPiRuntimeRoot
      ) {
        throw new Error(
          '--local-pi-runtime-root requires a normalized absolute path.',
        );
      }
      result.localPiRuntimeRoot = localPiRuntimeRoot;
    } else if (arg === '-h' || arg === '--help') {
      throw new Error('help');
    } else {
      throw new Error(`Unsupported install option: ${arg}`);
    }
  }

  if (result.scope === 'project' && result.agent === 'codex') {
    throw new Error(CODEX_GLOBAL_ONLY_MESSAGE);
  }
  if (result.localPackageRoot !== undefined && result.agent !== 'pi') {
    throw new Error('--local-package-root is supported only with --agent=pi.');
  }
  if (result.localPiRuntimeRoot !== undefined && result.agent !== 'pi') {
    throw new Error(
      '--local-pi-runtime-root is supported only with --agent=pi.',
    );
  }

  return result;
}

export function parseGenerateArgs(args: string[]): CliParseResult {
  const result: Partial<GenerateArgs> = {};

  for (const arg of args) {
    if (arg.startsWith('--harness=')) {
      const harness = arg.split('=')[1];
      if (harness !== 'codex' && harness !== 'claude') {
        return {
          command: 'error',
          message: `Unsupported generate harness: ${harness}. Supported harnesses: codex, claude.`,
        };
      }
      result.harness = harness;
    } else if (arg === '--dry-run') {
      result.dryRun = true;
    } else if (arg.startsWith('--output-root=')) {
      result.outputRoot = arg.split('=')[1];
    }
  }

  if (result.harness !== 'codex' && result.harness !== 'claude') {
    return {
      command: 'error',
      message: 'Generation requires --harness=codex or --harness=claude.',
    };
  }

  return {
    command: 'generate',
    generateArgs: {
      harness: result.harness,
      dryRun: result.dryRun,
      outputRoot: result.outputRoot,
    },
  };
}

export function parseCliArgs(
  args: string[],
  runtimeContext: RuntimeContext = defaultRuntimeContext,
): CliParseResult {
  if (args.length === 0) {
    if (isInteractiveRuntime(runtimeContext)) {
      return { command: 'tui' };
    }
    return {
      command: 'install',
      installArgs: { tui: false, agent: 'opencode' },
    };
  }

  if (args[0] === 'install') {
    try {
      return {
        command: 'install',
        installArgs: parseInstallArgs(args.slice(1)),
      };
    } catch (error) {
      if (error instanceof Error && error.message === 'help') {
        return { command: 'help' };
      }
      return {
        command: 'error',
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }

  if (args[0] === 'generate') {
    return parseGenerateArgs(args.slice(1));
  }

  if (args[0] === '-h' || args[0] === '--help') {
    return { command: 'help' };
  }

  if (operationCommands.has(args[0] as CliOperationCommand)) {
    try {
      return {
        command: args[0] as CliOperationCommand,
        operationArgs: parseOperationArgs(
          args.slice(1),
          args[0] as CliOperationCommand,
        ),
      };
    } catch (error) {
      if (error instanceof Error && error.message === 'help') {
        return { command: 'help' };
      }
      return {
        command: 'error',
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }

  return { command: 'error', message: `Unknown command: ${args[0]}` };
}
