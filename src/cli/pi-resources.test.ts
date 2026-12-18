import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { loadSubagents } from '../../pi-packages/pi-subagents/src/config';
import { resolveEffectiveToolSelection } from '../../pi-packages/pi-subagents/src/tool-patterns';
import {
  readToolsConfig,
  saveProjectToolsConfig,
} from '../../pi-packages/pi-subagents/src/tools-panel/config';
import { piAdapter } from '../harness/adapters/pi';
import { mergePiSubagentsConfig } from './pi-install';
import { readPiModelConfig, savePiModelConfig } from './pi-model-config';
import {
  migratePiProjectTools,
  migratePiWorkerTools,
  PI_SPECIALIST_NAMES,
  syncPiSpecialists,
} from './pi-resources';

import { readPiToolConfig, savePiToolConfig } from './pi-tool-config';

const roots: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'thoth-pi-resources-'));
  roots.push(root);
  const packageRoot = join(root, 'package');
  const piRoot = join(root, 'home');
  mkdirSync(join(packageRoot, 'pi', 'agents'), { recursive: true });
  for (const name of PI_SPECIALIST_NAMES)
    writeFileSync(
      join(packageRoot, 'pi', 'agents', `${name}.md`),
      `---\nname: ${name}\nmanaged-by: thoth-agents\n---\n${name}\n`,
    );
  return { packageRoot, piRoot };
}

function librarianDefinition(fields = ''): string {
  return `---
name: thoth-librarian
managed-by: thoth-agents
${fields}---
Operator edit
`;
}

function writeDefinition(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

function shippedLibrarian(): string {
  return readFileSync(
    new URL('./fixtures/pi-v0.18-retired-librarian.md', import.meta.url),
    'utf8',
  );
}

const migrationMarker = 'thoth-librarian-tool-migrations';

function markerFor(content: string): string {
  const digest = createHash('sha256').update(content).digest('hex');
  return `${migrationMarker}: ["${digest}"]`;
}

const preMergeWorkerTools =
  'read, bash, grep, find, ls, mem_recall, mem_get, codemode';
const migratedPreMergeTools =
  'read, bash, grep, find, ls, thoth_mem__mem_recall, thoth_mem__mem_get, codemode';

describe('Pi specialist synchronization', () => {
  function seedRole(
    options: ReturnType<typeof fixture>,
    role: 'designer' | 'explorer' | 'librarian',
  ) {
    const target = join(options.piRoot, 'agents', `thoth-${role}.md`);
    const content =
      role === 'librarian'
        ? shippedLibrarian()
        : readFileSync(
            new URL(`./fixtures/pi-v0.21-retired-${role}.md`, import.meta.url),
            'utf8',
          );
    writeDefinition(target, content);
    return { target, content };
  }
  function shippedPair(options: ReturnType<typeof fixture>) {
    return [seedRole(options, 'designer'), seedRole(options, 'librarian')];
  }

  const workerText =
    '---\nname: thoth-worker\nmanaged-by: thoth-agents\nmodel: custom/model\ntools: read\ndisallowed_tools: blocked\n---\nthoth-worker\n';
  function seedWorker(options: ReturnType<typeof fixture>) {
    const worker = join(options.piRoot, 'agents/thoth-worker.md');
    writeDefinition(worker, workerText);
    return worker;
  }

  test.each([
    true,
    false,
  ])('appends only positive customized grants once (selective: %s)', (selective) => {
    const options = fixture();
    const worker = seedWorker(options);
    const designer = seedRole(options, 'designer');
    writeDefinition(
      designer.target,
      designer.content
        .replace(
          /^tools:.*/m,
          'tools: "unknown, blocked, mcp__*, art_*, read, unknown"\ndisallowed_tools: read',
        )
        .replace('openai-codex/gpt-6-luna', 'other/model'),
    );
    const sync = selective ? migratePiWorkerTools : syncPiSpecialists;
    const preview = sync({ ...options, dryRun: true });
    expect(preview.changed).toContain(designer.target);
    expect(readFileSync(worker, 'utf8')).toBe(workerText);
    const result = sync(options);
    expect(result.changed).toEqual(preview.changed);
    const selected = readPiToolConfig(options.piRoot, ['worker']).roles[0];
    expect(selected.tools).toEqual([
      'read',
      'unknown',
      'blocked',
      'mcp__*',
      'art_*',
    ]);
    expect(selected.disallowedTools).toEqual(['blocked']);
    expect(
      resolveEffectiveToolSelection(
        selected.tools,
        ['mcp__new', 'art_1'],
        selected.disallowedTools,
        false,
        false,
      ),
    ).toEqual(['read', 'unknown', 'mcp__new', 'art_1']);
    if (selective) {
      expect(readFileSync(worker, 'utf8')).toBe(
        workerText.replace(
          'tools: read',
          'tools: "read, unknown, blocked, mcp__*, art_*"',
        ),
      );
      expect(existsSync(join(options.piRoot, 'agents/thoth-oracle.md'))).toBe(
        false,
      );
    }
    const backup = readdirSync(dirname(worker)).find((name) =>
      name.startsWith('thoth-worker.md.bak-'),
    );
    expect(readFileSync(join(dirname(worker), backup ?? ''), 'utf8')).toBe(
      workerText,
    );
    expect(existsSync(designer.target)).toBe(false);
    expect(sync(options)).toMatchObject({
      success: true,
      changed: [],
      diagnostics: [],
    });
    writeDefinition(worker, workerText);
    sync(options);
    expect(readPiToolConfig(options.piRoot, ['worker']).roles[0].tools).toEqual(
      ['read'],
    );
  });

  function nativeTools(options: ReturnType<typeof fixture>, name: string) {
    vi.stubEnv('PI_CODING_AGENT_DIR', options.piRoot);
    const agent = loadSubagents(options.packageRoot).find(
      (role) => role.name === name,
    );
    if (!agent) throw new Error(`Missing ${name}`);
    return resolveEffectiveToolSelection(
      agent.tools,
      ['read', 'bash', 'write', 'web_search', 'mcp__context7', 'subagent_run'],
      agent.disallowed_tools ?? [],
      false,
      false,
      agent.toolOverlay,
    );
  }

  describe.each([
    true,
    false,
  ])('native Worker migration (selective: %s)', (selective) => {
    test.each([
      'subagent_bad item, *',
      "'subagent_bad item', *",
    ])('rejects a native-invalid inline exclusion before granting %s', (tools) => {
      const options = fixture();
      seedWorker(options);
      const designer = seedRole(options, 'designer');
      const original = designer.content.replace(
        /^tools:.*/m,
        `tools: "${tools}"`,
      );
      writeDefinition(designer.target, original);
      expect(nativeTools(options, 'thoth-worker')).toEqual(['read']);
      expect(
        loadSubagents(options.packageRoot).some(
          (agent) => agent.name === 'thoth-designer',
        ),
      ).toBe(false);
      const result = (selective ? migratePiWorkerTools : syncPiSpecialists)(
        options,
      );
      expect(nativeTools(options, 'thoth-worker')).toEqual(['read']);
      expect(readFileSync(designer.target, 'utf8')).toBe(original);
      expect(result.diagnostics.join(' ')).toContain(designer.target);
    });

    test.each([
      ['nested quotes', 'read', `"''*''"`, 'blocked'],
      ['excluded Worker', '"subagent_*"', 'web_search', 'blocked'],
      ['excluded Designer', 'read', '"subagent_*"', 'blocked'],
      [
        'denied operation with a prior glob',
        '"*, mcp__context7__query_docs"',
        'mcp__context7',
        'mcp__context7__query_docs',
      ],
      [
        'denied proxy',
        'read, mcp__context7__query_docs',
        'mcp__context7',
        'mcp__context7',
      ],
      [
        'denied proxy operation',
        'read, mcp__context7__query_docs',
        'mcp__context7',
        'mcp__context7__query_docs',
      ],
      [
        'denied proxy operation via glob',
        'read',
        '"mcp__*"',
        'mcp__context7__query_docs',
      ],
    ])('preserves unresolved %s', (_case, workerTools, sourceTools, denial) => {
      const options = fixture();
      const worker = seedWorker(options);
      writeDefinition(
        worker,
        workerText
          .replace('tools: read', `tools: ${workerTools}`)
          .replace('blocked', denial),
      );
      writeDefinition(
        join(options.piRoot, 'subagents.json'),
        JSON.stringify({ default_tools: ['bash', 'read'] }),
      );
      const designer = seedRole(options, 'designer');
      const source = designer.content.replace(
        /^tools:.*/m,
        `tools: ${sourceTools}`,
      );
      writeDefinition(designer.target, source);
      const before = nativeTools(options, 'thoth-worker');
      if (_case === 'nested quotes')
        expect(nativeTools(options, 'thoth-designer')).toEqual([]);
      if (_case === 'excluded Worker') expect(before).toEqual(['bash', 'read']);
      const result = (selective ? migratePiWorkerTools : syncPiSpecialists)(
        options,
      );
      expect(nativeTools(options, 'thoth-worker')).toEqual(before);
      expect(readFileSync(designer.target, 'utf8')).toBe(source);
      expect(result.diagnostics.join(' ')).toMatch(/skipped retired/i);
    });
  });

  const queryAlias = 'mcp__context7__query_docs';
  const proxy = 'mcp__context7';
  test.each([
    { scope: 'project', selective: true, remove: queryAlias },
    { scope: 'project', selective: false, remove: proxy, existing: true },
    { scope: 'project', selective: false, remove: queryAlias },
    { scope: 'global', selective: true, remove: queryAlias },
    { scope: 'global', selective: false, remove: 'mcp__context7__*' },
    { scope: 'project', selective: false, remove: 'unrelated', convert: true },
    { scope: 'inactive', selective: false, remove: queryAlias, convert: true },
    {
      scope: 'project',
      selective: true,
      remove: queryAlias,
      existing: true,
    },
  ])('rechecks a transferred Context7 alias on later activations ($scope, selective: $selective, remove: $remove, existing: $existing)', ({
    scope,
    selective,
    remove,
    convert,
    existing,
  }) => {
    const global = fixture();
    const project = join(global.packageRoot, '.pi');
    const local = scope === 'project';
    const options = {
      ...global,
      piRoot: local ? project : global.piRoot,
      globalPiRoot: global.piRoot,
      activeProjectRoot: scope === 'inactive' ? undefined : project,
      projectRoots: local
        ? []
        : [join(project, 'agents'), join(project, 'subagents')],
    };
    const worker = seedWorker(options);
    if (existing)
      writeDefinition(
        worker,
        workerText.replace('tools: read', `tools: read, ${proxy}`),
      );
    const designer = seedRole(options, 'designer');
    writeDefinition(
      designer.target,
      designer.content.replace(/^tools:.*/m, `tools: ${queryAlias}`),
    );
    const overlay = join(project, 'subagents.json');
    const original = JSON.stringify({
      agents: { 'thoth-worker': { tools: { remove: [remove] } } },
    });
    writeDefinition(overlay, original);
    const first = (selective ? migratePiWorkerTools : syncPiSpecialists)(
      options,
    );
    expect(first.success).toBe(true);
    expect(existsSync(designer.target)).toBe(false);
    expect(readFileSync(worker, 'utf8')).toContain(queryAlias);
    const initial = ['read'];
    if (existing && remove !== proxy) initial.push(proxy);
    if (remove === 'unrelated' || remove === proxy) initial.push(queryAlias);
    expect(nativeTools(global, 'thoth-worker')).toEqual(initial);
    for (let retry = 0; retry < 2; retry++) {
      const refreshed = syncPiSpecialists(options);
      expect(refreshed.success).toBe(true);
      expect(nativeTools(global, 'thoth-worker')).toEqual(
        convert ? ['read', proxy] : initial,
      );
      expect(
        readPiToolConfig(options.piRoot, ['worker']).roles[0].tools,
      ).toEqual(
        convert
          ? ['read', proxy]
          : ['read', ...(existing ? [proxy] : []), queryAlias],
      );
      if (!convert)
        expect(refreshed.diagnostics.join(' ')).toContain(
          remove === proxy ? proxy : queryAlias,
        );
      expect(readFileSync(overlay, 'utf8')).toBe(original);
    }
  });

  test.each([
    ['active project installation', true, true, true],
    ['project setup', true, false, true],
    ['legacy Worker alias', true, true, true],
    ['custom global named .pi', false, false, false],
    ['selective project', true, false, true],
    ['active project under global installation', false, true, true],
    ['inactive project and global settings', false, false, false],
  ] as const)('checks only applicable Worker removals before definition union: %s', (mode, local, active, blocked) => {
    const global = fixture();
    if (mode === 'custom global named .pi')
      global.piRoot = join(global.piRoot, '.pi');
    const project = join(global.packageRoot, '.pi');
    const options = { ...global, piRoot: local ? project : global.piRoot };
    const worker = seedWorker(options);
    const prior =
      mode === 'legacy Worker alias'
        ? workerText.replace(
            'tools: read',
            'tools: read, mcp__context7__query_docs',
          )
        : workerText;
    writeDefinition(worker, prior);
    const designer = seedRole(options, 'designer');
    const source = designer.content.replace(
      /^tools:.*/m,
      'tools: mcp__context7',
    );
    writeDefinition(designer.target, source);
    const overlay = join(project, 'subagents.json');
    const original = JSON.stringify({
      agents: {
        'thoth-worker': { tools: { remove: ['mcp__context7__query_docs'] } },
      },
    });
    writeDefinition(overlay, original);
    if (!local && !active)
      writeDefinition(join(global.piRoot, 'subagents.json'), original);
    expect(nativeTools(global, 'thoth-worker')).toEqual(['read']);
    const result =
      mode === 'selective project'
        ? migratePiWorkerTools(options)
        : syncPiSpecialists({
            ...options,
            globalPiRoot: global.piRoot,
            activeProjectRoot: active ? project : undefined,
            projectRoots:
              local || mode === 'custom global named .pi'
                ? []
                : [join(project, 'agents'), join(project, 'subagents')],
          });
    expect(readFileSync(overlay, 'utf8')).toBe(original);
    if (blocked) {
      expect(nativeTools(global, 'thoth-worker')).toEqual(['read']);
      expect(readFileSync(worker, 'utf8')).toBe(prior);
      expect(readFileSync(designer.target, 'utf8')).toBe(source);
      expect(result.diagnostics.join(' ')).toContain(
        'mcp__context7__query_docs',
      );
    } else {
      expect(nativeTools(global, 'thoth-worker')).toEqual([
        'read',
        'mcp__context7',
      ]);
      expect(existsSync(designer.target)).toBe(false);
    }
  });

  test.each([
    true,
    false,
  ])('requires a natively enumerated Worker, not a case-insensitive path hit (selective: %s)', (selective) => {
    const global = fixture();
    const project = join(global.packageRoot, '.pi');
    const options = { ...global, piRoot: project };
    writeDefinition(
      join(global.piRoot, 'agents/thoth-worker.md'),
      '---\ntools: read\n---\nUnmanaged global Worker',
    );
    const overlay = join(project, 'subagents.json');
    const original = JSON.stringify({
      agents: { 'thoth-designer': { tools: { add: ['bash'] } } },
    });
    writeDefinition(overlay, original);
    const ignoreLocalWorker = () => {
      const canonical = join(project, 'agents/thoth-worker.md');
      if (existsSync(canonical)) rmSync(canonical);
      writeDefinition(
        join(project, 'agents/thoth-worker.MD'),
        workerText.replace('tools: read', 'tools: write'),
      );
      expect(nativeTools(global, 'thoth-worker')).toEqual(['read']);
    };
    if (selective) ignoreLocalWorker();
    const result = selective
      ? migratePiProjectTools({
          piRoot: project,
          globalPiRoot: global.piRoot,
          workerPiRoot: project,
        })
      : syncPiSpecialists({
          ...options,
          globalPiRoot: global.piRoot,
          activeProjectRoot: project,
          beforeRetireForTest: ignoreLocalWorker,
        });
    expect(nativeTools(global, 'thoth-worker')).toEqual(['read']);
    expect(readFileSync(overlay, 'utf8')).toBe(original);
    expect(result.diagnostics.join(' ')).toMatch(/native.*thoth-worker\.md/i);
  });

  test('a busy scope blocks migration before any grant or backup and can retry', () => {
    const options = fixture();
    const worker = seedWorker(options);
    const pair = shippedPair(options);
    const lock = join(options.piRoot, '.thoth-worker-tools.lock');
    writeFileSync(lock, 'other transaction');
    const result = migratePiWorkerTools(options);
    expect(result.success).toBe(false);
    expect(result.changed).toEqual([]);
    expect(readFileSync(lock, 'utf8')).toBe('other transaction');
    expect(readFileSync(worker, 'utf8')).toBe(workerText);
    for (const { target, content } of pair)
      expect(readFileSync(target, 'utf8')).toBe(content);
    rmSync(lock);
    expect(migratePiWorkerTools(options).success).toBe(true);
    expect(existsSync(lock)).toBe(false);
  });

  test.each([
    true,
    false,
  ])('nested synchronization cannot compensate another committed grant (selective: %s)', (selective) => {
    const sync = selective ? migratePiWorkerTools : syncPiSpecialists;
    const options = fixture();
    seedWorker(options);
    const designer = seedRole(options, 'designer');
    let nested: ReturnType<typeof syncPiSpecialists> | undefined;
    const outer = sync({
      ...options,
      beforeRetireForTest() {
        nested = sync(options);
      },
    });
    expect(nested).toMatchObject({
      success: false,
      changed: [],
      error: expect.stringContaining('.thoth-worker-tools.lock'),
    });
    expect(outer.success).toBe(true);
    expect(existsSync(designer.target)).toBe(false);
    expect(nativeTools(options, 'thoth-worker')).toContain('write');
    expect(sync(options).changed).toEqual([]);
  });

  test.each([
    ['project', 'agents', 'thoth-designer.md'],
    ['project', 'subagents', 'THOTH-DESIGNER .md'],
    ['global', 'subagents', 'thoth-designer.md'],
    ['project', 'subagents', 'thoth-worker.md'],
    ['global', 'subagents', 'thoth-worker .md'],
  ])('keeps the active overlay when %s %s/%s is live', (scope, dir, file) => {
    const options = fixture();
    seedWorker(options);
    const project = join(options.packageRoot, '.pi');
    const path = join(project, 'subagents.json');
    const overlay = JSON.stringify({
      agents: {
        'thoth-designer': { tools: { add: ['web_search'], remove: ['bash'] } },
      },
    });
    writeDefinition(path, overlay);
    const root = scope === 'project' ? project : options.piRoot;
    const target = join(root, dir, file);
    writeDefinition(target, '---\ntools: read, bash\n---\nUser copy');
    const name = file.includes('worker') ? 'thoth-worker' : 'thoth-designer';
    const before = nativeTools(options, name);
    const result = syncPiSpecialists({
      ...options,
      activeProjectRoot: project,
      projectRoots: [join(project, 'agents'), join(project, 'subagents')],
    });
    expect(nativeTools(options, name)).toEqual(before);
    expect(readFileSync(path, 'utf8')).toBe(overlay);
    expect([...result.diagnostics, ...result.conflicts].join(' ')).toContain(
      target,
    );
  });

  test.each([
    'missing',
    'unowned',
    'race',
    'denial',
    'overlay denial',
    'locked',
    'live',
  ])('selective project overlay refuses %s destination or source', (mode) => {
    const options = fixture();
    const project = join(options.packageRoot, '.pi');
    const path = join(project, 'subagents.json');
    const before = JSON.stringify({
      agents: {
        'thoth-designer': { tools: { add: ['mcp__*'], remove: ['bash'] } },
        ...(mode === 'overlay denial'
          ? { 'thoth-worker': { tools: { remove: ['mcp__context7__*'] } } }
          : {}),
      },
    });
    writeDefinition(path, before);
    if (mode !== 'missing') {
      const worker = seedWorker(options);
      if (mode === 'locked')
        writeDefinition(
          join(options.piRoot, '.thoth-worker-tools.lock'),
          'other transaction',
        );
      if (mode === 'unowned')
        writeDefinition(
          worker,
          workerText.replace(
            'managed-by: thoth-agents',
            'managed-by: operator',
          ),
        );
      if (mode === 'denial')
        writeDefinition(
          worker,
          workerText.replace('blocked', 'mcp__context7__query_docs'),
        );
      if (mode === 'live')
        writeDefinition(
          join(options.piRoot, 'agents/thoth-designer.md'),
          '---\nmanaged-by: thoth-agents\n---\nmodified',
        );
    }
    const result = migratePiProjectTools({
      piRoot: project,
      globalPiRoot: options.piRoot,
      beforeRetireForTest() {
        if (mode === 'race')
          writeDefinition(
            join(project, 'subagents/thoth-worker.md'),
            'User copy',
          );
      },
    });
    expect(readFileSync(path, 'utf8')).toBe(before);
    expect(result.diagnostics.join(' ')).toContain(path);
  });

  test('refreshes direct-first Explorer without retiring it or transferring grants', () => {
    const options = fixture();
    seedWorker(options);
    const explorer = seedRole(options, 'explorer');
    const directFirst = explorer.content
      .replaceAll(
        'Web or external research',
        'Assigned web or external research',
      )
      .replaceAll('discovery at any size;', 'discovery;')
      .replace(/^tools:.*/m, 'tools: read, web_search');
    writeDefinition(explorer.target, directFirst);
    const editorBackup = `${explorer.target}.bak-123`;
    writeDefinition(editorBackup, 'operator backup');
    expect(migratePiWorkerTools(options).changed).toEqual([]);
    expect(readFileSync(explorer.target, 'utf8')).toBe(directFirst);
    expect(syncPiSpecialists(options).success).toBe(true);
    expect(readFileSync(explorer.target, 'utf8')).toContain(
      '\n---\nthoth-explorer\n',
    );
    expect(existsSync(`${explorer.target}.bak`)).toBe(false);
    expect(readFileSync(editorBackup, 'utf8')).toBe('operator backup');
    expect(
      readPiToolConfig(options.piRoot, ['explorer', 'worker']).roles.map(
        (r) => r.tools,
      ),
    ).toEqual([['read', 'web_search'], ['read']]);
  });

  test('preserves inherited Worker and unresolved sources instead of inventing defaults', () => {
    const options = fixture();
    const { target, content } = seedRole(options, 'designer');
    const worker = seedWorker(options);
    writeDefinition(worker, workerText.replace('tools: read\n', ''));
    const result = syncPiSpecialists(options);
    expect(result.diagnostics.join(' ')).toMatch(/inherit/i);
    expect(readFileSync(target, 'utf8')).toBe(content);
    expect(readFileSync(worker, 'utf8')).not.toMatch(/^tools:/m);
  });

  test.each([
    true,
    false,
  ])('preserves Designer without granting tools (colliding backup: %s)', (collision) => {
    const options = fixture();
    const worker = seedWorker(options);
    const { target, content } = seedRole(options, 'designer');
    const before = collision ? content : content.replace(/^tools:.*\n/m, '');
    writeDefinition(target, before);
    if (collision) writeDefinition(`${target}.bak`, 'operator backup');
    const result = migratePiWorkerTools(options);
    expect(result.diagnostics.join(' ')).toContain(target);
    expect(result.changed).toEqual([]);
    expect(readFileSync(worker, 'utf8')).toBe(workerText);
    expect(readFileSync(target, 'utf8')).toBe(before);
    if (collision)
      expect(readFileSync(`${target}.bak`, 'utf8')).toBe('operator backup');
  });

  test('preserves sources when a second Worker makes the destination ambiguous', () => {
    const options = fixture();
    const worker = seedWorker(options);
    const pair = shippedPair(options);
    const shadow = join(options.piRoot, 'subagents/thoth-worker.md');
    writeDefinition(shadow, 'operator copy');
    const result = migratePiWorkerTools(options);
    expect(result.diagnostics.join(' ')).toContain(shadow);
    expect(readFileSync(worker, 'utf8')).toBe(workerText);
    for (const { target, content } of pair)
      expect(readFileSync(target, 'utf8')).toBe(content);
  });

  test('keeps a concurrently replaced Worker and rolls back source removal', () => {
    const options = fixture();
    const pair = shippedPair(options);
    const worker = seedWorker(options);
    const result = syncPiSpecialists({
      ...options,
      beforeRemoveForTest(target) {
        if (target === pair[1].target) writeFileSync(worker, 'new worker');
      },
    });
    expect(result.success).toBe(false);
    expect(readFileSync(worker, 'utf8')).toBe('new worker');
    for (const { target, content } of pair)
      expect(readFileSync(target, 'utf8')).toBe(content);
  });

  test('previews project-only grants and refuses stale writes or ambiguous JSON', () => {
    const options = fixture();
    seedWorker(options);
    const piRoot = join(options.packageRoot, '.pi');
    const scope = { globalPiRoot: options.piRoot, piRoot };
    const path = join(piRoot, 'subagents.json');
    const content = '{"agents":{"thoth-designer":{"tools":{"add":["x"]}}}}';
    writeDefinition(path, content);
    expect(migratePiProjectTools({ ...scope, dryRun: true }).changed).toEqual([
      path,
    ]);
    expect(readFileSync(path, 'utf8')).toBe(content);
    expect(readdirSync(piRoot)).toEqual(['subagents.json']);
    expect(
      migratePiProjectTools({
        ...scope,
        beforeRetireForTest() {
          writeFileSync(path, '{}');
        },
      }).success,
    ).toBe(false);
    expect(readFileSync(path, 'utf8')).toBe('{}');
    for (const bad of [
      content.replace('{', '{"agents":{},'),
      content.replace('{', '{"unrelated":9007199254740993,'),
      content.replace('["x"]', '42'),
      content.replace(
        '"agents":{',
        '"agents":{"thoth-worker":{"tools":{"remove":42}},',
      ),
    ]) {
      writeFileSync(path, bad);
      expect(migratePiProjectTools(scope).diagnostics.join(' ')).toContain(
        path,
      );
      expect(readFileSync(path, 'utf8')).toBe(bad);
    }
    writeFileSync(path, content);
    expect(migratePiProjectTools(scope).success).toBe(true);
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({
      agents: { 'thoth-worker': { tools: { add: ['x'] } } },
    });
  });

  test.each([
    false,
    true,
  ])('compensates a second retirement failure without clobbering edits (race: %s)', (race) => {
    const options = fixture();
    const worker = seedWorker(options);
    const targets = shippedPair(options);
    const [first, second] = targets;
    const failed = syncPiSpecialists({
      ...options,
      beforeRemoveForTest(target: string) {
        if (target !== second.target) return;
        expect(existsSync(first.target)).toBe(false);
        expect(existsSync(`${target}.bak`)).toBe(true);
        if (race) {
          writeFileSync(first.target, 'operator replacement');
          writeFileSync(`${target}.bak`, 'operator backup');
        }
        throw new Error('second removal locked');
      },
    });
    expect(failed).toMatchObject({
      success: false,
      error: 'second removal locked',
    });
    expect(readFileSync(worker, 'utf8')).toBe(workerText);
    expect(readFileSync(second.target, 'utf8')).toBe(second.content);
    if (race) {
      expect(readFileSync(first.target, 'utf8')).toBe('operator replacement');
      expect(readFileSync(`${second.target}.bak`, 'utf8')).toBe(
        'operator backup',
      );
      expect(failed.diagnostics.join('\n')).toMatch(/rollback.*designer/i);
      expect(failed.diagnostics.join('\n')).toMatch(/rollback.*librarian/i);
      return;
    }
    for (const { target, content } of targets) {
      expect(readFileSync(target, 'utf8')).toBe(content);
      expect(existsSync(`${target}.bak`)).toBe(false);
      expect(failed.changed).not.toContain(target);
      expect(failed.changed).not.toContain(`${target}.bak`);
    }
    expect(syncPiSpecialists(options).success).toBe(true);
    for (const { target, content } of targets) {
      expect(existsSync(target)).toBe(false);
      expect(readFileSync(`${target}.bak`, 'utf8')).toBe(content);
    }
    expect(syncPiSpecialists(options)).toMatchObject({
      success: true,
      changed: [],
      diagnostics: [],
    });
  });

  test('backs up and merges shipped definitions before retirement', () => {
    const options = fixture();
    const worker = seedWorker(options);
    const targets = shippedPair(options);
    const preview = syncPiSpecialists({ ...options, dryRun: true });
    for (const { target, content } of targets) {
      expect(preview.changed).toContain(target);
      expect(readFileSync(target, 'utf8')).toBe(content);
    }
    expect(syncPiSpecialists(options).changed).toEqual(preview.changed);
    expect(readFileSync(worker, 'utf8')).toContain('write');
    for (const { target, content } of targets) {
      expect(existsSync(target)).toBe(false);
      expect(readFileSync(`${target}.bak`, 'utf8')).toBe(content);
    }
    expect(syncPiSpecialists(options)).toMatchObject({
      changed: [],
      diagnostics: [],
    });
  });

  test.each([
    'designer',
    'librarian',
  ])('keeps changed %s definitions and editor backups inert and visible', (role) => {
    const options = fixture();
    const original = `---\nname: thoth-${role}\nmanaged-by: thoth-agents\nmodel: old/model\ntools: "*"\ndisallowed_tools: bash\n---\n`;
    const retired = join(options.piRoot, 'subagents', `thoth-${role}.md`);
    const worker = join(options.piRoot, 'agents/thoth-worker.md');
    writeDefinition(
      worker,
      '---\nname: thoth-worker\nmanaged-by: thoth-agents\ntools: read\ndisallowed_tools: web_search\n---\n',
    );
    const paths = [retired, `${retired}.bak-123`, `${retired}.bak.2`];
    for (const path of paths) writeDefinition(path, original);
    for (const result of [
      syncPiSpecialists(options),
      syncPiSpecialists(options),
    ]) {
      for (const path of paths) {
        expect(result.diagnostics).toContainEqual(
          expect.stringContaining(`(${path})`),
        );
        expect(readFileSync(path, 'utf8')).toBe(original);
      }
    }
    expect(readPiToolConfig(options.piRoot, ['worker']).roles[0]).toMatchObject(
      { tools: ['read'], disallowedTools: ['web_search'] },
    );
    expect(readFileSync(worker, 'utf8')).not.toContain('old/model');
  });

  test('reports retired entries in named global and project profiles without editing either', () => {
    const options = fixture();
    const project = join(options.piRoot, 'project', '.pi');
    const profiles = [options.piRoot, project].map((dir) =>
      join(dir, 'thoth/profiles.json'),
    );
    const content = JSON.stringify({
      version: 1,
      profiles: {
        custom: {
          agents: {
            ' THOTH-DESIGNER ': { model: 'old/model' },
            'other-agent': { effort: 'high' },
          },
        },
      },
    });
    for (const path of profiles) writeDefinition(path, content);
    const result = syncPiSpecialists({
      ...options,
      projectRoots: [join(project, 'agents')],
    });
    for (const path of profiles) {
      expect(result.diagnostics).toContainEqual(expect.stringContaining(path));
      expect(readFileSync(path, 'utf8')).toBe(content);
    }
    expect(
      readFileSync(join(options.piRoot, 'agents/thoth-worker.md'), 'utf8'),
    ).not.toContain('old/model');
  });

  test('does not replace inherited native Worker tools with the wider packaged research list', () => {
    const options = fixture();
    const worker = join(options.piRoot, 'agents/thoth-worker.md');
    writeDefinition(
      worker,
      '---\nname: thoth-worker\nmanaged-by: thoth-agents\nmodel: custom/model\n---\n',
    );
    writeDefinition(
      join(options.packageRoot, 'pi/agents/thoth-worker.md'),
      readFileSync(
        new URL('../../pi/agents/thoth-worker.md', import.meta.url),
        'utf8',
      ),
    );
    expect(syncPiSpecialists(options).success).toBe(true);
    expect(readFileSync(worker, 'utf8')).not.toMatch(/^tools:/m);
    expect(syncPiSpecialists(options).changed).toEqual([]);
  });

  test.each([
    [
      'read, mem_recall, mem_get, bg_task_list, custom_tool',
      'AskAntigravity, thoth_mem__mem_recall',
      'read, thoth_mem__mem_get, bg_tasks__list, custom_tool',
      'agy__ask, thoth_mem__mem_recall',
    ],
    ["read, 'mem_recall'", 'mem_recall', 'read', 'thoth_mem__mem_recall'],
    [
      "'mem_get', 'mem_recall', 'AskCodex', 'custom_tool'",
      'bash',
      "thoth_mem__mem_get, thoth_mem__mem_recall, codex__ask, 'custom_tool'",
      'bash',
    ],
    ["'mem_get', 'thoth_mem__mem_get'", 'bash', "'thoth_mem__mem_get'", 'bash'],
    ['read, bash, AskCodex', 'bash', 'read, bash, codex__ask', 'bash'],
    [
      'read, AskCodex, agy_web_search, agy_read_url',
      'AskCodex',
      'read, agy__web_search, agy__read_url',
      'codex__ask',
    ],
    [
      'bg_task_spawn, bg_tasks__spawn, mem_get, thoth_mem__mem_get, mem_recall',
      'mem_recall, thoth_mem__mem_recall, bg_task_stop, bg_tasks__stop',
      'bg_tasks__spawn, thoth_mem__mem_get',
      'thoth_mem__mem_recall, bg_tasks__stop',
    ],
    [
      'mem_recall, mem_get, bg_task_log',
      'bg_task_watch, mem_get, bg_task_clear, bg_task_status',
      'thoth_mem__mem_recall, bg_tasks__log',
      'bg_tasks__watch, thoth_mem__mem_get, bg_tasks__clear, bg_tasks__status',
    ],
  ])('migrates managed grants %s and denials %s once with a backup', (tools, deny, grants, denials) => {
    const options = fixture();
    const agents = join(options.piRoot, 'agents');
    const target = join(agents, 'thoth-worker.md');
    const original = `---\nname: thoth-worker\nmanaged-by: thoth-agents\ntools: "${tools}"\ndisallowed_tools: "${deny}"\n---\nOriginal body.\n`;
    writeDefinition(target, original);
    expect(syncPiSpecialists(options).changed).toContain(target);
    expect(readPiToolConfig(options.piRoot, ['worker']).roles[0]).toMatchObject(
      { tools: grants.split(', '), disallowedTools: denials.split(', ') },
    );
    expect(syncPiSpecialists(options).changed).not.toContain(target);
    const backups = readdirSync(agents).filter((name) =>
      name.startsWith('thoth-worker.md.bak-'),
    );
    expect(
      backups.map((name) => readFileSync(join(agents, name), 'utf8')),
    ).toEqual([original]);
  });

  test.each([
    ['AskCodex', 'codex__ask'],
    ["AskCodex, ''", 'codex__ask'],
    ["AskCodex, 'subagent_run'", 'codex__ask'],
    ['mem_recall', 'thoth_mem__mem_recall'],
    ["'mem_recall'", "'mem_recall'"],
    ["'mem_get'", '["mem_get"]'],
  ])('preserves the definition when a denied replacement would effectively empty tools: %s', (tools, deny) => {
    const options = fixture();
    const target = join(options.piRoot, 'agents/thoth-worker.md');
    const original = `---\nname: thoth-worker\nmanaged-by: thoth-agents\ntools: "${tools}"\ndisallowed_tools: ${deny}\n---\nKeep this body.\n`;
    writeDefinition(target, original);
    const result = syncPiSpecialists(options);
    expect(result.diagnostics.join('\n')).toMatch(/worker.*empty/i);
    expect(result.changed).not.toContain(target);
    expect(readFileSync(target, 'utf8')).toBe(original);
  });

  test('matches double-quoted inline grants against YAML-quoted sequence denials', () => {
    const options = fixture();
    const target = join(options.piRoot, 'agents/thoth-worker.md');
    writeDefinition(
      target,
      `---
name: thoth-worker
managed-by: thoth-agents
tools: 'read, "mem_recall", "mem_get", "AskCodex"'
disallowed_tools: ["mem_recall", 'AskCodex']
---
`,
    );
    expect(syncPiSpecialists(options).changed).toContain(target);
    expect(readPiToolConfig(options.piRoot, ['worker']).roles[0]).toMatchObject(
      {
        tools: ['read', 'thoth_mem__mem_get'],
        disallowedTools: ['thoth_mem__mem_recall', 'codex__ask'],
      },
    );
  });

  test.each([
    [
      'worker',
      '\n  provider: private\n  id: "chosen/model"',
      'thinking_level: high',
    ],
    [
      'oracle',
      '\n  provider: private\n  id: "chosen/model"',
      'thinking_level: high',
    ],
    [
      'oracle',
      ' {provider: private, id: chosen/model}',
      'thinkingLevel: HIGH # preferred\nthinking: low',
    ],
    [
      'worker',
      ' >-\n  private/chosen/model',
      'effort: high\nthinking_level: low',
    ],
  ])('preserves native Pi settings and inherited tools for %s (%s, %s)', (role, model, effort) => {
    const options = fixture();
    vi.stubEnv('PI_CODING_AGENT_DIR', options.piRoot);
    const name = `thoth-${role}`;
    const target = join(options.piRoot, 'agents', `${name}.md`);
    writeDefinition(
      target,
      `---\nname: ${name}\nmanaged-by: thoth-agents\nmodel:${model}\n${effort}\ndisallowed_tools: [bash]\n---\nOld body.\n`,
    );
    writeFileSync(
      join(options.piRoot, 'subagents.json'),
      JSON.stringify({ default_tools: ['read'] }),
    );
    writeFileSync(
      join(options.packageRoot, 'pi', 'agents', `${name}.md`),
      readFileSync(join('pi', 'agents', `${name}.md`)),
    );
    const load = () =>
      loadSubagents(options.packageRoot).find((agent) => agent.name === name);
    const settings = {
      model: { provider: 'private', id: 'chosen/model' },
      effort: 'high',
      tools: ['read'],
      disallowed_tools: ['bash'],
    };
    expect(load()).toMatchObject(settings);
    expect(syncPiSpecialists(options)).toMatchObject({
      success: true,
      diagnostics: [],
      changed: expect.arrayContaining([target]),
    });
    expect(load()).toMatchObject(settings);
    expect(syncPiSpecialists(options)).toMatchObject({
      success: true,
      changed: [],
    });
  });

  test.each([
    'model: {provider: "", id: custom}',
    'model: {provider: a/b, id: custom}',
    'model: bad',
    'thinking_level: invalid',
    'thinking: [high]',
  ])('fails closed on unsupported settings: %s', (setting) => {
    const options = fixture();
    const target = join(options.piRoot, 'agents', 'thoth-worker.md');
    const original = `---\nname: thoth-worker\nmanaged-by: thoth-agents\n${setting}\n---\nKeep.\n`;
    writeDefinition(target, original);
    const result = syncPiSpecialists(options);
    expect(result.diagnostics.join('\n')).toMatch(
      /worker.*(?:model|effort|thinking)/i,
    );
    expect(readFileSync(target, 'utf8')).toBe(original);
  });

  test('keeps omitted Oracle tools inherited even when packaged replacements would be denied', () => {
    const options = fixture();
    const target = join(options.piRoot, 'agents/thoth-oracle.md');
    const original =
      '---\nname: thoth-oracle\nmanaged-by: thoth-agents\ndisallowed_tools: codex__ask\n---\nKeep this body.\n';
    writeDefinition(target, original);
    writeDefinition(
      join(options.packageRoot, 'pi/agents/thoth-oracle.md'),
      `---\nname: thoth-oracle\nmanaged-by: thoth-agents\ntools: "AskCodex, ''"\n---\n`,
    );
    const result = syncPiSpecialists(options);
    expect(result.diagnostics).toEqual([]);
    expect(result.changed).toContain(target);
    expect(readFileSync(target, 'utf8')).not.toMatch(/^tools:/m);
    expect(
      readPiToolConfig(options.piRoot, ['oracle']).roles[0].disallowedTools,
    ).toEqual(['codex__ask']);
  });

  test('does not use retired grants to rescue an emptied explicit Worker list', () => {
    const options = fixture();
    const worker = join(options.piRoot, 'agents/thoth-worker.md');
    const librarian = join(options.piRoot, 'agents/thoth-librarian.md');
    const original =
      '---\nname: thoth-worker\nmanaged-by: thoth-agents\ntools: AskCodex\ndisallowed_tools: AskCodex\n---\n';
    writeDefinition(worker, original);
    writeDefinition(librarian, shippedLibrarian());
    const result = syncPiSpecialists(options);
    expect(result.diagnostics.join('\n')).toMatch(/worker.*empty/i);
    expect(readFileSync(worker, 'utf8')).toBe(original);
    expect(readFileSync(`${librarian}.bak`, 'utf8')).toBe(shippedLibrarian());
  });

  test.each([
    ['  ', '\n'],
    ['  ', '\r\n'],
    ['', '\n'],
    ['', '\r\n'],
  ])('migrates block denials (indent %j, newline %j) despite a Context7 conflict without merging Librarian', (indent, newline) => {
    const options = fixture();
    const worker = join(options.piRoot, 'agents/thoth-worker.md');
    const librarian = join(options.piRoot, 'agents/thoth-librarian.md');
    const original =
      `---\nname: thoth-worker\nmanaged-by: thoth-agents\ntools: "*, mem_get, mcp__context7__query_docs"\ndisallowed_tools:\n${indent}- mcp__context7\n${indent}- AskCodex\n${indent}- mem_recall\n---\nKeep this body.\n`.replaceAll(
        '\n',
        newline,
      );
    writeDefinition(worker, original);
    writeDefinition(librarian, shippedLibrarian());
    const result = syncPiSpecialists(options);
    expect(result.diagnostics.join('\n')).toContain(
      'mcp__context7 is explicitly denied',
    );
    expect(readPiToolConfig(options.piRoot, ['worker']).roles[0]).toMatchObject(
      {
        tools: ['*', 'thoth_mem__mem_get', 'mcp__context7__query_docs'],
        disallowedTools: [
          'mcp__context7',
          'codex__ask',
          'thoth_mem__mem_recall',
        ],
      },
    );
    expect(readFileSync(worker, 'utf8')).toContain('Keep this body.');
    expect(readFileSync(`${librarian}.bak`, 'utf8')).toBe(shippedLibrarian());
  });

  test.each([
    false,
    true,
  ])('keeps wildcard memory access denied across an explicit indentless Context7 conflict (dual get: %s)', (dualGet) => {
    const options = fixture();
    vi.stubEnv('PI_CODING_AGENT_DIR', options.piRoot);
    const worker = join(options.piRoot, 'agents/thoth-worker.md');
    writeDefinition(
      worker,
      `---
name: thoth-worker
managed-by: thoth-agents
? tools
:
- "*"
- mem_recall
${dualGet ? '- mem_get\n- thoth_mem__mem_get\n' : ''}- mcp__context7__query_docs
disallowed_tools: [mem_recall, mcp__context7]
---
Keep this body.
`,
    );
    const result = syncPiSpecialists(options);
    expect(result.diagnostics.join('\n')).toContain(
      'mcp__context7 is explicitly denied',
    );
    const agent = loadSubagents(options.packageRoot).find(
      ({ name }) => name === 'thoth-worker',
    );
    if (!agent) throw new Error('Missing native Worker definition');
    expect(
      resolveEffectiveToolSelection(
        agent.tools,
        ['thoth_mem__mem_recall', 'thoth_mem__mem_get'],
        agent.disallowed_tools ?? [],
        false,
        false,
      ),
    ).not.toContain('thoth_mem__mem_recall');
    expect(agent).toMatchObject({
      tools: [
        '*',
        ...(dualGet ? ['thoth_mem__mem_get'] : []),
        'mcp__context7__query_docs',
      ],
      disallowed_tools: ['thoth_mem__mem_recall', 'mcp__context7'],
    });
    expect(result.changed).toContain(worker);
  });

  test.each([
    ["'mem_recall'", true],
    ["'mem_recall'", false],
    ["mem_recall'", false],
    ['"mem_recall', false],
    ['mem_get"', true],
    ["'subagent_run'", false],
  ] as const)('preserves literal sequence grant %s and native permissions (Context7 conflict: %s)', (literal, conflict) => {
    const options = fixture();
    vi.stubEnv('PI_CODING_AGENT_DIR', options.piRoot);
    const oracle = join(options.piRoot, 'agents/thoth-oracle.md');
    const worker = join(options.piRoot, 'agents/thoth-worker.md');
    const grants = literal === "'subagent_run'" ? [literal] : ['read', literal];
    if (conflict) grants.push('mcp__context7__query_docs');
    const original = `---\nname: thoth-oracle\nmanaged-by: thoth-agents\ntools: ${JSON.stringify(grants)}\ndisallowed_tools: [mcp__context7]\n---\nKeep this body.\n`;
    writeDefinition(oracle, original);
    writeDefinition(
      worker,
      '---\nname: thoth-worker\nmanaged-by: thoth-agents\ntools: [read, mem_get]\n---\nWorker.\n',
    );
    const nativeSelection = () => {
      const agent = loadSubagents(options.packageRoot).find(
        ({ name }) => name === 'thoth-oracle',
      );
      if (!agent) throw new Error('Missing native Oracle definition');
      return resolveEffectiveToolSelection(
        agent.tools,
        ['read', 'thoth_mem__mem_recall', 'thoth_mem__mem_get'],
        agent.disallowed_tools ?? [],
        false,
        false,
      );
    };
    const before = nativeSelection();
    expect(before).not.toContain('thoth_mem__mem_recall');
    expect(before).not.toContain('thoth_mem__mem_get');
    const result = syncPiSpecialists(options);
    expect(nativeSelection()).toEqual(before);
    expect(result.changed).not.toContain(oracle);
    expect(readFileSync(oracle, 'utf8')).toBe(original);
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]).toContain(oracle);
    expect(result.diagnostics[0]).toContain('tools');
    expect(result.diagnostics[0]).toContain(literal);
    expect(result.diagnostics[0]).toMatch(/edit.*manually/i);
    expect(result.changed).toContain(worker);
    expect(
      readPiToolConfig(options.piRoot, ['worker']).roles[0]?.tools,
    ).toEqual(['read', 'thoth_mem__mem_get']);
  });

  test.each([
    ['worker', 'disallowed_tools'],
    ['librarian', 'tools'],
    ['librarian', 'disallowed_tools'],
  ])('preserves %s with a literal boundary quote in a %s block sequence', (role, field) => {
    const options = fixture();
    const target = join(options.piRoot, `agents/thoth-${role}.md`);
    const original = `---\nname: thoth-${role}\nmanaged-by: thoth-agents\n${field}:\n- "mem_recall'"\n---\nBody.\n`;
    writeDefinition(target, original);
    const result = syncPiSpecialists(options);
    expect(result.changed).not.toContain(target);
    expect(readFileSync(target, 'utf8')).toBe(original);
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]).toContain(target);
    expect(result.diagnostics[0]).toContain(field);
    expect(result.diagnostics[0]).toContain("mem_recall'");
    expect(result.diagnostics[0]).toMatch(/edit.*manually/i);
  });

  test('reports no duplicate Librarian addition for a quoted inline Worker grant', () => {
    const options = fixture();
    writeDefinition(
      join(options.piRoot, 'agents/thoth-worker.md'),
      `---
name: thoth-worker
managed-by: thoth-agents
tools: "read, 'mem_recall'"
---
Worker.
`,
    );
    writeDefinition(
      join(options.piRoot, 'agents/thoth-librarian.md'),
      librarianDefinition('tools: [mem_recall]\n'),
    );
    expect(syncPiSpecialists(options).diagnostics).toEqual([
      expect.stringContaining('librarian'),
    ]);
    expect(
      readPiToolConfig(options.piRoot, ['worker']).roles[0]?.tools,
    ).toEqual(['read', 'thoth_mem__mem_recall']);
  });

  test('migrates Context7 aliases in managed tool lists only, keeping a backup once', () => {
    const options = fixture();
    const agents = join(options.piRoot, 'agents');
    const worker = join(agents, 'thoth-worker.md');
    const oracle = join(agents, 'thoth-oracle.md');
    const custom = join(agents, 'custom.md');
    const original = `---
name: thoth-worker
managed-by: thoth-agents
model: custom/model
effort: high
skills: [custom-skill]
tools: "read, mcp__context7__query_docs, mcp__context7__resolve_library_id, mcp__context7, mcp, custom_tool"
disallowed_tools: "other_tool"
---
`;
    const onlyAliases = `---
name: thoth-oracle
managed-by: thoth-agents
tools: [mcp__context7__resolve_library_id, mcp__context7__query_docs]
---
`;
    const userOwned = onlyAliases
      .replace('name: thoth-oracle', 'name: custom')
      .replace('managed-by: thoth-agents', 'managed-by: operator');
    writeDefinition(worker, original);
    writeDefinition(oracle, onlyAliases);
    writeDefinition(custom, userOwned);

    expect(syncPiSpecialists(options)).toMatchObject({
      success: true,
      changed: expect.arrayContaining([worker, oracle]),
    });
    expect(
      readPiToolConfig(options.piRoot, ['worker', 'oracle']).roles,
    ).toEqual([
      expect.objectContaining({
        tools: ['read', 'mcp__context7', 'mcp', 'custom_tool'],
        disallowedTools: ['other_tool'],
      }),
      expect.objectContaining({ tools: ['mcp__context7'] }),
    ]);
    expect(readFileSync(worker, 'utf8')).toContain('skills: ["custom-skill"]');
    expect(readFileSync(worker, 'utf8')).toContain(
      'model: custom/model\neffort: high',
    );
    expect(readFileSync(custom, 'utf8')).toBe(userOwned);
    const backups = () =>
      readdirSync(agents)
        .filter((name) => name.includes('.bak-'))
        .sort();
    const firstBackups = backups();
    expect(firstBackups).toEqual([
      expect.stringMatching(/^thoth-oracle\.md\.bak-/),
      expect.stringMatching(/^thoth-worker\.md\.bak-/),
    ]);
    expect(
      firstBackups.map((name) => readFileSync(join(agents, name), 'utf8')),
    ).toEqual([onlyAliases, original]);
    expect(syncPiSpecialists(options)).toMatchObject({
      success: true,
      changed: [],
    });
    expect(backups()).toEqual(firstBackups);
  });

  test.each([
    {
      label:
        'preserves explicitly denied aliases if the proxy would widen access',
      tools: ['read', 'mcp__context7__query_docs'],
      deny: 'mcp__context7__query_docs',
      conflict: true,
    },
    {
      label: 'preserves the resolve alias when the query alias is denied',
      tools: ['read', 'mcp__context7__resolve_library_id'],
      deny: 'mcp__context7__query_docs',
      conflict: true,
    },
    {
      label: 'preserves the query alias when the resolve alias is denied',
      tools: ['read', 'mcp__context7__query_docs'],
      deny: 'mcp__context7__resolve_library_id',
      conflict: true,
    },
    {
      label:
        'migrates when the proxy was already granted despite a sibling alias denial',
      tools: ['mcp__context7', 'read', 'mcp__context7__query_docs'],
      deny: 'mcp__context7__resolve_library_id',
      expected: ['mcp__context7', 'read'],
    },
    {
      label: 'preserves the definition when a newly introduced proxy is denied',
      tools: ['read', 'mcp__context7__query_docs'],
      deny: 'mcp__context7',
      conflict: true,
    },
  ])('$label', ({ tools, deny, conflict, expected }) => {
    const options = fixture();
    const worker = join(options.piRoot, 'agents/thoth-worker.md');
    const original = `---
name: thoth-worker
managed-by: thoth-agents
tools: "${tools.join(', ')}"
disallowed_tools: "${deny}"
---
Keep this exact file on conflict.
`;
    writeDefinition(worker, original);
    const librarian = join(options.piRoot, 'agents/thoth-librarian.md');
    const retired = librarianDefinition('tools: "custom_tool"\n');
    if (conflict) writeDefinition(librarian, retired);
    const result = syncPiSpecialists(options);
    expect(result.success).toBe(true);
    if (conflict) {
      expect(result.changed).not.toContain(worker);
      expect(readFileSync(worker, 'utf8')).toBe(original);
      expect(readFileSync(librarian, 'utf8')).toBe(retired);
      expect(result.diagnostics).toContainEqual(
        expect.stringContaining(`${deny} is explicitly denied`),
      );
    } else {
      expect(result.diagnostics).toEqual([]);
      expect(
        readPiToolConfig(options.piRoot, ['worker']).roles[0],
      ).toMatchObject({
        tools: expected,
        disallowedTools: deny.split(', '),
      });
    }
  });

  test.each([
    'agents',
    'subagents',
  ])('keeps edited %s and numbered backups inert across sync and editor save', (dir) => {
    const options = fixture();
    const worker = join(options.piRoot, 'agents/thoth-worker.md');
    const live = join(options.piRoot, dir, 'thoth-librarian.md');
    syncPiSpecialists(options);
    const retired = librarianDefinition(
      'tools: private_docs\ndisallowed_tools: read\nmodel: private/model\n',
    );
    writeDefinition(
      worker,
      '---\nname: thoth-worker\nmanaged-by: thoth-agents\nmodel: keep/model\ntools: read\n---\n',
    );
    writeDefinition(live, retired);
    writeDefinition(`${live}.bak`, shippedLibrarian());
    writeDefinition(`${live}.bak.2`, librarianDefinition('tools: secret\n'));
    const result = syncPiSpecialists(options);
    expect(result.success).toBe(true);
    expect(readFileSync(live, 'utf8')).toBe(retired);
    expect(readFileSync(`${live}.bak`, 'utf8')).toBe(shippedLibrarian());
    expect(result.diagnostics.join(' ')).toContain(`${live}.bak.2`);
    expect(readPiToolConfig(options.piRoot, ['worker']).roles[0]).toMatchObject(
      { tools: ['read'] },
    );
    expect(readFileSync(worker, 'utf8')).toContain('model: keep/model');
    expect(readFileSync(worker, 'utf8')).not.toMatch(
      /private|secret|disallowed_tools|librarian/,
    );
    expect(
      savePiToolConfig(readPiToolConfig(options.piRoot, ['worker']), [
        { role: 'worker', tools: ['grep'] },
      ]).success,
    ).toBe(true);
    syncPiSpecialists(options);
    expect(
      readPiToolConfig(options.piRoot, ['worker']).roles[0]?.tools,
    ).toEqual(['grep']);
    expect(syncPiSpecialists(options).changed).toEqual([]);
  });
  test.each([
    ['unowned', '---\nname: thoth-worker\n---\n'],
    [
      'malformed YAML',
      '---\nname: thoth-worker\nmanaged-by: thoth-agents\ntools: [\n---\n',
    ],
    [
      'malformed native definition',
      '---\nname: false\nmanaged-by: thoth-agents\ntools: read\n---\n',
    ],
  ])('keeps a live source and does not touch the %s Worker target', (_kind, current) => {
    const options = fixture();
    const target = join(options.piRoot, 'subagents/thoth-librarian.md');
    const worker = join(options.piRoot, 'agents/thoth-worker.md');
    const live = librarianDefinition('tools: new_tool\n');
    writeDefinition(target, live);
    writeDefinition(worker, current);
    const result = syncPiSpecialists(options);
    expect([...result.diagnostics, result.error].join(' ')).toMatch(
      /unowned|malformed/i,
    );
    expect(readFileSync(target, 'utf8')).toBe(live);
    expect(readFileSync(worker, 'utf8')).toBe(current);
  });

  test('keeps native-invalid retired definitions unchanged and diagnoses unsafe backups', () => {
    const options = fixture();
    const live = join(options.piRoot, 'subagents/thoth-librarian.md');
    const backup = `${live}.bak`;
    const retired = librarianDefinition('tools: powershell\n').replace(
      'name: thoth-librarian',
      'name: false',
    );
    writeDefinition(live, retired);
    writeDefinition(backup, 'not owned');
    const result = syncPiSpecialists(options);
    expect(result.diagnostics).toEqual(
      expect.arrayContaining([
        expect.stringContaining(`(${live})`),
        expect.stringContaining(`(${backup}): backup is unowned`),
      ]),
    );
    expect(readFileSync(live, 'utf8')).toBe(retired);
    expect(readFileSync(backup, 'utf8')).toBe('not owned');
  });

  test('native specialists respect overlays, denials and child exclusions with the shipped tools', () => {
    const options = fixture();
    vi.stubEnv('PI_CODING_AGENT_DIR', options.piRoot);
    for (const artifact of piAdapter.render({ projectRoot: process.cwd() })
      .artifacts)
      writeDefinition(
        join(options.packageRoot, 'pi', artifact.path),
        String(artifact.content),
      );
    const cwd = options.packageRoot;
    writeDefinition(
      join(cwd, '.pi/subagents.json'),
      JSON.stringify({
        agents: {
          'thoth-designer': { tools: { add: ['*'] } },
          'thoth-worker': {
            tools: { add: ['subagent_*'], remove: ['web_search'] },
          },
        },
      }),
    );
    expect(syncPiSpecialists(options).success).toBe(true);
    const agents = loadSubagents(cwd);
    expect(agents.map(({ name }) => name).sort()).toEqual([
      'thoth-explorer',
      'thoth-oracle',
      'thoth-worker',
    ]);
    for (const agent of agents) {
      const tools = resolveEffectiveToolSelection(
        agent.tools,
        ['read', 'subagent_run', 'custom_ungranted'],
        agent.disallowed_tools ?? [],
        true,
        true,
        agent.toolOverlay,
      );
      expect(tools).not.toContain('subagent_run');
      expect(tools).not.toContain('custom_ungranted');
      if (agent.name === 'thoth-explorer') {
        expect(tools).toEqual(
          expect.arrayContaining([
            'web_search',
            'fetch_content',
            'mcp__context7',
          ]),
        );
        expect(tools).not.toContain('edit');
        expect(tools).not.toContain('write');
      } else if (agent.name === 'thoth-worker') {
        expect(tools).toEqual(expect.arrayContaining(['edit', 'write']));
        for (const t of ['web_search', 'fetch_content', 'mcp__context7'])
          expect(tools).not.toContain(t);
      } else
        for (const tool of [
          'ask_orchestrator',
          'write',
          'edit',
          'mcp',
          'fetch_content',
        ])
          expect(tools).not.toContain(tool);
    }
  });

  test('native project tool editor preserves retired aliases without replaying them on sync', () => {
    const options = fixture();
    vi.stubEnv('PI_CODING_AGENT_DIR', options.piRoot);
    const cwd = options.packageRoot;
    const overlay = join(cwd, '.pi/subagents.json');
    const retired = {
      model: 'private/model',
      tools: { add: ['private_docs'], remove: ['read'] },
    };
    writeDefinition(
      overlay,
      JSON.stringify({
        agents: {
          librarian: retired,
          'thoth-librarian': retired,
          'thoth-explorer': retired,
          'thoth-designer': retired,
        },
      }),
    );
    const scoped = { ...options, projectRoots: [join(cwd, '.pi/agents')] };
    syncPiSpecialists(scoped);
    const result = saveProjectToolsConfig(readToolsConfig(cwd), [
      {
        role: 'thoth-worker',
        tools: [],
        overlay: { add: ['project_only'], remove: ['bash'] },
      },
    ]);
    expect(result.success, result.error).toBe(true);
    const before = readFileSync(overlay, 'utf8');
    expect(JSON.parse(before).agents).toEqual({
      librarian: retired,
      'thoth-librarian': retired,
      'thoth-explorer': retired,
      'thoth-designer': retired,
      'thoth-worker': { tools: { add: ['project_only'], remove: ['bash'] } },
    });
    expect(syncPiSpecialists(scoped).diagnostics.join(' ')).toContain(overlay);
    expect(readFileSync(overlay, 'utf8')).toBe(before);
  });

  test('reports the ignored retired project overlay without rewriting it', () => {
    const options = fixture();
    const projectRoot = join(options.packageRoot, '.pi');
    const overlay = join(projectRoot, 'subagents.json');
    mkdirSync(projectRoot);
    const content = JSON.stringify({
      agents: {
        'thoth-librarian': { model: 'ignored/model', tools: ['read'] },
        'thoth-explorer': { tools: ['grep'] },
        'thoth-designer': { tools: ['*'] },
      },
    });
    writeFileSync(overlay, content);
    const result = syncPiSpecialists({
      ...options,
      projectRoots: [join(projectRoot, 'agents')],
    });
    expect(result.success).toBe(true);
    expect(result.diagnostics).toEqual([
      expect.stringMatching(/librarian.*designer.*not transferred/),
    ]);
    expect(readFileSync(overlay, 'utf8')).toBe(content);
  });

  test.each([
    ['agents', 'unedited'],
    ['agents', 'unowned'],
    ['subagents', 'unedited'],
    ['subagents', 'unowned'],
  ] as const)('preflights and retires the previous Pi definition in %s (%s)', (dir, kind) => {
    const options = fixture();
    const target = join(options.piRoot, dir, 'thoth-librarian.md');
    const worker = join(options.piRoot, 'agents', 'thoth-worker.md');
    mkdirSync(dirname(target), { recursive: true });
    const shipped = readFileSync(
      new URL('./fixtures/pi-v0.18-retired-librarian.md', import.meta.url),
      'utf8',
    );
    const content =
      kind === 'unedited'
        ? shipped
        : shipped.replace('managed-by: thoth-agents', 'managed-by: operator');
    writeFileSync(target, content);
    const result = syncPiSpecialists(options);
    if (kind === 'unowned') {
      expect(result).toMatchObject({
        success: false,
        changed: [],
        conflicts: [target],
      });
      expect(existsSync(worker)).toBe(false);
    } else {
      expect(result.success).toBe(true);
      expect(existsSync(worker)).toBe(true);
    }
    if (kind === 'unedited') expect(existsSync(target)).toBe(false);
    else expect(readFileSync(target, 'utf8')).toBe(content);
    if (kind === 'unedited') {
      expect(readFileSync(`${target}.bak`, 'utf8')).toBe(shipped);
      expect(syncPiSpecialists(options)).toMatchObject({
        changed: [],
        diagnostics: [],
      });
    } else expect(existsSync(`${target}.bak`)).toBe(false);
  });

  test.each([
    'read, bash, grep, find, ls, mem_recall, mem_get, codemode',
    'read, grep',
  ])('never expands an explicit Worker list even when it matches a legacy default (%s)', (tools) => {
    const options = fixture();
    const asset = piAdapter
      .render({ projectRoot: process.cwd() })
      .artifacts.find(({ path }) => path === 'agents/thoth-worker.md');
    const bundled = String(asset?.content);
    writeFileSync(
      join(options.packageRoot, 'pi', 'agents', 'thoth-worker.md'),
      bundled,
    );
    const target = join(options.piRoot, 'agents', 'thoth-worker.md');
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bundled.replace(/^tools:.*$/m, `tools: "${tools}"`));
    expect(syncPiSpecialists(options).success).toBe(true);
    const installed = readFileSync(target, 'utf8');
    if (tools === 'read, grep')
      expect(installed).toContain(`tools: "${tools}"`);
    else expect(installed).toContain(`tools: "${migratedPreMergeTools}"`);
  });

  test('does not restore bundled tools after a recorded migration and operator removal', () => {
    const options = fixture();
    const worker = join(options.piRoot, 'agents/thoth-worker.md');
    const backup = join(options.piRoot, 'agents/thoth-librarian.md.bak');
    const bundled = readFileSync(
      new URL('../../pi/agents/thoth-worker.md', import.meta.url),
      'utf8',
    );
    writeDefinition(
      join(options.packageRoot, 'pi/agents/thoth-worker.md'),
      bundled,
    );
    syncPiSpecialists(options);
    const retired = librarianDefinition('tools: private_docs\n');
    writeDefinition(backup, retired);
    writeDefinition(
      worker,
      bundled.replace(
        /^tools:.*$/m,
        `tools: "${preMergeWorkerTools}"\n${markerFor(retired)}`,
      ),
    );
    expect(syncPiSpecialists(options)).toMatchObject({
      success: true,
      changed: [worker],
      diagnostics: [expect.stringContaining(backup)],
    });
    expect(
      readPiToolConfig(options.piRoot, ['worker']).roles[0]?.tools,
    ).toEqual(migratedPreMergeTools.split(', '));
  });

  test('does not add bundled tools to an unmarked Worker', () => {
    const options = fixture();
    const worker = join(options.piRoot, 'agents/thoth-worker.md');
    const bundled = readFileSync(
      new URL('../../pi/agents/thoth-worker.md', import.meta.url),
      'utf8',
    );
    writeDefinition(
      join(options.packageRoot, 'pi/agents/thoth-worker.md'),
      bundled,
    );
    writeDefinition(
      worker,
      bundled.replace(
        /^tools:.*$/m,
        `tools: "${preMergeWorkerTools}"\ndisallowed_tools: web_search`,
      ),
    );

    const result = syncPiSpecialists(options);
    expect(result).toMatchObject({
      success: true,
      diagnostics: [],
    });
    expect(readPiToolConfig(options.piRoot, ['worker']).roles[0]).toMatchObject(
      {
        tools: migratedPreMergeTools.split(', '),
        disallowedTools: ['web_search'],
      },
    );
  });

  test.each([
    `tools: "${preMergeWorkerTools}"\n`,
    '',
  ])('preserves Worker restrictions while retiring unchanged Librarian (installed tools: %j)', (installedTools) => {
    const options = fixture();
    const worker = join(options.piRoot, 'agents/thoth-worker.md');
    const librarian = join(options.piRoot, 'agents/thoth-librarian.md');
    const bundled = readFileSync(
      new URL('../../pi/agents/thoth-worker.md', import.meta.url),
      'utf8',
    );
    const original = bundled.replace(
      /^tools:.*$/m,
      `${installedTools}disallowed_tools: mcp__context7__query_docs`,
    );
    const retired = shippedLibrarian();
    writeDefinition(
      join(options.packageRoot, 'pi/agents/thoth-worker.md'),
      bundled,
    );
    writeDefinition(worker, original);
    writeDefinition(librarian, retired);

    const result = syncPiSpecialists(options);
    expect(result.success).toBe(true);
    expect(result.changed).toContain(librarian);
    expect(readFileSync(`${librarian}.bak`, 'utf8')).toBe(retired);
    if (installedTools)
      expect(
        readPiToolConfig(options.piRoot, ['worker']).roles[0],
      ).toMatchObject({
        tools: migratedPreMergeTools.split(', '),
        disallowedTools: ['mcp__context7__query_docs'],
      });
    else {
      expect(readFileSync(worker, 'utf8')).not.toMatch(/^tools:/m);
      expect(readFileSync(worker, 'utf8')).toContain(
        'disallowed_tools: "mcp__context7__query_docs"',
      );
    }
  });

  test('recommends project tool overlays when project definitions may shadow globals', () => {
    const options = fixture();
    const projectRoot = join(options.packageRoot, '.pi', 'agents');
    mkdirSync(projectRoot, { recursive: true });
    const result = syncPiSpecialists({
      ...options,
      projectRoots: [projectRoot, join(options.packageRoot, 'missing')],
    });
    expect(result.success).toBe(true);
    expect(result.diagnostics).toEqual([
      `Project-local Pi specialists may shadow package-owned global definitions: ${projectRoot}. Prefer the project tool overlay in .pi/subagents.json (agents.<name>.tools); use /subagents-tools Project scope and c to convert a shadowing copy.`,
    ]);
  });

  test.each([
    ['openai-codex/gpt-6-astra', 'medium', 'openai-codex/gpt-6.2-sol', 'xhigh'],
    ['openai-codex/gpt-6.1-sol', 'xhigh', 'openai-codex/gpt-6.2-sol', 'xhigh'],
    ['openai-codex/gpt-6.1-sol', 'high', 'openai-codex/gpt-6.1-sol', 'high'],
    ['custom/model', 'medium', 'custom/model', 'medium'],
    ['openai-codex/gpt-6-astra', 'high', 'openai-codex/gpt-6-astra', 'high'],
    [
      'openai-codex/gpt-6-astra',
      undefined,
      'openai-codex/gpt-6-astra',
      undefined,
    ],
  ])('sync compares the complete Pi legacy pair %s / %s', (model, effort, expectedModel, expectedEffort) => {
    const options = fixture();
    for (const artifact of piAdapter.render({ projectRoot: process.cwd() })
      .artifacts)
      writeFileSync(
        join(options.packageRoot, 'pi', artifact.path),
        String(artifact.content),
      );
    const target = join(options.piRoot, 'agents', 'thoth-oracle.md');
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(
      target,
      `---
name: thoth-oracle
managed-by: thoth-agents
model: "${model}"
${
  effort === undefined
    ? ''
    : `effort: "${effort}"
`
}tools: "read"
---
Old body.
`,
    );
    for (let sync = 0; sync < 2; sync++) {
      expect(syncPiSpecialists(options).success).toBe(true);
      const role = readPiModelConfig(options.piRoot, ['oracle']).roles[0];
      expect(role.model).toBe(expectedModel);
      expect(role.effort).toEqual(
        expectedEffort === undefined
          ? { kind: 'inherit' }
          : { kind: 'effort', value: expectedEffort },
      );
      expect(readFileSync(target, 'utf8')).toContain('tools: "read"');
    }
  });

  test.each([
    ['oracle', 'gpt-6-astra', 'medium', 'gpt-6.2-sol', 'xhigh'],
    ['worker', 'gpt-6-luna', 'max', 'gpt-6-luna', 'max'],
  ] as const)('advances legacy Pi %s with thinking migration', (role, model, thinking, expectedModel, expectedEffort) => {
    const options = fixture();
    for (const artifact of piAdapter.render({ projectRoot: process.cwd() })
      .artifacts)
      writeFileSync(
        join(options.packageRoot, 'pi', artifact.path),
        String(artifact.content),
      );
    const target = join(options.piRoot, 'agents', `thoth-${role}.md`);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(
      target,
      `---
name: thoth-${role}
managed-by: thoth-agents
model: 'openai-codex/${model}'
thinking: ${thinking}
---
Old body.
`,
    );
    expect(syncPiSpecialists(options).success).toBe(true);
    const current = readPiModelConfig(options.piRoot, [role]).roles[0];
    expect(current.model).toBe(`openai-codex/${expectedModel}`);
    expect(current.effort).toEqual({ kind: 'effort', value: expectedEffort });
    expect(readFileSync(target, 'utf8')).not.toMatch(/^thinking:/m);
    expect(syncPiSpecialists(options).changed).toEqual([]);
  });

  test('adds packaged model to old definitions without treating body examples as overrides or filling absent effort', () => {
    const options = fixture();
    for (const artifact of piAdapter.render({ projectRoot: process.cwd() })
      .artifacts) {
      writeFileSync(
        join(options.packageRoot, 'pi', artifact.path),
        String(artifact.content),
      );
    }
    const target = join(options.piRoot, 'agents', 'thoth-worker.md');
    mkdirSync(join(options.piRoot, 'agents'), { recursive: true });
    writeFileSync(
      target,
      '---\nname: thoth-worker\nmanaged-by: thoth-agents\n---\nExample:\nmodel: example/model\nthinking: high\n',
    );
    expect(syncPiSpecialists(options).success).toBe(true);
    const content = readFileSync(target, 'utf8');
    expect(content).toContain('model: "openai-codex/gpt-6-luna"');
    expect(content).not.toMatch(/^effort:/m);
    expect(syncPiSpecialists(options).changed).toEqual([]);
  });

  test.each([
    'task',
    'background',
    'unsupported',
    'true',
    '[task]',
  ])('drops legacy mode %s on sync while preserving other overrides and applying missing defaults', (mode) => {
    const options = fixture();
    for (const artifact of piAdapter.render({ projectRoot: process.cwd() })
      .artifacts) {
      writeFileSync(
        join(options.packageRoot, 'pi', artifact.path),
        String(artifact.content),
      );
    }
    const agents = join(options.piRoot, 'agents');
    mkdirSync(agents, { recursive: true });
    const worker = join(agents, 'thoth-worker.md');
    writeFileSync(
      worker,
      `---\nname: thoth-worker\nmanaged-by: thoth-agents\nmodel: custom/model\neffort: max\nsubagent_mode: ${mode}\ntools: [retired_extension, read]\ndisallowed_tools: [bash]\nskills: [tdd]\n---\nCustom instructions.\n`,
    );
    const oracle = join(agents, 'thoth-oracle.md');
    writeFileSync(
      oracle,
      '---\nname: thoth-oracle\nmanaged-by: thoth-agents\n---\nOld instructions.\n',
    );

    const synchronized = syncPiSpecialists(options);
    expect(synchronized.success).toBe(true);
    expect(synchronized.diagnostics).toEqual([]);
    const workerContent = readFileSync(worker, 'utf8');
    expect(workerContent).toContain('tools: "retired_extension, read"');
    expect(workerContent).not.toMatch(/^subagent_mode:/m);
    expect(workerContent).toContain('disallowed_tools: "bash"');
    expect(workerContent).toContain('skills: ["tdd"]');
    expect(workerContent).toContain('model: custom/model');
    expect(workerContent).toContain('effort: max');
    const oracleContent = readFileSync(oracle, 'utf8');
    expect(oracleContent).not.toMatch(/^tools:/m);
    expect(oracleContent).not.toMatch(/^subagent_mode:/m);
    expect(syncPiSpecialists(options).changed).toEqual([]);
  });

  test.each([
    ['', ['todo', 'AskClaude']],
    ['disallowed_tools: ""', []],
    ['disallowed_tools: []', []],
    [
      'disallowed_tools: "read, ask_orchestrator"',
      ['read', 'ask_orchestrator'],
    ],
    [
      'disallowed_tools:\n  - read\n  - ask_orchestrator',
      ['read', 'ask_orchestrator'],
    ],
  ])('preserves operator disallowed_tools or applies package value with custom tools: %s', (override, expected) => {
    const options = fixture();
    const target = join(options.piRoot, 'agents', 'thoth-worker.md');
    const source = join(options.packageRoot, 'pi', 'agents', 'thoth-worker.md');
    writeFileSync(
      source,
      '---\nname: thoth-worker\nmanaged-by: thoth-agents\ndisallowed_tools: "todo, AskClaude"\n---\nNew body.\n',
    );
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(
      target,
      `---\nname: thoth-worker\nmanaged-by: thoth-agents\ntools: "*"\n${override}\n---\nOld body.\n`,
    );
    const result = syncPiSpecialists(options);
    expect(result.success).toBe(true);
    expect(result.diagnostics).toEqual([]);
    expect(readPiToolConfig(options.piRoot, ['worker']).roles[0]).toMatchObject(
      { tools: ['*'], disallowedTools: expected },
    );
    expect(readFileSync(target, 'utf8')).toContain('New body.');
    expect(syncPiSpecialists(options).changed).toEqual([]);
  });

  test.each([
    'true',
    '42',
    'null',
    '{read: true}',
    '[read, 42]',
    '[[read]]',
    '"read*"',
    `"'mem_recall'"`,
    '["tool?"]',
  ])('leaves malformed disallowed_tools %s unchanged with a diagnostic', (value) => {
    const options = fixture();
    const target = join(options.piRoot, 'agents', 'thoth-worker.md');
    mkdirSync(dirname(target), { recursive: true });
    const original = `---\nname: thoth-worker\nmanaged-by: thoth-agents\ntools: "*, AskCodex"\ndisallowed_tools: ${value}\n---\nKeep exactly.\n`;
    writeFileSync(target, original);
    const result = syncPiSpecialists(options);
    expect(result.success).toBe(true);
    expect(result.changed).not.toContain(target);
    expect(result.diagnostics.join('\n')).toMatch(/worker.*disallowed_tools/i);
    expect(readFileSync(target, 'utf8')).toBe(original);
  });

  test.each([
    { role: 'worker' as const, tools: ['*'], disallowedTools: [] },
    {
      role: 'worker' as const,
      tools: ['read', '*', 'agent_browser_*', 'retired_tool'],
      disallowedTools: [],
    },
    {
      role: 'oracle' as const,
      tools: ['agent_browser_*', 'read'],
      disallowedTools: ['ask_orchestrator'],
    },
  ])('retains operator tools $tools and applies the package denial for $role', ({
    role,
    tools,
    disallowedTools,
  }) => {
    const options = fixture();
    for (const artifact of piAdapter.render({ projectRoot: process.cwd() })
      .artifacts) {
      writeFileSync(
        join(options.packageRoot, 'pi', artifact.path),
        String(artifact.content),
      );
    }
    const target = join(options.piRoot, 'agents', `thoth-${role}.md`);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(
      target,
      `---\nname: thoth-${role}\nmanaged-by: thoth-agents\nmodel: custom/model\n---\nOld instructions.\n`,
    );

    const save = savePiToolConfig(readPiToolConfig(options.piRoot, [role]), [
      { role, tools },
    ]);
    expect(save.success).toBe(true);

    const synchronized = syncPiSpecialists(options);
    expect(synchronized.success).toBe(true);
    expect(synchronized.changed).toContain(target);
    expect(readFileSync(target, 'utf8')).toContain(
      `tools: ${JSON.stringify(tools.join(', '))}`,
    );
    expect(readPiToolConfig(options.piRoot, [role]).roles[0]).toMatchObject({
      tools,
      disallowedTools,
    });
    expect(syncPiSpecialists(options).changed).toEqual([]);
  });

  test.each([
    '"@active"',
    '["@active"]',
    '[read, "@active"]',
    '["*", "@active"]',
  ])('rejects removed @active override %s during synchronization without rewriting it', (value) => {
    const options = fixture();
    for (const artifact of piAdapter.render({ projectRoot: process.cwd() })
      .artifacts) {
      writeFileSync(
        join(options.packageRoot, 'pi', artifact.path),
        String(artifact.content),
      );
    }
    const target = join(options.piRoot, 'agents', 'thoth-worker.md');
    mkdirSync(dirname(target), { recursive: true });
    const original = `---\nname: thoth-worker\nmanaged-by: thoth-agents\nmodel: custom/model\neffort: high\ntools: ${value}\nother-setting: keep\n---\nKeep this exact body.\n`;
    writeFileSync(target, original);

    const result = syncPiSpecialists(options);

    expect(result.success).toBe(true);
    expect(result.changed).not.toContain(target);
    expect(result.diagnostics.join('\n')).toMatch(/worker.*@active.*exact/i);
    expect(readFileSync(target, 'utf8')).toBe(original);
    expect(() => readPiToolConfig(options.piRoot, ['worker'])).toThrow(
      /@active.*exact/i,
    );
    const repeat = syncPiSpecialists(options);
    expect(repeat.changed).toEqual([]);
    expect(repeat.diagnostics.join('\n')).toMatch(/worker.*@active.*exact/i);
    expect(readFileSync(target, 'utf8')).toBe(original);
  });

  test('leaves malformed tool overrides unchanged with diagnostics', () => {
    const options = fixture();
    for (const artifact of piAdapter.render({ projectRoot: process.cwd() })
      .artifacts) {
      writeFileSync(
        join(options.packageRoot, 'pi', artifact.path),
        String(artifact.content),
      );
    }
    const target = join(options.piRoot, 'agents', 'thoth-worker.md');
    mkdirSync(dirname(target), { recursive: true });
    const legacy =
      '---\nname: thoth-worker\nmanaged-by: thoth-agents\nmodel: custom/model\ntools: "read,"\n---\nKeep this exact file.\n';
    writeFileSync(target, legacy);

    const result = syncPiSpecialists(options);
    expect(result.error).toBeUndefined();
    expect(result.diagnostics.join(' ')).toMatch(/worker.*invalid.*tool/i);
    expect(readFileSync(target, 'utf8')).toBe(legacy);
  });

  test.each([
    {
      role: 'worker',
      fields: 'defaults: &defaults [read]\ntools: *defaults',
      diagnostic: /worker.*anchors|worker.*aliases/i,
    },
    {
      role: 'worker',
      fields: 'tools: read\n"tools" : [bash]',
      diagnostic: /worker.*duplicate.*tools/i,
    },
    {
      role: 'oracle',
      fields: 'tools: read\n  - bash',
      diagnostic: /oracle.*tools.*continuation/i,
    },
    {
      role: 'oracle',
      fields: 'disallowed_tools: read\n"disallowed_tools" : bash',
      diagnostic: /oracle.*duplicate.*disallowed_tools/i,
    },
    {
      role: 'oracle',
      fields: 'tools:\n  - read\n    - bash',
      diagnostic: /oracle.*tools.*continuation/i,
    },
  ] as const)('preserves malformed semantic tool fields byte-for-byte with diagnostics ($role: $fields)', (item) => {
    const options = fixture();
    for (const artifact of piAdapter.render({ projectRoot: process.cwd() })
      .artifacts) {
      writeFileSync(
        join(options.packageRoot, 'pi', artifact.path),
        String(artifact.content),
      );
    }
    const target = join(options.piRoot, 'agents', `thoth-${item.role}.md`);
    mkdirSync(dirname(target), { recursive: true });
    const content = `---
name: thoth-${item.role}
managed-by: thoth-agents
${item.fields}
---
Keep this exact file.
`;
    writeFileSync(target, content);
    const result = syncPiSpecialists(options);
    expect(result.success).toBe(true);
    expect(result.changed).not.toContain(target);
    expect(result.diagnostics.join('\n')).toMatch(item.diagnostic);
    expect(readFileSync(target, 'utf8')).toBe(content);
  });

  test.each([
    {
      role: 'worker',
      fields: '"\\u0074ools": [read]',
      accepted: 'tools: "read"',
    },
    {
      role: 'worker',
      fields: 'tools: read\n"\\u0074ools" : [bash]',
      diagnostic: /worker.*duplicate.*tools/i,
    },
    {
      role: 'oracle',
      fields: '"disallowed_\\u0074ools": bash',
      accepted: 'disallowed_tools: "bash"',
    },
    {
      role: 'oracle',
      fields: 'disallowed_tools: read\n? disallowed_tools\n: bash',
      diagnostic: /oracle.*duplicate.*disallowed_tools/i,
    },
    {
      role: 'oracle',
      fields: 'tools: read\n# comment\n  - bash',
      diagnostic: /oracle.*Invalid Pi specialist YAML frontmatter/i,
    },
  ] as const)('sync interprets escaped semantic keys and refuses ambiguous duplicates ($role: $fields)', (item) => {
    const options = fixture();
    for (const artifact of piAdapter.render({ projectRoot: process.cwd() })
      .artifacts) {
      writeFileSync(
        join(options.packageRoot, 'pi', artifact.path),
        String(artifact.content),
      );
    }
    const target = join(options.piRoot, 'agents', `thoth-${item.role}.md`);
    mkdirSync(dirname(target), { recursive: true });
    const content = `---
name: thoth-${item.role}
managed-by: thoth-agents
${item.fields}
---
Keep this exact file.
`;
    writeFileSync(target, content);
    const result = syncPiSpecialists(options);
    expect(result.success).toBe(true);
    if ('diagnostic' in item) {
      expect(result.changed).not.toContain(target);
      expect(result.diagnostics.join('\n')).toMatch(item.diagnostic);
      expect(readFileSync(target, 'utf8')).toBe(content);
    } else {
      expect(result.changed).toContain(target);
      expect(readFileSync(target, 'utf8')).toContain(item.accepted);
    }
  });

  test('sync refuses unsupported YAML tags without rewriting the file', () => {
    const options = fixture();
    for (const artifact of piAdapter.render({ projectRoot: process.cwd() })
      .artifacts) {
      writeFileSync(
        join(options.packageRoot, 'pi', artifact.path),
        String(artifact.content),
      );
    }
    const target = join(options.piRoot, 'agents', 'thoth-worker.md');
    mkdirSync(dirname(target), { recursive: true });
    const original =
      '---\nname: thoth-worker\nmanaged-by: thoth-agents\ntools: !!seq [read]\n---\nKeep this exact file.\n';
    writeFileSync(target, original);

    const result = syncPiSpecialists(options);

    expect(result.success).toBe(true);
    expect(result.diagnostics.join('\n')).toMatch(/worker.*YAML tags/i);
    expect(readFileSync(target, 'utf8')).toBe(original);
  });

  test('sync retains every multiline tool item across column-zero comments', () => {
    const options = fixture();
    for (const artifact of piAdapter.render({ projectRoot: process.cwd() })
      .artifacts) {
      writeFileSync(
        join(options.packageRoot, 'pi', artifact.path),
        String(artifact.content),
      );
    }
    const target = join(options.piRoot, 'agents', 'thoth-worker.md');
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(
      target,
      '---\nname: thoth-worker\nmanaged-by: thoth-agents\ntools:\n  - read\n# comment between items\n  - bash\n---\nKeep this exact file.\n',
    );

    const result = syncPiSpecialists(options);

    expect(result.success).toBe(true);
    expect(result.error).toBeUndefined();
    const content = readFileSync(target, 'utf8');
    expect(content).toContain('tools: "read, bash"');
    expect(content).not.toContain('  - bash');
    expect(result.diagnostics).toEqual([]);
  });

  test('materializes exactly three package-owned specialists idempotently', () => {
    const options = fixture();
    expect(PI_SPECIALIST_NAMES).toEqual([
      'thoth-explorer',
      'thoth-oracle',
      'thoth-worker',
    ]);
    expect(syncPiSpecialists(options)).toMatchObject({
      success: true,
      changed: expect.any(Array),
    });
    expect(syncPiSpecialists(options)).toMatchObject({
      success: true,
      changed: [],
    });
  });
  test('preserves supported model and effort state on attributable updates', () => {
    const options = fixture();
    writeFileSync(
      join(options.packageRoot, 'pi', 'agents', 'thoth-worker.md'),
      '---\nname: thoth-worker\nmanaged-by: thoth-agents\nmodel: "openai-codex/gpt-5.6-sol"\neffort: "medium"\n---\nfresh\n',
    );
    const target = join(options.piRoot, 'agents', 'thoth-worker.md');
    mkdirSync(join(options.piRoot, 'agents'), { recursive: true });
    writeFileSync(
      target,
      '---\nname: thoth-worker\nmanaged-by: thoth-agents\nmodel: custom/model\neffort: high\n---\nstale\n',
    );
    expect(syncPiSpecialists(options).success).toBe(true);
    expect(readFileSync(target, 'utf8')).toContain('model: custom/model');
    expect(readFileSync(target, 'utf8')).toContain('effort: high');
  });

  test('refreshes packaged model-family fields while keeping operator header fields', () => {
    const options = fixture();
    writeFileSync(
      join(options.packageRoot, 'pi', 'agents', 'thoth-worker.md'),
      '---\nname: thoth-worker\nmanaged-by: thoth-agents\nmodel: "openai-codex/gpt-5.6-sol"\neffort: "medium"\nmodel_family_claude: "<model-profile family=\\"claude\\">\\n- new\\n</model-profile>"\n---\nfresh\n',
    );
    const target = join(options.piRoot, 'agents', 'thoth-worker.md');
    mkdirSync(join(options.piRoot, 'agents'), { recursive: true });
    writeFileSync(
      target,
      '---\nname: thoth-worker\nmanaged-by: thoth-agents\nmodel: custom/model\neffort: high\nmodel_family_claude: "<model-profile family=\\"claude\\">\\n- old\\n</model-profile>"\nmodel_family_openai: "stale"\n---\nstale\n',
    );
    expect(syncPiSpecialists(options).success).toBe(true);
    const refreshed = readFileSync(target, 'utf8');
    expect(refreshed).toContain('model: custom/model');
    expect(refreshed).toContain('effort: high');
    expect(refreshed).toContain('- new');
    expect(refreshed).not.toContain('- old');
    expect(refreshed).not.toContain('model_family_openai');
    expect(refreshed).toMatch(/---\nfresh\n$/);
  });

  test('preserves max and inheritance across edit, sync, and model reread', () => {
    const options = fixture();
    for (const artifact of piAdapter.render({ projectRoot: process.cwd() })
      .artifacts) {
      writeFileSync(
        join(options.packageRoot, 'pi', artifact.path),
        String(artifact.content),
      );
    }
    expect(syncPiSpecialists(options).success).toBe(true);

    const target = join(options.piRoot, 'agents', 'thoth-worker.md');
    const snapshot = readPiModelConfig(options.piRoot);
    const edited = savePiModelConfig(snapshot, [
      {
        role: 'worker',
        model: 'provider/chosen',
        availableEfforts: ['max'],
        effort: { kind: 'effort', value: 'max' },
      },
    ]);
    expect(edited.success).toBe(true);

    const editedContent = readFileSync(target, 'utf8');
    writeFileSync(
      target,
      editedContent.replace(
        'effort: "max"',
        'thinking: "max"\ndefaultContext: fresh',
      ),
    );
    const packageWorker = join(
      options.packageRoot,
      'pi',
      'agents',
      'thoth-worker.md',
    );
    writeFileSync(
      packageWorker,
      readFileSync(packageWorker, 'utf8')
        .replace('model: "openai-codex/gpt-6-luna"', 'model: "provider/next"')
        .replace('effort: "max"', 'effort: "medium"'),
    );

    expect(syncPiSpecialists(options).success).toBe(true);
    let migrated = readFileSync(target, 'utf8');
    expect(migrated).toContain('model: "provider/chosen"');
    expect(migrated).toContain('effort: "max"');
    expect(migrated).not.toMatch(/^(?:thinking|defaultContext):/m);
    expect(
      readPiModelConfig(options.piRoot).roles.find(
        ({ role }) => role === 'worker',
      ),
    ).toMatchObject({
      model: 'provider/chosen',
      effort: { kind: 'effort', value: 'max' },
    });
    expect(syncPiSpecialists(options).changed).toEqual([]);

    const inherited = savePiModelConfig(readPiModelConfig(options.piRoot), [
      { role: 'worker', model: 'inherit', effort: { kind: 'inherit' } },
    ]);
    expect(inherited.success).toBe(true);
    writeFileSync(
      packageWorker,
      readFileSync(packageWorker, 'utf8')
        .replace('model: "provider/next"', 'model: "provider/latest"')
        .replace('effort: "medium"', 'effort: "high"'),
    );
    expect(syncPiSpecialists(options).success).toBe(true);
    migrated = readFileSync(target, 'utf8');
    expect(migrated).toContain('model: "inherit"');
    expect(migrated).not.toMatch(/^(?:thinking|effort):/m);
    expect(
      readPiModelConfig(options.piRoot).roles.find(
        ({ role }) => role === 'worker',
      ),
    ).toMatchObject({
      model: 'inherit',
      effort: { kind: 'inherit' },
    });
    expect(syncPiSpecialists(options).changed).toEqual([]);
  });

  test('transitions old managed defaults and effort without losing user intent', () => {
    const options = fixture();
    writeFileSync(
      join(options.packageRoot, 'pi', 'agents', 'thoth-worker.md'),
      '---\nname: thoth-worker\nmanaged-by: thoth-agents\nmodel: "new/default"\neffort: "medium"\n---\nfresh\n',
    );
    const target = join(options.piRoot, 'agents', 'thoth-worker.md');
    mkdirSync(dirname(target), { recursive: true });

    writeFileSync(
      target,
      "---\nname: thoth-worker\nmanaged-by: thoth-agents\nmodel: 'default'\neffort: 'default'\n---\nold\n",
    );
    expect(syncPiSpecialists(options).success).toBe(true);
    let content = readFileSync(target, 'utf8');
    expect(content).toContain('model: "inherit"');
    expect(content).not.toMatch(/^(?:thinking|effort):/m);

    writeFileSync(
      target,
      '---\nname: thoth-worker\nmanaged-by: thoth-agents\nmodel: custom/model\neffort: high\n---\nold\n',
    );
    expect(syncPiSpecialists(options).success).toBe(true);
    content = readFileSync(target, 'utf8');
    expect(content).toContain('model: custom/model');
    expect(content).toContain('effort: high');
    expect(content).not.toMatch(/^thinking:/m);
  });

  test('preserves model inheritance and independent effort omission', () => {
    const options = fixture();
    writeFileSync(
      join(options.packageRoot, 'pi', 'agents', 'thoth-worker.md'),
      '---\nname: thoth-worker\nmanaged-by: thoth-agents\nmodel: "new/default"\neffort: "medium"\n---\nfresh\n',
    );
    const target = join(options.piRoot, 'agents', 'thoth-worker.md');
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(
      target,
      '---\nname: thoth-worker\nmanaged-by: thoth-agents\nmodel: "inherit"\ndefaultContext: fresh\n---\ncurrent\n',
    );
    expect(syncPiSpecialists(options).success).toBe(true);
    const content = readFileSync(target, 'utf8');
    expect(content).toContain('model: "inherit"');
    expect(content).not.toMatch(/^(?:thinking|effort):/m);
    expect(content).not.toContain('thoth-model-inherit');

    writeFileSync(
      target,
      '---\nname: thoth-worker\nmanaged-by: thoth-agents\nmodel: custom/model\nthinking: high\nthoth-model-inherit: "true"\nthoth-thinking-inherit: "true"\ndefaultContext: fresh\n---\ntransitional\n',
    );
    expect(syncPiSpecialists(options).success).toBe(true);
    const transitioned = readFileSync(target, 'utf8');
    expect(transitioned).toContain('model: custom/model');
    expect(transitioned).toContain('effort: high');
    expect(transitioned).not.toContain('thinking:');
    expect(transitioned).not.toContain('thoth-model-inherit');
    expect(transitioned).not.toContain('thoth-thinking-inherit');
  });
  test.each([
    'agents/thoth-librarian.md.bak',
    'subagents/thoth-librarian.md',
  ])('preserves ambiguous retired sources when %s already exists', (other) => {
    const options = fixture();
    const target = join(options.piRoot, 'agents/thoth-librarian.md');
    const collision = join(options.piRoot, other);
    writeDefinition(target, shippedLibrarian());
    writeDefinition(collision, librarianDefinition('tools: custom_docs\n'));
    const result = syncPiSpecialists(options);
    expect(result.diagnostics.join(' ')).toContain(target);
    expect(readFileSync(target, 'utf8')).toBe(shippedLibrarian());
    expect(readFileSync(collision, 'utf8')).toContain('custom_docs');
    expect(syncPiSpecialists(options).changed).toEqual([]);
  });

  test('preserves obsolete roles with only marker ownership', () => {
    const options = fixture();
    const agents = join(options.piRoot, 'agents');
    mkdirSync(agents, { recursive: true });
    const quick = join(agents, 'thoth-quick.md');
    const deep = join(agents, 'thoth-deep.md');
    writeFileSync(
      quick,
      '---\nname: thoth-quick\nmanaged-by: thoth-agents\n---\nold\n',
    );
    writeFileSync(
      deep,
      '---\nname: thoth-deep\nmanaged-by: thoth-agents\n---\nold\n',
    );

    expect(syncPiSpecialists(options)).toMatchObject({
      success: true,
      diagnostics: expect.arrayContaining([
        expect.stringContaining(quick),
        expect.stringContaining(deep),
      ]),
    });
    expect(existsSync(quick)).toBe(true);
    expect(existsSync(deep)).toBe(true);
    expect(syncPiSpecialists(options)).toMatchObject({
      success: true,
      changed: [],
    });
  });

  test('preserves an obsolete role replaced after preflight and reports completed writes', () => {
    const options = fixture();
    const agents = join(options.piRoot, 'agents');
    mkdirSync(agents, { recursive: true });
    const obsolete = join(agents, 'thoth-librarian.md');
    writeFileSync(obsolete, shippedLibrarian());

    const result = syncPiSpecialists({
      ...options,
      beforeRetireForTest: () =>
        writeFileSync(
          obsolete,
          '---\nname: thoth-deep\n---\nuser replacement\n',
        ),
    });

    expect(result).toMatchObject({
      success: false,
      changed: expect.arrayContaining([join(agents, 'thoth-worker.md')]),
      error: expect.stringContaining('changed before retirement'),
    });
    expect(readFileSync(obsolete, 'utf8')).toContain('user replacement');
  });

  test('rejects a symlinked Pi agents directory', () => {
    const options = fixture();
    const realAgents = join(options.piRoot, 'real-agents');
    mkdirSync(options.piRoot, { recursive: true });
    mkdirSync(realAgents, { recursive: true });
    symlinkSync(realAgents, join(options.piRoot, 'agents'), 'junction');

    expect(syncPiSpecialists(options)).toMatchObject({
      success: false,
      changed: [],
      error: expect.stringContaining('symlinked parent'),
    });
  });

  test('fails closed without deleting an unowned obsolete role', () => {
    const options = fixture();
    const target = join(options.piRoot, 'agents', 'thoth-deep.md');
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, '---\nname: thoth-deep\n---\nuser definition\n');

    expect(syncPiSpecialists(options)).toMatchObject({
      success: false,
      conflicts: [target],
      error: expect.stringContaining('remove or rename'),
    });
    expect(readFileSync(target, 'utf8')).toContain('user definition');
    expect(existsSync(join(options.piRoot, 'agents', 'thoth-worker.md'))).toBe(
      false,
    );
  });

  test('never overwrites an unowned canonical target', () => {
    const options = fixture();
    const target = join(options.piRoot, 'agents', 'thoth-oracle.md');
    mkdirSync(join(options.piRoot, 'agents'), { recursive: true });
    writeFileSync(target, 'user');
    expect(syncPiSpecialists(options)).toMatchObject({
      success: false,
      conflicts: [target],
    });
    expect(readFileSync(target, 'utf8')).toBe('user');
  });

  test('coexists with an unowned generic specialist definition', () => {
    const options = fixture();
    const generic = join(options.piRoot, 'agents', 'explorer.md');
    mkdirSync(join(options.piRoot, 'agents'), { recursive: true });
    writeFileSync(generic, '---\nname: explorer\n---\nuser definition\n');

    expect(syncPiSpecialists(options)).toMatchObject({
      success: true,
      conflicts: [],
    });
    expect(readFileSync(generic, 'utf8')).toContain('user definition');
    expect(
      readFileSync(join(options.piRoot, 'agents', 'thoth-worker.md'), 'utf8'),
    ).toContain('name: thoth-worker');
  });
});

test.each([
  { field: 'skills: ["tdd", "plan-*"]', expected: '["tdd","plan-*"]' },
  {
    field: `skills:
  - tdd
  - "plan-*"`,
    expected: '["tdd","plan-*"]',
  },
  { field: 'skills: []', expected: '[]' },
])('preserves operator skill filters on repeated sync: $field', ({
  field,
  expected,
}) => {
  const options = fixture();
  syncPiSpecialists(options);
  const target = join(options.piRoot, 'agents', 'thoth-worker.md');
  writeFileSync(
    target,
    readFileSync(target, 'utf8').replace(
      'managed-by: thoth-agents',
      `managed-by: thoth-agents
${field}`,
    ),
  );
  for (let i = 0; i < 2; i++) {
    expect(syncPiSpecialists(options).success).toBe(true);
    expect(readFileSync(target, 'utf8')).toContain(`skills: ${expected}`);
  }
});

test('preserves operator lean_skills settings without setting a Thoth default', () => {
  for (const lean_skills of [true, false]) {
    expect(mergePiSubagentsConfig({ lean_skills, other: 'preserve' })).toEqual({
      lean_skills,
      other: 'preserve',
      session_resources: 'lean',
      enable_continue: false,
    });
  }
  expect(mergePiSubagentsConfig({})).not.toHaveProperty('lean_skills');
});

test.each([
  'skills: tdd',
  'skills: [1]',
  'skills: null',
  'skills: [" "]',
])('leaves malformed operator filters unchanged: %s', (field) => {
  const options = fixture();
  syncPiSpecialists(options);
  const target = join(options.piRoot, 'agents', 'thoth-worker.md');
  const current = readFileSync(target, 'utf8').replace(
    'managed-by: thoth-agents',
    `managed-by: thoth-agents
${field}`,
  );
  writeFileSync(target, current);
  const result = syncPiSpecialists(options);
  expect(result.success).toBe(true);
  expect(result.diagnostics.join(' ')).toContain('skills');
  expect(readFileSync(target, 'utf8')).toBe(current);
});
