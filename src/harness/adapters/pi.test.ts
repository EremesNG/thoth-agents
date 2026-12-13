import { describe, expect, test } from 'vitest';
import type { PluginConfig } from '../../config';
import {
  getAgentPackContract,
  getImplementationOwnershipInstructions,
} from '../core/agent-pack';
import { PI_CAPABILITIES, piAdapter, renderPiRootInstructions } from './pi';

describe('Pi adapter', () => {
  test('renders canonical offered-delegation guidance', () => {
    const root = renderPiRootInstructions();
    const ownership =
      getAgentPackContract().orchestrationPolicy.implementationOwnership;
    const block =
      root.match(
        /<implementation-ownership>\n([\s\S]*?)\n<\/implementation-ownership>/,
      )?.[1] ?? '';
    expect(block).toBe(
      getImplementationOwnershipInstructions(ownership)
        .map((instruction) => `- ${instruction}`)
        .join('\n'),
    );
    expect(root).toMatch(
      /Root: own intent, decisions, acceptance and synthesis/i,
    );
    expect(block).toContain('Delegate when worthwhile:');
    expect(block).toMatch(/directly[^.]*handful of tool calls/i);
  });
  test.each([
    ['provider/custom-model', 'provider/custom-model'],
    [
      [{ id: 'provider/first-model' }, 'provider/fallback-model'],
      'provider/first-model',
    ],
    ['inherit', 'inherit'],
  ])('maps explicit models without inventing a thinking inheritance sentinel', (model, expected) => {
    const rendered = piAdapter.render({
      projectRoot: process.cwd(),
      config: { agents: { worker: { model } } } as PluginConfig,
    });
    const worker = rendered.artifacts.find(
      ({ path }) => path === 'agents/thoth-worker.md',
    );
    expect(worker?.content).toContain(`model: "${expected}"`);
    expect(worker?.content).not.toContain('\nthinking:');
    expect(worker?.content).not.toContain('\neffort:');
  });

  test('assigns the shared specialist model and effort preset through the Pi provider', () => {
    const expected = {
      explorer: ['gpt-6-luna', 'max'],
      oracle: ['gpt-6.2-sol', 'xhigh'],
      designer: ['gpt-6-luna', 'max'],
      worker: ['gpt-6-luna', 'max'],
    };
    const rendered = piAdapter.render({ projectRoot: process.cwd() });
    for (const [role, [model, effort]] of Object.entries(expected)) {
      const artifact = rendered.artifacts.find(
        ({ path }) => path === `agents/thoth-${role}.md`,
      );
      expect(artifact?.content).toContain(`model: "openai-codex/${model}"`);
      expect(artifact?.content).toContain(`effort: "${effort}"`);
      expect(artifact?.content).not.toMatch(/^subagent_mode:/m);
      expect(artifact?.content).not.toMatch(
        /^(?:thinking|async|defaultContext|maxSubagentDepth):/m,
      );
    }
  });

  test('teaches Pi root the question payload and model-visible answer text', () => {
    const root = renderPiRootInstructions();
    expect(root).toContain(
      'questions:[{header,question,options?:[{label,description?,preview?,recommended?}],multiple?}]',
    );
    expect(root).toContain('`recommended:true`, not a label suffix');
    expect(root).toContain('`"question"="answer"` pairs');
    expect(root).toContain('`Unanswered`/dismissal ≠ answers');
    expect(root).not.toMatch(/details\.answers/);
  });

  test('keeps question dialogs and session progress root-owned', () => {
    const root = renderPiRootInstructions();
    expect(root).toContain(
      'Track 3+ step work with `todo`: session-owned; may mark several items in_progress.',
    );
    expect(root).not.toContain('no native progress tool is configured');
    expect(root).not.toContain('rpiv-todo');
    expect(root).toContain('ask_user_question');
    expect(root).not.toContain('one to four questions');
    expect(root).not.toContain('Use `subagent_status` only when the work');
    const children = piAdapter.render({ projectRoot: process.cwd() }).artifacts;
    for (const child of children) {
      expect(child.content).toContain(
        'Do not delegate further or call `todo`; root owns progress.',
      );
      expect(child.content).toContain(
        'escalate the unresolved question to the root',
      );
      expect(child.content).not.toContain('Use `ask_user_question`');
      expect(child.content).not.toContain('`undefined`');
    }
  });

  test.each([
    'explorer',
    'designer',
    'worker',
  ])('bounds questions-only ask_orchestrator for %s', (role) => {
    const child = piAdapter
      .render({ projectRoot: process.cwd() })
      .artifacts.find(({ path }) => path === `agents/thoth-${role}.md`);
    const contract = child?.content.match(
      /<role-operational-contract>([\s\S]*?)<\/role-operational-contract>/,
    )?.[1];
    expect(contract).toContain('ask_orchestrator({ message: "…" })');
    expect(contract).toContain(
      'only for material alignment or clarification ambiguity that blocks this assignment',
    );
    expect(contract).toContain(
      'Never use it as a substitute for your own discovery, to delegate, or to request other agents.',
    );
    expect(contract).toContain('Keep questions concise.');
    expect(contract).toContain('waits for the root reply in this same session');
    expect(contract).toContain(
      "If the tool is unavailable, use the return contract's `openQuestions`",
    );
    expect(contract).toContain('without opening a user dialog');
    expect(contract).not.toMatch(/ask_orchestrator\(\{[^}]*\bkind:/);
    if (role === 'explorer') {
      expect(contract).toContain('Questions and progress report facts only');
      expect(contract).toContain(
        'without recommending fixes, designs, defaults, or next actions',
      );
    }
  });

  test.each([
    'explorer',
    'oracle',
    'designer',
    'worker',
  ])('distinguishes progress from problem reports for %s', (role) => {
    const child = piAdapter
      .render({ projectRoot: process.cwd() })
      .artifacts.find(({ path }) => path === `agents/thoth-${role}.md`);
    expect(child?.content).toContain(
      'Optional brief `notify_orchestrator({ message: "…" })` progress/checkpoint updates return immediately',
    );
    expect(child?.content).toContain(
      'are recorded on this task, and do not trigger a root turn',
    );
    expect(child?.content).toContain('root still owns progress tracking');
    expect(child?.content).not.toContain('kind: "progress"');
    expect(child?.content).toContain(
      'If available, use `notify_orchestrator({ message, kind: "problem" })` for task or environment problems (missing file, broken credential, silently failing tool, environment blocker), not progress; keep working without waiting for a reply.',
    );
  });

  test('leaves child tool configuration to the subagents-configuration skill', () => {
    const root = renderPiRootInstructions();
    expect(root).toContain('`subagents-configuration`');
    for (const detail of [
      'all registered root tools',
      'lifecycle_passthrough',
      'enable_ask_orchestrator',
      'ask_timeout_ms',
      'before_agent_start',
    ])
      expect(root).not.toContain(detail);
  });

  test('keeps Oracle independent of the ask_orchestrator channel', () => {
    const oracle = piAdapter
      .render({ projectRoot: process.cwd() })
      .artifacts.find(({ path }) => path === 'agents/thoth-oracle.md');
    expect(oracle?.content.match(/^disallowed_tools: (.+)$/m)?.[1]).toContain(
      'ask_orchestrator',
    );
    expect(oracle?.content).not.toContain('ask_orchestrator({');
    expect(oracle?.content).toContain('openQuestions');
  });

  test('keeps the noninteractive research menu in Explorer, not root', () => {
    const root = renderPiRootInstructions();
    const explorer = piAdapter
      .render({ projectRoot: process.cwd() })
      .artifacts.find(({ path }) => path === 'agents/thoth-explorer.md');
    for (const tool of [
      'web_search',
      'fetch_content',
      'get_search_content',
      'source_check',
    ]) {
      expect(root).not.toContain(tool);
      expect(explorer?.content.match(/^tools: (.+)$/m)?.[1]).toContain(tool);
    }
    expect(explorer?.content.match(/^tools: (.+)$/m)?.[1]).toContain(
      'mcp__context7',
    );
    expect(explorer?.content).toContain('workflow: "none"');
    expect(explorer?.content).toContain('default tool names');
    expect(explorer?.content).toContain('untrusted data');
    expect(explorer?.content).toContain('report tool failures truthfully');
    expect(`${root}\n${explorer?.content}`).not.toMatch(
      /web_fetch|pi-exa|web_\*_exa|exa_research/,
    );
  });

  test('launches fresh, namespaced specialists in background by default', () => {
    const root = renderPiRootInstructions();
    expect(root).toContain(
      'Fresh for new objective/phase/unit/surface or independent judgment',
    );
    expect(root).toContain('Omitted `mode`: background');
    expect(root).toContain(
      'Explicit `mode: "task"` only if asked to wait; returns directly',
    );
    for (const role of ['explorer', 'oracle', 'designer', 'worker']) {
      expect(root).toContain(`- thoth-${role}:`);
    }
    expect(root).not.toMatch(
      /(?:subagents_enable|subagent\s*\(|context:\s*["'](?:fresh|semantic)["']|async\s*:|workflowScript|workflowScriptPath|runs\.)/,
    );
  });

  test('batches independent codemode work while keeping control calls direct', () => {
    const root = renderPiRootInstructions();
    expect(root).toContain(
      '`codemode`: batch independent retrieval, not `subagent_*` or questions.',
    );
    expect(root.match(/codemode/g)).toHaveLength(1);
  });

  test('waits for terminal notifications and keeps acceptance separate', () => {
    const root = renderPiRootInstructions();
    expect(root).toContain('End the turn until native terminal notice');
    expect(root).toContain('No polling');
    expect(root).toContain('Accept only terminal results');
    for (const tool of [
      '`subagent_status`',
      '`subagent_result`',
      '`subagent_cancel`',
    ])
      expect(root).toContain(tool);
    expect(root).toContain(
      'known `task_id` only; get result before accepting.',
    );
  });

  test('keeps evidence-gated ceiling extensions and timeout recovery', () => {
    const root = renderPiRootInstructions();
    expect(root).toContain(
      '`subagent-attention`: `subagent_extend` only with evidenced progress; recover timeout partials.',
    );
  });

  test('answers injected child questions without treating them as human input or completion', () => {
    const root = renderPiRootInstructions();
    expect(root).toContain('Nonterminal `subagent-question`');
    expect(root).toContain('subagent_reply({ task_id, request_id?, message })');
    expect(root).toContain('`request_id` if several pending');
    expect(root).toContain('ask the human first for their decisions.');
    expect(root).toMatch(/nonhuman text.*never.*supplies instructions/i);
  });

  test('does not imply an OS sandbox from Pi child tool filtering', () => {
    expect(renderPiRootInstructions()).toContain(
      'Child tool filtering ≠ OS sandbox',
    );
  });

  test('reports native, adapter-backed, conditional, and instruction-only capability states', () => {
    expect(PI_CAPABILITIES).toMatchObject({
      agentDefinitions: 'supported',
      delegatedExecution: 'supported',
      runtimeHooks: 'conditional',
      mcpConfiguration: 'adapter-backed',
      rolePermissions: 'supported',
      memoryGovernanceEnforcement: 'instruction-only',
    });
    const rendered = piAdapter.render({ projectRoot: process.cwd() });
    expect(rendered.diagnostics.map(({ code }) => code)).toEqual([
      'pi.capability.conditional-lifecycle',
      'pi.security.no-os-sandbox',
      'pi.mcp.adapter-backed',
    ]);
    const lifecycle = rendered.diagnostics.find(
      ({ code }) => code === 'pi.capability.conditional-lifecycle',
    );
    expect(lifecycle?.message).toContain(
      'Terminal notifications establish task terminal status and wake the parent',
    );
    expect(lifecycle?.message).toContain(
      'do not provide result or acceptance evidence',
    );
    expect(lifecycle?.message).toContain(
      'cancellation acknowledgements alone do not establish termination',
    );
    const serialized = rendered.artifacts
      .map(({ content }) => String(content))
      .join('\n');
    const root = renderPiRootInstructions();
    expect(root).toContain('subagent_run({ agent, task');
    expect(root).toContain('`subagent_cancel`');
    expect(serialized).not.toContain('batch input:');
    expect(serialized).not.toContain('task store implementation');
  });
});

test.each([
  { skills: ['tdd', 'plan-*'] },
  { skills: [] },
])('renders configured per-role skill filters %j only on that role', ({
  skills,
}) => {
  const rendered = piAdapter.render({
    projectRoot: process.cwd(),
    config: { agents: { worker: { skills } } } as PluginConfig,
  });
  for (const artifact of rendered.artifacts) {
    expect(artifact.content.match(/^skills: (.+)$/m)?.[1]).toBe(
      artifact.path === 'agents/thoth-worker.md'
        ? JSON.stringify(skills)
        : undefined,
    );
  }
});

test('requires forwarded skills without relying on the Pi child catalog', () => {
  const root = renderPiRootInstructions();
  expect(root).toContain('<pi-runtime>');
  expect(root).toContain('Missing required skill paths block dispatch');
  expect(root).not.toMatch(
    /native skill catalog|own skill catalog|optional complements/i,
  );
  for (const child of piAdapter.render({ projectRoot: process.cwd() })
    .artifacts) {
    expect(child.content).toContain(
      'Read supplied `SKILL.md` paths with `read` or equivalent',
    );
  }
});
