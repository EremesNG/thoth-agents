import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { renderClaudeCodeRootInstructions } from '../adapters/claude-code';
import { renderCodexRootInstructions } from '../adapters/codex';
import { renderOpenCodeAgentConfigs } from '../adapters/opencode';
import { renderPiRootInstructions } from '../adapters/pi';
import type { HarnessId } from '../types';
import {
  type AgentRoleName,
  getAgentPackContract,
  getAgentRole,
  renderAgentRoutingDescription,
} from './agent-pack';
import {
  getSddRequiredPhaseOrder,
  type SddClassification,
  type SddPhaseId,
} from './sdd';

type RoutingCase = {
  id: string;
  expectedOwner: AgentRoleName;
  forbiddenOwners: AgentRoleName[];
  ownerTrigger: RegExp;
  classification?: SddClassification;
  phase?: SddPhaseId;
};

const ROUTING_CASES: RoutingCase[] = [
  {
    id: 'direct-root-reviewed-commits',
    expectedOwner: 'orchestrator',
    forbiddenOwners: ['worker', 'oracle'],
    ownerTrigger: /keep reviewed commits with root/i,
    classification: 'small',
    phase: 'implement',
  },
  {
    id: 'direct-root-explicit-request',
    expectedOwner: 'orchestrator',
    forbiddenOwners: ['worker', 'oracle'],
    ownerTrigger: /honor explicit direct-work or no-delegation instructions/i,
  },
  {
    id: 'writer-designer-ui',
    expectedOwner: 'designer',
    forbiddenOwners: ['oracle'],
    ownerTrigger:
      /visual or creative quality decides success.*UI\/UX.*layout.*motion.*assets.*copy.*narrative/i,
    classification: 'small',
    phase: 'implement',
  },
  {
    id: 'writer-worker-correctness',
    expectedOwner: 'worker',
    forbiddenOwners: ['oracle'],
    ownerTrigger: /engineering.*correctness-critical/i,
    classification: 'substantial',
    phase: 'implement',
  },
  {
    id: 'writer-worker-independent',
    expectedOwner: 'worker',
    forbiddenOwners: ['oracle'],
    ownerTrigger: /engineering for one testable part/i,
    classification: 'small',
    phase: 'implement',
  },
  {
    id: 'drag-ordering-feel',
    expectedOwner: 'designer',
    forbiddenOwners: ['oracle'],
    ownerTrigger:
      /visual or creative quality decides success.*drag ordering.*feel/i,
  },
  {
    id: 'drag-bounds-on-screen',
    expectedOwner: 'designer',
    forbiddenOwners: ['oracle'],
    ownerTrigger:
      /visual or creative quality decides success.*on-screen clamping/i,
  },
  {
    id: 'drag-bounds-authoritative',
    expectedOwner: 'worker',
    forbiddenOwners: ['oracle'],
    ownerTrigger: /even in UI code.*authoritative.*allowed ranges/i,
  },
  {
    id: 'game-feel',
    expectedOwner: 'designer',
    forbiddenOwners: ['oracle'],
    ownerTrigger: /visual or creative quality decides success.*game feel/i,
  },
  {
    id: 'tui-layout',
    expectedOwner: 'designer',
    forbiddenOwners: ['oracle'],
    ownerTrigger:
      /visual or creative quality decides success.*TUI\/CLI.*layouts/i,
  },
  {
    id: 'direct-root-known',
    expectedOwner: 'orchestrator',
    forbiddenOwners: ['worker', 'oracle'],
    ownerTrigger: /quick lookup or known small edit/i,
    classification: 'small',
    phase: 'implement',
  },
  {
    id: 'read-explorer-discovery',
    expectedOwner: 'explorer',
    forbiddenOwners: ['worker', 'oracle'],
    ownerTrigger: /read-heavy.*repository source.*flow.*ownership.*behavior/i,
  },
  {
    id: 'read-explorer-external',
    expectedOwner: 'explorer',
    forbiddenOwners: ['worker', 'oracle'],
    ownerTrigger: /assigned web or external research/i,
  },
  {
    id: 'read-oracle-verification',
    expectedOwner: 'oracle',
    forbiddenOwners: ['orchestrator', 'worker'],
    ownerTrigger: /gates, persistent bugs, architecture\/security risks/i,
    classification: 'substantial',
    phase: 'verify',
  },
];

const ROUTING_FIXTURE = JSON.parse(
  readFileSync(
    new URL('../../../docs/agent/routing-cases.json', import.meta.url),
    'utf8',
  ),
) as {
  cases: Array<{
    id: string;
    task: string;
    classification?: SddClassification;
    phase?: SddPhaseId;
    expected_owner?: AgentRoleName;
    forbidden_owners?: AgentRoleName[];
    ownership_rationale?: string;
    decision?: {
      kind: 'role-selection' | 'direct-retention' | 'task-shaping';
      expected: string;
      ready?: string[];
      blocked?: string[];
    };
    notes?: string;
  }>;
};

type RenderedSurface = {
  harness: HarnessId;
  root: string;
};

function renderRoutingSurfaces(): RenderedSurface[] {
  const openCode = renderOpenCodeAgentConfigs();
  return [
    { harness: 'opencode', root: String(openCode.orchestrator?.prompt ?? '') },
    { harness: 'codex', root: renderCodexRootInstructions() },
    { harness: 'claude', root: renderClaudeCodeRootInstructions() },
    { harness: 'pi', root: renderPiRootInstructions() },
  ];
}

describe('canonical agent routing', () => {
  test.each(
    ROUTING_CASES,
  )('$id selects one exact owner from semantic decisions rather than classification or name presence', (routingCase) => {
    const documentedCase = ROUTING_FIXTURE.cases.find(
      ({ id }) => id === routingCase.id,
    );
    const contract = getAgentPackContract();
    const candidates = contract.roles.filter((role) =>
      routingCase.ownerTrigger.test(role.useWhen.join(' ')),
    );
    const specialistDecision =
      contract.orchestrationPolicy.specialistDirectory.find(
        ({ role }) => role === routingCase.expectedOwner,
      );

    expect(documentedCase).toMatchObject({
      ...(routingCase.classification
        ? { classification: routingCase.classification }
        : {}),
      ...(routingCase.phase ? { phase: routingCase.phase } : {}),
      expected_owner: routingCase.expectedOwner,
      forbidden_owners: routingCase.forbiddenOwners,
      decision: {
        kind:
          routingCase.expectedOwner === 'orchestrator'
            ? 'direct-retention'
            : 'role-selection',
        expected: routingCase.expectedOwner,
      },
    });
    expect(candidates.map(({ name }) => name)).toEqual([
      routingCase.expectedOwner,
    ]);
    for (const forbidden of routingCase.forbiddenOwners) {
      expect(candidates.map(({ name }) => name)).not.toContain(forbidden);
      expect(getAgentRole(forbidden).doNotUseWhen.length).toBeGreaterThan(0);
    }

    if (routingCase.expectedOwner !== 'orchestrator') {
      expect(specialistDecision?.selectWhen).toBeTruthy();
      expect(specialistDecision?.rejectWhen).toBeTruthy();
    }
    expect(documentedCase?.task.length).toBeGreaterThan(30);

    for (const surface of renderRoutingSurfaces()) {
      expect(
        surface.root,
        `${routingCase.id}:${surface.harness}:root`,
      ).toContain('<implementation-ownership>');
      expect(
        surface.root,
        `${routingCase.id}:${surface.harness}:workflow-owner`,
      ).toMatch(
        /root works directly by default on small, sequential or coupled work, in any phase/i,
      );
      const withDesigner =
        surface.harness === 'opencode' || surface.harness === 'pi';
      if (!withDesigner) expect(surface.root).not.toMatch(/designer/i);
      if (routingCase.expectedOwner === 'designer') {
        if (withDesigner)
          expect(surface.root).toMatch(
            /(?:thoth-designer|agent:"designer"): Visual or creative result: UI\/UX, motion, game feel, sprites, 3D scenes\/assets/,
          );
        else
          expect(surface.root).toMatch(
            /worker.*bounded design, visual quality, logic, implementation and tests/i,
          );
      } else if (routingCase.expectedOwner === 'worker' && withDesigner) {
        expect(surface.root).toMatch(
          /worker.*logic or correctness.*authoritative UI rules/i,
        );
      } else if (specialistDecision) {
        expect(surface.root).toContain(specialistDecision.selectWhen);
        if (specialistDecision.role !== 'explorer' || !withDesigner)
          expect(surface.root).toContain(
            `Not: ${specialistDecision.rejectWhen}`,
          );
      }
      expect(surface.root).not.toMatch(/Direct micro-action/i);
      expect(surface.root).not.toMatch(/Artifact-backed implement follows/i);
      if (routingCase.expectedOwner === 'oracle') {
        expect(
          surface.root,
          `${routingCase.id}:${surface.harness}:root`,
        ).toContain('First judgment of each gate: fresh independent Oracle.');
        expect(
          surface.root,
          `${routingCase.id}:${surface.harness}:root`,
        ).toMatch(/Mandatory final verification:.*No self-approval;/i);
      }

      expect(surface.root).toContain(
        'Dependent work awaits accepted fresh upstream results',
      );
      expect(surface.root).toMatch(
        /launch ready independent assignments together in one message/i,
      );
    }
  });

  test.each([
    {
      id: 'drag-bounds-mixed',
      expected: 'one-owner-for-cohesive-work',
      ready: [
        'designer: on-screen clamp using the existing allowed-range rule',
      ],
      blocked: ['forced split for a small existing rule'],
      guidance:
        /keep cohesive work with one owner|one owner by what decides success/i,
    },
    {
      id: 'sprite-and-movement-independent',
      expected: 'split-at-agreed-interface',
      ready: [
        'designer: sizeable sprite and animation set',
        'worker: independent sizeable movement mechanic',
      ],
      blocked: ['overlapping writes or no agreed interface'],
      guidance: /parallel writers need agreed interfaces and disjoint edits/i,
    },
    {
      id: 'payment-gateway',
      expected: 'root-integrates-parts',
      ready: ['worker: provider adapter', 'worker: checkout status view'],
      blocked: ['one worker builds the gateway', 'premature integration'],
      guidance:
        /root integrates the feature.*each (?:worker one testable part, never a whole feature|writer: one testable part)/i,
    },
    {
      id: 'graph-true-dependency',
      expected: 'blocked-dependency',
      ready: ['produce-contract'],
      blocked: ['update-consumer'],
      guidance: /dependent work awaits accepted fresh upstream results/i,
    },
    {
      id: 'graph-overlapping-writes',
      expected: 'single-writer',
      ready: ['combined-prompt-change'],
      blocked: ['second-overlapping-writer'],
      guidance: /one writer per surface/i,
    },
    {
      id: 'explorer-hard-no-write-isolation',
      expected: 'report-isolation-gap',
      ready: [
        'root: research directly or report the missing technical isolation',
      ],
      blocked: [
        'Codex built-in explorer or Worker offered as a read-only sandbox',
      ],
      guidance: /hard no-write needs it cannot enforce/i,
    },
    {
      id: 'login-hang-unknown-cause',
      expected: 'locate-cause-before-writer',
      ready: ['root or explorer: locate cause'],
      blocked: [
        'implementation until the cause is located',
        'routing by visible symptom alone',
      ],
      guidance:
        /find unknown causes first\. (?:worker: bounded outcomes with relevant skills and|writers: relevant skills,) authorized writes/i,
    },
  ])('$id follows task-shaping prerequisites in every harness', ({
    id,
    expected,
    ready,
    blocked,
    guidance,
  }) => {
    expect(
      ROUTING_FIXTURE.cases.find((fixture) => fixture.id === id)?.decision,
    ).toEqual({ kind: 'task-shaping', expected, ready, blocked });
    for (const { harness, root } of renderRoutingSurfaces()) {
      expect(root, harness).toMatch(guidance);
    }
  });

  test.each([
    'direct-root-literal-label',
    'direct-root-two-labels',
    'direct-root-config-default',
    'direct-trace-one-dependency',
  ])('%s retains cheap work at root without a literal-edit budget', (id) => {
    const fixture = ROUTING_FIXTURE.cases.find(
      (scenario) => scenario.id === id,
    );
    expect(fixture).toMatchObject({
      expected_owner: 'orchestrator',
      decision: { kind: 'direct-retention', expected: 'orchestrator' },
    });
    for (const { harness, root } of renderRoutingSurfaces()) {
      expect(root, harness).toMatch(/root works directly by default/i);
    }
  });

  test('only assigns documented phase-specific owners to phases in the classified workflow', () => {
    for (const { id, classification, phase } of ROUTING_FIXTURE.cases) {
      if (classification && phase) {
        expect(getSddRequiredPhaseOrder({ classification }), id).toContain(
          phase,
        );
      }
    }
  });

  test('does not route planning authorship to implementation specialists', () => {
    for (const surface of renderRoutingSurfaces()) {
      expect(surface.root).toMatch(
        /root alone writes(?: and |\/)validates records/i,
      );
      expect(surface.root).toMatch(
        /planning specialists.*in-scope context only/i,
      );
    }
  });

  test('provides at least fifteen structured behavioral decisions with underused-role depth', () => {
    const behavioral = ROUTING_FIXTURE.cases.filter(({ decision }) => decision);
    const ownerCount = (owner: AgentRoleName) =>
      behavioral.filter(({ expected_owner }) => expected_owner === owner)
        .length;

    expect(behavioral.length).toBeGreaterThanOrEqual(15);
    expect(
      behavioral.filter(
        ({ id, expected_owner }) =>
          expected_owner === 'explorer' && /external|version-policy/.test(id),
      ),
    ).toHaveLength(2);
    expect(ownerCount('worker')).toBeGreaterThanOrEqual(2);
    expect(
      behavioral
        .filter(({ decision }) => decision?.kind === 'task-shaping')
        .map(({ decision }) => decision?.expected),
    ).toEqual(
      expect.arrayContaining([
        'continuous-ready-dispatch',
        'blocked-dependency',
        'single-writer',
        'native-capacity',
        'remain-nonterminal',
        'sequential-fallback',
      ]),
    );
    for (const fixture of behavioral.filter(
      ({ decision }) => decision?.kind === 'task-shaping',
    )) {
      expect(fixture.decision?.ready).toBeDefined();
      expect(fixture.decision?.blocked).toBeDefined();
    }
  });

  test('consumes documented classification-independent owner cross-product evidence', () => {
    const documentedIds = ROUTING_FIXTURE.cases
      .filter(({ expected_owner }) => expected_owner)
      .map(({ id }) => id);

    expect(documentedIds).toEqual(
      expect.arrayContaining(ROUTING_CASES.map(({ id }) => id)),
    );
    expect(ROUTING_CASES).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'writer-designer-ui',
          classification: 'small',
          expectedOwner: 'designer',
        }),
        expect.objectContaining({
          classification: 'substantial',
          expectedOwner: 'worker',
        }),
        expect.objectContaining({
          classification: 'small',
          expectedOwner: 'orchestrator',
        }),
        expect.objectContaining({
          classification: 'small',
          expectedOwner: 'worker',
        }),
        expect.objectContaining({
          id: 'read-explorer-external',
          expectedOwner: 'explorer',
        }),
        expect.objectContaining({
          classification: 'substantial',
          expectedOwner: 'oracle',
        }),
      ]),
    );
    const notes = ROUTING_FIXTURE.cases
      .map(({ notes }) => notes ?? '')
      .join('\n');
    expect(notes).not.toMatch(
      /specialist-default|Explorer before any root|literal-edit exception/i,
    );
  });

  test.each([
    {
      name: 'explorer',
      use: /external research.*read-heavy discovery/i,
      nonUse: /not for implementation, edits or quick local lookups/i,
      escalate: /contradictory or insufficient evidence/i,
    },
    {
      name: 'designer',
      use: /visual or creative quality decides success/i,
      nonUse: /logic or correctness decides success/i,
      escalate: /return product or architecture choices.*root/i,
    },
    {
      name: 'worker',
      use: /visual quality.*engineering/i,
      nonUse: /not for read-only discovery.*independent review/i,
      escalate: /return product or architecture choices.*root/i,
    },
  ] as const)('$name publishes positive, negative and escalation triggers', ({
    name,
    use,
    nonUse,
    escalate,
  }) => {
    const description = renderAgentRoutingDescription(getAgentRole(name));
    expect.soft(description).toMatch(use);
    expect.soft(description).toMatch(nonUse);
    expect.soft(description).toMatch(escalate);
    expect(description).toMatch(/Use when:/);
    expect(description).toMatch(/Do not use when:/);
  });

  test('keeps direct and delegated implementation eligible regardless of workflow', () => {
    const root = getAgentRole('orchestrator');
    expect(root.useWhen.join(' ')).toMatch(/quick lookup or known small edit/i);
    const policy = getAgentPackContract().orchestrationPolicy;
    expect(policy.implementationOwnership.eligibleOwners).toEqual([
      'orchestrator',
      'designer',
      'worker',
    ]);
    expect(policy.implementationOwnership.workflowIndependent).toBe(true);
  });

  test.each([
    'explorer',
    'oracle',
  ] as const)('%s rejects mutation and names escalation', (name) => {
    const role = getAgentRole(name);
    expect(role.doNotUseWhen.join(' ')).toMatch(/implement|mutat|edit/i);
    expect(role.escalateWhen.length).toBeGreaterThan(0);
    expect(role.canMutateWorkspace).toBe(false);
  });

  test('preserves one-writer ownership and compact child results', () => {
    expect(getAgentPackContract().orchestrationPolicy.singleWriter).toBe(true);
    for (const role of ['designer', 'oracle', 'worker'] as const) {
      const description = renderAgentRoutingDescription(getAgentRole(role));
      if (role === 'oracle') {
        expect(description).toContain(
          'conclusion, evidence, verification?, risks?, openQuestions?, nextAction?',
        );
        expect(description).toContain(
          'Only plan-review/final-verification uses a thoth-result gate envelope',
        );
        expect(description).toContain('diagnosis/advice cannot approve');
      } else {
        expect(description).toContain(
          'conclusion, changedFiles?, verification?, evidence?, risks?, openQuestions?, nextAction?',
        );
        expect(description).not.toContain('thoth-result');
      }
    }
  });

  test('keeps rendered product routing free of obsolete ownership rules', () => {
    // Positive ownership, discovery and dispatch contracts are covered by
    // agent-pack.test.ts and agents/prompt-rendering.test.ts, not repo docs.
    for (const { harness, root } of renderRoutingSurfaces()) {
      expect(root, harness).not.toMatch(/Direct alone permits/i);
      expect(root, harness).not.toMatch(
        /artifact-backed implementation always selects/i,
      );
      expect(root, harness).not.toMatch(
        /all work goes through (?:the )?worker/i,
      );
      expect(root, harness).not.toMatch(/delegate only for net\s+gain/i);
      expect(root, harness).not.toMatch(/prefer root continuity/i);
      expect(root, harness).not.toMatch(/another search or dependency ends/i);
    }
  });

  test('repository instructions do not restate product policy', () => {
    const instructions = readFileSync(
      new URL('../../../AGENTS.md', import.meta.url),
      'utf8',
    );
    const productPolicyMarkers = [
      'Review plan with Oracle (Recommended)',
      'DEFAULT_REVIEW_AFTER_3',
      'answerless',
      'two fragments',
      'no global wave barrier',
      'Preserve operator-selected model and effort',
      'Children never delegate',
      'Subagent return contract',
      'Omit autoResolutionMs',
    ];

    expect(
      productPolicyMarkers.filter((marker) => instructions.includes(marker)),
      'AGENTS.md must point to product policy owners, not duplicate their rules',
    ).toEqual([]);
  });
});

describe('read-only explorer availability', () => {
  test('ships thoth-explorer only on Pi and names native explorers elsewhere', () => {
    const [openCode, codex, claude, pi] = renderRoutingSurfaces();
    expect(pi.root).toContain('- thoth-explorer: ');
    expect(openCode.root).toMatch(/native `explore` subagent/);
    expect(claude.root).toMatch(/native `Explore` agent/);
    // Codex may list a user-created thoth-explorer custom agent; Thoth ships none.
    expect(codex.root).toMatch(
      /listed `thoth-explorer`\/`explorer`, else read-only default child \(inherits write access\)/,
    );
    expect(claude.root).toContain(
      '`subagent_type` `Explore` for read-only discovery, else the namespaced Worker/Oracle role above',
    );
    for (const { root } of [openCode, codex, claude, pi]) {
      expect(root).not.toMatch(
        /specify read-only research|read-only research or authorized writes/i,
      );
    }
    for (const { root } of [openCode, claude]) {
      expect(root).not.toContain('thoth-explorer');
      expect(root).not.toMatch(/thoth-agents:explorer/);
    }
    // Codex names thoth-explorer only as an optional listed custom agent.
    expect(codex.root.match(/thoth-explorer/g)).toHaveLength(1);
    expect(codex.root).not.toMatch(/thoth-agents:explorer/);
    expect(getAgentRole('explorer')).toMatchObject({
      mode: 'read-only',
      canMutateWorkspace: false,
      shippedHarnesses: ['pi'],
    });
  });
});
