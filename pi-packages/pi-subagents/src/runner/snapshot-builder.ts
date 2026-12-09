import { measureLagSpan } from '@thoth-agents/pi-core';
import { writeSubagentsDebugLog } from '../debug.js';
import { sanitizeInteractionTransportText } from '../interaction-channel.js';
import { boundThreadSnapshot, isValidThreadSnapshot } from '../thread-view.js';
import type {
  SubagentAssistantAccountingMessage,
  SubagentRuntimeMetrics,
  SubagentThreadItem,
  SubagentThreadSnapshot,
  SubagentToolItem,
  SubagentToolResultPayload,
  UsageStats,
} from '../types.js';

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

export function assistantAccountingMessage(
  message: any,
): SubagentAssistantAccountingMessage | undefined {
  if (message?.role !== 'assistant') return undefined;
  const usage: NonNullable<SubagentAssistantAccountingMessage['usage']> = {};
  for (const key of [
    'input',
    'output',
    'cacheRead',
    'cacheWrite',
    'totalTokens',
    'cacheWrite1h',
    'reasoning',
    'imageOutput',
  ] as const) {
    if (isFiniteNonNegative(message.usage?.[key]))
      usage[key] = message.usage[key];
  }
  const cost: NonNullable<typeof usage.cost> = {};
  for (const key of [
    'input',
    'output',
    'cacheRead',
    'cacheWrite',
    'total',
  ] as const) {
    if (isFiniteNonNegative(message.usage?.cost?.[key]))
      cost[key] = message.usage.cost[key];
  }
  if (typeof message.usage?.cost?.totalFromProvider === 'boolean')
    cost.totalFromProvider = message.usage.cost.totalFromProvider;
  if (Object.keys(cost).length) usage.cost = cost;
  const model = message.responseModel ?? message.model;
  return {
    role: 'assistant',
    ...(typeof message.provider === 'string'
      ? { provider: message.provider }
      : {}),
    ...(typeof model === 'string' ? { model } : {}),
    ...(typeof message.id === 'string' ? { id: message.id } : {}),
    ...(typeof message.timestamp === 'number' ||
    typeof message.timestamp === 'string'
      ? { timestamp: message.timestamp }
      : {}),
    ...(Object.keys(usage).length ? { usage } : {}),
  };
}

export class SubagentRuntimeMetricsTracker {
  private turns = 0;
  private compactions = 0;
  private generationOutputTokens = 0;
  private generationMs = 0;
  private generationStart?: { at: number; id?: string };
  private compacting = false;
  private runtimeMetrics: SubagentRuntimeMetrics = { turns: 0, compactions: 0 };
  private lifetimeUsage?: UsageStats;
  private readonly seenEvents = new WeakSet<object>();

  constructor(session: any) {
    this.refresh(session);
  }

  observe(
    event: any,
    session: any,
    observedAt = Date.now(),
  ): { runtime_metrics: SubagentRuntimeMetrics; usage?: UsageStats } {
    if (!event || typeof event !== 'object' || this.seenEvents.has(event))
      return this.snapshot();
    this.seenEvents.add(event);
    if (event.type === 'compaction_start') {
      this.compacting = true;
      this.generationStart = undefined;
    }
    if (event.type === 'compaction_end') this.compacting = false;
    if (
      event.type === 'message_start' &&
      event.message?.role === 'assistant' &&
      !this.compacting
    )
      this.generationStart = { at: observedAt, id: event.message.id };
    if (event.type === 'message_end' && event.message?.role === 'assistant') {
      const start = this.generationStart;
      this.generationStart = undefined;
      const elapsed = start ? observedAt - start.at : 0;
      if (
        start &&
        !this.compacting &&
        elapsed > 0 &&
        Number.isFinite(elapsed) &&
        (!start.id || !event.message.id || start.id === event.message.id) &&
        isFiniteNonNegative(event.message.usage?.output)
      ) {
        this.generationOutputTokens += event.message.usage.output;
        this.generationMs += elapsed;
      }
    }
    if (event.type === 'turn_end') this.turns += 1;
    if (
      event.type === 'compaction_end' &&
      !event.aborted &&
      event.result != null
    ) {
      this.compactions += 1;
      this.clearContextOccupancy();
    }
    if (
      [
        'message_end',
        'tool_execution_start',
        'tool_execution_end',
        'turn_end',
        'compaction_end',
      ].includes(event.type)
    )
      this.refresh(session);
    return this.snapshot();
  }

  private clearContextOccupancy(): void {
    const runtimeMetrics = { ...this.runtimeMetrics };
    delete runtimeMetrics.contextTokens;
    delete runtimeMetrics.contextPercent;
    this.runtimeMetrics = runtimeMetrics;
    if (this.lifetimeUsage)
      this.lifetimeUsage = { ...this.lifetimeUsage, contextTokens: 0 };
  }

  snapshot(): { runtime_metrics: SubagentRuntimeMetrics; usage?: UsageStats } {
    return {
      runtime_metrics: {
        ...this.runtimeMetrics,
        turns: this.turns,
        compactions: this.compactions,
        generationOutputTokens: this.generationOutputTokens,
        generationMs: this.generationMs,
      },
      ...(this.lifetimeUsage
        ? { usage: { ...this.lifetimeUsage, turns: this.turns } }
        : {}),
    };
  }

  refresh(session: any): void {
    let context: any;
    let stats: any;
    try {
      context = measureLagSpan('subagents.getContextUsage', () =>
        session?.getContextUsage?.(),
      );
    } catch {}
    try {
      stats = measureLagSpan('subagents.getSessionStats', () =>
        session?.getSessionStats?.(),
      );
    } catch {}

    const runtimeMetrics: SubagentRuntimeMetrics = {
      turns: this.turns,
      compactions: this.compactions,
    };
    if (isFiniteNonNegative(context?.tokens))
      runtimeMetrics.contextTokens = context.tokens;
    else if (this.runtimeMetrics.contextTokens !== undefined)
      runtimeMetrics.contextTokens = this.runtimeMetrics.contextTokens;
    if (
      isFiniteNonNegative(context?.contextWindow) &&
      context.contextWindow > 0
    )
      runtimeMetrics.contextWindow = context.contextWindow;
    else if (this.runtimeMetrics.contextWindow !== undefined)
      runtimeMetrics.contextWindow = this.runtimeMetrics.contextWindow;
    if (isFiniteNonNegative(context?.percent))
      runtimeMetrics.contextPercent = context.percent;
    else if (this.runtimeMetrics.contextPercent !== undefined)
      runtimeMetrics.contextPercent = this.runtimeMetrics.contextPercent;
    if (isFiniteNonNegative(stats?.toolCalls))
      runtimeMetrics.toolUses = stats.toolCalls;
    this.runtimeMetrics = runtimeMetrics;

    const tokens = stats?.tokens;
    if (
      !['input', 'output', 'cacheRead', 'cacheWrite'].every((key) =>
        isFiniteNonNegative(tokens?.[key]),
      )
    )
      return;
    this.lifetimeUsage = {
      input: tokens.input,
      output: tokens.output,
      cacheRead: tokens.cacheRead,
      cacheWrite: tokens.cacheWrite,
      cost: isFiniteNonNegative(stats.cost)
        ? stats.cost
        : (this.lifetimeUsage?.cost ?? 0),
      contextTokens: isFiniteNonNegative(context?.tokens)
        ? context.tokens
        : (this.lifetimeUsage?.contextTokens ?? 0),
      turns: this.turns,
    };
  }
}

function shortJson(value: unknown, limit = 900): string {
  try {
    const text = JSON.stringify(value, (_key, val) =>
      typeof val === 'string' && val.length > 300
        ? `${val.slice(0, 300)}…`
        : val,
    );
    return text.length > limit ? `${text.slice(0, limit)}…` : text;
  } catch {
    return '[unserializable]';
  }
}

const SNAPSHOT_TEXT_LIMIT = 4000;
const INITIAL_USER_LABELS = new Set([
  'delegated_task',
  'continuation',
  'context',
  'prompt',
]);

type SnapshotUpdateResult = {
  snapshotChanged: boolean;
  activityMessage?:
    | 'live steering queue updated'
    | 'live steering message consumed';
};

type SteeringProjectionRecord = {
  id: string;
  text: string;
  state: 'queued' | 'consumed';
};

function truncateSnapshotText(
  text: string | undefined,
  limit = SNAPSHOT_TEXT_LIMIT,
): string | undefined {
  if (text === undefined) return undefined;
  const sanitized = sanitizeInteractionTransportText(text);
  return sanitized.length > limit
    ? `${sanitized.slice(0, limit - 1)}…`
    : sanitized;
}

function eventToolCallId(event: any): string | undefined {
  return (
    event?.toolCallId ?? event?.tool_call_id ?? event?.toolUseId ?? event?.id
  );
}

function resultTextFromContent(content: unknown): string | undefined {
  if (!Array.isArray(content)) return undefined;
  const text = content
    .map((part) => {
      if (!part || typeof part !== 'object') return '';
      const record = part as Record<string, unknown>;
      return typeof record.text === 'string'
        ? record.text
        : typeof record.data === 'string'
          ? record.data
          : '';
    })
    .filter(Boolean)
    .join('\n');
  return text || undefined;
}

function textFromUnknown(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return resultTextFromContent(value);
  if (!value || typeof value !== 'object') return undefined;
  const record = value as Record<string, unknown>;
  return typeof record.text === 'string'
    ? record.text
    : typeof record.message === 'string'
      ? record.message
      : resultTextFromContent(record.content);
}

function steeringQueueTexts(event: any): string[] {
  const steering = Array.isArray(event?.steering)
    ? event.steering
    : Array.isArray(event?.queue_update?.steering)
      ? event.queue_update.steering
      : Array.isArray(event?.queueUpdate?.steering)
        ? event.queueUpdate.steering
        : [];
  return steering
    .map((entry: unknown) => truncateSnapshotText(textFromUnknown(entry)))
    .filter((text: string | undefined): text is string =>
      Boolean(text?.trim()),
    );
}

function userMessageStartText(event: any): string | undefined {
  if (event?.type !== 'message_start' || event?.message?.role !== 'user')
    return undefined;
  return truncateSnapshotText(
    textFromUnknown(event.message?.content) ??
      textFromUnknown(event.message?.text) ??
      textFromUnknown(event.message),
  );
}

function isInitialUserItem(
  item: SubagentThreadItem,
): item is Extract<SubagentThreadItem, { type: 'user' }> {
  return item.type === 'user' && INITIAL_USER_LABELS.has(item.label ?? 'user');
}

function boundUnknown(value: unknown, limit = SNAPSHOT_TEXT_LIMIT): unknown {
  if (typeof value === 'string') return truncateSnapshotText(value, limit);
  if (Array.isArray(value))
    return value.slice(0, 50).map((entry) => boundUnknown(entry, limit));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .slice(0, 50)
      .map(([key, entry]) => [key, boundUnknown(entry, limit)]),
  );
}

function resultPayload(
  result: unknown,
  isError = false,
): SubagentToolResultPayload {
  let text = '';
  let details: unknown;
  if (typeof result === 'string') {
    text = result;
    details = result;
  } else if (result && typeof result === 'object') {
    const record = result as Record<string, unknown>;
    details = boundUnknown(record.details ?? record);
    const candidate =
      resultTextFromContent(record.content) ??
      record.output ??
      record.text ??
      record.error ??
      record.stderr ??
      record.stdout;
    text =
      typeof candidate === 'string'
        ? candidate
        : shortJson(result, SNAPSHOT_TEXT_LIMIT);
  } else if (result !== undefined) {
    text = String(result);
    details = String(result);
  }
  const bounded = truncateSnapshotText(text, SNAPSHOT_TEXT_LIMIT) ?? '';
  return {
    content: bounded ? [{ type: 'text', text: bounded }] : [],
    details,
    isError,
    preview: bounded,
  };
}

function parseRawToolJson(
  text: string,
): { keys: string[]; kind: string } | undefined {
  const trimmed = text.trim();
  if (
    !trimmed ||
    !(
      (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
      (trimmed.startsWith('[') && trimmed.endsWith(']'))
    )
  )
    return undefined;
  try {
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object') return undefined;
    return {
      kind: Array.isArray(parsed) ? 'array' : 'object',
      keys: Array.isArray(parsed) ? [] : Object.keys(parsed).slice(0, 20),
    };
  } catch {
    return undefined;
  }
}

export class ThreadSnapshotBuilder {
  private readonly createdAt: string;
  private readonly items: SubagentThreadItem[] = [];
  private readonly toolIndex = new Map<string, number>();
  private readonly currentAttemptStart: number;
  private streamingAssistantSequence = 0;
  private steeringSequence = 0;
  private readonly steeringRecords: SteeringProjectionRecord[] = [];

  constructor(
    prompt?: string,
    context?: string,
    private readonly cwd?: string,
    seedSnapshot?: SubagentThreadSnapshot,
    promptLabel: 'delegated_task' | 'continuation' = 'delegated_task',
    attempt = 1,
  ) {
    this.createdAt = seedSnapshot?.created_at ?? new Date().toISOString();
    if (isValidThreadSnapshot(seedSnapshot))
      this.items.push(
        ...seedSnapshot.items.map((item) => structuredClone(item)),
      );
    this.currentAttemptStart = this.items.length;
    this.items.push({ type: 'attempt', id: `attempt-${attempt}`, attempt });
    if (promptLabel !== 'continuation' && context?.trim())
      this.items.push({
        type: 'user',
        id: 'delegated-context',
        label: 'context',
        text: truncateSnapshotText(context) ?? '',
      });
    if (prompt?.trim())
      this.items.push({
        type: 'user',
        id:
          promptLabel === 'continuation'
            ? `continuation-prompt-${attempt}`
            : 'delegated-prompt',
        label: promptLabel,
        text: truncateSnapshotText(prompt) ?? '',
      });
  }

  update(event: any): SnapshotUpdateResult {
    const now = new Date().toISOString();
    if (event?.type === 'message_end' && event.message?.role === 'assistant') {
      const content = event.message.content;
      let text = typeof content === 'string' ? content : '';
      let thinking = '';
      if (Array.isArray(content)) {
        for (const part of content) {
          if (part?.type === 'text' && typeof part.text === 'string')
            text += part.text;
          if (part?.type === 'thinking') {
            const block =
              typeof part.thinking === 'string' ? part.thinking : part.text;
            if (typeof block === 'string') thinking += block;
          }
        }
      }
      // Same-kind blocks share a row. Sanitize the canonical message together,
      // rather than leaking a hidden request's payload from a later block.
      if (!text && !thinking) return { snapshotChanged: false };
      this.appendAssistantBlock(text, thinking);
      return { snapshotChanged: true };
    }
    if (event?.type === 'queue_update') {
      return this.projectQueuedSteering(event)
        ? {
            snapshotChanged: true,
            activityMessage: 'live steering queue updated',
          }
        : { snapshotChanged: false };
    }
    if (event?.type === 'message_start' && event?.message?.role === 'user') {
      return this.consumeQueuedSteering(event)
        ? {
            snapshotChanged: true,
            activityMessage: 'live steering message consumed',
          }
        : { snapshotChanged: false };
    }
    if (
      event?.type === 'auto_retry_start' ||
      event?.type === 'auto_retry_end' ||
      event?.type === 'agent_settled'
    ) {
      const text =
        event.type === 'auto_retry_start'
          ? 'auto retry start'
          : event.type === 'auto_retry_end'
            ? 'auto retry end'
            : 'agent settled (awaiting result)';
      this.items.push({
        type: 'status',
        text,
        severity: 'info',
      });
      return { snapshotChanged: true };
    }
    if (event?.type === 'tool_execution_start') {
      const name = event.toolName ?? event.name ?? 'tool';
      const tool_call_id = eventToolCallId(event);
      this.dropTrailingRawToolJson(name, tool_call_id);
      const item: SubagentToolItem = {
        type: 'tool',
        id: tool_call_id,
        tool_call_id,
        name,
        arguments: boundUnknown(event.args ?? event.input ?? {}),
        status: 'running',
        started_at: now,
      };
      this.toolIndex.set(
        tool_call_id ?? `item-${this.items.length}`,
        this.items.length,
      );
      this.items.push(item);
      return { snapshotChanged: true };
    }
    if (event?.type === 'tool_execution_end') {
      const id = eventToolCallId(event);
      const name = event.toolName ?? event.name ?? 'tool';
      const index = id ? this.toolIndex.get(id) : undefined;
      const payload = resultPayload(
        event.result ?? event.output ?? event.error,
        Boolean(event.isError),
      );
      if (index === undefined) {
        this.items.push({
          type: 'tool_result',
          id,
          tool_call_id: id,
          name,
          result: payload,
        });
        return { snapshotChanged: true };
      }
      const item: any = this.items[index];
      if (item.type === 'tool') {
        item.status = event.isError ? 'failed' : 'completed';
        item.result = payload;
        item.ended_at = now;
      }
      return { snapshotChanged: true };
    }
    return { snapshotChanged: false };
  }

  snapshot(
    source: SubagentThreadSnapshot['source'] = 'events',
  ): SubagentThreadSnapshot | undefined {
    return boundThreadSnapshot(
      {
        version: 1,
        created_at: this.createdAt,
        updated_at: new Date().toISOString(),
        source,
        items: this.items,
      },
      { textLimit: SNAPSHOT_TEXT_LIMIT },
    );
  }

  finalize(
    messages: any[],
    hasCollectedResponse = false,
  ): SubagentThreadSnapshot | undefined {
    const messageItems = assistantItemsFromMessages(messages);
    const priorItems = this.items.slice(0, this.currentAttemptStart);
    const currentItems = this.items.slice(this.currentAttemptStart);
    const initialItems: SubagentThreadItem[] = currentItems.filter(
      (item) => item.type === 'attempt' || isInitialUserItem(item),
    );
    const finalMessagesAlreadyHaveThinking = messageItems.some(
      (item) =>
        item.type === 'assistant' &&
        item.message.content.some((part) => part.type === 'thinking'),
    );
    const eventItems = currentItems
      .filter(
        (item) =>
          item.type !== 'attempt' &&
          !isInitialUserItem(item) &&
          !(
            hasCollectedResponse &&
            item.type === 'status' &&
            item.text === 'agent settled (awaiting result)' &&
            item.severity === 'info'
          ),
      )
      .map((item) =>
        finalizeEventItem(
          item,
          messageItems.length > 0,
          finalMessagesAlreadyHaveThinking,
        ),
      )
      .filter((item): item is SubagentThreadItem => Boolean(item));
    const currentAttemptItems = [
      ...initialItems,
      ...(messageItems.length
        ? interleaveMessagesWithToolRows(messageItems, eventItems)
        : eventItems),
    ];
    const items: SubagentThreadItem[] = [...priorItems, ...currentAttemptItems];
    const source =
      messageItems.length && eventItems.length
        ? 'mixed'
        : messageItems.length
          ? 'session_messages'
          : 'events';
    return boundThreadSnapshot(
      {
        version: 1,
        created_at: this.createdAt,
        updated_at: new Date().toISOString(),
        source,
        items,
      },
      { textLimit: SNAPSHOT_TEXT_LIMIT },
    );
  }

  private dropTrailingRawToolJson(
    toolName?: string,
    toolCallId?: string,
  ): void {
    const item = this.items.at(-1);
    if (
      item?.type !== 'assistant' ||
      !item.id?.startsWith('streaming-assistant-')
    )
      return;
    const textParts = item.message.content.filter(
      (part) => part.type === 'text',
    );
    if (
      item.message.content.some((part) => part.type !== 'text') ||
      !textParts.length
    )
      return;
    const text = textParts.map((part) => part.text).join('');
    const parsed = parseRawToolJson(text);
    if (!parsed) return;
    this.items.pop();
    writeSubagentsDebugLog(this.cwd, 'live_raw_tool_json_dropped', {
      toolName,
      toolCallId,
      jsonKind: parsed.kind,
      keys: parsed.keys,
      textLength: text.length,
    });
  }

  /** Preserve the delta-built row grouping, but append only completed blocks. */
  private appendAssistantBlock(text?: string, thinking?: string): void {
    const last = this.items.at(-1);
    let item =
      last?.type === 'assistant' && last.id?.startsWith('streaming-assistant-')
        ? last
        : undefined;
    if (!item) {
      item = {
        type: 'assistant',
        id: `streaming-assistant-${++this.streamingAssistantSequence}`,
        message: { role: 'assistant', content: [] },
      };
      this.items.push(item);
    }
    const content = item.message.content;
    if (thinking) {
      let part = content.find((part) => part.type === 'thinking');
      if (!part) {
        part = { type: 'thinking', text: '', thinking: '' };
        const firstText = content.findIndex((part) => part.type === 'text');
        if (firstText >= 0) content.splice(firstText, 0, part);
        else content.push(part);
      }
      const combined =
        truncateSnapshotText(
          `${part.thinking ?? part.text ?? ''}${thinking}`,
        ) ?? '';
      part.text = combined;
      part.thinking = combined;
    }
    if (text) {
      let part = content.find((part) => part.type === 'text');
      if (!part) {
        part = { type: 'text', text: '' };
        content.push(part);
      }
      part.text = truncateSnapshotText(`${part.text}${text}`) ?? '';
    }
  }

  private projectQueuedSteering(event: any): boolean {
    const pendingByText = new Map<string, SteeringProjectionRecord[]>();
    for (const record of this.steeringRecords) {
      if (record.state !== 'queued') continue;
      const entries = pendingByText.get(record.text) ?? [];
      entries.push(record);
      pendingByText.set(record.text, entries);
    }

    let changed = false;
    for (const text of steeringQueueTexts(event)) {
      const pending = pendingByText.get(text);
      if (pending?.length) {
        pending.shift();
        continue;
      }
      changed = true;
      const record: SteeringProjectionRecord = {
        id: `steering-${++this.steeringSequence}`,
        text,
        state: 'queued',
      };
      this.steeringRecords.push(record);
      this.items.push({
        type: 'user',
        id: record.id,
        label: 'queued',
        text: record.text,
      });
    }
    return changed;
  }

  private consumeQueuedSteering(event: any): boolean {
    const text = userMessageStartText(event);
    if (!text) return false;
    const record = this.steeringRecords.find(
      (entry) => entry.state === 'queued' && entry.text === text,
    );
    if (!record) return false;
    record.state = 'consumed';
    const index = this.items.findIndex(
      (item) => item.type === 'user' && item.id === record.id,
    );
    if (index >= 0) this.items.splice(index, 1);
    this.items.push({
      type: 'user',
      id: record.id,
      label: 'user',
      text: record.text,
    });
    return true;
  }
}

function assistantToolCallIds(item: SubagentThreadItem): Set<string> {
  const ids = new Set<string>();
  if (item.type !== 'assistant') return ids;
  for (const part of item.message.content)
    if (part.type === 'toolCall') ids.add(part.id);
  return ids;
}

function toolRowId(item: SubagentThreadItem): string | undefined {
  if (item.type === 'tool' || item.type === 'tool_result')
    return item.tool_call_id ?? item.id;
  if (item.type === 'bash') return item.tool_call_id ?? item.id;
  return undefined;
}

function interleaveMessagesWithToolRows(
  messageItems: SubagentThreadItem[],
  eventItems: SubagentThreadItem[],
): SubagentThreadItem[] {
  const used = new Set<number>();
  const ordered: SubagentThreadItem[] = [];
  const deferredMessages: SubagentThreadItem[] = [];
  for (const messageItem of messageItems) {
    const ids = assistantToolCallIds(messageItem);
    if (!ids.size) {
      deferredMessages.push(messageItem);
      continue;
    }
    for (let index = 0; index < eventItems.length; index++) {
      if (used.has(index)) continue;
      const id = toolRowId(eventItems[index]!);
      if (id && ids.has(id)) break;
      ordered.push(eventItems[index]!);
      used.add(index);
    }
    ordered.push(messageItem);
    for (let index = 0; index < eventItems.length; index++) {
      if (used.has(index)) continue;
      const id = toolRowId(eventItems[index]!);
      if (id && ids.has(id)) {
        ordered.push(eventItems[index]!);
        used.add(index);
      }
    }
  }
  for (let index = 0; index < eventItems.length; index++)
    if (!used.has(index)) ordered.push(eventItems[index]!);
  ordered.push(...deferredMessages);
  return ordered;
}

function assistantItemsFromMessages(messages: any[]): SubagentThreadItem[] {
  const items: SubagentThreadItem[] = [];
  for (const msg of messages) {
    if (msg?.role !== 'assistant') continue;
    if (typeof msg.content === 'string') {
      if (msg.content.trim())
        items.push({
          type: 'assistant',
          message: {
            role: 'assistant',
            content: [
              { type: 'text', text: truncateSnapshotText(msg.content) ?? '' },
            ],
            usage: msg.usage,
          },
        });
      continue;
    }
    if (!Array.isArray(msg.content)) continue;
    const content = msg.content.flatMap((part: any) => {
      if (part?.type === 'text' && typeof part.text === 'string')
        return [
          {
            type: 'text' as const,
            text: truncateSnapshotText(part.text) ?? '',
          },
        ];
      if (part?.type === 'thinking') {
        const thinking =
          typeof part.thinking === 'string'
            ? part.thinking
            : typeof part.text === 'string'
              ? part.text
              : '';
        return thinking
          ? [
              {
                type: 'thinking' as const,
                text: truncateSnapshotText(thinking),
                thinking: truncateSnapshotText(thinking),
              },
            ]
          : [];
      }
      if (
        (part?.type === 'toolCall' || part?.type === 'tool_call') &&
        typeof part.name === 'string'
      )
        return [
          {
            type: 'toolCall' as const,
            id: String(
              part.id ?? part.toolCallId ?? part.tool_call_id ?? part.name,
            ),
            name: part.name,
            arguments: part.arguments ?? part.args ?? part.input ?? {},
          },
        ];
      return [];
    });
    if (content.length)
      items.push({
        type: 'assistant',
        id: msg.id,
        message: {
          role: 'assistant',
          content,
          stopReason: msg.stopReason,
          errorMessage: msg.errorMessage,
          usage: msg.usage,
        },
      });
  }
  return items;
}

/** Preserve session precedence without copying content between message sources. */
function finalizeEventItem(
  item: SubagentThreadItem,
  hasFinalMessages: boolean,
  finalMessagesAlreadyHaveThinking: boolean,
): SubagentThreadItem | undefined {
  if (item.type !== 'assistant' || !hasFinalMessages) return item;
  if (finalMessagesAlreadyHaveThinking) return undefined;
  const thinkingContent = item.message.content
    .filter(
      (part): part is { type: 'thinking'; text?: string; thinking?: string } =>
        part.type === 'thinking' &&
        Boolean((part.thinking ?? part.text)?.trim()),
    )
    .map((part) => ({
      type: 'thinking' as const,
      text: truncateSnapshotText(part.text),
      thinking: truncateSnapshotText(part.thinking ?? part.text),
    }));
  return thinkingContent.length
    ? { ...item, message: { ...item.message, content: thinkingContent } }
    : undefined;
}
