import type {
  ExtensionAPI,
  ExtensionContext,
  MarkdownTransformContext,
} from '@earendil-works/pi-coding-agent';
import * as piAgent from '@earendil-works/pi-coding-agent';

export const timestampSurfaces = [
  'user',
  'assistant',
  'custom',
  'summary',
] as const;
type Surface = (typeof timestampSurfaces)[number];
type Session = ExtensionContext['sessionManager'];

type TextContent = string | readonly { type: string; text?: string }[];

function textOf(content: TextContent, separator: string): string {
  return typeof content === 'string'
    ? content
    : content
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join(separator);
}

function parseTime(timestamp: string | undefined): number | undefined {
  const time = typeof timestamp === 'string' ? Date.parse(timestamp) : NaN;
  return Number.isFinite(time) ? time : undefined;
}

function formatTime(time: number, now: number): string {
  const at = new Date(time);
  const today = new Date(now);
  const pad = (part: number) => String(part).padStart(2, '0');
  const clock = [at.getHours(), at.getMinutes(), at.getSeconds()]
    .map(pad)
    .join(':');
  if (at.toDateString() === today.toDateString()) return clock;
  return `${String(at.getFullYear()).padStart(4, '0')}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${clock}`;
}

const contentKey = (surface: Surface, text: string) => `${surface}:${text}`;

type Message = Extract<
  ReturnType<Session['getEntries']>[number],
  { type: 'message' }
>['message'];

/** The Markdown surfaces and texts Pi renders for a message or custom entry. */
function messageKeys(
  message:
    | Message
    | { role: 'custom'; content: TextContent; display?: boolean },
): string[] {
  const keys: string[] = [];
  const add = (surface: Surface, text: string) => {
    if (text) keys.push(contentKey(surface, text));
  };
  if (message.role === 'custom') {
    if (message.display !== false) add('custom', textOf(message.content, '\n'));
  } else if (message.role === 'user') {
    const text = textOf(message.content, '');
    const skill = piAgent.parseSkillBlock?.(text);
    add('user', skill ? (skill.userMessage ?? '') : text);
    if (skill) add('custom', skill.content);
  } else if (message.role === 'assistant') {
    for (const part of message.content) {
      if (part.type === 'text') add('assistant', part.text.trim());
    }
  }
  return keys;
}

export function registerTimestamps(pi: ExtensionAPI) {
  let session: Session | undefined;
  let ui: ExtensionContext['ui'] | undefined;
  let lastLeaf: string | null | undefined;
  let dirty = true;
  const messageEntries = new Map<string, number>();
  const toolEntries = new Map<string, number>();
  const liveMessages = new Map<string, number>();
  // Extensions see message events before the UI renders them, so a new live
  // message resolves to its own occurrence, not an older entry with equal text.
  const liveEvents = new Map<string, number>();
  const toolStarts = new Map<string, number>();

  function rebuildOnMiss() {
    const leaf = session?.getLeafId?.();
    // Pi can append a standalone custom message without emitting extension
    // message events. Also, message_end itself precedes the persisted append.
    if (!dirty && leaf === lastLeaf) return;
    dirty = false;
    lastLeaf = leaf;
    messageEntries.clear();
    toolEntries.clear();
    for (const entry of session?.getEntries?.() ?? []) {
      const time = parseTime(entry.timestamp);
      if (time === undefined) continue;
      // Entries are chronological: the latest entry with equal text wins.
      const keys =
        entry.type === 'compaction' || entry.type === 'branch_summary'
          ? entry.summary
            ? [contentKey('summary', entry.summary)]
            : []
          : entry.type === 'custom_message'
            ? messageKeys({
                role: 'custom',
                content: entry.content,
                display: entry.display,
              })
            : entry.type === 'message'
              ? messageKeys(entry.message)
              : [];
      for (const key of keys) messageEntries.set(key, time);
      if (entry.type === 'message' && entry.message.role === 'assistant') {
        for (const part of entry.message.content) {
          if (part.type === 'toolCall') toolEntries.set(part.id, time);
        }
      }
    }
  }

  function reset() {
    session = undefined;
    ui = undefined;
    dirty = true;
    messageEntries.clear();
    toolEntries.clear();
    liveMessages.clear();
    liveEvents.clear();
    toolStarts.clear();
  }

  pi.on('session_start', (_event, ctx) => {
    reset();
    session = ctx.sessionManager;
    ui = ctx.ui;
  });
  pi.on('session_shutdown', reset);
  const markDirty = () => {
    dirty = true;
  };
  const recordLive = (message: unknown) => {
    const role = (message as { role?: unknown } | undefined)?.role;
    if (role !== 'user' && role !== 'assistant' && role !== 'custom') return;
    const time = Date.now();
    for (const key of messageKeys(message as Message))
      liveEvents.set(key, time);
  };
  // User and custom messages render at start; assistant text is final at end.
  pi.on('message_start', (event) => {
    if (event.message?.role !== 'assistant') recordLive(event.message);
  });
  pi.on('message_end', (event) => {
    markDirty();
    if (event.message?.role === 'assistant') recordLive(event.message);
  });
  pi.on('session_compact', markDirty);
  pi.on('session_tree', markDirty);
  pi.on('tool_execution_start', (event) => {
    markDirty();
    if (event.toolCallId && !toolStarts.has(event.toolCallId)) {
      toolStarts.set(event.toolCallId, Date.now());
    }
  });

  return {
    message(
      surface: Surface,
      markdown: string,
      context: MarkdownTransformContext,
    ): string {
      const now = Date.now();
      const persisted = parseTime(context.timestamp);
      if (persisted !== undefined) return formatTime(persisted, now);
      const key = contentKey(surface, markdown);
      const memo = liveMessages.get(key);
      if (memo !== undefined) return formatTime(memo, now);
      const live = liveEvents.get(key);
      // A warmed index can hold an older equal text; the guarded rebuild picks
      // up a newer append (standalone custom messages emit no extension events).
      if (live === undefined) rebuildOnMiss();
      const time = live ?? messageEntries.get(key) ?? now;
      liveMessages.set(key, time);
      return formatTime(time, now);
    },
    dim(text: string): string {
      return ui?.theme?.fg('dim', text) ?? `\x1b[2m${text}\x1b[22m`;
    },
    tool(toolCallId: string): string | undefined {
      if (!toolEntries.has(toolCallId)) rebuildOnMiss();
      const time = toolEntries.get(toolCallId) ?? toolStarts.get(toolCallId);
      return time === undefined ? undefined : formatTime(time, Date.now());
    },
  };
}

export type TimestampSource = ReturnType<typeof registerTimestamps>;
