import type { ExtensionToolContext } from '@earendil-works/pi-coding-agent';
import type {
  QuestionServiceAnswer,
  QuestionServiceProvider,
  QuestionServiceResult,
} from '@thoth-agents/pi-core';
import { buildResult, createState, getAnswer, hasAnswer } from './answers.js';
import { CONTROLS } from './controls.js';
import { getQuestionUIFactory, type QuestionUIHook } from './custom-ui.js';
import { openQuestionDock } from './question-dock.js';

let nextRequest = 0;

/** Dock-only service: unavailable editor slots/RPC let the consumer choose its fallback.
 * Unlike the model-facing tool, this never opens sequential select/input dialogs.
 */
export function createQuestionServiceProvider(
  uiHook: QuestionUIHook = getQuestionUIFactory,
): QuestionServiceProvider {
  return {
    async ask(context, request, { signal }) {
      // Keep protocol ids/values at the boundary, not in questionnaire state.
      // Snapshot them so a settled approval maps to the value actually offered.
      const questions = structuredClone(request.questions);
      const serviceOptions = questions.map((question) =>
        question.type === 'confirm'
          ? [
              { value: 'yes', label: CONTROLS.yes },
              { value: 'no', label: CONTROLS.no },
            ]
          : (question.options ?? []),
      );
      let state = createState({
        questions: questions.map((question, index) => ({
          header: question.header,
          question: question.prompt,
          multiple: question.type === 'multi',
          allowCustom:
            question.type !== 'confirm' && question.allowCustom !== false,
          options: serviceOptions[index].map(
            ({ value: _value, ...option }) => option,
          ),
        })),
      });
      const result = (
        status: QuestionServiceResult['status'],
      ): QuestionServiceResult => ({
        status,
        answers: Object.fromEntries(
          questions.map(({ id }, index) => {
            const answer = getAnswer(state, index);
            const picked = answer.selected.map(
              (option) => serviceOptions[index][option],
            );
            return [
              id,
              {
                status: hasAnswer(answer) ? 'answered' : 'skipped',
                values: picked.map(({ value }) => value),
                labels: picked.map(({ label }) => label),
                ...(answer.customText !== undefined
                  ? { customText: answer.customText }
                  : {}),
              } satisfies QuestionServiceAnswer,
            ];
          }),
        ),
      });
      if (signal?.aborted) return result('cancelled');
      const ctx = context as ExtensionToolContext | undefined;
      if (!ctx?.hasUI || !ctx.ui) return result('unavailable');
      const answer = await openQuestionDock(
        ctx,
        `service-${++nextRequest}`,
        uiHook,
        {
          state,
          signal,
          onStateChange: (updated) => {
            state = updated;
          },
        },
        () => buildResult(state, { cancelled: true, error: 'aborted' }),
        () => {},
      );
      if (signal?.aborted) return result('cancelled');
      if (answer === undefined) return result('unavailable');
      return result(answer.details.cancelled ? 'cancelled' : 'answered');
    },
  };
}
