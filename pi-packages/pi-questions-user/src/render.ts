import type {
  Theme,
  ThemeColor,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import {
  Box,
  type Component,
  Text,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from '@earendil-works/pi-tui';
import {
  createKitRenderMemo,
  detachRenderContext,
  type RenderStatus,
  renderToolFooter,
  resolveIcon,
  resolveStatusGlyph,
  type ThothRenderKit,
} from '@thoth-agents/pi-core';
import type { QuestionDetails } from './answers.js';
import { CONTROLS as L } from './controls.js';
import type { questionParameters } from './schema.js';

type QuestionRenderers = Pick<
  ToolDefinition<typeof questionParameters, QuestionDetails | undefined>,
  'renderShell' | 'renderCall' | 'renderResult'
>;
type RenderContext = Parameters<
  NonNullable<QuestionRenderers['renderCall']>
>[2];

interface RenderState {
  hasResult: boolean;
  isPartial: boolean;
  isError: boolean;
  /** Final affirmative outcome; shared so the call part matches the result part. */
  isSuccess: boolean;
  collapsed: boolean;
}

/** Execute and the SDK's shared row state meet by toolCallId, not partial results. */
export function createQuestionRenderBridge() {
  type Row = {
    collapsed: boolean;
    closed?: boolean;
    state?: RenderState;
    invalidate?: () => void;
  };
  const rows = new Map<string, Row>();
  return {
    bind(context: RenderContext | undefined, state: RenderState) {
      if (!context?.toolCallId || state.hasResult) return;
      const row: Row = rows.get(context.toolCallId) ?? { collapsed: false };
      if (row.closed) return;
      state.collapsed = row.collapsed;
      row.state = state;
      row.invalidate = context.invalidate;
      rows.set(context.toolCallId, row);
    },
    setCollapsed(toolCallId: string, collapsed: boolean) {
      const row: Row = rows.get(toolCallId) ?? { collapsed: false };
      rows.set(toolCallId, row);
      if (row.collapsed === collapsed) return;
      row.collapsed = collapsed;
      if (row.state) row.state.collapsed = collapsed;
      row.invalidate?.();
    },
    finish(toolCallId: string) {
      const row = rows.get(toolCallId) ?? { collapsed: false };
      rows.set(toolCallId, row);
      if (row.closed) return;
      // invalidate() synchronously renders again; do not rebind a completing row.
      // The closed row stays as a tombstone: a later call render (before the
      // result arrives) must not bind a fresh row, or the result render would
      // re-enter the SDK's updateDisplay and mount the answers twice.
      row.closed = true;
      const { invalidate } = row;
      if (row.state) row.state.collapsed = false;
      row.state = undefined;
      row.invalidate = undefined;
      invalidate?.();
    },
  };
}

interface Summary {
  status: RenderStatus;
  rows: string[];
  /** Shown in the footer (kit) or as a row (native). */
  cancelled?: string;
}

type Paint = (role: ThemeColor, text: string) => string;

interface SummaryOptions {
  paint?: Paint;
  width?: number;
  expanded?: boolean;
}

const COLLAPSED_ROWS = 24;
const plain: Paint = (_role, text) => text;

function renderState(context: RenderContext | undefined): RenderState {
  const state = context?.state as Record<string, unknown> | undefined;
  const fresh: RenderState = {
    hasResult: false,
    isPartial: context?.isPartial ?? true,
    isError: context?.isError ?? false,
    isSuccess: false,
    collapsed: false,
  };
  if (!state) return fresh;
  state.questionRendering ??= fresh;
  return state.questionRendering as RenderState;
}

function hang(text: string, first: string, rest: string, width: number) {
  const room = Math.max(1, width - visibleWidth(first));
  return wrapTextWithAnsi(text, room).map(
    (line, index) => (index ? rest : first) + line,
  );
}

function glyphs() {
  const ok = resolveStatusGlyph('completed');
  const ascii = /^[ -~]*$/u.test(ok);
  return {
    ok,
    fail: resolveStatusGlyph('failed'),
    pending: '?',
    skipped: ascii ? '-' : '–',
    note: ascii ? '~' : '✎',
    ellipsis: resolveIcon('ellipsis', '…'),
    separator: resolveIcon('separator', '·'),
  };
}

/** Pending call: one line of question headers. */
function pendingRows(headers: string[], paint: Paint, width: number): string[] {
  if (!headers.length) return [];
  const g = glyphs();
  const line = headers
    .map((header) => `${paint('accent', g.pending)} ${paint('dim', header)}`)
    .join(paint('dim', ` ${g.separator} `));
  return [truncateToWidth(line, width, g.ellipsis)];
}

/**
 * The Submit tab's `Header: answer` rows, wrapped, with notes beneath. Expanded
 * adds each prompt above its row. Never reads plain content when details exist.
 */
export function summarizeResult(
  details: QuestionDetails | undefined,
  text: string,
  options: SummaryOptions = {},
): Summary {
  const { paint = plain, width = Number.POSITIVE_INFINITY } = options;
  // SDK failures (e.g. argument validation) carry empty details and multi-line
  // text: one row per line.
  if (!Array.isArray(details?.questions)) {
    const lines = text ? text.split(/\r?\n/) : [];
    return {
      status: 'failed',
      rows: lines.flatMap((line) =>
        Number.isFinite(width)
          ? wrapTextWithAnsi(paint('error', line), Math.max(1, width))
          : [paint('error', line)],
      ),
    };
  }
  const expanded = options.expanded === true;
  const g = glyphs();
  const rows: string[] = [];
  // Answers and notes are the record of the exchange: always shown in full.
  const add = (first: string, rest: string, text: string) => {
    if (Number.isFinite(width)) rows.push(...hang(text, first, rest, width));
    else rows.push(`${first}${text}`);
  };
  if (details.error) {
    rows.push(paint('error', `${g.fail} ${L.error}: ${details.error}`));
    if (expanded) {
      for (const issue of details.issues ?? []) {
        rows.push(paint('muted', `  ${issue.path}: ${issue.message}`));
      }
    }
  }
  for (const question of details.questions) {
    if (expanded && question.question) {
      rows.push(
        ...wrapTextWithAnsi(
          paint('dim', question.question.replace(/\s+/g, ' ')),
          Math.max(1, width),
        ),
      );
    }
    const picks = [
      ...question.selected.map(({ label }) => label),
      ...(question.customText ? [`“${question.customText}”`] : []),
    ];
    const answered = picks.length > 0;
    const header = paint('accent', `${question.header.replace(/\s+/g, ' ')}:`);
    const answer = answered
      ? paint('success', picks.join(', ').replace(/\s+/g, ' '))
      : paint('dim', L.notAnswered);
    add(
      answered ? `${paint('success', g.ok)} ` : `${paint('dim', g.skipped)} `,
      '  ',
      `${header} ${answer}`,
    );
    for (const { label, note } of question.selected) {
      if (!note) continue;
      add(
        `  ${paint('dim', g.note)} `,
        '    ',
        paint('dim', `${label}: ${note}`.replace(/\s+/g, ' ')),
      );
    }
  }
  return {
    status: details.error
      ? 'failed'
      : details.cancelled
        ? 'cancelled'
        : 'completed',
    rows: Number.isFinite(width)
      ? rows.map((row) => truncateToWidth(row, width, g.ellipsis))
      : rows,
    // An error-only outcome is just its error; cancellation adds nothing.
    ...(details.cancelled && !details.error ? { cancelled: L.cancelled } : {}),
  };
}

/**
 * Words instead of the running spinner, whose triangle frames read as a warning
 * while the tool is only waiting on the user.
 */
function waitingFooter(
  kit: ThothRenderKit,
  theme: Theme,
  context: RenderContext | undefined,
): string {
  const options = { status: 'running' as const, context };
  // The kit footer owns the ticker that keeps the elapsed time moving.
  renderToolFooter(kit, theme, options);
  const plain = renderToolFooter(undefined, theme, options);
  return kit.fg(theme, 'muted', plain.replace(/^running/, L.waiting));
}

/** Looks up the kit on every render; without it, draws the native padded box. */
function component(
  theme: Theme,
  state: RenderState,
  call: boolean,
  text: (width: number) => string,
  renderCard: (kit: ThothRenderKit, width: number) => string[],
): Component {
  const memo = createKitRenderMemo();
  return {
    render(width) {
      return memo.render(width, (kit) => {
        if (width <= 0) return [];
        if (kit) return renderCard(kit, width);
        const role = state.isPartial
          ? 'toolPendingBg'
          : state.isError
            ? 'toolErrorBg'
            : 'toolSuccessBg';
        const bg = (line: string) => theme.bg(role, line);
        const box = new Box(1, 0, bg);
        box.addChild(new Text(text(Math.max(1, width - 2)), 0, 0));
        const padding = bg(' '.repeat(width));
        return [
          ...(call ? [padding] : []),
          ...box.render(width),
          ...(!call || !state.hasResult ? [padding] : []),
        ];
      });
    },
    invalidate() {
      memo.invalidate();
    },
  };
}

export function createQuestionRenderers(
  bridge = createQuestionRenderBridge(),
): QuestionRenderers {
  return {
    renderShell: 'self',
    renderCall(args, theme, context) {
      context = detachRenderContext(context);
      const state = renderState(context);
      bridge.bind(context, state);
      state.isPartial = context?.isPartial ?? true;
      state.isError = state.hasResult
        ? state.isError
        : (context?.isError ?? false);
      const title = L.askUser;
      const headers = (args.questions ?? []).map(
        (question) => question.header ?? '…',
      );
      // Once answered, the result part owns every row; the call keeps only the title.
      const rows = (paint: Paint, width: number) =>
        state.hasResult
          ? []
          : [
              ...pendingRows(headers, paint, width),
              ...(state.collapsed ? [`collapsed · Ctrl+] ${L.expand}`] : []),
            ];
      const waiting = () => !state.hasResult && context?.executionStarted;
      return component(
        theme,
        state,
        true,
        (width) =>
          [
            theme.fg('toolTitle', theme.bold(title)),
            ...rows((role, text) => theme.fg(role, text), width),
            ...(waiting() ? [theme.fg('muted', L.waiting)] : []),
          ].join('\n'),
        (kit, width) => {
          const status: RenderStatus = state.hasResult
            ? 'completed'
            : context?.executionStarted
              ? 'running'
              : 'pending';
          return kit.card(
            theme,
            {
              title,
              body: (bodyWidth) =>
                rows((role, text) => kit.fg(theme, role, text), bodyWidth),
              part: state.hasResult ? 'start' : 'full',
              // The result part owns the final tone; the call part must match it.
              isError: state.isError,
              isSuccess: state.hasResult && state.isSuccess,
              status: state.hasResult ? undefined : status,
              context,
              footer: state.hasResult
                ? undefined
                : waiting()
                  ? waitingFooter(kit, theme, context)
                  : renderToolFooter(kit, theme, { status, context }),
            },
            width,
          );
        },
      );
    },
    renderResult(result, { expanded, isPartial }, theme, context) {
      context = detachRenderContext(context);
      const expandKey = context?.keyText?.('app.tools.expand') ?? '';
      const state = renderState(context);
      state.hasResult = true;
      state.collapsed = false;
      state.isPartial = isPartial;
      const first = result.content[0];
      const raw = first?.type === 'text' ? first.text : '';
      const paint: Paint = (role, text) => theme.fg(role, text);
      const outcome = summarizeResult(result.details, raw);
      state.isError = Boolean(context?.isError) || outcome.status === 'failed';
      const status: RenderStatus = isPartial ? 'running' : outcome.status;
      state.isSuccess = status === 'completed' && !state.isError;
      const rows = (width: number) =>
        summarizeResult(result.details, raw, { paint, width, expanded });
      return component(
        theme,
        state,
        false,
        (width) => {
          const summary = rows(width);
          return [
            ...summary.rows,
            ...(summary.cancelled
              ? [paint('warning', `${glyphs().fail} ${summary.cancelled}`)]
              : []),
          ].join('\n');
        },
        (kit, width) =>
          kit.card(
            theme,
            {
              part: 'end',
              body: (bodyWidth) =>
                kit.collapse(theme, rows(bodyWidth).rows, {
                  expanded,
                  budget: COLLAPSED_ROWS,
                  expandHint: expandKey ? `${expandKey} to expand` : '',
                }),
              status,
              context,
              isError: state.isError,
              isSuccess: state.isSuccess,
              footer: renderToolFooter(kit, theme, {
                status,
                context,
                ...(outcome.cancelled ? { summary: outcome.cancelled } : {}),
              }),
            },
            width,
          ),
      );
    },
  };
}
