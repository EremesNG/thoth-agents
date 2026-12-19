import { describe, expect, test } from 'vitest';
import {
  canEnterSddPhase,
  classifySddChange,
  getSddFinalVerificationDecision,
  getSddPhase,
  getSddPhaseProtocol,
  getSddRequiredPhaseOrder,
  getSddWorkflowContract,
  SDD_PHASE_PROTOCOLS,
  SDD_UNDERSTANDING_PHASES,
  type SddPhaseId,
} from './sdd';

const settledUnderstanding = {
  completed: ['explore', 'resolve'] as const,
  resolution: 'not-needed' as const,
};
const classify = (
  overrides: Partial<Parameters<typeof classifySddChange>[0]> = {},
) =>
  classifySddChange({
    resumableFromRequestAndDiff: true,
    riskContained: true,
    hasNamedHighRisk: false,
    understanding: settledUnderstanding,
    ...overrides,
  });

const classified = ['explore', 'resolve', 'classify'] as const;
const small = { classification: 'small' } as const;
const substantial = { classification: 'substantial' } as const;

const phaseIds = [
  'explore',
  'resolve',
  'classify',
  'plan',
  'implement',
  'verify',
  'archive',
];

describe('proportional SDD classification', () => {
  test.each([
    [true, true, false, 'small'],
    [false, true, false, 'substantial'],
    [true, false, false, 'substantial'],
    [true, true, true, 'substantial'],
  ] as const)('classifies resumable=%s, contained=%s, named high risk=%s as %s', (resumableFromRequestAndDiff, riskContained, hasNamedHighRisk, expected) => {
    expect(
      classify({
        resumableFromRequestAndDiff,
        riskContained,
        hasNamedHighRisk,
      }),
    ).toMatchObject({
      classification: expected,
      planningRequired: expected === 'substantial',
      recordRequired: expected === 'substantial',
      independentVerificationRequired: !riskContained || hasNamedHighRisk,
    });
  });

  test.each([
    { completed: [] },
    { completed: ['explore'] },
    { completed: ['resolve', 'explore'] },
    { completed: ['explore', 'explore'] },
  ] as const)('requires ordered exploration and resolution; rejects $completed', ({
    completed,
  }) => {
    expect(() =>
      classify({ understanding: { completed, resolution: 'not-needed' } }),
    ).toThrow(/explore.*resolve.*in order/i);
  });

  test('an unresolved material decision blocks classification even after discovery', () => {
    expect(() =>
      classify({
        understanding: { ...settledUnderstanding, resolution: 'unresolved' },
      }),
    ).toThrow(/unresolved material decision/i);
    expect(
      classify({
        understanding: { ...settledUnderstanding, resolution: 'resolved' },
      }).classification,
    ).toBe('small');
  });

  test('reopens discovery and accepts only complete settled rounds', () => {
    const pair = settledUnderstanding.completed;
    const rounds = [...pair, ...pair, ...pair];
    expect(canEnterSddPhase({ completed: pair, target: 'explore' })).toBe(true);
    expect(
      canEnterSddPhase({ completed: [...pair, 'explore'], target: 'resolve' }),
    ).toBe(true);
    expect(canEnterSddPhase({ completed: rounds, target: 'classify' })).toBe(
      true,
    );
    expect(
      classify({ understanding: { completed: rounds, resolution: 'resolved' } })
        .classification,
    ).toBe('small');
    expect(() =>
      classify({
        understanding: { completed: rounds, resolution: 'unresolved' },
      }),
    ).toThrow(/unresolved/i);
    for (const completed of [
      [...pair, 'explore'],
      [...pair, 'resolve', 'explore'],
      [...pair, 'explore', 'explore'],
    ] as const) {
      expect(canEnterSddPhase({ completed, target: 'classify' })).toBe(false);
      expect(() =>
        classify({ understanding: { completed, resolution: 'resolved' } }),
      ).toThrow(/in order/i);
    }
    expect(
      canEnterSddPhase({
        classification: substantial,
        completed: [...rounds, 'classify', 'plan'],
        target: 'implement',
      }),
    ).toBe(true);
    expect(
      canEnterSddPhase({
        classification: small,
        completed: [...rounds, 'classify', 'explore', 'resolve'],
        target: 'implement',
      }),
    ).toBe(false);
  });

  test('requires explicit risk answers rather than treating missing answers as contained', () => {
    expect(() => classify({ hasNamedHighRisk: undefined })).toThrow(
      /explicit resume-test and risk answers/i,
    );
  });

  test('separates tracking from independent verification without weakening risk', () => {
    const tracked = classify({ resumableFromRequestAndDiff: false });
    expect(tracked.recordRequired).toBe(true);
    expect(getSddFinalVerificationDecision(tracked).owner).toBe('orchestrator');
    expect(
      getSddFinalVerificationDecision({ ...tracked, oracleSelected: true })
        .owner,
    ).toBe('oracle');
    for (const decision of [
      classify({ hasNamedHighRisk: true }),
      classify({ riskContained: false }),
    ])
      expect(getSddFinalVerificationDecision(decision).owner).toBe('oracle');
  });

  test('keeps proportional understanding lightweight', () => {
    expect(SDD_UNDERSTANDING_PHASES.map(({ id }) => id)).toEqual([
      'explore',
      'resolve',
    ]);
    for (const phase of SDD_UNDERSTANDING_PHASES) {
      expect(phase).toMatchObject({
        requiredForClassification: true,
        artifactRequired: false,
        agentRequired: false,
        interviewRequired: false,
      });
    }
  });
});

describe('phase and verification contract', () => {
  test('exposes exactly seven phases in order without checkpoints or review gates as phases', () => {
    expect(getSddWorkflowContract().phases.map(({ id }) => id)).toEqual(
      phaseIds,
    );
    expect(SDD_PHASE_PROTOCOLS.map(({ id }) => id)).toEqual(phaseIds);
    expect(getSddRequiredPhaseOrder(substantial)).toEqual(phaseIds);
    expect(getSddRequiredPhaseOrder(small)).toEqual([
      ...classified,
      'implement',
      'verify',
    ]);
  });

  test.each([
    'specify',
    'clarify',
    'checklist',
    'tasks',
    'plan-review',
    'converge',
    'ready',
  ])('does not accept %s as a phase alias', (oldPhase) => {
    expect(() => getSddPhase(oldPhase as SddPhaseId)).toThrow(/unknown/i);
    expect(() => getSddPhaseProtocol(oldPhase as SddPhaseId)).toThrow(
      /unknown/i,
    );
  });

  test('describes a flat active record and dated flat archive', () => {
    expect(getSddWorkflowContract()).toMatchObject({
      recordRoot: '.thoth/changes/',
      recordPath: '.thoth/changes/<id>.md',
      archivePath: '.thoth/changes/archive/YYYY-MM-DD-<id>.md',
    });
  });

  test('checks the phase prefix without needing a decision before classification', () => {
    expect(canEnterSddPhase({ completed: [], target: 'explore' })).toBe(true);
    expect(
      canEnterSddPhase({ completed: ['explore'], target: 'resolve' }),
    ).toBe(true);
    expect(
      canEnterSddPhase({
        completed: ['explore', 'resolve'],
        target: 'classify',
      }),
    ).toBe(true);
    expect(
      canEnterSddPhase({
        completed: ['resolve', 'explore'],
        target: 'classify',
      }),
    ).toBe(false);
    expect(canEnterSddPhase({ completed: classified, target: 'plan' })).toBe(
      false,
    );
  });

  test.each([
    [substantial, ['explore', 'resolve'], 'plan', false],
    [substantial, classified, 'plan', true],
    [small, classified, 'plan', false],
    [substantial, classified, 'implement', false],
    [small, classified, 'implement', true],
    [substantial, [...classified, 'plan'], 'implement', true],
    [substantial, [...classified, 'plan'], 'verify', false],
    [substantial, [...classified, 'plan', 'implement'], 'verify', true],
    [substantial, [...classified, 'plan', 'verify'], 'archive', false],
    [
      substantial,
      [...classified, 'plan', 'implement', 'verify'],
      'archive',
      true,
    ],
    [small, [...classified, 'implement', 'verify'], 'archive', false],
    [small, [...classified, 'implement', 'verify'], 'verify', false],
  ] as const)('with %j and %j, entry to %s is %s', (classification, completed, target, canEnter) => {
    expect(canEnterSddPhase({ classification, completed, target })).toBe(
      canEnter,
    );
  });

  test.each([
    [small, false, 'orchestrator'],
    [substantial, false, 'oracle'],
    [small, true, 'oracle'],
  ] as const)('selects final verification owner for %j with optional Oracle=%s', (classification, oracleSelected, owner) => {
    expect(
      getSddFinalVerificationDecision({ ...classification, oracleSelected }),
    ).toEqual({
      verificationRequired: true,
      independent: owner === 'oracle',
      owner,
    });
  });
});
