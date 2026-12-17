import {
  constants,
  copyFileSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { dirname } from 'node:path';
import { assertSafeBackupDestination } from './managed-state-io';
import { safeAtomicWriteFileSync } from './safe-atomic-write';

/** All local writes share a byte-exact precondition, including ownership evidence. */
export interface CodexChange {
  path: string;
  before?: Buffer;
  after?: Buffer;
  backup?: string;
}
export function readSafeBytes(path: string): Buffer | undefined {
  assertSafeBackupDestination(path);
  try {
    const stat = lstatSync(path);
    if (stat.nlink !== 1) throw new Error(`Unsafe linked file: ${path}`);
    return readFileSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}
export function unchanged(path: string, before?: Buffer): boolean {
  const current = readSafeBytes(path);
  return current === undefined
    ? before === undefined
    : !!before && current.equals(before);
}
/** Never replace an earlier backup (including config backups made by old installs). */
export function backupPath(path: string): string {
  const base = `${path}.bak`;
  for (let n = 0; n < 1000; n++) {
    const candidate = n ? `${base}.${n}` : base;
    if (readSafeBytes(candidate) === undefined) return candidate;
  }
  throw new Error(`Too many backups for ${path}; review manually.`);
}
function verify(path: string, before?: Buffer) {
  if (!unchanged(path, before))
    throw new Error(`Codex target changed after planning: ${path}`);
}
export class CodexTransaction {
  private readonly committed: CodexChange[] = [];
  private readonly backups: CodexChange[] = [];
  get changed() {
    return this.committed.map((change) => change.path);
  }
  get backupPaths() {
    return this.backups.flatMap((change) =>
      change.backup ? [change.backup] : [],
    );
  }
  apply(changes: CodexChange[], verifyOwnership: () => void) {
    // Preflight the entire transition before taking the first backup.
    verifyOwnership();
    for (const change of changes) {
      verify(change.path, change.before);
      if (change.backup) verify(change.backup);
    }
    for (const change of changes) {
      const { path, before, after, backup } = change;
      if (backup) {
        verify(path, before);
        verify(backup);
        copyFileSync(path, backup, constants.COPYFILE_EXCL);
        this.backups.push(change);
        verify(backup, before);
      }
      if (after) mkdirSync(dirname(path), { recursive: true });
      verifyOwnership();
      verify(path, before);
      if (after) safeAtomicWriteFileSync(path, after);
      else rmSync(path);
      this.committed.push(change);
    }
  }
  rollback(): string[] {
    const messages: string[] = [];
    for (const change of [...this.committed].reverse()) {
      try {
        verify(change.path, change.after);
        if (change.before && !change.after && change.backup) {
          // Restore deleted files with their original permissions, never over a replacement.
          verify(change.backup, change.before);
          copyFileSync(change.backup, change.path, constants.COPYFILE_EXCL);
        } else if (change.before)
          safeAtomicWriteFileSync(change.path, change.before);
        else rmSync(change.path);
        this.committed.splice(this.committed.indexOf(change), 1);
      } catch (error) {
        messages.push(
          `Rollback incomplete for ${change.path}; review ${change.backup ?? change.path} manually: ${error}`,
        );
      }
    }
    for (const change of [...this.backups].reverse()) {
      if (!change.backup || this.committed.includes(change)) continue;
      try {
        verify(change.backup, change.before);
        rmSync(change.backup);
        this.backups.splice(this.backups.indexOf(change), 1);
      } catch (error) {
        messages.push(`Backup retained at ${change.backup}: ${error}`);
      }
    }
    return messages;
  }
}
