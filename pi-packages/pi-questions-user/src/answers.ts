import { CONTROLS } from './controls.js';
import type { Question, Questionnaire } from './schema.js';
import type { ValidationIssue } from './validate.js';

export interface QuestionAnswer {
  /** Selected option indices, in display order. */
  selected: number[];
  customText?: string;
  optionNotes?: Record<number, string>;
}

/** Serializable state. Transitions return a new state; questions and answers align by index. */
export interface AnswerState extends Questionnaire {
  answers: QuestionAnswer[];
}

export type QuestionError = 'no_ui' | 'invalid_questions' | 'aborted';

export interface ResultOptions {
  cancelled?: boolean;
  error?: QuestionError;
  issues?: ValidationIssue[];
}

export interface QuestionSummary {
  header: string;
  question: string;
  selected: { label: string; note?: string }[];
  customText?: string;
}

export interface QuestionDetails {
  questions: QuestionSummary[];
  cancelled: boolean;
  error?: QuestionError;
  issues?: ValidationIssue[];
}

export interface QuestionResult {
  content: { type: 'text'; text: string }[];
  details: QuestionDetails;
}

export function createState(questionnaire: Questionnaire): AnswerState {
  return {
    questions: structuredClone(questionnaire.questions),
    answers: questionnaire.questions.map(() => ({ selected: [] })),
  };
}

export function getAnswer(state: AnswerState, index: number): QuestionAnswer {
  const answer = state.answers[index];
  if (!answer) throw new Error(`Unknown question: ${index}`);
  return answer;
}

export function hasAnswer(answer: QuestionAnswer): boolean {
  return Boolean(answer.selected.length || answer.customText);
}

function checkOption(question: Question | undefined, option: number): void {
  if (!question?.options?.[option])
    throw new Error(`Unknown option: ${option}`);
}

function updateAnswer(
  state: AnswerState,
  index: number,
  answer: QuestionAnswer,
): AnswerState {
  const answers = state.answers.slice();
  answers[index] = answer;
  return { ...state, answers };
}

export function selectOption(
  state: AnswerState,
  index: number,
  option: number,
): AnswerState {
  const question = state.questions[index];
  checkOption(question, option);
  if (question.multiple)
    throw new Error('selectOption requires a single-choice question.');
  const { customText: _customText, ...answer } = getAnswer(state, index);
  return updateAnswer(state, index, { ...answer, selected: [option] });
}

export function toggleOption(
  state: AnswerState,
  index: number,
  option: number,
): AnswerState {
  const question = state.questions[index];
  checkOption(question, option);
  if (!question.multiple)
    throw new Error('toggleOption requires a multiple-choice question.');
  const answer = getAnswer(state, index);
  const selected = answer.selected.includes(option)
    ? answer.selected.filter((pick) => pick !== option)
    : [...answer.selected, option].sort((a, b) => a - b);
  return updateAnswer(state, index, { ...answer, selected });
}

export function setCustomText(
  state: AnswerState,
  index: number,
  text: string,
): AnswerState {
  const { customText: _customText, ...answer } = getAnswer(state, index);
  const question = state.questions[index];
  if (question.allowCustom === false)
    throw new Error('This question does not accept custom text.');
  return updateAnswer(state, index, {
    ...answer,
    ...(question.multiple ? {} : { selected: [] }),
    ...(text.trim() ? { customText: text } : {}),
  });
}

export function setOptionNote(
  state: AnswerState,
  index: number,
  option: number,
  note: string,
): AnswerState {
  checkOption(state.questions[index], option);
  const { optionNotes, ...answer } = getAnswer(state, index);
  const notes = { ...optionNotes };
  if (note.trim()) notes[option] = note;
  else delete notes[option];
  return updateAnswer(state, index, {
    ...answer,
    ...(Object.keys(notes).length ? { optionNotes: notes } : {}),
  });
}

export function markSkipped(state: AnswerState, index: number): AnswerState {
  const { customText: _customText, ...answer } = getAnswer(state, index);
  return updateAnswer(state, index, { ...answer, selected: [] });
}

export function summarizeAnswer(
  question: Question,
  answer: QuestionAnswer,
): QuestionSummary {
  return {
    header: question.header,
    question: question.question,
    selected: answer.selected.map((option) => {
      const label = question.options?.[option]?.label;
      if (label === undefined) throw new Error(`Unknown option: ${option}`);
      const note = answer.optionNotes?.[option];
      return { label, ...(note !== undefined ? { note } : {}) };
    }),
    ...(answer.customText !== undefined
      ? { customText: answer.customText }
      : {}),
  };
}

export function formatAnswer(summary: QuestionSummary): string {
  const parts = summary.selected.map(({ label, note }) =>
    note ? `${label} (note: ${note})` : label,
  );
  if (summary.customText) parts.push(summary.customText);
  return parts.join(', ') || CONTROLS.unanswered;
}

export function buildResult(
  state: AnswerState,
  options: ResultOptions = {},
): QuestionResult {
  const details: QuestionDetails = {
    cancelled: options.cancelled ?? false,
    questions:
      options.cancelled || options.error
        ? []
        : state.questions.map((question, index) =>
            summarizeAnswer(question, getAnswer(state, index)),
          ),
    ...(options.error ? { error: options.error } : {}),
    ...(options.issues ? { issues: structuredClone(options.issues) } : {}),
  };
  let text: string;
  if (details.error) {
    text = [
      `Error: ${details.error}`,
      ...(details.issues?.map((issue) => `${issue.path}: ${issue.message}`) ??
        []),
    ].join('\n');
  } else if (details.cancelled) {
    text = 'The user dismissed the questions without answering.';
  } else {
    const entries = details.questions.map(
      (summary) =>
        `${JSON.stringify(summary.question)}=${JSON.stringify(formatAnswer(summary))}`,
    );
    text = `User has answered your questions: ${entries.join(', ')}. You can now continue with the user's answers in mind.`;
  }
  return { content: [{ type: 'text', text }], details };
}
