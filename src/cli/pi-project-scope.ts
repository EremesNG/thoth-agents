import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readPiPackageReceipt } from './pi-package-receipt';

export type PiProjectScopeState =
  | { declared: false }
  | {
      declared: true;
      /** Project settings entries that declare the thoth-agents package. */
      sources: string[];
      /** `matching` only for a valid project receipt bound to a declared source. */
      receipt: 'matching' | 'missing' | 'invalid' | 'mismatched';
      receiptPath: string;
      /** Why project sync is not allowed; absent when the receipt matches. */
      diagnostic?: string;
    };

const NPM_SOURCE = /^npm:thoth-agents(?:@|$)/;
const GIT_SOURCE =
  /^(?:git:|git\+|https?:\/\/|ssh:\/\/|git@).*\/thoth-agents(?:\.git)?(?:[#@].*)?$/i;
const NON_LOCAL_SOURCE = /^(?:npm:|git:|git\+|https?:\/\/|ssh:\/\/|git@)/i;

function manifestField(directory: string, field: 'name' | 'version'): unknown {
  try {
    return (
      JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')) as {
        name?: unknown;
        version?: unknown;
      }
    )[field];
  } catch {
    return undefined;
  }
}

function manifestVersion(directory: string): string | undefined {
  const version = manifestField(directory, 'version');
  return typeof version === 'string' ? version : undefined;
}

function declaresThothAgents(source: string, settingsDir: string): boolean {
  if (NPM_SOURCE.test(source) || GIT_SOURCE.test(source)) return true;
  if (NON_LOCAL_SOURCE.test(source)) return false;
  return manifestField(resolve(settingsDir, source), 'name') === 'thoth-agents';
}

function declaredSources(cwd: string): string[] {
  const settingsDir = join(cwd, '.pi');
  let packages: unknown;
  try {
    packages = (
      JSON.parse(readFileSync(join(settingsDir, 'settings.json'), 'utf8')) as {
        packages?: unknown;
      }
    ).packages;
  } catch {
    // Missing or unreadable settings are not a declaration.
    return [];
  }
  if (!Array.isArray(packages)) return [];
  return packages.flatMap((entry: unknown) => {
    const source =
      typeof entry === 'string'
        ? entry
        : entry && typeof entry === 'object'
          ? (entry as { source?: unknown }).source
          : undefined;
    return typeof source === 'string' &&
      declaresThothAgents(source, settingsDir)
      ? [source]
      : [];
  });
}

/**
 * Runtime scope evidence for a Pi session. The directory is project-scoped only
 * when `<cwd>/.pi/settings.json` itself declares thoth-agents (D-5); neither the
 * module path nor an ancestor directory is evidence. A valid project receipt
 * bound to a declared source additionally authorizes project specialist sync;
 * when the executing package's version is readable it must equal the receipt's,
 * so a different copy (for example a user-scope one) never writes project files.
 */
export function inspectPiProjectScope(
  cwd: string,
  executingPackageRoot?: string,
): PiProjectScopeState {
  const root = resolve(cwd);
  const sources = declaredSources(root);
  if (sources.length === 0) return { declared: false };
  const receipt = readPiPackageReceipt({ scope: 'project', projectRoot: root });
  const base = { declared: true as const, sources, receiptPath: receipt.path };
  if (receipt.status === 'valid') {
    const executing = executingPackageRoot
      ? manifestVersion(executingPackageRoot)
      : undefined;
    if (!sources.includes(receipt.receipt.source))
      return {
        ...base,
        receipt: 'mismatched',
        diagnostic: `Skipped Pi project specialist sync: the project receipt (${receipt.path}) is bound to ${receipt.receipt.source}, which is not declared in ${join(root, '.pi', 'settings.json')}. Rerun the project install.`,
      };
    if (executing !== undefined && executing !== receipt.receipt.version)
      return {
        ...base,
        receipt: 'mismatched',
        diagnostic: `Skipped Pi project specialist sync: the running thoth-agents ${executing} differs from the project receipt version ${receipt.receipt.version} (${receipt.path}).`,
      };
    return { ...base, receipt: 'matching' };
  }
  return {
    ...base,
    receipt: receipt.status,
    diagnostic:
      receipt.status === 'missing'
        ? `Skipped Pi project specialist sync: thoth-agents is declared in ${join(root, '.pi', 'settings.json')} but the project receipt ${receipt.path} is missing (partial install). Rerun the project install.`
        : `Skipped Pi project specialist sync: the project receipt ${receipt.path} is invalid (${receipt.error}). Rerun the project install.`,
  };
}
