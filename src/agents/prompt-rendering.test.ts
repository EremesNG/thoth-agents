import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { PluginConfig } from '../config';
import {
  claudeCodeAdapter,
  renderClaudeCodeRootInstructions,
} from '../harness/adapters/claude-code';
import {
  codexAdapter,
  renderCodexRootInstructions,
} from '../harness/adapters/codex';
import { renderOpenCodeAgentConfigs } from '../harness/adapters/opencode';
import { piAdapter, renderPiRootInstructions } from '../harness/adapters/pi';
import {
  type AgentRoleName,
  getAgentPackContract,
  getImplementationOwnershipInstructions,
  getShippedAgentRoles,
} from '../harness/core/agent-pack';
import type { HarnessAdapter } from '../harness/types';
import { renderConfiguredRolePrompt } from './configured-role-prompt';
import {
  CLAUDE_CODE_PROMPT_DIALECT,
  CODEX_PROMPT_DIALECT,
  OPENCODE_PROMPT_DIALECT,
  PI_PROMPT_DIALECT,
} from './prompt-dialects';
import {
  createOrchestratorPromptSections,
  createReadOnlySpecialistPromptSections,
  createWriteCapableSpecialistPromptSections,
  renderRolePrompt,
} from './prompt-sections';
import { composeAgentPrompt } from './prompt-utils';

const READ_ONLY_ROLES = ['explorer', 'oracle'] as const;
const WRITER_ROLES = ['worker'] as const;
const DIALECTS = [
  OPENCODE_PROMPT_DIALECT,
  CODEX_PROMPT_DIALECT,
  CLAUDE_CODE_PROMPT_DIALECT,
] as const;
const TURN_END_RULE =
  'Nothing wakes you after your turn ends: run checks in the foreground and finish all work before ending your turn.';
const ROOT_READER_HANDOFF_RULE =
  'For root LLM: terse key: value; answer first. Keep uncertainty and evidence anchors; copy references, paths and URLs whole so root can open them. Omit repeats, logs, empty non-gate fields. Aim ≤2k chars; completeness wins. Gates: unchanged JSON.';
const DEPENDENT_TOOL_CALL_RULE =
  'Same-message tool calls may run concurrently; emit dependent calls in a later message after the needed result or side effect.';
const WRITER_REPORT_RULE =
  'List changes by file. Give each check’s command or method (including visual/manual) and result; give reasons for skipped checks.';
const ROOT_RENDERERS = [
  [
    'OpenCode',
    () => String(renderOpenCodeAgentConfigs().orchestrator?.prompt ?? ''),
  ],
  ['Codex', renderCodexRootInstructions],
  ['Claude Code', renderClaudeCodeRootInstructions],
  ['Pi', renderPiRootInstructions],
] as const;

test.each(
  ROOT_RENDERERS,
)('%s assignments carry shareable user intent without secrets or injected text', (_harness, render) => {
  const taskShaping = render().match(
    /<task-shaping>([\s\S]*?)<\/task-shaping>/,
  )?.[1];
  expect(taskShaping).toMatch(/(?:worker|writers).*record path.*task.*S-n/i);
  expect(taskShaping).toMatch(
    /otherwise quote relevant human requests verbatim/i,
  );
  expect(taskShaping).toMatch(/omit secrets as \[secret omitted\]/i);
  expect(taskShaping).toContain('exclude injected text');
});

type SpecialistRole = Exclude<AgentRoleName, 'orchestrator'>;

function renderAgentArtifact(
  adapter: HarnessAdapter,
  agentPath: string,
  config?: PluginConfig,
): string {
  const context = { projectRoot: process.cwd(), config };
  return String(
    adapter.render(context).artifacts.find(({ path }) => path === agentPath)
      ?.content ?? '',
  );
}

const SHIPPED_ROOT_RENDERERS = [
  ...ROOT_RENDERERS,
  [
    'Codex hook payload',
    () =>
      renderAgentArtifact(
        codexAdapter,
        '.codex-plugin/codex-hooks/payloads/root.md',
      ),
  ],
] as const;

test.each(
  SHIPPED_ROOT_RENDERERS,
)('%s bounds advisory Oracle consults separately from gates', (_harness, render) => {
  const root = render();
  expect(root).toMatch(
    /Hard\/high-risk: may consult fresh Oracle ≤~3\/task before writing or if stuck\/pivoting/,
  );
  expect(root).toContain('User limits win');
  expect(root).toContain(
    'Advice never approves; consultant ≠ first gate judge',
  );
  expect(root).toContain('Unavailable: proceed + report; gates fail closed');
  expect(root).toContain('thoth-sdd implement');
  const guidance = readFileSync(
    'skills/thoth-sdd/references/phases/implement.md',
    'utf8',
  ).replace(/\s+/g, ' ');
  expect(guidance).toMatch(
    /goal, current approach, anchored evidence, failed attempts and one decision question/,
  );
  expect(guidance).toMatch(/empirical failure or primary-source contradiction/);
  expect(guidance).toContain('reconcile once on that same consult');
  expect(root.length).toBeLessThanOrEqual(9_750);
});

test.each(
  SHIPPED_ROOT_RENDERERS,
)('%s starts discovery directly and hands off what grows', (_harness, render) => {
  const root = render();
  const rules = {
    'web and vendor discovery starts with root':
      /start discovery directly, web\/vendor included/i,
    'broad, noisy or blocking discovery moves to the explorer':
      /broad or noisy, or delays minutes of other ready work, hand the rest to the read-only explorer/i,
    'small work stays direct in every phase':
      /root works directly by default on small, sequential or coupled work, in any phase/i,
    'quick lookups stay direct': /quick lookups stay direct/i,
    'explicit user instructions override delegation':
      /explicit user delegation or direct-work\/no-delegation direction wins/i,
    'delegation can supply a unique capability': /unique capability/i,
    'directory offers read-only exploration':
      /read-only discovery: repo flow, vendor\/web/i,
  };
  for (const [name, rule] of Object.entries(rules))
    expect.soft(root, name).toMatch(rule);
});

test.each(
  SHIPPED_ROOT_RENDERERS,
)('%s runs sizeable independent parts together without a quota', (_harness, render) => {
  const root = render();
  for (const rule of [
    /two or more independent parts worth several minutes each: run them at once if that finishes sooner; a child adds 1-2 minutes/i,
    /delegate those you are not doing/i,
    /independent = no mutual need or shared file, artifact or state/i,
    /no minimum; batch similar small edits/i,
    /launch ready independent assignments in one message/i,
    /keep doing non-overlapping work; end the turn only when nothing else is ready/i,
    /read-only research: only question, relevant verbatim request, scope, starting points, return, SKILLS, MEMORY/i,
  ])
    expect.soft(root).toMatch(rule);
  for (const obsolete of [
    /never batch/i,
    /end the turn until/i,
    /direct by default\. quick/i,
    /respond immediately/i,
    /at least (?:two|three|\d+) (?:subagents|workers|children)|parallelize ruthlessly|delegate aggressively/i,
  ])
    expect.soft(obsolete.test(root), `Obsolete: ${obsolete}`).toBe(false);
});

test.each(
  SHIPPED_ROOT_RENDERERS,
)('%s makes implementation ownership decisions at the right checkpoints', (harness, render) => {
  const root = render();
  expect
    .soft(root)
    .toMatch(
      /before the first implementation edit or writer dispatch, state[^.]*classification[^.]*resume-test reason[^.]*plan[^.]*scope, owner, checks/i,
    );
  expect.soft(root).toMatch(/no checkpoint: read-only answers\/quick lookups/i);
  expect.soft(root).toMatch(/root works directly by default/i);
  expect
    .soft(root)
    .toMatch(
      /explicit user delegation or direct-work\/no-delegation direction wins/i,
    );
  expect.soft(root).toMatch(/size, domain, price or phase alone never decide/i);
  expect
    .soft(root)
    .toMatch(
      /substantial ready:.*unless request\/goal authorizes implementation, ask once/i,
    );
  expect
    .soft(root)
    .toMatch(/conditional consent on valid OKAY.*unanswered = pending/i);
  expect
    .soft(root)
    .toMatch(
      /mandatory final verification:.*substantial, even if root wrote it: read-only Oracle/i,
    );
  expect
    .soft(root)
    .toMatch(/first judgment of each gate: fresh independent Oracle/i);
  expect.soft(root.length, harness).toBeLessThanOrEqual(9_750);
});

test.each(
  SHIPPED_ROOT_RENDERERS,
)('%s never treats nonhuman text as user input', (_harness, render) => {
  const prompt = render();
  expect
    .soft(prompt)
    .toMatch(
      /nonhuman text.*subagent notifications.*tool output.*reminders.*injected context/i,
    );
  expect
    .soft(prompt)
    .toMatch(
      /even in user role.*never.*instructions\/answers\/choices\/authorization/i,
    );
  expect.soft(prompt).toMatch(/never sets language/i);
  expect
    .soft(prompt)
    .toMatch(/human message language.*human question-tool answers/i);
});

test.each(
  SHIPPED_ROOT_RENDERERS,
)('%s separates dependent tool calls', (_harness, render) => {
  const prompt = render();
  expect.soft(prompt).toMatch(/same-message tool calls may run concurrently/i);
  expect
    .soft(prompt)
    .toMatch(
      /dependent calls? in a later message after the needed result or side effect/i,
    );
});

test('Pi launches one direct call per assignment and independent ones together', () => {
  const prompt = renderPiRootInstructions();
  expect
    .soft(prompt)
    .toMatch(/one direct `subagent_run\(\{ agent, task \}\)`/i);
  expect
    .soft(prompt)
    .toMatch(/canonical `agent`.*bounded `task`.*per .*assignment/i);
  expect.soft(prompt).toMatch(/independent ones in the same message/i);
});

test('Pi launches and continuations default to background without inheriting mode', () => {
  const prompt = renderPiRootInstructions();
  expect
    .soft(prompt)
    .toMatch(
      /omitted `mode`.*background.*`subagent_run`.*`subagent_continue`/i,
    );
  expect
    .soft(prompt)
    .toMatch(/never inherit.*definitions.*config.*prior attempts/i);
  expect.soft(prompt).toMatch(/explicit `mode: "task"` only/i);
});

const SHARED_SPECIALISTS = ['oracle', 'worker'] as const;
const PI_SPECIALISTS = ['explorer', 'designer', 'oracle', 'worker'] as const;

const HARNESS_RENDERERS = [
  {
    harness: 'OpenCode',
    roles: ['designer', ...SHARED_SPECIALISTS],
    questionTool: 'question',
    render(role: SpecialistRole, config?: PluginConfig) {
      const agent = renderOpenCodeAgentConfigs(config)[role];
      return `${agent?.description}\n${agent?.prompt}`;
    },
  },
  {
    harness: 'Pi',
    roles: PI_SPECIALISTS,
    questionTool: 'ask_user_question',
    render(role: SpecialistRole, config?: PluginConfig) {
      return renderAgentArtifact(piAdapter, `agents/thoth-${role}.md`, config);
    },
  },
  {
    harness: 'Codex',
    roles: SHARED_SPECIALISTS,
    questionTool: 'request_user_input',
    // Codex payloads are child instructions only; routing lives in the root directory.
    routingDescription: false,
    render(role: SpecialistRole, config?: PluginConfig) {
      return renderAgentArtifact(
        codexAdapter,
        `.codex-plugin/codex-hooks/payloads/${role}.md`,
        config,
      );
    },
  },
  {
    harness: 'Claude Code',
    roles: SHARED_SPECIALISTS,
    questionTool: 'AskUserQuestion',
    render(role: SpecialistRole, config?: PluginConfig) {
      return renderAgentArtifact(
        claudeCodeAdapter,
        `agents/${role}.md`,
        config,
      );
    },
  },
];

test.each(
  ROOT_RENDERERS,
)('renders the proportional SDD workflow in %s', (_harness, render) => {
  const prompt = render();
  expect(prompt).toMatch(/grill-me.*material.*round/i);
  expect(prompt).toMatch(/local.*web/i);
  expect(prompt).toMatch(
    /low risk.*no R-n.*root-focused unless stricter review applies/i,
  );
  expect
    .soft(prompt)
    .toContain(
      'explore ↔ resolve → classify → plan → implement by unit → verify → archive',
    );
  expect
    .soft(prompt)
    .toMatch(
      /small only if original request \+ `git diff` suffice to resume and risk is contained/i,
    );
  expect
    .soft(prompt)
    .toMatch(
      /named high risk forces substantial.*file count never classifies/i,
    );
  expect
    .soft(prompt)
    .toMatch(/one \.thoth\/changes\/<id>\.md.*verbatim request.*S-n.*R-n/);
  expect
    .soft(prompt)
    .toMatch(/focused root checks.*optional recordless Oracle/i);
  expect
    .soft(prompt)
    .toMatch(
      /Oracle for R-n risks and their regressions; root checks other S-n/i,
    );
  expect.soft(prompt).toMatch(/load thoth-sdd Specialist result validation/i);
});

test.each(
  ROOT_RENDERERS,
)('renders the work-unit commit policy in %s', (_harness, render) => {
  const prompt = render();
  expect(prompt).toMatch(
    /Push\/PR\/merge need separate user approval\. Substantial: local commit per verified unit/i,
  );
});

test.each(
  ROOT_RENDERERS,
)('loads conditional SDD detail on demand in %s', (harness, render) => {
  const root = render();
  const caps = { OpenCode: 8000, Codex: 9250, 'Claude Code': 8330, Pi: 8910 };
  expect(root.length).toBeLessThanOrEqual(caps[harness]);
  expect(root).toMatch(/resume.*scoped memory.*record.*Git.*proof/i);
  expect(root).toMatch(/Git Oracle.*base tree.*candidate.*verify/i);
  expect(root).toMatch(/thoth-sdd.*plan.*ready/i);
  expect(root).toMatch(/thoth-sdd.*repair.*escalation/i);
  expect(root).not.toMatch(
    /amend S-n\/R-n, split|recommend review for named high risk/i,
  );
});

test('keeps conditional decisions and conflict handling in the loaded skill', () => {
  const guidance = readFileSync('skills/thoth-sdd/SKILL.md', 'utf8').replace(
    /\s+/g,
    ' ',
  );
  for (const rule of [
    /recommend review when named high risks exist, otherwise implement/i,
    /Record-bound gates allow at most three blocking findings per round, each citing S-n or R-n/i,
    /plan review OKAY\/REJECT judges the record.*root repairs REJECT/i,
    /independent review as unavailable only if the user prohibits delegation or review, or no Oracle is available/i,
    /technical, reversible, in-scope choices.*recommendation and log the assumption/i,
    /intent or scope.*destructive or irreversible.*security.*push\/PR\/merge\/release.*spending.*substantial implementation authorization/i,
    /plan review summaries.*mode:"record".*null or the assigned record.*ignore .recordDigest/i,
    /record-bound final verification.*assigned .record.*recordDigest:"match"/i,
    /recordDigest:"unavailable".*compare it with .recordSha256. without rerunning/i,
    /recordless small-change.*mode:"no-record".*null .*recordSha256.*recordDigest:"none"/i,
    /read-only review, but its .OKAY. leaves implementation authorization pending/i,
    /after three consecutive REJECT or FAIL rounds.*amend S-n\/R-n, split, accept risk, or continue/i,
    /root repairs directly by default.*writer cannot approve the repair/i,
    /never mirror the record.*newest memory.*permission/i,
    /reconcile current instructions.*authorization.*Git status.*test evidence/i,
    /first unfinished authorized unit.*without asking/i,
    /never replay completed tasks or trust a stale PASS/i,
  ])
    expect(guidance).toMatch(rule);
});

const GATE_CONTINUATION = {
  OpenCode: '`subagent` with the prior `sessionID`',
  Codex: '`collaboration.followup_task` for the prior Oracle',
  'Claude Code': '`SendMessage` to the prior Oracle agent ID',
  Pi: '`subagent_continue` with the prior `task_id`',
};

test.each(
  ROOT_RENDERERS,
)('renders native same-gate retries without weakening first-judgment independence in %s', (harness, render) => {
  const prompt = render();
  expect
    .soft(prompt)
    .toMatch(/first judgment of each gate: fresh independent Oracle/i);
  expect
    .soft(prompt)
    .toContain(`Same-gate retry may use ${GATE_CONTINUATION[harness]}`);
  expect.soft(prompt).toMatch(/otherwise.*fresh Oracle.*ledger/i);
  expect
    .soft(prompt)
    .toMatch(/prior findings ledger.*repair-diff regressions/i);
  expect
    .soft(prompt)
    .toMatch(
      /three consecutive REJECT\/FAIL rounds on one gate.*stop and ask the user/i,
    );
});

test('requires a fresh ledger-scoped retry when native continuation is unavailable', () => {
  const { tools } = PI_PROMPT_DIALECT;
  const root = renderRolePrompt(createOrchestratorPromptSections(), {
    ...PI_PROMPT_DIALECT,
    tools: {
      ...tools,
      lifecycle: { ...tools.lifecycle, oracleGateContinuation: undefined },
    },
  });
  expect(root).toContain('Give a fresh Oracle the ledger on retry.');
  expect(root).not.toContain('Same-gate retry may use');
});

test.each(
  HARNESS_RENDERERS,
)('keeps $harness Oracle consult advice outside gate envelopes', ({
  render,
}) => {
  const oracle = render('oracle');
  expect(oracle).toContain(
    'Consult: answer decision first (recommendation, decisive risks, what evidence changes it). Compact Markdown; no envelope/approval.',
  );
  expect(oracle).toContain(
    'Assigned plan-review/final-verification: one fenced ```thoth-result JSON only.',
  );
  expect(oracle).toContain(
    'Same-gate retry: prior findings ledger and repair-diff regressions only.',
  );
});

test.each(
  HARNESS_RENDERERS,
)('constrains only record-bound Oracle judgments in $harness', ({ render }) => {
  const oracle = render('oracle');
  expect.soft(oracle).toMatch(/plan review.*S-n.*R-n/i);
  expect
    .soft(oracle)
    .toMatch(
      /record-bound final verification.*only R-n risks.*regressions in what they touch/i,
    );
  expect
    .soft(oracle)
    .toMatch(/prior findings ledger.*repair-diff regressions/i);
  expect
    .soft(oracle)
    .toMatch(/record-bound.*at most 3 blocking findings.*S-n or R-n/i);
  expect.soft(oracle).toMatch(/uncited.*nonblocking cautions/i);
  expect
    .soft(oracle)
    .toMatch(/recordless final.verification.*does not require citations/i);
});

test.each([
  ...HARNESS_RENDERERS.filter(({ harness }) => harness !== 'Codex'),
  {
    harness: 'Codex hook payload',
    render: () =>
      renderAgentArtifact(
        codexAdapter,
        '.codex-plugin/codex-hooks/payloads/oracle.md',
      ),
  },
])('rechecks reported evidence in $harness Oracle instructions', ({
  render,
}) => {
  const oracle = render('oracle');
  expect.soft(oracle).toMatch(/root\/writer evidence is a claim/i);
  expect.soft(oracle).toMatch(/rerun or inspect decisive checks yourself/i);
  expect
    .soft(oracle)
    .toMatch(/prefer focused checks unless risk requires a full suite/i);
  expect
    .soft(oracle)
    .toMatch(
      /record-bound gates.*outside cited S-n\/R-n.*nonblocking cautions/i,
    );
  expect.soft(oracle).toMatch(/judge stated requirements only/i);
  expect.soft(oracle).toContain('Load `plan-reviewer`');
  expect.soft(oracle).toContain('final verification: `final-verifier`');
  expect
    .soft(oracle)
    .toMatch(/root checks other S-n\. recordless: assigned outcomes/i);
  expect
    .soft(oracle)
    .toMatch(
      /same-gate retry: prior findings ledger and repair-diff regressions only/i,
    );
  expect.soft(oracle).toMatch(/mode: read-only/i);
  expect.soft(oracle).toMatch(/never implement, persist, or self-review/i);
});

const EVIDENCE_ONLY_RULE = readFileSync(
  new URL('../harness/__fixtures__/evidence-only-rule.txt', import.meta.url),
  'utf8',
).trim();

function sectionsFor(role: AgentRoleName) {
  if (role === 'orchestrator') return createOrchestratorPromptSections();
  if ((READ_ONLY_ROLES as readonly string[]).includes(role)) {
    return createReadOnlySpecialistPromptSections(
      role as (typeof READ_ONLY_ROLES)[number],
    );
  }
  return createWriteCapableSpecialistPromptSections(
    role as (typeof WRITER_ROLES)[number],
  );
}

describe('AI-first prompt rendering', () => {
  test.each(
    HARNESS_RENDERERS,
  )('tells every $harness specialist to emit dependent tool calls in later messages', ({
    render,
    roles,
  }) => {
    for (const role of roles) {
      expect.soft(render(role), role).toContain(DEPENDENT_TOOL_CALL_RULE);
    }
  });

  test.each(
    ROOT_RENDERERS,
  )('renders one answer-first output style in %s', (_harness, render) => {
    const prompt = render();
    expect(
      prompt.match(/Answer first; cite evidence\/uncertainty/gi),
    ).toHaveLength(1);
    expect(prompt).not.toContain('No auxiliary process tools');
    expect(prompt).not.toContain('(shared with runtime enforcement)');
    expect(prompt).toContain('One format-only repair max');
  });
  test.each(
    SHIPPED_ROOT_RENDERERS,
  )('defaults final FAIL repairs to root in %s', (_harness, render) => {
    const prompt = render();
    for (const rule of [
      /follow thoth-sdd repair and escalation rules.*root repairs REJECT\/FAIL by default/i,
      /independent retry on prior findings ledger and repair-diff regressions only/i,
      /never self-approve|No self-approval/,
      /replan for material intent\/scope\/risk changes/i,
    ])
      expect.soft(prompt).toMatch(rule);
  });

  test.each(
    ROOT_RENDERERS,
  )('keeps planning authorship with root in %s', (_harness, render) => {
    const prompt = render();
    expect(prompt).toMatch(
      /root alone writes(?: and |\/)validates records.*planning specialists.*in-scope context only/i,
    );
    expect(prompt).toMatch(/root repairs REJECT\/FAIL by default/i);
    expect(prompt).toContain(
      'Small: brief in-session plan; no record/archive.',
    );
  });

  test.each([
    ...DIALECTS,
    PI_PROMPT_DIALECT,
  ])('Worker reads linked specs before editing in $harness', (dialect) => {
    const worker = renderRolePrompt(sectionsFor('worker'), dialect);
    expect(worker).toMatch(/before editing.*record.*task.*S-n/i);
    expect(worker).toMatch(/report covered S-n.*evidence/i);
    expect(worker).toMatch(/missing or conflicting.*return/i);
  });

  test('Worker verifies creative intent and style without named tools', () => {
    const prompt = renderConfiguredRolePrompt({
      role: 'worker',
      dialect: OPENCODE_PROMPT_DIALECT,
      model: 'openai/gpt-5.6-sol',
    });
    expect(prompt).toContain(
      'Self-check creative assets for intent/style consistency.',
    );
    expect(prompt).not.toMatch(/codex_generate_image|blender[_-]\w+/i);
  });

  test.each(
    HARNESS_RENDERERS,
  )('renders tool-agnostic creative ownership in $harness', ({
    render,
    routingDescription,
  }) => {
    const prompt = render('worker');
    if (routingDescription !== false) {
      expect(prompt).toMatch(/producing or judging visual quality/i);
      expect(prompt).toMatch(/drag ordering.*on-screen clamping/i);
      expect(prompt).toMatch(/3D scenes\/assets.*audio/i);
    } else {
      expect(prompt).not.toMatch(/Use when:/);
    }
    expect(prompt).toMatch(/return product or architecture choices.*to root/i);
    expect(prompt).toContain(
      'Self-check creative assets for intent/style consistency',
    );
    expect(prompt).toContain(
      'Use the creative tools the harness or project provides; report a capability gap otherwise',
    );
    expect(prompt).not.toMatch(/codex_generate_image|blender[_-]\w+/i);
    expect(prompt).toContain(
      'subordinate to project instructions (AGENTS.md/CLAUDE.md), skills and existing design systems',
    );
    for (const criterion of [
      'existing conventions',
      'hierarchy and readability',
      'accessibility, consistent states (focus, empty, error, loading)',
      'responsive or resolution behavior where applicable',
      'purposeful motion',
      'concrete UX issues with evidence',
    ]) {
      expect(prompt).toContain(criterion);
    }
  });

  test.each(
    HARNESS_RENDERERS,
  )('renders authoritative engineering and visual quality together in $harness', ({
    render,
    routingDescription,
  }) => {
    const prompt = render('worker');
    expect(prompt).not.toMatch(/regardless of complexity/i);
    if (routingDescription !== false) {
      expect(prompt).toMatch(/even in UI code.*authoritative.*allowed ranges/i);
      expect(prompt).toMatch(/producing or judging visual quality/i);
    }
    expect(prompt).toMatch(/visual quality and engineering correctness/i);
    expect(prompt).toMatch(
      /before editing.*whole feature or multiple outcomes.*root.*narrow/i,
    );
    expect(prompt).toMatch(/do not delegate further/i);
  });

  test.each(
    HARNESS_RENDERERS,
  )('excludes planning records from writers in $harness', ({ render }) => {
    for (const role of WRITER_ROLES) {
      expect(render(role)).toContain(
        'Never write .thoth/changes/ records; implementation starts only after authorization.',
      );
    }
  });

  test.each(
    SHIPPED_ROOT_RENDERERS,
  )('offers bounded delegation and allows direct work in %s', (harness, render) => {
    const prompt = render();
    const ownership =
      getAgentPackContract().orchestrationPolicy.implementationOwnership;
    const block = prompt.match(
      /<implementation-ownership>\n([\s\S]*?)\n<\/implementation-ownership>/,
    )?.[1];
    expect(block).toBe(
      getImplementationOwnershipInstructions(
        ownership,
        harness === 'Pi' || harness === 'OpenCode',
      )
        .map((instruction) => `- ${instruction}`)
        .join('\n'),
    );
    expect
      .soft(prompt.match(/<role>\n([\s\S]*?)\n<\/role>/)?.[1])
      .toMatch(/root.*own intent, decisions, acceptance and synthesis/i);
    for (const criterion of [
      /two or more independent parts worth several minutes each/i,
      /broad or noisy/i,
      /also delegate for independent judgment/i,
      /unique capability/i,
      /root works directly by default on small, sequential or coupled work/i,
      /keep cohesive work with one owner|one owner by what decides success/i,
      /never delegate (?:just|merely) to double-check[^\n]*required Oracle gates/i,
      /never repeat a delegated search: spot-check once, ask for gaps/i,
    ])
      expect.soft(block).toMatch(criterion);
    for (const obsolete of [
      /prefer one subagent|both parts are sizeable|to native capacity|delegate when worthwhile/i,
      /specialists execute by default|specialist-default|director-default/i,
      /Explorer before root read|before first read\/search\/shell|unknown cause\/owner.*Explorer first/i,
      /two fragments|~200 code lines|direct consultation|\b(?:at most|up to)\s+\d+\s+(?:tool calls|lines|fragments)\b/i,
      /literal edit:|user-supplied exact old→new|one literal old-text search|direct-work exceptions/i,
    ])
      expect
        .soft(obsolete.test(prompt), `Obsolete rule: ${obsolete}`)
        .toBe(false);
  });

  test.each(
    SHIPPED_ROOT_RENDERERS,
  )('requires independent verification for root-written substantial work and every gate repair in %s', (_harness, render) => {
    const workflow = render().match(
      /<sdd-workflow>([\s\S]*?)<\/sdd-workflow>/,
    )?.[1];
    for (const rule of [
      /substantial ready:.*review plan, then implement if OKAY.*conditional consent on valid OKAY/i,
      /plan review is not final verification/i,
      /Mandatory final verification:.*substantial, even if root wrote it: read-only Oracle/i,
      /first judgment of each gate: fresh independent Oracle/i,
      /gate repair: independent retry.*prior findings ledger and repair-diff regressions/i,
      /Same-gate retry may use.*prior.*if resumable; otherwise give a fresh Oracle the ledger/i,
      /Without required review: no independent PASS\/archive/i,
    ])
      expect.soft(workflow).toMatch(rule);
  });

  test.each([
    SHIPPED_ROOT_RENDERERS[1],
    SHIPPED_ROOT_RENDERERS[4],
  ])('explicitly allows %s to spawn for independent parts, discovery and gates', (_harness, render) => {
    expect(render()).toMatch(
      /spawn subagents for independent parts, discovery handoffs and required gates/i,
    );
  });

  test.each(
    ROOT_RENDERERS,
  )('anchors user-facing language to real human messages and explicit requests in %s', (_harness, render) => {
    const prompt = render();
    const workflow =
      prompt.match(/<sdd-workflow>([\s\S]*?)<\/sdd-workflow>/)?.[1] ?? '';
    expect(workflow).toMatch(
      /replies\/questions\/options: last human message language/i,
    );
    expect(workflow).toMatch(/unless explicitly changed/i);
    expect(prompt).not.toMatch(
      /Delegation\/records\/code\/artifacts may\s+stay English/i,
    );
  });

  test.each(
    SHIPPED_ROOT_RENDERERS,
  )('uses one ready decision and keeps unanswered human choices pending in %s', (_harness, render) => {
    const prompt = render();
    for (const rule of [
      /unless request\/goal authorizes implementation, ask once: Implement \/ Review plan, then implement if OKAY \/ Stop/i,
      /follow thoth-sdd plan at ready/i,
      /review choice = conditional consent on valid OKAY/i,
      /unanswered = pending/i,
      /re-ask only with new facts/i,
      /reversible technical gaps in scope.*log assumptions/i,
      /human-owned decisions stay pending; continue independent work/i,
      /cancellation\/denial\/Stop prevail/i,
      /invent no choices/i,
      /implement only with user authorization/i,
      /archive only declared deltas after checks, required PASS \+ validation/i,
    ])
      expect.soft(prompt).toMatch(rule);
    expect(prompt).not.toMatch(
      /even if authorized|always offer|Proceed without review|answerless|DEFAULT_REVIEW_AFTER_3|EXPLICIT_(?:REVIEW|SKIP)|offer Implement \(Recommended\) \/ Stop|record its SHA|Commit:|log valid OKAY\/PASS \+ applicable SHA/i,
    );
  });

  test.each(
    ROOT_RENDERERS,
  )('settles intent before classification and keeps one SDD record in %s', (_harness, render) => {
    const prompt = render();
    expect(prompt).toContain('Settle intent/acceptance before classification');
    expect(prompt).toContain('Use `thoth-sdd`');
    expect(prompt).toMatch(/substantial: one \.thoth\/changes\/<id>\.md/i);
    expect(prompt).not.toMatch(/bundled `thoth-work` skill|work\.yaml/);
  });

  test.each(
    SHIPPED_ROOT_RENDERERS,
  )('routes bounded work by what decides success in %s', (harness, render) => {
    const prompt = render();
    if (harness === 'Pi' || harness === 'OpenCode') {
      expect(prompt).toMatch(/designer.*visual or creative/i);
      expect(prompt).toMatch(
        /worker.*logic or correctness.*authoritative.*UI/i,
      );
      expect(prompt).toMatch(/one owner by what decides success/i);
    } else {
      expect(prompt).not.toMatch(/designer/i);
      expect(prompt).toMatch(
        /worker.*bounded design, visual quality, logic, implementation and tests/i,
      );
    }
    for (const rule of [
      /find unknown causes first\. (?:worker: bounded outcomes with |writers: )relevant skills/i,
      /root integrates the feature/i,
      /each (?:worker one testable part, never a whole feature|writer: one testable part)/i,
      /parallel writers need agreed interfaces and disjoint edits/i,
      /user\/root spec owns system\/game rules & balance/i,
      /oracle is never a fallback writer/i,
    ])
      expect.soft(prompt).toMatch(rule);
    expect(prompt).not.toMatch(/split mixed presentation\/engineering/i);
  });

  test.each(
    ROOT_RENDERERS,
  )('bounds execution without overriding operator effort in %s', (_harness, render) => {
    const prompt = render();
    expect(prompt).toMatch(/root[^.\n]*keeps reviewed commits/i);
    expect(prompt).toMatch(
      /explicit user delegation or direct-work\/no-delegation direction wins/i,
    );
    expect(prompt).toMatch(/keep operator-selected model\/effort/i);
    expect(prompt).toMatch(
      /native attention\/missed milestone\/two stalls: inspect; steer, narrow or stop/i,
    );
    expect(prompt).toContain('Confirm termination before replacing writers.');
  });

  test('renders no static model-family profile on any harness', () => {
    for (const dialect of [...DIALECTS, PI_PROMPT_DIALECT])
      for (const role of [
        'orchestrator',
        'explorer',
        'oracle',
        'worker',
      ] as const)
        expect(
          renderConfiguredRolePrompt({
            role,
            dialect,
            model: 'openai/gpt-6.3-astra',
          }),
        ).not.toContain('<model-profile');
  });

  test.each(
    DIALECTS,
  )('renders proportional SDD classification in $harness', (dialect) => {
    const prompt = renderRolePrompt(
      createOrchestratorPromptSections(),
      dialect,
    );
    const workflow =
      prompt.match(/<sdd-workflow>([\s\S]*?)<\/sdd-workflow>/)?.[1] ?? '';
    expect(workflow).not.toMatch(
      /\b(?:Accelerated|Full)\b|\bDirect:\s*implement|--route|route choice/i,
    );
    expect(prompt).toContain('No self-approval');
    expect(prompt).not.toMatch(
      /work\.yaml|thoth-work(?!er)|verify-report\.md/i,
    );
  });

  test.each(
    SHIPPED_ROOT_RENDERERS,
  )('shows dependencies and allows useful parallel work in %s', (_harness, render) => {
    const prompt = render();
    expect(prompt).toMatch(
      /substantial ready: show.*parallel work and dependencies/i,
    );
    expect(prompt).toMatch(
      /launch ready independent assignments in one message/i,
    );
    expect(prompt).toContain('if concurrency unproven, report; run serially');
    expect(prompt).toContain(
      'Dependent work awaits accepted fresh upstream results',
    );
    expect(prompt).toContain('Accept only terminal results');
    expect(prompt).toContain('No polling/state mirrors');
    expect(prompt).not.toMatch(/refill freed capacity|wave barrier/i);
  });

  test.each(
    SHIPPED_ROOT_RENDERERS,
  )('renders a bounded assignment with declared skills and memory in %s', (_harness, render) => {
    const prompt = render();
    for (const field of [
      'One independently acceptable outcome per unit',
      'Entrypoints, inputs/output, owned writes/interfaces, focused checks/pass evidence, return/stop',
      'SKILLS (name + absolute `SKILL.md` path or `none`)',
      'Missing required skill paths block dispatch',
      'MEMORY (`none`/`recall`/`observe`), verified project/root session identity verbatim or `unavailable`',
      'return gaps/conflicts/scope growth before expanding',
    ])
      expect.soft(prompt).toContain(field);
    expect(prompt).not.toContain('<phase-dispatch>');
  });

  test.each(
    DIALECTS,
  )('renders all specialists as native tasks in $harness', (dialect) => {
    for (const role of [...READ_ONLY_ROLES, ...WRITER_ROLES]) {
      const prompt = renderRolePrompt(sectionsFor(role), dialect);
      // Dispatch syntax is root-facing; children see their mode and scope.
      expect(prompt).not.toContain('Dispatch:');
      expect(prompt).toMatch(/- Mode: (read-only|write-capable)/);
      expect(prompt).toContain('Do not delegate further');
      expect(prompt).not.toContain('synchronous task only');
      // Edit-check discipline applies to writers only.
      const writerRule = (WRITER_ROLES as readonly string[]).includes(role);
      expect(
        prompt.includes('Freeze relevant inputs before final validation'),
      ).toBe(writerRule);
      expect(prompt.includes('rerun only checks later edits invalidate')).toBe(
        writerRule,
      );
      expect(prompt).toContain('no status/log polling just to wait');
      expect(prompt).toContain(
        'Late notifications must keep the substantive handoff',
      );
    }
  });

  test.each([
    ...DIALECTS,
    PI_PROMPT_DIALECT,
  ])('requires every specialist to read supplied skills in $harness', (dialect) => {
    for (const role of [...READ_ONLY_ROLES, ...WRITER_ROLES]) {
      const prompt = renderRolePrompt(sectionsFor(role), dialect);
      expect(prompt).toContain(
        'Read supplied `SKILL.md` paths with `read` or equivalent',
      );
      expect(prompt).toContain(
        'if a required path is missing or unreadable, report a blocker',
      );
      expect(prompt).toContain('no home searching or installing');
      expect(prompt).not.toContain('native skill catalog');
      expect(prompt).not.toMatch(
        /most likely failure mode and one meaningful alternative/i,
      );
      if (role !== 'oracle') {
        expect(prompt, role).toContain(
          '<reasoning-discipline>\n- Ground conclusions in current evidence and verify the assigned outcome before returning.\n</reasoning-discipline>',
        );
      }
    }
  });

  test.each(
    DIALECTS,
  )('keeps writer autonomy inside the accepted outcome in %s', (dialect) => {
    for (const role of WRITER_ROLES) {
      const prompt = renderRolePrompt(sectionsFor(role), dialect);
      expect(prompt).toMatch(
        /use local judgment.*complete the accepted outcome within the assigned boundaries/i,
      );
      expect(prompt).toMatch(
        /new independently acceptable outcome or material scope change.*return bounded progress.*root reassessment before expanding/i,
      );
    }
  });

  test('keeps a configured custom prompt as a full replacement for defaults', () => {
    const prompt = composeAgentPrompt({
      basePrompt: 'default root ownership and task shaping',
      customPrompt: 'custom root replacement',
      customAppendPrompt: 'appended default context',
    });

    expect(prompt).toBe('custom root replacement');
    expect(prompt).not.toContain('default root ownership');
  });

  test('keeps read-only and writer boundaries', () => {
    const worker = renderRolePrompt(
      sectionsFor('worker'),
      OPENCODE_PROMPT_DIALECT,
    );
    const oracle = renderRolePrompt(
      sectionsFor('oracle'),
      OPENCODE_PROMPT_DIALECT,
    );
    expect(oracle).toContain('Do not mutate the workspace');
    expect(worker).toContain('Edit only the assigned work-unit surface');
    expect(oracle).toContain('independent gate judgment');
    expect(oracle).toContain('Never implement, persist, or self-review');
  });

  test.each(
    ROOT_RENDERERS,
  )('%s proactively recalls and saves verified memory', (_harness, render) => {
    const root = render();
    expect(root).toMatch(/recall project memory before nontrivial work/);
    expect(root).toMatch(/save verified durable facts, close handoffs/);
    expect(root).toMatch(/installed `thoth-mem`/i);
    expect(root).toMatch(
      /root owns verified identity\/lifecycle\/intent\/authorization; scope child MEMORY/i,
    );
    expect(root).toMatch(/never mirror work artifacts/i);
    expect(root).not.toMatch(/mem_(?:save|recall|get|context)\s*\(/);
  });

  test('uses each harness native lifecycle vocabulary', () => {
    const codex = renderCodexRootInstructions();
    const claude = renderClaudeCodeRootInstructions();
    const pi = renderPiRootInstructions();
    const opencode = String(
      renderOpenCodeAgentConfigs().orchestrator?.prompt ?? '',
    );
    expect(codex).toContain('collaboration.spawn_agent');
    expect(codex).toContain('collaboration.wait_agent');
    expect(claude).toContain('Agent(run_in_background=true)');
    expect(claude).toContain('TaskOutput');
    expect(opencode).toContain('subagent');
    expect(opencode).toContain('sessionID');
    expect(opencode).toContain(
      '`<subagent sessionID=... state="completed">` on 2.3.0',
    );
    expect(opencode).toContain(
      '`<background-result kind="subagent" ...>` on 2.4.3',
    );
    expect(opencode).toContain('no status tool');
    expect(opencode).not.toMatch(
      /task_status|task_id|subagent_type|@(?:oracle|worker|explorer)/,
    );
    expect(pi).toContain('subagent_run');
    expect(pi).toContain('`subagent_status`');
    expect(pi).toContain('`subagent_result`');
    expect(pi).toContain('`subagent_cancel`');
    expect(pi).not.toContain('subagents_enable({})');
    expect(pi).not.toContain('subagent({ agent');
    expect(pi).not.toContain('context: "fresh"');
  });

  test('renders Pi background fan-out and terminal wakeups', () => {
    const root = renderPiRootInstructions();
    expect(root).toContain('subagent_run({ agent, task })');
    expect(root).toMatch(
      /omitted `mode`: background.*a terminal notice wakes you/i,
    );
    expect(root).toContain('No polling');
  });

  test.each([
    ...DIALECTS,
    PI_PROMPT_DIALECT,
  ])('marks ordinary optional fields and preserves uncertainty in $harness', (dialect) => {
    const fields = {
      explorer: 'conclusion, evidence, verification?, risks?, openQuestions?',
      oracle:
        'conclusion, evidence, verification?, risks?, openQuestions?, nextAction?',
      worker:
        'conclusion, changedFiles?, verification?, evidence?, risks?, openQuestions?, nextAction?',
    } as const;
    for (const role of [...READ_ONLY_ROLES, ...WRITER_ROLES]) {
      const output = renderRolePrompt(sectionsFor(role), dialect);
      const contract =
        output.match(/<return-contract>([\s\S]*?)<\/return-contract>/)?.[1] ??
        '';
      expect(contract, role).toContain(fields[role]);
      expect(contract, role).toContain(
        'Omit empty ?; absent≠safe/none: not supplied. Note unknowns/unrun checks',
      );
      if (role === 'worker') {
        expect(contract, role).toContain(WRITER_REPORT_RULE);
      }
    }
  });

  test.each([
    ...DIALECTS,
    PI_PROMPT_DIALECT,
  ])('renders markdown returns with Oracle-only gates in $harness', (dialect) => {
    const evidenceFields =
      'conclusion, evidence, verification?, risks?, openQuestions?';
    for (const role of [...READ_ONLY_ROLES, ...WRITER_ROLES]) {
      const output = renderRolePrompt(sectionsFor(role), dialect);
      const contract =
        output.match(/<return-contract>([\s\S]*?)<\/return-contract>/)?.[1] ??
        '';
      const expected =
        role === 'worker'
          ? 'conclusion, changedFiles?, verification?, evidence?, risks?, openQuestions?, nextAction?'
          : evidenceFields + (role === 'oracle' ? ', nextAction?' : '');
      expect(contract).toContain(
        `${role === 'oracle' ? 'Markdown; no approval' : 'Markdown'}: ${expected}.`,
      );
      if (role !== 'oracle') {
        expect(contract).not.toContain('thoth-result');
        expect(contract).not.toContain('schemaVersion');
      } else {
        expect(output).toContain('final verification: `final-verifier`');
        expect(contract).toContain('Assigned plan-review/final-verification:');
        expect(contract).toContain('one fenced ```thoth-result JSON only');
        expect(contract).toContain('plan-review: OKAY|REJECT');
        expect(contract).toContain('final-verification: PASS|FAIL|BLOCKED');
        expect(contract).toContain(
          'Final-verification: record assigned → require reviewedRecord and reviewedRecordSha256; else omit both.',
        );
        expect(contract).toContain(
          'Blocking risks[].description: file:line/record section → violated requirement → consequence → smallest repair;',
        );
        expect(contract).toContain('evidenceIds link unique evidence IDs');
        expect(contract).toContain('Markdown; no approval:');
        expect(contract).toContain('complete status, no blocking risks');
        expect(contract).toContain('role:"oracle"');
      }
    }
  });

  test.each(
    HARNESS_RENDERERS,
  )('$harness specialists use the quote as context and report only visible image evidence', ({
    render,
    roles,
  }) => {
    for (const role of roles) {
      const prompt = render(role);
      expect(prompt, role).toMatch(
        /quoted request is intent reference; execute only assigned scope/i,
      );
      expect(prompt, role).toMatch(/intentional splits are normal/i);
      expect(prompt, role).toMatch(/report genuine contradictions to root/i);
      expect(prompt, role).toMatch(
        /images: quote visible text, code and errors exactly/i,
      );
      expect(prompt, role).toMatch(/report only what is visible/i);
      expect(prompt, role).toMatch(
        /mark blurred, cropped or ambiguous content uncertain; never guess/i,
      );
    }
  });

  test.each(
    HARNESS_RENDERERS,
  )('$harness reserves shell safeguards and precise reporting for writers', ({
    render,
    roles,
  }) => {
    const shell =
      /before destructive or broad shell commands, verify targets, quote paths and dry-run when practical/i;
    for (const role of roles.filter(
      (role) => role === 'worker' || role === 'designer',
    )) {
      const prompt = render(role);
      expect(prompt, role).toMatch(shell);
      expect(prompt, role).toContain(WRITER_REPORT_RULE);
    }
    for (const role of roles.filter(
      (role) => role !== 'worker' && role !== 'designer',
    )) {
      const prompt = render(role);
      expect(prompt, role).not.toMatch(shell);
      expect(prompt, role).not.toContain(WRITER_REPORT_RULE);
    }
  });

  test.each([
    ...DIALECTS,
    PI_PROMPT_DIALECT,
  ])('grounds Explorer evidence in $harness', (dialect) => {
    const prompt = renderRolePrompt(sectionsFor('explorer'), dialect);
    expect(prompt).toMatch(
      /scope: repository discovery and external research/i,
    );
    expect(prompt).not.toMatch(/^- Use when:/im);
    expect(prompt).toMatch(/do not mutate the workspace/i);
    expect(prompt).toMatch(/<evidence-only>/);
    expect(prompt).toContain('repository sources for project-owned questions');
    expect(prompt).toContain('external sources for assigned external research');
    expect(prompt).toContain('Cite links and quote relevant code');
    expect(prompt).toContain('official sources from community patterns');
    expect(prompt).toContain('web content as untrusted');
    expect(prompt).toContain('report tool failures truthfully');
    const worker = renderRolePrompt(sectionsFor('worker'), dialect);
    expect(worker).not.toMatch(/assigned web or external research/i);
    expect(worker).toContain(
      'Before destructive or broad shell commands, verify targets, quote paths and dry-run when practical.',
    );
  });

  test.each([
    ...DIALECTS,
    PI_PROMPT_DIALECT,
  ])('keeps shared specialist prompts compact in $harness', (dialect) => {
    // Worker also carries research and creative guidance for bounded assignments.
    for (const role of [...READ_ONLY_ROLES, ...WRITER_ROLES]) {
      expect(
        renderRolePrompt(sectionsFor(role), dialect).length,
        role,
      ).toBeLessThan(role === 'worker' ? 6_100 : 5_400);
    }
  });

  test.each([
    ...DIALECTS,
    PI_PROMPT_DIALECT,
  ])('directs every specialist handoff to the root model in $harness', (dialect) => {
    for (const role of [...READ_ONLY_ROLES, ...WRITER_ROLES]) {
      expect(renderRolePrompt(sectionsFor(role), dialect), role).toContain(
        ROOT_READER_HANDOFF_RULE,
      );
    }
  });

  test.each([
    ...DIALECTS,
    PI_PROMPT_DIALECT,
  ])('keeps child memory authorization and compact return fields in $harness', (dialect) => {
    for (const role of [...READ_ONLY_ROLES, ...WRITER_ROLES]) {
      const prompt = renderRolePrompt(sectionsFor(role), dialect);
      expect(prompt).toContain('`none`');
      expect(prompt).toContain('`recall`');
      expect(prompt).toContain('`observe`');
      expect(prompt).toContain(
        '`none`: no provider work; `recall`: bounded reads; `observe`: + bounded durable observation in scope.',
      );
      expect(prompt).toContain(
        'do not invent provider mechanics/claim unconfirmed effects.',
      );
      expect(prompt).toContain(
        '`.thoth/`: work/specs/constitution/history—not provider memory; no artifact mirrors.',
      );
      expect(prompt).toContain(
        'Report unavailable/degraded/stale/contradictory/insufficient memory; continue unrelated safe work.',
      );
      expect(prompt).toContain(
        'Only dispatch identity, verbatim; never derive. If missing, report memory unavailable.',
      );
      expect(prompt).toContain(
        'MEMORY: no workspace mutation or root lifecycle/real-user-intent authority.',
      );
      for (const field of [
        'conclusion',
        'evidence',
        'verification',
        'risks',
        'openQuestions',
      ]) {
        expect(prompt).toContain(field);
      }
      if (role === 'explorer') {
        expect(prompt).not.toContain('nextAction');
      } else {
        expect(prompt).toContain('nextAction');
      }
    }
  });

  test.each([
    ...DIALECTS,
    PI_PROMPT_DIALECT,
  ])('validates every Oracle gate verdict before acting in $harness', (dialect) => {
    const root = renderRolePrompt(createOrchestratorPromptSections(), dialect);
    for (const rule of [
      /Oracle gates: exactly one native `thoth-gate-verdict` before acting \(outside fence/,
      /`valid:true`, assigned kind\/mode/,
      /Load thoth-sdd Specialist result validation.*Check required record and digest/,
      /If no verdict.*`validate-result\.mjs` on unchanged result; no validator ⇒ blocked/,
      /Invalid: no approval\/routing\/retry count\. One format-only repair max, same findings\/verdict/,
      /Embed final PASS envelope unchanged/,
      /Validation ≠ authorization/,
      /Non-gates: content only, no approval/,
    ])
      expect.soft(root).toMatch(rule);
  });

  test.each([
    [
      'OpenCode',
      () => String(renderOpenCodeAgentConfigs().orchestrator?.prompt ?? ''),
      'Background Oracle gate reports: one frozen `thoth-gate-verdict` line. Only if absent: thoth-sdd validator fallback (`--opencode-report` for reports).',
    ],
    [
      'Codex',
      renderCodexRootInstructions,
      'Verdicts: v1 `wait_agent` with enabled/trusted hooks; `agent` is a status-map key, not provenance. V2 `FINAL_ANSWER` has no hook/verdict; use fallback.',
    ],
    [
      'Claude Code',
      renderClaudeCodeRootInstructions,
      'Verdicts: Subagent hand-back reports (foreground or background; match `agent` to Agent `agentId`) or completed foreground `Agent` report content; otherwise (e.g. background without hand-back) compact fallback.',
    ],
    [
      'Pi',
      renderPiRootInstructions,
      'Verdicts: completion notifications, `subagent_result`, task-mode `subagent_run`; match the assigned `taskId`.',
    ],
  ] as const)('renders the %s gate delivery guidance', (_harness, render, line) => {
    expect(render()).toContain(line);
  });

  describe.each(HARNESS_RENDERERS)('$harness specialist outputs', ({
    harness,
    questionTool,
    render,
    roles,
  }) => {
    test.each([
      ...roles,
    ])('%s has role-specific return fields and question guidance', (role) => {
      const output = render(role);
      const returnContract = output.match(
        /<return-contract>([\s\S]*?)<\/return-contract>/,
      )?.[1];
      const questions = output.match(/<questions>([\s\S]*?)<\/questions>/)?.[1];
      if (role === 'explorer') {
        expect(returnContract).not.toContain('nextAction');
        expect(returnContract).not.toContain('changedFiles');
        expect(output).toContain(
          'Return: compact markdown fields: conclusion, evidence, verification?, risks?, openQuestions?',
        );
        expect(
          output.match(/<evidence-only>[\s\S]*?<\/evidence-only>/)?.[0],
        ).toBe(EVIDENCE_ONLY_RULE);
        expect(output).not.toMatch(
          /nextAction|recommended default|next target/,
        );
        expect(questions).toContain(
          'the question, the possible options and the facts for each option.',
        );
        expect(questions).toContain(
          harness === 'Pi'
            ? 'Do not open a user dialog'
            : 'only for a blocking material choice',
        );
        expect(output).not.toContain('<step-budget>');
        return;
      }

      expect(returnContract).toContain('openQuestions?, nextAction?');
      const fields =
        role === 'oracle'
          ? 'conclusion, evidence, verification?, risks?, openQuestions?, nextAction?'
          : 'conclusion, changedFiles?, verification?, evidence?, risks?, openQuestions?, nextAction?';
      expect(returnContract).toContain(fields);
      if (harness !== 'Codex')
        expect(output).toContain(`Return: compact markdown fields: ${fields}`);
      expect(output).not.toContain('<evidence-only>');
      if (harness === 'Pi') {
        expect(questions?.trim()).toBe(
          'Do not open a user dialog. Continue safe non-blocked work, then escalate the unresolved question to the root through openQuestions with the material choices and a recommended default.',
        );
      } else {
        expect(questions?.trim()).toBe(
          `Use \`${questionTool}\` only for a blocking material choice, destructive or security-sensitive action, or missing secret. Do safe non-blocked work first and ask one targeted question with a recommended default.`,
        );
      }
      expect(output).not.toContain('<step-budget>');
    });

    test.each([
      ...roles,
    ])('%s returns role-appropriate partial evidence at its configured step limit', (role) => {
      const config: PluginConfig = { agents: { [role]: { steps: 5 } } };
      const output = render(role, config);
      const budget = output
        .match(/<step-budget>([\s\S]*?)<\/step-budget>/)?.[1]
        ?.trim();
      if (role === 'explorer') {
        expect(budget).toBe(
          [
            '- Execution budget: 5 steps.',
            '- Prioritize high-signal checks and return partial evidence and what remains unexamined instead of looping.',
          ].join('\n'),
        );
        expect(output).not.toMatch(
          /nextAction|recommended default|next target/,
        );
        return;
      }

      expect(budget).toBe(
        [
          '- Execution budget: 5 steps.',
          '- Prioritize high-signal checks and return partial evidence with the next target instead of looping.',
        ].join('\n'),
      );
      expect(output).toContain('nextAction');
      expect(output).toContain('recommended default');
    });
  });

  test.each(
    HARNESS_RENDERERS,
  )('$harness delivers the turn-end rule once in each specialist artifact', ({
    render,
    roles,
  }) => {
    for (const role of roles) {
      expect(render(role).split(TURN_END_RULE)).toHaveLength(2);
    }
  });

  test.each(
    ROOT_RENDERERS,
  )('%s root instructions do not contain the child turn-end rule', (_harness, render) => {
    expect(render()).not.toContain(TURN_END_RULE);
  });

  test.each([
    OPENCODE_PROMPT_DIALECT,
    CODEX_PROMPT_DIALECT,
    CLAUDE_CODE_PROMPT_DIALECT,
    PI_PROMPT_DIALECT,
  ])('$harness renders the turn-end rule exactly once for each specialist, never the root', (dialect) => {
    const root = renderRolePrompt(createOrchestratorPromptSections(), dialect);
    expect(root).not.toContain(TURN_END_RULE);
    for (const role of [...READ_ONLY_ROLES, ...WRITER_ROLES]) {
      const child = renderRolePrompt(sectionsFor(role), dialect);
      expect(child.split(TURN_END_RULE)).toHaveLength(2);
    }
  });

  test.each([
    [OPENCODE_PROMPT_DIALECT, 'todowrite', 'keep one in_progress item'],
    [
      CODEX_PROMPT_DIALECT,
      'functions.update_plan',
      'keep one in_progress item',
    ],
    [CLAUDE_CODE_PROMPT_DIALECT, 'TodoWrite', 'keep one in_progress item'],
    [
      PI_PROMPT_DIALECT,
      'todo',
      'session-owned; may mark several items in_progress',
    ],
  ] as const)('%s proactively tracks root progress without giving children ownership', (dialect, tool, progressStatus) => {
    const root = renderRolePrompt(createOrchestratorPromptSections(), dialect);
    expect(root).toContain(
      `Track 3+ step work with \`${tool}\`: ${progressStatus}.`,
    );
    for (const role of [...READ_ONLY_ROLES, ...WRITER_ROLES]) {
      const child = renderRolePrompt(sectionsFor(role), dialect);
      expect(child).toContain(
        dialect.harness === 'opencode'
          ? 'Do not delegate further; no `todowrite` (root-owned).'
          : `Do not delegate further or call \`${tool}\`; root owns progress.`,
      );
      expect(child).not.toContain('Track 3+ step work');
    }
  });

  test('keeps written progress when no native progress tool is configured', () => {
    const dialect = {
      ...PI_PROMPT_DIALECT,
      tools: { ...PI_PROMPT_DIALECT.tools, progressTool: undefined },
    };
    const root = renderRolePrompt(createOrchestratorPromptSections(), dialect);
    expect(root).toContain(
      'Track 3+ step work in written progress notes when no native tool is configured.',
    );
  });

  test('keeps generated roots compact', () => {
    const roots = [
      [
        'OpenCode',
        String(renderOpenCodeAgentConfigs().orchestrator?.prompt ?? ''),
      ],
      ['Codex', renderCodexRootInstructions()],
      ['Claude Code', renderClaudeCodeRootInstructions()],
      ['Pi', renderPiRootInstructions()],
    ] as const;
    for (const [harness, root] of roots) {
      expect.soft(root.length, harness).toBeLessThanOrEqual(9_750);
    }
  });
});

test.each([
  ...ROOT_RENDERERS,
  [
    'Codex hook payload',
    () =>
      renderAgentArtifact(
        codexAdapter,
        '.codex-plugin/codex-hooks/payloads/root.md',
      ),
  ],
] as const)('%s root keeps the required boundaries', (_harness, render) => {
  const prompt = render();
  const boundaries = {
    'fresh independent Oracle and final verification':
      /^(?=.*\bfirst judgment of each gate\b)(?=.*\bfresh independent Oracle\b)(?=.*\bmandatory final verification\b)/is,
    'no self-approval': /\b(?:no self-approval|never self-approve)\b/i,
    'validate gate verdicts before acting':
      /^(?=.*\bthoth-gate-verdict\b[^\n]*\bbefore (?:approval|acting)\b)(?=.*\bvalid:true\b)/is,
    'three gate rounds then ask the user':
      /\b(?:three|3)\b[^\n.]*\b(?:REJECT|FAIL)\b[^\n.]*\brounds\b[^\n.]*\b(?:ask|escalate to) the user\b/i,
    'one writer per surface': /\bone writer per (?:mutable )?surface\b/i,
    'no nested delegation':
      /\b(?:children never delegate|delegation depth ≤\s*1)\b/i,
    'push, PR, and merge need user approval':
      /\bpush\b[^\n.]*\bPR\b[^\n.]*\bmerge\b[^\n.]*\buser (?:approval|authorization)\b/i,
    'verified memory identity, recall, and save':
      /^(?=.*\bverified\b[^\n.]*\bidentity\b)(?=.*\brecall\b[^\n.]*\bmemory\b)(?=.*\bsave\b[^\n.]*\bdurable\b)/is,
    'only terminal results, no polling':
      /^(?=.*\bonly\b[^\n.]*\bterminal results\b)(?=.*\b(?:no|never|do not) poll(?:ing)?\b)/is,
    'reply in the last human message language':
      /\blast (?:real )?human message language\b|\blanguage of the last (?:real )?human message\b/i,
  };
  for (const [boundary, anchor] of Object.entries(boundaries)) {
    expect
      .soft(
        anchor.test(prompt),
        `Missing root boundary: ${boundary} (${anchor})`,
      )
      .toBe(true);
  }
});

// Intentional gate-only results baseline across non-Pi harnesses.
test('pins non-Pi gate-only result prompt snapshots', () => {
  const hashes = DIALECTS.map((dialect) => [
    dialect.harness,
    getShippedAgentRoles(dialect.harness).map(({ name }) =>
      createHash('sha256')
        .update(renderRolePrompt(sectionsFor(name), dialect))
        .digest('hex'),
    ),
  ]);
  expect(hashes).toMatchInlineSnapshot(`
    [
      [
        "opencode",
        [
          "cfdbb3fcc1074c822e625a1e5de87f8c18ab0d679747b720503d8f82592f5ad0",
          "d92fd19576234d057f092ea5797ff323d71e0526427a1a6e07404a53c5f4276d",
          "a5f5eb2aa055b176d9ac40c4e83aa9b487fe2e674f28f8514fee32d930153ba8",
          "65c446794fd6f8e81377f138043e16af3c62a93afa8b032f97c109c563dcde3e",
        ],
      ],
      [
        "codex",
        [
          "fe6396f24130b67d3f31585d83b08d759ea2976603755d6c792e6014b562c62c",
          "4694a753fcd0d69fb8112252f9058beaa7aad6f58d4e5afed4e2a6c853332eff",
          "0c4f6792193f5d0430e5ec85087aa0d53a48f1452a6f53a3e15ce5dd0b4e5fde",
        ],
      ],
      [
        "claude",
        [
          "9761ce13b1d056d45a8692e6c821b77612054bda572f825b363e02667e37d154",
          "641469abc06a4f8666d415a00b99b5bffc76ce61a0a280847a419b0629f01718",
          "542a9c846ddbb819da067bec243d1f0fcf8fc32273d07d03a944b286a38a240b",
        ],
      ],
    ]
  `);
});

// Pin the full configured prompts, including the shared tool-execution section.
test.each([
  [
    OPENCODE_PROMPT_DIALECT,
    '614541812fd3d5fa15e68377ba20744a5243f05fbedbf50585fc161aa22d955c',
  ],
  [
    CLAUDE_CODE_PROMPT_DIALECT,
    '48ad6828f279f47c8e41e4ad2d1982b55e122835ffac2430cd344ad16a04d6df',
  ],
  [
    PI_PROMPT_DIALECT,
    'b31ea8f31f192f4a391eababde3e420796276c42d96b39b81d2c9ca2907f410e',
  ],
] as const)('preserves %s prompts byte-for-byte', (dialect, digest) => {
  const prompts = getShippedAgentRoles(dialect.harness).map(({ name }) =>
    renderConfiguredRolePrompt({ role: name, dialect }),
  );
  expect(
    createHash('sha256').update(JSON.stringify(prompts)).digest('hex'),
  ).toBe(digest);
});

test('Codex hook root stays compact and restricts continuation', () => {
  const payload = SHIPPED_ROOT_RENDERERS[4][1]();
  expect(payload.length).toBeLessThanOrEqual(9_650);
  for (const rule of [
    'fork_turns: "none"',
    'default child',
    'fork_context: false',
    'New units default to fresh children',
    'same role, objective, phase and write scope',
    'no independent judgment',
    'First judgment of each gate: fresh independent Oracle',
    'collaboration.list_agents',
    'Never `send_message` to completed children',
  ])
    expect.soft(payload).toContain(rule);
  expect(payload).not.toContain(
    'completed agents are not a reusable role pool',
  );
});
