import type {
  KeybindingsManager,
  Theme,
} from '@earendil-works/pi-coding-agent';
import { initTheme } from '@earendil-works/pi-coding-agent';
import {
  CURSOR_MARKER,
  Markdown,
  stripTerminalSequences,
  type TUI,
  visibleWidth,
} from '@earendil-works/pi-tui';
import { registerRenderKit, withdrawRenderKit } from '@thoth-agents/pi-core';
import { createTestRenderKit } from '@thoth-agents/pi-core/testing';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRenderKit } from '../../pi-thoth-theme/src/render-kit/index.ts';
import {
  type AnswerState,
  createState,
  type QuestionResult,
  setOptionNote,
} from '../src/answers.js';
import { CONTROLS } from '../src/controls.js';
import type { QuestionUISession } from '../src/custom-ui.js';
import type { Questionnaire } from '../src/schema.js';
import { createQuestionnaireUI } from '../src/ui/index.js';

const theme = {
  fg: (_c: string, t: string) => t,
  bg: (_c: string, t: string) => t,
  bold: (t: string) => t,
} as unknown as Theme;

const KEY = {
  tab: '\t',
  shiftTab: '\x1b[Z',
  up: '\x1b[A',
  down: '\x1b[B',
  right: '\x1b[C',
  left: '\x1b[D',
  enter: '\r',
  shiftEnter: '\x1b[13;2u',
  esc: '\x1b',
  pageDown: '\x1b[6~',
  shiftUp: '\x1b[1;2A',
  shiftDown: '\x1b[1;2B',
  altUp: '\x1b[1;3A',
  altDown: '\x1b[1;3B',
  collapse: '\x1d',
};

const options = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    label: `Option ${i + 1}`,
    description: `Description ${i + 1}`,
    ...(i === 0 ? { preview: '# Preview one\n\nbody' } : {}),
    ...(i === 1 ? { recommended: true } : {}),
  }));

function setup(
  questionnaire: Questionnaire,
  rows = 40,
  signal?: AbortSignal,
  state = createState(questionnaire),
  renderTheme = theme,
) {
  const session: QuestionUISession = {
    state,
    signal,
    onStateChange: vi.fn((state) => {
      session.state = state;
    }),
  };
  const results: (QuestionResult | undefined)[] = [];
  let mounted = false;
  let dispose: (() => void) | undefined;
  const requestRender = vi.fn();
  const tui = { requestRender, terminal: { rows } } as unknown as TUI;
  const ui = createQuestionnaireUI(session)(
    tui,
    renderTheme,
    {} as KeybindingsManager,
    (r) => {
      results.push(r);
      // Pi restores the editor/unmounts the questionnaire before disposing it.
      mounted = false;
      dispose?.();
    },
  ) as ReturnType<ReturnType<typeof createQuestionnaireUI>> & {
    handleInput(d: string): void;
    render(w: number): string[];
  };
  const component = ui as unknown as {
    handleInput(d: string): void;
    render(w: number): string[];
    dispose?(): void;
  };
  dispose = () => component.dispose?.();
  mounted = results.length === 0;
  const send = (...keys: string[]) => {
    for (const key of keys) component.handleInput(key);
  };
  const text = (width = 80) => component.render(width).join('\n');
  return {
    session,
    results,
    send,
    text,
    component,
    requestRender,
    get mounted() {
      return mounted;
    },
  };
}

/** Foreground seen by the terminal, not merely the presence of an opening SGR. */
function foregroundCells(line: string): { char: string; color?: number }[] {
  const cells: { char: string; color?: number }[] = [];
  const sgr = new RegExp(`${String.fromCharCode(27)}\\[([\\d;]*)m`, 'g');
  let color: number | undefined;
  let offset = 0;
  for (const match of line.matchAll(sgr)) {
    for (const char of line.slice(offset, match.index))
      cells.push({ char, color });
    for (const code of match[1].split(';').map(Number)) {
      if (code === 0 || code === 39) color = undefined;
      else if ((code >= 30 && code <= 37) || (code >= 90 && code <= 97))
        color = code;
    }
    offset = match.index + match[0].length;
  }
  for (const char of line.slice(offset)) cells.push({ char, color });
  return cells;
}

const two: Questionnaire = {
  questions: [
    {
      header: 'First',
      question: 'Pick one',
      options: options(3),
    },
    {
      header: 'Second',
      question: 'Pick many',
      multiple: true,
      options: options(3),
    },
  ],
};

beforeAll(() => initTheme('dark'));

let kitToken: symbol | undefined;
afterEach(() => {
  if (kitToken) withdrawRenderKit(kitToken);
  kitToken = undefined;
});

const lines = (n: number, prefix = 'line') =>
  Array.from({ length: n }, (_, i) => `${prefix} ${i}`).join('\n\n');

/** Previews of 0, 3 and 40 lines plus a yes/no choice and a free-text question. */
const uneven: Questionnaire = {
  questions: [
    {
      header: 'Mixed',
      question:
        'A prompt that is long enough to wrap onto a second line at eighty columns wide.',
      options: [
        { label: 'No preview' },
        { label: 'Short', preview: lines(2) },
        { label: 'Long', preview: lines(40) },
        ...options(12),
      ],
    },
    {
      header: 'Many',
      question: 'Pick',
      multiple: true,
      options: options(3),
    },
    {
      header: 'Sure',
      question: 'Proceed?',
      options: [{ label: 'Yes' }, { label: 'No' }],
    },
    { header: 'Why', question: 'Explain' },
  ],
};

describe('questionnaire UI', () => {
  describe('single-row chrome', () => {
    const prompt = Array.from({ length: 50 }, (_, i) => `Prompt-${i}`).join(
      '\n',
    );
    const physicalRows = (frame: string[]) => frame.join('\n').split('\n');
    const expectRows = (frame: string[], width: number) => {
      expect(physicalRows(frame)).toHaveLength(frame.length);
      expect(frame.every((line) => !/[\r\n\t]/.test(line))).toBe(true);
      expect(frame.every((line) => visibleWidth(line) <= width)).toBe(true);
    };

    it.each([
      { width: 80, label: 'HEAD\nMIDDLE\nTAIL' },
      { width: 140, label: 'HEAD\nMIDDLE\nTAIL' },
      { width: 80, label: 'HEAD\r\t  MIDDLE\r\tTAIL' },
      { width: 140, label: 'HEAD\r\t  MIDDLE\r\tTAIL' },
    ])('normalizes option-note heading whitespace at $width×40 without growing the frame ($label)', ({
      width,
      label,
    }) => {
      const host = setup({
        questions: [
          {
            header: 'Choice',
            question: prompt,
            options: [{ label }],
          },
        ],
      });
      const height = host.component.render(width).length;
      expect(height).toBe(12);
      host.send('n');
      const frame = host.component.render(width);
      expect(frame).toHaveLength(height);
      expect(physicalRows(frame)).toHaveLength(height);
      expect(frame.join('\n')).toContain('Note for “HEAD MIDDLE TAIL”');
      expectRows(frame, width);
      expect(host.session.state.questions[0].options?.[0].label).toBe(label);
    });

    it.each([
      { width: 80, kit: false },
      { width: 140, kit: false },
      { width: 80, kit: true },
      { width: 140, kit: true },
    ])('normalizes multiline tab headers at $width columns (kit: $kit)', ({
      width,
      kit,
    }) => {
      if (kit) kitToken = registerRenderKit(createTestRenderKit(), {});
      const host = setup({
        questions: two.questions.map((q, i) => ({
          ...q,
          question: prompt,
          header: i === 0 ? 'First\nDetails' : 'Second\r\n\t  Details',
        })),
      });
      for (const header of ['[○ First Details]', '[○ Second Details]']) {
        const frame = host.component.render(width);
        expect(frame).toHaveLength(17);
        expect(physicalRows(frame)).toHaveLength(17);
        expect(frame[0]).toContain('Ask user');
        expect(frame[1]).toContain(header);
        expectRows(frame, width);
        host.send(KEY.tab);
      }
      const review = host.component.render(width);
      expect(review.join('\n')).toContain('First Details:');
      expect(review.join('\n')).toContain('Second Details:');
      expectRows(review, width);
    });
  });

  it('shows title, tabs, header and prompt', () => {
    const { text } = setup(two);
    const out = text();
    expect(out).toContain('Ask user');
    expect(out).toContain('First');
    expect(out).toContain('Second');
    expect(out).toContain('Review');
    expect(out).toContain('Pick one');
    expect(out).toContain('Type your own answer');
  });

  it('switches tabs with Tab, Shift+Tab and arrows, wrapping', () => {
    const { send, text } = setup(two);
    send(KEY.tab);
    expect(text()).toContain('Pick many');
    send(KEY.shiftTab);
    expect(text()).toContain('Pick one');
    send(KEY.left);
    expect(text()).toContain('Review your answers');
    send(KEY.right);
    expect(text()).toContain('Pick one');
  });

  it('never preselects the recommended option but marks it', () => {
    const { text, session } = setup(two);
    expect(text()).toContain('› 1. ○   Option 1');
    expect(text()).toContain('  2. ○ ★ Option 2');
    expect(text()).not.toContain('Option 2 ★ recommended');
    expect(session.state.answers[0].selected).toEqual([]);
  });

  it('puts recommended status in the preview header without duplicating label text', () => {
    const host = setup({
      questions: [
        {
          header: 'Choice',
          question: 'Pick',
          options: [
            { label: 'Plain' },
            {
              label: 'Better (Recommended)',
              recommended: true,
              preview: lines(40),
            },
          ],
        },
      ],
    });
    host.send('p', KEY.down);
    const out = host.text();
    expect(out).toContain('› 2. ○ ★ Better (Recommended)');
    expect(out).toMatch(/Preview · ★ Recommended \d+-\d+\/\d+/);
    expect(out).not.toContain('(Recommended) ★');
    expect(out).not.toContain('★ recommended');
  });

  it('selects with numeric shortcut and advances; reports state changes', () => {
    const { send, session, text } = setup(two);
    send('2');
    expect(session.state.answers[0].selected).toEqual([1]);
    expect(session.onStateChange).toHaveBeenCalled();
    expect(text()).toContain('Pick many');
  });

  it('selects with Enter on the focused option', () => {
    const { send, session } = setup(two);
    send(KEY.down, KEY.down, KEY.enter);
    expect(session.state.answers[0].selected).toEqual([2]);
  });

  it('toggles multi options with Space and combines with custom text', () => {
    const { send, session } = setup(two);
    send(KEY.tab, ' ', KEY.down, KEY.down, ' ');
    expect(session.state.answers[1].selected).toEqual([0, 2]);
    send(KEY.down, KEY.enter, 'h', 'i', KEY.enter);
    expect(session.state.answers[1]).toMatchObject({
      selected: [0, 2],
      customText: 'hi',
    });
  });

  it('keeps an option-note draft on Esc without dismissing', () => {
    const { send, session, results } = setup(two);
    send('n', 'o', 'k', KEY.esc);
    expect(session.state.answers[0].optionNotes).toEqual({ 0: 'ok' });
    expect(results).toEqual([]);
  });

  it.each([
    '__proto__',
    'constructor',
    'toString',
    'hasOwnProperty',
  ])('saves, reopens and dismisses a note for the label %s after a JSON round-trip', (label) => {
    const questionnaire: Questionnaire = {
      questions: [
        {
          header: 'Special',
          question: 'Pick',
          multiple: true,
          options: [{ label }, { label: 'Other option' }],
        },
      ],
    };
    const recorded = setOptionNote(
      createState(questionnaire),
      0,
      1,
      'Other note',
    );
    const restored: AnswerState = JSON.parse(JSON.stringify(recorded));
    const host = setup(questionnaire, 40, undefined, restored);
    expect(
      host
        .text()
        .split('\n')
        .find((line) => line.includes(label)),
    ).not.toContain('✎');
    expect(host.text()).not.toContain('Note:');
    host.send('n', 'n', 'o', 't', 'e', KEY.enter);
    expect(host.session.state.answers[0].optionNotes?.[0]).toBe('note');
    expect(host.text()).toContain('▸ Preview · p');
    host.send('p', KEY.shiftDown);
    expect(host.text()).toContain('Note: note');
    host.send('n');
    expect(host.text()).toContain('note');
    host.send('!', KEY.esc);
    expect(host.results).toEqual([]);
    host.send(KEY.esc);
    const details = JSON.parse(JSON.stringify(host.results[0]?.details));
    expect(details.cancelled).toBe(true);
    expect(details.questions).toEqual([]);
    expect(host.session.state.answers[0].optionNotes).toEqual({
      0: 'note!',
      1: 'Other note',
    });
  });

  it.each([
    80, 140,
  ])('wraps option labels with an aligned hanging indent at %i columns', (width) => {
    for (const recommended of [false, true]) {
      const label =
        'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon phi chi psi omega';
      const host = setup({
        questions: [
          {
            header: 'Wrap',
            question: 'Pick',
            multiple: true,
            options: [{ label, recommended }, { label: 'Other' }],
          },
        ],
      });
      const out = host.component.render(width);
      const first = out.findIndex((line) => line.includes('alpha'));
      const last = out.findIndex((line) => line.includes('omega'));
      expect(last).toBeGreaterThan(first);
      const indent = recommended ? 9 : 7;
      for (const line of out.slice(first + 1, last + 1)) {
        expect(line.slice(2)).toMatch(new RegExp(`^ {${indent}}\\S`));
      }
      const rendered = out
        .slice(first, last + 1)
        .map((line) =>
          line.slice(2 + indent, width === 140 ? 2 + 59 : -2).trim(),
        )
        .join(' ');
      expect(rendered).toBe(label);
    }
  });

  it.each([
    { width: 80, reset: 39 },
    { width: 100, reset: 39 },
    { width: 140, reset: 39 },
    { width: 80, reset: 0 },
    { width: 100, reset: 0 },
    { width: 140, reset: 0 },
  ])('colors every wrapped selected label line at $width columns with SGR $reset resets, keeping the recommendation star green', ({
    width,
    reset,
  }) => {
    const ansiTheme = {
      ...theme,
      fg: (color: string, text: string) =>
        `\x1b[${color === 'accent' ? 33 : color === 'success' ? 32 : 90}m${text}\x1b[${reset}m`,
    } as Theme;
    const label =
      'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon phi chi psi omega';
    for (const recommended of [false, true]) {
      const questionnaire: Questionnaire = {
        questions: [
          {
            header: 'Wrap',
            question: 'Pick',
            options: [
              {
                label,
                recommended,
                preview: 'Visible preview body',
              },
              { label: 'Other' },
            ],
          },
        ],
      };
      const host = setup(
        questionnaire,
        40,
        undefined,
        createState(questionnaire),
        ansiTheme,
      );
      host.component.render(width);
      if (width < 100) host.send('p');
      const frame = host.component.render(width).map(foregroundCells);
      const text = frame.map((cells) => cells.map(({ char }) => char).join(''));
      const first = text.findIndex((line) => line.includes('alpha'));
      const last = text.findIndex((line) => line.includes('omega'));
      expect(first).toBeGreaterThanOrEqual(0);
      expect(last).toBeGreaterThan(first);
      expect(text.join('\n')).toContain('Visible preview body');
      if (width >= 100) expect(text[first]).toContain('Preview');
      for (const cells of frame.slice(first, last + 1)) {
        const list = cells.slice(
          2,
          width >= 100
            ? cells.findIndex(({ char }, index) => index > 1 && char === '│')
            : -2,
        );
        const labelCells = list
          .slice(recommended ? 9 : 7)
          .filter(({ char }) => char !== ' ');
        expect(labelCells.length).toBeGreaterThan(0);
        expect(labelCells.every(({ color }) => color === 33)).toBe(true);
      }
      if (recommended)
        expect(frame[first].find(({ char }) => char === '★')?.color).toBe(32);
      host.send(KEY.down);
      const unfocused = host.component
        .render(width)
        .map(foregroundCells)
        .find((cells) => cells.some(({ char }) => char === '★'));
      if (recommended)
        expect(unfocused?.find(({ char }) => char === '★')?.color).toBe(32);
    }
  });

  it('gives spare rows to the preview and keeps two preview body rows when options overflow', () => {
    const questionnaire = (count: number): Questionnaire => ({
      questions: [
        {
          header: 'Preview',
          question: 'Pick',
          options: options(count).map((option) => ({
            ...option,
            recommended: false,
            preview: lines(40),
          })),
        },
      ],
    });
    const spare = setup(questionnaire(2));
    spare.send('p');
    expect(spare.component.render(80)).toHaveLength(18);
    expect(spare.text()).toContain('Preview 1-8/79');
    expect(spare.text()).toContain('line 3');
    const crowded = setup(questionnaire(30));
    crowded.send('p');
    expect(crowded.component.render(80)).toHaveLength(18);
    expect(crowded.text()).toContain('Preview 1-2/79');
    expect(crowded.text()).toContain('line 0');
    expect(crowded.text()).not.toContain('line 1');
  });

  it('gives the preview rows left over between whole wrapped options in a scrolling window', () => {
    const host = setup(
      {
        questions: [
          {
            header: 'Whole items',
            question: 'Pick',
            options: Array.from({ length: 30 }, (_, i) => ({
              label: `Choice ${i}\nContinuation ${i}`,
              preview: lines(40),
            })),
          },
        ],
      },
      43,
    );
    host.send('p');
    expect(host.text()).toContain('Preview 1-3/79');
    expect(host.text()).toContain('Continuation 0');
    expect(host.component.render(80)).toHaveLength(19);
  });

  it('returns unused prompt and list rows on shorter tabs to the preview without changing height', () => {
    const host = setup({
      questions: [
        {
          header: 'Long',
          question: 'One\nTwo\nThree\nFour\nFive\nSix',
          options: options(30).map((option) => ({
            ...option,
            recommended: false,
            preview: lines(40),
          })),
        },
        {
          header: 'Short',
          question: 'Pick',
          options: options(3).map((option) => ({
            ...option,
            recommended: false,
            preview: lines(40),
          })),
        },
      ],
    });
    host.send('p');
    expect(host.component.render(80)).toHaveLength(18);
    expect(host.text()).toContain('Preview 1-2/79');
    host.send(KEY.tab);
    expect(host.component.render(80)).toHaveLength(18);
    expect(host.text()).toContain('Preview 1-5/79');
  });

  it.each([
    80, 140,
  ])('keeps every row of the selected option visible in a scrolling list at %i columns', (width) => {
    const host = setup({
      questions: [
        {
          header: 'Window',
          question: 'Pick',
          multiple: true,
          options: Array.from({ length: 20 }, (_, i) => ({
            label: `Choice-${i} starts here with a deliberately long explanation that wraps across multiple lines and ends at Tail-${i}.`,
          })),
        },
      ],
    });
    for (let i = 0; i < 15; i++) {
      host.send(KEY.down);
      const out = host.text(width);
      expect(out).toContain(`Choice-${i + 1}`);
      expect(out).toContain(`Tail-${i + 1}.`);
      expect(out).toContain(`${i + 2}/21`);
    }
    host.send(KEY.up);
    expect(host.text(width)).toContain('Choice-14');
    expect(host.text(width)).toContain('Tail-14.');
  });

  it('scrolls the option list before capping a prompt that fits with the minimum preview', () => {
    const host = setup(
      {
        questions: [
          {
            header: 'Priority',
            question: Array.from(
              { length: 3 },
              (_, i) => `Prompt-row-${i}`,
            ).join('\n'),
            options: options(30),
          },
        ],
      },
      58,
    );
    host.send('p');
    const out = host.component.render(80);
    expect(out).toHaveLength(26);
    expect(out.join('\n')).toContain('Prompt-row-2');
    expect(out.join('\n')).toContain('1/31');
    expect(out.join('\n')).toContain('Preview 1-2/3');
    expect(out.join('\n')).not.toContain('Alt+↑↓');
  });

  it('shows all three prompt rows above a one-row preview at 80×58', () => {
    const promptRows = Array.from({ length: 3 }, (_, i) => `Prompt-row-${i}`);
    const host = setup(
      {
        questions: [
          {
            header: 'Priority',
            question: promptRows.join('\n'),
            options: options(30).map((option) => ({
              ...option,
              preview: 'One preview row',
            })),
          },
        ],
      },
      58,
    );
    host.send('p');
    const out = host.component.render(80);
    expect(out).toHaveLength(26);
    const body = out.map((line) => line.slice(2, -2).trim()).join('\n');
    expect(body).toContain(promptRows.join('\n'));
    expect(out.join('\n')).not.toContain('Alt+↑↓');
    expect(out.join('\n')).toContain('› 1. ○   Option 1');
    expect(out.join('\n')).toContain('1/31');
    expect(out.join('\n')).toContain('One preview row');
    host.send(KEY.down);
    expect(host.component.render(80)).toHaveLength(26);
    expect(host.text()).toContain('Prompt-row-2');
    expect(host.text()).toContain('› 2. ○ ★ Option 2');
  });

  it('shows all three prompt rows beside a complete selected option at 140×58', () => {
    const promptRows = Array.from({ length: 3 }, (_, i) => `Prompt-row-${i}`);
    const host = setup(
      {
        questions: [
          {
            header: 'Priority',
            question: promptRows.join('\n'),
            options: options(30).map((option) => ({
              ...option,
              preview: 'One preview row',
            })),
          },
        ],
      },
      58,
    );
    host.send('p');
    const out = host.component.render(140);
    expect(out).toHaveLength(26);
    const body = out.map((line) => line.slice(2, -2).trim()).join('\n');
    expect(body).toContain(promptRows.join('\n'));
    expect(out.join('\n')).not.toContain('Alt+↑↓');
    expect(out.join('\n')).toContain('› 1. ○   Option 1');
    expect(out.join('\n')).toContain('1/31');
    expect(out.join('\n')).toContain('One preview row');
    host.send(KEY.down);
    expect(host.component.render(140)).toHaveLength(26);
    expect(host.text(140)).toContain('Prompt-row-2');
    expect(host.text(140)).toContain('› 2. ○ ★ Option 2');
  });

  it.each([
    80, 140,
  ])('shows a fitting active prompt despite a six-row label on another tab at %i columns', (width) => {
    const promptRows = Array.from(
      { length: 3 },
      (_, i) => `Active-prompt-${i}`,
    );
    const labelRows = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth'];
    const host = setup(
      {
        questions: [
          {
            header: 'Prompt',
            question: promptRows.join('\n'),
            options: options(30),
          },
          {
            header: 'Label',
            question: 'Pick',
            options: [
              {
                label: labelRows.join('\n'),
                preview: lines(40),
              },
              { label: 'Short' },
            ],
          },
        ],
      },
      58,
    );
    host.component.render(width);
    if (width < 100) host.send('p');
    const height = host.component.render(width).length;
    expect(height).toBe(26);
    for (const keys of [[], [KEY.down], ['n'], [KEY.esc, KEY.up]]) {
      host.send(...keys);
      const frame = host.component.render(width);
      expect(frame).toHaveLength(height);
      const body = frame.map((line) => line.slice(2, -2).trim()).join('\n');
      expect(body).toContain(promptRows.join('\n'));
      expect(frame.join('\n')).not.toContain('Alt+↑↓');
    }
    host.send(KEY.tab);
    const labelFrame = host.component.render(width);
    expect(labelFrame).toHaveLength(height);
    for (const row of labelRows) expect(labelFrame.join('\n')).toContain(row);
    for (const keys of [[KEY.down], ['n'], [KEY.esc, KEY.tab], [KEY.tab]]) {
      host.send(...keys);
      expect(host.component.render(width)).toHaveLength(height);
    }
    expect(host.text(width)).toContain('Active-prompt-2');
    expect(host.text(width)).not.toContain('Alt+↑↓');
  });

  it.each([
    16, 21,
  ])('keeps a fitting three-row prompt pinned despite Alt+arrows at 80×%i', (rows) => {
    const host = setup(
      {
        questions: [
          {
            header: 'Prompt',
            question: ['A', 'B', 'C']
              .map((letter, i) => `${letter.repeat(70)}_TAIL${i}`)
              .join('\n'),
            options: options(3),
          },
        ],
      },
      rows,
    );
    const height = host.component.render(80).length;
    expect(host.text()).not.toContain('Alt+↑↓');
    const frames: string[] = [];
    for (let i = 0; i < 12; i++) {
      const frame = host.component.render(80);
      expect(frame).toHaveLength(height);
      expect(frame.every((line) => visibleWidth(line) <= 80)).toBe(true);
      frames.push(frame.join('\n'));
      host.send(KEY.altDown);
    }
    for (const tail of ['_TAIL0', '_TAIL1', '_TAIL2']) {
      expect(frames.join('\n')).toContain(tail);
    }
  });

  it.each([
    'options',
    'review',
    'text',
    'custom',
    'optionNote',
  ])('collapses to one row, ignores input and restores the exact %s state', (mode) => {
    const host = setup({
      questions: [
        {
          ...two.questions[0],
          question: Array.from({ length: 50 }, (_, i) => `Prompt-${i}`).join(
            '\n',
          ),
          options: options(30).map((option) => ({
            ...option,
            preview: lines(40),
          })),
        },
        { header: 'Text', question: 'Explain' },
      ],
    });
    if (mode === 'options') {
      for (let i = 0; i < 20; i++) host.send(KEY.down);
      host.send(KEY.altDown, KEY.shiftDown);
    } else if (mode === 'review') host.send(KEY.tab, KEY.tab, KEY.down);
    else if (mode === 'text') host.send(KEY.tab, 'draft', KEY.left);
    else if (mode === 'custom') {
      for (let i = 0; i < 30; i++) host.send(KEY.down);
      host.send(KEY.enter, 'draft', KEY.left);
    } else host.send('n', 'draft', KEY.left);
    const before = host.component.render(80);
    const state = host.session.state;
    host.requestRender.mockClear();
    host.send(KEY.collapse);
    const collapsed = host.component.render(80);
    expect(collapsed).toEqual([' Ask user · Ctrl+] expand']);
    expect(visibleWidth(host.component.render(20)[0])).toBeLessThanOrEqual(20);
    host.send(
      KEY.down,
      KEY.tab,
      KEY.enter,
      '1',
      'ignored',
      KEY.altDown,
      KEY.right,
    );
    expect(host.component.render(80)).toEqual(collapsed);
    expect(host.results).toEqual([]);
    expect(host.session.state).toBe(state);
    host.send(KEY.collapse);
    expect(host.component.render(80)).toEqual(before);
    expect(host.requestRender).toHaveBeenCalledTimes(2);
  });

  it('toggles only once per Kitty key press, ignoring repeats and releases', () => {
    const host = setup(two);
    host.send('\x1b[93;5u', '\x1b[93;5:2u', '\x1b[93;5:3u');
    expect(host.component.render(80)).toHaveLength(1);
    host.send('\x1b[93;5u', '\x1b[93;5:3u');
    expect(host.component.render(80).length).toBeGreaterThan(1);
  });

  it('leaves collapsed Esc to the editor; expanded Esc keeps a draft before cancelling', () => {
    const host = setup(two);
    host.send('1', 'n', 'draft', KEY.collapse, KEY.esc);
    expect(host.results).toEqual([]);
    host.send(KEY.collapse, KEY.esc);
    expect(host.results).toEqual([]);
    expect(host.session.state.answers[1].optionNotes?.[0]).toBe('draft');
    host.send(KEY.esc);
    expect(host.results[0]?.details.cancelled).toBe(true);
    expect(host.results[0]?.details.questions).toEqual([]);
    expect(host.results).toHaveLength(1);
  });

  it('keeps the selected option and height cap even when a tiny terminal cannot fit the normal minimums', () => {
    const host = setup(
      {
        questions: [
          {
            header: 'Tiny',
            question: 'Pick',
            options: options(30),
          },
        ],
      },
      16,
    );
    expect(() => host.component.render(80)).not.toThrow();
    const out = host.component.render(80);
    expect(out.length).toBeLessThanOrEqual(12);
    expect(out.join('\n')).toContain('› 1. ○   Option 1');
    expect(out.join('\n')).toContain('1/31 ↓');
    host.send(KEY.down);
    expect(host.text()).toContain('› 2. ○ ★ Option 2');
  });

  it('keeps all three selected label rows visible at 80×16 without growing the frame', () => {
    const host = setup(
      {
        questions: [
          {
            header: 'Tiny',
            question: 'Pick',
            options: [{ label: 'Short' }, { label: 'HEAD\nMIDDLE\nTAIL' }],
          },
        ],
      },
      16,
    );
    expect(host.component.render(80)).toHaveLength(11);
    host.send(KEY.down);
    const out = host.component.render(80);
    const first = out.findIndex((line) => line.includes('› 2. ○ HEAD'));
    expect(first).toBeGreaterThanOrEqual(0);
    expect(
      out.slice(first, first + 3).map((line) => line.slice(2, -2).trim()),
    ).toEqual(['› 2. ○ HEAD', 'MIDDLE', 'TAIL']);
    expect(out).toHaveLength(11);
    host.send(KEY.up, KEY.down);
    expect(host.text()).toContain('TAIL');
    expect(host.component.render(80)).toHaveLength(11);
  });

  it('keeps all four selected label rows visible at 80×21 without growing the frame', () => {
    const host = setup(
      {
        questions: [
          {
            header: 'Tiny',
            question: 'Pick',
            options: [
              { label: 'Short' },
              { label: 'HEAD\nMIDDLE-ONE\nMIDDLE-TWO\nTAIL' },
            ],
          },
        ],
      },
      21,
    );
    expect(host.component.render(80)).toHaveLength(12);
    host.send(KEY.down);
    const out = host.component.render(80);
    const first = out.findIndex((line) => line.includes('› 2. ○ HEAD'));
    expect(first).toBeGreaterThanOrEqual(0);
    expect(
      out.slice(first, first + 4).map((line) => line.slice(2, -2).trim()),
    ).toEqual(['› 2. ○ HEAD', 'MIDDLE-ONE', 'MIDDLE-TWO', 'TAIL']);
    expect(out).toHaveLength(12);
    host.send(KEY.up, KEY.down);
    expect(host.text()).toContain('TAIL');
    expect(host.component.render(80)).toHaveLength(12);
  });

  it('marks the last visible label row when the selected label cannot fit below the pinned prompt', () => {
    const host = setup(
      {
        questions: [
          {
            header: 'Tiny',
            question: 'Prompt-first\nPrompt-last',
            options: [
              { label: 'Short' },
              {
                label:
                  'HEAD\nMIDDLE-ONE\nMIDDLE-TWO\nMIDDLE-THREE\nMIDDLE-FOUR\nMIDDLE-FIVE\nTAIL',
              },
            ],
          },
        ],
      },
      16,
    );
    const height = host.component.render(80).length;
    host.send(KEY.down);
    expect(() => host.component.render(80)).not.toThrow();
    const out = host.component.render(80);
    const first = out.findIndex((line) => line.includes('› 2. ○ HEAD'));
    expect(first).toBeGreaterThanOrEqual(0);
    expect(
      out.slice(first, first + 5).map((line) => line.slice(2, -2).trim()),
    ).toEqual([
      '› 2. ○ HEAD',
      'MIDDLE-ONE',
      'MIDDLE-TWO',
      'MIDDLE-THREE',
      'MIDDLE-FOUR…',
    ]);
    expect(out.join('\n')).toContain('Prompt-first');
    expect(out.join('\n')).not.toContain('TAIL');
    expect(out).toHaveLength(height);
    expect(out.length).toBeLessThanOrEqual(12);
    host.send(KEY.altDown);
    expect(host.text()).toContain('Prompt-last');
    expect(host.component.render(80)).toHaveLength(height);
    host.send(KEY.up, KEY.down);
    expect(host.text()).toContain('MIDDLE-FOUR…');
    expect(host.component.render(80)).toHaveLength(height);
  });

  it.each([
    { kind: 'multiline', label: 'Head\nTail' },
    {
      kind: 'wrapped',
      label:
        'Head starts here with a deliberately long explanation that wraps across multiple lines and continues with additional context before the selected option finally ends at Tail.',
    },
  ])('prioritizes every row of a selected $kind label over preview rows at 80×21', ({
    label,
  }) => {
    const host = setup(
      {
        questions: [
          {
            header: 'Tiny',
            question: 'Pick',
            options: [
              { label: 'Short' },
              { label, preview: 'Preview-body-content' },
            ],
          },
        ],
      },
      21,
    );
    const height = host.component.render(80).length;
    host.send(KEY.down);
    const out = host.component.render(80);
    const first = out.findIndex((line) => line.includes('Head'));
    const last = out.findIndex((line) => line.includes('Tail'));
    expect(last).toBeGreaterThan(first);
    expect(
      out
        .slice(first, last + 1)
        .map((line) => line.slice(9, -2).trim())
        .join(' '),
    ).toBe(label.replace('\n', ' '));
    expect(out.join('\n')).not.toContain('Preview-body-content');
    expect(out).toHaveLength(height);
    expect(out.length).toBeLessThanOrEqual(13);
    host.send(KEY.up, KEY.down);
    expect(host.text()).toContain('Tail');
    expect(host.component.render(80)).toHaveLength(height);
  });

  it('windows 30 options and keeps the cursor visible', () => {
    const q: Questionnaire = {
      questions: [
        {
          header: 'Big',
          question: 'p',
          options: options(30),
        },
      ],
    };
    const { send, text, component } = setup(q);
    const first = component.render(80);
    expect(first.length).toBeLessThan(40);
    expect(text()).toContain('Option 1');
    expect(text()).not.toContain('Option 30');
    for (let i = 0; i < 29; i++) send(KEY.down);
    const out = text();
    expect(out).toContain('Option 30');
    expect(out).not.toContain('Option 1 ');
    expect(out).toContain('30/31');
  });

  it('starts narrow previews collapsed, toggles with p, and preserves that choice across tabs but not instances', () => {
    const questionnaire: Questionnaire = {
      questions: two.questions.map((question) => ({
        ...question,
        options: [{ label: 'Details', preview: lines(20) }, { label: 'Plain' }],
      })),
    };
    const host = setup(questionnaire, 100);
    const collapsed = host.component.render(80);
    expect(collapsed).toHaveLength(15);
    expect(collapsed.join('\n')).toContain('▸ Preview · p');
    expect(collapsed.join('\n')).not.toContain('line 0');
    host.send('p');
    const expanded = host.component.render(80);
    expect(expanded).toHaveLength(45);
    expect(expanded.join('\n')).toContain('line 0');
    host.send(KEY.tab);
    expect(host.component.render(80)).toHaveLength(45);
    expect(host.text()).toContain('line 0');
    host.send('p');
    expect(host.component.render(80)).toHaveLength(collapsed.length);
    host.send(KEY.down);
    expect(host.text()).not.toContain('▸ Preview');
    expect(host.component.render(80)).toHaveLength(collapsed.length);
    expect(setup(questionnaire, 100).text()).toContain('▸ Preview · p');
    const wide = host.component.render(140);
    host.send('p');
    expect(host.component.render(140)).toEqual(wide);
    expect(host.text(140)).toContain('Preview');
  });

  it('places the preview below at 80 columns and beside at 140', () => {
    const { component, send } = setup(two);
    send('p');
    const narrow = component.render(80);
    const optionRow = narrow.findIndex((l) => l.includes('Option 1'));
    const previewRow = narrow.findIndex((l) => l.includes('Preview one'));
    expect(previewRow).toBeGreaterThan(optionRow);
    // Only the two frame sides: no list/preview column separator.
    expect(narrow[optionRow].split('│')).toHaveLength(3);
    const wide = component.render(140);
    const line = wide.find((l) => l.includes('Option 1'));
    expect(line).toContain('Preview');
    expect(
      wide.findIndex((l) => l.includes('Preview one')),
    ).toBeLessThanOrEqual(wide.findIndex((l) => l.includes('Option 3')));
    for (const width of [80, 140]) {
      for (const l of component.render(width)) {
        expect(visibleWidth(l)).toBeLessThanOrEqual(width);
      }
    }
  });

  it('shows description when the option has no preview and scrolls long previews', () => {
    const long = Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n\n');
    const q: Questionnaire = {
      questions: [
        {
          header: 'P',
          question: 'p',
          options: [
            { label: 'X', preview: long },
            { label: 'Y', description: 'Plain description' },
          ],
        },
      ],
    };
    const { send, text } = setup(q);
    send('p');
    expect(text()).not.toContain('line 39');
    send(KEY.pageDown);
    expect(text()).not.toContain('line 0\n');
    expect(text()).toContain('↓');
    send(KEY.down);
    expect(text()).toContain('Plain description');
  });

  it.each([
    80, 140,
  ])('scrolls a 15-line preview to its last line with Shift+arrows and brackets at %i columns', (width) => {
    const q: Questionnaire = {
      questions: [
        {
          header: 'P',
          question: 'p',
          options: [{ label: 'X', preview: lines(8) }, { label: 'Y' }],
        },
      ],
    };
    for (const key of [KEY.shiftDown, ']']) {
      const { send, component } = setup(q, 24);
      const joined = () => component.render(width).join('\n');
      component.render(width);
      if (width < 100) send('p');
      const before = component.render(width);
      expect(joined()).toMatch(/↓ \d+ more/);
      expect(joined()).not.toContain('line 7');
      for (let i = 0; i < 20; i++) send(key);
      const after = component.render(width);
      expect(after.join('\n')).toContain('line 7');
      expect(after.join('\n')).not.toMatch(/↓ \d+ more/);
      expect(after.join('\n')).toMatch(/↑ \d+ more/);
      expect(after.length).toBe(before.length);
      send(KEY.shiftUp);
      expect(joined()).toContain('↓ 1 more');
    }
  });

  it('single question submits directly; a question without options is editor-only', () => {
    const { send, results } = setup({
      questions: [
        {
          header: 'One',
          question: 'p',
          options: options(2),
        },
      ],
    });
    send('1');
    expect(results[0]?.details.questions[0].selected).toEqual([
      { label: 'Option 1' },
    ]);
    expect(results[0]?.details.cancelled).toBe(false);
    const t = setup({
      questions: [{ header: 'T', question: 'p' }],
    });
    expect(t.text()).not.toContain('1.');
    t.send('h', 'e', 'y', KEY.enter);
    expect(t.results[0]?.details.questions[0].customText).toBe('hey');
  });

  it.each([
    { mode: 'text', width: 80 },
    { mode: 'text', width: 140 },
    { mode: 'custom', width: 80 },
    { mode: 'custom', width: 140 },
    { mode: 'optionNote', width: 80 },
    { mode: 'optionNote', width: 140 },
  ])('keeps the $mode draft and native borders visible under a long prompt at $width×40 without changing height', ({
    mode,
    width,
  }) => {
    const host = setup({
      questions: [
        {
          header: 'Draft',
          question: Array.from({ length: 50 }, (_, i) => `Prompt-${i}`).join(
            '\n',
          ),
          ...(mode === 'text' ? {} : { options: options(1) }),
        },
        two.questions[1],
      ],
    });
    const openKeys =
      mode === 'text' ? [] : mode === 'custom' ? [KEY.down, KEY.enter] : ['n'];
    const height = host.component.render(width).length;
    host.send(...openKeys, 'VISIBLE-DRAFT');
    const frame = host.component.render(width);
    expect(frame.join('\n')).toContain('VISIBLE-DRAFT');
    const cursorRow = frame.findIndex((line) => line.includes(CURSOR_MARKER));
    expect(cursorRow).toBeGreaterThan(0);
    for (const border of [frame[cursorRow - 1], frame[cursorRow + 1]]) {
      expect(border.slice(2, -2).trim()).toMatch(/^─+$/);
    }
    expect(frame).toHaveLength(height);
    host.send(KEY.esc, KEY.tab);
    expect(host.component.render(width)).toHaveLength(height);
    host.send(KEY.shiftTab, ...(mode === 'text' ? [KEY.enter] : openKeys));
    expect(host.text(width)).toContain('VISIBLE-DRAFT');
    expect(host.component.render(width)).toHaveLength(height);
  });

  it.each([
    { width: 80, rows: 40 },
    { width: 140, rows: 40 },
    { width: 80, rows: 16 },
    { width: 140, rows: 16 },
  ])('keeps the cursor line of a tall draft visible instead of its tail at $width×$rows', ({
    width,
    rows,
  }) => {
    const host = setup(
      {
        questions: [
          {
            header: 'Draft',
            question: Array.from({ length: 50 }, (_, i) => `Prompt-${i}`).join(
              '\n',
            ),
          },
        ],
      },
      rows,
    );
    const height = host.component.render(width).length;
    for (let i = 0; i < 20; i++) {
      host.send(`Draft-${i}`, ...(i < 19 ? [KEY.shiftEnter] : []));
    }
    for (let i = 0; i < 18; i++) host.send(KEY.up);
    host.send('VISIBLE-DRAFT');
    const frame = host.component.render(width);
    expect(frame.join('\n')).toContain('VISIBLE-DRAFT');
    const cursorRow = frame.findIndex((line) => line.includes(CURSOR_MARKER));
    expect(cursorRow).toBeGreaterThan(0);
    for (const border of [frame[cursorRow - 1], frame[cursorRow + 1]]) {
      expect(border.slice(2, -2).trim()).toMatch(/^─.*─$/);
    }
    expect(frame).toHaveLength(height);
    expect(frame.every((line) => visibleWidth(line) <= width)).toBe(true);
    host.send(KEY.esc);
    expect(host.component.render(width)).toHaveLength(height);
  });

  it('review shows skipped questions and still submits', () => {
    const { send, text, results } = setup(two);
    send(KEY.tab, KEY.tab);
    const out = text();
    expect(out).toContain('First: skipped');
    send(KEY.down, KEY.down, KEY.enter);
    expect(results[0]?.details.cancelled).toBe(false);
    expect(results[0]?.content[0].text).toContain('"Pick one"="Unanswered"');
  });

  it('review: back to edit jumps to the first unanswered question; cancel discards answers', () => {
    const { send, text, results } = setup(two);
    send(KEY.tab, KEY.tab, KEY.down, KEY.down, KEY.down, KEY.enter);
    expect(text()).toContain('Pick one');
    send('1');
    send(KEY.tab, KEY.down, KEY.down, KEY.down, KEY.down, KEY.enter);
    expect(results[0]?.details.cancelled).toBe(true);
    expect(results[0]?.details.questions).toEqual([]);
  });

  it('Esc outside editors cancels and discards recorded answers', () => {
    const { send, results } = setup(two);
    send('1', KEY.esc);
    expect(results).toHaveLength(1);
    expect(results[0]?.details.cancelled).toBe(true);
    expect(results[0]?.details.questions).toEqual([]);
  });

  it('abort completes native teardown once, discarding answers and leaving the component inert', () => {
    const controller = new AbortController();
    const addListener = vi.spyOn(controller.signal, 'addEventListener');
    const removeListener = vi.spyOn(controller.signal, 'removeEventListener');
    const host = setup(two, 40, controller.signal);
    host.send('1');
    const recorded = host.session.state;
    expect(host.mounted).toBe(true);

    controller.abort();

    expect(host.results).toHaveLength(1);
    expect(host.results[0]?.details).toMatchObject({
      cancelled: true,
      error: 'aborted',
      questions: [],
    });
    expect(host.mounted).toBe(false);
    expect(removeListener).toHaveBeenCalledWith(
      'abort',
      addListener.mock.calls[0][1],
    );
    host.send('2', KEY.enter, KEY.esc);
    controller.abort();
    expect(host.session.state).toBe(recorded);
    expect(host.results).toHaveLength(1);
  });

  it('submission removes the abort listener and a later abort cannot replace the submitted result', () => {
    const controller = new AbortController();
    const addListener = vi.spyOn(controller.signal, 'addEventListener');
    const removeListener = vi.spyOn(controller.signal, 'removeEventListener');
    const host = setup(
      { questions: [two.questions[0]] },
      40,
      controller.signal,
    );
    host.send('1');
    const submitted = host.results[0];
    const recorded = host.session.state;
    expect(submitted?.details.cancelled).toBe(false);
    expect(removeListener).toHaveBeenCalledWith(
      'abort',
      addListener.mock.calls[0][1],
    );

    controller.abort();
    host.send('2', KEY.esc);

    expect(host.results).toEqual([submitted]);
    expect(submitted?.details.error).toBeUndefined();
    expect(host.session.state).toBe(recorded);
    expect(host.mounted).toBe(false);
  });

  it('an already-aborted session completes before the native host can mount it', () => {
    const controller = new AbortController();
    controller.abort();

    const host = setup(two, 40, controller.signal);

    expect(host.results).toHaveLength(1);
    expect(host.results[0]?.details).toMatchObject({
      cancelled: true,
      error: 'aborted',
    });
    expect(host.mounted).toBe(false);
    host.send('1', KEY.esc);
    expect(host.results).toHaveLength(1);
    expect(host.session.state.answers[0].selected).toEqual([]);
  });

  it.each([
    'cancel',
    'dispose',
  ] as const)('%s removes the abort listener and prevents later input or abort completion', (action) => {
    const controller = new AbortController();
    const addListener = vi.spyOn(controller.signal, 'addEventListener');
    const removeListener = vi.spyOn(controller.signal, 'removeEventListener');
    const host = setup(two, 40, controller.signal);
    host.send('1');
    const recorded = host.session.state;
    if (action === 'cancel') host.send(KEY.esc);
    else host.component.dispose?.();
    const completed = [...host.results];
    expect(removeListener).toHaveBeenCalledWith(
      'abort',
      addListener.mock.calls[0][1],
    );
    if (action === 'cancel') {
      expect(completed[0]?.details.cancelled).toBe(true);
      expect(completed[0]?.details.error).toBeUndefined();
    } else expect(completed).toEqual([]);

    controller.abort();
    host.send('2', KEY.esc);

    expect(host.results).toEqual(completed);
    expect(host.session.state).toBe(recorded);
  });

  it('bounds large-questionnaire layout work and reuses it while navigating', () => {
    const questionCount = 200;
    const optionCount = 300;
    const questions = Array.from({ length: questionCount }, (_, i) => ({
      header: `H${i}`,
      question: 'p',
      options: options(optionCount),
    }));
    const state = createState({ questions });
    let labelReads = 0;
    let previewReads = 0;
    // Observe real content access after createState's structured clone. Getters
    // return the original data; wrapping, markdown and layout still run normally.
    for (const question of state.questions) {
      for (const option of question.options ?? []) {
        const { label, preview } = option;
        Object.defineProperties(option, {
          label: {
            get: () => {
              labelReads++;
              return label;
            },
          },
          preview: {
            get: () => {
              previewReads++;
              return preview;
            },
          },
        });
      }
    }
    const { component, send } = setup({ questions }, 40, undefined, state);
    const markdownRender = vi.spyOn(Markdown.prototype, 'render');
    const first = component.render(120);
    // Shared previews should be measured once, not once per option. Allow one
    // additional focused render after the bounded persistent cache evicts it.
    expect(markdownRender.mock.calls.length).toBeLessThanOrEqual(
      optionCount + 1,
    );
    markdownRender.mockRestore();
    expect(first).toHaveLength(18);
    expect(first.join('\n')).toContain('› 1. ○   Option 1');
    // Cold geometry may scan all options, but only a bounded number of times.
    // A wall-clock budget here conflated 60,000-option setup with navigation
    // and failed on shared CI runners. Count work instead of machine speed.
    const totalOptions = questionCount * optionCount;
    expect(labelReads).toBeGreaterThan(0);
    expect(labelReads).toBeLessThanOrEqual(2 * totalOptions);
    expect(previewReads).toBeGreaterThan(0);
    expect(previewReads).toBeLessThanOrEqual(2 * totalOptions);

    for (let i = 1; i < 20; i++) {
      labelReads = 0;
      previewReads = 0;
      send(KEY.down);
      const frame = component.render(120);
      expect(frame).toHaveLength(first.length);
      expect(
        frame.some(
          (line) => line.includes('›') && line.includes(` Option ${i + 1} `),
        ),
      ).toBe(true);
      // Navigation can scan the active list, not every question's options.
      // Allow up to three label passes and a handful of focused preview reads.
      expect(labelReads).toBeLessThanOrEqual(3 * optionCount);
      expect(previewReads).toBeLessThanOrEqual(6);
    }
  });

  describe('frame', () => {
    it('draws the kit frame when a render kit is registered at render time', () => {
      const host = setup(two);
      expect(host.text()).toContain('╭── Ask user');
      kitToken = registerRenderKit(createTestRenderKit(), {});
      const out = host.component.render(80);
      expect(out[0]).toBe('╭─ Ask user');
      expect(out.some((l) => l.startsWith('├─ 0/2 answered'))).toBe(true);
      expect(out.at(-1)).toBe('╰─');
      expect(out.join('\n')).toContain('Esc cancel');
    });

    it.each([
      5, 6, 8, 24, 80, 100, 140,
    ])('spans the frame with the separator above hints at %i columns, natively and with the theme kit', (width) => {
      for (const kit of [false, true]) {
        if (kit) kitToken = registerRenderKit(createRenderKit({}), {});
        const frame = setup(two)
          .component.render(width)
          .map(stripTerminalSequences);
        const separator = frame.at(-3);
        expect(separator).toMatch(/^├─+┤$/);
        expect(visibleWidth(separator ?? '')).toBe(width);
        expect(separator?.length).toBe(frame.at(-1)?.length);
      }
    });

    it('falls back to a native rounded frame, dividers and a hint row without a kit', () => {
      const out = setup(two).component.render(80);
      expect(out[0]).toMatch(/^╭── Ask user ─+╮$/);
      expect(out.filter((l) => l.startsWith('├'))).toHaveLength(2);
      expect(out.at(-1)).toMatch(/^╰─+╯$/);
      expect(out.filter((l) => l.startsWith('│ Enter select'))).toHaveLength(1);
      for (const l of out) expect(visibleWidth(l)).toBe(80);
    });

    it.each([
      80, 140,
    ])('keeps one height across options, tabs and editors at %i columns', (width) => {
      for (const kit of [false, true]) {
        if (kit) kitToken = registerRenderKit(createTestRenderKit(), {});
        const host = setup(uneven, 40);
        const heights = new Set<number>();
        const seen = () => heights.add(host.component.render(width).length);
        seen();
        for (let i = 0; i < 14; i++) {
          host.send(KEY.down);
          seen();
        }
        host.send(KEY.pageDown);
        seen();
        host.send('n');
        seen();
        host.send('a', 'b', KEY.enter, 'N', 'c', KEY.esc);
        seen();
        for (let i = 0; i < 5; i++) {
          host.send(KEY.tab);
          seen();
        }
        expect(heights.size).toBe(1);
        expect([...heights][0]).toBeGreaterThanOrEqual(16);
        expect([...heights][0]).toBeLessThanOrEqual(18);
        if (kit) {
          withdrawRenderKit(kitToken as symbol);
          kitToken = undefined;
        }
      }
    });

    it.each([
      'single',
      'text',
    ] as const)('fits a short %s question without a baseline or six-row content floor, reserving its editor', (type) => {
      const host = setup(
        {
          questions: [
            {
              header: 'Hidden single tab',
              question: 'Pick',
              ...(type === 'single' ? { options: [{ label: 'A' }] } : {}),
            },
          ],
        },
        100,
      );
      const initial = host.component.render(200);
      expect(initial).toHaveLength(10);
      expect(initial[0]).toContain('Ask user');
      expect(initial.join('\n')).not.toContain('Hidden single tab');
      expect(initial.join('\n')).not.toContain('0/1 answered');
      expect(initial.filter((line) => line.startsWith('├'))).toHaveLength(1);
      if (type === 'single') host.send('n');
      host.send('p', KEY.shiftEnter, 'more text');
      const editing = host.component.render(200);
      expect(editing).toHaveLength(10);
      expect(editing.join('\n')).toContain(CURSOR_MARKER);
      expect(editing.join('\n')).toContain('more text');
      host.send(KEY.esc);
      expect(host.component.render(200)).toHaveLength(10);
    });

    it('clips priority-ordered hints to one row and keeps the multi-question chrome', () => {
      const host = setup(two);
      const narrow = host.component.render(48);
      expect(narrow[1]).toContain('First');
      expect(narrow[2]).toContain('0/2 answered');
      expect(narrow.at(-3)).toMatch(/^├─+┤$/);
      expect(narrow.at(-2)).toContain('Enter select · ↑↓ move · Esc cancel');
      const wide = host.component.render(500);
      expect(wide.at(-2)).toContain('1-9 pick');
      expect(wide.at(-2)).toContain('n note');
      expect(wide.at(-2)).toContain('Ctrl+] collapse');
      expect(wide.filter((line) => line.includes('Enter select'))).toHaveLength(
        1,
      );
    });

    it('caps content-heavy questionnaires at 45% of terminal rows', () => {
      const height = (rows: number) =>
        setup(uneven, rows).component.render(140).length;
      expect(height(40)).toBe(18);
      expect(height(60)).toBe(27);
      expect(height(100)).toBe(45);
    });
  });
});

it('omits the compact preview row entirely when options have no preview content', () => {
  const host = setup(
    {
      questions: [
        {
          header: 'Plain',
          question: 'Pick',
          allowCustom: false,
          options: options(5).map(({ label }) => ({ label })),
        },
      ],
    },
    100,
  );
  expect(host.component.render(48)).toHaveLength(11);
  expect(host.text(48)).not.toContain('Preview');
  expect(host.text(48)).not.toContain('No description');
  host.send('n', 'note', KEY.esc);
  expect(host.component.render(48)).toHaveLength(11);
  expect(host.text(48)).toContain('▸ Preview · p');
});

it.each([
  'text',
  'custom',
  'optionNote',
] as const)('types p normally in the %s editor without expanding previews or resizing', (mode) => {
  const host = setup(
    {
      questions: [
        {
          header: 'Draft',
          question: 'Pick',
          ...(mode === 'text' ? {} : { options: options(1) }),
        },
      ],
    },
    100,
  );
  const height = host.component.render(48).length;
  if (mode === 'custom') host.send(KEY.down, KEY.enter);
  else if (mode === 'optionNote') host.send('n');
  host.send('p', KEY.shiftEnter, 'p');
  expect(host.component.render(48)).toHaveLength(height);
  host.send(KEY.esc);
  const answer = host.session.state.answers[0];
  const value =
    mode === 'optionNote' ? answer.optionNotes?.[0] : answer.customText;
  expect(value).toBe('p\np');
  expect(host.component.render(48)).toHaveLength(height);
  if (mode === 'optionNote') {
    expect(host.text(48)).toContain('▸ Preview · p');
    expect(host.text(48)).not.toContain('Preview one');
  }
});

it('caps a pinned prompt at three rows with ellipsis and leaves Alt+arrows to the editor when there is no context', () => {
  const host = setup(
    {
      questions: [
        {
          header: 'Long',
          question: 'First\nSecond\nThird\nFourth',
          options: options(3),
        },
      ],
    },
    100,
  );
  const frame = host.component.render(80);
  expect(frame[1]).toContain('First');
  expect(frame[3]).toContain('Third…');
  expect(frame[4]).toContain('Option 1');
  host.send(KEY.altDown);
  expect(host.component.render(80)).toEqual(frame);
});

it.each([
  0, 1, 4, 8, 11,
])('never exceeds an extremely small terminal of %i rows', (rows) => {
  const host = setup(
    {
      questions: [
        {
          header: 'Tiny',
          question: 'Pinned',
        },
      ],
    },
    rows,
  );
  expect(host.component.render(80).length).toBeLessThanOrEqual(rows);
  host.send('p', KEY.shiftEnter, 'draft');
  expect(host.component.render(80).length).toBeLessThanOrEqual(rows);
});

it('disables the custom-answer row and keyboard activation when allowCustom is false', () => {
  const ui = setup({
    questions: [
      {
        header: 'Approval',
        question: 'Allow?',
        allowCustom: false,
        options: [{ label: 'Allow' }, { label: 'Decline' }],
      },
    ],
  });
  expect(ui.text()).not.toContain(CONTROLS.typeOwn);
  ui.send('3');
  expect(ui.text()).not.toContain(CONTROLS.typeOwn);
  ui.send(KEY.down, KEY.down, KEY.enter);
  expect(ui.results[0]?.details.questions[0].selected).toEqual([
    { label: 'Decline' },
  ]);
  expect(ui.results[0]?.details.questions[0].customText).toBeUndefined();
});
