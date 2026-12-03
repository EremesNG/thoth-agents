import { validateToolArguments } from '@earendil-works/pi-ai';
import { expect, it } from 'vitest';
import { createQuestionTool } from '../src/index.js';
import { questionParameters } from '../src/schema.js';
import { validateQuestions } from '../src/validate.js';

const choice = {
  header: 'Plan',
  question: 'Which plan?',
  options: [{ label: 'Safe' }],
};

it('publishes only the slim model fields, with choices and multi-select optional', () => {
  const questions = questionParameters.properties.questions;
  const question = questions.items;
  const option = question.properties.options.items;
  expect(Object.keys(questionParameters.properties)).toEqual(['questions']);
  expect(Object.keys(question.properties)).toEqual([
    'header',
    'question',
    'options',
    'multiple',
  ]);
  expect(question.required).toEqual(['header', 'question']);
  expect(Object.keys(option.properties)).toEqual([
    'label',
    'description',
    'preview',
    'recommended',
  ]);
  expect(option.required).toEqual(['label']);
  expect(questions).not.toHaveProperty('maxItems');
  expect(question.properties.options).not.toHaveProperty('maxItems');
});

it('accepts free-text-only questions, an empty options array, and multiple recommendations', () => {
  const input = {
    questions: [
      { header: 'Reason', question: 'Why?' },
      { header: 'More', question: 'Anything else?', options: [] },
      {
        ...choice,
        multiple: true,
        options: [
          { label: 'Safe', preview: '## Details', recommended: true },
          { label: 'Fast', description: 'Faster', recommended: true },
        ],
      },
    ],
  };
  expect(validateQuestions(input)).toEqual({ valid: true, value: input });
});

it('accepts many questions and many options through Pi argument validation', () => {
  const tool = createQuestionTool();
  const args = {
    questions: Array.from({ length: 30 }, () => ({
      ...choice,
      options: Array.from({ length: 40 }, (_, i) => ({ label: `Plan ${i}` })),
    })),
  };
  expect(
    validateToolArguments(tool, {
      type: 'toolCall',
      id: 'large-questionnaire',
      name: tool.name,
      arguments: args,
    }),
  ).toEqual(args);
});

it.each([
  [null, '', 'invalid_type'],
  [{ questions: {} }, 'questions', 'invalid_type'],
  [{ questions: [] }, 'questions', 'empty_questions'],
  [{ questions: [null] }, 'questions[0]', 'invalid_type'],
  [{ questions: [{ ...choice, header: ' ' }] }, 'questions[0].header', 'blank'],
  [
    { questions: [{ ...choice, question: 1 }] },
    'questions[0].question',
    'invalid_type',
  ],
  [
    { questions: [{ ...choice, multiple: 'yes' }] },
    'questions[0].multiple',
    'invalid_type',
  ],
  [
    { questions: [{ ...choice, options: null }] },
    'questions[0].options',
    'invalid_type',
  ],
  [
    { questions: [{ ...choice, options: [null] }] },
    'questions[0].options[0]',
    'invalid_type',
  ],
  [
    { questions: [{ ...choice, options: [{ label: ' ' }] }] },
    'questions[0].options[0].label',
    'blank',
  ],
  [
    {
      questions: [
        { ...choice, options: [{ label: ' Type your own answer ' }] },
      ],
    },
    'questions[0].options[0].label',
    'reserved_label',
  ],
] as const)('rejects malformed input %#', (input, path, code) => {
  expect(validateQuestions(input)).toMatchObject({
    valid: false,
    issues: [{ path, code }],
  });
});

it('reports independent optional field problems together', () => {
  expect(
    validateQuestions({
      questions: [
        {
          ...choice,
          options: [
            { label: 'A', description: 1, preview: false, recommended: 'yes' },
          ],
        },
      ],
    }),
  ).toMatchObject({
    valid: false,
    issues: [
      { path: 'questions[0].options[0].description', code: 'invalid_type' },
      { path: 'questions[0].options[0].preview', code: 'invalid_type' },
      { path: 'questions[0].options[0].recommended', code: 'invalid_type' },
    ],
  });
});

it('ignores undeclared UI fields and cannot let the model disable free text', () => {
  const option = { ...choice.options[0], value: 'wrong' };
  const input = {
    title: 'Not the title',
    labels: { typeOwn: 'Wrong' },
    questions: [
      {
        ...choice,
        allowCustom: false,
        id: 'not kept',
        type: 'confirm',
        options: [option],
      },
    ],
  };
  expect(validateQuestions(input)).toEqual({
    valid: true,
    value: { questions: [choice] },
  });
});
