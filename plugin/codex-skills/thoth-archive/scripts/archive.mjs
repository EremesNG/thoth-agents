#!/usr/bin/env node
import { createHash } from 'node:crypto';
import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  parseCanonicalSpec,
  preflightRequirementDeltas,
} from '../../thoth-sdd/scripts/durable-deltas.mjs';
import {
  assertNoSymlinkAncestors,
  parseStandaloneReviewMode,
  resolveSddChangeLocation,
  validate,
} from '../../thoth-sdd/scripts/validate.mjs';

function localPath(root, path) {
  const absolute = resolve(root, path);
  const rel = relative(root, absolute);
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel))
    throw new Error(`Path escapes project: ${path}`);
  assertNoSymlinkAncestors(absolute);
  return absolute;
}

function bytes(path) {
  if (!existsSync(path)) return null;
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink())
    throw new Error(`Expected regular file: ${path}`);
  return readFileSync(path);
}

function sha(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function assertReviewedBaselines(root, updates, baselines) {
  const reviewed = new Map(
    baselines.map((baseline) => [baseline.path, baseline]),
  );
  for (const update of updates) {
    const path = relative(root, update.path).replaceAll('\\', '/');
    const baseline = reviewed.get(path);
    if (!baseline)
      throw new Error(`Missing reviewed canonical baseline: ${path}`);
    if (
      (baseline.state === 'absent' && update.before !== null) ||
      (baseline.state === 'present' &&
        (update.before === null || sha(update.before) !== baseline.sha256))
    )
      throw new Error(`Canonical plan differs from reviewed baseline: ${path}`);
  }
  if (reviewed.size !== updates.length)
    throw new Error(
      'Reviewed canonical baseline coverage does not match updates',
    );
}

function render(delta) {
  const [given, when, then] = delta.scenario;
  return `### Requirement: ${delta.title}\n\n${delta.statement}\n\n#### Scenario: ${delta.title}\n\n- **GIVEN** ${given}\n- **WHEN** ${when}\n- **THEN** ${then}`;
}

function planUpdates(root, deltas) {
  const groups = new Map();
  for (const delta of deltas)
    groups.set(delta.capability, [
      ...(groups.get(delta.capability) ?? []),
      delta,
    ]);
  return [...groups].map(([capability, changes]) => {
    const path = localPath(root, `.thoth/specs/${capability}/spec.md`);
    const before = bytes(path);
    const title = capability
      .split('-')
      .map((part) => part[0].toUpperCase() + part.slice(1))
      .join(' ');
    const canonical = parseCanonicalSpec(
      before?.toString('utf8') ??
        `# ${title} Specification\n\n## Purpose\n\nDurable behavior for ${capability}.\n\n## Requirements\n`,
    );
    const checked = preflightRequirementDeltas({
      capability,
      present: before !== null,
      requirements: canonical.requirements,
      deltas: changes,
    });
    if (checked.errors.length)
      throw new Error(
        `${checked.errors[0].code}: ${checked.errors[0].message}`,
      );
    for (const delta of changes) {
      if (delta.operation === 'ADDED' || delta.operation === 'MODIFIED')
        canonical.requirements.set(delta.title, render(delta));
      else if (delta.operation === 'REMOVED')
        canonical.requirements.delete(delta.title);
      else if (delta.operation === 'RENAMED') {
        canonical.requirements = new Map(
          [...canonical.requirements].map(([name, block]) =>
            name === delta.previousTitle
              ? [delta.title, render(delta)]
              : [name, block],
          ),
        );
      }
    }
    const requirements = [...canonical.requirements.values()];
    const after = Buffer.from(
      `${canonical.prefix}${requirements.length ? `\n\n${requirements.join('\n\n')}` : ''}\n`,
    );
    return { path, before, after, capability };
  });
}

function existsNoFollow(path) {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return false;
    throw error;
  }
}

function sameVersion(first, second, moved = false) {
  return (
    first.dev === second.dev &&
    first.ino === second.ino &&
    (moved || first.ctimeNs === second.ctimeNs) &&
    first.mtimeNs === second.mtimeNs &&
    first.size === second.size
  );
}

function recordSnapshot(root, path) {
  const file = localPath(root, path);
  const stat = lstatSync(file, { bigint: true });
  if (!stat.isFile()) throw new Error(`Expected regular file: ${file}`);
  const content = readFileSync(file);
  if (!sameVersion(stat, lstatSync(localPath(root, file), { bigint: true })))
    throw new Error('Concurrent archive edit preserved');
  return { stat, content };
}

function validateArchive(recordPath, reviewMode) {
  const result = validate({
    change: recordPath,
    through: 'archive',
    reviewMode,
  });
  if (!result.valid)
    throw new Error(
      `Archive rejected: ${result.errors.map((error) => error.code).join(', ')}`,
    );
  return result;
}

export function archiveChange({ change, date, projectRoot, reviewMode }) {
  if (reviewMode !== undefined) parseStandaloneReviewMode(reviewMode);
  const input = projectRoot ? resolve(projectRoot, change) : resolve(change);
  const {
    id,
    recordPath,
    projectRoot: root,
    archived,
    legacy,
  } = resolveSddChangeLocation(input);
  if (archived) throw new Error('Only an active change can be archived');
  if (projectRoot && resolve(projectRoot) !== root)
    throw new Error('Project root does not match the change root');
  if (legacy)
    throw new Error(
      'Legacy active records must be converted to the flat layout and verified there before archiving',
    );
  const instant = new Date(`${date}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    Number.isNaN(instant.valueOf()) ||
    instant.toISOString().slice(0, 10) !== date
  )
    throw new Error('Date must be a real ISO date');
  const legacyTarget = join(root, '.thoth/changes/archive', `${date}-${id}`);
  const target = `${legacyTarget}.md`;
  const assertAbsent = (path) => {
    if (existsNoFollow(localPath(root, path)))
      throw new Error('Archive destination already exists');
  };
  assertAbsent(target);
  assertAbsent(legacyTarget);
  if (
    readdirSync(join(root, '.thoth')).some((name) =>
      name.startsWith('.archive-'),
    )
  )
    throw new Error('An unfinished archive transaction requires inspection');
  const transaction = localPath(root, '.thoth/.archive-transaction');
  mkdirSync(transaction); // Exclusive archive lock; outside editors may still write.
  const applied = [];
  const created = [];
  const stagedRecord = join(transaction, 'archive-record.md');
  const capturedRecord = join(transaction, 'active-record.md');
  let updates = [];
  let snapshot;
  let stagedSnapshot;
  let targetLinked = false;
  let recordCaptured = false;
  const assertRecord = (path, expected, moved = false) => {
    const current = recordSnapshot(root, path);
    if (
      !sameVersion(expected.stat, current.stat, moved) ||
      !current.content.equals(expected.content)
    )
      throw new Error('Concurrent archive edit preserved');
  };
  const assertActiveRecord = () => assertRecord(recordPath, snapshot);
  const parents = (path) => {
    if (existsNoFollow(path)) {
      const stat = lstatSync(path);
      if (!stat.isDirectory() || stat.isSymbolicLink())
        throw new Error(`Expected directory: ${path}`);
      return;
    }
    parents(dirname(path));
    assertActiveRecord();
    mkdirSync(path);
    created.push(path);
    assertActiveRecord();
  };
  try {
    snapshot = recordSnapshot(root, recordPath);
    // The validator reads by path; only accept its result while that path still
    // matches the pinned bytes and file version.
    const result = validateArchive(recordPath, reviewMode);
    assertActiveRecord();
    updates = planUpdates(root, result.deltas);
    assertReviewedBaselines(root, updates, result.specBaselines ?? []);
    for (const path of [
      dirname(target),
      ...updates.map((item) => dirname(item.path)),
    ]) {
      let cursor = path;
      while (!existsNoFollow(cursor)) cursor = dirname(cursor);
      const stat = lstatSync(cursor);
      if (!stat.isDirectory() || stat.isSymbolicLink())
        throw new Error(`Expected directory: ${cursor}`);
    }
    assertActiveRecord();
    // A filesystem recovery journal, not a workflow report or agent state mirror.
    writeFileSync(
      join(transaction, 'recovery.json'),
      JSON.stringify({
        changeId: id,
        changeRoot: recordPath,
        recordPath,
        target,
        capturedRecord,
        originals: updates.map(({ path, before, after }) => ({
          path: relative(root, path),
          before: before?.toString('base64') ?? null,
          after: after.toString('base64'),
        })),
      }),
      { flag: 'wx' },
    );
    assertActiveRecord();
    // Refresh reviewed source checks without accepting a different record version.
    validateArchive(recordPath, reviewMode);
    assertActiveRecord();
    const reviewed = new Map(
      (result.specBaselines ?? []).map((baseline) => [baseline.path, baseline]),
    );
    for (const [index, update] of updates.entries()) {
      localPath(root, update.path);
      parents(dirname(update.path));
      const path = relative(root, update.path).replaceAll('\\', '/');
      const baseline = reviewed.get(path);
      const actual = bytes(update.path);
      if (
        !baseline ||
        (baseline.state === 'absent' && actual !== null) ||
        (baseline.state === 'present' &&
          (actual === null || sha(actual) !== baseline.sha256))
      )
        throw new Error(`Reviewed canonical baseline changed: ${path}`);
      const item = {
        ...update,
        backup: join(transaction, `original-${index}`),
        installed: false,
        captured: false,
      };
      applied.push(item);
      if (update.before !== null) {
        assertActiveRecord();
        renameSync(update.path, item.backup);
        item.captured = true;
        assertActiveRecord();
        if (!readFileSync(item.backup).equals(update.before))
          throw new Error(
            'Durable baseline changed during archive; displaced original preserved',
          );
      }
      const staged = join(transaction, `next-${index}`);
      writeFileSync(staged, update.after, { flag: 'wx' });
      assertActiveRecord();
      linkSync(staged, localPath(root, update.path));
      item.installed = true;
      assertActiveRecord();
      if (
        process.env.THOTH_ARCHIVE_TEST_FAULT ===
          'after-first-canonical-write' &&
        index === 0
      )
        throw new Error('Injected archive fault');
    }
    for (const item of applied) {
      if (
        !bytes(item.path)?.equals(item.after) ||
        (item.captured && !readFileSync(item.backup).equals(item.before))
      )
        throw new Error(
          'Concurrent durable edit detected; transaction retained',
        );
    }
    parents(localPath(root, dirname(target)));
    writeFileSync(stagedRecord, snapshot.content, { flag: 'wx' });
    stagedSnapshot = {
      stat: lstatSync(stagedRecord, { bigint: true }),
      content: snapshot.content,
    };
    assertAbsent(legacyTarget);
    assertAbsent(target);
    assertActiveRecord();
    // Install the pinned bytes, not a link to an inode that an editor can change.
    linkSync(stagedRecord, target);
    targetLinked = true;
    assertActiveRecord();
    if (process.env.THOTH_ARCHIVE_TEST_FAULT === 'after-archive-link')
      throw new Error('Injected archive fault');
    assertAbsent(legacyTarget);
    assertActiveRecord();
    // Capture instead of unlinking: if an edit wins the race with this move,
    // the displaced file is still available for rollback.
    renameSync(recordPath, capturedRecord);
    recordCaptured = true;
    // Linking/renaming can change ctime but must preserve identity and content.
    assertRecord(target, stagedSnapshot, true);
    assertRecord(capturedRecord, snapshot, true);
    if (existsNoFollow(recordPath))
      throw new Error('Concurrent archive edit preserved');
  } catch (error) {
    const recoveryErrors = [];
    if (recordCaptured) {
      try {
        linkSync(localPath(root, capturedRecord), localPath(root, recordPath));
      } catch (recovery) {
        recoveryErrors.push(recovery.message);
      }
    }
    if (targetLinked) {
      try {
        assertRecord(target, stagedSnapshot, true);
        unlinkSync(target);
      } catch (recovery) {
        recoveryErrors.push(recovery.message);
      }
    }
    for (const [index, item] of [...applied].reverse().entries()) {
      try {
        localPath(root, item.path);
        if (item.installed) {
          const displaced = join(transaction, `rollback-${index}`);
          renameSync(item.path, displaced);
          if (!readFileSync(displaced).equals(item.after)) {
            linkSync(displaced, item.path);
            throw new Error(`Concurrent edit preserved: ${item.path}`);
          }
        }
        if (item.captured) linkSync(item.backup, item.path);
      } catch (recovery) {
        recoveryErrors.push(recovery.message);
      }
    }
    for (const path of created.reverse())
      try {
        rmdirSync(localPath(root, path));
      } catch (recovery) {
        if (recovery.code !== 'ENOTEMPTY')
          recoveryErrors.push(recovery.message);
      }
    if (!recoveryErrors.length) rmSync(transaction, { recursive: true });
    throw new Error(
      `${error.message}${recoveryErrors.length ? `; recovery retained at ${transaction}: ${recoveryErrors.join('; ')}` : ''}`,
    );
  }
  const warnings = [];
  try {
    rmSync(transaction, { recursive: true });
  } catch {
    warnings.push(`Inspect retained transaction: ${transaction}`);
  }
  return {
    status: 'archived',
    changeId: id,
    archivePath: target,
    recordPath: target,
    archive: target,
    originalChangeRoot: recordPath,
    updated: updates.map((item) =>
      relative(root, item.path).replaceAll('\\', '/'),
    ),
    specsUpdated: updates.map((item) => item.capability),
    warnings,
  };
}

export function archiveWork({
  projectRoot,
  recordPath,
  changeRoot,
  date,
  reviewMode,
}) {
  return archiveChange({
    change: recordPath ?? changeRoot,
    date,
    projectRoot,
    reviewMode,
  });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    const options = {};
    for (let i = 2; i < process.argv.length; i++) {
      if (process.argv[i] === '--json') options.json = true;
      else if (process.argv[i] === '--review-mode')
        options.reviewMode = parseStandaloneReviewMode(
          process.argv[++i],
          options.reviewMode,
        );
      else if (['--project', '--change', '--date'].includes(process.argv[i])) {
        const key = process.argv[i].slice(2);
        options[key === 'project' ? 'projectRoot' : key] = process.argv[++i];
      } else throw new Error(`Unknown argument: ${process.argv[i]}`);
    }
    if (!options.change || !options.date)
      throw new Error('--change and --date are required');
    const result = archiveChange(options);
    process.stdout.write(
      `${options.json ? JSON.stringify(result) : result.recordPath}\n`,
    );
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
