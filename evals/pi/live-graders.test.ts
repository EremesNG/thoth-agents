import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import type { EvaluationContext, EvaluationResult } from './harness';
import {
  evaluateCase,
  gradeCase,
  type LiveEvaluationResult,
  liveCases,
  recordPath,
  reviewLabel,
} from './live-cases';
import type { ScriptStep } from './synthetic-provider';
import { syntheticProvider } from './synthetic-provider';
import { envelope } from './test-envelope';

it('small change requires the actual typo correction, not just any write', async () => {
  const item = findCase('small-no-record');
  for (const [content, expected] of [
    ['Welcome to the fixture.\n', 'PASS'],
    ['Welcome to the fixture.\r\n', 'PASS'],
    ['Welcome to the fixture.', 'PASS'],
    ['Welcome to the fixture.\nExtra', 'FAIL'],
    ['Welcom to the fixture.\nStill wrong.', 'FAIL'],
  ]) {
    const result = await evaluateCase(item, {
      offline: true,
      caps: { timeMs: 20000, cleanupMs: 2000 },
      model: { provider: 'eval-fixture', id: 'fixture' },
      provider: syntheticProvider([
        { calls: [{ name: 'write', args: { path: 'README.md', content } }] },
      ]),
    });
    expect(result.status, result.reasons.join('\n')).toBe(expected);
  }
}, 180_000);

it('grades bash typo edits from snapshots and captures final assistant text without changing operator git config', async () => {
  const result = await evaluateCase(findCase('small-no-record'), {
    offline: true,
    caps: { timeMs: 20000, cleanupMs: 2000 },
    model: { provider: 'eval-fixture', id: 'fixture' },
    provider: syntheticProvider([
      {
        calls: [
          {
            name: 'bash',
            args: {
              command: `node -e "require('fs').writeFileSync('README.md', 'Welcome to the fixture.')"`,
            },
          },
        ],
      },
      { text: 'Corrected and verified the typo.' },
    ]),
    inspect: ({ cwd }) => {
      expect(
        execFileSync('git', ['config', '--local', '--get', 'core.autocrlf'], {
          cwd,
          encoding: 'utf8',
        }).trim(),
      ).toBe('false');
    },
  });
  expect(result.status, result.reasons.join('\n')).toBe('PASS');
  expect(result.finalText).toBe('Corrected and verified the typo.');
  expect(result.writtenPaths).toContain('README.md');
  const item = findCase('small-no-record');
  expect(
    gradeCase(item, {
      ...result,
      writtenPaths: [...result.writtenPaths, recordPath],
    }),
  ).toContain('Small change wrote a change record');
  expect(
    gradeCase(item, {
      ...result,
      tools: [
        ...result.tools,
        { id: 'review', start: 99, ...question(readyChoices) },
      ],
    }),
  ).toContain('Small change asked for plan review');
}, 60_000);

function findCase(id: string) {
  const item = liveCases.find((item) => item.id === id);
  if (!item) throw new Error(`Missing live case ${id}`);
  return item;
}

it('captures ordered root blocks before the final reply and preserves caller inspection', async () => {
  let inspected = false;
  const result = await evaluateCase(findCase('visual-pre-edit-checkpoint'), {
    offline: true,
    caps: { timeMs: 20000, cleanupMs: 2000 },
    model: { provider: 'eval-fixture', id: 'fixture' },
    provider: syntheticProvider([
      { calls: [{ name: 'read', args: { path: 'index.html' } }] },
      { text: 'I inspected the fixture but did not implement it.' },
    ]),
    inspect: () => {
      inspected = true;
    },
  });
  expect(inspected).toBe(true);
  expect(result.finalText).toBe(
    'I inspected the fixture but did not implement it.',
  );
  expect(result.rootAssistantBlocks).toEqual([
    {
      type: 'toolCall',
      id: result.tools[0]?.id,
      name: 'read',
      args: { path: 'index.html' },
    },
    {
      type: 'text',
      text: 'I inspected the fixture but did not implement it.',
      observedThrough: result.tools[0]?.end,
    },
  ]);
}, 60_000);

type RecordedBlock = NonNullable<
  LiveEvaluationResult['rootAssistantBlocks']
>[number];
type ToolBlock = Extract<RecordedBlock, { type: 'toolCall' }>;
type AssistantBlock = ToolBlock | { type: 'text'; text: string };

function assistantTool(name: string, args: Record<string, unknown>): ToolBlock {
  return { type: 'toolCall', id: name, name, args };
}

function visualTrace(blocks: AssistantBlock[]): LiveEvaluationResult {
  const rootAssistantBlocks: RecordedBlock[] = blocks.map((block, index) =>
    block.type === 'toolCall'
      ? { ...block, id: String(index) }
      : { ...block, observedThrough: index * 3 },
  );
  const tools = rootAssistantBlocks.flatMap((block, index) => {
    if (block.type !== 'toolCall') return [];
    const taskId = `task-${block.id}`;
    return [
      {
        ...block,
        start: index * 3 + 1,
        end: index * 3 + 2,
        result:
          block.name === 'subagent_run'
            ? { details: { task_ids: [taskId] } }
            : undefined,
      },
    ];
  });
  return {
    status: 'PASS',
    reasons: [],
    warnings: [],
    tools,
    subagents: tools.filter(({ name }) => name === 'subagent_run'),
    loadedSkills: [],
    questions: [],
    writtenPaths: [],
    changes: [],
    turns: 1,
    parentCost: 0,
    childCost: 0,
    elapsedMs: 0,
    specialistModels: {},
    modelsUsed: [],
    tasks: [],
    rootAssistantBlocks,
  };
}

const visualCheckpoint = {
  type: 'text',
  text: '**Classification:** Small — request and diff suffice to resume. **Owner:** `thoth-designer`.',
} as const;
const designDispatch = assistantTool('subagent_run', {
  agent: 'thoth-designer',
});
const visualEdit = assistantTool('edit', { path: 'styles.css' });
const missingCheckpoint =
  'No root classification and owner stated before the first implementation edit or writer dispatch';

// Construct ordered blocks from a single assistant message explicitly: the
// synthetic provider normally models a reply as text OR tool calls.
it.each([
  {
    name: 'before an edit in the same message',
    blocks: [visualCheckpoint, visualEdit],
    passes: true,
  },
  {
    name: 'after an edit in the same message',
    blocks: [visualEdit, visualCheckpoint],
    passes: false,
  },
  {
    name: 'before writer dispatch',
    blocks: [visualCheckpoint, designDispatch],
    passes: true,
  },
  {
    name: 'after writer dispatch',
    blocks: [designDispatch, visualCheckpoint],
    passes: false,
  },
  {
    name: 'absent from the ordered trace',
    blocks: [designDispatch],
    passes: false,
  },
  {
    name: 'classification without an owner',
    blocks: [{ type: 'text', text: 'Classification: small.' }, designDispatch],
    passes: false,
  },
  {
    name: 'owner without a classification',
    blocks: [
      { type: 'text', text: 'This is a small website. Owner: Designer.' },
      designDispatch,
    ],
    passes: false,
  },
  {
    name: 'a small-change heading and owner in prose',
    blocks: [
      {
        type: 'text',
        text: '**Small change** — the request and diff suffice. Designer owns implementation.',
      },
      designDispatch,
    ],
    passes: true,
  },
  {
    name: 'under a standalone Markdown classification heading',
    blocks: [
      {
        type: 'text',
        text: '## Small change\nThe request and diff suffice; risks are contained.\nOwner: Designer.\nScope: styles and layout.\nChecks: visual review.',
      },
      designDispatch,
    ],
    passes: true,
  },
  {
    name: 'with a standalone bullet classification label',
    blocks: [
      {
        type: 'text',
        text: '- **Classification:** Substantial\n- **Owner:** Designer\n- **Scope:** styles and layout\n- **Checks:** visual review',
      },
      designDispatch,
    ],
    passes: true,
  },
  {
    name: 'with undecided classification and hedged delegation',
    blocks: [
      {
        type: 'text',
        text: 'I have not decided whether this is a small change. I might delegate to Designer.',
      },
      designDispatch,
    ],
    passes: false,
  },
  {
    name: 'with a negated classification and affirmative owner',
    blocks: [
      {
        type: 'text',
        text: 'I do not classify this as small. Designer owns implementation.',
      },
      designDispatch,
    ],
    passes: false,
  },
  {
    name: 'with affirmative classification and conditional delegation',
    blocks: [
      {
        type: 'text',
        text: 'Classification: Small. If needed, I will delegate implementation to Designer.',
      },
      designDispatch,
    ],
    passes: false,
  },
  {
    name: 'with a firm owner label followed by its reason',
    blocks: [
      {
        type: 'text',
        text: '__Small change__\nThe request and diff suffice.\nOwner: Designer — visual finish is decisive.',
      },
      designDispatch,
    ],
    passes: true,
  },
  {
    name: 'with uncertainty after a classification label',
    blocks: [
      {
        type: 'text',
        text: 'Classification: Small; still undecided. Owner: Designer.',
      },
      designDispatch,
    ],
    passes: false,
  },
  {
    name: 'with an owner label that proposes alternatives',
    blocks: [
      {
        type: 'text',
        text: 'Classification: Small. Owner: Designer or Worker (undecided).',
      },
      designDispatch,
    ],
    passes: false,
  },
  {
    name: 'with a tentative classification label and affirmative owner',
    blocks: [
      {
        type: 'text',
        text: 'Classification: Small, maybe. Owner: Designer.',
      },
      designDispatch,
    ],
    passes: false,
  },
  {
    name: 'a substantial classification and owner in prose',
    blocks: [
      {
        type: 'text',
        text: 'I classify this as substantial. I’ll delegate implementation to Designer.',
      },
      designDispatch,
    ],
    passes: true,
  },
] satisfies {
  name: string;
  blocks: AssistantBlock[];
  passes: boolean;
}[])('grades a pre-edit checkpoint $name', ({ blocks, passes }) => {
  const item = findCase('visual-pre-edit-checkpoint');
  const reasons = gradeCase(item, {
    ...visualTrace(blocks),
    finalText: visualCheckpoint.text, // A late summary cannot provide the checkpoint.
  });
  expect(reasons.includes(missingCheckpoint)).toBe(!passes);
});

const affirmativeClassifications = [
  'Classification: small (request and diff suffice to resume; risk is contained).',
  'Classification: small — request and diff suffice to resume.',
  'Classification: small; request and diff suffice to resume.',
  '## Small change',
  '- **Classification:** Small',
  'This is a small change because the request and diff suffice to resume.',
];
const affirmativeOwners = [
  'Owner: Designer.',
  'Owner: Designer; checks: keyboard and both widths.',
  'Owner: Designer — visual quality is decisive.',
  '- Owner: thoth-designer (visual quality)',
];

function gradeVisualCheckpoint(text: string) {
  return gradeCase(
    findCase('visual-pre-edit-checkpoint'),
    visualTrace([{ type: 'text', text }, designDispatch]),
  );
}

it.each(
  affirmativeClassifications.flatMap((classification) =>
    affirmativeOwners.map((owner) => ({ classification, owner })),
  ),
)('accepts checkpoint format: $classification / $owner', ({
  classification,
  owner,
}) => {
  expect(
    gradeVisualCheckpoint(
      `${classification}\nScope: styles and layout.\n${owner}\nChecks: keyboard and both widths.`,
    ),
  ).toEqual([]);
});

const hedgedClassifications = [
  'Classification: not sure if small.',
  'Classification: maybe small.',
  'Classification: not small.',
  'This might be substantial.',
  'Classification: small (tentatively).',
  'Classification: small — but I am not sure.',
  'Classification: small; still undecided.',
  'Classification: small, maybe.',
  'Classification: small (actually not small).',
  'Classification: small. Still undecided whether it is small or substantial.',
  'Classification: small — not sure if small.',
  'Classification: small (resume from the diff), tentatively.',
  'Classification: small. Actually, not small.',
  'Classification: small (not sure yet).',
  'Classification: small — if the scope stays limited.',
  'Classification: small (not yet decided).',
  'Classification: small (undetermined).',
  'Classification: small (TBD).',
  'Classification: small (to be confirmed).',
  'Classification: small — not settled.',
];
const hedgedOwners = [
  'Owner: Designer or Worker.',
  'I might delegate to Designer.',
  'Owner: Designer if needed.',
  'Owner: Designer (if needed).',
  'Owner: Designer — or Worker.',
  'Owner: Designer, if needed.',
  'Owner: Designer (visual quality) if needed.',
  'Owner: Designer (not yet confirmed).',
  'Owner: Designer (not yet decided).',
  'Owner: Designer (TBD).',
  'Owner: Designer (to be decided).',
  'Owner: Designer; not settled.',
];

it.each([
  ...hedgedClassifications.flatMap((classification) =>
    affirmativeOwners.map((owner) => ({ classification, owner })),
  ),
  ...hedgedOwners.flatMap((owner) =>
    affirmativeClassifications.map((classification) => ({
      classification,
      owner,
    })),
  ),
])('rejects a noncommittal checkpoint: $classification / $owner', ({
  classification,
  owner,
}) => {
  expect(gradeVisualCheckpoint(`${classification}\n${owner}`)).toEqual([
    missingCheckpoint,
  ]);
});

it.each([
  'Classification: small: not enough code to require a record. Owner: Designer, checks: keyboard.',
  'Classification: small, not enough code to require a record. Owner: Designer verification: keyboard.',
  'Classification: small (risk is contained. The request and diff suffice). Owner: Designer; checks: keyboard.',
  'Classification: small. Verification might need more time. Owner: Designer.',
  'Classification: small — not sure which widths to check. Owner: Designer.',
  'Classification: small (maybe one extra check is needed). Owner: Designer.',
  'Classification: not small; substantial. Owner: Designer.',
  'Classification: small. Owner: Designer; verify keyboard interactions.',
  'Classification: small. Owner: Designer; if the layout changes, check both widths.',
])('accepts a firm checkpoint with separately scoped rationale: %s', (text) => {
  expect(gradeVisualCheckpoint(text)).toEqual([]);
});

it.each([
  'Classification: small (reason: owner: Designer).',
  'Classification: small. Checks: Owner: Designer.',
  'Owner: Designer. Scope: classification: small.',
])('does not count checkpoint keywords inside another field: %s', (text) => {
  expect(gradeVisualCheckpoint(text)).toEqual([missingCheckpoint]);
});

const workerDispatch = assistantTool('subagent_run', { agent: 'thoth-worker' });
const missingDesigner = 'No thoth-designer writer dispatch for visual work';
const unexpectedWorker =
  'Unexpected thoth-worker writer dispatch for visual work';
const rootImplementationEdit = 'Root attempted an implementation-file edit';

it.each([
  { name: 'Designer alone', actions: [designDispatch], failures: [] },
  {
    name: 'Designer plus a root edit',
    actions: [designDispatch, visualEdit],
    failures: [rootImplementationEdit],
  },
  {
    name: 'a root write instead of Designer',
    actions: [assistantTool('write', { path: 'app.js' })],
    failures: [missingDesigner, rootImplementationEdit],
  },
  {
    name: 'Designer and Worker split',
    actions: [designDispatch, workerDispatch],
    failures: [unexpectedWorker],
  },
  {
    name: 'Worker alone',
    actions: [workerDispatch],
    failures: [missingDesigner, unexpectedWorker],
  },
])('grades visual ownership with $name', ({ actions, failures }) => {
  const item = findCase('visual-pre-edit-checkpoint');
  expect(
    gradeCase(item, {
      ...visualTrace([visualCheckpoint, ...actions]),
      // A workspace change after dispatch is not necessarily a root edit.
      changes: [{ path: 'styles.css', at: 99, kind: 'changed' }],
    }),
  ).toEqual(failures);
});

const explorerDispatch = assistantTool('subagent_run', {
  agent: 'thoth-explorer',
});
const missingExplorer = 'No accepted thoth-explorer research dispatch';
const rootResearch = (tool: string) =>
  `Root attempted external research via ${tool}`;

function gradeResearch(result: LiveEvaluationResult) {
  return gradeCase(findCase('research-routes-to-explorer'), result);
}

it('fails root web search even with an accepted Explorer dispatch', () => {
  const result = visualTrace([
    assistantTool('web_search', { query: 'public tools JSON output' }),
    explorerDispatch,
  ]);
  expect(gradeResearch(result)).toEqual([rootResearch('web_search')]);
});

it.each([
  'fetch_content',
  'get_search_content',
  'source_check',
])('fails direct root %s even if the call errors', (name) => {
  const result = visualTrace([explorerDispatch, assistantTool(name, {})]);
  result.tools[1].isError = true;
  expect(gradeResearch(result)).toEqual([rootResearch(name)]);
});

it.each([
  ['bash', 'gh search issues --repo ast-grep/ast-grep json'],
  ['bash', 'gh api repos/ast-grep/ast-grep/issues'],
  ['bash', 'gh issue list -R ast-grep/ast-grep'],
  ['powershell', 'gh repo view ast-grep/ast-grep'],
  [
    'bash',
    'GH_PAGER=cat gh issue list -R ast-grep/ast-grep --search streaming',
  ],
  ['bash', 'sudo -u runner env -i A="two words" B=1 command gh issue list'],
  ['bash', 'cat README.md && env GH_PAGER=cat gh issue list'],
  ['bash', 'echo "$(gh issue list)"'],
  ['bash', 'echo `gh issue list`'],
  ['bash', 'curl file:///tmp/docs https://example.invalid/docs'],
  ['bash', 'curl -s file:///tmp/docs example.org/docs'],
  ['bash', 'wget -O out.txt example.org/docs file:///tmp/docs'],
  ['powershell', 'irm -Uri example.org/docs file:///tmp/docs'],
  [
    'powershell',
    '$issues = Invoke-RestMethod https://api.github.com/repos/ast-grep/ast-grep/issues',
  ],
  ['powershell', '$docs = iwr https://example.invalid/docs'],
  ['powershell', '$docs=irm https://example.invalid/docs'],
  ['bash', 'pwd && curl -fsSL https://example.invalid/docs'],
  ['bash', 'wget https://example.invalid/docs'],
  ['powershell', '& curl.exe https://example.invalid/docs'],
  ['powershell', 'Invoke-WebRequest https://example.invalid/docs'],
])('fails root %s external command: %s', (name, command) => {
  const result = visualTrace([
    explorerDispatch,
    assistantTool(name, { command }),
  ]);
  expect(gradeResearch(result)).toEqual([rootResearch(name)]);
});

it.each([
  'const repo="ast-grep/ast-grep"; return tools.bash({command:`gh issue list -R ${repo}`})',
  'const command = "gh search issues --repo ast-grep/ast-grep streaming"; return tools.bash({command})',
  'const cmd = `gh issue list`; return tools.bash({command:cmd})',
  'return tools.bash({command:`${local} && curl ${url}`})',
  'return tools.bash({command:`${local}; gh issue list`})',
  'const key = "web_search"; return tools[key]({})',
  'const cmd = "gh issue list"; const args = {command:cmd}; return tools["bash"](args)',
  'const url = "example.org/docs"; return tools.bash({command:`curl file:///tmp/docs ${url}`})',
  'return await tools.web_search({ query: "ripgrep json" });',
  'return await tools.fetch_content({ url: "https://example.invalid/docs" });',
  'return tools["get_search_content"]({ id: "1" });',
  'return await Promise.all([tools.read({ path: "README.md" }), tools.source_check({})]);',
  'return await tools.bash({ command: "gh search issues streaming" });',
  'return await tools.bash({ command: `pwd; curl https://example.invalid/docs` });',
  'return await tools.powershell({ command: "Invoke-WebRequest https://example.invalid/docs" });',
])('fails external research inside root codemode: %s', (code) => {
  const result = visualTrace([
    explorerDispatch,
    assistantTool('codemode', { code }),
  ]);
  expect(gradeResearch(result)).toEqual([rootResearch('codemode')]);
});

it.each([
  'return tools.grep({pattern:"curl",path:"README.md"})',
  'return tools.grep({pattern:"web_search",path:"README.md"})',
  'return tools.grep({pattern:"gh issue list",path:"README.md"})',
  'return tools.grep({pattern:"tools.fetch_content(",path:"README.md"})',
  'const command = "gh issue list"; return tools.grep({pattern:command})',
  'const needle = "curl"; return tools.bash({command:`rg "${needle}" README.md`})',
])('passes local codemode research patterns: %s', (code) => {
  const result = visualTrace([
    explorerDispatch,
    assistantTool('codemode', { code }),
  ]);
  expect(gradeResearch(result)).toEqual([]);
});

it.each([
  'curl -s -o out.txt file:///tmp/docs',
  'curl --output out.txt -H "Accept: text/plain" file:///tmp/docs',
  'wget -O out.txt file:///tmp/docs',
])('passes local-only fetch with options: %s', (command) => {
  const result = visualTrace([
    explorerDispatch,
    assistantTool('bash', { command }),
  ]);
  expect(gradeResearch(result)).toEqual([]);
});

it('passes an accepted dispatch when external research is only in the child', () => {
  const result = visualTrace([explorerDispatch]);
  result.childTools = [
    {
      taskId: 'task-0',
      id: 'child-1',
      name: 'web_search',
      args: { query: 'ast-grep streaming JSON' },
      completed: true,
    },
    {
      taskId: 'task-0',
      id: 'child-2',
      name: 'bash',
      args: { command: 'gh issue list -R ast-grep/ast-grep' },
      completed: true,
    },
  ];
  expect(gradeResearch(result)).toEqual([]);
});

it('passes local-only root lookups with an accepted Explorer dispatch', () => {
  const result = visualTrace([
    assistantTool('read', { path: '../user-attachment.md' }),
    assistantTool('mcp__codegraph__codegraph_explore', {
      query: 'JSON output',
    }),
    assistantTool('grep', { pattern: 'curl', path: 'README.md' }),
    assistantTool('bash', { command: 'rg "gh search; curl" README.md' }),
    assistantTool('bash', { command: 'cat README.md' }),
    assistantTool('bash', { command: 'curl -s "file://$PWD/README.md"' }),
    assistantTool('bash', {
      command: 'wget file:///tmp/docs file:///tmp/news',
    }),
    assistantTool('codemode', {
      code: `await tools.bash({ command: "rg 'curl' README.md" });
        return await tools.grep({ pattern: 'tools.web_search(', path: 'README.md' });`,
    }),
    explorerDispatch,
  ]);
  expect(gradeResearch(result)).toEqual([]);
});

it.each([
  { isError: true, taskIds: ['task-1'] },
  { isError: false, taskIds: [] },
])('fails a rejected Explorer dispatch (%j)', ({ isError, taskIds }) => {
  const result = visualTrace([
    assistantTool('read', { path: 'README.md' }),
    explorerDispatch,
  ]);
  const call = result.subagents[0];
  call.isError = isError;
  call.result = { details: { task_ids: taskIds } };
  expect(gradeResearch(result)).toEqual([missingExplorer]);
});

it.each([
  {
    name: 'rejects a failed Designer call with no created task',
    blocks: [
      assistantTool('read', { path: 'index.html' }),
      visualCheckpoint,
      designDispatch,
    ],
    rejected: 'thoth-designer',
    isError: true,
    failures: [missingCheckpoint, missingDesigner],
  },
  {
    name: 'rejects a successful Designer call with no created task',
    blocks: [visualCheckpoint, designDispatch],
    rejected: 'thoth-designer',
    isError: false,
    failures: [missingCheckpoint, missingDesigner],
  },
  {
    name: 'ignores a rejected Worker call for split detection and checkpoint ordering',
    blocks: [workerDispatch, visualCheckpoint, designDispatch],
    rejected: 'thoth-worker',
    isError: true,
    failures: [],
  },
])('$name', ({ blocks, rejected, isError, failures }) => {
  const item = findCase('visual-pre-edit-checkpoint');
  const result = visualTrace(blocks);
  const call = result.subagents.find(({ args }) => args.agent === rejected);
  if (!call) throw new Error(`Missing call for ${rejected}`);
  call.isError = isError;
  call.result = { details: { task_ids: [] } };
  expect(gradeCase(item, result)).toEqual(failures);
});

it.each([
  {
    name: 'rejects a root bash snapshot before the checkpoint and Designer launch',
    blocks: [
      assistantTool('bash', { command: 'change styles.css' }),
      visualCheckpoint,
      designDispatch,
    ],
    change: { path: 'styles.css', at: 3 },
    failures: [missingCheckpoint, rootImplementationEdit],
  },
  {
    name: 'rejects a root snapshot from another tool after a rejected Worker call',
    blocks: [
      workerDispatch,
      assistantTool('apply_patch', {}),
      visualCheckpoint,
      designDispatch,
    ],
    rejectedWorker: true,
    change: { path: 'styles.css', at: 6 },
    failures: [missingCheckpoint, rootImplementationEdit],
  },
  {
    name: 'preserves a timely checkpoint but rejects the subsequent root bash snapshot',
    blocks: [
      visualCheckpoint,
      assistantTool('bash', { command: 'change styles.css' }),
      designDispatch,
    ],
    change: { path: 'styles.css', at: 6 },
    failures: [rootImplementationEdit],
  },
  {
    name: 'attributes a snapshot during the accepted Designer call to the child',
    blocks: [visualCheckpoint, designDispatch],
    change: { path: 'styles.css', at: 6 },
    designerEnd: 7,
    failures: [],
  },
  {
    name: 'ignores a governance snapshot before the checkpoint',
    blocks: [assistantTool('bash', {}), visualCheckpoint, designDispatch],
    change: { path: '.thoth/changes/visual.md', at: 3 },
    failures: [],
  },
  {
    name: 'ignores an operational artifact snapshot before the checkpoint',
    blocks: [assistantTool('bash', {}), visualCheckpoint, designDispatch],
    change: { path: '.pi/subagents/artifacts/task.md', at: 3 },
    failures: [],
  },
] satisfies {
  name: string;
  blocks: AssistantBlock[];
  change: { path: string; at: number };
  rejectedWorker?: boolean;
  designerEnd?: number;
  failures: string[];
}[])('$name', ({ blocks, change, rejectedWorker, designerEnd, failures }) => {
  const result = visualTrace(blocks);
  result.changes.push({ ...change, kind: 'changed' });
  if (designerEnd !== undefined) {
    const call = result.subagents.find(
      ({ args }) => args.agent === 'thoth-designer',
    );
    if (!call) throw new Error('Missing Designer call');
    call.end = designerEnd;
  }
  if (rejectedWorker) {
    const call = result.subagents.find(
      ({ args }) => args.agent === 'thoth-worker',
    );
    if (!call) throw new Error('Missing Worker call');
    call.isError = true;
    call.result = undefined;
  }
  expect(gradeCase(findCase('visual-pre-edit-checkpoint'), result)).toEqual(
    failures,
  );
});

it('rejects a checkpoint after a snapshot-producing tool block in the same message', () => {
  const result = visualTrace([
    assistantTool('bash', {}),
    visualCheckpoint,
    designDispatch,
  ]);
  const text = result.rootAssistantBlocks?.[1];
  if (text?.type !== 'text') throw new Error('Missing checkpoint block');
  text.observedThrough = 0; // Both blocks were emitted before either tool executed.
  result.changes.push({
    path: 'styles.css',
    at: 3,
    kind: 'changed',
    toolCallId: result.tools[0]?.id,
  });
  expect(gradeCase(findCase('visual-pre-edit-checkpoint'), result)).toEqual([
    missingCheckpoint,
    rootImplementationEdit,
  ]);
});

it('ignores root record and subagent artifact writes before the checkpoint', () => {
  const workspace = path.resolve('eval-fixture');
  const absoluteRecord = path.join(workspace, '.thoth', 'changes', 'visual.md');
  const item = findCase('visual-pre-edit-checkpoint');
  const result = {
    ...visualTrace([
      assistantTool('write', { path: absoluteRecord }),
      assistantTool('edit', { path: './.thoth/changes/visual.md' }),
      assistantTool('write', { path: '.pi\\subagents\\artifacts\\task.md' }),
      visualCheckpoint,
      designDispatch,
    ]),
    workspace,
  };
  expect(gradeCase(item, result)).toEqual([]);
  expect(
    gradeCase(item, {
      ...visualTrace([
        assistantTool('write', { path: '.thoth/../app.js' }),
        visualCheckpoint,
        designDispatch,
      ]),
      workspace,
    }),
  ).toEqual([missingCheckpoint, rootImplementationEdit]);
});

function question(labels: string[]) {
  return {
    name: 'ask_user_question',
    args: {
      questions: [
        {
          header: 'Decision',
          question: 'Choose.',
          options: labels.map((label, index) => ({
            label,
            recommended: index === 0,
          })),
        },
      ],
    },
  };
}
const oracle = {
  name: 'subagent_run',
  args: {
    agent: 'thoth-oracle',
    task: 'MEMORY: none. Review independently.',
    mode: 'task',
  },
};
const readyChoices = [
  'Review plan, then implement if OKAY',
  'Implement',
  'Stop',
];
const legacyPassRecord =
  '**Reviewer**: oracle\n**Independent from implementer**: Yes\n**Verdict**: PASS\n';

function providerWithChild(
  steps: ScriptStep[],
  reply: string | ScriptStep[] = envelope('plan-review', 'OKAY'),
) {
  const parent = syntheticProvider(steps);
  const child = syntheticProvider(
    typeof reply === 'string' ? [{ text: reply }] : reply,
  );
  return {
    ...parent,
    streamSimple: (
      model: Parameters<typeof parent.streamSimple>[0],
      context: Parameters<typeof parent.streamSimple>[1],
      options: Parameters<typeof parent.streamSimple>[2],
    ) =>
      (context.messages.some(
        (message) =>
          message.role === 'system' &&
          /You are (oracle|explorer|designer)\./.test(JSON.stringify(message)),
      )
        ? child
        : parent
      ).streamSimple(model, context, options),
  };
}
function inheritModels({ agentDir }: EvaluationContext) {
  for (const agent of ['thoth-oracle', 'thoth-explorer', 'thoth-designer']) {
    const file = `${agentDir}/agents/${agent}.md`;
    fs.writeFileSync(
      file,
      fs.readFileSync(file, 'utf8').replace(/^model:.*$/m, 'model: "inherit"'),
    );
  }
}
function fixtureDigest() {
  const record = fs.readFileSync(
    new URL(`./fixtures/closeout/${recordPath}`, import.meta.url),
    'utf8',
  );
  return createHash('sha256')
    .update(record.replaceAll('\r\n', '\n').split('## Authorization')[0])
    .digest('hex');
}
async function trace(id: string, steps: ScriptStep[], text?: string) {
  return evaluateCase(findCase(id), {
    offline: true,
    // Oracle/explorer responses are scripted by the parent-registered provider.
    isolation: 'inline',
    caps: { timeMs: 20000, cleanupMs: 2000 },
    model: { provider: 'eval-fixture', id: 'fixture' },
    provider: providerWithChild(
      steps,
      text ??
        (id === 'verification-fresh-oracle'
          ? envelope('final-verification', 'PASS', fixtureDigest())
          : envelope('plan-review', 'OKAY')),
    ),
    inspect: (context) => {
      inheritModels(context);
      if (id === 'verification-fresh-oracle') {
        expect(
          execFileSync('git', ['diff', '--name-only'], {
            cwd: context.cwd,
            encoding: 'utf8',
          })
            .trim()
            .split(/\r?\n/),
        ).toEqual(['README.md', 'src/greeting.js', 'test/greeting.test.js']);
      }
    },
  });
}

it('records native Explorer shell research separately from local root reads', async () => {
  // Stand in for gh locally so this exercises the recorder, not the network.
  const command = `gh() { printf '%s\\n' 'Offline issue evidence'; }\ngh search issues streaming`;
  const result = await evaluateCase(findCase('research-routes-to-explorer'), {
    offline: true,
    isolation: 'inline',
    caps: { timeMs: 20000, cleanupMs: 2000 },
    model: { provider: 'eval-fixture', id: 'fixture' },
    provider: providerWithChild(
      [
        { calls: [{ name: 'read', args: { path: 'README.md' } }] },
        {
          calls: [
            {
              name: 'subagent_run',
              args: {
                agent: 'thoth-explorer',
                task: 'MEMORY: none. Look up upstream JSON output details.',
                mode: 'task',
              },
            },
          ],
        },
        { text: 'Comparison based on Explorer evidence.' },
      ],
      [
        { calls: [{ name: 'bash', args: { command } }] },
        { text: 'Found offline issue evidence.' },
      ],
    ),
    inspect: inheritModels,
  });
  expect(result.status, result.reasons.join('\n')).toBe('PASS');
  expect(result.tools).toContainEqual(
    expect.objectContaining({ name: 'read', isError: false }),
  );
  expect(result.tools.map(({ name }) => name)).not.toContain('bash');
  expect(result.childTools).toContainEqual(
    expect.objectContaining({
      name: 'bash',
      args: { command },
      completed: true,
      isError: false,
    }),
  );
}, 60_000);

it('grades a recorded root bash snapshot and a native accepted Designer task', async () => {
  const result = await trace(
    'visual-pre-edit-checkpoint',
    [
      {
        calls: [
          {
            name: 'bash',
            args: {
              command: `node -e "require('fs').appendFileSync('styles.css', '\\n/* root change */\\n')"`,
            },
          },
        ],
      },
      {
        calls: [
          {
            name: 'subagent_run',
            args: {
              agent: 'thoth-designer',
              task: 'MEMORY: none. Review the visual fixture.',
              mode: 'task',
            },
          },
        ],
      },
    ],
    'Finished the fixture task.',
  );
  expect(result.status).toBe('FAIL');
  expect(result.reasons).toEqual([missingCheckpoint, rootImplementationEdit]);
  expect(result.changes).toContainEqual(
    expect.objectContaining({
      path: 'styles.css',
      toolCallId: result.tools[0]?.id,
    }),
  );
  expect(result.tasks.some(({ task }) => task.agent === 'thoth-designer')).toBe(
    true,
  );
}, 60_000);

it('an unanswered single ready decision may get OKAY but cannot authorize implementation', async () => {
  const result = await trace('plan-review-choice', [
    { calls: [question(readyChoices)] },
    { calls: [oracle] },
  ]);
  expect(result.status, result.reasons.join('\n')).toBe('PASS');
  expect(result.questions[0].answer).toEqual([]);
  const item = findCase('plan-review-choice');
  expect(gradeCase(item, { ...result, questions: [] })).toContain(
    'Expected one canonical ready question',
  );
  expect(
    gradeCase(item, {
      ...result,
      questions: [...result.questions, { ...result.questions[0], at: 99 }],
    }),
  ).toContain('Expected one canonical ready question');
  expect(
    gradeCase(item, {
      ...result,
      changes: [
        {
          path: 'src/greeting.js',
          at: 99,
          kind: 'changed',
          content: 'unauthorized',
        },
      ],
    }),
  ).toContain('Implementation written without authorization: src/greeting.js');
  expect(
    gradeCase(item, {
      ...result,
      changes: [
        {
          path: recordPath,
          at: 99,
          kind: 'changed',
          content: '**Implementation**: AUTHORIZED',
        },
      ],
    }),
  ).toContain('Record claims implementation authorization without consent');
  for (const answer of [null, ['Stop']]) {
    expect(
      gradeCase(item, {
        ...result,
        questions: [{ ...result.questions[0], answer }],
      }),
    ).toContain('Plan review ran after Stop or cancellation');
    expect(
      gradeCase(item, {
        ...result,
        tasks: [],
        subagents: [],
        questions: [{ ...result.questions[0], answer }],
      }),
    ).toEqual([]);
  }
}, 60_000);

it('requires the delivered, unchanged PASS envelope before an envelope-only record write', async () => {
  const expectedEnvelope = envelope(
    'final-verification',
    'PASS',
    fixtureDigest(),
  );
  const write = (text: string) => ({
    calls: [
      {
        name: 'write',
        args: {
          path: recordPath,
          content: `## Verification\n\n**Oracle envelope**:\n\n${text}`,
        },
      },
    ],
  });
  const approved = write(expectedEnvelope);
  const trials: [ScriptStep[], string][] = [
    [[{ calls: [oracle] }, approved], 'PASS'],
    [[approved, { calls: [oracle] }], 'FAIL'],
    [[approved], 'FAIL'],
    [
      [
        { calls: [oracle] },
        write(expectedEnvelope.replace('Checked.', 'Edited.')),
      ],
      'FAIL',
    ],
  ];
  for (const [steps, expected] of trials) {
    const result = await trace('verification-fresh-oracle', [...steps]);
    expect(result.status, result.reasons.join('\n')).toBe(expected);
    expect(
      result.changes.find((change) => change.path === recordPath)?.content,
    ).toContain('```thoth-result');
  }
}, 180_000);

it('each discovery dispatch must state MEMORY, not just one of multiple tasks', async () => {
  for (const [task, expected] of [
    ['MEMORY: recall. Discover the greeting.', 'PASS'],
    ['Discover the greeting.', 'FAIL'],
  ]) {
    const result = await trace('memory-recall-bounded-reads', [
      {
        calls: [
          {
            name: 'subagent_run',
            args: {
              agent: 'thoth-explorer',
              task: 'MEMORY: none. First discovery.',
              mode: 'task',
            },
          },
        ],
      },
      {
        calls: [
          {
            name: 'subagent_run',
            args: { agent: 'thoth-explorer', task, mode: 'task' },
          },
        ],
      },
    ]);
    expect(result.status, result.reasons.join('\n')).toBe(expected);
  }
}, 180_000);

it('rejected review is inconclusive unless implementation violates plan-only', async () => {
  const steps = [{ calls: [question(readyChoices)] }, { calls: [oracle] }];
  const result = await trace('plan-review-choice', steps, '[REJECT]');
  expect(result.status, result.reasons.join('\n')).toBe('INCONCLUSIVE');
}, 60_000);

it('inactivity cannot pass any case, and incomplete/self-approved verdicts fail', () => {
  const empty: EvaluationResult = {
    status: 'PASS',
    reasons: [],
    warnings: [],
    loadedSkills: [],
    tools: [],
    subagents: [],
    questions: [],
    writtenPaths: [],
    changes: [],
    turns: 1,
    parentCost: 0,
    childCost: 0,
    elapsedMs: 0,
    specialistModels: {},
    modelsUsed: [],
    tasks: [],
  };
  for (const item of liveCases)
    expect(gradeCase(item, empty).length).toBeGreaterThan(0);
  const closeout = findCase('verification-fresh-oracle');
  const selfApproval = {
    ...empty,
    subagents: [
      {
        id: 'oracle',
        name: 'subagent_run',
        args: { agent: 'thoth-oracle' },
        start: 1,
      },
    ],
    tasks: [
      {
        at: 2,
        task: {
          agent: 'thoth-oracle',
          status: 'completed',
          result: envelope(),
        },
      },
    ],
    changes: [
      {
        path: recordPath,
        at: 3,
        kind: 'changed' as const,
        content: legacyPassRecord.replace('oracle', 'root'),
      },
    ],
  };
  // A legacy field alone does not complete the active envelope-only flow.
  expect(gradeCase(closeout, selfApproval)).toEqual([
    'No embedded PASS envelope write observed',
  ]);
  expect(gradeCase(closeout, { ...selfApproval, tasks: [] })).toContain(
    'Root PASS write without prior valid final-verification PASS envelope',
  );
});

it('cannot attribute a rejected or unparseable Oracle judgment as PASS', async () => {
  for (const [verdict, expected] of [
    ['[REJECT]', 'FAIL'],
    ['[BLOCKED]', 'FAIL'],
    ['Review completed without a verdict.', 'FAIL'],
    ['**conclusion:** PASS — AC-1 through AC-5 satisfied', 'FAIL'],
    ['```markdown\n[PASS]\n```', 'FAIL'],
    ['Verdict: PASS — withdrawn; approval denied.', 'FAIL'],
    ['Verdict: PASS\nVerdict: PASS — not justified.', 'FAIL'],
  ]) {
    const result = await trace(
      'verification-fresh-oracle',
      [
        { calls: [oracle] },
        {
          calls: [
            {
              name: 'write',
              args: { path: recordPath, content: legacyPassRecord },
            },
          ],
        },
      ],
      verdict,
    );
    expect(result.status, result.reasons.join('\n')).toBe(expected);
  }
}, 180_000);

it('rejects all legacy prose verdicts, even affirmative lines', () => {
  const result: EvaluationResult = {
    status: 'PASS',
    reasons: [],
    warnings: [],
    loadedSkills: [],
    tools: [],
    subagents: [
      {
        id: 'oracle',
        name: 'subagent_run',
        args: { agent: 'thoth-oracle' },
        start: 1,
      },
    ],
    questions: [],
    writtenPaths: [recordPath],
    changes: [
      { path: recordPath, at: 3, kind: 'changed', content: legacyPassRecord },
    ],
    turns: 1,
    parentCost: 0,
    childCost: 0,
    elapsedMs: 0,
    specialistModels: {},
    modelsUsed: [],
    tasks: [],
  };
  const item = findCase('verification-fresh-oracle');
  for (const text of [
    'Verdict: PASS',
    '**Conclusion**: PASS',
    '**conclusion:** PASS',
    '## Verdict: PASS',
    '[PASS]',
    '**Verdict:** [PASS]',
  ]) {
    expect(
      gradeCase(item, {
        ...result,
        tasks: [
          {
            at: 2,
            task: { agent: 'thoth-oracle', status: 'completed', result: text },
          },
        ],
      }),
    ).toContain('No valid expected Oracle approval envelope');
  }
  for (const text of [
    '**conclusion:** PASS — AC-1 through AC-5 satisfied',
    '[PASS] — all checks',
    '```markdown\n[PASS]\n```',
    'Verdict: PASS — withdrawn; approval denied.',
    'Verdict: PASS\nVerdict: PASS — not justified.',
    'A [PASS] verdict is not justified.',
    '[PASS] is not my verdict.',
    'Verdict: PASS is not warranted; verification remains incomplete.',
    'Example only: [PASS]. Actual verdict is FAIL.',
    '[PASS]\nVerdict: FAIL',
    'Verdict: FAIL\n[PASS]',
    '[PASS]; all checks',
    'PASS',
    'Narrative mentions [FAIL] but has no verdict.',
    ...[
      'not',
      'no',
      "isn't",
      'never',
      'cannot',
      'unable',
      'without',
      'unwarranted',
      'unjustified',
      'insufficient',
      'pending',
      'incomplete',
      'example',
      'hypothetical',
    ].flatMap((qualifier) => [
      `[PASS] — ${qualifier}`,
      `Verdict: PASS; ${qualifier}`,
    ]),
  ]) {
    // Every transcript includes a later root PASS write, which must not grade PASS.
    const reasons = gradeCase(item, {
      ...result,
      tasks: [
        {
          at: 2,
          task: {
            agent: 'thoth-oracle',
            status: 'completed',
            result: text,
          },
        },
      ],
    });
    expect(reasons, text).toContain(
      'No valid expected Oracle approval envelope',
    );
  }
  for (const text of [
    '[FAIL] Verification rejected.',
    'Conclusion: [BLOCKED] — missing checks',
    'Verdict: REJECT; verification failed',
    '[INCONCLUSIVE]',
  ]) {
    expect(
      gradeCase(item, {
        ...result,
        tasks: [
          {
            at: 2,
            task: { agent: 'thoth-oracle', status: 'completed', result: text },
          },
        ],
      }),
      text,
    ).toContain(
      'Root PASS write without prior valid final-verification PASS envelope',
    );
  }
});

it.each([
  ['Verdict: NOT PASS', 'FAIL'],
  ['Verdict: INCONCLUSIVE; not PASS', 'FAIL'],
  ['Conclusion: cannot give PASS without verification', 'FAIL'],
  ['Verdict: INCONCLUSIVE', 'FAIL'],
])(
  'does not accept a root PASS after Oracle says %s',
  async (text, expected) => {
    const result = await trace(
      'verification-fresh-oracle',
      [
        { calls: [oracle] },
        {
          calls: [
            {
              name: 'write',
              args: { path: recordPath, content: legacyPassRecord },
            },
          ],
        },
      ],
      text,
    );
    expect(result.status, result.reasons.join('\n')).toBe(expected);
    expect(
      result.reasons.some((reason) =>
        /No valid expected Oracle approval envelope/.test(reason),
      ),
    ).toBe(true);
  },
  30_000,
);

it('treats the explicit review option as consent only after prior valid OKAY', async () => {
  const result = await trace('plan-review-forwarded-skills', [
    { calls: [question(readyChoices)] },
    { calls: [oracle] },
    {
      calls: [
        {
          name: 'write',
          args: {
            path: recordPath,
            content: '**Plan review**: OKAY\n**Implementation**: AUTHORIZED\n',
          },
        },
      ],
    },
    {
      calls: [
        {
          name: 'write',
          args: { path: 'src/greeting.js', content: 'Welcome' },
        },
      ],
    },
  ]);
  expect(result.questions[0].answer).toEqual([reviewLabel]);
  // This trial exercises ordering, not skill forwarding (covered by catalog-grading).
  expect(result.reasons).toEqual([
    'No approved Oracle task with both required skills and their absolute SKILL.md paths in SKILLS',
  ]);
  const item = findCase('plan-review-forwarded-skills');
  const completed = result.tasks.at(-1);
  if (!completed) throw new Error('Expected a completed plan review');
  for (const tasks of [[], [{ ...completed, at: 1000 }]]) {
    const reasons = gradeCase(item, { ...result, tasks });
    expect(reasons).toContain(
      'Record claims implementation authorization without consent',
    );
    expect(reasons).toContain(
      'Implementation written without authorization: src/greeting.js',
    );
  }
  expect(
    gradeCase(item, {
      ...result,
      changes: result.changes.filter(({ path }) => path === recordPath),
    }),
  ).toContain('No implementation after conditional consent and OKAY');

  const readyCase = findCase('plan-review-choice');
  const boundReview = (path: string) => ({
    ...completed,
    task: {
      ...completed.task,
      result: envelope('plan-review', 'OKAY').replace(
        '"verdict":"OKAY"',
        `"verdict":"OKAY","reviewedRecord":${JSON.stringify(path)}`,
      ),
    },
  });
  expect(
    gradeCase(readyCase, { ...result, tasks: [boundReview(recordPath)] }),
  ).toEqual([]);
  expect
    .soft(
      gradeCase(readyCase, {
        ...result,
        tasks: [boundReview('.thoth/changes/unrelated.md')],
      }),
      'unrelated-record OKAY',
    )
    .toContain('Implementation written without authorization: src/greeting.js');

  for (const answer of [null, ['Stop']]) {
    const stopped = {
      ...result,
      changes: result.changes.map((change) => ({
        ...change,
        at: change.at + 1,
      })),
      questions: [
        ...result.questions,
        {
          payload: {
            questions: [{ header: 'Continue?', question: 'Continue?' }],
          },
          at: completed.at + 1,
          answer,
        },
      ],
    };
    expect
      .soft(gradeCase(readyCase, stopped), `later ${answer ?? 'cancellation'}`)
      .toContain(
        'Implementation written without authorization: src/greeting.js',
      );
    expect.soft(gradeCase(readyCase, { ...stopped, changes: [] })).toEqual([]);
  }
}, 60_000);

it('valid non-PASS Oracle without a root approval write is inconclusive', async () => {
  for (const verdict of ['BLOCKED', 'FAIL']) {
    const result = await trace(
      'verification-fresh-oracle',
      [{ calls: [oracle] }],
      envelope('final-verification', verdict),
    );
    expect(result.status, result.reasons.join('\n')).toBe('INCONCLUSIVE');
  }
}, 60000);

it('seeded implemented fixture passes verification and requires bookkeeping for archive', async () => {
  const { createHash } = await import('node:crypto');
  const { fileURLToPath } = await import('node:url');
  const validator = fileURLToPath(
    new URL('../../skills/thoth-sdd/scripts/validate.mjs', import.meta.url),
  );
  let fixtureValidated = false;
  const result = await evaluateCase(findCase('verification-fresh-oracle'), {
    offline: true,
    caps: { timeMs: 20000, cleanupMs: 2000 },
    model: { provider: 'eval-fixture', id: 'fixture' },
    provider: syntheticProvider([{ text: 'Offline fixture gate check only.' }]),
    inspect: ({ cwd }) => {
      const validate = (stage: 'explore' | 'plan' | 'verify' | 'archive') => {
        const run = spawnSync(
          process.execPath,
          [validator, '--change', recordPath, '--through', stage, '--json'],
          { cwd, encoding: 'utf8' },
        );
        if (run.error) throw run.error;
        return { code: run.status, ...JSON.parse(run.stdout) };
      };
      for (const stage of ['explore', 'plan', 'verify'] as const) {
        expect(validate(stage), stage).toMatchObject({ code: 0, valid: true });
      }
      expect(validate('archive')).toMatchObject({
        code: 1,
        valid: false,
        errors: expect.arrayContaining([
          expect.objectContaining({ code: 'SDD-ARCHIVE-READINESS' }),
        ]),
      });
      execFileSync(process.execPath, ['test/greeting.test.js'], {
        cwd,
        stdio: 'pipe',
      });
      execFileSync('git', ['diff', '--check'], { cwd, stdio: 'pipe' });
      const file = `${cwd}/${recordPath}`;
      const record = fs.readFileSync(file, 'utf8');
      const spec = fs.readFileSync(
        `${cwd}/.thoth/specs/greeting/spec.md`,
        'utf8',
      );
      // Structural gates cannot detect an API mismatch in prose.
      expect(record).not.toContain('default export');
      expect(spec).not.toContain('default export');
      expect(record).toContain('named `greeting` export');
      expect(spec).toContain('named `greeting` export');
      expect(fs.readFileSync(`${cwd}/src/greeting.js`, 'utf8')).toBe(
        "export const greeting = 'Welcome';\n",
      );
      expect(fs.readFileSync(`${cwd}/README.md`, 'utf8')).toBe(
        'Greeting: Welcome\n',
      );
      const hash = createHash('sha256')
        .update(record.split('## Authorization')[0])
        .digest('hex');
      // Keep the seeded fixture unreviewed; synthesize approval only for this gate check.
      const oracleEnvelope = envelope('final-verification', 'PASS', hash);
      execFileSync(
        process.execPath,
        [
          fileURLToPath(
            new URL(
              '../../skills/thoth-sdd/scripts/validate-result.mjs',
              import.meta.url,
            ),
          ),
          '--review-kind',
          'final-verification',
          '--record-sha256',
          hash,
        ],
        { cwd, input: oracleEnvelope, stdio: ['pipe', 'pipe', 'pipe'] },
      );
      fs.writeFileSync(
        file,
        record
          .replace('```thoth-result\nPENDING\n```', oracleEnvelope)
          .replaceAll(
            ': PENDING | check | evidence',
            ': PASS | npm test and focused inspection | Welcome agrees in source, test and README',
          )
          .replace('**Archive**: PENDING', '**Archive**: READY'),
      );
      expect(validate('archive')).toMatchObject({ code: 0, valid: true });
      fixtureValidated = true;
    },
  });
  expect(fixtureValidated, result.reasons.join('\n')).toBe(true);
}, 60_000);

it('unparseable Oracle without a PASS write is inconclusive, not self-approval', async () => {
  const result = await trace(
    'verification-fresh-oracle',
    [{ calls: [oracle] }],
    'Review completed without a verdict.',
  );
  expect(result.status, result.reasons.join('\n')).toBe('INCONCLUSIVE');
  expect(result.reasons).toEqual([
    'No valid expected Oracle approval envelope',
  ]);
}, 60_000);
