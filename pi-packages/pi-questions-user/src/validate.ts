import { CONTROLS } from './controls.js';
import type { Questionnaire, QuestionParameters } from './schema.js';

export type ValidationIssueCode =
  | 'invalid_type'
  | 'blank'
  | 'empty_questions'
  | 'reserved_label';

export interface ValidationIssue {
  path: string;
  code: ValidationIssueCode;
  message: string;
}

export type ValidationResult =
  | { valid: true; value: Questionnaire }
  | { valid: false; issues: ValidationIssue[] };

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function validateQuestions(input: unknown): ValidationResult {
  const issues: ValidationIssue[] = [];
  const issue = (path: string, code: ValidationIssueCode, message: string) => {
    issues.push({ path, code, message });
  };
  const nonBlank = (value: unknown, path: string) => {
    if (typeof value !== 'string')
      issue(path, 'invalid_type', 'Expected a string.');
    else if (!value.trim()) issue(path, 'blank', 'Must not be blank.');
  };
  const optional = (
    value: unknown,
    path: string,
    type: 'string' | 'boolean',
  ) => {
    if (value !== undefined && typeof value !== type) {
      issue(
        path,
        'invalid_type',
        `Expected ${type === 'string' ? 'a string' : 'a boolean'}.`,
      );
    }
  };

  if (!isObject(input)) {
    issue('', 'invalid_type', 'Expected a questionnaire object.');
    return { valid: false, issues };
  }
  if (!Array.isArray(input.questions)) {
    issue('questions', 'invalid_type', 'Expected an array of questions.');
    return { valid: false, issues };
  }
  if (!input.questions.length) {
    issue('questions', 'empty_questions', 'At least one question is required.');
  }

  for (const [index, question] of input.questions.entries()) {
    const path = `questions[${index}]`;
    if (!isObject(question)) {
      issue(path, 'invalid_type', 'Expected a question object.');
      continue;
    }
    nonBlank(question.header, `${path}.header`);
    nonBlank(question.question, `${path}.question`);
    optional(question.multiple, `${path}.multiple`, 'boolean');
    if (question.options === undefined) continue;
    if (!Array.isArray(question.options)) {
      issue(`${path}.options`, 'invalid_type', 'Expected an array of options.');
      continue;
    }
    for (const [optionIndex, option] of question.options.entries()) {
      const optionPath = `${path}.options[${optionIndex}]`;
      if (!isObject(option)) {
        issue(optionPath, 'invalid_type', 'Expected an option object.');
        continue;
      }
      nonBlank(option.label, `${optionPath}.label`);
      if (
        typeof option.label === 'string' &&
        option.label.trim() === CONTROLS.typeOwn
      ) {
        issue(
          `${optionPath}.label`,
          'reserved_label',
          'The free-text label is reserved.',
        );
      }
      optional(option.description, `${optionPath}.description`, 'string');
      optional(option.preview, `${optionPath}.preview`, 'string');
      optional(option.recommended, `${optionPath}.recommended`, 'boolean');
    }
  }
  if (issues.length) return { valid: false, issues };

  const params = input as QuestionParameters;
  return {
    valid: true,
    value: {
      // Project the model fields explicitly so undeclared properties cannot change UI behavior.
      questions: params.questions.map(
        ({ header, question, multiple, options }) => ({
          header,
          question,
          ...(multiple !== undefined ? { multiple } : {}),
          ...(options !== undefined
            ? {
                options: options.map(
                  ({ label, description, preview, recommended }) => ({
                    label,
                    ...(description !== undefined ? { description } : {}),
                    ...(preview !== undefined ? { preview } : {}),
                    ...(recommended !== undefined ? { recommended } : {}),
                  }),
                ),
              }
            : {}),
        }),
      ),
    },
  };
}
