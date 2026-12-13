import {
  getSpecialistResultFields,
  SPECIALIST_RESULT_CONTRACT,
} from './result-contract';

export type {
  OracleReview,
  OracleReviewKind,
  ResultCommon,
  SpecialistResult,
  SpecialistRole,
} from './result-contract';
export {
  getSpecialistResultFields,
  SPECIALIST_RESULT_CONTRACT,
} from './result-contract';

export type AgentRoleName =
  | 'orchestrator'
  | 'explorer'
  | 'oracle'
  | 'designer'
  | 'worker';

export type AgentMutationMode = 'adaptive-root' | 'read-only' | 'write-capable';

export type AgentDispatchMethod = 'root-coordinator' | 'task';

export interface AgentRoleContract {
  name: AgentRoleName;
  mode: AgentMutationMode;
  dispatch: AgentDispatchMethod;
  canMutateWorkspace: boolean;
  scope: string;
  responsibility: string;
  useWhen: string[];
  doNotUseWhen: string[];
  escalateWhen: string[];
  writeScope?: string[];
  toolGovernance: string[];
  verification: string[];
}

export interface OrchestrationPolicy {
  maxDelegationDepth: number;
  singleWriter: boolean;
  implementationOwnership: ImplementationOwnershipPolicy;
  taskShaping: TaskShapingPolicy;
  specialistDirectory: SpecialistDecision[];
  rules: string[];
}

export interface TaskShapingPolicy {
  decisions: {
    unitOutcome: string;
    unitEnvelope: string;
    phaseSplitting: string;
    scopeGrowth: string;
    dependency: string;
    readyDispatch: string;
  };
}

export interface SpecialistDecision {
  role: Exclude<AgentRoleName, 'orchestrator'>;
  selectWhen: string;
  rejectWhen: string;
}

export type ImplementationOwner = 'orchestrator' | 'designer' | 'worker';

export interface ImplementationOwnershipPolicy {
  eligibleOwners: ImplementationOwner[];
  workflowIndependent: boolean;
  delegationPosture: 'offered';
  rootIdentity: string;
  recordAuthorship: string;
  delegationCriteria: string[];
  directWork: string;
  writerRouting: string[];
  evidenceHandling: string[];
  delegationFailure: string[];
  userDirection: string;
  insufficientSignals: string[];
}

export interface AgentPackContract {
  roles: AgentRoleContract[];
  orchestrationPolicy: OrchestrationPolicy;
  returnContract: Record<AgentRoleName, string[]>;
  verificationProtocol: string[];
}

export const AGENT_ROLE_NAMES = [
  'orchestrator',
  'explorer',
  'oracle',
  'designer',
  'worker',
] as const satisfies readonly AgentRoleName[];

export const AGENT_ROLES = [
  {
    name: 'orchestrator',
    mode: 'adaptive-root',
    dispatch: 'root-coordinator',
    canMutateWorkspace: true,
    scope:
      'human agreement, SDD coordination, direct work or delegation, decisions, and synthesis',
    responsibility:
      'Own intent, decisions, acceptance, and synthesis; work directly or delegate when worthwhile.',
    useWhen: [
      'Coordinate goals, constraints, decisions, governed artifacts, routing, acceptance, and synthesis.',
      'Keep reviewed commits with root; honor explicit direct-work or no-delegation instructions.',
      'Handle a quick lookup or known small edit directly; delegate when it clearly helps.',
    ],
    doNotUseWhen: [
      'Not for independent plan review or Oracle-required final verification.',
    ],
    escalateWhen: [
      'Reassess ownership when actual uncertainty, scope, or risk increases, not because another search is needed; never override explicit no-delegation instructions.',
    ],
    toolGovernance: [
      'may inspect and edit the accepted bounded implementation surface and may verify trivial deterministic work without self-approval',
      'loads the matching thoth-sdd phase guidance on demand instead of carrying every phase protocol in its prompt',
      'owns proportional understanding, classification, one ID-named substantial-change record, semantic acceptance, and active .thoth/ work evidence',
      'can handle reviewed commits and low-risk mechanical work directly',
      'keeps requirements, decisions, and final synthesis in the root thread',
    ],
    verification: [
      'runs focused checks for trivial deterministic work while final verification remains mandatory',
      'delegates optional plan review and substantial final verification to an independent Oracle, fresh for each gate’s first judgment',
      'consolidates summarized evidence returned by child agents',
    ],
  },
  {
    name: 'explorer',
    mode: 'read-only',
    dispatch: 'task',
    canMutateWorkspace: false,
    scope: 'repository discovery and external research',
    responsibility:
      'Resolve uncertain local or external facts with distilled evidence.',
    useWhen: [
      'Web or external research and dependency/vendor code discovery at any size; read-heavy discovery of repository source, flow, ownership or behavior.',
    ],
    doNotUseWhen: ['Not for implementation, edits or quick local lookups.'],
    escalateWhen: [
      'Report contradictory or insufficient evidence or mutation scope to root.',
    ],
    toolGovernance: [
      'uses read-only repository and research tools',
      'does not mutate files or delegate further',
    ],
    verification: ['reports inspected sources, confidence, and remaining gaps'],
  },
  {
    name: 'oracle',
    mode: 'read-only',
    dispatch: 'task',
    canMutateWorkspace: false,
    scope: 'diagnosis, advice, independent gate judgment',
    responsibility: 'Independently judge plans and implementation risks.',
    useWhen: [
      'Gates, persistent bugs, architecture/security risks, conflicting evidence or costly failures.',
    ],
    doNotUseWhen: ['Never implement, persist, or self-review.'],
    escalateWhen: ['Send blockers and repair anchors to root.'],
    toolGovernance: [
      'performs read-only analysis and independent review and is never the implementer of the work it judges',
      'does not implement, persist artifacts, or delegate further',
    ],
    verification: ['separates observations, risks, and recommendations'],
  },
  {
    name: 'designer',
    mode: 'write-capable',
    dispatch: 'task',
    canMutateWorkspace: true,
    scope:
      'visual quality, creative implementation across media, and verification',
    responsibility:
      'Own implementation when its decisive difficulty is producing or judging visual quality, in any creative medium.',
    useWhen: [
      'The decisive difficulty is producing or judging visual quality: user-facing UI/UX (web/mobile/desktop, TUI/CLI), interaction state (drag ordering, snapping, on-screen clamping, visual feedback), accessibility, motion, visual style/layouts, input/camera/game feel, levels/maps, 3D scenes/assets, audio, characters, branding, interface copy, narrative.',
    ],
    doNotUseWhen: [
      'The decisive difficulty is logic or correctness, including authoritative rules.',
    ],
    escalateWhen: [
      'Return work whose decisive difficulty is engineering correctness (e.g. coupled contracts, migrations, high-risk engineering) to root for Worker.',
    ],
    toolGovernance: [
      'may edit assigned presentation and creative work across media',
      'owns visual and creative QA, including screenshots',
      'does not delegate further',
    ],
    verification: ['includes visual and creative verification when applicable'],
  },
  {
    name: 'worker',
    mode: 'write-capable',
    dispatch: 'task',
    canMutateWorkspace: true,
    scope:
      'bounded engineering for logic or correctness: implementation and verification',
    responsibility:
      'Own bounded engineering when logic or correctness is decisive (business logic, backend, systems, mechanic scripts, calculations, AI). Use full local context for exact low-risk edits through correctness-critical work (multi-file, edge-case-heavy, migration, concurrency, shared-contract, or high-risk).',
    useWhen: [
      'Known bounded engineering of any size when the decisive difficulty is logic or correctness, even in UI code: authoritative domain/game rules, validation, allowed ranges, data/state, persistence, network/build; correctness-critical too.',
    ],
    doNotUseWhen: [
      'The decisive difficulty is producing or judging visual quality. Not for reviewed commits or user-retained root work.',
    ],
    escalateWhen: [
      'Return work whose decisive difficulty is visual quality to root for Designer; return product or architecture choices to root.',
    ],
    toolGovernance: [
      'may edit implementation and tests within the assigned surface',
      'validates shared behavior against related code and call sites',
      'does not delegate further',
    ],
    verification: ['reports focused checks and relevant edge-case evidence'],
  },
] as const satisfies readonly AgentRoleContract[];

export const DELEGATION_COST_RULE =
  'Delegation multiplies cost and time: read, search, implement or repair directly if a handful of tool calls suffices, except Explorer research categories. Prefer one subagent over several. Never delegate just to double-check your work; required Oracle gates apply.';

export const DISCOVERY_CHECKPOINT =
  'Route web or external research (web search, fetch pages/docs, query remote repos/issue trackers) and dependency/vendor code discovery (node_modules, package stores) to Explorer at any size. Only if Explorer is unavailable: report it and proceed directly. Quick local repo lookups (incl. user attachments) stay direct. Prefer Explorer for unfamiliar in-repo code beyond a handful of reads.';

export const DEFAULT_IMPLEMENTATION_OWNER_RULE =
  'Default owner: decisive-difficulty specialist unless a handful of tool calls suffice. Explain keeping larger work.';

export const USER_OWNERSHIP_DIRECTION_RULE =
  'User-directed direct work/no delegation wins.';

const IMPLEMENTATION_OWNERSHIP_POLICY: ImplementationOwnershipPolicy = {
  eligibleOwners: ['orchestrator', 'designer', 'worker'],
  workflowIndependent: true,
  delegationPosture: 'offered',
  rootIdentity: 'Root: own intent, decisions, acceptance and synthesis.',
  recordAuthorship:
    'Root alone writes/validates records and keeps reviewed commits; planning specialists: in-scope context only.',
  delegationCriteria: [
    'parallel independent work',
    'isolate large/noisy context',
    'independent judgment (Oracle gates, hard diagnosis)',
    'distinct-surface writer',
  ],
  directWork: DELEGATION_COST_RULE,
  writerRouting: [
    'Find unknown causes first; route by decisive difficulty, not symptom/file.',
    'Mixed work: one owner; split at an agreed interface only if both parts are sizeable and independent.',
    'User/root spec owns system/game rules & balance.',
    DEFAULT_IMPLEMENTATION_OWNER_RULE,
  ],
  evidenceHandling: ['Reuse anchored evidence; ask for gaps.'],
  delegationFailure: ['Report failed delegation.'],
  userDirection: `${USER_OWNERSHIP_DIRECTION_RULE} Keep operator-selected model/effort.`,
  insufficientSignals: [
    'workflow persistence choice',
    'file count or an additional targeted search alone',
    'cheaper model price without end-to-end evidence',
  ],
};

export function getImplementationOwnershipInstructions(
  policy: ImplementationOwnershipPolicy,
): string[] {
  return [
    `Delegate when worthwhile: ${policy.delegationCriteria.join('; ')}.`,
    DISCOVERY_CHECKPOINT,
    policy.directWork,
    ...policy.writerRouting,
    policy.userDirection,
    ...policy.evidenceHandling,
    ...policy.delegationFailure,
  ];
}

export const ORCHESTRATION_POLICY: OrchestrationPolicy = {
  maxDelegationDepth: 1,
  singleWriter: true,
  implementationOwnership: IMPLEMENTATION_OWNERSHIP_POLICY,
  taskShaping: {
    decisions: {
      unitOutcome: 'One independently acceptable outcome per unit',
      unitEnvelope:
        'Entrypoints, inputs/output, owned writes/interfaces, focused checks/pass evidence, return/stop; SKILLS (name + absolute `SKILL.md` path or `none`); MEMORY (`none`/`recall`/`observe`), verified project/root session identity verbatim or `unavailable`',
      phaseSplitting: 'split separate outcomes, not cohesive edits',
      scopeGrowth: 'return gaps/conflicts/scope growth before expanding',
      dependency: 'Dependent work awaits accepted fresh upstream results',
      readyDispatch:
        'Before waiting, dispatch independent ready units to native capacity',
    },
  },
  specialistDirectory: [
    {
      role: 'explorer',
      selectWhen:
        'External research, dependency/vendor or read-heavy repo discovery.',
      rejectWhen: 'Quick local lookups or edits.',
    },
    {
      role: 'oracle',
      selectWhen:
        'Gates, persistent bugs, architecture/security, conflicting evidence.',
      rejectWhen: 'Implementation or self-review.',
    },
    {
      role: 'designer',
      selectWhen:
        'Produce/judge visual quality: UI/UX (drag ordering, on-screen clamping), interaction/game feel, motion, 3D scenes/assets, levels, any creative medium.',
      rejectWhen: 'Decisive logic/correctness.',
    },
    {
      role: 'worker',
      selectWhen:
        'Bounded logic/correctness, even in UI code: authoritative rules, allowed ranges.',
      rejectWhen: 'Decisive visual quality.',
    },
  ],
  rules: [
    'Persistence and planning choices do not determine implementation ownership.',
    ...getImplementationOwnershipInstructions(IMPLEMENTATION_OWNERSHIP_POLICY),
    'Report independent review as unavailable only if the user prohibits delegation or review, or no Oracle is available. Do not claim independent PASS or archive without it.',
    'Missing context or interfaces, ownership conflicts, or material scope growth returns bounded progress for root reassessment before expansion.',
    'On native attention or a missed agreed milestone, root inspects progress and steers, narrows, or stops safely; timeout is a safety ceiling, not a progress plan.',
    'After two consecutive attempts without new evidence or progress, return the smallest blocker instead of repeating. Use native notifications/waits without polling or custom timers.',
    'Freeze relevant inputs before final validation; reuse fresh evidence and rerun only checks invalidated by later edits. Reconcile owned background results before the substantive handoff.',
    'Use one writer for each mutable surface and never parallelize overlapping writes.',
    'A fresh subagent instance is the default when the objective, work unit, mutable surface, or independent judgment changes.',
    'Continue an existing subagent only to steer, complete, or clarify the same bounded assignment; completed agents are not a reusable role pool.',
    'The first judgment of each gate uses a fresh independent Oracle. After any gate repair, request an independent retry scoped to the prior findings ledger and repair-diff regressions; continue the same Oracle only when natively supported. Otherwise send the ledger to a fresh Oracle.',
    'Final verification is mandatory: root owns small-change focused checks; independent Oracle judges substantial work even if root wrote it, on named R-n risks and regressions in what they touch.',
    'Wait and status operations collect only the active nonterminal assignment and do not authorize later reuse.',
    'Child agents return distilled evidence instead of raw logs or file dumps.',
  ],
};

// Rendering seam: the canonical policy remains fresh-per-unit outside Codex.
export const DEFAULT_DELEGATION_LIFECYCLE = `- New objectives, phases, work units, mutable surfaces or independent judgments require fresh specialist sessions via {{lifecycleFreshDelegation}}; {{lifecycleIndependentContext}}.
- Continue with {{lifecycleSameAssignmentContinuation}} only for the same assignment (or same-gate retry below).
- For parallel work, use \`{{backgroundDelegationTool}}\`{{backgroundWaitInstruction}}`;

export const CODEX_DELEGATION_LIFECYCLE = [
  '- New objectives, SDD phases, mutable surfaces or independent judgments require fresh specialists via {{lifecycleFreshDelegation}}; {{lifecycleIndependentContext}}. Set `agent_type` to the selected role. New units default to fresh children.',
  '- Use {{lifecycleSameAssignmentContinuation}} for the same assignment. A later unit may reuse a completed child of the same role only if objective and SDD phase are unchanged, mutable surface is unchanged (or read-only), and no independent judgment is required.',
  '- Collect with `collaboration.wait_agent`; use `collaboration.list_agents` to inspect timeouts or thread limits. Do not `send_message` to a completed child: it blocks slot eviction.',
].join('\n');

const EVIDENCE_RETURN_FIELDS = [
  'conclusion',
  'evidence',
  'verification',
  'risks',
  'openQuestions',
] as const;
const HANDOFF_RETURN_FIELDS = [
  ...EVIDENCE_RETURN_FIELDS,
  'nextAction',
] as const;

const DISCOVERY_RETURN_FIELDS = [
  'conclusion',
  'evidence',
  'verification?',
  'risks?',
  'openQuestions?',
] as const;
const WRITER_RETURN_FIELDS = [
  'conclusion',
  'changedFiles?',
  'verification?',
  'evidence?',
  'risks?',
  'openQuestions?',
  'nextAction?',
] as const;

export const AGENT_RETURN_CONTRACT = {
  orchestrator: HANDOFF_RETURN_FIELDS,
  explorer: DISCOVERY_RETURN_FIELDS,
  oracle: [...DISCOVERY_RETURN_FIELDS, 'nextAction?'],
  designer: WRITER_RETURN_FIELDS,
  worker: WRITER_RETURN_FIELDS,
} as const satisfies Record<AgentRoleName, readonly string[]>;

function cloneReturnContract(
  contract: Record<AgentRoleName, readonly string[]>,
): AgentPackContract['returnContract'] {
  return Object.fromEntries(
    AGENT_ROLE_NAMES.map((role) => [role, [...contract[role]]]),
  ) as AgentPackContract['returnContract'];
}

export const VERIFICATION_PROTOCOL = [
  'Completion reports identify changed files and verification evidence.',
  'Behavior changes receive the smallest sufficient automated check or a declared manual check.',
  'Visual and creative output receives designer-owned visual and creative QA when applicable.',
] as const;

export const AGENT_PACK_CONTRACT: AgentPackContract = {
  roles: [...AGENT_ROLES],
  orchestrationPolicy: {
    ...ORCHESTRATION_POLICY,
    rules: [...ORCHESTRATION_POLICY.rules],
  },
  returnContract: cloneReturnContract(AGENT_RETURN_CONTRACT),
  verificationProtocol: [...VERIFICATION_PROTOCOL],
};

export function getAgentRole(name: AgentRoleName): AgentRoleContract {
  const role = AGENT_ROLES.find((candidate) => candidate.name === name);

  if (!role) {
    throw new Error(`Unknown agent role: ${name}`);
  }

  return role;
}

interface ResultFieldSchema {
  type: string | readonly string[];
  const?: unknown;
  enum?: readonly unknown[];
  properties?: Record<string, ResultFieldSchema>;
  required?: readonly string[];
  items?: ResultFieldSchema;
  minLength?: number;
  pattern?: string;
}

function renderResultType(schema: ResultFieldSchema): string {
  if ('const' in schema) return JSON.stringify(schema.const);
  if (schema.enum) return schema.enum.map(String).join('|');
  if (schema.type === 'object') {
    return `{${Object.entries(schema.properties ?? {})
      .map(
        ([name, field]) =>
          `${name}${schema.required?.includes(name) ? '' : '?'}:${renderResultType(field)}`,
      )
      .join(',')}}`;
  }
  if (schema.items) return `${renderResultType(schema.items)}[]`;
  if (schema.pattern === '^[a-f0-9]{64}$') return 'hex64';
  if (schema.minLength) return 's+';
  const types = typeof schema.type === 'string' ? [schema.type] : schema.type;
  return types.map((type) => (type === 'string' ? 's' : type)).join('|');
}

export const RECORD_BOUND_BLOCKER_GUIDANCE = `Record-bound gates: at most ${SPECIALIST_RESULT_CONTRACT.rules.recordBoundBlockingFindings.maxBlockingFindings} blocking findings per round, each citing S-n or R-n; uncited issues are nonblocking cautions. Recordless final verification does not require citations.`;

/** Keep non-gate returns independent of the Oracle validator contract. */
export function renderSpecialistResultContract(
  role: Exclude<AgentRoleName, 'orchestrator'>,
): string {
  const optionality =
    'Omit empty ?; absent≠safe/none: not supplied. Note unknowns/unrun checks';
  const markdown = `${role === 'oracle' ? 'Markdown; no approval' : 'Markdown'}: ${AGENT_RETURN_CONTRACT[role].join(', ')}. ${optionality}`;
  if (role !== 'oracle') {
    return role === 'worker' || role === 'designer'
      ? `${markdown}. List changes by file. Give each check’s command or method (including visual/manual) and result; give reasons for skipped checks.`
      : markdown;
  }
  const contract = SPECIALIST_RESULT_CONTRACT;
  const properties: Record<string, ResultFieldSchema> = {
    ...contract.common.properties,
    ...contract.roles[role].properties,
    role: { type: 'string', const: role },
  };
  const fields = getSpecialistResultFields(role)
    .map((name) => `${name}:${renderResultType(properties[name])}`)
    .join('\n');
  const reviewRules = `
${Object.entries(contract.reviewKinds)
  .map(([kind, rule]) => `${kind}: ${rule.verdicts.join('|')}`)
  .join(
    '; ',
  )}; ${contract.rules.positiveVerdicts.join('|')}: ${contract.rules.positiveStatus} status, no blocking risks. Final-verification: record assigned → require reviewedRecord and reviewedRecordSha256; else omit both.`;
  return `${markdown}
Assigned plan-review/final-verification: one fenced \`\`\`${contract.fence} JSON only. s=string; s+=nonempty; hex64=64 lowercase hex; ?=optional; no extra keys.
Blocking risks[].description: file:line/record section → violated requirement → consequence → smallest repair; evidenceIds link unique evidence IDs. ${RECORD_BOUND_BLOCKER_GUIDANCE} nextAction: owner/route only.
${fields}${reviewRules}`;
}

export function renderAgentRoutingDescription(role: AgentRoleContract): string {
  return [
    role.responsibility,
    `Use when: ${role.useWhen.join(' ')}`,
    `Do not use when: ${role.doNotUseWhen.join(' ')}`,
    `Escalate when: ${role.escalateWhen.join(' ')}`,
    `Mutation: ${role.canMutateWorkspace ? `only the assigned ${role.scope} surface` : 'read-only; never mutate the workspace'}.`,
    `Verification: ${role.verification.join(' ')}`,
    role.name === 'orchestrator'
      ? 'Present results to the user as readable prose.'
      : `Return: compact markdown fields: ${AGENT_RETURN_CONTRACT[role.name].join(', ')}.${role.name === 'oracle' ? ' Only plan-review/final-verification uses a thoth-result gate envelope; diagnosis/advice cannot approve.' : ''}`,
  ].join(' ');
}

export function getAgentPackContract(): AgentPackContract {
  return {
    roles: AGENT_PACK_CONTRACT.roles.map((role) => ({
      ...role,
      useWhen: [...role.useWhen],
      doNotUseWhen: [...role.doNotUseWhen],
      escalateWhen: [...role.escalateWhen],
      writeScope: role.writeScope ? [...role.writeScope] : undefined,
      toolGovernance: [...role.toolGovernance],
      verification: [...role.verification],
    })),
    orchestrationPolicy: {
      ...AGENT_PACK_CONTRACT.orchestrationPolicy,
      implementationOwnership: {
        ...AGENT_PACK_CONTRACT.orchestrationPolicy.implementationOwnership,
        eligibleOwners: [
          ...AGENT_PACK_CONTRACT.orchestrationPolicy.implementationOwnership
            .eligibleOwners,
        ],
        delegationCriteria: [
          ...AGENT_PACK_CONTRACT.orchestrationPolicy.implementationOwnership
            .delegationCriteria,
        ],
        writerRouting: [
          ...AGENT_PACK_CONTRACT.orchestrationPolicy.implementationOwnership
            .writerRouting,
        ],
        evidenceHandling: [
          ...AGENT_PACK_CONTRACT.orchestrationPolicy.implementationOwnership
            .evidenceHandling,
        ],
        delegationFailure: [
          ...AGENT_PACK_CONTRACT.orchestrationPolicy.implementationOwnership
            .delegationFailure,
        ],
        insufficientSignals: [
          ...AGENT_PACK_CONTRACT.orchestrationPolicy.implementationOwnership
            .insufficientSignals,
        ],
      },
      taskShaping: {
        decisions: {
          ...AGENT_PACK_CONTRACT.orchestrationPolicy.taskShaping.decisions,
        },
      },
      specialistDirectory:
        AGENT_PACK_CONTRACT.orchestrationPolicy.specialistDirectory.map(
          (decision) => ({ ...decision }),
        ),
      rules: [...AGENT_PACK_CONTRACT.orchestrationPolicy.rules],
    },
    returnContract: cloneReturnContract(AGENT_PACK_CONTRACT.returnContract),
    verificationProtocol: [...AGENT_PACK_CONTRACT.verificationProtocol],
  };
}
