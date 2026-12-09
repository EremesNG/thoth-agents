export type InstallAgent = 'opencode' | 'codex' | 'claude' | 'pi';

export interface InstallArgs {
  moveLegacyOpenCodeSkills?: boolean;
  tui: boolean;
  agent?: InstallAgent;
  localPackageRoot?: string;
  localPiRuntimeRoot?: string;
  dryRun?: boolean;
  trustHooks?: boolean;
  reset?: boolean;
  scope?: InstallScope;
  projectRoot?: string;
}

export interface GenerateArgs {
  harness: 'codex' | 'claude';
  dryRun?: boolean;
  outputRoot?: string;
}

export type OperationHarnessArg = 'opencode' | 'codex' | 'claude' | 'pi';

export interface CliModelRoleArg {
  role: string;
  model?: string;
  provider?: string;
  effort?: EffortSelection;
}

export interface OperationArgs {
  moveLegacyOpenCodeSkills?: boolean;
  replaceLegacyAgents?: boolean;
  harness?: OperationHarnessArg;
  all?: boolean;
  apply?: boolean;
  dryRun?: boolean;
  trustHooks?: boolean;
  scope?: InstallScope;
  projectRoot?: string;
  roles: CliModelRoleArg[];
}

export type CliOperationCommand =
  | 'uninstall'
  | 'doctor'
  | 'status'
  | 'list'
  | 'update'
  | 'sync'
  | 'model';

export type CliParseResult =
  | { command: 'install'; installArgs: InstallArgs }
  | { command: 'generate'; generateArgs: GenerateArgs }
  | { command: 'tui' }
  | { command: CliOperationCommand; operationArgs: OperationArgs }
  | { command: 'help' }
  | { command: 'error'; message: string };

export interface OpenCodeConfig {
  plugin?: string[];
  provider?: Record<string, unknown>;
  agent?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface InstallConfig {
  agent: InstallAgent;
  localPackageRoot?: string;
  localPiRuntimeRoot?: string;
  dryRun?: boolean;
  reset: boolean;
  scope?: InstallScope;
  projectRoot?: string;
}

export interface ConfigMergeResult {
  success: boolean;
  configPath: string;
  error?: string;
}

export interface DetectedConfig {
  isInstalled: boolean;
  hasOpenAI: boolean;
}

import type { InstallScope } from './install-scope';
import type { EffortSelection } from './model-effort';
