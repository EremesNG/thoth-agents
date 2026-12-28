import { describe, expect, test } from 'vitest';
import {
  AGENT_ROLE_NAMES,
  getAgentPackContract,
  getAgentRole,
  getShippedAgentRoles,
  renderSpecialistResultContract,
} from './agent-pack';

describe('agent-pack contract', () => {
  test('reserves planning record authorship for root', () => {
    const ownership =
      getAgentPackContract().orchestrationPolicy.implementationOwnership;
    expect(ownership.recordAuthorship).toMatch(
      /root alone writes(?: and |\/)validates records/i,
    );
    expect(ownership.recordAuthorship).toMatch(
      /planning specialists.*in-scope context only/i,
    );
  });

  test('exposes shared and harness-specific roles', () => {
    expect(getAgentPackContract().roles.map(({ name }) => name)).toEqual([
      'orchestrator',
      'explorer',
      'designer',
      'oracle',
      'worker',
    ]);
    expect(AGENT_ROLE_NAMES).toHaveLength(5);
    expect(getAgentRole('worker').scope).toMatch(
      /design.*implementation.*test/i,
    );
    expect(getAgentRole('worker').scope).not.toMatch(/research/i);
    expect(getAgentRole('explorer')).toMatchObject({
      mode: 'read-only',
      canMutateWorkspace: false,
      shippedHarnesses: ['pi'],
    });
    expect(getAgentRole('designer')).toMatchObject({
      mode: 'write-capable',
      canMutateWorkspace: true,
      shippedHarnesses: ['opencode', 'pi'],
    });
    for (const harness of ['codex', 'claude'] as const)
      expect(getShippedAgentRoles(harness).map(({ name }) => name)).toEqual([
        'orchestrator',
        'oracle',
        'worker',
      ]);
    expect(getShippedAgentRoles('pi').map(({ name }) => name)).toContain(
      'explorer',
    );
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

  test('offers delegation without a fixed default implementation role', () => {
    const ownership =
      getAgentPackContract().orchestrationPolicy.implementationOwnership;
    expect(ownership).toMatchObject({
      eligibleOwners: ['orchestrator', 'designer', 'worker'],
      workflowIndependent: true,
      delegationPosture: 'offered',
    });
    expect(ownership).not.toHaveProperty('defaultImplementationOwner');
    expect(ownership.userDirection).toMatch(
      /explicit user delegation or direct-work\/no-delegation direction wins.*keep operator-selected model\/effort/i,
    );
    expect(ownership.insufficientSignals.join(' ')).toMatch(
      /file count.*targeted search/i,
    );
  });

  test('keeps delegation criteria independent in returned contracts', () => {
    const policy =
      getAgentPackContract().orchestrationPolicy.implementationOwnership;
    expect(policy.delegationCriteria).toHaveLength(2);
    policy.delegationCriteria.pop();
    expect(
      getAgentPackContract().orchestrationPolicy.implementationOwnership
        .delegationCriteria,
    ).toHaveLength(2);
  });

  test('reuses evidence and reports delegation failures', () => {
    const ownership =
      getAgentPackContract().orchestrationPolicy.implementationOwnership;
    expect(ownership.evidenceHandling.join(' ')).toMatch(
      /never repeat a delegated search: spot-check once, ask for gaps/i,
    );
    expect(ownership.delegationFailure.join(' ')).toMatch(
      /report failed delegation/i,
    );
  });

  test('keeps parallel fan-out distinct from dependency readiness', () => {
    const { decisions } =
      getAgentPackContract().orchestrationPolicy.taskShaping;
    expect(decisions.dependency).toMatch(
      /dependent work awaits accepted fresh upstream results/i,
    );
    expect(decisions.readyDispatch).toMatch(
      /launch ready independent assignments in one message/i,
    );
  });

  test('preserves Worker engineering depth and visual QA', () => {
    const worker = getAgentRole('worker');
    const contract = JSON.stringify(worker);
    expect(contract).not.toContain('regardless of complexity');
    expect(worker.useWhen.join(' ')).toContain(
      'Engineering for one testable part',
    );
    expect(contract).toMatch(
      /multi-file.*edge-case-heavy.*migration.*concurrency.*shared-contract.*high-risk/i,
    );
    expect(contract).not.toContain('narrow known low-risk edits');
    expect(contract).not.toContain('bulk mechanical changes');
    expect(contract).toContain(
      'business logic, backend, systems, mechanic scripts, calculations, AI',
    );
    expect(worker.toolGovernance.join(' ')).toContain(
      'visual quality and creative verification',
    );
    expect(getAgentPackContract().verificationProtocol.join(' ')).toContain(
      'Visual and creative output',
    );
  });

  test('keeps one writer and read-only judgment boundaries', () => {
    expect(getAgentPackContract().orchestrationPolicy.singleWriter).toBe(true);
    expect(getAgentRole('oracle')).toMatchObject({
      mode: 'read-only',
      canMutateWorkspace: false,
    });
    expect(getAgentRole('worker')).toMatchObject({
      mode: 'write-capable',
      canMutateWorkspace: true,
    });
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

  test('preserves judgment and writer handoffs', () => {
    const contract = getAgentPackContract().returnContract;
    expect(contract.oracle).toEqual([
      'conclusion',
      'evidence',
      'verification?',
      'risks?',
      'openQuestions?',
      'nextAction?',
    ]);
    expect(contract.worker).toEqual([
      'conclusion',
      'changedFiles?',
      'verification?',
      'evidence?',
      'risks?',
      'openQuestions?',
      'nextAction?',
    ]);
    const anotherContract = getAgentPackContract().returnContract;
    for (const role of AGENT_ROLE_NAMES) {
      expect(contract[role]).not.toBe(anotherContract[role]);
    }
  });
  test('keeps all role renderers loadable without non-gate envelope schemas', () => {
    expect(renderSpecialistResultContract('worker')).toBe(
      `Markdown: ${getAgentPackContract().returnContract.worker.join(', ')}. Omit empty ?; absent≠safe/none: not supplied. Note unknowns/unrun checks. List changes by file. Give each check’s command or method (including visual/manual) and result; give reasons for skipped checks.`,
    );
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
