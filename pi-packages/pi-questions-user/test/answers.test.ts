import { expect, it } from 'vitest';
import {
  buildResult,
  createState,
  getAnswer,
  markSkipped,
  selectOption,
  setCustomText,
  setOptionNote,
  toggleOption,
} from '../src/answers.js';

const choice = {
  header: 'Plan',
  question: 'Which plan?',
  options: [
    { label: 'Safe', recommended: true },
    { label: 'Fast', recommended: true },
  ],
};

it('reports selected options with notes, custom text and unanswered questions in the model template', () => {
  let state = createState({
    questions: [
      {
        ...choice,
        question: 'Which plans?',
        multiple: true,
        options: [...choice.options, { label: 'Unused' }],
      },
      { header: 'Timing', question: 'When?' },
    ],
  });
  expect(getAnswer(state, 0).selected).toEqual([]);
  state = toggleOption(state, 0, 1);
  state = toggleOption(state, 0, 0);
  state = setOptionNote(state, 0, 0, 'small team');
  state = setOptionNote(state, 0, 1, 'only with tests');
  state = setOptionNote(state, 0, 2, 'not selected');
  state = setCustomText(state, 0, 'Maybe later');
  expect(buildResult(state).content[0].text).toBe(
    'User has answered your questions: "Which plans?"="Safe (note: small team), Fast (note: only with tests), Maybe later", "When?"="Unanswered". You can now continue with the user\'s answers in mind.',
  );
  expect(buildResult(state, { cancelled: true })).toEqual({
    content: [
      {
        type: 'text',
        text: 'The user dismissed the questions without answering.',
      },
    ],
    details: { cancelled: true, questions: [] },
  });
});

it('single selections replace custom text and vice versa; blank text is unanswered', () => {
  let state = createState({ questions: [choice] });
  state = setCustomText(selectOption(state, 0, 0), 0, 'Other');
  expect(getAnswer(state, 0)).toEqual({ selected: [], customText: 'Other' });
  state = selectOption(state, 0, 1);
  expect(getAnswer(state, 0)).toEqual({ selected: [1] });
  state = setCustomText(state, 0, ' \n ');
  expect(buildResult(state).content[0].text).toContain(
    '"Which plan?"="Unanswered"',
  );
});

it('clearing a selection retains draft option notes but excludes them from the result', () => {
  let state = selectOption(createState({ questions: [choice] }), 0, 0);
  state = setOptionNote(state, 0, 0, 'draft');
  state = markSkipped(state, 0);
  expect(getAnswer(state, 0)).toEqual({
    selected: [],
    optionNotes: { 0: 'draft' },
  });
  expect(buildResult(state).content[0].text).not.toContain('draft');
  state = setOptionNote(state, 0, 0, ' ');
  expect(getAnswer(state, 0)).toEqual({ selected: [] });
});

it('keeps model text unambiguous and details detached from state without unused option metadata', () => {
  const state = selectOption(
    createState({
      questions: [
        {
          header: 'A',
          question: 'Say "yes"?',
          options: [{ label: '__proto__', preview: 'private preview' }],
        },
      ],
    }),
    0,
    0,
  );
  const noted = setOptionNote(state, 0, 0, 'two\nlines');
  const result = buildResult(noted);
  expect(result.content[0].text).toContain(
    '"Say \\"yes\\"?"="__proto__ (note: two\\nlines)"',
  );
  expect(result.details.questions).toEqual([
    {
      header: 'A',
      question: 'Say "yes"?',
      selected: [{ label: '__proto__', note: 'two\nlines' }],
    },
  ]);
  result.details.questions[0].selected[0].label = 'changed';
  expect(buildResult(noted).details.questions[0].selected[0].label).toBe(
    '__proto__',
  );
  expect(getAnswer(state, 0).optionNotes).toBeUndefined();
});

it('rejects unknown options and incompatible actions instead of creating answers', () => {
  const state = createState({
    questions: [
      choice,
      { ...choice, multiple: true },
      { ...choice, allowCustom: false },
    ],
  });
  expect(() => selectOption(state, 1, 0)).toThrow('single-choice');
  expect(() => toggleOption(state, 0, 0)).toThrow('multiple-choice');
  expect(() => setOptionNote(state, 0, 5, 'bad')).toThrow('Unknown option');
  expect(() => setCustomText(state, 2, 'bad')).toThrow(
    'does not accept custom text',
  );
  expect(() => getAnswer(state, 8)).toThrow('Unknown question');
});
