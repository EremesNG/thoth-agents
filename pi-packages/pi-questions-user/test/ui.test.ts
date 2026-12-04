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
    invalidate(): void;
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
      expect(height).toBe(18);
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
      for (const header of ['First Details', 'Second Details']) {
        const frame = host.component.render(width);
        expect(frame).toHaveLength(18);
        expect(physicalRows(frame)).toHaveLength(18);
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
    expect(out).toContain('Submit');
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
    expect(text()).toContain('› 1. Option 1');
    expect(text()).toContain('  2. Option 2  ★ recommended');
    expect(session.state.answers[0].selected).toEqual([]);
  });

  it('badges every recommended option without preselecting any', () => {
    const host = setup({
      questions: [
        {
          header: 'Extras',
          question: 'Pick',
          multiple: true,
          options: [
            { label: 'Docs', recommended: true },
            { label: 'Plain' },
            { label: 'Tests', recommended: true },
          ],
        },
      ],
    });
    const out = host.text(40);
    expect(out).toContain('[ ] Docs  ★ recommended');
    expect(out).toContain('[ ] Tests  ★ recommended');
    expect(out).not.toContain('Plain  ★');
    expect(host.session.state.answers[0].selected).toEqual([]);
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
    expect(host.text()).toContain('✎ Other note (not sent)');
    host.send('n', 'n', 'o', 't', 'e', KEY.enter);
    expect(host.session.state.answers[0].optionNotes?.[0]).toBe('note');
    expect(host.text()).toContain('✎ note');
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
    40, 80, 120,
  ])('wraps option labels with an aligned hanging indent at %i columns', (width) => {
    const label =
      'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon phi chi psi omega';
    const host = setup({
      questions: [
        {
          header: 'Wrap',
          question: 'Pick',
          multiple: true,
          options: [{ label }, { label: 'Other' }],
        },
      ],
    });
    const out = host.component.render(width);
    const first = out.findIndex((line) => line.includes('alpha'));
    const last = out.findIndex((line) => line.includes('omega'));
    expect(first).toBeGreaterThanOrEqual(0);
    expect(last).toBeGreaterThanOrEqual(first);
    for (const line of out.slice(first + 1, last + 1))
      expect(line.slice(2)).toMatch(/^ {9}\S/);
    expect(
      out
        .slice(first, last + 1)
        .map((line) => line.slice(11, -2).trim())
        .join(' '),
    ).toBe(label);
  });

  it.each([
    { width: 40, reset: 39 },
    { width: 120, reset: 39 },
    { width: 40, reset: 0 },
    { width: 120, reset: 0 },
  ])('colors every wrapped focused label line at $width columns with SGR $reset resets, keeping the recommendation badge green', ({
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
    const questionnaire: Questionnaire = {
      questions: [
        {
          header: 'Wrap',
          question: 'Pick',
          options: [{ label, recommended: true }, { label: 'Other' }],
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
    const frame = host.component.render(width).map(foregroundCells);
    const text = frame.map((cells) => cells.map(({ char }) => char).join(''));
    const first = text.findIndex((line) => line.includes('alpha'));
    const last = text.findIndex((line) => line.includes('omega'));
    expect(first).toBeGreaterThanOrEqual(0);
    for (const [offset, cells] of frame.slice(first, last + 1).entries()) {
      const badge = text[first + offset].indexOf('★');
      const labelCells = cells
        .slice(7, badge < 0 ? -2 : badge)
        .filter(({ char }) => char !== ' ');
      expect(labelCells.every(({ color }) => color === 33)).toBe(true);
    }
    const star = (cells: ReturnType<typeof foregroundCells>[]) =>
      cells.flat().find(({ char }) => char === '★')?.color;
    expect(star(frame)).toBe(32);
    host.send(KEY.down);
    expect(star(host.component.render(width).map(foregroundCells))).toBe(32);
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
    expect(out.join('\n')).toContain('›  1. Option 1');
    expect(out.join('\n')).toContain('↓ 1/31');
    host.send(KEY.down);
    expect(host.text()).toContain('›  2. Option 2');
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
    const height = host.component.render(80).length;
    host.send(KEY.down);
    const out = host.component.render(80);
    const first = out.findIndex((line) => line.includes('› 2. HEAD'));
    expect(first).toBeGreaterThanOrEqual(0);
    expect(
      out.slice(first, first + 3).map((line) => line.slice(2, -2).trim()),
    ).toEqual(['› 2. HEAD', 'MIDDLE', 'TAIL']);
    expect(out).toHaveLength(height);
    host.send(KEY.up, KEY.down);
    expect(host.text()).toContain('TAIL');
    expect(host.component.render(80)).toHaveLength(height);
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
    const height = host.component.render(80).length;
    host.send(KEY.down);
    const out = host.component.render(80);
    const first = out.findIndex((line) => line.includes('› 2. HEAD'));
    expect(first).toBeGreaterThanOrEqual(0);
    expect(
      out.slice(first, first + 4).map((line) => line.slice(2, -2).trim()),
    ).toEqual(['› 2. HEAD', 'MIDDLE-ONE', 'MIDDLE-TWO', 'TAIL']);
    expect(out).toHaveLength(height);
    host.send(KEY.up, KEY.down);
    expect(host.text()).toContain('TAIL');
    expect(host.component.render(80)).toHaveLength(height);
  });

  it('marks a label that cannot fit a tiny terminal without growing the frame', () => {
    const label = Array.from({ length: 12 }, (_, i) => `Row-${i}`).join('\n');
    const host = setup(
      {
        questions: [
          {
            header: 'Tiny',
            question: 'Pick',
            options: [{ label: 'Short' }, { label }],
          },
        ],
      },
      12,
    );
    const height = host.component.render(40).length;
    host.send(KEY.down);
    const out = host.component.render(40);
    expect(out.join('\n')).toContain('› 2. Row-0');
    expect(out.join('\n')).toContain('…');
    expect(out).toHaveLength(height);
    expect(height).toBeLessThanOrEqual(12);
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
        .map((line) => line.slice(7, -2).trim())
        .join(' '),
    ).toBe(label.replace('\n', ' '));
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
    expect(text()).not.toContain('line 39');
    send(KEY.pageDown);
    expect(text()).not.toContain('line 0\n');
    expect(text()).toContain('↓');
    send(KEY.down);
    expect(text()).toContain('Plain description');
  });

  it.each([
    40, 120,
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
      const before = component.render(width);
      expect(joined()).toMatch(/Preview 1-\d+\/15 ↓ \[ \] scroll/);
      expect(joined()).not.toContain('line 7');
      for (let i = 0; i < 20; i++) send(key);
      const after = component.render(width);
      expect(after.join('\n')).toContain('line 7');
      expect(after.join('\n')).not.toContain('↓ [ ]');
      expect(after.join('\n')).toContain('↑ [ ] scroll');
      expect(after.length).toBe(before.length);
      send(KEY.shiftUp);
      expect(joined()).toContain('↑↓ [ ] scroll');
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

  it('lists "Header: answer" on the Submit tab and submits with Enter', () => {
    const { send, text, results } = setup(two);
    send(KEY.tab, KEY.tab);
    const out = text();
    expect(out).toContain('Review your answers');
    expect(out).toContain('First: (not answered)');
    expect(out).toContain('Second: (not answered)');
    expect(out).toContain('⇆ tab  enter submit  esc dismiss');
    send(KEY.enter);
    expect(results[0]?.details.cancelled).toBe(false);
    expect(results[0]?.content[0].text).toContain('"Pick one"="Unanswered"');
  });

  it('returns from the Submit tab to edit, and Esc there discards answers', () => {
    const { send, text, results } = setup(two);
    send('1', KEY.tab);
    expect(text()).toContain('First: Option 1');
    send(KEY.shiftTab);
    expect(text()).toContain('Pick many');
    send(KEY.tab, KEY.esc);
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
    expect(first.join('\n')).toContain('›   1. Option 1');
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
      expect(out.filter((l) => l.startsWith('├'))).toHaveLength(1);
      expect(out.at(-1)).toBe('╰─');
      expect(out.join('\n')).toContain('esc dismiss');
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
      expect(out.filter((l) => l.startsWith('├'))).toHaveLength(1);
      expect(out.at(-1)).toMatch(/^╰─+╯$/);
      expect(out.at(-2)).toContain('enter select');
      for (const l of out) expect(visibleWidth(l)).toBe(80);
    });

    it.each([
      80, 140,
    ])('keeps one height across tabs, cursor moves and editors at %i columns', (width) => {
      for (const kit of [false, true]) {
        if (kit) kitToken = registerRenderKit(createTestRenderKit(), {});
        const host = setup(uneven, 40);
        const height = () => host.component.render(width).length;
        const first = height();
        for (let i = 0; i < 14; i++) {
          host.send(KEY.down);
          expect(height()).toBe(first);
        }
        host.send(KEY.pageDown);
        expect(height()).toBe(first);
        host.send('n');
        expect(height()).toBe(first);
        host.send(KEY.esc);
        for (let i = 0; i < 5; i++) {
          host.send(KEY.tab);
          expect(height()).toBe(first);
        }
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
      expect(initial.length).toBeLessThanOrEqual(10);
      expect(initial[0]).toContain('Ask user');
      expect(initial.join('\n')).not.toContain('Hidden single tab');
      expect(initial.join('\n')).not.toContain('Submit');
      expect(initial.filter((line) => line.startsWith('├'))).toHaveLength(1);
      if (type === 'single') host.send('n');
      host.send('p', KEY.shiftEnter, 'more text');
      const editing = host.component.render(200);
      expect(editing).toHaveLength(initial.length);
      expect(editing.join('\n')).toContain(CURSOR_MARKER);
      expect(editing.join('\n')).toContain('more text');
      host.send(KEY.esc);
      expect(host.component.render(200)).toHaveLength(initial.length);
    });

    it('keeps whole key hints, dropping the least important when narrow', () => {
      const host = setup(two);
      const narrow = host.component.render(40).at(-2);
      for (const hint of ['↑↓', 'enter select', 'esc', '?'])
        expect(narrow).toContain(hint);
      const wide = host.component.render(200).at(-2);
      expect(wide).toContain('1-9 pick');
      expect(wide).toContain('n note');
      expect(wide).toContain('ctrl+] hide');
    });

    it('caps content-heavy questionnaires at 45% of terminal rows', () => {
      const height = (rows: number) =>
        setup(uneven, rows).component.render(140).length;
      expect(height(40)).toBe(18);
      expect(height(60)).toBe(27);
      // Only a bounded part of the long preview counts towards the height.
      expect(height(100)).toBeGreaterThan(27);
      expect(height(100)).toBeLessThanOrEqual(45);
    });
  });
});

it.each([
  'text',
  'custom',
  'optionNote',
] as const)('types p normally in the %s editor without resizing', (mode) => {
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

const release: Questionnaire = {
  questions: [
    {
      header: 'Strategy',
      question:
        'Which release strategy should we use for the next minor version?',
      options: [
        {
          label: 'Staged rollout',
          description: 'Publish to the next tag first, then promote.',
          preview: 'npm publish --tag next',
          recommended: true,
        },
        {
          label: 'Direct release',
          description: 'Publish straight to latest.',
          preview: 'npm publish',
        },
      ],
    },
    {
      header: 'Extras',
      question: 'Which extras should ship with it?',
      multiple: true,
      options: [
        { label: 'Changelog', recommended: true },
        { label: 'Migration guide', recommended: true },
        { label: 'Announcement' },
      ],
    },
    { header: 'Owner', question: 'Who signs off?', options: options(2) },
  ],
};

describe('narrow-first layout', () => {
  it.each([
    40, 80, 120,
  ])('shows question, focused option, preview and footer unclipped at %i columns', (width) => {
    const host = setup(release, 40);
    const out = host.component.render(width);
    for (const line of out)
      expect(visibleWidth(line)).toBeLessThanOrEqual(width);
    const flat = out
      .map((line) => line.slice(2, -2).trim())
      .join(' ')
      .replace(/\s+/g, ' ');
    expect(flat).toContain(release.questions[0].question);
    expect(flat).toContain('› 1. Staged rollout');
    expect(flat).toContain('★ recommended');
    expect(flat).toContain('Publish to the next tag first, then promote.');
    expect(flat).toContain('── Preview');
    expect(flat).toContain('npm publish --tag next');
    for (const hint of ['↑↓', 'enter select', 'esc'])
      expect(flat).toContain(hint);
    // One layout: the preview always sits under the options.
    expect(out.findIndex((l) => l.includes('── Preview'))).toBeGreaterThan(
      out.findIndex((l) => l.includes('Direct release')),
    );
  });

  it.each([
    28, 40,
  ])('shows that more options exist while keeping the preview on a 40×%i terminal', (rows) => {
    const host = setup(release, rows);
    host.send(' ', 'n', 'after QA', KEY.enter);
    const out = host.text(40);
    expect(out).toContain('› 1. Staged rollout ✓');
    expect(out).toMatch(/Direct release|↓ 1\/3/);
    expect(out).toMatch(/── (Preview|Details)/);
    if (rows === 40) expect(out).toContain('3. Type your own answer');
  });

  it('collapses tabs that cannot fit into a question locator and Review', () => {
    const host = setup(
      {
        questions: release.questions.map((q, i) => ({
          ...q,
          header: `Long header number ${i}`,
        })),
      },
      40,
    );
    expect(host.text(40)).toContain('‹ Question 1 of 3');
    expect(host.text(120)).toContain('Long header number 0');
    host.send(KEY.left);
    expect(host.text(40)).toContain('‹ Review ›');
  });

  it('keeps a long question fully reachable with the scroll keys on a phone-sized terminal', () => {
    const words = Array.from({ length: 90 }, (_, i) => `w${i}`);
    const host = setup(
      {
        questions: [
          { header: 'Long', question: words.join(' '), options: options(2) },
        ],
      },
      20,
    );
    expect(host.text(40)).toContain('[ ] scroll');
    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const frame = host.component.render(40);
      expect(frame.length).toBeLessThanOrEqual(12);
      expect(frame.join('\n')).toContain('› 1. Option 1');
      for (const word of frame.join(' ').match(/\bw\d+\b/g) ?? [])
        seen.add(word);
      host.send(KEY.shiftDown);
    }
    expect(seen.size).toBe(words.length);
  });

  it('moves a description that cannot sit under its option into a scrollable pane', () => {
    const words = Array.from({ length: 80 }, (_, i) => `d${i}`);
    const host = setup(
      {
        questions: [
          {
            header: 'Long',
            question: 'Pick',
            options: [{ label: 'Only', description: words.join(' ') }],
          },
        ],
      },
      20,
    );
    expect(host.text(40)).toContain('── Details');
    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) {
      for (const word of host.text(40).match(/\bd\d+\b/g) ?? []) seen.add(word);
      host.send(KEY.shiftDown);
    }
    expect(seen.size).toBe(words.length);
  });

  it('scrolls a long Submit tab instead of cutting answers off', () => {
    const host = setup(
      {
        questions: Array.from({ length: 20 }, (_, i) => ({
          header: `Q${i}`,
          question: 'Pick',
          options: options(1),
        })),
      },
      20,
    );
    host.send(KEY.left);
    expect(host.text(40)).not.toContain('Q19:');
    for (let i = 0; i < 30; i++) {
      host.component.render(40);
      host.send(KEY.down);
    }
    expect(host.text(40)).toContain('Q19: (not answered)');
  });

  it('keeps an approval preview readable and its position while moving between options', () => {
    const preview = Array.from({ length: 30 }, (_, i) => `cmd-${i};`).join(
      '\n\n',
    );
    const host = setup(
      {
        questions: [
          {
            header: 'Codex approval',
            question: 'Codex wants to run a command outside the sandbox',
            allowCustom: false,
            options: ['Allow once', 'Decline'].map((label) => ({
              label,
              preview,
            })),
          },
        ],
      },
      30,
    );
    expect(host.text(40)).toContain('cmd-0;');
    expect(host.text(40)).not.toContain(CONTROLS.typeOwn);
    expect(host.text(40)).not.toContain('n note');
    host.send(']');
    const position = host.text(40).match(/Preview \d+-\d+/)?.[0];
    expect(position).not.toMatch(/Preview 1-/);
    host.send(KEY.down);
    expect(host.text(40)).toContain(position);
    host.send('n');
    expect(host.text(40)).not.toContain('Note for');
    host.send(KEY.enter);
    expect(host.results[0]?.details.questions[0].selected).toEqual([
      { label: 'Decline' },
    ]);
  });
});

describe('option notes reach the model', () => {
  it('picks a single-choice option when a note is written and sends both', () => {
    const host = setup({ questions: [release.questions[0]] });
    host.send(KEY.down, 'n', 'ship friday', KEY.enter);
    expect(host.results).toEqual([]);
    expect(host.text(40)).toContain('Direct release ✓');
    expect(host.text(40)).toContain('✎ ship friday');
    host.send(KEY.enter);
    expect(host.results[0]?.content[0].text).toContain(
      '="Direct release (note: ship friday)"',
    );
  });

  it('adds a note to the already selected option of a multi-question form', () => {
    const host = setup(release);
    host.send(' ', 'n', 'after QA', KEY.enter, KEY.left, KEY.enter);
    expect(host.results[0]?.content[0].text).toContain(
      '="Staged rollout (note: after QA)"',
    );
  });

  it('sends a separate note for each multi-select option', () => {
    const host = setup({ questions: [release.questions[1]] });
    host.send(' ', 'n', 'keep short', KEY.enter);
    host.send(KEY.down, 'n', 'with examples', KEY.esc);
    host.send(KEY.down, 'n', 'blog only', KEY.enter);
    expect(host.session.state.answers[0].selected).toEqual([0, 1, 2]);
    host.send(KEY.enter);
    expect(host.text(80)).toContain('Review your answers');
    host.send(KEY.enter);
    expect(host.results[0]?.content[0].text).toContain(
      '="Changelog (note: keep short), Migration guide (note: with examples), Announcement (note: blog only)"',
    );
  });

  it('marks the note of an unchecked option as not sent', () => {
    const host = setup({ questions: [release.questions[1]] });
    host.send('n', 'later', KEY.enter, ' ');
    expect(host.text(40)).toContain('✎ later (not sent)');
  });

  it('leaves the answer alone when an empty note or own answer is dismissed', () => {
    const host = setup(release);
    host.send(' ', KEY.down, 'n', KEY.esc);
    expect(host.session.state.answers[0].selected).toEqual([0]);
    host.send(KEY.down, KEY.enter, KEY.esc);
    expect(host.session.state.answers[0].selected).toEqual([0]);
    expect(host.results).toEqual([]);
  });

  it('has no question-level note: n on the own-answer row does nothing', () => {
    const host = setup({ questions: [release.questions[0]] });
    host.send(KEY.down, KEY.down, 'n');
    expect(host.text(80)).not.toContain('Note for');
    expect(host.text(80)).not.toContain(CURSOR_MARKER);
  });
});

describe('Submit tab', () => {
  it('confirms a lone multi-select question on Submit', () => {
    const host = setup({ questions: [release.questions[1]] });
    host.send('1', '3', KEY.enter);
    expect(host.results).toEqual([]);
    expect(host.text(80)).toContain('Extras: Changelog, Announcement');
    host.send(KEY.enter);
    expect(host.results).toHaveLength(1);
  });

  it('submits a lone single-choice question as soon as it is selected', () => {
    const host = setup({ questions: [release.questions[0]] });
    expect(host.text(80)).not.toContain('Submit');
    expect(host.text(80)).toContain('enter submit');
    host.send(KEY.enter);
    expect(host.results).toHaveLength(1);
  });

  it('opens the own-answer editor from its number', () => {
    const host = setup({ questions: [release.questions[0]] });
    host.send('3', 'canary', KEY.enter);
    expect(host.results[0]?.details.questions[0].customText).toBe('canary');
  });
});

/** The questionnaire the user tried live: short choices, then previews. */
const live: Questionnaire = {
  questions: [
    {
      header: 'Test type',
      question: 'Which kind of test do you want?',
      options: [
        { label: 'Live', description: 'Real questions', recommended: true },
        { label: 'Automated', description: 'Vitest' },
        { label: 'Both', description: 'Tests, then demo' },
      ],
    },
    {
      header: 'Features',
      question: 'Which features do you want to exercise?',
      multiple: true,
      options: [
        { label: 'Single choice', recommended: true },
        { label: 'Multi choice', recommended: true },
        {
          label: 'Markdown preview',
          description: 'Detail pane per option',
          preview:
            '### Sample\n\n- Item **one**\n- Item two\n\n```ts\nconst x = 1;\n```',
        },
        { label: 'Free text', description: 'Question without options' },
      ],
    },
  ],
};

const marked = {
  ...theme,
  bg: (_c: string, t: string) => `\x1b[7m${t}\x1b[27m`,
} as Theme;

const inner = (frame: string[]) =>
  frame.map((line) => stripTerminalSequences(line).slice(2, -2).trimEnd());

/** Every tab of `live` in order: both questions and Submit. */
function eachTab(host: ReturnType<typeof setup>, width: number) {
  return [0, 1, 2].map(() => {
    const frame = host.component.render(width);
    host.send(KEY.tab);
    return inner(frame);
  });
}

describe('one height for the whole questionnaire', () => {
  it.each([
    { width: 40, rows: 30 },
    { width: 40, rows: 40 },
    { width: 145, rows: 40 },
    { width: 145, rows: 80 },
  ])('never changes across tabs, cursor moves, views or answers at $width×$rows', ({
    width,
    rows,
  }) => {
    const host = setup(live, rows);
    const height = host.component.render(width).length;
    const same = () =>
      expect(host.component.render(width)).toHaveLength(height);
    for (let tab = 0; tab < 3; tab++) {
      for (let i = 0; i < 6; i++) {
        host.send(KEY.down);
        same();
      }
      host.send(KEY.tab);
      same();
    }
    host.send('1', KEY.shiftTab, 'n', 'a', KEY.shiftEnter, 'b', KEY.shiftEnter);
    same();
    host.send('c', KEY.esc);
    same();
    host.send('p');
    same();
    host.send('?');
    same();
    host.send(KEY.esc, KEY.tab, ' ', KEY.down, ' ', KEY.tab);
    same();
    host.component.invalidate();
    same();
  });

  it('counts only a bounded part of a long preview', () => {
    const height = (preview: string) =>
      setup(
        {
          questions: [
            { header: 'A', question: 'p', options: [{ label: 'x', preview }] },
            { header: 'B', question: 'p', options: [{ label: 'y' }] },
          ],
        },
        100,
      ).component.render(80).length;
    expect(height(lines(40))).toBe(height(lines(8)));
    expect(height(lines(40))).toBeLessThanOrEqual(18);
  });

  it.each([
    { width: 40, rows: 30, blank: false },
    { width: 40, rows: 40, blank: true },
    { width: 145, rows: 40, blank: true },
  ])('spaces every tab by the same rule at $width×$rows', ({
    width,
    rows,
    blank,
  }) => {
    const [first, features, review] = eachTab(setup(live, rows), width);
    for (const frame of [first, features, review])
      expect(frame[2] === '').toBe(blank);
    for (const frame of [first, features]) {
      const option = frame.findIndex((row) => /^[› ] +1\. /.test(row));
      expect(frame[option - 1] === '').toBe(blank);
    }
    const heading = review.indexOf(CONTROLS.reviewHeading);
    expect(review[heading + 1] === '').toBe(blank);
  });
});
describe('tabs and rhythm', () => {
  it('highlights the active tab without bracket markers, spaced from the question and options', () => {
    const host = setup(live, 40, undefined, createState(live), marked);
    const frame = host.component.render(120);
    expect(frame[1]).toContain('\x1b[7m Test type \x1b[27m');
    expect(frame.join('\n')).not.toContain('[Test type]');
    expect(inner(frame).slice(2, 5)).toEqual([
      '',
      'Which kind of test do you want?',
      '',
    ]);
  });
});

describe('options before preview', () => {
  it.each([
    { width: 40, rows: 30 },
    { width: 40, rows: 40 },
    { width: 120, rows: 30 },
  ])('shows all five rows on every cursor position at $width×$rows', ({
    width,
    rows,
  }) => {
    const host = setup(live, rows);
    host.send(KEY.tab);
    for (let i = 0; i < 5; i++) {
      const out = host.text(width);
      for (const label of [
        'Single choice',
        'Multi choice',
        'Markdown preview',
        'Free text',
        'Type your own answer',
      ])
        expect(out).toContain(label);
      expect(out).not.toMatch(/[↑↓ ]{2} \d\/5/);
      host.send(KEY.down);
    }
  });

  it('collapses a preview with no room and opens it in full with p', () => {
    const host = setup(live, 24);
    host.send(KEY.tab, KEY.down, KEY.down);
    const closed = host.component.render(40);
    expect(closed.join('\n')).toContain('Type your own answer');
    expect(closed.join('\n')).toMatch(/── (Preview|Details) ▸ p to open/);
    host.send('p');
    const open = host.component.render(40);
    expect(open).toHaveLength(closed.length);
    expect(open.join('\n')).toContain('› 3. [ ] Markdown preview');
    expect(stripTerminalSequences(open.join('\n'))).toContain('### Sample');
    for (let i = 0; i < 20; i++) {
      host.component.render(40);
      host.send(KEY.down);
    }
    expect(stripTerminalSequences(host.text(40))).toContain('const x = 1;');
    host.send(KEY.esc);
    expect(host.results).toEqual([]);
    expect(host.component.render(40)).toEqual(closed);
    host.send('p', KEY.enter);
    expect(host.session.state.answers[1].selected).toEqual([]);
    expect(host.component.render(40)).toEqual(closed);
  });
});

describe('narrow footer', () => {
  const footer = (frame: string[]) => inner(frame).at(-2);

  it('shows one line of essentials with a contextual key at 40 columns', () => {
    const host = setup(live, 40);
    expect(footer(host.component.render(40))).toBe(
      '↑↓  enter select  n note  esc  ?',
    );
    host.send(KEY.tab);
    const multi = host.component.render(40);
    expect(footer(multi)).toBe('↑↓  space toggle  enter next  esc  ?');
    expect(multi.at(-3)).toMatch(/^├─+┤$/);
    host.send(KEY.tab);
    expect(footer(host.component.render(40))).toBe(
      '⇆ tab  enter submit  esc  ?',
    );
  });

  it('lists every key behind ?, and the next key only closes the list', () => {
    const host = setup(live, 40);
    const before = host.component.render(40);
    host.send('?');
    const help = host.component.render(40);
    expect(help).toHaveLength(before.length);
    for (const key of ['↑↓', 'enter', 'esc', '⇆', '1-9', 'x', 'n', 'ctrl+]'])
      expect(help.join('\n')).toContain(key);
    expect(footer(help)).toBe('any key back');
    host.send(KEY.esc);
    expect(host.results).toEqual([]);
    expect(host.component.render(40)).toEqual(before);
  });

  it('keeps the full hint row on wide panels', () => {
    expect(footer(setup(live, 40).component.render(120))).toContain(
      'ctrl+] hide',
    );
  });
});
