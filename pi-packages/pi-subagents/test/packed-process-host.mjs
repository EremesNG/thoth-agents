import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const packageRoot = resolve(import.meta.dirname, '..');
const sdk = import.meta.resolve('@earendil-works/pi-coding-agent');
const cli = fileURLToPath(new URL('./bundle/cli.js', sdk));

function runNpm(args, cwd, env) {
  const windows = process.platform === 'win32';
  return execFileSync(
    windows ? 'cmd.exe' : 'npm',
    windows ? ['/d', '/s', '/c', 'npm', ...args] : args,
    { cwd, env, encoding: 'utf8', timeout: 20_000, stdio: 'pipe' },
  );
}

function installPack(temp) {
  const env = {
    ...process.env,
    npm_config_cache: join(temp, 'npm-cache'),
    npm_config_pack_destination: temp,
  };
  const listing = JSON.parse(
    runNpm(
      ['pack', '--json', '--offline', '--ignore-scripts'],
      packageRoot,
      env,
    ),
  );
  const [archive] = Object.values(listing);
  writeFileSync(join(temp, 'package.json'), '{"private":true}');
  runNpm(
    [
      'install',
      `./${archive.filename}`,
      '--offline',
      '--global=false',
      '--no-audit',
      '--no-fund',
      '--ignore-scripts',
      '--legacy-peer-deps',
    ],
    temp,
    env,
  );
  const moduleDir = join(temp, 'node_modules');
  const installed = join(moduleDir, '@thoth-agents/pi-subagents');
  for (const devOnly of ['@earendil-works', '@thoth-agents/pi-core', 'tsx'])
    assert.ok(
      !existsSync(join(moduleDir, devOnly)),
      `Unexpected neighboring package: ${devOnly}`,
    );
  assert.throws(
    () => createRequire(join(installed, 'package.json')).resolve('tsx'),
    { code: 'MODULE_NOT_FOUND' },
  );
  assert.equal(existsSync(join(installed, 'src')), false);
  return installed;
}

function assertBuildIdentity(dist) {
  const identity = (entry) => {
    const match = readFileSync(join(dist, entry), 'utf8').match(
      /^(?:\/\/|#) pi-subagents-build-id: ([a-f0-9-]+)\r?$/m,
    );
    assert.ok(match, `Missing build identity in ${join(dist, entry)}`);
    return match[1];
  };
  const parent = identity('index.ts');
  for (const entry of [
    'process-host.mjs',
    'posix-supervisor.mjs',
    'launcher.cs',
    'launcher.ps1',
  ])
    assert.equal(identity(entry), parent, `${entry} is from a different build`);

  const launch = (...args) =>
    spawnSync(
      process.execPath,
      [
        join(dist, 'process-host.mjs'),
        fileURLToPath(new URL('../', sdk)),
        ...args,
      ],
      { input: '', encoding: 'utf8', timeout: 15_000 },
    );
  const firstFrame = (host) => {
    const first = host.stdout.split(/\r?\n/, 1)[0];
    const prefix = 'pi-host-v1\t';
    assert.ok(first.startsWith(prefix), `Invalid first host frame: ${first}`);
    return JSON.parse(first.slice(prefix.length));
  };

  // Pre-handshake Pi invokes this exact legacy command and rejects readiness
  // on a v1 fatal line. An exit-only signal could race away the diagnostic.
  const legacy = launch();
  assert.equal(legacy.status, 1, `${legacy.error ?? ''}\n${legacy.stderr}`);
  const refusal = firstFrame(legacy);
  assert.equal(refusal.type, 'fatal');
  assert.match(refusal.error, /parent unreported.*restart Pi/);
  assert.equal(legacy.stdout.trim().split(/\r?\n/).length, 1);

  const host = launch(`--parent-build-id=${parent}`);
  assert.equal(host.status, 0, `${host.error ?? ''}\n${host.stderr}`);
  const ready = firstFrame(host);
  assert.equal(ready.type, 'ready');
  assert.equal(ready.buildId, parent);
}

function smoke(temp, extension, label) {
  // The PID probe below also exercises the runtime identity check, so a
  // matching artifact stamp alone cannot hide an unusable native host.
  assertBuildIdentity(dirname(extension));
  const cwd = join(temp, label, 'project');
  const agent = join(temp, label, 'agent');
  const fixture = join(agent, 'provider.ts');
  mkdirSync(cwd, { recursive: true });
  mkdirSync(join(agent, 'subagents'), { recursive: true });
  copyFileSync(
    new URL('./fixtures/packed-process-provider.ts', import.meta.url),
    fixture,
  );
  writeFileSync(
    join(agent, 'settings.json'),
    JSON.stringify({
      extensions: [fixture, extension],
      retry: { enabled: false },
    }),
  );
  writeFileSync(
    join(agent, 'subagents/worker.md'),
    '---\nname: worker\ndescription: Offline PID probe\nmodel: packed-process-fixture/fixture\ntools: [read]\n---\nReturn the fixture identity.',
  );
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !/^(?:PI_|NODE_OPTIONS$|NODE_PATH$)/i.test(key),
    ),
  );
  const run = spawnSync(
    process.execPath,
    [
      cli,
      '--mode',
      'json',
      '--no-session',
      '--no-mcp',
      '--no-builtin-tools',
      '--offline',
      '--model',
      'packed-process-fixture/fixture',
      'Delegate to the PID probe.',
    ],
    {
      cwd,
      env: {
        ...env,
        HOME: agent,
        USERPROFILE: agent,
        XDG_CONFIG_HOME: agent,
        XDG_CACHE_HOME: agent,
        XDG_DATA_HOME: agent,
        PI_CODING_AGENT_DIR: agent,
        PI_SUBAGENTS_HISTORY_HOME: join(agent, 'history'),
        PI_SUBAGENTS_HISTORY_DB_PATH: join(agent, 'history.sqlite'),
      },
      encoding: 'utf8',
      timeout: 30_000,
    },
  );
  assert.equal(
    run.status,
    0,
    `${run.error ?? ''}\n${run.stderr}\n${run.stdout}`,
  );
  assert.doesNotMatch(
    `${run.stdout}\n${run.stderr}`,
    /(?:fall(?:ing)? back to|inline fallback|running inline)/i,
  );
  const events = run.stdout
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line));
  const done = events.find(
    (event) =>
      event.type === 'tool_execution_end' && event.toolName === 'subagent_run',
  );
  assert.ok(
    done && !done.isError,
    JSON.stringify(done) ?? `Missing subagent tool result: ${run.stderr}`,
  );
  const result = done.result.details.results[0];
  assert.equal(result.status, 'completed', JSON.stringify(done.result));
  const child = JSON.parse(result.result);
  assert.ok(Number.isSafeInteger(child.pid) && child.pid > 0, result.result);
  assert.notEqual(child.pid, run.pid, `${label}: subagent ran in the parent`);
  assert.equal(
    realpathSync(child.entry),
    realpathSync(join(dirname(extension), 'process-host.mjs')),
  );
  assert.deepEqual(child.nodeArgs, [], 'Child must start without Node loaders');
  console.log(
    `${label}: child PID ${child.pid} != parent PID ${run.pid}, no inline fallback, host ${child.entry}`,
  );
}

test('packed and local Pi bundles run the subagent in a native child', (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'pi-subagents pack-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const installed = installPack(temp);
  smoke(temp, join(installed, 'dist/index.ts'), 'packed');
  smoke(temp, join(packageRoot, 'dist/index.ts'), 'local-dist');
});
