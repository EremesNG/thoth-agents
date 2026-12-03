import type {
  KeybindingsManager,
  Theme,
} from '@earendil-works/pi-coding-agent';
import { getSelectListTheme } from '@earendil-works/pi-coding-agent';
import {
  type Component,
  CURSOR_MARKER,
  Editor,
  isKeyRelease,
  isKeyRepeat,
  matchesKey,
  type TUI,
  truncateToWidth,
  visibleWidth,
} from '@earendil-works/pi-tui';
import {
  type AnswerState,
  buildResult,
  formatAnswer,
  getAnswer,
  hasAnswer,
  markSkipped,
  type QuestionResult,
  selectOption,
  setCustomText,
  setOptionNote,
  summarizeAnswer,
  toggleOption,
} from '../answers.js';
import { CONTROLS as L } from '../controls.js';
import type { QuestionUIFactory, QuestionUISession } from '../custom-ui.js';
import type { Question } from '../schema.js';
import { renderFrame } from './frame.js';
import { adaptiveHeight, itemWindow, windowStart } from './layout.js';
import { MarkdownCache } from './markdown-cache.js';
import {
  footerLines,
  type Hint,
  hasFreeText,
  type OptionItem,
  optionItem,
  rowCount,
  singleLine,
  tabLine,
  wrap,
} from './parts.js';

type EditTarget =
  | { kind: 'custom'; question: number }
  | { kind: 'optionNote'; question: number; option: number };

/** Preview body rows kept visible under a crowded option list. */
const MIN_PANE_BODY = 2;
/** Heading, native editor borders and cursor row. */
const EDITOR_ROWS = 4;
/** Below this inner width the key hints get a second footer row. */
const TWO_ROW_FOOTER = 64;

interface Body {
  rows: string[];
  /** Question or review text that does not fit and needs the scroll keys. */
  clipped?: boolean;
}

/** Exactly `rows` lines: clipped, or padded with blanks. */
function fixed(lines: string[], rows: number): string[] {
  return Array.from({ length: rows }, (_, i) => lines[i] ?? '');
}

export class QuestionnaireComponent implements Component {
  private state: AnswerState;
  private tab = 0;
  private readonly cursors: number[];
  private readonly starts: number[];
  /** Rows scrolled through clipped text: first the question, then the preview. */
  private scroll = 0;
  private page = 1;
  private edit?: { target: EditTarget; editor: Editor; initial: string };
  private finished = false;
  private collapsed = false;
  private readonly onAbort = () => this.finish(true, 'aborted');
  private readonly markdown = new MarkdownCache();
  private readonly heights = new Map<string, number>();

  constructor(
    private readonly session: QuestionUISession,
    private readonly tui: TUI,
    private readonly theme: Theme,
    private readonly done: (result: QuestionResult | undefined) => void,
  ) {
    this.state = session.state;
    this.cursors = this.state.questions.map(() => 0);
    this.starts = this.state.questions.map(() => 0);
    session.signal?.addEventListener('abort', this.onAbort, { once: true });
    this.enterTab();
    if (session.signal?.aborted) this.onAbort();
  }

  // --- state helpers -------------------------------------------------------

  /** Several questions, or any multi-select, are confirmed on a Submit tab. */
  private get reviewIndex(): number | undefined {
    const { questions } = this.state;
    return questions.length > 1 || questions.some((q) => q.multiple)
      ? questions.length
      : undefined;
  }

  private get question(): Question | undefined {
    return this.state.questions[this.tab];
  }

  private apply(next: AnswerState): void {
    this.state = next;
    this.session.onStateChange(next);
  }

  private finish(cancelled: boolean, error?: 'aborted'): void {
    if (this.finished) return;
    this.dispose();
    this.done(buildResult(this.state, { cancelled, error }));
  }

  dispose(): void {
    this.finished = true;
    this.session.signal?.removeEventListener('abort', this.onAbort);
  }

  // --- navigation ----------------------------------------------------------

  private goTo(tab: number): void {
    const count = (this.reviewIndex ?? this.state.questions.length - 1) + 1;
    this.tab = (tab + count) % count;
    this.scroll = 0;
    this.enterTab();
  }

  /** Unanswered text questions open straight into the editor. */
  private enterTab(): void {
    const question = this.question;
    if (
      question &&
      !question.options?.length &&
      hasFreeText(question) &&
      !hasAnswer(getAnswer(this.state, this.tab))
    ) {
      this.openEditor({ kind: 'custom', question: this.tab });
    }
  }

  private advance(): void {
    if (this.reviewIndex === undefined) this.finish(false);
    else this.goTo(this.tab + 1);
  }

  private moveTo(index: number): void {
    const question = this.question;
    if (!question) return;
    const previous = question.options?.[this.cursors[this.tab]]?.preview;
    this.cursors[this.tab] = Math.max(
      0,
      Math.min(index, rowCount(question) - 1),
    );
    // A preview shared between options (approvals) keeps its reading position.
    if (question.options?.[this.cursors[this.tab]]?.preview !== previous)
      this.scroll = 0;
  }

  // --- answering -----------------------------------------------------------

  private choose(question: Question, index: number, activate: boolean): void {
    if (!question.options?.[index]) {
      if (hasFreeText(question))
        this.openEditor({ kind: 'custom', question: this.tab });
      else if (activate && !question.options?.length) this.advance();
      return;
    }
    if (question.multiple) {
      this.apply(toggleOption(this.state, this.tab, index));
      return;
    }
    this.apply(selectOption(this.state, this.tab, index));
    if (activate) this.advance();
  }

  private activate(): void {
    const question = this.question;
    if (!question) return;
    const index = this.cursors[this.tab];
    // Enter confirms a multi question; Space toggles.
    if (question.multiple && question.options?.[index]) this.advance();
    else this.choose(question, index, true);
  }

  private openEditor(target: EditTarget): void {
    const answer = getAnswer(this.state, target.question);
    const initial =
      target.kind === 'custom'
        ? (answer.customText ?? '')
        : (answer.optionNotes?.[target.option] ?? '');
    const editor = new Editor(
      this.tui,
      {
        borderColor: (s) => this.theme.fg('borderMuted', s),
        selectList: getSelectListTheme(),
      },
      { paddingX: 0 },
    );
    editor.setText(initial);
    editor.focused = true;
    // The editor clears itself on submit, so take the text from the callback.
    editor.onSubmit = (submitted) => this.closeEditor(true, submitted);
    this.edit = { target, editor, initial };
  }

  /** Saves the draft text. Only an explicit submit may advance or finish. */
  private closeEditor(submitted: boolean, submittedText?: string): void {
    const edit = this.edit;
    if (!edit) return;
    this.edit = undefined;
    const text = submittedText ?? edit.editor.getText();
    const { target } = edit;
    const question = this.state.questions[target.question];
    const answer = getAnswer(this.state, target.question);
    if (target.kind === 'custom') {
      // Leaving an untouched empty editor must not clear a picked option.
      if (!text.trim() && !answer.customText) return;
      this.apply(setCustomText(this.state, target.question, text));
      if (
        submitted &&
        (!question.multiple || !question.options?.length) &&
        hasAnswer(getAnswer(this.state, target.question))
      ) {
        this.advance();
      }
      return;
    }
    this.apply(setOptionNote(this.state, target.question, target.option, text));
    // Only picked options reach the model, so writing a note picks its option.
    if (
      text.trim() &&
      (submitted || text !== edit.initial) &&
      !answer.selected.includes(target.option)
    ) {
      const pick = question.multiple ? toggleOption : selectOption;
      this.apply(pick(this.state, target.question, target.option));
    }
  }

  // --- input ---------------------------------------------------------------

  handleInput(data: string): void {
    if (this.finished) return;
    if (matchesKey(data, 'ctrl+]')) {
      if (isKeyRelease(data) || isKeyRepeat(data)) return;
      this.collapsed = !this.collapsed;
      this.session.onCollapseChange?.(this.collapsed);
      this.tui.requestRender();
      return;
    }
    if (this.collapsed) return;
    if (this.edit) {
      this.handleEditorInput(data);
      return;
    }
    if (matchesKey(data, 'escape')) {
      this.finish(true);
    } else if (matchesKey(data, 'tab') || matchesKey(data, 'right')) {
      this.goTo(this.tab + 1);
    } else if (matchesKey(data, 'shift+tab') || matchesKey(data, 'left')) {
      this.goTo(this.tab - 1);
    } else if (this.handleScroll(data)) {
      return;
    } else if (this.tab === this.reviewIndex) {
      this.handleReviewInput(data);
    } else {
      this.handleQuestionInput(data);
    }
  }

  private handleEditorInput(data: string): void {
    if (matchesKey(data, 'escape')) {
      this.closeEditor(false);
    } else if (matchesKey(data, 'tab') || matchesKey(data, 'shift+tab')) {
      const delta = matchesKey(data, 'tab') ? 1 : -1;
      this.closeEditor(false);
      this.goTo(this.tab + delta);
    } else {
      this.edit?.editor.handleInput(data);
    }
  }

  /**
   * Fullscreen hosts consume PgUp/PgDn/Home/End/Ctrl+arrows and the wheel before
   * the component; Shift+arrows and brackets always reach it.
   */
  private handleScroll(data: string): boolean {
    let delta: number;
    if (matchesKey(data, 'shift+up')) delta = -1;
    else if (matchesKey(data, 'shift+down')) delta = 1;
    else if (matchesKey(data, 'pageUp') || data === '[') delta = -this.page;
    else if (matchesKey(data, 'pageDown') || data === ']') delta = this.page;
    else return false;
    this.scroll = Math.max(0, this.scroll + delta);
    return true;
  }

  private handleReviewInput(data: string): void {
    if (matchesKey(data, 'enter')) this.finish(false);
    else if (matchesKey(data, 'up')) this.scroll = Math.max(0, this.scroll - 1);
    else if (matchesKey(data, 'down')) this.scroll++;
  }

  private handleQuestionInput(data: string): void {
    const question = this.question;
    if (!question) return;
    const cursor = this.cursors[this.tab];
    if (matchesKey(data, 'up')) this.moveTo(cursor - 1);
    else if (matchesKey(data, 'down')) this.moveTo(cursor + 1);
    else if (matchesKey(data, 'home')) this.moveTo(0);
    else if (matchesKey(data, 'end')) this.moveTo(rowCount(question) - 1);
    else if (matchesKey(data, 'enter')) this.activate();
    else if (matchesKey(data, 'space')) this.choose(question, cursor, false);
    else if (/^[1-9]$/.test(data)) {
      const index = Number(data) - 1;
      if (index >= rowCount(question)) return;
      this.moveTo(index);
      this.choose(question, index, !question.multiple);
    } else if (data === 'n') {
      if (hasFreeText(question) && question.options?.[cursor])
        this.openEditor({
          kind: 'optionNote',
          question: this.tab,
          option: cursor,
        });
    } else if (data === 'x' || matchesKey(data, 'delete')) {
      this.apply(markSkipped(this.state, this.tab));
    }
  }

  // --- rendering -----------------------------------------------------------

  invalidate(): void {
    this.markdown.clear();
    this.heights.clear();
    this.edit?.editor.invalidate();
  }

  render(width: number): string[] {
    const terminalRows = this.tui.terminal.rows;
    if (width <= 0 || terminalRows <= 0) return [];
    const t = this.theme;
    if (this.collapsed) {
      return [
        t.fg(
          'dim',
          truncateToWidth(` ${L.askUser} · Ctrl+] ${L.expand}`, width),
        ),
      ];
    }
    const inner = Math.max(1, width - 4);
    const tabbed = this.reviewIndex !== undefined;
    const footerRows = inner < TWO_ROW_FOOTER ? 2 : 1;
    // Top border, footer divider and bottom border, plus the tab row.
    const chrome = 3 + footerRows + (tabbed ? 1 : 0);
    const content = Math.max(0, this.height(width, inner, chrome) - chrome);
    const body = this.edit
      ? this.renderEditor(inner, content)
      : this.question
        ? this.renderQuestion(this.question, inner, content)
        : this.renderReview(inner, content);
    const tabs = tabbed
      ? [
          tabLine(
            t,
            this.state.questions.map((question, index) => ({
              label: question.header,
              answered: hasAnswer(getAnswer(this.state, index)),
            })),
            this.tab,
            inner,
          ),
        ]
      : [];
    return renderFrame(
      t,
      {
        title: L.askUser,
        head: [...tabs, ...fixed(body.rows, content)],
        sections: [
          {
            title: '',
            rows: footerLines(t, this.hints(body), inner, footerRows),
          },
        ],
      },
      width,
    )
      .slice(0, terminalRows)
      .map((line) => truncateToWidth(line, width));
  }

  /**
   * One height per width and terminal size, from the tallest tab, so the editor
   * slot never jumps while navigating. Measuring stops at the height cap.
   */
  private height(width: number, inner: number, chrome: number): number {
    const rows = this.tui.terminal.rows;
    const key = `${width}x${rows}`;
    let height = this.heights.get(key);
    if (height !== undefined) return height;
    const cap = adaptiveHeight(rows, Number.POSITIVE_INFINITY);
    const tabbed = this.reviewIndex !== undefined;
    const lead = tabbed ? 1 : 0;
    let need = tabbed ? lead + 2 + this.reviewLines(inner).length : EDITOR_ROWS;
    for (const [index, question] of this.state.questions.entries()) {
      if (chrome + need >= cap) break;
      const above = lead + this.questionLines(question, inner).length + 1;
      let list = 0;
      for (let i = 0; i < rowCount(question) && above + list < cap; i++) {
        const item = optionItem(
          this.theme,
          question,
          getAnswer(this.state, index),
          i,
          false,
          inner,
        );
        list += item.head.length + item.extra.length;
      }
      let pane = 0;
      for (const option of question.options ?? []) {
        if (above + list + pane >= cap) break;
        if (option.preview?.trim())
          pane = Math.max(
            pane,
            1 + this.markdown.render(option.preview, inner).length,
          );
      }
      need = Math.max(need, above + Math.max(list + pane, EDITOR_ROWS));
    }
    height = adaptiveHeight(rows, chrome + need);
    this.heights.set(key, height);
    return height;
  }

  private questionLines(question: Question, width: number): string[] {
    // Two spare columns keep the "more below" mark from covering text.
    const lines = wrap(question.question, width - 2).map((line) =>
      this.theme.bold(line),
    );
    if (question.multiple && question.options?.length)
      lines.push(
        ...wrap(L.selectAll, width - 2).map((line) =>
          this.theme.fg('muted', line),
        ),
      );
    return lines;
  }

  /**
   * Question on top, options beneath it, the focused option's preview below. The
   * question and the focused label come first; whatever cannot sit in place
   * (long question, description or preview) stays reachable with the scroll keys.
   */
  private renderQuestion(
    question: Question,
    width: number,
    content: number,
  ): Body {
    const t = this.theme;
    const answer = getAnswer(this.state, this.tab);
    const cursor = this.cursors[this.tab];
    const items: OptionItem[] = Array.from(
      { length: rowCount(question) },
      (_, i) => optionItem(t, question, answer, i, i === cursor, width),
    );
    const focused = items[cursor] ?? { head: [], extra: [] };
    const prompt = this.questionLines(question, width);
    const source = question.options?.[cursor]?.preview;
    const preview = source?.trim() ? this.markdown.render(source, width) : [];
    const minPane = (lines: number) =>
      lines ? 1 + Math.min(MIN_PANE_BODY, lines) : 0;
    const whole = focused.head.length + focused.extra.length;
    const inline = prompt.length + whole + minPane(preview.length) <= content;
    const pane = inline
      ? preview
      : [
          ...focused.extra.map((line) => line.trimStart()),
          ...(focused.extra.length && preview.length ? [''] : []),
          ...preview,
        ];
    const block = inline ? whole : focused.head.length;
    const promptRows = Math.max(
      Math.min(1, content),
      Math.min(prompt.length, content - block - minPane(pane.length)),
    );
    const room = content - promptRows;
    const paneNeed = pane.length ? 1 + pane.length : 0;
    const paneShare = Math.min(
      paneNeed,
      Math.max(minPane(pane.length), Math.floor(room / 2)),
    );
    const compact = items.reduce((sum, item) => sum + item.head.length, 0);
    const neighbours = compact + block - focused.head.length;
    // Before the preview grows: a row showing that more options exist, then a
    // few neighbours of the focused one.
    const listRoom = Math.min(
      room,
      Math.max(
        block,
        room - paneShare,
        Math.min(neighbours, block + 1, room - (pane.length ? 2 : 0)),
        Math.min(neighbours, block + 3, room - minPane(pane.length)),
      ),
    );
    // Every description when the whole list fits; otherwise only the focused one.
    const everything = items.reduce(
      (sum, item) => sum + item.head.length + item.extra.length,
      0,
    );
    const shown = items.map((item, i) =>
      everything <= listRoom || (i === cursor && inline)
        ? [...item.head, ...item.extra]
        : item.head,
    );
    const list = this.renderList(shown, width, Math.max(0, listRoom));
    let spare = content - promptRows - list.length - minPane(pane.length);
    const gap = spare-- > 0 ? [''] : [];
    const lead = this.reviewIndex !== undefined && spare > 0 ? [''] : [];
    const paneRows = Math.min(
      paneNeed,
      content - promptRows - list.length - gap.length - lead.length,
    );
    const paneBody = Math.max(0, paneRows - 1);
    const promptOverflow = prompt.length - promptRows;
    const overflow =
      promptOverflow + (paneBody ? Math.max(0, pane.length - paneBody) : 0);
    this.scroll = Math.min(this.scroll, overflow);
    this.page = Math.max(1, (paneBody || promptRows) >> 1);
    const promptStart = Math.min(this.scroll, promptOverflow);
    const visible = prompt.slice(promptStart, promptStart + promptRows);
    if (promptStart < promptOverflow && visible.length)
      visible[visible.length - 1] += t.fg('muted', ' …');
    return {
      clipped: promptOverflow > 0,
      rows: [
        ...lead,
        ...visible,
        ...gap,
        ...list,
        ...(paneRows > 1
          ? this.renderPane(
              pane,
              inline || !focused.extra.length ? L.preview : L.details,
              this.scroll - promptStart,
              paneBody,
              width,
            )
          : []),
      ],
    };
  }

  private renderList(items: string[][], width: number, size: number): string[] {
    if (!size || !items.length) return [];
    const cursor = this.cursors[this.tab];
    const { start, end, counter, body } = itemWindow(
      items.map((item) => item.length),
      cursor,
      size,
      this.starts[this.tab],
    );
    this.starts[this.tab] = start;
    const lines = items.slice(start, end).flat();
    if (lines.length > body) {
      lines.length = body;
      lines[body - 1] = `${truncateToWidth(lines[body - 1], width - 1, '')}…`;
    }
    if (counter) {
      const up = start > 0 ? '↑' : ' ';
      const down = end < items.length ? '↓' : ' ';
      lines.push(
        this.theme.fg('muted', `  ${up}${down} ${cursor + 1}/${items.length}`),
      );
    }
    return lines;
  }

  /** A titled rule, then exactly `height` rows of the preview from `start`. */
  private renderPane(
    lines: readonly string[],
    title: string,
    start: number,
    height: number,
    width: number,
  ): string[] {
    const first = Math.min(start, Math.max(0, lines.length - height));
    const last = Math.min(lines.length, first + height);
    const range =
      lines.length > height
        ? ` ${first + 1}-${last}/${lines.length} ${first > 0 ? '↑' : ''}${last < lines.length ? '↓' : ''} [ ] ${L.scroll}`
        : '';
    const label = truncateToWidth(`── ${title}${range} `, width);
    return [
      this.theme.fg(
        'muted',
        label + '─'.repeat(Math.max(0, width - visibleWidth(label))),
      ),
      ...fixed(lines.slice(first, last), height),
    ];
  }

  private renderEditor(width: number, content: number): Body {
    const edit = this.edit;
    if (!edit) return { rows: [] };
    const { target } = edit;
    const question = this.state.questions[target.question];
    const label =
      target.kind === 'custom'
        ? L.typeOwn
        : `${L.noteFor} “${question.options?.[target.option]?.label ?? ''}”`;
    const lines = edit.editor.render(width);
    const needed = Math.min(EDITOR_ROWS - 1, lines.length);
    // In tiny terminals the heading yields to the native borders and cursor row.
    const heading =
      content > needed
        ? [
            this.theme.fg(
              'accent',
              truncateToWidth(`✎ ${singleLine(label)}`, width),
            ),
          ]
        : [];
    const prompt = this.questionLines(question, width);
    const promptRows = Math.max(
      0,
      Math.min(prompt.length, content - heading.length - needed),
    );
    const visible = prompt.slice(0, promptRows);
    if (prompt.length > promptRows && visible.length)
      visible[visible.length - 1] += this.theme.fg('muted', ' …');
    const spare = content - promptRows - heading.length - lines.length;
    const gap = spare > 0 && promptRows ? [''] : [];
    const lead = this.reviewIndex !== undefined && spare > 1 ? [''] : [];
    const above = [...lead, ...visible, ...gap, ...heading];
    const rows = content - above.length;
    if (lines.length <= rows) return { rows: [...above, ...lines] };
    const text = lines.slice(1, -1);
    const size = Math.max(1, rows - 2);
    const cursor = Math.max(
      0,
      text.findIndex((line) => line.includes(CURSOR_MARKER)),
    );
    const start = windowStart(
      text.length,
      cursor,
      size,
      Math.max(0, cursor - Math.floor(size / 2)),
    );
    return {
      rows: [
        ...above,
        lines[0],
        ...text.slice(start, start + size),
        lines[lines.length - 1],
      ],
    };
  }

  /** `Header: answer` per question, wrapped with a hanging indent. */
  private reviewLines(width: number): string[] {
    const t = this.theme;
    return this.state.questions.flatMap((question, index) => {
      const answer = getAnswer(this.state, index);
      const answered = hasAnswer(answer);
      const value = answered
        ? formatAnswer(summarizeAnswer(question, answer))
        : L.notAnswered;
      const header = `${singleLine(question.header)}:`;
      return wrap(`${header} ${singleLine(value)}`, width - 2).map(
        (line, row) => {
          if (row) return `  ${t.fg(answered ? 'text' : 'warning', line)}`;
          const lead = line.slice(0, header.length);
          return (
            t.fg('muted', lead) +
            t.fg(answered ? 'text' : 'warning', line.slice(lead.length))
          );
        },
      );
    });
  }

  private renderReview(width: number, content: number): Body {
    const answers = this.reviewLines(width);
    const heading = [this.theme.bold(truncateToWidth(L.reviewHeading, width))];
    const spare = content - heading.length - answers.length;
    const gap = spare > 0 ? [''] : [];
    const lead = spare > 1 ? [''] : [];
    const above = [...lead, ...heading, ...gap];
    const size = Math.max(0, content - above.length);
    const clipped = answers.length > size;
    const body = Math.max(0, size - (clipped ? 1 : 0));
    this.scroll = Math.min(this.scroll, Math.max(0, answers.length - body));
    this.page = Math.max(1, body >> 1);
    const visible = answers.slice(this.scroll, this.scroll + body);
    if (clipped)
      visible.push(
        this.theme.fg(
          'muted',
          `  ${this.scroll > 0 ? '↑' : ' '}${this.scroll + body < answers.length ? '↓' : ' '} ${this.scroll + visible.length}/${answers.length}`,
        ),
      );
    return { rows: [...above, ...visible], clipped };
  }

  private hints(body: Body): Hint[] {
    const hint = (key: string, label: string, priority: number): Hint => ({
      key,
      label,
      priority,
    });
    if (this.edit) {
      return [
        hint('enter', L.save, 1),
        hint('esc', L.keepDraft, 2),
        hint('shift+enter', L.newline, 3),
        ...(this.reviewIndex === undefined ? [] : [hint('⇆', L.tab, 4)]),
        hint('ctrl+]', L.hide, 5),
      ];
    }
    const question = this.question;
    const tabs = this.reviewIndex === undefined ? [] : [hint('⇆', L.tab, 6)];
    if (!question) {
      return [
        ...tabs,
        ...(body.clipped ? [hint('↑↓', L.scroll, 3)] : []),
        hint('enter', L.submitKey, 1),
        hint('esc', L.dismiss, 2),
        hint('ctrl+]', L.hide, 7),
      ];
    }
    const option = question.options?.[this.cursors[this.tab]];
    const enter = !option
      ? hasFreeText(question)
        ? L.write
        : L.next
      : question.multiple
        ? L.next
        : this.reviewIndex === undefined
          ? L.submitKey
          : L.select;
    return [
      ...tabs,
      hint('↑↓', L.move, 3),
      ...(question.multiple ? [hint('space', L.toggle, 4)] : []),
      hint('enter', enter, 1),
      ...(option && hasFreeText(question) ? [hint('n', L.note, 5)] : []),
      ...(body.clipped ? [hint('[ ]', L.scroll, 3)] : []),
      hint('esc', L.dismiss, 2),
      hint('1-9', L.pick, 8),
      hint('x', L.clear, 9),
      hint('ctrl+]', L.hide, 7),
    ];
  }
}

/** Interactive Pi TUI questionnaire; plug into the custom-UI seam. */
export function createQuestionnaireUI(
  session: QuestionUISession,
): QuestionUIFactory {
  return (tui, theme, _keybindings: KeybindingsManager, done) =>
    new QuestionnaireComponent(session, tui, theme, done);
}
