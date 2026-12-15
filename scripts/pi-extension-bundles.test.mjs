import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import '../pi-packages/pi-subagents/test/packed-process-host.mjs';

const workspace = fileURLToPath(new URL('..', import.meta.url));
const packages = {
  'pi-subagents': {
    tool: 'subagent_run',
    assets: [
      'dist/process-host.mjs',
      'dist/posix-supervisor.mjs',
      'dist/launcher.cs',
      'dist/launcher.ps1',
    ],
  },
  'pi-todo': { tool: 'todo', command: 'todos' },
  'pi-questions-user': {
    tool: 'ask_user_question',
    assets: ['CHANGELOG.md'],
  },
  'pi-background-tasks': {
    command: 'bg',
    assets: ['dist/windows-job-helper.ps1', 'dist/windows-job-helper.cs'],
  },
  'pi-antigravity-bridge': {
    tool: 'antigravity',
    command: 'agy',
    assets: ['dist/launcher.cs', 'dist/launcher.ps1'],
  },
  'pi-junie-bridge': {
    provider: 'junie',
    command: 'junie',
    assets: [
      'dist/launcher.cs',
      'dist/launcher.ps1',
      'README.md',
      'CHANGELOG.md',
    ],
  },
  'pi-askcodex': {
    tool: 'codex__ask',
    assets: ['dist/launcher.cs', 'dist/launcher.ps1'],
  },
  'pi-contained-shell': {
    tools: process.platform === 'win32' ? ['bash', 'powershell'] : [],
    noop: process.platform !== 'win32',
    assets: ['dist/launcher.cs', 'dist/launcher.ps1', 'CHANGELOG.md'],
  },
  'pi-claude-bridge': {
    provider: 'claude-bridge',
    assets: ['CHANGELOG.md'],
  },
  'pi-openai-fast': { event: 'before_provider_request' },
  'pi-image-gen': {
    command: 'image-gen',
    tools: ['image_generate', 'sprite_generate'], // Registered at load (renderers); activation follows settings on session_start.
    event: 'session_start',
    assets: [
      'dist/mcp-cli.mjs',
      'LICENSE',
      'NOTICE',
      'THIRD_PARTY_NOTICES.md',
      'BUNDLED_DEPENDENCY_LICENSES.txt',
      'UPSTREAM-CHANGELOG.md',
      'CHANGELOG.md',
      'skills/image-gen/SKILL.md',
      'skills/sprite-gen/SKILL.md',
    ],
  },
  'pi-thoth-theme': { event: 'session_start' },
  'pi-sidebar': { command: 'sidebar', event: 'session_start' },
  'pi-sticky-prompt': {
    event: 'session_start',
    assets: ['LICENSE', 'README.md', 'CHANGELOG.md'],
  },
};
const hostPackages = ['pi-coding-agent', 'pi-agent-core', 'pi-ai', 'pi-tui'];

function copyPackedPackage(name, install, { archive = false } = {}) {
  const source = join(workspace, 'pi-packages', name);
  const args = ['pack', '--json', '--ignore-scripts', '--offline'];
  if (!archive) args.push('--dry-run');
  else mkdirSync(install, { recursive: true });
  const listing = JSON.parse(
    execFileSync(
      process.platform === 'win32' ? 'cmd.exe' : 'npm',
      process.platform === 'win32'
        ? ['/d', '/s', '/c', `npm ${args.join(' ')}`]
        : args,
      {
        cwd: source,
        ...(archive && {
          env: { ...process.env, npm_config_pack_destination: install },
        }),
        encoding: 'utf8',
        timeout: 10_000,
        stdio: 'pipe',
      },
    ),
  );
  // npm returns an array; the pnpm-provided npm shim returns a keyed object.
  const packed = Object.values(listing);
  assert.equal(packed.length, 1);
  const files = packed[0].files.map(({ path }) => path);
  const manifest = JSON.parse(
    readFileSync(join(source, 'package.json'), 'utf8'),
  );
  assert.deepEqual(manifest.pi.extensions, ['./dist/index.ts'], name);
  assert.deepEqual(
    files.filter((path) => path.endsWith('.ts')),
    ['dist/index.ts'],
    `${name}: publish exactly the generated TypeScript-suffixed bundle`,
  );
  for (const asset of packages[name].assets ?? []) {
    assert.ok(files.includes(asset), `${name}: missing packed asset ${asset}`);
  }

  const destination = join(install, 'node_modules', manifest.name);
  if (archive) {
    mkdirSync(destination, { recursive: true });
    // Feed the archive over stdin: GNU tar interprets Windows drive letters
    // in -f arguments as remote archive addresses.
    execFileSync('tar', ['-xzf', '-', '--strip-components=1'], {
      cwd: destination,
      input: readFileSync(join(install, packed[0].filename)),
      timeout: 10_000,
      stdio: 'pipe',
    });
  } else {
    for (const file of files) {
      const target = join(destination, file);
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(join(source, file), target);
    }
  }
  // Supply only declared runtime exceptions from the frozen workspace install.
  // Inlined dependencies and host SDK peers are deliberately not installed.
  for (const dependency of Object.keys(manifest.dependencies ?? {})) {
    assert.ok(!dependency.startsWith('@earendil-works/'), dependency);
    const target = join(destination, 'node_modules', dependency);
    mkdirSync(dirname(target), { recursive: true });
    symlinkSync(
      realpathSync(join(source, 'node_modules', dependency)),
      target,
      process.platform === 'win32' ? 'junction' : 'dir',
    );
  }
  return destination;
}

function assertNoStandaloneHostSdk(packageRoot) {
  // Node initializes CommonJS lookup paths at startup. Strip NODE_PATH for
  // this probe without changing the environment or hooks used to load Pi.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => key.toUpperCase() !== 'NODE_PATH',
    ),
  );
  execFileSync(
    process.execPath,
    [
      '--input-type=commonjs',
      '--eval',
      `
        const assert = require('node:assert/strict');
        const { createRequire } = require('node:module');
        const [entry, ...hosts] = process.argv.slice(1);
        const resolve = createRequire(entry).resolve;
        for (const host of hosts) {
          const specifier = '@earendil-works/' + host;
          assert.throws(() => resolve(specifier), { code: 'MODULE_NOT_FOUND' }, specifier);
        }
      `,
      join(packageRoot, 'dist/index.ts'),
      ...hostPackages,
    ],
    { env, timeout: 10_000, stdio: 'pipe' },
  );
}

async function loadPackage(
  packageRoot,
  cwd,
  agentDir,
  discoverAndLoadExtensions,
) {
  const manifest = JSON.parse(
    readFileSync(join(packageRoot, 'package.json'), 'utf8'),
  );
  // Pi discovery can silently omit nonexistent manifest entries. Do not let
  // that turn a broken published package into a passing zero-extension smoke.
  for (const entry of manifest.pi.extensions) {
    assert.ok(
      existsSync(resolve(packageRoot, entry)),
      `${manifest.name}: missing bundle ${entry}`,
    );
  }
  const result = await discoverAndLoadExtensions([packageRoot], cwd, agentDir);
  try {
    assert.deepEqual(result.errors, [], manifest.name);
    assert.deepEqual(result.warnings, [], manifest.name);
    assert.equal(result.extensions.length, 1, manifest.name);
    assert.equal(
      result.extensions[0].resolvedPath,
      resolve(packageRoot, 'dist/index.ts'),
      manifest.name,
    );
    return result;
  } catch (error) {
    result.runtime.invalidate();
    throw error;
  }
}

test(
  'packed image MCP starts without Pi aliases and lists generation tools',
  { timeout: 45_000 },
  async () => {
    const temporary = mkdtempSync(join(tmpdir(), 'thoth-image-mcp-'));
    try {
      const cwd = join(temporary, 'project');
      const agentDir = join(temporary, 'agent');
      mkdirSync(join(cwd, '.pi'), { recursive: true });
      mkdirSync(agentDir);
      // The standalone server must ignore this untrusted project file.
      writeFileSync(
        join(cwd, '.pi', 'settings.json'),
        JSON.stringify({ 'pi-image-gen': { enabled: false } }),
      );
      const installed = copyPackedPackage(
        'pi-image-gen',
        join(temporary, 'install'),
        { archive: true },
      );
      assertNoStandaloneHostSdk(installed);
      const manifest = JSON.parse(
        readFileSync(join(installed, 'package.json'), 'utf8'),
      );
      const entry = resolve(installed, manifest.bin['pi-image-gen-mcp']);
      assert.ok(
        readFileSync(entry, 'utf8').startsWith('#!/usr/bin/env node\n'),
      );

      const env = Object.fromEntries(
        Object.entries(process.env).filter(
          ([key]) =>
            ![
              'NODE_OPTIONS',
              'NODE_PATH',
              'HOME',
              'USERPROFILE',
              'PI_CODING_AGENT_DIR',
            ].includes(key.toUpperCase()),
        ),
      );
      Object.assign(env, {
        HOME: temporary,
        USERPROFILE: temporary,
        PI_CODING_AGENT_DIR: agentDir,
      });
      for (const enabled of [false, true]) {
        writeFileSync(
          join(agentDir, 'settings.json'),
          JSON.stringify({ 'pi-image-gen': { spriteGeneration: { enabled } } }),
        );
        const child = spawn(process.execPath, [entry], {
          cwd,
          env,
          timeout: 10_000,
          killSignal: 'SIGKILL',
        });
        let stderr = '';
        child.stderr.setEncoding('utf8').on('data', (chunk) => {
          stderr += chunk;
        });
        child.on('error', (error) => {
          stderr += error.message;
        });
        // Surface early child exit via the reader rather than an unhandled EPIPE.
        child.stdin.on('error', (error) => {
          stderr += error.message;
        });
        const closed = new Promise((resolve) => child.once('close', resolve));
        const reader = createInterface({ input: child.stdout });
        const lines = reader[Symbol.asyncIterator]();
        const send = (message) =>
          child.stdin.write(
            `${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`,
          );
        const receive = async (id) => {
          const line = await lines.next();
          assert.ok(!line.done, `MCP exited without reply ${id}: ${stderr}`);
          const response = JSON.parse(line.value);
          assert.equal(response.id, id);
          assert.ok(response.result, line.value);
          return response.result;
        };
        try {
          send({
            id: 1,
            method: 'initialize',
            params: {
              protocolVersion: '2025-11-25',
              capabilities: {},
              clientInfo: { name: 'bundle-test', version: '1.0.0' },
            },
          });
          assert.deepEqual((await receive(1)).serverInfo, {
            name: 'pi-image-gen',
            version: manifest.version,
          });
          send({ method: 'notifications/initialized' });
          send({ id: 2, method: 'tools/list' });
          assert.deepEqual(
            (await receive(2)).tools.map(({ name }) => name),
            enabled
              ? ['image_generate', 'sprite_generate']
              : ['image_generate'],
          );
          child.stdin.end();
          assert.equal(await closed, 0, stderr);
        } finally {
          reader.close();
          if (child.exitCode === null && child.signalCode === null)
            child.kill('SIGKILL');
          await closed;
        }
      }
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  },
);

test(
  'published Pi bundles load offline using only the workspace host SDK',
  { timeout: 110_000 },
  async (t) => {
    const temporary = mkdtempSync(join(tmpdir(), 'thoth-pi-bundles-'));
    const install = join(temporary, 'install');
    const agentDir = join(temporary, 'agent');
    const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
    const previousCwd = process.cwd();
    let hooks;
    try {
      mkdirSync(install);
      mkdirSync(agentDir);
      // Junie discovers models on first load without a cache. Keep this smoke
      // test offline: registration must not launch an operator's installed CLI.
      mkdirSync(join(agentDir, 'junie-bridge'));
      writeFileSync(
        join(agentDir, 'junie-bridge/models.json'),
        JSON.stringify({
          version: 4,
          refreshedAt: '2026-11-12T00:00:00.000Z',
          models: [{ id: 'mix.auto', value: 'mix.auto', name: 'Auto' }],
          efforts: ['low', 'medium', 'high'],
        }),
      );
      process.env.PI_CODING_AGENT_DIR = agentDir;
      process.chdir(install);
      const { discoverAndLoadExtensions, getAgentDir } = await import(
        '@earendil-works/pi-coding-agent'
      );
      const { Text } = await import('@earendil-works/pi-tui');
      const sdkRoot = resolve(
        dirname(
          fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent')),
        ),
        '..',
      );
      const hostRoots = hostPackages.map((name) =>
        realpathSync(join(sdkRoot, '..', name)),
      );
      const observedHostModules = new Set();
      hooks = registerHooks({
        resolve(specifier, context, nextResolve) {
          const result = nextResolve(specifier, context);
          if (
            result.url.startsWith('file:') &&
            result.url.includes('/@earendil-works/')
          ) {
            const modulePath = realpathSync(fileURLToPath(result.url));
            assert.ok(
              hostRoots.some((root) => modulePath.startsWith(`${root}${sep}`)),
              `Duplicate/non-host SDK module: ${result.url}`,
            );
            observedHostModules.add(result.url);
          }
          return result;
        },
      });

      for (const [name, expected] of Object.entries(packages)) {
        await t.test(
          `${name}: packed bundle activates without sibling SDK copies`,
          async () => {
            const installed = copyPackedPackage(name, install);
            if (name === 'pi-sticky-prompt') {
              const license = readFileSync(join(installed, 'LICENSE'), 'utf8');
              assert.match(
                license,
                /Copyright \(c\) 2026 Prompt Jump contributors/,
              );
              assert.match(
                license,
                /Permission is hereby granted, free of charge/,
              );
            }
            assert.ok(
              !existsSync(join(install, 'node_modules/@earendil-works')),
            );
            assertNoStandaloneHostSdk(installed);
            observedHostModules.clear();
            const result = await loadPackage(
              installed,
              install,
              agentDir,
              discoverAndLoadExtensions,
            );
            try {
              const extension = result.extensions[0];
              if (expected.noop) {
                for (const registrations of [
                  extension.tools,
                  extension.commands,
                  extension.handlers,
                  extension.flags,
                  extension.shortcuts,
                  extension.messageRenderers,
                ]) {
                  assert.equal(registrations.size, 0, name);
                }
                assert.equal(
                  result.runtime.pendingProviderRegistrations.length,
                  0,
                  name,
                );
              } else {
                assert.ok(
                  observedHostModules.size > 0,
                  `${name}: host SDK module resolution was observed`,
                );
              }
              if (expected.tool)
                assert.ok(extension.tools.has(expected.tool), name);
              if (expected.tools)
                assert.deepEqual(
                  [...extension.tools.keys()],
                  expected.tools,
                  name,
                );
              if (expected.command)
                assert.ok(extension.commands.has(expected.command), name);
              if (expected.event)
                assert.ok(extension.handlers.has(expected.event), name);
              if (expected.provider) {
                assert.ok(
                  result.runtime.pendingProviderRegistrations.some(
                    ({ name }) => name === expected.provider,
                  ),
                  name,
                );
              }
            } finally {
              result.runtime.invalidate();
            }
          },
        );
      }

      await t.test(
        'theme renderers still apply to contained shell tool names',
        async () => {
          const theme = await loadPackage(
            join(install, 'node_modules/@thoth-agents/pi-thoth-theme'),
            install,
            agentDir,
            discoverAndLoadExtensions,
          );
          try {
            const resolvers = theme.extensions[0].toolRenderers ?? [];
            assert.ok(resolvers.length > 0);
            for (const name of ['bash', 'powershell']) {
              const renderers = resolvers[0](name, () => undefined);
              assert.equal(typeof renderers?.renderCall, 'function', name);
              assert.equal(typeof renderers?.renderResult, 'function', name);
            }
          } finally {
            theme.runtime.invalidate();
          }
        },
      );

      await t.test(
        'Pi aliases preserve host export identity from the isolated install',
        async () => {
          const key = Symbol.for('thoth-pi-bundles.test.host');
          globalThis[key] = { Text, getAgentDir };
          const probe = join(install, 'host-identity.ts');
          writeFileSync(
            probe,
            `
import { Text } from '@earendil-works/pi-tui';
import { getAgentDir } from '@earendil-works/pi-coding-agent';
export default function (pi) {
  const host = globalThis[Symbol.for('thoth-pi-bundles.test.host')];
  pi.registerFlag('host-sdk-identity', {
    type: 'boolean', default: Text === host.Text && getAgentDir === host.getAgentDir,
  });
}
`,
          );
          let result;
          try {
            result = await discoverAndLoadExtensions(
              [probe],
              install,
              agentDir,
            );
            assert.deepEqual(result.errors, []);
            assert.deepEqual(result.warnings, []);
            assert.equal(result.extensions.length, 1);
            assert.equal(
              result.runtime.flagValues.get('host-sdk-identity'),
              true,
            );
            assert.ok(
              observedHostModules.size > 0,
              'SDK module resolution was observed',
            );
          } finally {
            result?.runtime.invalidate();
            delete globalThis[key];
          }
        },
      );

      await t.test(
        'a manifest referencing a missing bundle is rejected',
        async () => {
          const broken = join(
            install,
            'node_modules/@thoth-agents/missing-bundle',
          );
          mkdirSync(broken, { recursive: true });
          writeFileSync(
            join(broken, 'package.json'),
            JSON.stringify({
              name: '@thoth-agents/missing-bundle',
              pi: { extensions: ['./dist/missing.ts'] },
            }),
          );
          await assert.rejects(
            loadPackage(broken, install, agentDir, discoverAndLoadExtensions),
            /missing bundle .\/dist\/missing\.ts/,
          );
        },
      );
    } finally {
      hooks?.deregister();
      process.chdir(previousCwd);
      if (previousAgentDir === undefined)
        delete process.env.PI_CODING_AGENT_DIR;
      else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
      rmSync(temporary, { recursive: true, force: true });
    }
  },
);
