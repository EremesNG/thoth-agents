import {
  type AgentDispatchMethod,
  type AgentRoleName,
  CODEX_DELEGATION_LIFECYCLE,
} from '../harness/core/agent-pack';
import { piSpecialistName } from '../harness/pi-specialists';
import type { HarnessCapabilities, HarnessId } from '../harness/types';

export type AgentPromptRole = AgentRoleName;

export interface LifecycleNomenclature {
  rootInstructions?: string;
  freshDelegation: string;
  sameAssignmentContinuation: string;
  oracleGateContinuation?: string;
  independentContext: string;
  statusAction: string;
  terminalState: string;
  nonterminalState: string;
  sameSessionProbe: string;
  enforcement: 'runtime-supported' | 'instruction-only' | 'unknown';
}

export interface ToolNomenclature {
  delegationTool: string;
  backgroundDelegationTool?: string;
  backgroundStatusTool?: string;
  backgroundWaitInstruction?: string;
  userQuestionTool: string;
  /** Native file-edit tools, rendered in the file-edit rule. */
  fileEditTools: string;
  progressTool?: string;
  progressStatusInstruction?: string;
  hostStatusSurface?: string;
  lifecycle: LifecycleNomenclature;
  roleReference(role: AgentPromptRole): string;
}

export interface CapabilityProfile {
  capabilities: HarnessCapabilities;
  renderCapabilityDisclosure(
    capability: keyof HarnessCapabilities,
  ): string | undefined;
}

export interface HarnessPromptDialect {
  harness: HarnessId;
  gateDeliveryInstruction: string;
  tools: ToolNomenclature;
  capabilities: CapabilityProfile;
  dispatchLabel(method: AgentDispatchMethod): string;
  renderRoleInvocation(role: AgentPromptRole): string;
}

// Only Pi ships thoth-explorer; other hosts provide a native read-only explorer.
// Codex prefers user-created thoth-* custom agents (thoth-codex-agents skill).
const OPENCODE_NATIVE_EXPLORER = 'native `explore` subagent';
const CLAUDE_CODE_NATIVE_EXPLORER = 'native `Explore` agent';
const CODEX_NATIVE_EXPLORER =
  'listed `thoth-explorer`/`explorer`, else read-only default child (inherits write access)';

const OPENCODE_CAPABILITIES: HarnessCapabilities = {
  agentDefinitions: 'supported',
  delegatedExecution: 'supported',
  parallelDelegation: 'supported',
  runtimeHooks: 'supported',
  mcpConfiguration: 'supported',
  skillPackaging: 'supported',
  rolePermissions: 'supported',
  parentContextInjection: 'supported',
  memoryGovernanceEnforcement: 'supported',
};

export const CODEX_PROMPT_CAPABILITIES: HarnessCapabilities = {
  agentDefinitions: 'instruction-only',
  delegatedExecution: 'conditional',
  parallelDelegation: 'conditional',
  runtimeHooks: 'unknown',
  mcpConfiguration: 'supported',
  skillPackaging: 'supported',
  rolePermissions: 'instruction-only',
  parentContextInjection: 'instruction-only',
  memoryGovernanceEnforcement: 'instruction-only',
};

export const CLAUDE_CODE_PROMPT_CAPABILITIES: HarnessCapabilities = {
  agentDefinitions: 'supported',
  delegatedExecution: 'supported',
  parallelDelegation: 'supported',
  runtimeHooks: 'supported',
  mcpConfiguration: 'supported',
  skillPackaging: 'supported',
  rolePermissions: 'supported',
  parentContextInjection: 'supported',
  memoryGovernanceEnforcement: 'instruction-only',
};

export const PI_PROMPT_CAPABILITIES: HarnessCapabilities = {
  agentDefinitions: 'supported',
  delegatedExecution: 'supported',
  parallelDelegation: 'supported',
  runtimeHooks: 'conditional',
  mcpConfiguration: 'adapter-backed',
  skillPackaging: 'supported',
  rolePermissions: 'supported',
  parentContextInjection: 'supported',
  memoryGovernanceEnforcement: 'instruction-only',
};

function supportedCapabilityProfile(
  capabilities: HarnessCapabilities,
): CapabilityProfile {
  return {
    capabilities,
    renderCapabilityDisclosure: () => undefined,
  };
}

function codexCapabilityDisclosure(
  capability: keyof HarnessCapabilities,
): string | undefined {
  const status = CODEX_PROMPT_CAPABILITIES[capability];

  if (status === 'supported') {
    return undefined;
  }

  if (status === 'unknown') {
    return `${capability}: unknown in Codex; treat related behavior as diagnostic-only unless the active Codex host documents support.`;
  }

  return `${capability}: ${status} in Codex; preserve the role responsibility as prompt guidance because equivalent runtime enforcement is not guaranteed.`;
}

function claudeCodeCapabilityDisclosure(
  capability: keyof HarnessCapabilities,
): string | undefined {
  const status = CLAUDE_CODE_PROMPT_CAPABILITIES[capability];

  if (status === 'supported') {
    return undefined;
  }

  return `${capability}: ${status} in Claude Code; installed provider guidance owns provider-dependent enforcement and mechanics.`;
}

function piCapabilityDisclosure(
  capability: keyof HarnessCapabilities,
): string | undefined {
  const status = PI_PROMPT_CAPABILITIES[capability];
  if (status === 'supported') return undefined;
  return `${capability}: ${status} in Pi; Pi extensions run with the invoking user's system permissions, and child selection through tools, disallowed_tools, configuration and native subagent_* exclusions is runtime-verified registry filtering; behavioral role limits are instruction-level, not an OS, filesystem, process, network, or credential sandbox.`;
}

export const OPENCODE_PROMPT_DIALECT: HarnessPromptDialect = {
  harness: 'opencode',
  gateDeliveryInstruction:
    'Background Oracle gate reports: one frozen `thoth-gate-verdict` line. Only if absent: thoth-sdd validator fallback (`--opencode-report` for reports).',
  tools: {
    delegationTool: 'subagent',
    backgroundDelegationTool: 'subagent(background:true)',
    userQuestionTool: 'question',
    fileEditTools: '`edit`/`write`',
    progressTool: 'todowrite',
    hostStatusSurface: 'native subagent completion messages',
    lifecycle: {
      rootInstructions: [
        '- New objectives, phases, work units, mutable surfaces or independent judgments require fresh `subagent` sessions (agent, description, prompt; omit sessionID). Use sessionID only for the same assignment or a same-gate retry.',
        '- For parallel work use `background:true`. Terminal notices: `<subagent sessionID=... state="completed">` on 2.3.0 or `<background-result kind="subagent" ...>` on 2.4.3; no status tool.',
      ].join('\n'),
      freshDelegation:
        '`subagent` with agent, description and prompt, omitting sessionID',
      sameAssignmentContinuation:
        '`subagent` with the prior sessionID, including while running',
      oracleGateContinuation: '`subagent` with the prior `sessionID`',
      independentContext:
        'omitting sessionID creates an isolated child session',
      statusAction: 'receive native completion automatically; never poll',
      terminalState: 'a completed subagent result/message',
      nonterminalState: 'a running placeholder',
      sameSessionProbe:
        'continue or clarify with subagent and the same sessionID; never ask for status',
      enforcement: 'runtime-supported',
    },
    roleReference: (role) =>
      role === 'explorer'
        ? OPENCODE_NATIVE_EXPLORER
        : `subagent agent:"${role}"`,
  },
  capabilities: supportedCapabilityProfile(OPENCODE_CAPABILITIES),
  dispatchLabel(method) {
    switch (method) {
      case 'root-coordinator':
        return 'root coordinator';
      case 'task':
        return 'subagent';
    }
  },
  renderRoleInvocation(role) {
    return role === 'explorer'
      ? OPENCODE_NATIVE_EXPLORER
      : `subagent agent:"${role}"`;
  },
};

export const CODEX_PROMPT_DIALECT: HarnessPromptDialect = {
  harness: 'codex',
  gateDeliveryInstruction:
    'Verdicts: v1 `wait_agent` with enabled/trusted hooks; `agent` is a status-map key, not provenance. V2 `FINAL_ANSWER` has no hook/verdict; use fallback.',
  tools: {
    delegationTool: 'collaboration.spawn_agent',
    backgroundDelegationTool: 'collaboration.spawn_agent',
    backgroundStatusTool: 'collaboration.wait_agent',
    userQuestionTool: 'request_user_input',
    fileEditTools: '`apply_patch`',
    progressTool: 'functions.update_plan',
    hostStatusSurface: 'collaboration.list_agents',
    lifecycle: {
      rootInstructions: [
        '- Spawn subagents only for selected assignments and required gates.',
        CODEX_DELEGATION_LIFECYCLE,
      ].join('\n'),
      freshDelegation: '`collaboration.spawn_agent` with `fork_turns: "none"`',
      sameAssignmentContinuation:
        '`collaboration.followup_task` for the existing agent',
      oracleGateContinuation:
        '`collaboration.followup_task` for the prior Oracle',
      independentContext: 'v1 `fork_context: false`',
      statusAction: 'wait and inspect status',
      terminalState: 'terminal result from the assigned native sender',
      nonterminalState: 'collaboration.wait_agent timeout or silence',
      sameSessionProbe: 'collaboration.list_agents on the same task path',
      enforcement: 'runtime-supported',
    },
    roleReference: (role) =>
      role === 'explorer' ? CODEX_NATIVE_EXPLORER : `${role} role agent`,
  },
  capabilities: {
    capabilities: CODEX_PROMPT_CAPABILITIES,
    renderCapabilityDisclosure: codexCapabilityDisclosure,
  },
  dispatchLabel(method) {
    switch (method) {
      case 'root-coordinator':
        return 'ambient Codex root session coordinator';
      case 'task':
        return 'collaboration.spawn_agent';
    }
  },
  renderRoleInvocation(role) {
    if (role === 'explorer') return CODEX_NATIVE_EXPLORER;
    return role === 'orchestrator'
      ? 'orchestrator role agent'
      : `listed \`thoth-${role}\`, else default child`;
  },
};

/**
 * Claude Code registers plugin subagents under the plugin name as a namespace,
 * so the `subagent_type` for delegation is `thoth-agents:<role>`, not the bare
 * role name. This must match the plugin manifest `name`.
 */
export const CLAUDE_CODE_SUBAGENT_NAMESPACE = 'thoth-agents';

export function claudeCodeSubagentType(role: AgentPromptRole): string {
  return `${CLAUDE_CODE_SUBAGENT_NAMESPACE}:${role}`;
}

export const CLAUDE_CODE_PROMPT_DIALECT: HarnessPromptDialect = {
  harness: 'claude',
  gateDeliveryInstruction:
    'Verdicts: Subagent hand-back reports (foreground or background; match `agent` to Agent `agentId`) or completed foreground `Agent` report content; otherwise (e.g. background without hand-back) compact fallback.',
  tools: {
    delegationTool: 'Agent',
    backgroundDelegationTool: 'Agent(run_in_background=true)',
    backgroundStatusTool: 'TaskOutput',
    userQuestionTool: 'AskUserQuestion',
    fileEditTools: '`Edit`/`Write`',
    progressTool: 'TodoWrite',
    hostStatusSurface: 'TodoWrite',
    lifecycle: {
      freshDelegation: 'a normal `Agent` invocation',
      sameAssignmentContinuation: '`SendMessage` to the prior agent ID',
      oracleGateContinuation: '`SendMessage` to the prior Oracle agent ID',
      independentContext: 'do not use `fork` for independent work',
      statusAction: 'wait, inspect, and collect',
      terminalState: 'terminal TaskOutput result',
      nonterminalState: 'nonterminal TaskOutput result',
      sameSessionProbe: 'TaskOutput on the same task session',
      enforcement: 'runtime-supported',
    },
    roleReference: (role) =>
      role === 'orchestrator'
        ? 'the main-thread orchestrator'
        : role === 'explorer'
          ? CLAUDE_CODE_NATIVE_EXPLORER
          : `Agent(subagent_type: ${claudeCodeSubagentType(role)})`,
  },
  capabilities: {
    capabilities: CLAUDE_CODE_PROMPT_CAPABILITIES,
    renderCapabilityDisclosure: claudeCodeCapabilityDisclosure,
  },
  dispatchLabel(method) {
    switch (method) {
      case 'root-coordinator':
        return 'main-session coordinator';
      case 'task':
        return 'Agent tool';
    }
  },
  renderRoleInvocation(role) {
    // Plugin subagents are namespaced: delegate with subagent_type
    // `thoth-agents:<role>`. The orchestrator is the main thread, not a delegate.
    if (role === 'explorer') return CLAUDE_CODE_NATIVE_EXPLORER;
    return role === 'orchestrator'
      ? 'main-thread orchestrator'
      : claudeCodeSubagentType(role);
  },
};

export const PI_PROMPT_DIALECT: HarnessPromptDialect = {
  harness: 'pi',
  gateDeliveryInstruction:
    'Verdicts: completion notifications, `subagent_result`, task-mode `subagent_run`; match the assigned `taskId`.',
  tools: {
    delegationTool: 'subagent_run',
    backgroundDelegationTool: 'subagent_run({ agent, task })',
    backgroundStatusTool: 'subagent_status({ task_id })',
    backgroundWaitInstruction:
      'Omit `mode` (background by default). End the turn while waiting; native terminal notifications wake the parent.',
    userQuestionTool: 'ask_user_question',
    fileEditTools: '`edit`/`write`',
    progressTool: 'todo',
    progressStatusInstruction:
      'session-owned; may mark several items in_progress',
    hostStatusSurface: 'subagent_status({ task_id })',
    lifecycle: {
      rootInstructions: [
        '- One direct `subagent_run({ agent, task })` (canonical `agent`, bounded `task`) per fresh assignment; never batch. Fresh for new objective/phase/unit/surface or independent judgment.',
        '- Omitted `mode`: background on `subagent_run`/`subagent_continue`, never inherited from definitions/config/prior attempts. End the turn until native terminal notice. Explicit `mode: "task"` only if asked to wait; returns directly.',
        '- `subagent_continue`/`subagent_send_message` (if available): same assignment or gate retry only.',
      ].join('\n'),
      freshDelegation:
        '`subagent_run` with one canonical `agent` and a fresh bounded `task`',
      sameAssignmentContinuation:
        '`subagent_reply` for an injected `subagent-question`, or `subagent_send_message`/`subagent_continue` when exposed,',
      oracleGateContinuation: '`subagent_continue` with the prior `task_id`',
      independentContext:
        'each `subagent_run` starts an isolated child session',
      statusAction:
        '`subagent_status`, `subagent_result`, or `subagent_cancel` by `task_id`',
      terminalState:
        'a native terminal completion notification or terminal task-id result',
      nonterminalState:
        'A pending `subagent-question` or orchestrator reply, running, queued, timed-out, malformed, message-accepted or cancellation-acknowledged state',
      sameSessionProbe:
        '`subagent_status({ task_id })` for the current parent-owned assignment',
      enforcement: 'runtime-supported',
    },
    roleReference: (role) =>
      role === 'orchestrator'
        ? 'the ambient Pi root'
        : `subagent_run({ agent: "${piSpecialistName(role)}", task: "…" })`,
  },
  capabilities: {
    capabilities: PI_PROMPT_CAPABILITIES,
    renderCapabilityDisclosure: piCapabilityDisclosure,
  },
  dispatchLabel(method) {
    switch (method) {
      case 'root-coordinator':
        return 'ambient Pi root session coordinator';
      case 'task':
        return 'subagent_run';
    }
  },
  renderRoleInvocation(role) {
    return role === 'orchestrator' ? 'ambient Pi root' : piSpecialistName(role);
  },
};

export function getPromptDialect(harness: HarnessId): HarnessPromptDialect;
export function getPromptDialect(harness: string): HarnessPromptDialect;
export function getPromptDialect(harness: string): HarnessPromptDialect {
  if (harness === 'opencode') {
    return OPENCODE_PROMPT_DIALECT;
  }

  if (harness === 'codex') {
    return CODEX_PROMPT_DIALECT;
  }

  if (harness === 'claude') {
    return CLAUDE_CODE_PROMPT_DIALECT;
  }

  if (harness === 'pi') {
    return PI_PROMPT_DIALECT;
  }

  throw new Error(`Unsupported prompt dialect: ${harness}`);
}
