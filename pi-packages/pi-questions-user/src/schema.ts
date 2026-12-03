import { type Static, Type } from 'typebox';

export const questionOptionSchema = Type.Object({
  label: Type.String(),
  description: Type.Optional(Type.String()),
  preview: Type.Optional(
    Type.String({ description: 'Option details in Markdown.' }),
  ),
  recommended: Type.Optional(Type.Boolean()),
});

export const questionSchema = Type.Object({
  header: Type.String({ description: 'Short tab label.' }),
  question: Type.String({ description: 'Self-contained question.' }),
  options: Type.Optional(Type.Array(questionOptionSchema)),
  multiple: Type.Optional(Type.Boolean()),
});

export const questionParameters = Type.Object({
  questions: Type.Array(questionSchema),
});

export type QuestionParameters = Static<typeof questionParameters>;
export type QuestionOption = Static<typeof questionOptionSchema>;
export type Question = Static<typeof questionSchema> & {
  /** Service-only opt-out. Model questions always allow custom text. */
  allowCustom?: boolean;
};

export interface Questionnaire {
  questions: Question[];
}
