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
import { piAdapter } from '../harness/adapters/pi';
import { mergePiSubagentsConfig } from './pi-install';
import { readPiModelConfig, savePiModelConfig } from './pi-model-config';
import { PI_SPECIALIST_NAMES, syncPiSpecialists } from './pi-resources';
import { migratePiProjectLibrarianTools } from './pi-retired-tools';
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

const preMergeExplorerTools =
  'read, bash, grep, find, ls, mem_recall, mem_get, codemode';
const migratedPreMergeTools =
  'read, bash, grep, find, ls, thoth_mem__mem_recall, thoth_mem__mem_get, codemode';

describe('Pi specialist synchronization', () => {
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

  test('checks the final grants even when no installed tool list exists', () => {
    const options = fixture();
    const target = join(options.piRoot, 'agents/thoth-worker.md');
    const original =
      '---\nname: thoth-worker\nmanaged-by: thoth-agents\ndisallowed_tools: codex__ask\n---\nKeep this body.\n';
    writeDefinition(target, original);
    writeDefinition(
      join(options.packageRoot, 'pi/agents/thoth-worker.md'),
      `---\nname: thoth-worker\nmanaged-by: thoth-agents\ntools: "AskCodex, ''"\n---\n`,
    );
    const result = syncPiSpecialists(options);
    expect(result.diagnostics.join('\n')).toMatch(/worker.*empty/i);
    expect(result.changed).not.toContain(target);
    expect(readFileSync(target, 'utf8')).toBe(original);
  });

  test('does not use retired grants to rescue an emptied explicit Explorer list', () => {
    const options = fixture();
    const explorer = join(options.piRoot, 'agents/thoth-explorer.md');
    const librarian = join(options.piRoot, 'agents/thoth-librarian.md');
    const original =
      '---\nname: thoth-explorer\nmanaged-by: thoth-agents\ntools: AskCodex\ndisallowed_tools: AskCodex\n---\n';
    writeDefinition(explorer, original);
    writeDefinition(librarian, shippedLibrarian());
    const result = syncPiSpecialists(options);
    expect(result.diagnostics.join('\n')).toMatch(/explorer.*empty/i);
    expect(readFileSync(explorer, 'utf8')).toBe(original);
    expect(readFileSync(librarian, 'utf8')).toBe(shippedLibrarian());
  });

  test.each([
    ['  ', '\n'],
    ['  ', '\r\n'],
    ['', '\n'],
    ['', '\r\n'],
  ])('migrates block denials (indent %j, newline %j) despite a Context7 conflict without merging or retiring Librarian', (indent, newline) => {
    const options = fixture();
    const explorer = join(options.piRoot, 'agents/thoth-explorer.md');
    const librarian = join(options.piRoot, 'agents/thoth-librarian.md');
    const original =
      `---\nname: thoth-explorer\nmanaged-by: thoth-agents\ntools: "*, mem_get, mcp__context7__query_docs"\ndisallowed_tools:\n${indent}- mcp__context7\n${indent}- AskCodex\n${indent}- mem_recall\n---\nKeep this body.\n`.replaceAll(
        '\n',
        newline,
      );
    writeDefinition(explorer, original);
    writeDefinition(librarian, shippedLibrarian());
    const result = syncPiSpecialists(options);
    expect(result.diagnostics.join('\n')).toContain(
      'mcp__context7 is explicitly denied',
    );
    expect(
      readPiToolConfig(options.piRoot, ['explorer']).roles[0],
    ).toMatchObject({
      tools: ['*', 'thoth_mem__mem_get', 'mcp__context7__query_docs'],
      disallowedTools: ['mcp__context7', 'codex__ask', 'thoth_mem__mem_recall'],
    });
    expect(readFileSync(explorer, 'utf8')).toContain('Keep this body.');
    expect(readFileSync(librarian, 'utf8')).toBe(shippedLibrarian());
  });

  test.each([
    false,
    true,
  ])('keeps wildcard memory access denied across an explicit indentless Context7 conflict (dual get: %s)', (dualGet) => {
    const options = fixture();
    vi.stubEnv('PI_CODING_AGENT_DIR', options.piRoot);
    const explorer = join(options.piRoot, 'agents/thoth-explorer.md');
    writeDefinition(
      explorer,
      `---
name: thoth-explorer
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
      ({ name }) => name === 'thoth-explorer',
    );
    if (!agent) throw new Error('Missing native Explorer definition');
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
    expect(result.changed).toContain(explorer);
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
    const explorer = join(options.piRoot, 'agents/thoth-explorer.md');
    const worker = join(options.piRoot, 'agents/thoth-worker.md');
    const grants = literal === "'subagent_run'" ? [literal] : ['read', literal];
    if (conflict) grants.push('mcp__context7__query_docs');
    const original = `---\nname: thoth-explorer\nmanaged-by: thoth-agents\ntools: ${JSON.stringify(grants)}\ndisallowed_tools: [mcp__context7]\n---\nKeep this body.\n`;
    writeDefinition(explorer, original);
    writeDefinition(
      worker,
      '---\nname: thoth-worker\nmanaged-by: thoth-agents\ntools: [read, mem_get]\n---\nWorker.\n',
    );
    const nativeSelection = () => {
      const agent = loadSubagents(options.packageRoot).find(
        ({ name }) => name === 'thoth-explorer',
      );
      if (!agent) throw new Error('Missing native Explorer definition');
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
    expect(result.changed).not.toContain(explorer);
    expect(readFileSync(explorer, 'utf8')).toBe(original);
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]).toContain(explorer);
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

  test('reports no duplicate Librarian addition for a quoted inline Explorer grant', () => {
    const options = fixture();
    writeDefinition(
      join(options.piRoot, 'agents/thoth-explorer.md'),
      `---
name: thoth-explorer
managed-by: thoth-agents
tools: "read, 'mem_recall'"
---
Explorer.
`,
    );
    writeDefinition(
      join(options.piRoot, 'agents/thoth-librarian.md'),
      librarianDefinition('tools: [mem_recall]\n'),
    );
    expect(syncPiSpecialists(options).diagnostics).toEqual([
      expect.stringContaining('added tools: none;'),
    ]);
    expect(
      readPiToolConfig(options.piRoot, ['explorer']).roles[0]?.tools,
    ).toEqual(['read', 'thoth_mem__mem_recall']);
  });

  test('migrates Context7 aliases in managed tool lists only, keeping a backup once', () => {
    const options = fixture();
    const agents = join(options.piRoot, 'agents');
    const explorer = join(agents, 'thoth-explorer.md');
    const worker = join(agents, 'thoth-worker.md');
    const custom = join(agents, 'custom.md');
    const original = `---
name: thoth-explorer
managed-by: thoth-agents
model: custom/model
effort: high
skills: [custom-skill]
tools: "read, mcp__context7__query_docs, mcp__context7__resolve_library_id, mcp__context7, mcp, custom_tool"
disallowed_tools: "other_tool"
---
`;
    const onlyAliases = `---
name: thoth-worker
managed-by: thoth-agents
tools: [mcp__context7__resolve_library_id, mcp__context7__query_docs]
---
`;
    const userOwned = onlyAliases
      .replace('name: thoth-worker', 'name: custom')
      .replace('managed-by: thoth-agents', 'managed-by: operator');
    writeDefinition(explorer, original);
    writeDefinition(worker, onlyAliases);
    writeDefinition(custom, userOwned);

    expect(syncPiSpecialists(options)).toMatchObject({
      success: true,
      changed: expect.arrayContaining([explorer, worker]),
    });
    expect(
      readPiToolConfig(options.piRoot, ['explorer', 'worker']).roles,
    ).toEqual([
      expect.objectContaining({
        tools: ['read', 'mcp__context7', 'mcp', 'custom_tool'],
        disallowedTools: ['other_tool'],
      }),
      expect.objectContaining({ tools: ['mcp__context7'] }),
    ]);
    expect(readFileSync(explorer, 'utf8')).toContain(
      'skills: ["custom-skill"]',
    );
    expect(readFileSync(explorer, 'utf8')).toContain(
      'model: custom/model\neffort: high',
    );
    expect(readFileSync(custom, 'utf8')).toBe(userOwned);
    const backups = () =>
      readdirSync(agents)
        .filter((name) => name.includes('.bak-'))
        .sort();
    const firstBackups = backups();
    expect(firstBackups).toEqual([
      expect.stringMatching(/^thoth-explorer\.md\.bak-/),
      expect.stringMatching(/^thoth-worker\.md\.bak-/),
    ]);
    expect(
      firstBackups.map((name) => readFileSync(join(agents, name), 'utf8')),
    ).toEqual([original, onlyAliases]);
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
    const explorer = join(options.piRoot, 'agents/thoth-explorer.md');
    const original = `---
name: thoth-explorer
managed-by: thoth-agents
tools: "${tools.join(', ')}"
disallowed_tools: "${deny}"
---
Keep this exact file on conflict.
`;
    writeDefinition(explorer, original);
    const librarian = join(options.piRoot, 'agents/thoth-librarian.md');
    const retired = librarianDefinition('tools: "custom_tool"\n');
    if (conflict) writeDefinition(librarian, retired);
    const result = syncPiSpecialists(options);
    expect(result.success).toBe(true);
    if (conflict) {
      expect(result.changed).not.toContain(explorer);
      expect(readFileSync(explorer, 'utf8')).toBe(original);
      expect(readFileSync(librarian, 'utf8')).toBe(retired);
      expect(result.diagnostics).toContainEqual(
        expect.stringContaining(`${deny} is explicitly denied`),
      );
    } else {
      expect(result.diagnostics).toEqual([]);
      expect(
        readPiToolConfig(options.piRoot, ['explorer']).roles[0],
      ).toMatchObject({
        tools: expected,
        disallowedTools: deny.split(', '),
      });
    }
  });

  test.each([
    {
      deny: '',
      grants:
        'mcp__context7__query_docs, custom_tool, mcp__context7__resolve_library_id',
      expected: ['read', 'mcp__context7', 'custom_tool'],
    },
    {
      deny: 'mcp__context7__query_docs',
      grants: 'mcp__context7__query_docs, custom_tool',
      expected: ['read', 'custom_tool'],
    },
    {
      deny: 'mcp__context7__query_docs',
      grants: 'mcp__context7__resolve_library_id, custom_tool',
    },
    { deny: 'mcp__context7', grants: 'mcp__context7__query_docs, custom_tool' },
    {
      deny: 'mcp__context7__resolve_library_id',
      grants: 'mcp__context7, custom_tool',
    },
  ])('migrates retired Context7 grants $grants subject to Explorer denial $deny', ({
    deny,
    grants,
    expected,
  }) => {
    const options = fixture();
    const explorer = join(options.piRoot, 'agents/thoth-explorer.md');
    const librarian = join(options.piRoot, 'agents/thoth-librarian.md');
    const original = `---
name: thoth-explorer
managed-by: thoth-agents
tools: "read"
disallowed_tools: "${deny}"
---
Keep this exact file on conflict.
`;
    const retired = librarianDefinition(`tools: "${grants}"\n`);
    writeDefinition(explorer, original);
    writeDefinition(librarian, retired);

    const result = syncPiSpecialists(options);
    expect(result.success).toBe(true);
    if (expected) {
      expect(
        readPiToolConfig(options.piRoot, ['explorer']).roles[0]?.tools,
      ).toEqual(expected);
      if (deny)
        expect(result.diagnostics.join('\n')).toContain(
          `blocked grants: ${deny};`,
        );
    } else {
      expect(result.changed).not.toContain(explorer);
      expect(readFileSync(explorer, 'utf8')).toBe(original);
      expect(readFileSync(librarian, 'utf8')).toBe(retired);
      expect(result.diagnostics).toContainEqual(
        expect.stringContaining(`${deny} is explicitly denied`),
      );
    }
    expect(syncPiSpecialists(options).changed).toEqual([]);
    if (!expected) {
      writeDefinition(explorer, original.replace(`"${deny}"`, '""'));
      expect(syncPiSpecialists(options).success).toBe(true);
      expect(
        readPiToolConfig(options.piRoot, ['explorer']).roles[0]?.tools,
      ).toEqual(['read', 'mcp__context7', 'custom_tool']);
      expect(existsSync(librarian)).toBe(false);
    }
  });

  test('records live, backup and numbered sources once before retirement', () => {
    const options = fixture();
    vi.stubEnv('PI_CODING_AGENT_DIR', options.piRoot);
    const target = join(options.piRoot, 'agents/thoth-librarian.md');
    const backup = join(options.piRoot, 'subagents/thoth-librarian.md.bak');
    const numbered = `${backup}.2`;
    const explorer = join(options.piRoot, 'agents/thoth-explorer.md');
    const live = librarianDefinition('tools: "read, powershell, powershell"\n');
    const saved = librarianDefinition('tools: "powershell, extra_tool"\n');
    writeDefinition(target, live);
    writeDefinition(backup, saved);
    writeDefinition(numbered, librarianDefinition('tools: "third_tool"\n'));
    expect(
      syncPiSpecialists({
        ...options,
        beforeRetireForTest: () => {
          throw new Error('interrupted');
        },
      }),
    ).toMatchObject({ success: false, error: 'interrupted' });
    expect(readFileSync(target, 'utf8')).toBe(live);
    const getTools = () =>
      loadSubagents(options.packageRoot).find(
        ({ name }) => name === 'thoth-explorer',
      )?.tools;
    expect(getTools()?.slice(-3)).toEqual([
      'powershell',
      'extra_tool',
      'third_tool',
    ]);
    writeFileSync(
      explorer,
      readFileSync(explorer, 'utf8').replace('powershell, ', ''),
    );
    expect(syncPiSpecialists(options).success).toBe(true);
    expect(getTools()).not.toContain('powershell');
    expect(readFileSync(`${target}.bak`, 'utf8')).toBe(live);
    expect(readFileSync(backup, 'utf8')).toBe(saved);
    writeFileSync(
      explorer,
      readFileSync(explorer, 'utf8').replace('extra_tool, ', ''),
    );
    expect(syncPiSpecialists(options).changed).toEqual([]);
    expect(getTools()).not.toContain('extra_tool');
  });

  test('merges shipped and custom librarian grants into a customized Explorer in source order', () => {
    const options = fixture();
    const explorer = join(options.piRoot, 'agents/thoth-explorer.md');
    const backup = join(options.piRoot, 'agents/thoth-librarian.md.bak');
    writeDefinition(
      explorer,
      '---\nname: thoth-explorer\nmanaged-by: thoth-agents\ntools: "grep, read"\n---\n',
    );
    writeDefinition(
      backup,
      librarianDefinition(
        'tools: "read, web_search, mcp__codegraph, web_search"\n',
      ),
    );

    expect(syncPiSpecialists(options).diagnostics).toEqual([
      expect.stringContaining('added tools: web_search, mcp__codegraph;'),
    ]);
    expect(
      readPiToolConfig(options.piRoot, ['explorer']).roles[0]?.tools,
    ).toEqual(['grep', 'read', 'web_search', 'mcp__codegraph']);
  });

  test('records an owned backup even when its bytes match the shipped Librarian', () => {
    const options = fixture();
    const backup = join(options.piRoot, 'agents/thoth-librarian.md.bak');
    const shipped = shippedLibrarian();
    writeDefinition(backup, shipped);
    expect(syncPiSpecialists(options).diagnostics).toEqual([
      expect.stringContaining(`(${backup}): added tools: none;`),
    ]);
    expect(readFileSync(backup, 'utf8')).toBe(shipped);
    expect(syncPiSpecialists(options)).toMatchObject({
      changed: [],
      diagnostics: [],
    });
  });

  test('reports Explorer disallowed tools rather than applying the retired grant', () => {
    const options = fixture();
    const explorer = join(options.piRoot, 'agents/thoth-explorer.md');
    const source = join(options.piRoot, 'agents/thoth-librarian.md.bak');
    writeDefinition(
      explorer,
      '---\nname: thoth-explorer\nmanaged-by: thoth-agents\ntools: read\ndisallowed_tools: "blocked_tool, web_search, thoth_mem__mem_recall"\n---\n',
    );
    writeDefinition(
      source,
      librarianDefinition(
        'tools: "blocked_tool, web_search, new_tool, mem_recall"\ndisallowed_tools: bash\n',
      ),
    );
    expect(syncPiSpecialists(options).diagnostics).toEqual([
      expect.stringMatching(
        /added tools: new_tool; blocked grants: blocked_tool, web_search, thoth_mem__mem_recall; unmigrated restrictions: bash/,
      ),
    ]);
    expect(
      readPiToolConfig(options.piRoot, ['explorer']).roles[0],
    ).toMatchObject({
      tools: ['read', 'new_tool'],
      disallowedTools: ['blocked_tool', 'web_search', 'thoth_mem__mem_recall'],
    });
  });

  test.each([
    false,
    true,
  ])('defers migration behind a native global Explorer shadow (owned: %s)', (owned) => {
    const options = fixture();
    vi.stubEnv('PI_CODING_AGENT_DIR', options.piRoot);
    const explorer = join(options.piRoot, 'agents/thoth-explorer.md');
    const shadow = join(options.piRoot, 'subagents/thoth-explorer.md');
    const source = join(options.piRoot, 'agents/thoth-librarian.md');
    const canonical =
      '---\nname: thoth-explorer\nmanaged-by: thoth-agents\ntools: read\ndisallowed_tools: canonical_denial\n---\n';
    const shadowContent = `---\nname: thoth-explorer\n${owned ? 'managed-by: thoth-agents\n' : ''}tools: read\ndisallowed_tools: private_search\n---\n`;
    const live = librarianDefinition(
      'tools: "private_search, canonical_denial"\n',
    );
    writeDefinition(explorer, canonical);
    writeDefinition(shadow, shadowContent);
    writeDefinition(source, live);
    const effectiveExplorer = () =>
      loadSubagents(options.packageRoot).find(
        ({ name }) => name === 'thoth-explorer',
      );
    expect(effectiveExplorer()).toMatchObject({
      disallowed_tools: ['private_search'],
    });

    for (const dryRun of [true, false]) {
      const result = syncPiSpecialists({ ...options, dryRun });
      expect(result).toMatchObject({
        success: true,
        diagnostics: [
          expect.stringMatching(
            /Skipped retired Pi librarian tool migration.*shadows/i,
          ),
        ],
      });
      expect(result.diagnostics[0]).toContain(shadow);
      expect(readFileSync(explorer, 'utf8')).not.toMatch(
        /private_search|thoth-librarian-tool-migrations/,
      );
      expect(readFileSync(shadow, 'utf8')).toBe(shadowContent);
      expect(readFileSync(source, 'utf8')).toBe(live);
    }

    rmSync(shadow);
    expect(syncPiSpecialists(options).diagnostics).toEqual([
      expect.stringContaining(
        'added tools: private_search; blocked grants: canonical_denial;',
      ),
    ]);
    expect(effectiveExplorer()).toMatchObject({
      tools: ['read', 'private_search'],
    });
    expect(readFileSync(explorer, 'utf8')).toContain(
      'thoth-librarian-tool-migrations:',
    );
    expect(readFileSync(`${source}.bak`, 'utf8')).toBe(live);
    expect(existsSync(source)).toBe(false);
  });

  test.each([
    false,
    true,
  ])('merges the unedited librarian before removal (default Explorer: %s)', (defaults) => {
    const options = fixture();
    const explorer = join(options.piRoot, 'agents/thoth-explorer.md');
    const librarian = join(options.piRoot, 'agents/thoth-librarian.md');
    const shipped = shippedLibrarian();
    if (!defaults)
      writeDefinition(
        explorer,
        '---\nname: thoth-explorer\nmanaged-by: thoth-agents\ntools: "grep, read"\n---\n',
      );
    writeDefinition(librarian, shipped);

    const result = syncPiSpecialists({
      ...options,
      beforeRetireForTest: () => {
        expect(existsSync(librarian)).toBe(true);
        expect(readFileSync(explorer, 'utf8')).toContain(markerFor(shipped));
        expect(
          readPiToolConfig(options.piRoot, ['explorer']).roles[0]?.tools,
        ).toContain('web_search');
      },
    });
    const additions = defaults
      ? 'none'
      : 'bash, find, ls, thoth_mem__mem_recall, thoth_mem__mem_get, codemode, mcp__context7, mcp, web_search, fetch_content, get_search_content, source_check';
    if (!defaults)
      expect(
        readPiToolConfig(options.piRoot, ['explorer']).roles[0]?.tools,
      ).toEqual(['grep', 'read', ...additions.split(', ')]);
    expect(result).toMatchObject({
      success: true,
      diagnostics: [expect.stringContaining(`added tools: ${additions};`)],
    });
    expect(existsSync(librarian)).toBe(false);
    expect(existsSync(`${librarian}.bak`)).toBe(false);
  });

  test.each([
    false,
    true,
  ])('keeps the unedited librarian live while the global Explorer is shadowed (owned shadow: %s)', (owned) => {
    const options = fixture();
    const explorer = join(options.piRoot, 'agents/thoth-explorer.md');
    const shadow = join(options.piRoot, 'subagents/thoth-explorer.md');
    const librarian = join(options.piRoot, 'agents/thoth-librarian.md');
    const shipped = shippedLibrarian();
    writeDefinition(
      explorer,
      '---\nname: thoth-explorer\nmanaged-by: thoth-agents\ntools: read\n---\n',
    );
    const shadowContent = `---\nname: thoth-explorer\n${owned ? 'managed-by: thoth-agents\n' : ''}tools: read\n---\n`;
    writeDefinition(shadow, shadowContent);
    writeDefinition(librarian, shipped);

    const deferred = syncPiSpecialists(options);
    expect(deferred).toMatchObject({
      success: true,
      diagnostics: [expect.stringContaining(`${shadow} shadows`)],
    });
    expect(readFileSync(librarian, 'utf8')).toBe(shipped);
    expect(readFileSync(shadow, 'utf8')).toBe(shadowContent);
    expect(readFileSync(explorer, 'utf8')).not.toContain(migrationMarker);

    rmSync(shadow);
    expect(syncPiSpecialists(options).success).toBe(true);
    expect(readFileSync(explorer, 'utf8')).toContain(markerFor(shipped));
    expect(
      readPiToolConfig(options.piRoot, ['explorer']).roles[0]?.tools,
    ).toContain('web_search');
    expect(existsSync(librarian)).toBe(false);
    expect(existsSync(`${librarian}.bak`)).toBe(false);
  });

  test('reports project overlay grants against the native global Explorer winner', () => {
    const { packageRoot: cwd, piRoot } = fixture();
    vi.stubEnv('PI_CODING_AGENT_DIR', piRoot);
    const explorer = (kind: 'agents' | 'subagents', denial: string) =>
      writeDefinition(
        join(piRoot, kind, 'thoth-explorer.md'),
        `---\nname: thoth-explorer\nmanaged-by: thoth-agents\ndisallowed_tools: ${denial}\n---\n`,
      );
    explorer('agents', 'canonical_denial');
    explorer('subagents', 'private_search');
    const overlay = join(cwd, '.pi/subagents.json');
    writeDefinition(
      overlay,
      '{"agents":{"librarian":{"tools":{"add":["private_search","canonical_denial"]}}}}',
    );
    expect(migratePiProjectLibrarianTools({ cwd, piRoot })).toContain(
      'added tools: canonical_denial; blocked grants: private_search;',
    );
    expect(
      loadSubagents(cwd).find(({ name }) => name === 'thoth-explorer'),
    ).toMatchObject({
      disallowed_tools: ['private_search'],
      toolOverlay: { add: ['canonical_denial'] },
    });
  });

  test.each([
    ['unowned', '---\nname: thoth-explorer\n---\n'],
    [
      'malformed YAML',
      '---\nname: thoth-explorer\nmanaged-by: thoth-agents\ntools: [\n---\n',
    ],
    [
      'malformed native definition',
      '---\nname: false\nmanaged-by: thoth-agents\ntools: read\n---\n',
    ],
  ])('keeps a live source and does not touch the %s Explorer target', (_kind, current) => {
    const options = fixture();
    const target = join(options.piRoot, 'subagents/thoth-librarian.md');
    const explorer = join(options.piRoot, 'agents/thoth-explorer.md');
    const live = librarianDefinition('tools: new_tool\n');
    writeDefinition(target, live);
    writeDefinition(explorer, current);
    const result = syncPiSpecialists(options);
    expect([...result.diagnostics, result.error].join(' ')).toMatch(
      /unowned|malformed/i,
    );
    expect(readFileSync(target, 'utf8')).toBe(live);
    expect(readFileSync(explorer, 'utf8')).toBe(current);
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

  test('does not overwrite a concurrent project overlay edit during migration', () => {
    const { piRoot, packageRoot: cwd } = fixture();
    const overlay = join(cwd, '.pi', 'subagents.json');
    const retired = '{"agents":{"librarian":{"tools":{"add":["powershell"]}}}}';
    const concurrent = retired.replace('"agents"', '"timeout_ms":42,"agents"');
    writeDefinition(overlay, retired);
    const diagnostic = migratePiProjectLibrarianTools({
      cwd,
      piRoot,
      beforeReplaceForTest: () => writeFileSync(overlay, concurrent),
    });
    expect(diagnostic).toMatch(/changed since preflight/);
    expect(readFileSync(overlay, 'utf8')).toBe(concurrent);
  });

  test.each([
    '9007199254740993',
    '1e400',
    '1e-400',
    '0.1234567890123456789',
  ])('leaves a project overlay with lossy numeric literal %s untouched', (number) => {
    const { piRoot, packageRoot: cwd } = fixture();
    const overlay = join(cwd, '.pi/subagents.json');
    const before = `{"unrelated":{"nested":[${number}]},"agents":{"librarian":{"tools":{"add":["powershell"]}}}}`;
    writeDefinition(overlay, before);
    expect(migratePiProjectLibrarianTools({ cwd, piRoot })).toMatch(
      /Skipped retired Pi librarian tool migration.*cannot round-trip/i,
    );
    expect(readFileSync(overlay, 'utf8')).toBe(before);
  });

  test('rewrites an overlay containing equivalent numeric formats and number-like strings', () => {
    const { piRoot, packageRoot: cwd } = fixture();
    const overlay = join(cwd, '.pi/subagents.json');
    writeDefinition(
      overlay,
      String.raw`{"unrelated":[1.23e2,1.200,1.0e-3,"9007199254740993","\"1e400\""],"agents":{"librarian":{"tools":{"add":["powershell"]}}}}`,
    );
    expect(migratePiProjectLibrarianTools({ cwd, piRoot })).toContain(
      'added tools: powershell;',
    );
    expect(JSON.parse(readFileSync(overlay, 'utf8')).unrelated).toEqual([
      123,
      1.2,
      0.001,
      '9007199254740993',
      '"1e400"',
    ]);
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
      },
    });
    writeFileSync(overlay, content);
    const result = syncPiSpecialists({
      ...options,
      projectRoots: [join(projectRoot, 'agents')],
    });
    expect(result.success).toBe(true);
    expect(result.diagnostics).toEqual([
      expect.stringMatching(/librarian.*merged into explorer/),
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
    const explorer = join(options.piRoot, 'agents', 'thoth-explorer.md');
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
      expect(existsSync(explorer)).toBe(false);
    } else {
      expect(result.success).toBe(true);
      expect(existsSync(explorer)).toBe(true);
    }
    if (kind === 'unedited') expect(existsSync(target)).toBe(false);
    else expect(readFileSync(target, 'utf8')).toBe(content);
    expect(existsSync(`${target}.bak`)).toBe(false);
  });

  test.each([
    ['agents', false],
    ['agents', true],
    ['subagents', false],
    ['subagents', true],
  ] as const)('retires a discoverable edited librarian from %s without losing bytes (backup collision: %s)', (dir, collision) => {
    const options = fixture();
    vi.stubEnv('PI_CODING_AGENT_DIR', options.piRoot);
    const agentsDir = join(options.piRoot, dir);
    const target = join(agentsDir, 'thoth-librarian.md');
    const backup = `${target}.bak`;
    const content = Buffer.from(
      '---\r\nname: thoth-librarian\r\nmanaged-by: thoth-agents\r\n---\r\nOperator edit: café\r\n',
    );
    mkdirSync(agentsDir, { recursive: true });
    writeFileSync(target, content);
    if (collision) writeFileSync(backup, 'earlier backup');
    const discover = () =>
      loadSubagents(options.packageRoot).map(({ name }) => name);
    expect(discover()).toEqual(['thoth-librarian']);

    const result = syncPiSpecialists(options);

    const savedPath = collision ? `${backup}.1` : backup;
    expect(result.success).toBe(true);
    expect(discover()).toEqual([...PI_SPECIALIST_NAMES].sort());
    expect(existsSync(target)).toBe(false);
    expect(readFileSync(savedPath)).toEqual(content);
    expect(result.diagnostics).toContainEqual(
      expect.stringContaining(savedPath),
    );
    if (collision) expect(readFileSync(backup, 'utf8')).toBe('earlier backup');
  });

  test.each([
    'read, bash, grep, find, ls, mem_recall, mem_get, codemode',
    'read, grep',
  ])('updates prior shipped Explorer tools but preserves explicit changes (%s)', (tools) => {
    const options = fixture();
    const asset = piAdapter
      .render({ projectRoot: process.cwd() })
      .artifacts.find(({ path }) => path === 'agents/thoth-explorer.md');
    const bundled = String(asset?.content);
    writeFileSync(
      join(options.packageRoot, 'pi', 'agents', 'thoth-explorer.md'),
      bundled,
    );
    const target = join(options.piRoot, 'agents', 'thoth-explorer.md');
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bundled.replace(/^tools:.*$/m, `tools: "${tools}"`));
    expect(syncPiSpecialists(options).success).toBe(true);
    const installed = readFileSync(target, 'utf8');
    if (tools === 'read, grep')
      expect(installed).toContain(`tools: "${tools}"`);
    else expect(installed.match(/^tools:.*$/m)?.[0]).toContain('web_search');
  });

  test('does not restore bundled tools after a recorded migration and operator removal', () => {
    const options = fixture();
    const explorer = join(options.piRoot, 'agents/thoth-explorer.md');
    const backup = join(options.piRoot, 'agents/thoth-librarian.md.bak');
    const bundled = readFileSync(
      new URL('../../pi/agents/thoth-explorer.md', import.meta.url),
      'utf8',
    );
    writeDefinition(
      join(options.packageRoot, 'pi/agents/thoth-explorer.md'),
      bundled,
    );
    const retired = librarianDefinition(
      'tools: "web_search, mcp__codegraph"\n',
    );
    writeDefinition(backup, retired);
    expect(syncPiSpecialists(options).success).toBe(true);
    const migrated = readFileSync(explorer, 'utf8');
    expect(migrated).toContain(markerFor(retired));
    expect(migrated).toContain('mcp__codegraph');
    writeDefinition(
      explorer,
      migrated.replace(/^tools:.*$/m, `tools: "${preMergeExplorerTools}"`),
    );

    expect(syncPiSpecialists(options)).toMatchObject({
      success: true,
      changed: [explorer],
      diagnostics: [],
    });
    expect(
      readPiToolConfig(options.piRoot, ['explorer']).roles[0]?.tools,
    ).toEqual(migratedPreMergeTools.split(', '));
  });

  test('does not add denied bundled tools when advancing an unmarked Explorer', () => {
    const options = fixture();
    const explorer = join(options.piRoot, 'agents/thoth-explorer.md');
    const bundled = readFileSync(
      new URL('../../pi/agents/thoth-explorer.md', import.meta.url),
      'utf8',
    );
    writeDefinition(
      join(options.packageRoot, 'pi/agents/thoth-explorer.md'),
      bundled,
    );
    writeDefinition(
      explorer,
      bundled.replace(
        /^tools:.*$/m,
        `tools: "${preMergeExplorerTools}"\ndisallowed_tools: web_search`,
      ),
    );

    const result = syncPiSpecialists(options);
    expect(result).toMatchObject({
      success: true,
      diagnostics: [expect.stringContaining('blocked grants: web_search')],
    });
    expect(
      readPiToolConfig(options.piRoot, ['explorer']).roles[0],
    ).toMatchObject({
      tools: [
        ...migratedPreMergeTools.split(', '),
        'mcp__context7',
        'mcp',
        'fetch_content',
        'get_search_content',
        'source_check',
      ],
      disallowedTools: ['web_search'],
    });
  });

  test.each([
    `tools: "${preMergeExplorerTools}"\n`,
    '',
  ])('preserves Explorer and live Librarian when bundled Context7 would bypass a denial (installed tools: %j)', (installedTools) => {
    const options = fixture();
    const explorer = join(options.piRoot, 'agents/thoth-explorer.md');
    const librarian = join(options.piRoot, 'agents/thoth-librarian.md');
    const bundled = readFileSync(
      new URL('../../pi/agents/thoth-explorer.md', import.meta.url),
      'utf8',
    );
    const original = bundled.replace(
      /^tools:.*$/m,
      `${installedTools}disallowed_tools: mcp__context7__query_docs`,
    );
    const retired = shippedLibrarian();
    writeDefinition(
      join(options.packageRoot, 'pi/agents/thoth-explorer.md'),
      bundled,
    );
    writeDefinition(explorer, original);
    writeDefinition(librarian, retired);

    const result = syncPiSpecialists(options);
    expect(result.success).toBe(true);
    expect(result.diagnostics).toContainEqual(
      expect.stringContaining('mcp__context7__query_docs is explicitly denied'),
    );
    expect(result.changed.includes(explorer)).toBe(Boolean(installedTools));
    expect(result.changed).not.toContain(librarian);
    expect(readFileSync(explorer, 'utf8')).toBe(
      original.replace(preMergeExplorerTools, migratedPreMergeTools),
    );
    expect(readFileSync(librarian, 'utf8')).toBe(retired);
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
    ['explorer', 'gpt-6-luna', 'low', 'gpt-6-luna', 'max'],
    ['oracle', 'gpt-6-astra', 'medium', 'gpt-6.2-sol', 'xhigh'],
    ['designer', 'gpt-6-sol', 'medium', 'gpt-6-luna', 'max'],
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
    const explorer = join(agents, 'thoth-explorer.md');
    writeFileSync(
      explorer,
      '---\nname: thoth-explorer\nmanaged-by: thoth-agents\n---\nOld instructions.\n',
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
    const explorerContent = readFileSync(explorer, 'utf8');
    expect(explorerContent).toContain(
      'tools: "read, bash, grep, find, ls, thoth_mem__mem_recall, thoth_mem__mem_get, codemode, mcp__context7, mcp, web_search, fetch_content, get_search_content, source_check"',
    );
    expect(explorerContent).not.toMatch(/^subagent_mode:/m);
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
      role: 'explorer',
      fields: 'tools: read\n"tools" : [bash]',
      diagnostic: /explorer.*duplicate.*tools/i,
    },
    {
      role: 'designer',
      fields: 'tools: read\n  - bash',
      diagnostic: /designer.*tools.*continuation/i,
    },
    {
      role: 'oracle',
      fields: 'disallowed_tools: read\n"disallowed_tools" : bash',
      diagnostic: /oracle.*duplicate.*disallowed_tools/i,
    },
    {
      role: 'designer',
      fields: 'tools:\n  - read\n    - bash',
      diagnostic: /designer.*tools.*continuation/i,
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
      role: 'explorer',
      fields: 'tools: read\n"\\u0074ools" : [bash]',
      diagnostic: /explorer.*duplicate.*tools/i,
    },
    {
      role: 'designer',
      fields: '"disallowed_\\u0074ools": bash',
      accepted: 'disallowed_tools: "bash"',
    },
    {
      role: 'oracle',
      fields: 'disallowed_tools: read\n? disallowed_tools\n: bash',
      diagnostic: /oracle.*duplicate.*disallowed_tools/i,
    },
    {
      role: 'designer',
      fields: 'tools: read\n# comment\n  - bash',
      diagnostic: /designer.*Invalid Pi specialist YAML frontmatter/i,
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

  test('materializes exactly five package-owned specialists idempotently', () => {
    const options = fixture();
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
  test('retires attributable obsolete roles and is idempotent', () => {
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
      changed: expect.arrayContaining([quick, deep]),
    });
    expect(existsSync(quick)).toBe(false);
    expect(existsSync(deep)).toBe(false);
    expect(syncPiSpecialists(options)).toMatchObject({
      success: true,
      changed: [],
    });
  });

  test('preserves an obsolete role replaced after preflight and reports completed writes', () => {
    const options = fixture();
    const agents = join(options.piRoot, 'agents');
    mkdirSync(agents, { recursive: true });
    const obsolete = join(agents, 'thoth-deep.md');
    writeFileSync(
      obsolete,
      '---\nname: thoth-deep\nmanaged-by: thoth-agents\n---\nold\n',
    );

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
      readFileSync(join(options.piRoot, 'agents', 'thoth-explorer.md'), 'utf8'),
    ).toContain('name: thoth-explorer');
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
