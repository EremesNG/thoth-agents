import { lstatSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

export const isolatedPaths = {
  HOME: 'home',
  USERPROFILE: 'home',
  OPENCODE_TEST_HOME: 'home',
  APPDATA: 'appdata',
  LOCALAPPDATA: 'localappdata',
  // OpenCode 2.4.4 reads process.env.ProgramData for Windows system config.
  ProgramData: 'programdata',
  TEMP: 'tmp',
  TMP: 'tmp',
  TMPDIR: 'tmp',
  XDG_CONFIG_HOME: 'config',
  XDG_DATA_HOME: 'data',
  XDG_CACHE_HOME: 'cache',
  XDG_STATE_HOME: 'state',
  OPENCODE_CONFIG_DIR: 'config/opencode',
};

export type IsolatedPath = keyof typeof isolatedPaths;

const platformKeys = new Set([
  'PATH',
  'SYSTEMROOT',
  'SYSTEMDRIVE',
  'WINDIR',
  'COMSPEC',
  'PATHEXT',
]);

function hostManagedPaths() {
  // The 2.4.4 Linux CLI's ConfigDiscovery always consults this path; its
  // internal system override is not exposed by `run --standalone`.
  if (process.platform === 'linux') return ['/etc/opencode'];
  if (process.platform === 'win32') return []; // Redirected via ProgramData.
  throw new Error(
    'OpenCode E2E isolation is supported on Linux and Windows only.',
  );
}

export function buildIsolatedEnv(
  root: string,
  parent: NodeJS.ProcessEnv,
  managedPaths: readonly string[] = hostManagedPaths(),
) {
  for (const path of managedPaths) {
    // lstat also rejects a symlink, even if its target is currently absent.
    let present: boolean;
    try {
      present = lstatSync(path, { throwIfNoEntry: false }) !== undefined;
    } catch (cause) {
      throw new Error(
        `Cannot isolate OpenCode E2E: cannot inspect host managed config path: ${path}`,
        { cause },
      );
    }
    if (present) {
      throw new Error(
        `Cannot isolate OpenCode E2E: host managed config path exists: ${path}`,
      );
    }
  }
  const platform = Object.fromEntries(
    Object.entries(parent).filter(([key, value]) => {
      // Windows environments are case-insensitive (notably Path).
      return value !== undefined && platformKeys.has(key.toUpperCase());
    }),
  );
  const paths = Object.fromEntries(
    Object.entries(isolatedPaths).map(([key, relativePath]) => {
      const path = join(root, relativePath);
      mkdirSync(path, { recursive: true });
      return [key, path];
    }),
  ) as Record<IsolatedPath, string>;
  // Discovery skips project ancestors when cwd equals the global config dir.
  return {
    cwd: paths.OPENCODE_CONFIG_DIR,
    env: {
      ...platform,
      ...paths,
      OPENCODE_DISABLE_PROJECT_CONFIG: '1',
      OPENCODE_DISABLE_CLAUDE_CODE: '1',
      OPENCODE_DISABLE_MODELS_FETCH: '1',
      THOTH_AGENTS_LOG_FILE: join(root, 'thoth.log'),
    },
  };
}
