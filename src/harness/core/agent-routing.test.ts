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
    forbiddenOwners: ['worker', 'explorer'],
    ownerTrigger: /retain reviewed commits/i,
    classification: 'small',
    phase: 'implement',
  },
  {
    id: 'direct-root-explicit-request',
    expectedOwner: 'orchestrator',
    forbiddenOwners: ['worker', 'explorer', 'oracle'],
    ownerTrigger: /honor explicit direct-work or no-delegation instructions/i,
  },
  {
    id: 'writer-designer-ui',
    expectedOwner: 'designer',
    forbiddenOwners: ['orchestrator', 'worker'],
    ownerTrigger:
      /user-facing.*UI\/UX.*motion.*layout.*assets.*copy.*narrative/i,
    classification: 'small',
    phase: 'implement',
  },
  {
    id: 'writer-worker-correctness',
    expectedOwner: 'worker',
    forbiddenOwners: ['orchestrator', 'designer'],
    ownerTrigger: /engineering.*correctness-critical/i,
    classification: 'substantial',
    phase: 'implement',
  },
  {
    id: 'writer-worker-known',
    expectedOwner: 'worker',
    forbiddenOwners: ['orchestrator', 'designer'],
    ownerTrigger: /known bounded engineering of any size/i,
    classification: 'small',
    phase: 'implement',
  },
  {
    id: 'drag-ordering-feel',
    expectedOwner: 'designer',
    forbiddenOwners: ['worker'],
    ownerTrigger: /drag ordering.*feel/i,
  },
  {
    id: 'drag-bounds-on-screen',
    expectedOwner: 'designer',
    forbiddenOwners: ['worker'],
    ownerTrigger: /on-screen clamping/i,
  },
  {
    id: 'drag-bounds-authoritative',
    expectedOwner: 'worker',
    forbiddenOwners: ['designer'],
    ownerTrigger: /even in UI code.*authoritative.*allowed ranges/i,
  },
  {
    id: 'game-feel',
    expectedOwner: 'designer',
    forbiddenOwners: ['worker'],
    ownerTrigger: /game feel/i,
  },
  {
    id: 'tui-layout',
    expectedOwner: 'designer',
    forbiddenOwners: ['worker'],
    ownerTrigger: /TUI\/CLI.*layouts/i,
  },
  {
    id: 'direct-root-known',
    expectedOwner: 'orchestrator',
    forbiddenOwners: ['designer', 'worker'],
    ownerTrigger:
      /known source.*bounded question.*minimal authorized low-risk edit.*source, scope, and verification are known/i,
    classification: 'small',
    phase: 'implement',
  },
  {
    id: 'read-explorer-discovery',
    expectedOwner: 'explorer',
    forbiddenOwners: ['orchestrator', 'designer', 'worker'],
    ownerTrigger: /uncertain repository source.*flow.*ownership.*behavior/i,
  },
  {
    id: 'read-explorer-external',
    expectedOwner: 'explorer',
    forbiddenOwners: ['orchestrator', 'worker'],
    ownerTrigger: /current or unfamiliar external facts/i,
  },
  {
    id: 'read-oracle-verification',
    expectedOwner: 'oracle',
    forbiddenOwners: ['orchestrator', 'designer', 'worker'],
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
      expect(specialistDecision).toEqual({
        role: routingCase.expectedOwner,
        selectWhen: getAgentRole(routingCase.expectedOwner).useWhen.join(' '),
        rejectWhen: getAgentRole(routingCase.expectedOwner).doNotUseWhen.join(
          ' ',
        ),
      });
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
      ).toMatch(/specialists execute by default.*you direct\/decide\/accept/is);
      if (specialistDecision) {
        expect(surface.root).toContain(specialistDecision.selectWhen);
      }
      expect(surface.root).not.toMatch(/Direct micro-action/i);
      expect(surface.root).not.toMatch(/Artifact-backed implement follows/i);
      if (routingCase.expectedOwner === 'oracle') {
        expect(
          surface.root,
          `${routingCase.id}:${surface.harness}:root`,
        ).toContain(
          'The first judgment of each gate uses a fresh independent Oracle.',
        );
        expect(
          surface.root,
          `${routingCase.id}:${surface.harness}:root`,
        ).toMatch(/Mandatory final verification:.*No self-approval;/i);
      }

      expect(surface.root).toContain('Block a unit until every concrete');
      expect(surface.root).toContain(
        'Dispatch every admitted conflict-free ready unit',
      );
    }
  });

  test.each([
    {
      id: 'drag-bounds-mixed',
      expected: 'split-at-agreed-interface',
      ready: [
        'designer: on-screen clamp',
        'worker: authoritative allowed-range rule',
      ],
      blocked: ['one owner for both behaviors'],
      guidance: /split mixed presentation\/engineering at an agreed interface/i,
    },
    {
      id: 'login-hang-unknown-cause',
      expected: 'explorer-before-writer',
      ready: ['explorer: locate cause'],
      blocked: [
        'worker until an engineering cause is located',
        'designer based on visible symptom alone',
      ],
      guidance: /unknown cause\/owner.*Explorer first.*then route by cause/i,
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
    [
      'direct-root-literal-label',
      'orchestrator',
      /user-supplied exact old→new only.*exactly one occurrence.*replace/i,
    ],
    [
      'delegate-second-literal',
      'delegate',
      /once per user request across items\/subtasks.*else delegate.*second search/i,
    ],
    [
      'delegate-literal-multiple-matches',
      'delegate',
      /exactly one occurrence.*else delegate/i,
    ],
    [
      'delegate-literal-missing-new-text',
      'delegate',
      /user-supplied exact old→new only.*else delegate/i,
    ],
  ] as const)('%s follows the literal-edit rule in every harness', (id, expected, guidance) => {
    const fixture = ROUTING_FIXTURE.cases.find(
      (scenario) => scenario.id === id,
    );
    expect(fixture?.decision).toMatchObject({
      kind: expected === 'orchestrator' ? 'direct-retention' : 'task-shaping',
      expected,
    });
    if (expected === 'orchestrator') {
      expect(fixture?.expected_owner).toBe('orchestrator');
    } else {
      expect(fixture?.expected_owner).toBeUndefined();
      expect(fixture?.forbidden_owners).toContain('orchestrator');
    }
    for (const { harness, root } of renderRoutingSurfaces()) {
      expect(root, harness).toMatch(guidance);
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
        /Root alone creates\/edits\/validates\/corrects substantial record/,
      );
      expect(surface.root).toMatch(
        /Planning specialists: context only within full role scope/,
      );
      expect(surface.root).toMatch(
        /never assign SDD creation\/modification\/correction/,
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
    expect(ownerCount('designer')).toBeGreaterThanOrEqual(2);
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
        expect.objectContaining({ expectedOwner: 'explorer' }),
        expect.objectContaining({
          classification: 'substantial',
          expectedOwner: 'oracle',
        }),
      ]),
    );
    const notes = ROUTING_FIXTURE.cases
      .map(({ notes }) => notes ?? '')
      .join('\n');
    expect(notes).not.toMatch(/fresh Oracle still verifies/i);
    expect(notes).not.toMatch(/Every final verification uses/i);
  });

  test.each([
    ['designer', /user-facing.*UI\/UX/i, /engineering.*authoritative rules/i],
    [
      'worker',
      /bounded engineering|multi-file|edge-case|high-risk/i,
      /presentation.*design judgment/i,
    ],
  ] as const)('%s exposes deterministic positive and negative writer routing', (name, use, nonUse) => {
    const role = getAgentRole(name);
    expect(role.useWhen.join(' ')).toMatch(use);
    expect(role.doNotUseWhen.join(' ')).toMatch(nonUse);
    expect(role.escalateWhen.length).toBeGreaterThan(0);
    expect(renderAgentRoutingDescription(role)).toMatch(/Use when:/);
    expect(renderAgentRoutingDescription(role)).toMatch(/Do not use when:/);
  });

  test('keeps the bounded root exception and specialist implementation eligibility workflow-independent', () => {
    const root = getAgentRole('orchestrator');
    expect(root.useWhen.join(' ')).toMatch(
      /known source.*bounded question.*minimal authorized low-risk edit/i,
    );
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
    for (const role of ['explorer'] as const) {
      const description = renderAgentRoutingDescription(getAgentRole(role));
      expect(description).toContain(
        'Return: compact markdown fields: conclusion, evidence, verification?, risks?, openQuestions?',
      );
      expect(description).not.toContain('nextAction');
    }
    for (const role of ['oracle', 'worker', 'designer'] as const) {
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
        /all work goes through (?:the )?designer/i,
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
