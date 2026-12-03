import type { ExtensionUIContext } from '@earendil-works/pi-coding-agent';
import { expect, it, vi } from 'vitest';
import { createState, setOptionNote } from '../src/answers.js';
import { runRpcQuestions } from '../src/rpc.js';

type RpcUI = Pick<ExtensionUIContext, 'select' | 'input'>;

const single = {
  header: 'Plan',
  question: 'Which plan?',
  options: [
    { label: 'Safe', recommended: true },
    { label: 'Fast', recommended: true },
  ],
};

function scriptedUI(
  selects: ((options: string[]) => string | undefined)[],
  inputs: (string | undefined)[] = [],
): RpcUI {
  return {
    select: vi.fn(async (_title, options) => selects.shift()?.(options)),
    input: vi.fn(async () => inputs.shift()),
  };
}

it('supports option notes, picks and custom answers through sequential dialogs', async () => {
  const ui = scriptedUI(
    [
      (rows) => rows.find((row) => row === 'Add an option note'),
      (rows) => rows[0],
      (rows) => rows[0],
      (rows) => rows[1],
      (rows) => rows[1],
      (rows) => rows.find((row) => row === 'Type your own answer'),
      (rows) => rows.find((row) => row === 'Done'),
    ],
    ['small team', 'Maybe later', 'Monday'],
  );
  const result = await runRpcQuestions(
    createState({
      questions: [
        { ...single, question: 'Which plans?', multiple: true },
        { header: 'Timing', question: 'When?' },
      ],
    }),
    ui,
  );
  expect(result.content[0].text).toBe(
    'User has answered your questions: "Which plans?"="Safe (note: small team), Maybe later", "When?"="Monday". You can now continue with the user\'s answers in mind.',
  );
  expect(ui.select).toHaveBeenLastCalledWith(
    'Plan\nWhich plans?',
    expect.arrayContaining([
      '[x] 1. Safe (recommended)',
      '[ ] 2. Fast (recommended)',
      'Done',
    ]),
    expect.anything(),
  );
});

it('disambiguates duplicate labels and labels resembling control rows', async () => {
  const state = setOptionNote(
    createState({
      questions: [
        {
          ...single,
          options: [{ label: 'Done' }, { label: 'Done' }, { label: 'Skip' }],
        },
      ],
    }),
    0,
    1,
    'second option',
  );
  const result = await runRpcQuestions(
    JSON.parse(JSON.stringify(state)),
    scriptedUI([(rows) => rows[1]]),
  );
  expect(result.content[0].text).toContain(
    '"Which plan?"="Done (note: second option)"',
  );
});

it('sequentially accepts custom text, skips a choice and leaves blank input unanswered', async () => {
  const result = await runRpcQuestions(
    createState({
      questions: [
        single,
        { ...single, question: 'Anything else?' },
        { header: 'Why', question: 'Why?' },
        { ...single, question: 'Several?', multiple: true },
      ],
    }),
    scriptedUI(
      [() => 'Type your own answer', () => 'Skip', () => 'Done'],
      ['My alternative', '  '],
    ),
  );
  expect(result.content[0].text).toBe(
    'User has answered your questions: "Which plan?"="My alternative", "Anything else?"="Unanswered", "Why?"="Unanswered", "Several?"="Unanswered". You can now continue with the user\'s answers in mind.',
  );
});

it.each([
  'select',
  'input',
] as const)('dismissal in %s discards prior answers', async (dialog) => {
  const next =
    dialog === 'select' ? single : { header: 'Why', question: 'Why?' };
  const result = await runRpcQuestions(
    createState({ questions: [single, next] }),
    scriptedUI([(options) => options[0], () => undefined]),
  );
  expect(result).toEqual({
    content: [
      {
        type: 'text',
        text: 'The user dismissed the questions without answering.',
      },
    ],
    details: { cancelled: true, questions: [] },
  });
});

it('a pre-aborted request does not open a dialog', async () => {
  const controller = new AbortController();
  controller.abort();
  const ui = scriptedUI([]);
  const result = await runRpcQuestions(
    createState({ questions: [single] }),
    ui,
    controller.signal,
  );
  expect(result.details).toMatchObject({ cancelled: true, error: 'aborted' });
  expect(ui.select).not.toHaveBeenCalled();
});

it('abort settles even if the host ignores the signal and discards earlier multi picks', async () => {
  const controller = new AbortController();
  let first = true;
  const ui: RpcUI = {
    select: vi.fn(async (_title, options, opts) => {
      expect(opts?.signal).toBe(controller.signal);
      if (first) {
        first = false;
        return options[0];
      }
      controller.abort();
      return new Promise<string | undefined>(() => {});
    }),
    input: vi.fn(),
  };
  const result = await runRpcQuestions(
    createState({ questions: [{ ...single, multiple: true }] }),
    ui,
    controller.signal,
  );
  expect(result.details).toEqual({
    cancelled: true,
    error: 'aborted',
    questions: [],
  });
}, 200);

it.each([
  'return',
  'throw',
])('handles a dialog that can %s simultaneously with abort', async (action) => {
  const controller = new AbortController();
  const ui: RpcUI = {
    select: (_title, rows) => {
      controller.abort();
      if (action === 'throw') throw new Error('Host closed');
      return Promise.resolve(rows[0]);
    },
    input: vi.fn(),
  };
  const result = await runRpcQuestions(
    createState({ questions: [single] }),
    ui,
    controller.signal,
  );
  expect(result.details).toEqual({
    cancelled: true,
    error: 'aborted',
    questions: [],
  });
});

it('does not relabel unrelated host failures as user cancellation', async () => {
  const ui: RpcUI = {
    select: vi.fn(async () => {
      throw new Error('Host failure');
    }),
    input: vi.fn(),
  };
  await expect(
    runRpcQuestions(createState({ questions: [single] }), ui),
  ).rejects.toThrow('Host failure');
});
