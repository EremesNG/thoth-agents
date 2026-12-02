import { describe, expect, test } from 'vitest';
import {
  AGENT_ROLE_NAMES,
  getAgentPackContract,
  getAgentRole,
  renderSpecialistResultContract,
} from './agent-pack';

describe('agent-pack contract', () => {
  test('treats record authorship as root coordination, not an execution exception', () => {
    const ownership =
      getAgentPackContract().orchestrationPolicy.implementationOwnership;
    expect(ownership.recordAuthorship).toMatch(
      /root alone creates\/edits\/validates\/corrects.*record/i,
    );
    expect(ownership.recordAuthorship).toMatch(
      /outside specialist-default execution\/direct-work allowances\/consultation budget/i,
    );
    expect(ownership.recordAuthorship).toMatch(
      /no source discovery\/substantive implementation license/i,
    );
  });

  test('exposes the five-role adaptive roster', () => {
    expect(getAgentPackContract().roles.map(({ name }) => name)).toEqual([
      'orchestrator',
      'explorer',
      'oracle',
      'designer',
      'worker',
    ]);
    expect(AGENT_ROLE_NAMES).toHaveLength(5);
  });

  test('models every specialist dispatch as a native task', () => {
    for (const role of AGENT_ROLE_NAMES.filter(
      (name) => name !== 'orchestrator',
    )) {
      expect(getAgentRole(role).dispatch).toBe('task');
    }
    expect(getAgentRole('orchestrator')).toMatchObject({
      mode: 'adaptive-root',
      dispatch: 'root-coordinator',
      canMutateWorkspace: true,
    });
    expect(JSON.stringify(getAgentPackContract())).not.toContain(
      'synchronous-task-only',
    );
  });

  test('defines specialist-default ownership and its bounded root exception', () => {
    const ownership =
      getAgentPackContract().orchestrationPolicy.implementationOwnership;
    expect(ownership).toMatchObject({
      eligibleOwners: ['orchestrator', 'designer', 'worker'],
      workflowIndependent: true,
      defaultImplementationOwner: 'specialist',
    });
    expect(ownership.rootResponsibilities.join(' ')).toMatch(
      /goal.*constraints.*decisions.*coordination.*acceptance.*synthesis/i,
    );
    expect(ownership.directException.join(' ')).toMatch(
      /minimal authorized low-risk edit.*known scope.*verification.*no discovery.*independent judgment/i,
    );
    expect(ownership.directConsultation.join(' ')).toMatch(
      /known source.*bounded question/i,
    );
    expect(ownership.directException.join(' ')).toMatch(
      /direct-work exceptions.*known low-risk mechanical work.*reviewed commits/i,
    );
    expect(ownership.directException.join(' ')).not.toMatch(
      /another search or dependency.*ends/i,
    );
    expect(ownership.userDirection).toMatch(
      /no-delegation instruction wins.*preserve operator-selected model\/effort/i,
    );
    expect(ownership.insufficientSignals.join(' ')).toMatch(
      /file count.*targeted search/i,
    );
  });

  test('allows only a request-wide, user-supplied literal replacement as a discovery exception', () => {
    const { directException, discovery } =
      getAgentPackContract().orchestrationPolicy.implementationOwnership;
    const literal = directException.join(' ').split('Literal edit: ')[1];
    expect(literal).toMatch(/^user-supplied exact old→new only/i);
    expect(literal).toMatch(/once per user request across items\/subtasks/i);
    expect(literal).toMatch(
      /one literal old-text search.*exactly one occurrence/i,
    );
    expect(literal).toMatch(
      /replace without logic\/behavior change.*focused verification, no follow-on discovery/i,
    );
    expect(literal).toMatch(
      /else delegate.*ambiguity.*caller\/test inspection.*second search/i,
    );
    expect(discovery.join(' ')).toMatch(
      /Explorer before root.*except literal edit/i,
    );
  });

  test('limits direct root consultation and stops chained discovery', () => {
    const consultation =
      getAgentPackContract().orchestrationPolicy.implementationOwnership.directConsultation.join(
        ' ',
      );

    expect(consultation).toMatch(/one known source, bounded question/i);
    expect(consultation).toMatch(
      /new path.*unlocated dependency.*exhausted allowance.*delegate missing evidence/i,
    );
    expect(consultation).toMatch(
      /two fragments.*~200 code lines max per user request/i,
    );
    expect(consultation).toMatch(/across tools\/files\/subtasks/i);
    expect(consultation).toMatch(
      /exclude instructions.*coordination artifacts.*source\/log dumps/i,
    );
    const ownership =
      getAgentPackContract().orchestrationPolicy.implementationOwnership;
    expect(ownership.delegationFailure.join(' ')).toMatch(
      /not runtime enforcement/i,
    );
    expect(ownership.evidenceHandling.join(' ')).toMatch(
      /independent verification stays mandatory/i,
    );
    const anotherConsultation =
      getAgentPackContract().orchestrationPolicy.implementationOwnership
        .directConsultation;
    expect(consultation).toBe(anotherConsultation.join(' '));
    expect(
      getAgentPackContract().orchestrationPolicy.implementationOwnership
        .directConsultation,
    ).not.toBe(anotherConsultation);
  });

  test('routes unlocated discovery before root tools without imposing an Explorer relay on known work', () => {
    const ownership =
      getAgentPackContract().orchestrationPolicy.implementationOwnership;
    expect(ownership.discovery.join(' ')).toMatch(
      /unlocated.*source.*flow.*responsibility.*Explorer.*before root.*read.*search.*shell\/git.*CodeGraph/i,
    );
    expect(ownership.discovery.join(' ')).toMatch(/unknown location/i);
    expect(ownership.writerRouting.join(' ')).toMatch(
      /known bounded work: direct dispatch/i,
    );
  });

  test('requires targeted support without duplicate discovery or unrestricted fallback', () => {
    const ownership =
      getAgentPackContract().orchestrationPolicy.implementationOwnership;
    expect(ownership.evidenceHandling.join(' ')).toMatch(
      /conclusions.*localized evidence.*uncertainty/i,
    );
    expect(ownership.evidenceHandling.join(' ')).toMatch(
      /next action only from Oracle\/Worker\/Designer/i,
    );
    expect(ownership.evidenceHandling.join(' ')).not.toMatch(
      /uncertainty, and next action instead/i,
    );
    expect(ownership.evidenceHandling.join(' ')).toMatch(
      /never repeat delegated discovery/i,
    );
    expect(ownership.evidenceHandling.join(' ')).toMatch(
      /gaps.*targeted request/i,
    );
    expect(ownership.delegationFailure.join(' ')).toMatch(
      /truthful.*no unrestricted root/i,
    );
  });

  test('defines continuous dependency-ready native dispatch', () => {
    const policy = getAgentPackContract().orchestrationPolicy.taskShaping;
    expect(policy.steps).toEqual([
      'bound-units',
      'map-output-dependencies',
      'assign-ownership',
      'select-specialists',
      'admit-ready-units',
      'dispatch-to-native-capacity',
      'wait-for-native-terminal-event',
      'accept-results',
      'refill-capacity',
    ]);
    expect(policy.decisions.dependency).toMatch(/root-accepted.*fresh/i);
    expect(policy.decisions.readyDispatch).toMatch(/before waiting/i);
    expect(policy.decisions.refill).toMatch(/before another wait/i);
    expect(policy.decisions.terminalEvidence).toMatch(/timeout.*nonterminal/i);
    expect(policy.nativeAuthority).toBe(true);
  });

  test('shapes independently acceptable outcomes across every work stage', () => {
    const decisions =
      getAgentPackContract().orchestrationPolicy.taskShaping.decisions;

    expect(decisions.unitOutcome).toMatch(
      /exploration.*research.*planning.*implementation.*verification/i,
    );
    expect(decisions.unitEnvelope).toMatch(
      /accepted upstream inputs.*result produced.*owned writes.*interfaces.*shared resources.*focused checks.*pass evidence.*native return milestone.*stop condition/i,
    );
    expect(decisions.phaseSplitting).toMatch(
      /split.*separately acceptable outcomes.*before dispatch.*cohesive tiny edits together/i,
    );
    expect(decisions.independentDiscovery).toMatch(
      /precise independent Explorer questions.*parallel.*native capacity.*duplicate reads.*dependent questions.*root-accepted.*fresh/i,
    );
    expect(decisions.scopeGrowth).toMatch(
      /missing context.*interfaces.*ownership conflicts.*material scope growth.*bounded progress.*root reassessment.*before expansion/i,
    );
  });

  test('routes creative work to Designer and bounded engineering to Worker', () => {
    const worker = getAgentRole('worker');
    const contract = JSON.stringify(worker);
    expect(contract).not.toContain('regardless of complexity');
    expect(worker.useWhen.join(' ')).toContain(
      'Known bounded engineering of any size',
    );
    expect(worker.responsibility).toMatch(
      /multi-file.*edge-case-heavy.*migration.*concurrency.*shared-contract.*high-risk/i,
    );
    expect(contract).not.toContain('narrow known low-risk edits');
    expect(contract).not.toContain('bulk mechanical changes');
    expect(contract).toContain(
      'business logic, backend, systems, mechanic scripts, calculations, AI',
    );
    expect(worker.doNotUseWhen.join(' ')).toMatch(
      /presentation.*design judgment/i,
    );
    expect(worker.escalateWhen.join(' ')).toMatch(
      /return presentation or design judgment to root for Designer/i,
    );
    const designer = getAgentRole('designer');
    expect(designer.scope).toMatch(/presentation.*implementation/i);
    expect(designer.doNotUseWhen.join(' ')).toMatch(
      /engineering.*authoritative rules/i,
    );
    expect(designer.escalateWhen.join(' ')).toMatch(
      /return.*engineering.*to root/i,
    );
    expect(designer.toolGovernance.join(' ')).toContain(
      'visual and creative QA',
    );
    expect(getAgentPackContract().verificationProtocol.join(' ')).toContain(
      'Visual and creative output',
    );
  });

  test('keeps one writer and read-only judgment boundaries', () => {
    expect(getAgentPackContract().orchestrationPolicy.singleWriter).toBe(true);
    for (const name of ['explorer', 'oracle'] as const) {
      expect(getAgentRole(name)).toMatchObject({
        mode: 'read-only',
        canMutateWorkspace: false,
      });
    }
    for (const name of ['designer', 'worker'] as const) {
      expect(getAgentRole(name)).toMatchObject({
        mode: 'write-capable',
        canMutateWorkspace: true,
      });
    }
  });

  test('preserves fresh specialist and fresh Oracle lifecycle policy', () => {
    const rules = getAgentPackContract().orchestrationPolicy.rules.join('\n');
    expect(rules).toMatch(/fresh subagent.*work unit/i);
    expect(rules).toMatch(/same bounded assignment/i);
    expect(rules).toMatch(/fresh Oracle/i);
    expect(rules).toMatch(/completed agents are not a reusable role pool/i);
  });

  test('keeps runtime state out of declarative policy', () => {
    const serialized = JSON.stringify(
      getAgentPackContract().orchestrationPolicy,
    );
    for (const forbidden of [
      'jobBoard',
      'projection',
      'telemetry',
      'wakeLoop',
      'assignmentStatus',
      'terminalResults',
      'runtimeState',
    ])
      expect(serialized).not.toContain(forbidden);
  });

  test('defines evidence-only discovery returns and preserves judgment and writer handoffs', () => {
    const contract = getAgentPackContract().returnContract;
    for (const role of ['explorer'] as const) {
      expect(contract[role]).toEqual([
        'conclusion',
        'evidence',
        'verification?',
        'risks?',
        'openQuestions?',
      ]);
    }
    expect(contract.oracle).toEqual([
      'conclusion',
      'evidence',
      'verification?',
      'risks?',
      'openQuestions?',
      'nextAction?',
    ]);
    for (const role of ['designer', 'worker'] as const) {
      expect(contract[role]).toEqual([
        'conclusion',
        'changedFiles?',
        'verification?',
        'evidence?',
        'risks?',
        'openQuestions?',
        'nextAction?',
      ]);
    }
    const anotherContract = getAgentPackContract().returnContract;
    for (const role of AGENT_ROLE_NAMES) {
      expect(contract[role]).not.toBe(anotherContract[role]);
    }
  });
  test('keeps all role renderers loadable without non-gate envelope schemas', () => {
    for (const role of ['explorer', 'designer', 'worker'] as const) {
      expect(renderSpecialistResultContract(role)).toBe(
        `Markdown: ${getAgentPackContract().returnContract[role].join(', ')}. Omit empty ?; absent≠safe/none: not supplied. Note unknowns/unrun checks${role === 'worker' || role === 'designer' ? '. List changes by file. Give each check’s command or method (including visual/manual) and result; give reasons for skipped checks.' : ''}`,
      );
    }
    expect(renderSpecialistResultContract('oracle')).toContain(
      'plan-review: OKAY|REJECT',
    );
    expect(renderSpecialistResultContract('oracle')).toContain(
      'final-verification: PASS|FAIL|BLOCKED',
    );
    expect(renderSpecialistResultContract('oracle')).toContain(
      'Markdown; no approval:',
    );
  });
});
