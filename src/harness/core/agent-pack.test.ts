import { describe, expect, test } from 'vitest';
import {
  AGENT_ROLE_NAMES,
  getAgentPackContract,
  getAgentRole,
  renderSpecialistResultContract,
} from './agent-pack';

describe('agent-pack contract', () => {
  test('reserves planning record authorship for root', () => {
    const ownership =
      getAgentPackContract().orchestrationPolicy.implementationOwnership;
    expect(ownership.recordAuthorship).toMatch(
      /root alone writes and validates records/i,
    );
    expect(ownership.recordAuthorship).toMatch(
      /planning specialists supply context within role scope, not SDD edits/i,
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

  test('offers delegation without a default implementation owner', () => {
    const ownership =
      getAgentPackContract().orchestrationPolicy.implementationOwnership;
    expect(ownership).toMatchObject({
      eligibleOwners: ['orchestrator', 'designer', 'worker'],
      workflowIndependent: true,
      delegationPosture: 'offered',
    });
    expect(ownership).not.toHaveProperty('defaultImplementationOwner');
    expect(ownership.userDirection).toMatch(
      /honor explicit direct-work or no-delegation instructions.*preserve operator-selected model\/effort/i,
    );
    expect(ownership.insufficientSignals.join(' ')).toMatch(
      /file count.*targeted search/i,
    );
  });

  test('keeps delegation criteria independent in returned contracts', () => {
    const policy =
      getAgentPackContract().orchestrationPolicy.implementationOwnership;
    expect(policy.delegationCriteria).toHaveLength(4);
    policy.delegationCriteria.pop();
    expect(
      getAgentPackContract().orchestrationPolicy.implementationOwnership
        .delegationCriteria,
    ).toHaveLength(4);
  });

  test('reuses evidence and reports delegation failures', () => {
    const ownership =
      getAgentPackContract().orchestrationPolicy.implementationOwnership;
    expect(ownership.evidenceHandling.join(' ')).toMatch(
      /reuse anchored evidence.*ask for gaps/i,
    );
    expect(ownership.delegationFailure.join(' ')).toMatch(
      /report failed delegation/i,
    );
  });

  test('keeps parallel fan-out distinct from dependency readiness', () => {
    const { decisions } =
      getAgentPackContract().orchestrationPolicy.taskShaping;
    expect(decisions.dependency).toMatch(
      /accepted fresh upstream results for dependent work/i,
    );
    expect(decisions.readyDispatch).toMatch(
      /dispatch all independent ready units within native capacity before waiting/i,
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
