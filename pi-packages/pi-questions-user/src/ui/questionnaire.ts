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

/** Preview body rows that blank spacer lines must not take away. */
const MIN_PANE_BODY = 3;
/** Rows of preview pane (rule and body) worth shrinking decoration for. */
const ROOMY_PANE = 6;
/** Heading, native editor borders and cursor row. */
const EDITOR_ROWS = 4;
/** Below this inner width the footer keeps only the essential keys. */
const NARROW = 64;
/** Tabs this close to the tallest one share its height instead of jittering. */
const HEIGHT_SNAP = 2;
/** Top border, footer divider, footer row and bottom border. */
const FRAME_ROWS = 4;

interface Body {
  rows: string[];
  /** Question or review text that does not fit and needs the scroll keys. */
  clipped?: boolean;
  /** The preview or details pane is cut off or collapsed; `p` opens it. */
  hidden?: boolean;
}

/** Rows a tab wants, and the answers it was measured against. */
interface Need {
  of: unknown;
  rows: number;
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
  /** Transient full views: the focused preview, or the key list. */
  private view?: 'preview' | 'help';
  private readonly onAbort = () => this.finish(true, 'aborted');
  private readonly markdown = new MarkdownCache();
  private readonly needs: (Need | undefined)[] = [];
  private measured = '';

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
    this.view = undefined;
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
    if (this.view === 'help') {
      if (!isKeyRelease(data)) this.view = undefined;
    } else if (data === '?') {
      this.view = 'help';
    } else if (this.view === 'preview' && this.handlePreviewInput(data)) {
      return;
    } else if (matchesKey(data, 'escape')) {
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
    else this.handleLineScroll(data);
  }

  private handleLineScroll(data: string): void {
    if (matchesKey(data, 'up')) this.scroll = Math.max(0, this.scroll - 1);
    else if (matchesKey(data, 'down')) this.scroll++;
  }

  private togglePreview(): void {
    this.view = this.view ? undefined : 'preview';
    this.scroll = 0;
  }

  /** The full preview is read-only; tab keys fall through to navigation. */
  private handlePreviewInput(data: string): boolean {
    const switchesTab =
      matchesKey(data, 'tab') ||
      matchesKey(data, 'shift+tab') ||
      matchesKey(data, 'left') ||
      matchesKey(data, 'right');
    if (switchesTab) return false;
    if (data === 'p' || matchesKey(data, 'escape') || matchesKey(data, 'enter'))
      this.togglePreview();
    else if (!this.handleScroll(data)) this.handleLineScroll(data);
    return true;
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
    } else if (data === 'p') {
      const focused = question.options?.[cursor];
      if (focused?.preview?.trim() || focused?.description?.trim())
        this.togglePreview();
    } else if (data === 'x' || matchesKey(data, 'delete')) {
      this.apply(markSkipped(this.state, this.tab));
    }
  }

  // --- rendering -----------------------------------------------------------

  invalidate(): void {
    this.markdown.clear();
    this.needs.length = 0;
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
    const chrome = FRAME_ROWS + (tabbed ? 1 : 0);
    const content = Math.max(0, this.height(width, inner) - chrome);
    const body = this.renderBody(inner, content);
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
    const hints = this.hints(body, inner < NARROW);
    const rows =
      this.view === 'help'
        ? this.renderHelp(this.hints(body, false), inner, content)
        : body.rows;
    return renderFrame(
      t,
      {
        title: L.askUser,
        head: [...tabs, ...fixed(rows, content)],
        sections: [
          {
            title: '',
            rows: footerLines(
              t,
              this.view === 'help'
                ? [{ key: L.anyKey, label: L.back, priority: 1 }]
                : hints,
              inner,
              1,
            ),
          },
        ],
      },
      width,
    )
      .slice(0, terminalRows)
      .map((line) => truncateToWidth(line, width));
  }

  private renderBody(width: number, content: number): Body {
    if (this.edit) return this.renderEditor(width, content);
    const question = this.question;
    if (!question) return this.renderReview(width, content);
    return this.view === 'preview'
      ? this.renderPreview(question, width, content)
      : this.renderQuestion(question, width, content);
  }

  /**
   * Each tab fits its own content under the height cap. A tab keeps one height
   * across cursor moves and editors, and only grows when its answers add rows.
   */
  private height(width: number, inner: number): number {
    const rows = this.tui.terminal.rows;
    const key = `${width}x${rows}`;
    if (key !== this.measured) {
      this.measured = key;
      this.needs.length = 0;
    }
    const cap = adaptiveHeight(rows, Number.POSITIVE_INFINITY);
    const review = this.reviewIndex;
    const count = this.state.questions.length + (review === undefined ? 0 : 1);
    let tallest = 0;
    for (let tab = 0; tab < count; tab++) {
      const of = tab === review ? this.state : getAnswer(this.state, tab);
      let need = this.needs[tab];
      // Off-screen tabs cannot have changed in a way the user is looking at.
      if (!need || (tab === this.tab && need.of !== of && !this.edit)) {
        const measured = this.measure(tab, inner, cap);
        need = { of, rows: Math.max(measured, need?.rows ?? 0) };
        this.needs[tab] = need;
      }
      tallest = Math.max(tallest, need.rows);
    }
    const own = this.needs[this.tab]?.rows ?? tallest;
    return adaptiveHeight(rows, tallest - own <= HEIGHT_SNAP ? tallest : own);
  }

  /** Total rows a tab wants. Measuring stops at the height cap. */
  private measure(tab: number, inner: number, cap: number): number {
    const tabbed = this.reviewIndex !== undefined;
    // Frame, plus the tab row and the blank line under it.
    const chrome = FRAME_ROWS + (tabbed ? 2 : 0);
    const question = this.state.questions[tab];
    // Heading, blank line and the answers.
    if (!question) return chrome + 2 + this.reviewLines(inner).length;
    const above = chrome + this.questionLines(question, inner).length + 1;
    let list = 0;
    for (let i = 0; i < rowCount(question) && above + list < cap; i++) {
      const item = optionItem(
        this.theme,
        question,
        getAnswer(this.state, tab),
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
    return above + Math.max(list + pane, EDITOR_ROWS);
  }
  private questionLines(
    question: Question,
    width: number,
    compact = false,
  ): string[] {
    // Two spare columns keep the "more below" mark from covering text.
    const lines = wrap(question.question, width - 2).map((line) =>
      this.theme.bold(line),
    );
    if (!compact && question.multiple && question.options?.length)
      lines.push(
        ...wrap(L.selectAll, width - 2).map((line) =>
          this.theme.fg('muted', line),
        ),
      );
    return lines;
  }

  private optionItems(
    question: Question,
    width: number,
    compact = false,
  ): OptionItem[] {
    const answer = getAnswer(this.state, this.tab);
    const cursor = this.cursors[this.tab];
    return Array.from({ length: rowCount(question) }, (_, i) =>
      optionItem(this.theme, question, answer, i, i === cursor, width, compact),
    );
  }
  private previewLines(question: Question, width: number): readonly string[] {
    const source = question.options?.[this.cursors[this.tab]]?.preview;
    return source?.trim() ? this.markdown.render(source, width) : [];
  }

  /**
   * Question on top, options beneath it, the focused option's preview below.
   * Rows go to the question and the whole option list first, then the focused
   * description; the preview gets what remains, collapsing to its rule. Whatever
   * is cut off stays reachable with the scroll keys or `p`.
   */
  private renderQuestion(
    question: Question,
    width: number,
    content: number,
  ): Body {
    const t = this.theme;
    const cursor = this.cursors[this.tab];
    const preview = this.previewLines(question, width);
    const previewRule = preview.length ? 1 : 0;
    const headRows = (list: OptionItem[]) =>
      list.reduce((sum, item) => sum + item.head.length, 0);
    let items = this.optionItems(question, width);
    let prompt = this.questionLines(question, width);
    // Short panels shed decoration before they hide anything: badges shrink to
    // their star and the multi-select reminder (the checkboxes say it) goes.
    // Judged on the whole tab, so moving the cursor never restyles the list.
    const wanted =
      prompt.length +
      headRows(items) +
      Math.max(0, ...items.map((item) => item.extra.length)) +
      (question.options?.some((option) => option.preview?.trim())
        ? ROOMY_PANE
        : 0);
    if (wanted > content) {
      items = this.optionItems(question, width, true);
      prompt = this.questionLines(question, width, true);
    }
    const focused = items[cursor] ?? { head: [], extra: [] };
    const heads = headRows(items);
    // The whole list outranks all but one question line; a list that has to
    // scroll anyway leaves the question two.
    const listMax = content - previewRule - Math.min(2, prompt.length);
    const listWant = Math.max(
      focused.head.length,
      heads < content - previewRule ? heads : Math.min(heads, listMax),
    );
    const promptRows = Math.max(
      Math.min(1, content),
      Math.min(prompt.length, content - previewRule - listWant),
    );
    const room = content - promptRows;
    // A rule never costs the focused label its rows.
    const ruleFor = (lines: number) =>
      lines && room > focused.head.length ? 1 : 0;
    let rule = ruleFor(preview.length);
    const inline =
      heads <= room - rule
        ? focused.extra.length <= room - rule - heads
        : focused.head.length + focused.extra.length < room - rule;
    const pane = inline
      ? preview
      : [
          ...focused.extra.map((line) => line.trimStart()),
          ...(focused.extra.length && preview.length ? [''] : []),
          ...preview,
        ];
    rule = ruleFor(pane.length);
    const minBody = Math.min(MIN_PANE_BODY, pane.length);
    // Every description when they all fit without squeezing the preview.
    const everything = items.reduce(
      (sum, item) => sum + item.head.length + item.extra.length,
      0,
    );
    const share = Math.min(
      pane.length,
      Math.max(minBody, Math.floor(room / 2) - 1),
    );
    const all = inline && everything <= room - rule - share;
    const shown = items.map((item, i) =>
      all || (inline && i === cursor)
        ? [...item.head, ...item.extra]
        : item.head,
    );
    const list = this.renderList(shown, width, Math.max(0, room - rule));
    let spare = room - list.length - rule - minBody;
    const gap = spare-- > 0 ? [''] : [];
    const lead = this.reviewIndex !== undefined && spare > 0 ? [''] : [];
    const paneBody = rule
      ? Math.max(
          0,
          Math.min(
            pane.length,
            room - list.length - 1 - gap.length - lead.length,
          ),
        )
      : 0;
    const promptOverflow = prompt.length - promptRows;
    const overflow = promptOverflow + (paneBody ? pane.length - paneBody : 0);
    this.scroll = Math.min(this.scroll, overflow);
    this.page = Math.max(1, (paneBody || promptRows) >> 1);
    const promptStart = Math.min(this.scroll, promptOverflow);
    const visible = prompt.slice(promptStart, promptStart + promptRows);
    if (promptStart < promptOverflow && visible.length)
      visible[visible.length - 1] += t.fg('muted', ' …');
    return {
      clipped: promptOverflow > 0,
      hidden: paneBody < pane.length,
      rows: [
        ...lead,
        ...visible,
        ...gap,
        ...list,
        ...(rule
          ? this.renderPane(
              pane,
              // A collapsed rule names the preview it hides, if there is one.
              inline || !focused.extra.length || (!paneBody && preview.length)
                ? L.preview
                : L.details,
              this.scroll - promptStart,
              paneBody,
              width,
            )
          : []),
      ],
    };
  }

  /** `p`: the focused option's description and preview over the whole panel. */
  private renderPreview(
    question: Question,
    width: number,
    content: number,
  ): Body {
    const cursor = this.cursors[this.tab];
    const item = this.optionItems(question, width)[cursor];
    const preview = this.previewLines(question, width);
    const details = item?.extra.map((line) => line.trimStart()) ?? [];
    const lines = [
      ...details,
      ...(details.length && preview.length ? [''] : []),
      ...preview,
    ];
    const head = item?.head.slice(0, Math.max(0, content - 2)) ?? [];
    const size = Math.max(0, content - head.length - 1);
    this.scroll = Math.min(this.scroll, Math.max(0, lines.length - size));
    this.page = Math.max(1, size >> 1);
    return {
      rows: [
        ...head,
        ...this.renderPane(
          lines,
          preview.length ? L.preview : L.details,
          this.scroll,
          size,
          width,
        ),
      ],
    };
  }

  /** One key per line; packed into fewer lines when the panel is too short. */
  private renderHelp(
    hints: readonly Hint[],
    width: number,
    content: number,
  ): string[] {
    const t = this.theme;
    const keys = hints.filter(({ key }) => key !== '?');
    const column = Math.max(...keys.map(({ key }) => visibleWidth(key))) + 2;
    const heading = t.bold(truncateToWidth(L.keys, width));
    if (keys.length >= content)
      return [
        heading,
        ...footerLines(t, keys, width, Math.max(0, content - 1)),
      ];
    return [
      heading,
      ...(keys.length + 1 < content ? [''] : []),
      ...keys.map(({ key, label }) =>
        truncateToWidth(
          `${t.fg('text', key)}${' '.repeat(column - visibleWidth(key))}${t.fg('dim', label)}`,
          width,
        ),
      ),
    ];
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
    let range = '';
    if (!height) range = ` ▸ p ${L.open}`;
    else if (lines.length > height) {
      range = ` ${first + 1}-${last}/${lines.length} ${first > 0 ? '↑' : ''}${last < lines.length ? '↓' : ''} [ ] ${L.scroll}`;
      if (this.view !== 'preview') {
        const full = ` · p ${L.full}`;
        const fits = visibleWidth(`── ${title}${range}${full} `) <= width;
        range += fits ? full : ' · p';
      }
    }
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

  /** Narrow panels keep ↑↓, enter, esc, one contextual key and `?` for the rest. */
  private hints(body: Body, narrow: boolean): Hint[] {
    const hint = (key: string, label: string, priority: number): Hint => ({
      key,
      label,
      priority,
    });
    const tabbed = this.reviewIndex !== undefined;
    if (this.edit) {
      return [
        hint('enter', L.save, 1),
        hint('esc', L.keepDraft, 2),
        hint('shift+enter', L.newline, 3),
        ...(tabbed ? [hint('⇆', L.tab, 4)] : []),
        hint('ctrl+]', L.hide, 5),
      ];
    }
    const help = hint('?', '', 3);
    if (this.view === 'preview') {
      return [
        hint('↑↓', L.scroll, 2),
        hint('p', L.back, 1),
        hint('esc', L.back, 3),
      ];
    }
    const question = this.question;
    if (!question) {
      const scroll = body.clipped ? [hint('↑↓', L.scroll, 4)] : [];
      const tabs = tabbed ? [hint('⇆', L.tab, 5)] : [];
      const submit = hint('enter', L.submitKey, 1);
      if (narrow) return [...tabs, ...scroll, submit, hint('esc', '', 2), help];
      return [
        ...tabs,
        ...scroll,
        submit,
        hint('esc', L.dismiss, 2),
        hint('ctrl+]', L.hide, 7),
      ];
    }
    const option = question.options?.[this.cursors[this.tab]];
    const enter = hint(
      'enter',
      !option
        ? hasFreeText(question)
          ? L.write
          : L.next
        : question.multiple
          ? L.next
          : tabbed
            ? L.select
            : L.submitKey,
      1,
    );
    const toggle = question.multiple ? [hint('space', L.toggle, 4)] : [];
    const preview = body.hidden ? [hint('p', L.previewKey, 4)] : [];
    const scroll = body.clipped ? [hint('[ ]', L.scroll, 4)] : [];
    const note = option && hasFreeText(question) ? [hint('n', L.note, 5)] : [];
    if (narrow) {
      const [context] = [...toggle, ...scroll, ...preview, ...note];
      const before = context?.key === 'space';
      return [
        hint('↑↓', '', 5),
        ...(before ? [context] : []),
        enter,
        ...(context && !before ? [context] : []),
        hint('esc', '', 2),
        help,
      ];
    }
    return [
      ...(tabbed ? [hint('⇆', L.tab, 6)] : []),
      hint('↑↓', L.move, 3),
      ...toggle,
      enter,
      ...note,
      ...preview,
      ...scroll,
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
