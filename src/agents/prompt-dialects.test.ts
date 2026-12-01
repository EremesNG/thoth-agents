import { describe, expect, test } from 'vitest';
import {
  CLAUDE_CODE_PROMPT_DIALECT,
  CODEX_PROMPT_DIALECT,
  getPromptDialect,
  OPENCODE_PROMPT_DIALECT,
  PI_PROMPT_DIALECT,
} from './prompt-dialects';

describe('prompt dialects', () => {
  test('renders the native OpenCode subagent contract without legacy dispatch', () => {
    const dialect = OPENCODE_PROMPT_DIALECT;
    expect(dialect.tools.delegationTool).toBe('subagent');
    expect(dialect.tools.backgroundDelegationTool).toBe(
      'subagent(background:true)',
    );
    expect(dialect.tools.backgroundStatusTool).toBeUndefined();
    expect(dialect.tools.userQuestionTool).toBe('question');
    expect(dialect.tools.progressTool).toBe('todowrite');
    expect(dialect.tools.roleReference('worker')).toBe(
      'subagent agent:"worker"',
    );
    expect(dialect.dispatchLabel('task')).toBe('subagent');
    expect(dialect.renderRoleInvocation('oracle')).toContain('agent:"oracle"');
    expect(dialect.tools.lifecycle.rootInstructions).toContain(
      'nesting depth is 1',
    );
    expect(dialect.tools.lifecycle.rootInstructions).toContain('sessionID');
    expect(dialect.gateDeliveryInstruction).toContain(
      'Only if absent: thoth-sdd validator fallback (`--opencode-report` for reports).',
    );
    expect(JSON.stringify(dialect)).not.toMatch(
      /task_status|task_id|subagent_type|@worker/,
    );
  });

  test('renders Codex-native role-agent and status-surface wording explicitly', () => {
    expect(CODEX_PROMPT_DIALECT.harness).toBe('codex');
    expect(CODEX_PROMPT_DIALECT.tools.userQuestionTool).toBe(
      'request_user_input',
    );
    expect(CODEX_PROMPT_DIALECT.tools.roleReference('worker')).toBe(
      'worker role agent',
    );
    expect(CODEX_PROMPT_DIALECT.renderRoleInvocation('orchestrator')).toBe(
      'orchestrator role agent',
    );
    expect(CODEX_PROMPT_DIALECT.renderRoleInvocation('worker')).toBe(
      'worker subagent',
    );
    expect(CODEX_PROMPT_DIALECT.dispatchLabel('task')).toBe(
      'collaboration.spawn_agent',
    );
    expect(CODEX_PROMPT_DIALECT.tools.backgroundStatusTool).toBe(
      'collaboration.wait_agent',
    );
    expect(CODEX_PROMPT_DIALECT.tools.delegationTool).toBe(
      'collaboration.spawn_agent',
    );
    expect(CODEX_PROMPT_DIALECT.tools.backgroundDelegationTool).toBe(
      'collaboration.spawn_agent',
    );
    expect(CODEX_PROMPT_DIALECT.tools.progressTool).toBe(
      'functions.update_plan',
    );
    expect(CODEX_PROMPT_DIALECT.tools.hostStatusSurface).toBe(
      'collaboration.list_agents',
    );
    expect(CODEX_PROMPT_DIALECT.dispatchLabel('root-coordinator')).toBe(
      'ambient Codex root session coordinator',
    );
  });

  test('discloses Codex capability gaps without weakening role identity', () => {
    expect(
      CODEX_PROMPT_DIALECT.capabilities.renderCapabilityDisclosure(
        'delegatedExecution',
      ),
    ).toBeUndefined();
    expect(
      CODEX_PROMPT_DIALECT.capabilities.renderCapabilityDisclosure(
        'runtimeHooks',
      ),
    ).toContain('unknown');
    expect(
      OPENCODE_PROMPT_DIALECT.capabilities.renderCapabilityDisclosure(
        'delegatedExecution',
      ),
    ).toBeUndefined();
  });

  test('Codex capability disclosures preserve instruction-only responsibility contracts', () => {
    for (const capability of [
      'rolePermissions',
      'parentContextInjection',
      'memoryGovernanceEnforcement',
    ] as const) {
      const disclosure =
        CODEX_PROMPT_DIALECT.capabilities.renderCapabilityDisclosure(
          capability,
        );

      expect(disclosure).toContain('instruction-only in Codex');
      expect(disclosure).toContain(
        'preserve the role responsibility as prompt guidance',
      );
    }

    expect(
      CODEX_PROMPT_DIALECT.capabilities.renderCapabilityDisclosure(
        'runtimeHooks',
      ),
    ).toContain('diagnostic-only');
    expect(CODEX_PROMPT_DIALECT.capabilities.capabilities).toMatchObject({
      delegatedExecution: 'supported',
      parallelDelegation: 'supported',
      rolePermissions: 'instruction-only',
    });
  });

  test('models portable lifecycle status and same-session probe terminology', () => {
    expect(CODEX_PROMPT_DIALECT.tools.lifecycle).toMatchObject({
      freshDelegation: '`collaboration.spawn_agent` with `fork_turns: "none"`',
      sameAssignmentContinuation:
        '`collaboration.followup_task` for the existing agent',
      independentContext:
        'children get role instructions from the plugin hook, not inherited history',
      statusAction: 'wait and inspect status',
      terminalState: 'terminal mailbox completion or failure update',
      nonterminalState: 'collaboration.wait_agent timeout or silence',
      sameSessionProbe: 'collaboration.list_agents on the same task path',
      enforcement: 'runtime-supported',
    });
    expect(OPENCODE_PROMPT_DIALECT.tools.lifecycle).toMatchObject({
      freshDelegation:
        '`subagent` with agent, description and prompt, omitting sessionID',
      sameAssignmentContinuation:
        '`subagent` with the prior sessionID, including while running',
      enforcement: 'runtime-supported',
    });
    expect(CLAUDE_CODE_PROMPT_DIALECT.tools.lifecycle).toEqual({
      freshDelegation: 'a normal `Agent` invocation',
      sameAssignmentContinuation: '`SendMessage` to the prior agent ID',
      oracleGateContinuation: '`SendMessage` to the prior Oracle agent ID',
      independentContext: 'do not use `fork` for independent work',
      statusAction: 'wait, inspect, and collect',
      terminalState: 'terminal TaskOutput result',
      nonterminalState: 'nonterminal TaskOutput result',
      sameSessionProbe: 'TaskOutput on the same task session',
      enforcement: 'runtime-supported',
    });
    expect(
      JSON.stringify(OPENCODE_PROMPT_DIALECT.tools.lifecycle),
    ).not.toContain('multi_agent_v1');
  });

  test('renders Claude Code-native tool and role wording as a first-class harness', () => {
    expect(CLAUDE_CODE_PROMPT_DIALECT.harness).toBe('claude');
    expect(CLAUDE_CODE_PROMPT_DIALECT.tools.delegationTool).toBe('Agent');
    expect(CLAUDE_CODE_PROMPT_DIALECT.tools.userQuestionTool).toBe(
      'AskUserQuestion',
    );
    expect(CLAUDE_CODE_PROMPT_DIALECT.tools.progressTool).toBe('TodoWrite');
    // Plugin subagents are namespaced: subagent_type is `thoth-agents:<role>`.
    expect(CLAUDE_CODE_PROMPT_DIALECT.tools.roleReference('worker')).toBe(
      'Agent(subagent_type: thoth-agents:worker)',
    );
    expect(
      CLAUDE_CODE_PROMPT_DIALECT.renderRoleInvocation('orchestrator'),
    ).toBe('main-thread orchestrator');
    expect(CLAUDE_CODE_PROMPT_DIALECT.renderRoleInvocation('worker')).toBe(
      'thoth-agents:worker',
    );
    expect(CLAUDE_CODE_PROMPT_DIALECT.dispatchLabel('root-coordinator')).toBe(
      'main-session coordinator',
    );
  });

  test('Claude Code is first-class and discloses provider governance limits', () => {
    for (const capability of [
      'delegatedExecution',
      'runtimeHooks',
      'rolePermissions',
      'parentContextInjection',
    ] as const) {
      expect(
        CLAUDE_CODE_PROMPT_DIALECT.capabilities.renderCapabilityDisclosure(
          capability,
        ),
      ).toBeUndefined();
      expect(
        CLAUDE_CODE_PROMPT_DIALECT.capabilities.capabilities[capability],
      ).toBe('supported');
    }

    expect(
      CLAUDE_CODE_PROMPT_DIALECT.capabilities.capabilities
        .memoryGovernanceEnforcement,
    ).toBe('instruction-only');
    expect(
      CLAUDE_CODE_PROMPT_DIALECT.capabilities.renderCapabilityDisclosure(
        'memoryGovernanceEnforcement',
      ),
    ).toContain('instruction-only in Claude Code');
  });

  test('renders Pi single-agent lifecycle without batch or false terminal claims', () => {
    expect(PI_PROMPT_DIALECT.tools.delegationTool).toBe('subagent_run');
    expect(PI_PROMPT_DIALECT.tools.userQuestionTool).toBe('ask_user_question');
    expect(PI_PROMPT_DIALECT.tools.progressTool).toBe('todo');
    expect(PI_PROMPT_DIALECT.tools.roleReference('worker')).toBe(
      'subagent_run({ agent: "thoth-worker", task: "…" })',
    );
    expect(PI_PROMPT_DIALECT.tools.roleReference('librarian')).toBe(
      'subagent_run({ agent: "thoth-librarian", task: "…" })',
    );
    expect(PI_PROMPT_DIALECT.tools.lifecycle.freshDelegation).toContain(
      'one canonical `agent` and a fresh bounded `task`',
    );
    expect(PI_PROMPT_DIALECT.tools.lifecycle.freshDelegation).not.toContain(
      'mode',
    );
    expect(PI_PROMPT_DIALECT.tools.backgroundDelegationTool).not.toContain(
      'mode',
    );
    expect(
      PI_PROMPT_DIALECT.tools.lifecycle.sameAssignmentContinuation,
    ).toContain('subagent_send_message');
    expect(PI_PROMPT_DIALECT.tools.lifecycle.nonterminalState).toContain(
      'message-accepted',
    );
  });

  test('keeps Pi question replies in the live assignment without treating waiting as completion', () => {
    const { lifecycle, backgroundWaitInstruction } = PI_PROMPT_DIALECT.tools;
    expect(lifecycle.sameAssignmentContinuation).toContain(
      '`subagent_reply` for an injected `subagent-question`',
    );
    expect(lifecycle.nonterminalState).toContain(
      'A pending `subagent-question` or orchestrator reply',
    );
    expect(backgroundWaitInstruction).toContain(
      'native terminal notifications wake the parent',
    );
    expect(backgroundWaitInstruction).toContain(
      'Do not poll status or sleep merely to wait',
    );
    // Child tool configuration belongs to the subagents-configuration skill.
    expect(backgroundWaitInstruction).not.toContain('disallowed_tools');
  });

  test('supports OpenCode, Codex, Claude Code, and Pi prompt dialect ids', () => {
    expect(getPromptDialect('opencode')).toBe(OPENCODE_PROMPT_DIALECT);
    expect(getPromptDialect('codex')).toBe(CODEX_PROMPT_DIALECT);
    expect(getPromptDialect('claude')).toBe(CLAUDE_CODE_PROMPT_DIALECT);
    expect(getPromptDialect('pi')).toBe(PI_PROMPT_DIALECT);

    for (const dialectId of [
      'unknown',
      'cursor',
      'gemini-cli',
      'aider',
      'zed',
    ]) {
      expect(() => getPromptDialect(dialectId)).toThrow(
        `Unsupported prompt dialect: ${dialectId}`,
      );
    }
  });
});
