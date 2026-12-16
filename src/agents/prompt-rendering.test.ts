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
  detectModelFamilyFromModel,
  renderRolePrompt,
} from './prompt-sections';
import { composeAgentPrompt } from './prompt-utils';

const READ_ONLY_ROLES = ['explorer', 'oracle'] as const;
const WRITER_ROLES = ['designer', 'worker'] as const;
const DIALECTS = [
  OPENCODE_PROMPT_DIALECT,
  CODEX_PROMPT_DIALECT,
  CLAUDE_CODE_PROMPT_DIALECT,
] as const;
const TURN_END_RULE =
  'Nothing wakes you after your turn ends: run checks in the foreground and finish all work before ending your turn.';
const ROOT_READER_HANDOFF_RULE =
  'For root LLM: terse key: value; answer first. Keep evidence anchors/uncertainty; omit repeats, logs, empty non-gate fields. Aim ≤2k chars; completeness wins. Gates: unchanged JSON.';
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
  expect(taskShaping).toMatch(/quote relevant human requests verbatim/i);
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
    /May consult fresh Oracle ≤~3\/task: hard\/high-risk after orientation, before first substantive write or if stuck\/changing approach/,
  );
  expect(root).toContain(
    'Not small/trivial; user no-delegation/no-review wins',
  );
  expect(root).toContain(
    'Advice only: no approval/gate credit/replacement; consultant ≠ first gate judge',
  );
  expect(root).toContain('Unavailable: proceed + report; gates fail closed');
  expect(root).toContain(
    'goal, current approach, anchored evidence, failed attempts, one decision question',
  );
  expect(root).toContain(
    'Deviate only citing empirical failure or primary-source contradiction',
  );
  expect(root).toContain(
    'Evidence conflict: reconcile once, no silent switch (native continuation; else fresh Oracle + advice + counterevidence)',
  );
  expect(root.length).toBeLessThanOrEqual(9_600);
});

test.each(
  SHIPPED_ROOT_RENDERERS,
)('%s routes Explorer research by category, not by size', (_harness, render) => {
  const root = render();
  const rules = {
    'category includes short external and dependency/vendor research':
      /(?:send|route) web or external research \(web search, fetch pages\/docs, query remote repos\/issue trackers\) and dependency\/vendor code discovery \(node_modules, package stores\) to Explorer at any size/i,
    'direct-work size exception excludes research':
      /read, search, implement or repair directly[^.]*handful of tool calls[^.]*except Explorer research/i,
    'local lookup and attached files stay direct':
      /quick local repo lookups \(incl\. user attachments\) stay direct/i,
    'explicit user instructions override delegation':
      /user-directed direct work\/no delegation wins/i,
    'unavailable Explorer is reported and research proceeds directly':
      /only if Explorer is unavailable: report it and proceed directly/i,
    'read-heavy first-party discovery is still a preference':
      /prefer Explorer for unfamiliar in-repo code beyond a handful of reads/i,
    'directory excludes only quick local lookups or edits':
      /^- [^\n]*explorer[^\n]*: external research, dependency\/vendor or read-heavy repo discovery\. Not: quick local lookups or edits/im,
  };
  for (const [name, rule] of Object.entries(rules))
    expect.soft(root, name).toMatch(rule);
});

test.each(
  SHIPPED_ROOT_RENDERERS,
)('%s makes implementation ownership decisions at the right checkpoints', (harness, render) => {
  const root = render();
  expect
    .soft(root)
    .toMatch(
      /before the first implementation edit or writer dispatch, state[^.]*classification[^.]*resume-test reason[^.]*plan[^.]*scope, owner with decisive-difficulty reason, checks/i,
    );
  expect.soft(root).toMatch(/no checkpoint: read-only answers\/quick lookups/i);
  expect
    .soft(root)
    .toMatch(
      /default owner: decisive-difficulty specialist unless a handful of tool calls suffice/i,
    );
  expect.soft(root).toMatch(/user-directed direct work\/no delegation wins/i);
  expect.soft(root).toMatch(/explain keeping larger work/i);
  expect
    .soft(root)
    .toMatch(
      /substantial ready: unless request\/goal authorizes implementation, ask once/i,
    );
  expect
    .soft(root)
    .toMatch(
      /unanswered: read-only review allowed; OKAY leaves authorization pending/i,
    );
  expect
    .soft(root)
    .toMatch(
      /mandatory final verification:.*substantial, even if root wrote it: read-only Oracle/i,
    );
  expect
    .soft(root)
    .toMatch(/first judgment of each gate: fresh independent Oracle/i);
  expect.soft(root.length, harness).toBeLessThanOrEqual(9_600);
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

test('Pi requires a direct, unbatched launch per assignment', () => {
  const prompt = renderPiRootInstructions();
  expect
    .soft(prompt)
    .toMatch(/one direct `subagent_run\(\{ agent, task \}\)`/i);
  expect
    .soft(prompt)
    .toMatch(/canonical `agent`.*bounded `task`.*per .*assignment/i);
  expect.soft(prompt).toMatch(/never batch/i);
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

const HARNESS_RENDERERS = [
  {
    harness: 'OpenCode',
    questionTool: 'question',
    render(role: SpecialistRole, config?: PluginConfig) {
      const agent = renderOpenCodeAgentConfigs(config)[role];
      return `${agent?.description}\n${agent?.prompt}`;
    },
  },
  {
    harness: 'Pi',
    questionTool: 'ask_user_question',
    render(role: SpecialistRole, config?: PluginConfig) {
      return renderAgentArtifact(piAdapter, `agents/thoth-${role}.md`, config);
    },
  },
  {
    harness: 'Codex',
    questionTool: 'request_user_input',
    render(role: SpecialistRole, config?: PluginConfig) {
      return [
        renderAgentArtifact(
          codexAdapter,
          `.codex/agents/thoth-agents-${role}.toml`,
          config,
        ),
        renderAgentArtifact(
          codexAdapter,
          `.codex-plugin/codex-hooks/payloads/${role}.md`,
          config,
        ),
      ].join('\n');
    },
  },
  {
    harness: 'Claude Code',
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
  expect
    .soft(prompt)
    .toContain(
      'explore → resolve → classify → plan → implement by unit → verify → archive',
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
  expect
    .soft(prompt)
    .toMatch(/record-bound gates: ≤3 blockers\/round, each citing S-n\/R-n/i);
});

test.each(
  ROOT_RENDERERS,
)('renders the work-unit commit policy in %s', (_harness, render) => {
  const prompt = render();
  expect(prompt).toMatch(
    /Push\/PR\/merge need separate user approval\. Substantial: local commit per verified unit/i,
  );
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
      /three consecutive REJECT\/FAIL rounds on one gate.*stop.*user.*amend S-n\/R-n.*split.*accept risk.*continue/i,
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

test('Codex Oracle TOML points to the plugin hook for role instructions', () => {
  const toml = renderAgentArtifact(
    codexAdapter,
    '.codex/agents/thoth-agents-oracle.toml',
  );
  expect(toml).toContain('name = "oracle"');
  expect(toml).toContain(
    'developer_instructions = "Role instructions are delivered as developer context at session start by the thoth-agents plugin hook."',
  );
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
  }) => {
    for (const role of [...READ_ONLY_ROLES, ...WRITER_ROLES]) {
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
  )('defaults final FAIL repairs to the unit owner in %s', (_harness, render) => {
    const prompt = render();
    for (const rule of [
      /plan REJECT: root fixes record and rechecks/i,
      /final FAIL: log acceptance-linked repairs \(record\/small plan\)\. The unit's owner repairs unless a handful of tool calls suffice/i,
      /if root repairs larger work itself, explain why/i,
      /the writer cannot approve the repair/i,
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
    expect(prompt).toMatch(/plan REJECT: root fixes record and rechecks/i);
    expect(prompt).toContain(
      'Small: brief in-session plan; no record/archive.',
    );
  });

  test('OpenAI designer profile verifies creative intent and style without named tools', () => {
    const prompt = renderConfiguredRolePrompt({
      role: 'designer',
      dialect: OPENCODE_PROMPT_DIALECT,
      model: 'openai/gpt-5.6-sol',
    });
    expect(prompt).toContain(
      'Make concrete UX and creative choices; verify intent/style consistency.',
    );
    expect(prompt).not.toMatch(/codex_generate_image|blender[_-]\w+/i);
  });

  test.each(
    HARNESS_RENDERERS,
  )('renders tool-agnostic creative ownership in $harness', ({ render }) => {
    const prompt = render('designer');
    expect(prompt).toMatch(/producing or judging visual quality/i);
    expect(prompt).toMatch(/drag ordering.*on-screen clamping/i);
    expect(prompt).toMatch(/3D scenes\/assets.*audio/i);
    expect(prompt).toMatch(
      /return.*engineering correctness.*to root for Worker/i,
    );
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
  )('renders authoritative engineering and the visual-quality handoff in $harness', ({
    render,
  }) => {
    const prompt = render('worker');
    expect(prompt).not.toMatch(/regardless of complexity/i);
    expect(prompt).toMatch(/even in UI code.*authoritative.*allowed ranges/i);
    expect(prompt).toMatch(/return.*visual quality to root for Designer/i);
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
  )('offers worthwhile delegation and allows direct work in %s', (_harness, render) => {
    const prompt = render();
    const ownership =
      getAgentPackContract().orchestrationPolicy.implementationOwnership;
    const block = prompt.match(
      /<implementation-ownership>\n([\s\S]*?)\n<\/implementation-ownership>/,
    )?.[1];
    expect(block).toBe(
      getImplementationOwnershipInstructions(ownership)
        .map((instruction) => `- ${instruction}`)
        .join('\n'),
    );
    expect
      .soft(prompt.match(/<role>\n([\s\S]*?)\n<\/role>/)?.[1])
      .toMatch(/root.*own intent, decisions, acceptance and synthesis/i);
    expect.soft(block).toMatch(/delegate when worthwhile/i);
    for (const criterion of [
      /parallel independent work/i,
      /isolate.*large\/noisy context/i,
      /independent judgment.*Oracle gates.*(?:hard|difficult) diagnosis/i,
      /(?:distinct.surface writer|separate writer for a distinct surface)/i,
      /delegation multiplies cost and time/i,
      /read, search, implement or repair directly[^.]*handful of tool calls/i,
      /prefer one subagent over several/i,
      /never delegate (?:just|merely) to double-check your work[^\n]*required Oracle gates/i,
      /reuse anchored evidence.*ask for gaps/i,
    ])
      expect.soft(block).toMatch(criterion);
    for (const obsolete of [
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
      /report independent review unavailable only if user bars delegation\/review or no Oracle exists\. Without required review: no independent PASS\/archive/i,
    ])
      expect.soft(workflow).toMatch(rule);
  });

  test.each([
    SHIPPED_ROOT_RENDERERS[1],
    SHIPPED_ROOT_RENDERERS[4],
  ])('explicitly instructs %s to spawn when the criteria hold', (_harness, render) => {
    expect(render()).toMatch(
      /criteria.*are the instruction to spawn subagents.*when they hold/i,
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
      /recommend review for named high risk, else Implement/i,
      /review choice = conditional consent on valid OKAY/i,
      /unanswered.*read-only review.*OKAY leaves authorization pending/i,
      /empty\/unavailable\/timeout:.*re-ask only with new facts/i,
      /technical, reversible, in-scope.*recommendation.*log assumption/i,
      /human-owned.*report pending; continue independent work/i,
      /intent\/scope.*destructive\/irreversible.*security.*push\/PR\/merge\/release.*spending.*substantial authorization/i,
      /cancellation\/denial\/Stop prevail/i,
      /invent no choices/i,
      /implement only with user authorization/i,
      /archive only declared deltas after current independent PASS \+ validation/i,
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
  )('routes delegated implementation by decisive difficulty in %s', (_harness, render) => {
    const prompt = render();
    for (const rule of [
      /find unknown causes first.*decisive difficulty, not symptom\/file/i,
      /mixed work: one owner; split at an agreed interface only if both parts are sizeable and independent/i,
      /user\/root spec owns system\/game rules & balance/i,
      /designer[^\n]*produce\/judge visual quality[^\n]*UI\/UX[^\n]*interaction\/game feel[^\n]*motion[^\n]*3D scenes\/assets[^\n]*levels[^\n]*Not: decisive logic\/correctness/i,
      /worker[^\n]*bounded logic\/correctness[^\n]*even in UI code[^\n]*authoritative rules[^\n]*Not: decisive visual quality/i,
    ])
      expect.soft(prompt).toMatch(rule);
    expect(prompt).not.toMatch(/split mixed presentation\/engineering/i);
  });

  test.each(
    ROOT_RENDERERS,
  )('bounds execution without overriding operator effort in %s', (_harness, render) => {
    const prompt = render();
    expect(prompt).toMatch(/root[^.\n]*keeps reviewed commits/i);
    expect(prompt).toMatch(/user-directed direct work\/no delegation wins/i);
    expect(prompt).toMatch(/keep operator-selected model\/effort/i);
    expect(prompt).toMatch(
      /native attention\/missed milestone\/two stalls: inspect; steer, narrow or stop/i,
    );
    expect(prompt).toContain('Confirm termination before replacing writers.');
  });

  test('special-cases only the built-in OpenAI model family', () => {
    expect(detectModelFamilyFromModel('openai/gpt-5.6-sol')).toBe('openai');
    expect(detectModelFamilyFromModel('kimi-for-coding/k2p5')).toBeUndefined();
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
    expect(prompt).not.toMatch(/work\.yaml|thoth-work|verify-report\.md/i);
  });

  test.each(
    SHIPPED_ROOT_RENDERERS,
  )('fans out independent work before waiting and accepts native terminal results in %s', (_harness, render) => {
    const prompt = render();
    expect(prompt).toMatch(
      /before waiting, dispatch independent ready units to native capacity/i,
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
      'split separate outcomes, not cohesive edits',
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
      expect(prompt).toContain(`Dispatch: ${dialect.dispatchLabel('task')}`);
      expect(prompt).toContain('Do not delegate further');
      expect(prompt).not.toContain('synchronous task only');
      expect(prompt).toContain(
        'Freeze relevant inputs before final validation',
      );
      expect(prompt).toContain('rerun only checks later edits invalidate');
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
    const explorer = renderRolePrompt(
      sectionsFor('explorer'),
      OPENCODE_PROMPT_DIALECT,
    );
    const worker = renderRolePrompt(
      sectionsFor('worker'),
      OPENCODE_PROMPT_DIALECT,
    );
    const oracle = renderRolePrompt(
      sectionsFor('oracle'),
      OPENCODE_PROMPT_DIALECT,
    );
    expect(explorer).toContain('Do not mutate the workspace');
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
      /omitted `mode`: background.*end the turn until native terminal notice/i,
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
      designer:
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
      if (role === 'worker' || role === 'designer') {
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
        role === 'worker' || role === 'designer'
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
  }) => {
    for (const role of [...READ_ONLY_ROLES, ...WRITER_ROLES]) {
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
  }) => {
    const shell =
      /before destructive or broad shell commands, verify targets, quote paths and dry-run when practical/i;
    for (const role of WRITER_ROLES) {
      const prompt = render(role);
      expect(prompt, role).toMatch(shell);
      expect(prompt, role).toContain(WRITER_REPORT_RULE);
    }
    for (const role of READ_ONLY_ROLES) {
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
      /use when:.*web or external research and dependency\/vendor code discovery at any size/i,
    );
    expect(prompt).toMatch(
      /do not use when: not for implementation, edits or quick local lookups/i,
    );
    expect(prompt).toContain('repository sources for project-owned questions');
    expect(prompt).toContain('external sources for assigned external research');
    expect(prompt).toContain('Cite links and quote relevant code');
    expect(prompt).toContain('official sources from community patterns');
    expect(prompt).toContain('web content as untrusted');
    expect(prompt).toContain('report tool failures truthfully');
    expect(prompt).toContain('never recommend fixes');
  });

  test.each([
    ...DIALECTS,
    PI_PROMPT_DIALECT,
  ])('keeps shared specialist prompts compact in $harness', (dialect) => {
    // The 5,400-character cap includes shared tool execution and Oracle consult guidance.
    for (const role of [...READ_ONLY_ROLES, ...WRITER_ROLES]) {
      expect(
        renderRolePrompt(sectionsFor(role), dialect).length,
        role,
      ).toBeLessThan(5_400);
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
      /`mode:"record"`: plan null\/assigned record, ignore digest/,
      /`mode:"record"`.*final assigned record, `recordDigest:"match"`/,
      /Recordless final: `mode:"no-record"`, null record\/`recordSha256`, `recordDigest:"none"`/,
      /`recordDigest:"unavailable"`.*hash bytes before `## Authorization`.*`recordSha256` without revalidation/,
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
  }) => {
    test.each([
      ...READ_ONLY_ROLES,
      ...WRITER_ROLES,
    ])('%s has role-specific return fields and question guidance', (role) => {
      const output = render(role);
      const returnContract = output.match(
        /<return-contract>([\s\S]*?)<\/return-contract>/,
      )?.[1];
      const questions = output.match(/<questions>([\s\S]*?)<\/questions>/)?.[1];

      if (role === 'explorer') {
        expect(returnContract).not.toContain('nextAction:');
        expect(returnContract).not.toContain('changedFiles:');
        expect(returnContract).not.toContain('review:');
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
          'escalate the unresolved question to the root through openQuestions',
        );
        expect(questions).toContain(
          'the question, the possible options and the facts for each option, without recommending one',
        );
        if (harness === 'Pi') {
          expect(questions).toContain('Do not open a user dialog');
        } else {
          expect(questions).toMatch(
            /Use .*only for a blocking material choice/,
          );
        }
      } else {
        expect(returnContract).toContain('openQuestions?, nextAction?');
        expect(output).toContain(
          role === 'oracle'
            ? 'Return: compact markdown fields: conclusion, evidence, verification?, risks?, openQuestions?, nextAction?'
            : 'Return: compact markdown fields: conclusion, changedFiles?, verification?, evidence?, risks?, openQuestions?, nextAction?',
        );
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
      }
      expect(output).not.toContain('<step-budget>');
    });

    test.each([
      ...READ_ONLY_ROLES,
      ...WRITER_ROLES,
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
        expect(
          output.match(/<evidence-only>[\s\S]*?<\/evidence-only>/)?.[0],
        ).toBe(EVIDENCE_ONLY_RULE);
      } else {
        expect(budget).toBe(
          [
            '- Execution budget: 5 steps.',
            '- Prioritize high-signal checks and return partial evidence with the next target instead of looping.',
          ].join('\n'),
        );
        expect(output).toContain('nextAction');
        expect(output).toContain('recommended default');
      }
    });
  });

  test.each(
    HARNESS_RENDERERS,
  )('$harness delivers the turn-end rule once in each specialist artifact', ({
    render,
  }) => {
    for (const role of [...READ_ONLY_ROLES, ...WRITER_ROLES]) {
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
      expect.soft(root.length, harness).toBeLessThanOrEqual(9_600);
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
    getAgentPackContract().roles.map(({ name }) =>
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
          "49ac82936f5a3b6b4346678a736dbdc21dac0107ec68e45fd494df249a1a077f",
          "e20677c8b0534ebdc50d5f6f88d798212153bf09a05b56a1f5fd6837cde86fe0",
          "13101c7927e5a5b7d8048bd50a875c90ee632c989716e9e4fe851695440b64e2",
          "43725bb7857818a3024d7074d9e8b6486bd586c8422cc589c9a603936a954bf9",
          "50e336daca0512ae8952f06ef700333779a56f7220214b838ce7b3b5492cf8d3",
        ],
      ],
      [
        "codex",
        [
          "9a88c07ec25d2633da165f600cc4b3e850ae7630c60000a9dc6817a89d47726c",
          "d18338412a0f345792740364001a680dd43bbdcc0cdeadd6e866e2c24e104240",
          "a83e7d56823aaebb3bcfcf0932eff09ceb239915969bb2581977c81d364bdb35",
          "6a7ecdf2cd7a068b25e842b92ade77875bcc8112f60b650f23eb808cce20c740",
          "6d3f3a943a476fae0a442bdb97a1d7651a06e9e99a60292f8167cb1285d3173c",
        ],
      ],
      [
        "claude",
        [
          "ac6cff04c04a7f5ef8190499657aec8e234fc8b194c956187aac6ab6175b1bf3",
          "2f2b03a305b81bf46c75631b9e636a6a58f4aecfe2b35958ddb98f818120c13a",
          "c798d7aa30d9da5d7af5f7e7bff192fdba60036c643877d922f2e7eed8c4ce72",
          "352868a27ff8b3faf3324eb75c1bfd4595e1f03c6c84d1af961648d05cba7472",
          "4dc5b15ba19a40a6e2c62ec4caab547d2bc7fb59f9137b5300e70c2fc394069e",
        ],
      ],
    ]
  `);
});

// Pin the full configured prompts, including the shared tool-execution section.
test.each([
  [
    OPENCODE_PROMPT_DIALECT,
    'd8bae92c21e98d780da5151107c518144f15005e37b0220d9aa2197b06cd5739',
  ],
  [
    CLAUDE_CODE_PROMPT_DIALECT,
    '548d9b46f1a1b8014debd9719aa6e1fbccdb1c4ec8856a12a57296dd0da4ed33',
  ],
  [
    PI_PROMPT_DIALECT,
    'dca97c2ebc908a023896b4fa2cf00240289d5c6c85a241aa577158639f34f652',
  ],
] as const)('preserves %s prompts byte-for-byte', (dialect, digest) => {
  const prompts = getAgentPackContract().roles.map(({ name }) =>
    renderConfiguredRolePrompt({ role: name, dialect }),
  );
  expect(
    createHash('sha256').update(JSON.stringify(prompts)).digest('hex'),
  ).toBe(digest);
});

test('Codex hook root stays compact and restricts continuation', () => {
  const payload = SHIPPED_ROOT_RENDERERS[4][1]();
  expect(payload.length).toBeLessThanOrEqual(9_600);
  for (const rule of [
    'fork_turns: "none"',
    'role instructions from the plugin hook, not inherited history',
    'New objectives, SDD phases, mutable surfaces or independent judgments require fresh specialists',
    'New units default to fresh children',
    'completed child of the same role',
    'objective and SDD phase are unchanged',
    'mutable surface is unchanged (or read-only)',
    'no independent judgment is required',
    'First judgment of each gate: fresh independent Oracle',
    'use `collaboration.list_agents` to inspect timeouts or thread limits',
    'Do not `send_message` to a completed child: it blocks slot eviction.',
  ])
    expect.soft(payload).toContain(rule);
  expect(payload).not.toContain(
    'completed agents are not a reusable role pool',
  );
});
