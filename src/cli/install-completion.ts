import {
  getInstallLedgerPath,
  type InstallHarnessId,
  type InstallLedgerOptions,
  type RecordCompletedInstallResult,
  recordCompletedInstall,
} from './install-ledger';
import {
  runThothMemSetup,
  type ThothMemSetupOptions,
  type ThothMemSetupResult,
} from './thoth-mem-install';

export type InstallCompletionLedgerResult =
  | { status: 'planned'; path: string }
  | { status: 'not-attempted'; path: string }
  | {
      status: 'recorded';
      path: string;
      repairedInvalidState: boolean;
      backupPath?: string;
    }
  | { status: 'failed'; path: string; error: string };

export interface HarnessInstallCompletionResult {
  success: boolean;
  provider: ThothMemSetupResult;
  ledger: InstallCompletionLedgerResult;
  error?: string;
}

export interface HarnessInstallLedgerCompletionResult {
  success: boolean;
  ledger: InstallCompletionLedgerResult;
  error?: string;
}

export interface RecordHarnessInstallCompletionOptions {
  harness: InstallHarnessId;
  version: string;
  dryRun?: boolean;
  recordCompletedInstall?: (
    options: Parameters<typeof recordCompletedInstall>[0],
  ) => RecordCompletedInstallResult;
  ledgerOptions?: InstallLedgerOptions;
}

export interface FinalizeHarnessInstallOptions {
  harness: InstallHarnessId;
  version: string;
  dryRun?: boolean;
  cwd: string;
  runThothMemSetup?: (options: ThothMemSetupOptions) => ThothMemSetupResult;
  recordCompletedInstall?: (
    options: Parameters<typeof recordCompletedInstall>[0],
  ) => RecordCompletedInstallResult;
  ledgerOptions?: InstallLedgerOptions;
}

function isConsistentProviderSuccess(
  result: ThothMemSetupResult,
  options: FinalizeHarnessInstallOptions,
): boolean {
  if (
    !result.success ||
    !result.evidenceValid ||
    result.harness !== options.harness
  ) {
    return false;
  }
  if (result.status === 'user-scope-active') {
    return options.ledgerOptions?.scope === 'project' && result.exitCode === 1;
  }
  return (
    result.status === (options.dryRun ? 'planned' : 'complete') &&
    result.exitCode === 0
  );
}

export function recordHarnessInstallCompletion(
  options: RecordHarnessInstallCompletionOptions,
): HarnessInstallLedgerCompletionResult {
  const ledgerPath = getInstallLedgerPath(options.ledgerOptions);
  if (options.dryRun) {
    return {
      success: true,
      ledger: { status: 'planned', path: ledgerPath },
    };
  }

  const record = options.recordCompletedInstall ?? recordCompletedInstall;
  const ledger = record({
    ...options.ledgerOptions,
    harness: options.harness,
    version: options.version,
  });
  if (!ledger.success) {
    return {
      success: false,
      ledger: {
        status: 'failed',
        path: ledger.path,
        error: ledger.error,
      },
      error: ledger.error,
    };
  }

  return {
    success: true,
    ledger: {
      status: 'recorded',
      path: ledger.path,
      repairedInvalidState: ledger.repairedInvalidState,
      ...(ledger.backupPath ? { backupPath: ledger.backupPath } : {}),
    },
  };
}

export function finalizeHarnessInstall(
  options: FinalizeHarnessInstallOptions,
): HarnessInstallCompletionResult {
  const ledgerPath = getInstallLedgerPath(options.ledgerOptions);
  const setup = options.runThothMemSetup ?? runThothMemSetup;
  const projectRoot =
    options.ledgerOptions?.scope === 'project'
      ? options.ledgerOptions.projectRoot
      : undefined;
  const provider = setup({
    harness: options.harness,
    dryRun: options.dryRun,
    cwd: projectRoot ?? options.cwd,
    ...(projectRoot ? { projectRoot } : {}),
  });

  if (!isConsistentProviderSuccess(provider, options)) {
    return {
      success: false,
      provider,
      ledger: { status: 'not-attempted', path: ledgerPath },
      error:
        provider.error ??
        'thoth-mem setup did not return consistent setup evidence.',
    };
  }

  const completion = recordHarnessInstallCompletion({
    harness: options.harness,
    version: options.version,
    dryRun: options.dryRun,
    recordCompletedInstall: options.recordCompletedInstall,
    ledgerOptions: options.ledgerOptions,
  });
  return {
    provider,
    ...completion,
  };
}
