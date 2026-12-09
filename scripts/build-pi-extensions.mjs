#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { appendFile, copyFile, mkdir, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));
const packages = {
  'pi-subagents': {
    entry: 'index.ts',
    nodeEntries: {
      'process-host': 'src/process-host/entry.ts',
      'posix-supervisor': 'src/process-host/posix-supervisor.ts',
    },
    assets: [
      '../pi-core/src/windows-job/launcher.cs',
      '../pi-core/src/windows-job/launcher.ps1',
    ],
  },
  'pi-todo': { entry: 'index.ts' },
  'pi-questions-user': { entry: 'src/index.ts' },
  'pi-background-tasks': {
    entry: 'src/index.ts',
    assets: ['src/windows-job-helper.ps1', 'src/windows-job-helper.cs'],
  },
  'pi-antigravity-bridge': {
    entry: 'extensions/index.ts',
    assets: [
      '../pi-core/src/windows-job/launcher.cs',
      '../pi-core/src/windows-job/launcher.ps1',
    ],
  },
  'pi-junie-bridge': {
    entry: 'extensions/index.ts',
    assets: [
      '../pi-core/src/windows-job/launcher.cs',
      '../pi-core/src/windows-job/launcher.ps1',
    ],
  },
  'pi-askcodex': {
    entry: 'src/index.ts',
    assets: [
      '../pi-core/src/windows-job/launcher.cs',
      '../pi-core/src/windows-job/launcher.ps1',
    ],
  },
  'pi-contained-shell': {
    entry: 'src/index.ts',
    assets: [
      '../pi-core/src/windows-job/launcher.cs',
      '../pi-core/src/windows-job/launcher.ps1',
    ],
  },
  'pi-claude-bridge': {
    entry: 'src/index.ts',
    // The SDK locates its native executable relative to its own module.
    external: ['@anthropic-ai/claude-agent-sdk'],
  },
  'pi-openai-fast': { entry: 'src/index.ts' },
  'pi-thoth-theme': { entry: 'src/index.ts' },
  'pi-sidebar': { entry: 'src/index.ts' },
};

const requested = process.argv.slice(2);
const selected = requested.length ? requested : Object.keys(packages);
for (const name of selected) {
  if (!Object.hasOwn(packages, name)) {
    throw new Error(`Unknown Pi extension package: ${name}`);
  }
}

for (const name of selected) {
  const config = packages[name];
  const packageRoot = join(root, 'pi-packages', name);
  const dist = join(packageRoot, 'dist');
  await rm(dist, { recursive: true, force: true });
  await mkdir(dist, { recursive: true });
  // Generate once, not per esbuild call: Pi can retain index.ts in memory
  // across a rebuild of the separately launched native host and helpers.
  const buildId = name === 'pi-subagents' ? randomUUID() : undefined;
  const buildStamp = buildId && `pi-subagents-build-id: ${buildId}`;
  const bundleOptions = {
    absWorkingDir: packageRoot,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    external: ['@earendil-works/*', 'typebox', ...(config.external ?? [])],
    ...(buildId && {
      define: { __PI_SUBAGENTS_BUILD_ID__: JSON.stringify(buildId) },
    }),
  };
  await build({
    ...bundleOptions,
    entryPoints: [config.entry],
    // Pi must transpile the bundle via jiti to apply its host SDK aliases.
    // A .js entry would use native imports and load duplicate SDK instances.
    outfile: join(dist, 'index.ts'),
    // This is generated JavaScript with a loader-required .ts suffix, not TS
    // source. Some package typechecks include every .ts file, including dist.
    banner: {
      js: buildStamp ? `// @ts-nocheck\n// ${buildStamp}` : '// @ts-nocheck',
    },
  });
  if (config.nodeEntries) {
    await build({
      ...bundleOptions,
      entryPoints: config.nodeEntries,
      outdir: dist,
      outExtension: { '.js': '.mjs' },
      // Load Pi dependencies only after the native host entry has installed
      // its resolver for external SDK imports.
      splitting: true,
      ...(buildStamp && { banner: { js: `// ${buildStamp}` } }),
    });
  }
  for (const asset of config.assets ?? []) {
    const file = join(dist, basename(asset));
    await copyFile(join(packageRoot, asset), file);
    if (buildStamp)
      await appendFile(
        file,
        `\n${asset.endsWith('.ps1') ? '#' : '//'} ${buildStamp}\n`,
      );
  }
  console.log(`Built ${name}/dist/index.ts`);
}
