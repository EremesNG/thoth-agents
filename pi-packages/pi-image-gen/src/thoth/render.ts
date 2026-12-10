// Added by thoth-agents: Thoth render-kit presentation for pi-image-gen tools.
import type { Theme } from '@earendil-works/pi-coding-agent';
import { Box, type Component, Text } from '@earendil-works/pi-tui';
import {
  createKitRenderMemo,
  detachRenderContext,
  formatDuration,
  getRenderKit,
  type RenderCardOptions,
  type RenderIndicatorContext,
  type RenderStatus,
  renderToolFooter,
  type ThothRenderKit,
} from '@thoth-agents/pi-core';
import type { SpriteGenerateResult } from '../sprite/types.js';
import type { ImageGenResult } from '../types.js';
import { displayPath } from './path-display.js';

type ToolResult = {
  content?: Array<{ type: string; text?: string }>;
  details?: unknown;
};
type ToolContext = RenderIndicatorContext & {
  args?: Record<string, unknown>;
  keyText?: (id: string) => string;
};
type ShellState = {
  hasResult: boolean;
  isPartial: boolean;
  isError: boolean;
  resultIsError?: boolean;
};

/** A render description shared by the kit card and the native fallback. */
export type CardSpec = {
  title: string;
  /** Collapsed content rows (kept short). */
  summary: string[];
  /** Expanded content rows. */
  detail: string[];
  /** Collapsed-row data for the theme's `line`/`compact` density. */
  row: NonNullable<RenderCardOptions['row']>;
  status: RenderStatus;
  isError: boolean;
  footerSummary?: string[];
  expandable: boolean;
};

const PROMPT_PREVIEW = 120;

function preview(text: string, max = PROMPT_PREVIEW): string {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

function textOf(result: ToolResult): string {
  return (result.content ?? [])
    .filter((block) => block.type === 'text')
    .map((block) => block.text ?? '')
    .join('\n');
}

function icon(kit: ThothRenderKit | undefined, name: 'separator'): string {
  const value = kit?.icon?.(name);
  return typeof value === 'string' ? value : '·';
}

function pluralImages(count: number): string {
  return `${count} image${count === 1 ? '' : 's'}`;
}

function usageText(metadata: ImageGenResult['metadata']): string | undefined {
  const usage = metadata?.usage;
  if (!usage) return undefined;
  const parts = Object.entries(usage)
    .filter(([, value]) => Number.isFinite(value))
    .map(([key, value]) => `${key} ${value}`);
  return parts.length ? parts.join(', ') : undefined;
}

export type RouteLabel = () => string | undefined;

export function describeImageCall(
  toolTitle: string,
  args: Record<string, unknown> | undefined,
  route: RouteLabel,
): { title: string; prompt: string[]; lines: string[]; summary: string } {
  const prompt = preview(
    String(args?.prompt ?? args?.description ?? args?.action ?? ''),
  );
  const target = route();
  const lines = [
    ...(prompt ? [prompt] : []),
    ...(target ? [`route: ${target}`] : []),
  ];
  return {
    title: toolTitle,
    prompt: prompt ? [prompt] : [],
    lines,
    summary: [prompt, target].filter(Boolean).join(' · '),
  };
}

export function describeImageResult(
  toolTitle: string,
  result: ToolResult,
  state: { isPartial: boolean; isError: boolean },
  kit: ThothRenderKit | undefined,
  callInfo: { prompt: string[]; lines: string[] } = { prompt: [], lines: [] },
  cwd?: string,
): CardSpec {
  const call = callInfo.prompt;
  const sep = icon(kit, 'separator');
  const text = textOf(result);
  const failed = state.isError;
  if (state.isPartial || failed) {
    const first = text.split('\n')[0] ?? '';
    return {
      title: toolTitle,
      summary: [...callInfo.lines, ...(first ? [first] : [])],
      detail: [...callInfo.lines, ...(text ? text.split('\n') : [])],
      row: {
        title: toolTitle,
        summary: callInfo.prompt.join(' · '),
        // The kit shows the first body line as the error row; an empty body
        // would render its "(no error output)" placeholder.
        body: failed && first ? [first] : [],
      },
      status: state.isPartial ? 'running' : 'failed',
      isError: failed,
      expandable: false,
    };
  }
  const details = result.details as
    | (Partial<ImageGenResult> & Partial<SpriteGenerateResult>)
    | undefined;
  const duration = details?.metadata?.durationMs;
  const route = [details?.provider, details?.model].filter(Boolean).join('/');
  // The theme prepends the elapsed time to collapsed rows; keep ours expanded-only.
  const durationLine =
    duration === undefined ? [] : [`duration: ${formatDuration(duration)}`];
  if (Array.isArray(details?.images)) {
    const images = details.images;
    const paths = images.map((image) => {
      const size = image.dimensions
        ? ` (${image.dimensions.width}×${image.dimensions.height})`
        : '';
      return `${displayPath(image.path, cwd)}${size}`;
    });
    const usage = usageText(details.metadata);
    const detail = [
      ...paths,
      ...(route ? [`route: ${route}`] : []),
      ...durationLine,
      ...images.flatMap((image) => [
        ...(image.originalPath
          ? [`original: ${displayPath(image.originalPath, cwd)}`]
          : []),
        ...(image.resizeError ? [`resize failed: ${image.resizeError}`] : []),
        ...(image.revisedPrompt
          ? [`revised prompt: ${preview(image.revisedPrompt, 400)}`]
          : []),
      ]),
      ...(usage ? [`usage: ${usage}`] : []),
    ];
    const first = images[0];
    const dims = first?.dimensions
      ? `${first.dimensions.width}×${first.dimensions.height}`
      : undefined;
    // Path first and whole; secondary fields trail so narrow rows cut them first.
    const more = images.length > 1 ? `+${images.length - 1} more` : undefined;
    const headline = first
      ? [
          `${displayPath(first.path, cwd)}${more ? ` ${more}` : ''}`,
          dims,
          route || undefined,
        ]
          .filter(Boolean)
          .join(` ${sep} `)
      : pluralImages(images.length);
    return {
      title: toolTitle,
      summary: [...call, headline],
      detail: [...call, ...detail],
      row: {
        title: toolTitle,
        summary: headline,
        body: [],
      },
      status: 'completed',
      isError: false,
      footerSummary: [pluralImages(images.length), ...(dims ? [dims] : [])],
      expandable: detail.length > 1,
    };
  }
  if (Array.isArray(details?.frames)) {
    const frames = details.frames;
    const issues = details.validation?.issues.length ?? 0;
    const accepted = details.validation?.accepted;
    const headline = [
      `${frames.length} frame${frames.length === 1 ? '' : 's'}`,
      details.animation
        ? `${details.animation.format.toUpperCase()} ${displayPath(details.animation.path, cwd)}`
        : details.runDirectory
          ? displayPath(details.runDirectory, cwd)
          : undefined,
    ]
      .filter(Boolean)
      .join(` ${sep} `);
    const qc = `QC ${accepted ? 'accepted' : 'not accepted'}${issues ? ` (${issues} issue${issues === 1 ? '' : 's'})` : ''}`;
    const detail = [
      `run: ${details.runDirectory ? displayPath(details.runDirectory, cwd) : ''}`,
      ...(details.normalizedSheet
        ? [`sheet: ${displayPath(details.normalizedSheet, cwd)}`]
        : []),
      ...(details.animation
        ? [`animation: ${displayPath(details.animation.path, cwd)}`]
        : []),
      ...(route ? [`route: ${route}`] : []),
      ...durationLine,
      qc,
    ];
    return {
      title: toolTitle,
      summary: [...call, headline, qc],
      detail: [...call, ...detail],
      row: {
        title: toolTitle,
        summary: headline,
        tail: [qc],
        body: [],
      },
      status: 'completed',
      isError: false,
      footerSummary: [`${frames.length} frames`],
      expandable: true,
    };
  }
  const first = text.split('\n')[0] ?? '';
  return {
    title: toolTitle,
    summary: [...call, ...(first ? [first] : [])],
    detail: [...call, ...text.split('\n')],
    row: { title: toolTitle, summary: first, body: [] },
    status: 'completed',
    isError: false,
    expandable: false,
  };
}

/**
 * Call/result share the host state so one shell is composed in either path:
 * the kit card when a kit is registered, native Pi tool colors otherwise.
 * Inline image blocks stay in the tool result and are drawn by Pi itself.
 */
export function renderImageCard(
  theme: Theme,
  spec: (kit: ThothRenderKit | undefined) => CardSpec,
  part: 'call' | 'result',
  rawContext: ToolContext | undefined,
  expanded: boolean,
  yieldToResult = false,
  fallback = { isPartial: true, isError: false },
): Component {
  const context = detachRenderContext(rawContext);
  const shell = (context?.state?.imageGenShell as ShellState | undefined) ?? {
    hasResult: false,
    ...fallback,
  };
  if (context?.state) context.state.imageGenShell = shell;
  shell.isPartial = context?.isPartial ?? fallback.isPartial;
  shell.isError = context?.isError ?? fallback.isError;
  if (part === 'result') {
    shell.hasResult = true;
    shell.resultIsError = fallback.isError;
  }
  const hintKey = context?.keyText?.('app.tools.expand');
  const memo = createKitRenderMemo();
  const build = (kit: ThothRenderKit | undefined, width: number): string[] => {
    const card = spec(kit);
    const isError = Boolean(
      card.isError || shell.isError || shell.resultIsError,
    );
    const status: RenderStatus =
      shell.isPartial || !shell.hasResult
        ? card.status === 'running' || !shell.hasResult
          ? 'running'
          : card.status
        : isError
          ? 'failed'
          : card.status;
    const hint =
      !expanded && card.expandable && hintKey
        ? theme.fg('dim', `${hintKey} to expand`)
        : undefined;
    const rows = expanded ? card.detail : card.summary;
    if (kit) {
      const completed =
        shell.hasResult &&
        !shell.isPartial &&
        !isError &&
        status === 'completed';
      return kit.card(
        theme,
        {
          surface: 'tool',
          expanded,
          title: card.title,
          row: card.row,
          body: [
            ...rows.map((row) => theme.fg('toolOutput', row)),
            ...(hint ? [hint] : []),
          ],
          status,
          context,
          summary: card.footerSummary,
          footer: renderToolFooter(kit, theme, {
            status,
            context,
            summary: card.footerSummary,
          }),
          part: 'full',
          isError,
          isSuccess: completed,
          wrap: true,
        },
        width,
      ) as string[];
    }
    const role = shell.isPartial
      ? 'toolPendingBg'
      : shell.isError
        ? 'toolErrorBg'
        : 'toolSuccessBg';
    const bg = (row: string) => theme.bg(role, row);
    const native = new Box(1, 0, bg);
    const title = theme.fg(
      isError ? 'error' : 'toolTitle',
      theme.bold(card.title),
    );
    native.addChild(
      new Text(
        [
          title,
          ...rows.map((row) => theme.fg(isError ? 'error' : 'toolOutput', row)),
          ...(hint ? [hint] : []),
        ].join('\n'),
        0,
        0,
      ),
    );
    const padding = bg(' '.repeat(Math.max(0, width)));
    return [padding, ...native.render(width), padding];
  };
  return {
    render(width) {
      // One card per call: the result card carries the prompt and route.
      if (yieldToResult && shell.hasResult) return [];
      if (!shell.hasResult || shell.isPartial) {
        memo.invalidate();
        return build(getRenderKit(), width);
      }
      return memo.render(width, (kit) => build(kit, width));
    },
    invalidate() {
      memo.invalidate();
    },
  };
}

/** Stable `renderShell: 'self'` renderers for one generation tool. */
export function createImageToolRenderers(options: {
  title: string;
  route: RouteLabel;
  /** Session cwd used to show saved paths relative when inside it. */
  cwd?: () => string | undefined;
}) {
  return {
    renderShell: 'self' as const,
    renderCall(
      args: Record<string, unknown> | undefined,
      theme: Theme,
      context?: ToolContext,
    ): Component {
      const call = describeImageCall(options.title, args, options.route);
      return renderImageCard(
        theme,
        () => ({
          title: call.title,
          summary: call.lines,
          detail: call.lines,
          row: { title: call.title, summary: call.summary, body: [] },
          status: 'running',
          isError: false,
          expandable: false,
        }),
        'call',
        context,
        true,
        true,
      );
    },
    renderResult(
      result: ToolResult,
      renderOptions: { expanded?: boolean; isPartial?: boolean },
      theme: Theme,
      context?: ToolContext,
    ): Component {
      const isPartial = Boolean(renderOptions.isPartial);
      const isError = Boolean(context?.isError);
      return renderImageCard(
        theme,
        (kit) =>
          describeImageResult(
            options.title,
            result,
            { isPartial, isError },
            kit,
            describeImageCall(options.title, context?.args, options.route),
            options.cwd?.(),
          ),
        'result',
        context,
        Boolean(renderOptions.expanded),
        false,
        { isPartial, isError },
      );
    },
  };
}
