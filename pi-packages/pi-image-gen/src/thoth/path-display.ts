// Added by thoth-agents: clickable result paths for Orca-style terminal link detection.
import { isAbsolute, relative } from 'node:path';

/**
 * Display a saved file path the way terminal link detectors (Orca) resolve it:
 * relative to the session cwd (`file.png`, `dir/file.png`) when inside it, else
 * the absolute native path. Paths with whitespace are double-quoted so they
 * stay one link. The path itself is never shortened.
 */
export function displayPath(path: string, cwd?: string): string {
  let shown = path;
  if (cwd && isAbsolute(path)) {
    const rel = relative(cwd, path);
    if (
      rel &&
      rel !== '..' &&
      !rel.startsWith(`..${'/'}`) &&
      !rel.startsWith('..\\') &&
      !isAbsolute(rel)
    ) {
      shown = rel.replace(/\\/g, '/');
    }
  }
  return /\s/.test(shown) ? `"${shown}"` : shown;
}
