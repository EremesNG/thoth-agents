import type { ExtensionUIContext } from '@earendil-works/pi-coding-agent';
import { waitForUI } from './abort.js';
import {
  type AnswerState,
  buildResult,
  getAnswer,
  markSkipped,
  type QuestionResult,
  selectOption,
  setCustomText,
  setOptionNote,
  toggleOption,
} from './answers.js';
import { CONTROLS as L } from './controls.js';

export async function runRpcQuestions(
  initialState: AnswerState,
  ui: Pick<ExtensionUIContext, 'select' | 'input'>,
  signal?: AbortSignal,
): Promise<QuestionResult> {
  let state = initialState;
  const dismiss = () => buildResult(state, { cancelled: true });
  try {
    signal?.throwIfAborted();
    for (const [index, question] of state.questions.entries()) {
      const title = `${question.header}\n${question.question}`;
      const select = (heading: string, rows: string[]) =>
        waitForUI(() => ui.select(heading, rows, { signal }), signal);
      const input = (heading: string, placeholder?: string) =>
        waitForUI(() => ui.input(heading, placeholder, { signal }), signal);
      const options = question.options ?? [];
      const allowCustom = question.allowCustom !== false;
      if (!options.length) {
        if (allowCustom) {
          const text = await input(title, L.typeOwn);
          if (text === undefined) return dismiss();
          state = setCustomText(state, index, text);
        }
        continue;
      }
      const multi = question.multiple === true;
      const optionsByRow = options.map(
        (option, i) =>
          `${i + 1}. ${option.label}${option.recommended ? ` (${L.recommended})` : ''}${option.description ? ` — ${option.description}` : ''}`,
      );
      while (true) {
        const answer = getAnswer(state, index);
        const optionRows = multi
          ? optionsByRow.map(
              (row, i) => `[${answer.selected.includes(i) ? 'x' : ' '}] ${row}`,
            )
          : optionsByRow;
        const choice = await select(title, [
          ...optionRows,
          ...(allowCustom ? [L.typeOwn] : []),
          ...(multi ? [L.done] : []),
          L.addOptionNote,
          L.skip,
        ]);
        if (choice === undefined) return dismiss();
        if (choice === L.skip) {
          state = markSkipped(state, index);
          break;
        }
        if (multi && choice === L.done) break;
        if (choice === L.addOptionNote) {
          const row = await select(L.addOptionNote, optionsByRow);
          if (row === undefined) return dismiss();
          const option = optionsByRow.indexOf(row);
          if (option < 0)
            throw new Error('UI returned an unknown question choice.');
          const note = await input(`${L.noteFor} ${options[option].label}`);
          if (note === undefined) return dismiss();
          state = setOptionNote(state, index, option, note);
          continue;
        }
        if (choice === L.typeOwn && allowCustom) {
          const text = await input(title, L.typeOwn);
          if (text === undefined) return dismiss();
          state = setCustomText(state, index, text);
        } else {
          const option = optionRows.indexOf(choice);
          if (option < 0)
            throw new Error('UI returned an unknown question choice.');
          state = multi
            ? toggleOption(state, index, option)
            : selectOption(state, index, option);
        }
        if (!multi) break;
      }
    }
    return buildResult(state);
  } catch (error) {
    if (!signal?.aborted) throw error;
    return buildResult(state, { cancelled: true, error: 'aborted' });
  }
}
