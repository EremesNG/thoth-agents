import { isUtf8 } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

export function hasGitMetadata(root) {
  for (let path = root; ; path = dirname(path)) {
    if (lstatSync(join(path, '.git'), { throwIfNoEntry: false })) return true;
    if (dirname(path) === path) return false;
  }
}

// Git names are case-sensitive even on a case-insensitive checkout. Match
// each component exactly and never follow links through a replaced parent.
// A directory is not a restored file. Its tracked children are checked separately.
function restoredFile(root, path, directories) {
  let parent = root;
  const parts = path.split('/');
  for (const [index, name] of parts.entries()) {
    if (!directories.has(parent)) {
      const entries = readdirSync(parent, { withFileTypes: true });
      directories.set(
        parent,
        new Map(entries.map((entry) => [entry.name, entry])),
      );
    }
    const entry = directories.get(parent).get(name);
    if (!entry) return false;
    if (index === parts.length - 1) return !entry.isDirectory();
    if (!entry.isDirectory()) return false;
    parent = join(parent, name);
  }
  return false;
}

// Read only the committed range. Pending work can invalidate reviewed paths
// but is never silently added to the scope of the review.
export function reviewCandidate(root, base, record) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^GIT_/i.test(key)) delete env[key];
  const git = (...args) => {
    const bytes = execFileSync(
      'git',
      [
        '--no-optional-locks',
        '--no-replace-objects',
        '-c',
        'core.fsmonitor=false',
        ...args,
      ],
      {
        cwd: root,
        env,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        maxBuffer: 64 * 1024 * 1024,
      },
    );
    if (!isUtf8(bytes)) throw new Error('Invalid Git path encoding');
    return bytes.toString('utf8');
  };
  if (
    !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(base) ||
    git('cat-file', '-t', base).trim() !== 'tree'
  )
    throw new Error('Expected a Git base tree');
  const head = () => git('rev-parse', '--verify', 'HEAD^{tree}').trim();
  const tree = head();
  const entries = git(
    'diff-tree',
    '--relative',
    '--no-commit-id',
    '--no-renames',
    '--no-abbrev',
    '--raw',
    '-r',
    '-z',
    base,
    tree,
    '--',
    '.',
  ).split('\0');
  const paths = new Map();
  for (let i = 0; i < entries.length - 1; i += 2) {
    const path = entries[i + 1];
    if (path === record) continue;
    const row = /^:\d{6} (\d{6}) [0-9a-f]+ ([0-9a-f]+) [ADMT]$/.exec(
      entries[i],
    );
    if (!path || !row || paths.has(path)) throw new Error('Invalid Git range');
    paths.set(path, { raw: entries[i], mode: row[1], oid: row[2] });
  }
  if (!paths.size) throw new Error('No committed change outside the record');

  // Compare the index separately: a staged edit can be undone only in the
  // working tree. Reject sparse and assume-unchanged entries on this slice.
  const indexed = new Set();
  for (const entry of git('ls-files', '--stage', '-v', '-z', '--', '.').split(
    '\0',
  )) {
    if (!entry) continue;
    const tab = entry.indexOf('\t');
    const path = entry.slice(tab + 1);
    const expected = paths.get(path);
    if (!expected) continue;
    if (entry.slice(0, tab) !== `H ${expected.mode} ${expected.oid} 0`)
      throw new Error('Changed index entry');
    indexed.add(path);
  }
  const dirty = new Set(
    git(
      'diff',
      '--relative',
      '--no-ext-diff',
      '--no-textconv',
      '--no-renames',
      '--ignore-submodules=none',
      '--name-only',
      '-z',
      '--',
      '.',
    ).split('\0'),
  );
  const hash = createHash('sha256').update(`thoth-range-v1\0${base}\0`);
  const directories = new Map();
  for (const path of [...paths.keys()].sort()) {
    const { raw, mode } = paths.get(path);
    if (mode === '000000') {
      if (restoredFile(root, path, directories))
        throw new Error('Deleted path restored');
    } else if (!indexed.has(path) || dirty.has(path)) {
      throw new Error('Reviewed path changed');
    }
    hash.update(raw).update('\0').update(path).update('\0');
  }
  if (tree !== head()) throw new Error('HEAD changed during verification');
  return hash.digest('hex');
}
