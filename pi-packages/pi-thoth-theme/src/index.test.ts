import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CompactionSummaryMessageComponent,
  CustomMessageComponent,
  type ExtensionAPI,
  type ExtensionContext,
  type ExtensionEvent,
  initTheme,
  type SessionEntry,
  type Theme,
  type ToolRenderers,
} from '@earendil-works/pi-coding-agent';
import {
  Markdown,
  type MarkdownTheme,
  stripTerminalSequences,
  visibleWidth,
} from '@earendil-works/pi-tui';
import {
  getAnimationLevel,
  getRenderKit,
  type RenderCardOptions,
  setAnimationLevel,
} from '@thoth-agents/pi-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import thothTheme, { applyLiveSettings } from './index.ts';
import type { ThemeConfig } from './shared/config.ts';
import * as themeConfig from './shared/config.ts';

type LifecycleHandler = (
  event: ExtensionEvent,
  ctx: ExtensionContext,
) => void | Promise<void>;

let agentDir: string;
const shutdowns: (() => Promise<void>)[] = [];

beforeEach(() => {
  agentDir = mkdtempSync(join(tmpdir(), 'pi-thoth-theme-composition-'));
  vi.stubEnv('PI_CODING_AGENT_DIR', agentDir);
});

afterEach(async () => {
  for (const shutdown of shutdowns.splice(0)) await shutdown();
  vi.useRealTimers();
  vi.restoreAllMocks();
  setAnimationLevel('full');
  vi.unstubAllEnvs();
  rmSync(agentDir, { recursive: true, force: true });
});

function loadTheme(config: Partial<ThemeConfig> = {}, hasUI = true) {
  const entries: SessionEntry[] = [];
  const getEntries = vi.fn(() => [...entries]);
  const getLeafId = vi.fn(() => entries.at(-1)?.id ?? null);
  writeFileSync(join(agentDir, 'pi-thoth-theme.json'), JSON.stringify(config));
  const subscriptions: Array<{
    event: string;
    handler: LifecycleHandler;
  }> = [];
  const registerCommand = vi.fn<ExtensionAPI['registerCommand']>();
  const registerTool = vi.fn();
  const registerToolRenderer = vi.fn<ExtensionAPI['registerToolRenderer']>();
  const registerMarkdownTransformer =
    vi.fn<ExtensionAPI['registerMarkdownTransformer']>();
  const on = vi.fn((event: string, handler: LifecycleHandler) => {
    subscriptions.push({ event, handler });
    return () => {};
  });
  const settingsAccess = vi.fn(() => {
    throw new Error('Pi settings are unavailable during extension load');
  });
  const pi = {
    registerCommand,
    registerTool,
    registerToolRenderer,
    registerMarkdownTransformer,
    on,
    get getSettings() {
      return settingsAccess();
    },
  } as unknown as ExtensionAPI;
  const ui = {
    theme: {
      fg: (role: string, text: string) =>
        role === 'dim' ? `\x1b[2m${text}\x1b[22m` : text,
    },
    select: vi.fn<ExtensionContext['ui']['select']>(),
    notify: vi.fn<ExtensionContext['ui']['notify']>(),
    setFooter: vi.fn<ExtensionContext['ui']['setFooter']>(),
    setHeader: vi.fn<ExtensionContext['ui']['setHeader']>(),
    setEditorComponent: vi.fn<ExtensionContext['ui']['setEditorComponent']>(),
    setWorkingIndicator: vi.fn<ExtensionContext['ui']['setWorkingIndicator']>(),
    setWorkingMessage: vi.fn<ExtensionContext['ui']['setWorkingMessage']>(),
  };
  const ctx = {
    hasUI,
    mode: 'tui',
    ui,
    sessionManager: { getEntries, getLeafId },
    get getSettings() {
      return settingsAccess();
    },
  } as unknown as ExtensionContext;

  thothTheme(pi);

  const emit = async (event: ExtensionEvent) => {
    for (const { handler, event: name } of subscriptions) {
      if (name === event.type) await handler(event, ctx);
    }
  };
  shutdowns.push(() => emit({ type: 'session_shutdown', reason: 'quit' }));
  return {
    registerCommand,
    registerTool,
    registerToolRenderer,
    registerMarkdownTransformer,
    on,
    ui,
    settingsAccess,
    entries,
    getEntries,
    getLeafId,
    emit,
    async start() {
      const handlers = subscriptions.filter(
        ({ event }) => event === 'session_start',
      );
      if (handlers.length === 0)
        throw new Error('session_start was not registered');
      for (const { handler } of handlers) {
        await handler({ type: 'session_start', reason: 'startup' }, ctx);
      }
    },
  };
}

describe('animation control', () => {
  it.each([
    ['full', 200, ['△', '◭', '▲', '◮']],
    ['reduced', 200, ['△', '◭', '▲', '◮']],
    ['minimal', 200, ['△', '◭', '▲', '◮']],
    ['off', 500, ['◐']],
  ] as const)('applies %s at extension load and session start with the native indicator', async (animation, intervalMs, frames) => {
    const session = loadTheme({ animation });
    expect(getAnimationLevel()).toBe(animation);
    setAnimationLevel(animation === 'off' ? 'full' : 'off');
    await session.start();
    expect(getAnimationLevel()).toBe(animation);
    expect(session.ui.setWorkingIndicator).toHaveBeenLastCalledWith({
      frames: [...frames],
      intervalMs,
    });
  });

  it('registers /thoth-theme and no longer registers the retired animation command', () => {
    const session = loadTheme();
    const names = session.registerCommand.mock.calls.map(([name]) => name);
    expect(names).toContain('thoth-theme');
    expect(names).not.toContain('thoth-animation');
  });
});

describe('Thoth extension composition', () => {
  it('frames user markdown at the available content width', () => {
    const session = loadTheme({
      icons: 'unicode',
      timestamps: { enabled: false },
    });
    expect(session.registerMarkdownTransformer).toHaveBeenCalledTimes(1);
    const transform = session.registerMarkdownTransformer.mock.calls[0][0];
    const markdown = 'Keep **this** markdown.\n\nAnd this paragraph.';
    expect(
      transform(markdown, {
        messageType: 'user',
        isStreaming: false,
        availableWidth: 80,
      }),
    ).toBe(
      `╭── ● user ${'─'.repeat(68)}╮\n\n${markdown}\n\n╰${'─'.repeat(78)}╯`,
    );
  });
  it.each([
    ['assistant', true],
    ['assistant-thinking', false],
    ['assistant-thinking', true],
  ] as const)('leaves %s markdown untouched (streaming: %s)', (messageType, isStreaming) => {
    const session = loadTheme();
    const transform = session.registerMarkdownTransformer.mock.calls[0][0];
    const markdown = '**Answer**\n\nThinking or response.';
    expect(
      transform(markdown, { messageType, isStreaming, availableWidth: 20 }),
    ).toBe(markdown);
  });

  it.each([
    '',
    ' ',
    '\n\t  ',
  ])('leaves blank content %j untouched', (markdown) => {
    const session = loadTheme();
    const transform = session.registerMarkdownTransformer.mock.calls[0][0];
    expect(
      transform(markdown, {
        messageType: 'user',
        isStreaming: false,
        availableWidth: 80,
      }),
    ).toBe(markdown);
  });

  it.each([
    ['nerd', '\uF007'],
    ['unicode', '●'],
    ['ascii', '@'],
  ] as const)('uses %s icons with equal-width borders and no double frame', (icons, glyph) => {
    const transform = loadTheme({ icons, timestamps: { enabled: false } })
      .registerMarkdownTransformer.mock.calls[0][0];
    const context = {
      messageType: 'user',
      isStreaming: false,
      availableWidth: 32,
    } as const;
    const framed = transform('Hello', context);
    const lines = framed.split('\n');
    expect(lines[0]).toMatch(new RegExp(`^╭── ${glyph} user ─+╮$`));
    expect(lines.slice(1, 4)).toEqual(['', 'Hello', '']);
    expect(visibleWidth(lines[0])).toBe(32);
    expect(visibleWidth(lines[4])).toBe(32);
    expect(transform(framed, context)).toBe(framed);
    for (const previousIcons of ['nerd', 'unicode', 'ascii'] as const) {
      const previousTransform = loadTheme({
        icons: previousIcons,
        timestamps: { enabled: false },
      }).registerMarkdownTransformer.mock.calls[0][0];
      const previous = previousTransform('Hello', context);
      expect(transform(previous, context)).toBe(previous);
    }
  });

  it.each([
    undefined,
    0,
    -1,
    1,
    10,
    11,
    12,
    12.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
  ])('skips framing when width %s is unavailable or too small', (availableWidth) => {
    const transform = loadTheme().registerMarkdownTransformer.mock.calls[0][0];
    expect(
      transform('Hello', {
        messageType: 'user',
        isStreaming: false,
        availableWidth: availableWidth as number,
      }),
    ).toBe('Hello');
  });

  it.each([
    'nerd',
    'unicode',
    'ascii',
  ] as const)('renders %s borders without wrapping and recomputes them on resize', (icons) => {
    const transform = loadTheme({ icons, timestamps: { enabled: false } })
      .registerMarkdownTransformer.mock.calls[0][0];
    const identity = (text: string) => text;
    const theme: MarkdownTheme = {
      heading: identity,
      link: identity,
      linkUrl: identity,
      code: identity,
      codeBlock: identity,
      codeBlockBorder: identity,
      quote: identity,
      quoteBorder: identity,
      hr: identity,
      listBullet: identity,
      bold: identity,
      italic: identity,
      strikethrough: identity,
      underline: identity,
    };
    const renderTransform = vi.fn((markdown: string, availableWidth: number) =>
      transform(markdown, {
        messageType: 'user',
        isStreaming: false,
        availableWidth,
      }),
    );
    const renderer = new Markdown('Hello', 1, 1, theme, undefined, {
      transform: renderTransform,
    });
    for (const width of [34, 52, 15]) {
      const lines = renderer.render(width).map((line) => line.trim());
      expect(lines.filter(Boolean)).toHaveLength(3);
      expect(lines).toContain('Hello');
      const borders = lines.filter(
        (line) => line.startsWith('╭') || line.startsWith('╰'),
      );
      expect(borders).toHaveLength(2);
      expect(borders.map(visibleWidth)).toEqual([width - 2, width - 2]);
      expect(renderTransform).toHaveBeenLastCalledWith('Hello', width - 2);
    }
    expect(renderTransform).toHaveBeenCalledTimes(3);
    renderer.render(15);
    expect(renderTransform).toHaveBeenCalledTimes(3);
  });

  it('configures the native working animation and message only after UI session startup', async () => {
    const session = loadTheme();
    expect(session.ui.setWorkingIndicator).not.toHaveBeenCalled();
    expect(session.ui.setWorkingMessage).not.toHaveBeenCalled();

    await session.start();
    expect(session.ui.setWorkingIndicator).toHaveBeenCalledExactlyOnceWith({
      frames: ['△', '◭', '▲', '◮'],
      intervalMs: 200,
    });
    expect(session.ui.setWorkingMessage).toHaveBeenCalledExactlyOnceWith(
      'working…',
    );
    expect(session.ui.setEditorComponent).not.toHaveBeenCalled();
  });

  it('installs default surfaces without Pi settings or registering an editor factory', async () => {
    const session = loadTheme();

    expect(session.registerTool).not.toHaveBeenCalled();
    expect(session.registerToolRenderer).toHaveBeenCalledExactlyOnceWith(
      expect.any(Function),
    );
    expect(session.registerMarkdownTransformer).toHaveBeenCalledExactlyOnceWith(
      expect.any(Function),
      { messageTypes: ['user', 'assistant', 'custom', 'summary'] },
    );
    expect(session.on).toHaveBeenCalledWith(
      'session_start',
      expect.any(Function),
    );
    expect(session.settingsAccess).not.toHaveBeenCalled();
    expect(session.ui.setFooter).not.toHaveBeenCalled();
    expect(session.ui.setHeader).not.toHaveBeenCalled();
    expect(session.ui.setEditorComponent).not.toHaveBeenCalled();

    expect(session.on).not.toHaveBeenCalledWith(
      'agent_start',
      expect.any(Function),
    );

    await session.start();

    expect(session.ui.setFooter).toHaveBeenCalledExactlyOnceWith(
      expect.any(Function),
    );
    expect(session.ui.setHeader).toHaveBeenCalledExactlyOnceWith(
      expect.any(Function),
    );
    expect(session.ui.setEditorComponent).not.toHaveBeenCalled();
  });

  it('keeps the footer and native indicator settings when the input box is disabled', async () => {
    const session = loadTheme({ inputBox: { enabled: false } });
    await session.start();
    expect(session.ui.setFooter).toHaveBeenCalledTimes(1);
    expect(session.ui.setWorkingIndicator).not.toHaveBeenCalled();
    expect(session.ui.setWorkingMessage).not.toHaveBeenCalled();
    expect(session.ui.setEditorComponent).not.toHaveBeenCalled();
  });

  it.each([
    {
      disabled: 'statusLine',
      resolverCount: 1,
      footerCount: 0,
      headerCount: 1,
    },
    {
      disabled: 'tools',
      resolverCount: 0,
      footerCount: 1,
      headerCount: 1,
    },
    {
      disabled: 'welcome',
      resolverCount: 1,
      footerCount: 1,
      headerCount: 0,
    },
  ] as const)('leaves native $disabled behavior while retaining other defaults', async ({
    disabled,
    resolverCount,
    footerCount,
    headerCount,
  }) => {
    const session = loadTheme({ [disabled]: { enabled: false } });

    await session.start();

    expect(session.registerTool).not.toHaveBeenCalled();
    expect(session.registerToolRenderer).toHaveBeenCalledTimes(resolverCount);
    expect(session.registerMarkdownTransformer).toHaveBeenCalledTimes(1);
    expect(session.ui.setFooter).toHaveBeenCalledTimes(footerCount);
    expect(session.ui.setHeader).toHaveBeenCalledTimes(headerCount);
    expect(session.ui.setEditorComponent).not.toHaveBeenCalled();
  });

  it('leaves optional native surfaces untouched when all modules are disabled', async () => {
    const session = loadTheme({
      statusLine: { enabled: false },
      inputBox: { enabled: false },
      tools: { enabled: false },
      welcome: { enabled: false },
    });

    await session.start();

    expect(session.registerTool).not.toHaveBeenCalled();
    expect(session.registerToolRenderer).not.toHaveBeenCalled();
    expect(session.registerMarkdownTransformer).toHaveBeenCalledExactlyOnceWith(
      expect.any(Function),
      { messageTypes: ['user', 'assistant', 'custom', 'summary'] },
    );
    expect(session.ui.setFooter).not.toHaveBeenCalled();
    expect(session.ui.setHeader).not.toHaveBeenCalled();
    expect(session.ui.setWorkingIndicator).not.toHaveBeenCalled();
    expect(session.ui.setWorkingMessage).not.toHaveBeenCalled();
    expect(session.ui.setEditorComponent).not.toHaveBeenCalled();
  });
});

describe('chat timestamp transformer', () => {
  const today = '2026-12-13T02:20:00.000Z'; // Dec 12, 21:20 in New York
  const sameDay = '2026-12-12T19:32:05.000Z';
  const previousDay = '2026-12-12T02:04:06.000Z'; // Dec 11 locally
  const summary: Extract<SessionEntry, { type: 'compaction' }> = {
    type: 'compaction',
    id: 'compact-1',
    parentId: null,
    timestamp: previousDay,
    firstKeptEntryId: 'kept-1',
    tokensBefore: 8000,
    summary: 'Compacted details',
  } as const;

  beforeEach(() => {
    vi.stubEnv('TZ', 'America/New_York');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(today));
  });

  it('uses local entry time (including seconds and local date) in a width-safe, idempotent user border', () => {
    const transform = loadTheme({ icons: 'ascii' }).registerMarkdownTransformer
      .mock.calls[0][0];
    const context = {
      messageType: 'user',
      isStreaming: false,
      availableWidth: 40,
    } as const;
    const history = transform('Hello', { ...context, timestamp: previousDay });
    expect(history.split('\n')[0]).toBe(
      '╭── @ user ────── 2026-12-11 21:04:06 ─╮',
    );
    expect(visibleWidth(history.split('\n')[0])).toBe(40);
    expect(transform(history, context)).toBe(history);
    expect(transform('Hello', { ...context, timestamp: sameDay })).toContain(
      ' 14:32:05 ─╮',
    );
    expect(
      transform('Hello', {
        ...context,
        timestamp: sameDay,
        availableWidth: 16,
      }),
    ).toBe('╭── @ user ────╮\n\nHello\n\n╰──────────────╯');
  });

  it.each([
    'assistant',
    'custom',
    'summary',
  ] as const)('appends a dim right-aligned time to %s', async (messageType) => {
    const session = loadTheme();
    await session.start();
    const transform = session.registerMarkdownTransformer.mock.calls[0][0];
    const context = {
      messageType,
      isStreaming: false,
      availableWidth: 24,
      timestamp: sameDay,
    };
    expect(transform('Hello', context)).toBe(
      `Hello\n\n${'\u00a0'.repeat(16)}\x1b[2m14:32:05\x1b[22m`,
    );
    expect(transform('Hello', { ...context, availableWidth: 7 })).toBe('Hello');
    const disabled = loadTheme({ timestamps: { enabled: false } });
    expect(
      disabled.registerMarkdownTransformer.mock.calls[0][0]('Hello', context),
    ).toBe('Hello');
  });

  it('uses a freshly persisted compaction entry when its live summary is expanded much later', async () => {
    const session = loadTheme();
    session.getLeafId.mockReturnValue(null); // Exercise event invalidation independently of leaf tracking.
    await session.start();
    const transform = session.registerMarkdownTransformer.mock.calls[0][0];
    const context = {
      messageType: 'summary',
      isStreaming: false,
      availableWidth: 34,
    } as const;
    transform('Warm the session index', context);
    expect(session.getEntries).toHaveBeenCalledTimes(1);
    session.entries.push(summary);
    await session.emit({
      type: 'session_compact',
      compactionEntry: summary,
      fromExtension: false,
      reason: 'manual',
      willRetry: false,
    });
    initTheme('dark', false);
    const observed = vi.fn(transform);
    const component = new CompactionSummaryMessageComponent(
      {
        role: 'compactionSummary',
        summary: summary.summary,
        tokensBefore: summary.tokensBefore,
        timestamp: Date.parse(today),
      },
      undefined,
      1,
      [observed],
    );
    expect(component.render(70).join('\n')).not.toContain('21:04:06');
    expect(observed).not.toHaveBeenCalled();
    component.setExpanded(true);
    expect(component.render(70).join('\n')).toContain('2026-12-11 21:04:06');
    expect(observed).toHaveBeenCalledWith(
      summary.summary,
      expect.objectContaining({ messageType: 'summary' }),
    );
    expect(session.getEntries).toHaveBeenCalledTimes(2);
    transform('Missing summary', context);
    expect(session.getEntries).toHaveBeenCalledTimes(2);
  });

  it('matches unlabelled custom Markdown (joined text blocks) after a standalone append', async () => {
    const session = loadTheme();
    await session.start();
    const transform = session.registerMarkdownTransformer.mock.calls[0][0];
    const context = {
      messageType: 'custom',
      isStreaming: false,
      availableWidth: 34,
    } as const;
    transform('Warm the session index', context);
    const notice: Extract<SessionEntry, { type: 'custom_message' }> = {
      type: 'custom_message',
      id: 'notice',
      parentId: null,
      timestamp: sameDay,
      content: [
        { type: 'text', text: 'first' },
        { type: 'text', text: 'second' },
      ],
      customType: 'label outside Markdown',
      display: true,
    };
    session.entries.push(notice);
    initTheme('dark', false);
    const observed = vi.fn(transform);
    const component = new CustomMessageComponent(
      {
        role: 'custom',
        content: notice.content,
        customType: notice.customType,
        display: true,
        timestamp: Date.parse(today),
      },
      undefined,
      undefined,
      1,
      [observed],
    );
    expect(component.render(70).join('\n')).toContain('14:32:05');
    expect(observed).toHaveBeenCalledWith(
      'first\nsecond',
      expect.objectContaining({ messageType: 'custom' }),
    );
    expect(session.getEntries).toHaveBeenCalledTimes(2);
  });

  it('stamps a new live message with its own event time, not an older entry with the same text', async () => {
    const session = loadTheme();
    await session.start();
    const transform = session.registerMarkdownTransformer.mock.calls[0][0];
    const old = (
      id: string,
      message: Extract<SessionEntry, { type: 'message' }>['message'],
    ): SessionEntry => ({
      type: 'message',
      id,
      parentId: null,
      timestamp: previousDay,
      message,
    });
    session.entries.push(
      old('u-old', { role: 'user', content: 'ok', timestamp: 0 }),
      old('a-old', {
        role: 'assistant',
        content: [{ type: 'text', text: 'Done.' }],
        timestamp: 0,
      } as never),
    );
    const context = { isStreaming: false, availableWidth: 40 } as const;
    // History renders with persisted metadata; they must not seed live times.
    expect(
      transform('ok', {
        ...context,
        messageType: 'user',
        timestamp: previousDay,
      }),
    ).toContain('2026-12-11 21:04:06');
    vi.setSystemTime(new Date('2026-12-13T02:30:00.000Z'));
    await session.emit({
      type: 'message_start',
      message: { role: 'user', content: 'ok', timestamp: Date.now() },
    } as ExtensionEvent);
    vi.setSystemTime(new Date('2026-12-13T02:31:00.000Z'));
    await session.emit({
      type: 'message_end',
      message: {
        role: 'assistant',
        content: [{ type: 'text', text: ' Done. ' }],
        timestamp: Date.now(),
      },
    } as unknown as ExtensionEvent);
    vi.setSystemTime(new Date('2026-12-13T02:40:00.000Z'));
    const user = transform('ok', { ...context, messageType: 'user' });
    expect(user.split('\n')[0]).toContain(' 21:30:00 ─╮');
    expect(
      transform('Done.', { ...context, messageType: 'assistant' }),
    ).toContain('21:31:00');
  });

  it.each([
    'custom',
    'summary',
  ] as const)('refreshes a warmed index before trusting an older equal %s entry', async (messageType) => {
    const session = loadTheme();
    await session.start();
    const transform = session.registerMarkdownTransformer.mock.calls[0][0];
    const add = (id: string, timestamp: string): SessionEntry =>
      messageType === 'summary'
        ? { ...summary, id, timestamp, summary: 'Same text' }
        : {
            type: 'custom_message',
            id,
            parentId: null,
            timestamp,
            content: 'Same text',
            customType: 'notice',
            display: true,
          };
    session.entries.push(add('old', previousDay));
    const context = {
      messageType,
      isStreaming: false,
      availableWidth: 40,
    } as const;
    transform('Warm the session index', context);
    // A standalone append emits no extension events; only the leaf changes.
    session.entries.push(add('new', sameDay));
    expect(transform('Same text', context)).toContain('14:32:05');
    expect(transform('Same text', context)).not.toContain('2026-12-11');
  });

  it('keeps a live fallback time across resize, while persisted metadata overrides it', () => {
    const transform = loadTheme().registerMarkdownTransformer.mock.calls[0][0];
    const context = {
      messageType: 'assistant',
      isStreaming: false,
      availableWidth: 30,
    } as const;
    expect(transform('Same reply', context)).toContain('21:20:00');
    vi.setSystemTime(new Date('2026-12-13T03:40:00.000Z'));
    expect(
      transform('Same reply', { ...context, availableWidth: 40 }),
    ).toContain('21:20:00');
    expect(
      transform('Same reply', { ...context, timestamp: sameDay }),
    ).toContain('14:32:05');
    vi.setSystemTime(new Date('2026-12-13T06:00:00.000Z'));
    expect(transform('Same reply', context)).toContain('2026-12-12 21:20:00');
  });

  it.each([
    ['ordinary Markdown', 'Hello **world**'],
    ['a closed code fence', '```text\nHello world\n```'],
    ['an unfinished code fence', '```text\nHello world'],
    ['an unfinished HTML comment', 'Hello world\n\n<!-- hidden'],
  ])('renders a final right-aligned styled line after %s through real pi-tui', async (_sample, input) => {
    const session = loadTheme();
    await session.start();
    const transform = session.registerMarkdownTransformer.mock.calls[0][0];
    const identity = (value: string) => value;
    const theme: MarkdownTheme = {
      heading: identity,
      link: identity,
      linkUrl: identity,
      code: identity,
      codeBlock: identity,
      codeBlockBorder: identity,
      quote: identity,
      quoteBorder: identity,
      hr: identity,
      listBullet: identity,
      bold: identity,
      italic: identity,
      strikethrough: identity,
      underline: identity,
    };
    const md = new Markdown(input, 1, 0, theme, undefined, {
      transform: (markdown, availableWidth) =>
        transform(markdown, {
          messageType: 'assistant',
          isStreaming: false,
          availableWidth,
          timestamp: sameDay,
        }),
    });
    const lines = md.render(28);
    const line = lines.at(-1) ?? '';
    expect(lines.map((line) => line.trim())).toContain('Hello world');
    expect(line).toContain('\x1b[2m14:32:05\x1b[22m');
    expect(stripTerminalSequences(line)).toBe(
      ` ${'\u00a0'.repeat(18)}14:32:05 `,
    );
  });
});

describe('tool timestamps in the composed theme', () => {
  const issuedAt = '2026-12-11T14:32:05.000Z';
  const stamp = '2026-12-11 14:32:05';
  const theme = {
    fg: (role: string, text: string) =>
      role === 'dim' ? `\x1b[2m${text}\x1b[22m` : text,
  };
  const entry = (
    id: string,
    name = 'bash',
  ): Extract<SessionEntry, { type: 'message' }> => ({
    type: 'message',
    id: `entry-${id}`,
    parentId: null,
    timestamp: issuedAt,
    message: {
      role: 'assistant',
      content: [{ type: 'toolCall', id, name, arguments: {} }],
      api: 'openai-responses',
      provider: 'openai',
      model: 'test',
      stopReason: 'toolUse',
      timestamp: Date.parse(issuedAt) - 9000,
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    },
  });
  function context(
    id: string,
  ): Parameters<NonNullable<ToolRenderers['renderResult']>>[3] {
    return {
      toolCallId: id,
      args: { command: 'echo hello', path: 'sample.txt' },
      state: {},
      expanded: false,
      isPartial: false,
      isError: false,
      executionStarted: false,
      argsComplete: true,
      cwd: process.cwd(),
      invalidate() {},
      keyText: () => 'ctrl+o',
      keyHint: () => 'ctrl+o to expand',
      lastComponent: undefined,
      showImages: false,
      durationMs: undefined,
      outputPad: 0,
    };
  }
  beforeEach(() => {
    vi.stubEnv('TZ', 'UTC');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-12T20:10:11Z'));
  });

  it('does not memoize an unresolved call; prefers its entry over tool start and refreshes rebuilt cards without session_start', async () => {
    const session = loadTheme({ icons: 'unicode' });
    await session.start();
    const kit = getRenderKit();
    const footer = (toolCallId: string) =>
      stripTerminalSequences(
        kit?.toolFooter?.(theme, {
          status: 'completed',
          context: context(toolCallId),
        }) ?? '',
      );
    expect(footer('nested')).toBe('✓');
    expect(footer('still-unknown')).toBe('✓');
    expect(session.getEntries).toHaveBeenCalledTimes(1);
    await session.emit({
      type: 'tool_execution_start',
      toolCallId: 'nested',
      toolName: 'nested',
      args: {},
    });
    expect(footer('nested')).toBe('✓ · 20:10:11');

    const call = entry('live');
    session.entries.push(call);
    await session.emit({ type: 'message_end', message: call.message });
    await session.emit({
      type: 'tool_execution_start',
      toolCallId: 'live',
      toolName: 'bash',
      args: {},
    });
    expect(footer('live')).toBe(`✓ · ${stamp}`);
    expect(session.getEntries).toHaveBeenCalledTimes(3);
    expect(footer('never-started')).toBe('✓');
    expect(session.getEntries).toHaveBeenCalledTimes(3);
    const appended = entry('appended');
    await session.emit({ type: 'message_end', message: appended.message });
    session.entries.push(appended); // Pi persists after extension message_end.
    expect(footer('appended')).toBe(`✓ · ${stamp}`);
    expect(session.getEntries).toHaveBeenCalledTimes(4);
    expect(footer('live')).toBe(`✓ · ${stamp}`);
    expect(session.getEntries).toHaveBeenCalledTimes(4);
  });

  it('appends a dim frame footer time and drops it before the status glyph or expand key at narrow widths', async () => {
    const session = loadTheme({ icons: 'unicode' });
    session.entries.push(entry('producer'));
    await session.start();
    const kit = getRenderKit();
    const ctx = context('producer');
    const footer = kit?.toolFooter?.(theme, {
      status: 'completed',
      context: ctx,
      summary: '3 lines · ctrl+o to expand',
    });
    expect(footer?.endsWith(`\x1b[2m${stamp}\x1b[22m`)).toBe(true);
    const card = {
      surface: 'tool',
      status: 'completed',
      context: ctx,
      footer,
    } as const;
    expect(kit?.card(theme, card, 80).at(-1)).toContain(stamp);
    const narrowed = kit?.card(theme, card, 28).at(-1) ?? '';
    const unstamped = kit?.toolFooter?.(theme, {
      status: 'completed',
      context: context('unknown-call'),
      summary: '3 lines · ctrl+o to expand',
    });
    expect(narrowed).toBe(
      kit?.card(theme, { ...card, footer: unstamped }, 28).at(-1),
    );
    expect(stripTerminalSequences(narrowed)).toMatch(/^╰── ✓ · 3 lines/);
    expect(narrowed).not.toMatch(/2026|14:32/);
    expect(visibleWidth(narrowed)).toBe(28);
  });

  it.each([
    ['disabled timestamps', false, 'producer'],
    ['an unresolved call', true, 'unknown-call'],
  ] as const)('keeps timestamp-shaped producer summaries with %s', async (_case, enabled, id) => {
    const session = loadTheme({ icons: 'unicode', timestamps: { enabled } });
    session.entries.push(entry('producer'));
    await session.start();
    const kit = getRenderKit();
    for (const summary of [
      ['Deadline', '2026-12-30 14:30:00'],
      ['Took', '01:23:45'],
    ]) {
      const options = {
        status: 'completed',
        context: context(id),
        summary,
      } as const;
      const explicit = kit?.toolFooter?.(theme, options);
      const plain = `✓ · ${summary.join(' · ')}`;
      expect(stripTerminalSequences(explicit ?? '')).toBe(plain);
      for (const card of [
        { surface: 'tool', ...options },
        { surface: 'tool', status: 'completed', footer: explicit },
        { surface: 'tool', ...options, footer: explicit },
      ] as const) {
        for (const width of [37, 80]) {
          const bottom = stripTerminalSequences(
            kit?.card(theme, card, width).at(-1) ?? '',
          );
          expect(bottom).toContain(
            width === 80
              ? plain
              : `✓ · ${summary[0]} · ${summary[1].slice(0, 2)}`,
          );
        }
      }
    }
  });

  it('recognizes its own stamp without global history: no collisions, no eviction', async () => {
    const stamped = loadTheme({ icons: 'unicode' });
    stamped.entries.push(entry('producer'));
    await stamped.start();
    const kit = getRenderKit();
    const footer = kit?.toolFooter?.(theme, {
      status: 'completed',
      context: context('producer'),
      summary: '3 lines · ctrl+o',
    });
    const card = (width: number, repeat: boolean) =>
      kit
        ?.card(
          theme,
          {
            surface: 'tool',
            status: 'completed',
            ...(repeat ? { context: context('producer') } : {}),
            footer,
          },
          width,
        )
        .at(-1);
    const before = [card(28, true), card(28, false), card(60, false)];
    expect(stripTerminalSequences(before[1] ?? '')).toBe(
      '╰── ✓ · 3 lines · ctrl+o ──╯',
    );
    expect(before[2]).toContain(stamp);
    expect(stripTerminalSequences(footer ?? '')).toBe(
      `✓ · 3 lines · ctrl+o · ${stamp}`,
    );
    for (let index = 0; index < 1100; index++) {
      kit?.toolFooter?.(theme, {
        status: 'completed',
        context: context('producer'),
        summary: `${index} lines`,
      });
    }
    expect([card(28, true), card(28, false), card(60, false)]).toEqual(before);

    // An identical-looking footer from a kit that stamped nothing keeps its data.
    const disabled = loadTheme({
      icons: 'unicode',
      timestamps: { enabled: false },
    });
    disabled.entries.push(entry('producer'));
    await disabled.start();
    const plainKit = getRenderKit();
    const lookalike = plainKit?.toolFooter?.(theme, {
      status: 'completed',
      context: context('producer'),
      summary: ['3 lines · ctrl+o', stamp],
    });
    expect(stripTerminalSequences(lookalike ?? '')).toBe(
      stripTerminalSequences(footer ?? ''),
    );
    const bottom = stripTerminalSequences(
      plainKit
        ?.card(
          theme,
          { surface: 'tool', status: 'completed', footer: lookalike },
          37,
        )
        .at(-1) ?? '',
    );
    // Truncated like any producer data, never removed as a theme time.
    expect(bottom).toMatch(/ctrl\+o · 20/);
  });

  it.each([
    'nerd',
    'unicode',
    'ascii',
  ] as const)('never changes a %s frame footer that cannot fit the time (only drops the time)', async (icons) => {
    const session = loadTheme({ icons });
    session.entries.push(entry('producer'));
    await session.start();
    const kit = getRenderKit();
    const summary = '3 lines · ctrl+o to expand';
    const bottom = (id: string, width: number, repeatContext: boolean) =>
      kit
        ?.card(
          theme,
          {
            surface: 'tool',
            status: 'completed',
            ...(repeatContext ? { context: context(id) } : {}),
            footer: kit?.toolFooter?.(theme, {
              status: 'completed',
              context: context(id),
              summary,
            }),
          },
          width,
        )
        .at(-1) ?? '';
    for (let width = 12; width <= 60; width++) {
      for (const repeatContext of [true, false]) {
        const stamped = bottom('producer', width, repeatContext);
        const baseline = bottom('unknown-call', width, repeatContext);
        if (stamped.includes(stamp)) {
          expect(visibleWidth(stamped)).toBe(width);
          continue;
        }
        // Without room for the whole time, the footer is the unstamped one.
        expect(stamped).not.toMatch(/2026|14:3/);
        expect(stamped).toBe(baseline);
      }
    }
  });

  it.each([
    'compact',
    'line',
  ] as const)('appends a dim time as the last %s tail part and keeps glyph/key under pressure', async (collapsed) => {
    const session = loadTheme({
      icons: 'unicode',
      tools: { enabled: true, collapsed },
    });
    session.entries.push(entry('producer'));
    await session.start();
    const kit = getRenderKit();
    const card: RenderCardOptions = {
      surface: 'tool',
      expanded: false,
      status: 'completed',
      row: {
        title: 'Provider tool',
        summary: 'a rewritable summary',
        tail: ['1 line'],
      },
      context: context('producer'),
    };
    const wide = kit?.card(theme, card, 110)[0] ?? '';
    expect(wide).toContain(`\x1b[2m${stamp}\x1b[22m`);
    expect(stripTerminalSequences(wide)).toMatch(
      /1 line · 2026-12-11 14:32:05 · ctrl\+o to expand$/,
    );
    const narrow = kit?.card(theme, card, 12)[0] ?? '';
    expect(stripTerminalSequences(narrow)).toMatch(/^✓.*ctrl\+o$/);
    expect(narrow).not.toMatch(/2026|14:32/);
    expect(visibleWidth(narrow)).toBeLessThanOrEqual(12);
  });

  it.each([
    'bash',
    'powershell',
    'read',
    'write',
    'edit',
    'find',
    'grep',
    'ls',
    'codemode',
    'generic-provider',
  ])('renders persisted calls from the real %s renderer in all densities', async (name) => {
    for (const collapsed of ['frame', 'compact', 'line'] as const) {
      const session = loadTheme({
        icons: 'unicode',
        tools: { enabled: true, collapsed },
      });
      session.entries.push(entry(name, name));
      await session.start();
      const renderers = session.registerToolRenderer.mock.calls[0][0](
        name,
        () => undefined,
      );
      const ctx = context(name);
      const result = renderers?.renderResult?.(
        { content: [{ type: 'text', text: 'hello.txt' }], details: {} },
        { expanded: false, isPartial: false },
        theme as Theme,
        ctx,
      );
      expect(result?.render(90).join('\n')).toContain(
        `\x1b[2m${stamp}\x1b[22m`,
      );
    }
  });

  it('applies timestamps live to mounted same-width tools and upcoming Markdown renders', async () => {
    const config = themeConfig.loadConfig('missing-timestamps-fixture.json');
    vi.spyOn(themeConfig, 'loadConfig').mockReturnValueOnce(config);
    const session = loadTheme();
    session.entries.push(entry('read', 'read'));
    await session.start();
    const transform = session.registerMarkdownTransformer.mock.calls[0][0];
    const markdown = (
      messageType: 'user' | 'assistant' | 'custom' | 'summary',
    ) =>
      transform('Hello', {
        messageType,
        isStreaming: false,
        availableWidth: 48,
        timestamp: issuedAt,
      });
    const renderers = session.registerToolRenderer.mock.calls[0][0](
      'read',
      () => undefined,
    );
    const result = renderers?.renderResult?.(
      { content: [{ type: 'text', text: 'hello.txt' }], details: {} },
      { expanded: false, isPartial: false },
      theme as Theme,
      context('read'),
    );
    const frame = () => result?.render(80).join('\n');
    const surfaces = ['user', 'assistant', 'custom', 'summary'] as const;
    for (const surface of surfaces) expect(markdown(surface)).toContain(stamp);
    expect(frame()).toContain(stamp);
    const requestRender = vi.fn();
    applyLiveSettings(
      config,
      { timestamps: { enabled: false } },
      { requestRender },
    );
    expect(frame()).not.toContain(stamp);
    for (const surface of surfaces)
      expect(markdown(surface)).not.toContain(stamp);
    applyLiveSettings(
      config,
      { timestamps: { enabled: true } },
      { requestRender },
    );
    expect(frame()).toContain(stamp);
    for (const surface of surfaces) expect(markdown(surface)).toContain(stamp);
    expect(requestRender).toHaveBeenCalledTimes(2);
  });
});
