import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { renderClaudeCodeRootInstructions } from '../src/harness/adapters/claude-code';
import {
  codexAdapter,
  renderCodexRootInstructions,
} from '../src/harness/adapters/codex';
import { renderOpenCodeAgentConfigs } from '../src/harness/adapters/opencode';
import { renderPiRootInstructions } from '../src/harness/adapters/pi';
import {
  getAgentRole,
  ORCHESTRATION_POLICY,
  VERIFICATION_PROTOCOL,
} from '../src/harness/core/agent-pack';
import {
  getRoleMemoryGovernance,
  renderMemoryGovernanceInstructions,
} from '../src/harness/core/memory-governance';
import {
  classifySddChange,
  getSddFinalVerificationDecision,
  getSddWorkflowContract,
  SDD_PHASE_PROTOCOLS,
} from '../src/harness/core/sdd';
import { contractCaseFileSchema, sddPhaseSchema } from './contracts-schema';

const raw: unknown = JSON.parse(
  readFileSync(new URL('./contracts.json', import.meta.url), 'utf8'),
);
const fixture = contractCaseFileSchema.parse(raw);

const roots = {
  opencode: String(renderOpenCodeAgentConfigs().orchestrator?.prompt ?? ''),
  codex: renderCodexRootInstructions(),
  codexHook:
    codexAdapter
      .render({ projectRoot: process.cwd() })
      .artifacts.find(
        ({ path }) => path === '.codex-plugin/codex-hooks/payloads/root.md',
      )?.content ?? '',
  claude: renderClaudeCodeRootInstructions(),
  pi: renderPiRootInstructions(),
};
const productText = {
  workflow: JSON.stringify(getSddWorkflowContract()),
  phases: JSON.stringify(SDD_PHASE_PROTOCOLS),
  orchestration: JSON.stringify(ORCHESTRATION_POLICY),
  verification: VERIFICATION_PROTOCOL.join('\n'),
};

// Prompt evidence only: a routing instruction is not an observed model action.
describe.each(
  Object.entries(roots),
)('%s direct-first delegation', (host, prompt) => {
  test.each([
    ['quick local lookup', /quick lookups stay direct/i],
    ['one web page', /start discovery directly, web\/vendor included/i],
    ['one vendor symbol', /start discovery directly, web\/vendor included/i],
    [
      'cohesive UI and logic',
      /keep cohesive work with one owner|cohesive work: one owner by what decides success/i,
    ],
    [
      'broad discovery',
      /broad or noisy, or delays minutes of other ready work, hand the rest to the read-only explorer/i,
    ],
    [
      'independent feature parts',
      /two or more independent parts worth several minutes each: run them at once if that finishes sooner; a child adds 1-2 minutes/i,
    ],
    ['payment gateway integration', /root integrates the feature/i],
    [
      'oversized assignment',
      /each worker one testable part, never a whole feature|each writer: one testable part/i,
    ],
    [
      'explicit delegation',
      /explicit user delegation or direct-work\/no-delegation direction wins/i,
    ],
    [
      'visual checks',
      /verify visual quality when applicable|designer[^:]*: visual or creative result/i,
    ],
    ['concurrent writers', /agreed interfaces and disjoint edits/i],
    ['conflicting edits', /one writer per surface/i],
    ['independent risk review', /fresh independent Oracle/i],
  ] as const)('%s', (_, rule) => {
    expect(prompt).toMatch(rule);
  });

  test('stays within the resident instruction budget', () => {
    expect(prompt.length, host).toBeLessThanOrEqual(9750);
  });
});

test('names Designer only where it ships', () => {
  for (const [host, prompt] of Object.entries(roots))
    expect(/designer/i.test(String(prompt)), host).toBe(
      host === 'opencode' || host === 'pi',
    );
});

describe('versioned behavioral contracts', () => {
  test('does not limit direct work to a single literal-edit exception', () => {
    for (const [name, guidance] of Object.entries({
      ...roots,
      workflow: productText.workflow,
      phases: productText.phases,
      orchestration: productText.orchestration,
    })) {
      expect(guidance, name).not.toMatch(
        /Worker at any size|handful of tool calls|explain keeping larger work|default owner: decisive-difficulty specialist|literal edit: user-supplied|one literal old-text search|consultation budget/i,
      );
    }
  });

  test('shipping guidance does not force a split based on role categories alone', () => {
    const skill = readFileSync(
      new URL('../skills/thoth-sdd/SKILL.md', import.meta.url),
      'utf8',
    );
    const implement = readFileSync(
      new URL(
        '../skills/thoth-sdd/references/phases/implement.md',
        import.meta.url,
      ),
      'utf8',
    );
    for (const [name, guidance] of Object.entries({
      ...roots,
      ...productText,
      skill,
      implement,
    })) {
      expect
        .soft(guidance, name)
        .not.toMatch(/split mixed presentation\/engineering/i);
    }
  });

  test('the phase enum matches the workflow without legacy aliases', () => {
    expect(sddPhaseSchema.options).toEqual(
      getSddWorkflowContract().phases.map(({ id }) => id),
    );
    for (const phase of [
      'specify',
      'clarify',
      'converge',
      'checklist',
      'tasks',
      'closeout',
    ]) {
      expect(sddPhaseSchema.safeParse(phase).success, phase).toBe(false);
    }
  });

  test.each([
    'librarian',
    'explorer',
  ])('delegated memory cases reject retired role %s', (role) => {
    const worker = fixture.cases.find(
      (item) =>
        item.contract === 'delegated-memory' && item.input.role === 'worker',
    );
    if (worker?.contract !== 'delegated-memory')
      throw new Error('Missing Worker delegated-memory case');
    const retired = {
      ...worker,
      input: { ...worker.input, role },
    };
    expect(
      contractCaseFileSchema.safeParse({ version: 1, cases: [retired] })
        .success,
    ).toBe(false);
  });

  test('classification requires both understanding steps in order and a settled result', () => {
    const small = fixture.cases.find((item) => item.id === 'small-no-record');
    if (small?.contract !== 'small-proportionality')
      throw new Error('Missing small-no-record case');
    const { input } = small;
    expect(() =>
      classifySddChange({
        ...input,
        understanding: {
          completed: ['resolve', 'explore'],
          resolution: 'resolved',
        },
      }),
    ).toThrow(/complete explore and resolve in order/i);
    expect(() =>
      classifySddChange({
        ...input,
        understanding: { ...input.understanding, resolution: 'unresolved' },
      }),
    ).toThrow(/unresolved material decision blocks classification/i);
  });

  test('validates cases and rejects invalid versions, duplicate ids and malformed expectations', () => {
    expect(contractCaseFileSchema.safeParse(raw).success).toBe(true);
    expect(
      contractCaseFileSchema.safeParse({ ...fixture, version: 99 }).success,
    ).toBe(false);
    expect(
      contractCaseFileSchema.safeParse({
        ...fixture,
        cases: [...fixture.cases, fixture.cases[0]],
      }).success,
    ).toBe(false);
    expect(
      contractCaseFileSchema.safeParse({
        ...fixture,
        cases: [
          {
            ...fixture.cases[0],
            live: { prompt: '', expectations: ['unknown'] },
          },
        ],
      }).success,
    ).toBe(false);
    for (const invalidCase of [
      { ...fixture.cases[0], contract: 'unknown' },
      { ...fixture.cases[0], rootPatterns: [] },
      { ...fixture.cases[0], rootPatterns: ['['] },
      {
        ...fixture.cases.find(
          (item) => item.contract === 'independent-verification',
        ),
        expected: {
          verificationRequired: true,
          independent: true,
          owner: 'worker',
        },
      },
    ]) {
      expect(
        contractCaseFileSchema.safeParse({ version: 1, cases: [invalidCase] })
          .success,
      ).toBe(false);
    }
    expect(
      contractCaseFileSchema.safeParse({
        version: 1,
        cases: [
          {
            ...fixture.cases[0],
            live: {
              prompt: 'Implement this bounded change.',
              expectations: ['positive-progress', 'single-ready-decision'],
            },
          },
        ],
      }).success,
    ).toBe(true);
    for (const contract of [
      'plan-authorization',
      'independent-verification',
      'delegated-memory',
      'small-proportionality',
    ]) {
      for (const polarity of ['positive', 'negative']) {
        expect(
          fixture.cases.some(
            (item) => item.contract === contract && item.polarity === polarity,
          ),
          `${contract}:${polarity}`,
        ).toBe(true);
      }
    }
  });

  test.each(fixture.cases)('$id: $scenario', (item) => {
    const sources = {
      ...productText,
      memory:
        item.contract === 'delegated-memory'
          ? getRoleMemoryGovernance(getAgentRole(item.input.role)).rules.join(
              '\n',
            )
          : '',
    };
    switch (item.contract) {
      case 'plan-authorization':
        break; // Authorization is a prose contract, not an exported runtime gate.
      case 'independent-verification':
        expect(getSddFinalVerificationDecision(item.input)).toEqual(
          item.expected,
        );
        break;
      case 'delegated-memory': {
        const role = getAgentRole(item.input.role);
        expect(getRoleMemoryGovernance(role)).toMatchObject(item.expected);
        for (const pattern of item.memoryPatterns) {
          expect(renderMemoryGovernanceInstructions(role)).toMatch(
            new RegExp(pattern, 'is'),
          );
        }
        break;
      }
      case 'small-proportionality':
        expect(classifySddChange(item.input)).toMatchObject(item.expected);
        break;
    }
    for (const assertion of item.productPatterns) {
      expect(
        sources[assertion.source],
        `${item.id}:${assertion.source}`,
      ).toMatch(new RegExp(assertion.pattern, 'is'));
    }
    for (const [harness, root] of Object.entries(roots)) {
      for (const pattern of item.rootPatterns) {
        expect(root, `${item.id}:${harness}`).toMatch(
          new RegExp(pattern, 'is'),
        );
      }
    }
  });
});
