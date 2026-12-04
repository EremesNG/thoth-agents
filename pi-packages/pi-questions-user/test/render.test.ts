import { validateToolArguments } from '@earendil-works/pi-ai';
import type { Theme } from '@earendil-works/pi-coding-agent';
import { stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui';
import type { RenderCardOptions } from '@thoth-agents/pi-core';
import { registerRenderKit, withdrawRenderKit } from '@thoth-agents/pi-core';
import { createTestRenderKit } from '@thoth-agents/pi-core/testing';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assertCollected,
  renderChain,
} from '../../pi-core/test/helpers/render-chain.js';
import { createRenderKit } from '../../pi-thoth-theme/src/render-kit/index.ts';
import {
  buildResult,
  createState,
  selectOption,
  setCustomText,
  setOptionNote,
  toggleOption,
} from '../src/answers.js';
import { createQuestionTool } from '../src/index.js';
import { createQuestionRenderers, summarizeResult } from '../src/render.js';

// biome-ignore lint/suspicious/noControlCharactersInRegex: strips SGR
const strip = (text: string) => text.replace(/\[[0-9;]*m/g, '');
const summarize = (
  details: Parameters<typeof summarizeResult>[0],
  options?: Parameters<typeof summarizeResult>[2],
) => {
  const result = summarizeResult(details, '', options);
  return { ...result, rows: result.rows.map(strip) };
};

const theme = {
  fg: (_c: string, t: string) => t,
  bg: (_c: string, t: string) => t,
  bold: (t: string) => t,
} as unknown as Theme;

const questionnaire = {
  questions: [
    {
      header: 'Approach',
      question: 'p',
      options: [{ label: 'Safe' }],
    },
    { header: 'Why', question: 'p' },
    { header: 'Skipme', question: 'p' },
  ],
};

function answered() {
  let state = createState(questionnaire);
  state = selectOption(state, 0, 0);
  state = setOptionNote(state, 0, 0, 'careful');
  state = setCustomText(state, 1, 'because');
  return state;
}

const context = (extra: Record<string, unknown> = {}) =>
  ({
    state: {},
    isPartial: false,
    isError: false,
    executionStarted: true,
    ...extra,
  }) as never;

let token: symbol | undefined;
afterEach(() => {
  if (token) withdrawRenderKit(token);
  token = undefined;
});

it.each([
  'call',
  'result',
])('question %s releases previous components', async (slot) => {
  const { renderCall, renderResult } = createQuestionRenderers();
  if (!renderCall || !renderResult) throw new Error('missing renderers');
  const state = {};
  const { latest, previous } = renderChain((lastComponent) => {
    const ctx = context({ state, lastComponent });
    return slot === 'call'
      ? renderCall(questionnaire, theme, ctx)
      : renderResult(
          buildResult(answered()),
          { expanded: true, isPartial: false },
          theme,
          ctx,
        );
  });
  await assertCollected(previous);
  expect(latest.render(80).length).toBeGreaterThan(0);
});

describe('question renderers', () => {
  it('summarizes single, custom, notes and skipped answers', () => {
    const done = summarize(buildResult(answered()).details);
    expect(done.status).toBe('completed');
    expect(done.rows).toEqual([
      '✓ Approach: Safe',
      '  ✎ Safe: careful',
      '✓ Why: “because”',
      '– Skipme: (not answered)',
    ]);
  });

  it('joins multi picks with custom text and lists option notes', () => {
    let state = createState({
      questions: [
        {
          header: 'Pick',
          question: 'p',
          multiple: true,
          options: [{ label: 'Alpha' }, { label: 'Beta' }],
        },
      ],
    });
    state = toggleOption(state, 0, 0);
    state = toggleOption(state, 0, 1);
    state = setCustomText(state, 0, 'more');
    state = setOptionNote(state, 0, 0, 'because');
    expect(summarize(buildResult(state).details).rows).toEqual([
      '✓ Pick: Alpha, Beta, “more”',
      '  ✎ Alpha: because',
    ]);
  });

  it('discards partial answers when cancelled and reports it as status', () => {
    const cancelled = summarize(
      buildResult(answered(), { cancelled: true }).details,
    );
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.cancelled).toBe('Cancelled');
    expect(cancelled.rows).toEqual([]);
  });

  it('reports errors on one line and plain text without details', () => {
    const failed = summarize(
      buildResult(answered(), { error: 'no_ui' }).details,
    );
    expect(failed.status).toBe('failed');
    expect(failed.rows[0]).toBe('✗ Error: no_ui');
    expect(summarizeResult(undefined, 'boom')).toEqual({
      status: 'failed',
      rows: ['boom'],
    });
  });

  it('splits and wraps plain multi-line text without details to the width', () => {
    const text =
      'Validation failed for tool "ask_user_question":\n  - question: must be a string\n\nReceived arguments:\n{ "questions": [ { "header": "Vista previa", "question": false } ] }';
    const { rows } = summarizeResult(undefined, text, { width: 30 });
    expect(rows.length).toBeGreaterThan(5);
    for (const row of rows) {
      expect(row).not.toContain('\n');
      expect(visibleWidth(row)).toBeLessThanOrEqual(30);
    }
    expect(rows.slice(0, 2)).toEqual([
      'Validation failed for tool',
      '"ask_user_question":',
    ]);
  });

  it('renders a validation failure inside the kit card, one line per row', () => {
    const seen: string[][] = [];
    const base = createTestRenderKit();
    token = registerRenderKit(
      {
        ...base,
        card(theme, options: RenderCardOptions, width) {
          const body = options.body;
          seen.push([
            ...(typeof body === 'function' ? body(width) : (body ?? [])),
          ]);
          return base.card(theme, options, width);
        },
      },
      {},
    );
    const renderers = createQuestionRenderers();
    renderers
      .renderResult?.(
        {
          content: [
            {
              type: 'text',
              text: 'Validation failed:\n  - question: must be a string',
            },
          ],
          // pi-agent-core createErrorToolResult: SDK failures carry empty details.
          details: {} as never,
        },
        { expanded: true, isPartial: false },
        theme,
        context({ isError: true }),
      )
      ?.render(40);
    expect(seen.at(-1)).toEqual([
      'Validation failed:',
      '  - question: must be a string',
    ]);
  });

  it.each([
    false,
    true,
  ])('renders a real Pi question validation error at mobile width (kit: %s)', (kit) => {
    if (kit) token = registerRenderKit(createTestRenderKit(), {});
    const tool = createQuestionTool();
    let message = '';
    try {
      validateToolArguments(tool, {
        type: 'toolCall',
        id: 'invalid-question',
        name: tool.name,
        arguments: {
          questions: [
            {
              header: 'Plan',
            },
          ],
        },
      });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('questions.0.question: missing');
    const frame = tool
      .renderResult?.(
        {
          content: [{ type: 'text', text: message }],
          details: {} as never,
        },
        { expanded: true, isPartial: false },
        theme,
        context({ isError: true }),
      )
      ?.render(48);
    expect(frame?.length).toBeGreaterThan(0);
    for (const row of frame ?? []) {
      expect(row).not.toContain('\n');
      expect(visibleWidth(row)).toBeLessThanOrEqual(48);
    }
    expect(frame?.join(' ')).toContain('missing');
  });

  it('wraps a long note collapsed, adding prompts when expanded', () => {
    const state = setOptionNote(
      selectOption(
        createState({
          questions: [
            {
              header: 'Approach',
              question: 'Which approach should we take?',
              options: [{ label: 'Safe' }],
            },
          ],
        }),
        0,
        0,
      ),
      0,
      0,
      'one two three four five six seven eight',
    );
    const details = buildResult(state).details;
    const collapsed = summarize(details, { width: 24 }).rows;
    expect(collapsed).toEqual([
      '✓ Approach: Safe',
      '  ✎ Safe: one two three',
      '    four five six seven',
      '    eight',
    ]);
    const expanded = summarize(details, { width: 24, expanded: true }).rows;
    expect(expanded[0]).toBe('Which approach should we');
    expect(expanded[1]).toBe('take?');
    expect(expanded.slice(2)).toEqual([
      '✓ Approach: Safe',
      '  ✎ Safe: one two three',
      '    four five six seven',
      '    eight',
    ]);
  });

  it('keeps long headers whole when there is room; narrow widths never overflow', () => {
    const state = createState({
      questions: [{ header: 'A very long header indeed', question: 'p' }],
    });
    const details = buildResult(state).details;
    expect(summarize(details).rows).toEqual([
      '– A very long header indeed: (not answered)',
    ]);
    for (const width of [1, 3, 6, 12, 40])
      for (const expanded of [false, true])
        for (const row of summarize(details, { width, expanded }).rows)
          expect(visibleWidth(row)).toBeLessThanOrEqual(width);
  });

  it.each([40, 80, 120])('matches the review screen at %i columns', (width) => {
    const { rows } = summarize(buildResult(answered()).details, {
      width,
      expanded: true,
    });
    expect(rows).toContain('✓ Approach: Safe');
    expect(rows).toContain('– Skipme: (not answered)');
    for (const row of rows)
      expect(visibleWidth(row)).toBeLessThanOrEqual(width);
  });

  it('falls back to a native padded box: pending line, then title plus answers once', () => {
    const renderers = createQuestionRenderers();
    const call = renderers.renderCall?.(
      questionnaire as never,
      theme,
      context({ isPartial: true }),
    );
    const callText = call?.render(60).join('\n');
    expect(callText).toContain('Ask user');
    expect(callText).toContain('? Approach · ? Why · ? Skipme');
    expect(callText).not.toContain('questions:');
    const ctx = context();
    const answeredCall = renderers.renderCall?.(
      questionnaire as never,
      theme,
      ctx,
    );
    const result = renderers.renderResult?.(
      buildResult(answered()),
      { expanded: false, isPartial: false },
      theme,
      ctx,
    );
    const out = result?.render(60).join('\n');
    expect(out).toContain('✓ Approach: Safe');
    expect(out).toContain('✓ Why: “because”');
    expect(out).not.toContain('╭');
    const settled = answeredCall?.render(60).join('\n');
    expect(settled).toContain('Ask user');
    expect(settled).not.toContain('?');
    expect(settled).not.toContain('Safe');
  });

  it('always uses the fixed English title', () => {
    const call = createQuestionRenderers().renderCall?.(
      { questions: questionnaire.questions } as never,
      theme,
      context({ isPartial: true }),
    );
    const text = call?.render(60).join('\n') ?? '';
    expect(text).toContain('Ask user');
    expect(text).not.toContain('Ask user ·');
  });

  it('renders through the pi-core kit: one block and a cancelled footer without answers', () => {
    const renderers = createQuestionRenderers();
    const ctx = context();
    const result = renderers.renderResult?.(
      buildResult(answered(), { cancelled: true }),
      { expanded: true, isPartial: false },
      theme,
      ctx,
    );
    expect(result?.render(60).join('\n')).not.toContain('╰');
    // Same component instance picks the kit up on the next render.
    token = registerRenderKit(createTestRenderKit(), {});
    result?.invalidate();
    const out = result?.render(60).join('\n') ?? '';
    expect(out).toContain('╰');
    expect(out).not.toContain('Safe');
    expect(out).toContain('✗');
    expect(out).toContain('Cancelled');
    const call = renderers.renderCall?.(questionnaire as never, theme, ctx);
    const top = call?.render(60).join('\n') ?? '';
    expect(top).toContain('╭─ Ask user');
    expect(top).not.toContain('Safe');
    expect(top).not.toContain('╰');
  });

  it('shows prompts only when expanded through the kit', () => {
    token = registerRenderKit(createTestRenderKit(), {});
    const make = (expanded: boolean) =>
      createQuestionRenderers()
        .renderResult?.(
          buildResult(answered()),
          { expanded, isPartial: false },
          theme,
          context(),
        )
        .render(60)
        .join('\n') ?? '';
    expect(make(false)).not.toContain('p\n✓ Approach');
    expect(make(true)).toContain('p\n✓ Approach');
  });

  it.each([
    {
      name: 'a custom binding',
      key: 'ctrl+e',
      expected: '… 2 more lines · ctrl+e to expand',
    },
    { name: 'an unbound action', key: '', expected: '… 2 more lines' },
  ])('resolves the KIT expansion hint for $name', ({ key, expected }) => {
    token = registerRenderKit(createTestRenderKit(), {});
    const state = createState({
      questions: Array.from({ length: 26 }, (_, index) => ({
        header: `Q${index}`,
        question: 'Answer?',
      })),
    });
    const result = createQuestionRenderers()
      .renderResult?.(
        buildResult(state),
        { expanded: false, isPartial: false },
        theme,
        context({
          keyText: (action: string) =>
            action === 'app.tools.expand' ? key : 'wrong action',
        }),
      )
      .render(100);
    expect(result?.slice(24)).toEqual([expected, '╰─ ✓']);
  });

  it('marks error results', () => {
    const renderers = createQuestionRenderers();
    const result = renderers.renderResult?.(
      buildResult(createState(questionnaire), { error: 'invalid_questions' }),
      { expanded: false, isPartial: false },
      theme,
      context({ isError: true }),
    );
    expect(result?.render(60).join('\n')).toContain(
      '✗ Error: invalid_questions',
    );
  });

  it('gives call and result parts the same final border tone', () => {
    const base = createTestRenderKit();
    const seen: RenderCardOptions[] = [];
    token = registerRenderKit(
      {
        ...base,
        card(t, options, width) {
          seen.push(options);
          return base.card(t, options, width);
        },
      },
      {},
    );
    const renderers = createQuestionRenderers();
    const run = (details: ReturnType<typeof buildResult>, isError = false) => {
      seen.length = 0;
      const ctx = context({ isError });
      // Pi builds the call slot first, before the result exists.
      const call = renderers.renderCall?.(questionnaire as never, theme, ctx);
      call?.render(60);
      const result = renderers.renderResult?.(
        details,
        { expanded: false, isPartial: false },
        theme,
        ctx,
      );
      seen.length = 0;
      // Pi then re-renders both slots with the result present.
      renderers.renderCall?.(questionnaire as never, theme, ctx).render(60);
      result?.render(60);
      return seen.map((o) => [o.part, !!o.isSuccess, !!o.isError]);
    };
    expect(run(buildResult(answered()))).toEqual([
      ['start', true, false],
      ['end', true, false],
    ]);
    expect(run(buildResult(answered(), { error: 'no_ui' }), true)).toEqual([
      ['start', false, true],
      ['end', false, true],
    ]);
  });

  it('wraps long answers with a hanging indent', () => {
    const state = setCustomText(
      createState({
        questions: [
          { header: 'A', question: 'p' },
          { header: 'Longer', question: 'p' },
        ],
      }),
      1,
      'one two three four five six',
    );
    const { rows } = summarize(buildResult(state).details, {
      width: 22,
      expanded: true,
    });
    expect(rows.slice(1, 3)).toEqual(['– A: (not answered)', 'p']);
    expect(rows.slice(3)).toEqual([
      '✓ Longer: “one two',
      '  three four five six”',
    ]);
  });

  it('lists validation issues under the error row', () => {
    const details = buildResult(createState(questionnaire), {
      error: 'invalid_questions',
      issues: [
        {
          path: 'questions[0].question',
          code: 'blank',
          message: 'Must not be blank.',
        },
      ],
    }).details;
    expect(summarize(details, { expanded: true }).rows.slice(0, 2)).toEqual([
      '✗ Error: invalid_questions',
      '  questions[0].question: Must not be blank.',
    ]);
  });

  describe('collapsed rows', () => {
    const blank = () => createState(questionnaire);
    const issues = [
      {
        path: 'questions[0].question',
        code: 'blank' as const,
        message: 'Must not be blank.',
      },
    ];

    it.each([
      'no_ui',
      'aborted',
    ] as const)('renders %s as a single error row, collapsed and expanded', (error) => {
      const details = buildResult(blank(), { cancelled: true, error }).details;
      expect(summarize(details).cancelled).toBeUndefined();
      expect(summarize(details).rows).toEqual([`✗ Error: ${error}`]);
      expect(summarize(details, { expanded: true }).rows).toEqual([
        `✗ Error: ${error}`,
      ]);
    });

    describe('real execute() error results', () => {
      const run = async (kind: 'no_ui' | 'aborted') => {
        const controller = new AbortController();
        if (kind === 'aborted') controller.abort();
        return createQuestionTool().execute(
          'call',
          questionnaire as never,
          controller.signal,
          undefined,
          { hasUI: kind === 'aborted' } as never,
        );
      };

      it.each([
        'no_ui',
        'aborted',
      ] as const)('%s renders one error row and no Cancelled, native and kit, collapsed and expanded', async (kind) => {
        const result = await run(kind);
        expect(result.details).toMatchObject({ cancelled: true, error: kind });
        const lines = (expanded: boolean) =>
          createQuestionRenderers()
            .renderResult?.(
              result,
              { expanded, isPartial: false },
              theme,
              context(),
            )
            ?.render(60)
            .map(strip)
            .map((line) => line.trim())
            .filter(Boolean) ?? [];
        for (const expanded of [false, true]) {
          expect(lines(expanded)).toEqual([`✗ Error: ${kind}`]);
        }
        token = registerRenderKit(createTestRenderKit(), {});
        for (const expanded of [false, true]) {
          const out = lines(expanded).join(' | ');
          expect(out.match(/Error: /g)).toHaveLength(1);
          expect(out).not.toContain('Cancelled');
          expect(out).toContain('✗');
          expect(out).toContain(`Error: ${kind}`);
        }
      });
    });

    it('truncates the error row to the width', () => {
      const { rows } = summarize(
        buildResult(blank(), { error: 'invalid_questions' }).details,
        { width: 12 },
      );
      expect(rows).toHaveLength(1);
      expect(visibleWidth(rows[0] ?? '')).toBeLessThanOrEqual(12);
    });

    it('shows validation issues only when expanded', () => {
      const details = buildResult(blank(), {
        error: 'invalid_questions',
        issues,
      }).details;
      expect(summarize(details).rows).toEqual(['✗ Error: invalid_questions']);
      expect(summarize(details, { expanded: true }).rows).toEqual([
        '✗ Error: invalid_questions',
        '  questions[0].question: Must not be blank.',
      ]);
    });

    it('keeps whole answers and notes within width 24', () => {
      let state = createState({
        questions: [
          {
            header: 'Pick',
            question: 'p',
            multiple: true,
            options: [{ label: 'Alpha' }, { label: 'Beta' }],
          },
        ],
      });
      state = toggleOption(state, 0, 0);
      state = toggleOption(state, 0, 1);
      state = setCustomText(state, 0, 'custom');
      state = setOptionNote(state, 0, 0, 'a rather long note here');
      const details = buildResult(state).details;
      const collapsed = summarize(details, { width: 24 }).rows;
      expect(collapsed.length).toBeGreaterThan(2);
      for (const row of collapsed) {
        expect(visibleWidth(row)).toBeLessThanOrEqual(24);
        expect(row).not.toContain('…');
      }
      expect(collapsed.join(' ').replace(/\s+/g, ' ')).toContain('“custom”');
    });

    it('renders one error row through the native path', () => {
      const renderers = createQuestionRenderers();
      const details = buildResult(blank(), {
        error: 'invalid_questions',
        issues,
      }).details;
      const component = renderers.renderResult?.(
        { content: [{ type: 'text', text: '' }], details },
        { expanded: false, isPartial: false },
        theme,
        context() as never,
      );
      const lines = (component?.render(40) ?? [])
        .map(strip)
        .filter((l) => l.trim());
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain('✗ Error: invalid_questions');
    });
  });
});

describe('transcript card', () => {
  const long = () => {
    const state = createState({
      questions: [
        {
          header: 'Features',
          question: 'p',
          multiple: true,
          options: [
            { label: 'Single choice' },
            { label: 'Multi choice' },
            { label: 'Markdown preview' },
            { label: 'Free text' },
          ],
        },
      ],
    });
    return buildResult(
      setOptionNote(
        [0, 1, 2, 3].reduce((s, i) => toggleOption(s, 0, i), state),
        0,
        1,
        'a note that is long enough to wrap onto another line',
      ),
    );
  };

  it.each([40, 120])('wraps full answers and notes at %i columns', (width) => {
    for (const kit of [false, true]) {
      if (kit) token = registerRenderKit(createTestRenderKit(), {});
      const out =
        createQuestionRenderers()
          .renderResult?.(
            long(),
            { expanded: false, isPartial: false },
            theme,
            context(),
          )
          ?.render(width)
          .map(strip) ?? [];
      const flat = out
        .join(' ')
        .replace(/[│╰╮╯╭]/g, '')
        .replace(/\s+/g, ' ');
      expect(flat).toContain(
        'Features: Single choice, Multi choice, Markdown preview, Free text',
      );
      expect(flat).toContain(
        'Multi choice: a note that is long enough to wrap onto another line',
      );
      expect(flat).not.toContain('…');
    }
  });

  it.each([
    false,
    true,
  ])('says it is waiting for the answer while the call is open (kit: %s)', (kit) => {
    if (kit) token = registerRenderKit(createRenderKit({}), {});
    const out =
      createQuestionRenderers()
        .renderCall?.(
          questionnaire as never,
          theme,
          context({ isPartial: true }),
        )
        ?.render(40)
        .map((line) => stripTerminalSequences(line))
        .join('\n') ?? '';
    expect(out).toContain('Waiting for your answer');
    expect(out).not.toMatch(/[△▲◭◮⚠]|running/);
  });
});
