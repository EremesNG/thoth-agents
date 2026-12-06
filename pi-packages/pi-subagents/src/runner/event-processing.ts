import type { AgentSession } from '@earendil-works/pi-coding-agent';
import { listNativeTools, measureLagSpan } from '@thoth-agents/pi-core';
import {
  DEFAULT_MAX_TOTAL_TIMEOUT_MS,
  DEFAULT_STALL_SUSPEND_MAX_MS,
  DEFAULT_TOOL_STALL_TIMEOUT_MS,
} from '../config.js';
import { writeSubagentsDebugLog } from '../debug.js';
import {
  classifyAssistantFailure,
  classifyThrownError,
  normalizeErrorMetadata,
  SubagentStructuredError,
} from '../error-metadata.js';
import type { SubagentInteractionRequest } from '../interaction-channel.js';
import {
  consumeLatestInteractionRequest,
  interactionRequestFromCandidate,
  sanitizeInteractionTransportText,
} from '../interaction-channel.js';
import {
  registerSubagentRuntimeToolDefinition,
  resolveSubagentExternalToolDefinitionFromInfo,
} from '../thread-view.js';
import type {
  SubagentActivity,
  SubagentErrorMetadata,
  SubagentLiveActivity,
  SubagentLiveActivityProjection,
  SubagentOrchestratorChannel,
  SubagentRuntimeMetrics,
  SubagentThreadSnapshot,
  UsageStats,
} from '../types.js';
import { teardownSubagentSession } from './session-teardown.js';
import {
  assistantAccountingMessage,
  SubagentRuntimeMetricsTracker,
  ThreadSnapshotBuilder,
} from './snapshot-builder.js';
import { resolveToolStallBudget } from './tool-stall-budget.js';

function emptyUsage(): UsageStats {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    cost: 0,
    contextTokens: 0,
    turns: 0,
  };
}

function addUsage(total: UsageStats, usage: any): UsageStats {
  return {
    input: total.input + (usage?.input ?? 0),
    output: total.output + (usage?.output ?? 0),
    cacheRead: total.cacheRead + (usage?.cacheRead ?? 0),
    cacheWrite: total.cacheWrite + (usage?.cacheWrite ?? 0),
    cost: total.cost + (usage?.cost?.total ?? usage?.cost ?? 0),
    contextTokens: usage?.totalTokens ?? total.contextTokens,
    turns: total.turns,
  };
}

function summarizeInteractionCarrier(value: unknown): unknown {
  if (!value || typeof value !== 'object') return { type: typeof value };
  const record = value as Record<string, unknown>;
  return {
    keys: Object.keys(record),
    hasInteractionRequest: Object.hasOwn(record, 'interactionRequest'),
    hasInteractionRequestSnake: Object.hasOwn(record, 'interaction_request'),
    details:
      record.details && typeof record.details === 'object'
        ? summarizeInteractionCarrier(record.details)
        : undefined,
  };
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

function debugLog(cwd: string | undefined, scope: string, data: unknown): void {
  writeSubagentsDebugLog(cwd, scope, data);
}

function formatToolCall(name: string, args: any): string {
  const input = args ?? {};
  if (name === 'read') {
    const file = input.path ?? input.file_path ?? input.file ?? '';
    const offset = input.offset ?? 1;
    const limit = input.limit;
    const range = limit
      ? `:${offset}-${offset + limit - 1}`
      : offset && offset !== 1
        ? `:${offset}`
        : '';
    return `read ${file}${range}`.trim();
  }
  if (name === 'bash')
    return `bash ${String(input.command ?? '').split('\n')[0] ?? ''}`.trim();
  if (name === 'edit')
    return `edit ${input.path ?? input.file_path ?? ''}`.trim();
  if (name === 'write')
    return `write ${input.path ?? input.file_path ?? ''}`.trim();
  if (name.startsWith('memory_')) return name;
  return `${name} ${shortJson(input)}`.trim();
}

function eventTranscript(event: any): string {
  // Completed text replaces the concatenated delta stream, without separators.
  if (event?.type === 'message_end' && event.message?.role === 'assistant')
    return sanitizeInteractionTransportText(
      assistantMessageText(event.message, ''),
    );

  if (event?.type === 'tool_execution_start') {
    const name = event.toolName ?? 'tool';
    return `\n\n${formatToolCall(name, event.args ?? event.input ?? {})}\n`;
  }
  if (event?.type === 'tool_execution_end') {
    const result = event.result ?? event.output ?? event.error;
    const summary =
      result !== undefined
        ? `\n${sanitizeInteractionTransportText(shortJson(result, 500))}\n`
        : '';
    return `${summary}\n${event.isError ? 'failed' : 'done'}\n`;
  }
  if (event?.type === 'message_start' && event.message?.role === 'assistant')
    return '\n\nPreparing for response\n\n';
  if (event?.type === 'auto_retry_start') return '\n\nauto retry start\n';
  if (event?.type === 'auto_retry_end') return '\n\nauto retry end\n';
  if (event?.type === 'agent_settled')
    return '\n\nagent settled (awaiting result)\n';
  return '';
}

function activityMessage(
  event: any,
  transcriptChunk: string,
): string | undefined {
  if (!transcriptChunk.trim()) return undefined;
  if (event?.type === 'message_start' && event.message?.role === 'assistant')
    return 'preparing response';
  if (event?.type === 'tool_execution_start')
    return formatToolCall(
      event.toolName ?? 'tool',
      event.args ?? event.input ?? {},
    );
  if (event?.type === 'tool_execution_end')
    return event.isError ? 'tool failed' : 'tool completed';
  if (event?.type === 'auto_retry_start') return 'auto retry start';
  if (event?.type === 'auto_retry_end') return 'auto retry end';
  if (event?.type === 'agent_settled') return 'agent settled (awaiting result)';
  return undefined;
}

function extractStructuredInteractionRequest(
  value: unknown,
): SubagentInteractionRequest | undefined {
  return interactionRequestFromCandidate(value);
}

function lastAssistantFailure(
  messages: any[],
): { stopReason?: string; errorMessage?: string } | undefined {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message?.role !== 'assistant') continue;
    if (
      message?.stopReason === 'error' ||
      message?.stopReason === 'aborted' ||
      typeof message?.errorMessage === 'string'
    ) {
      return {
        stopReason: message.stopReason,
        errorMessage: message.errorMessage,
      };
    }
    return undefined;
  }
  return undefined;
}

function eventToolCallId(event: any): string | undefined {
  return (
    event?.toolCallId ?? event?.tool_call_id ?? event?.toolUseId ?? event?.id
  );
}

function toolDefinitionFromSession(
  session: any,
  name: string | undefined,
): unknown {
  if (!name) return undefined;
  const direct = session.getToolDefinition?.(name);
  if (direct) return direct;
  try {
    const allTools = session.getAllTools?.();
    if (Array.isArray(allTools)) {
      const info = allTools.find((tool) => tool?.name === name);
      return info
        ? (resolveSubagentExternalToolDefinitionFromInfo(name, info) ?? info)
        : undefined;
    }
  } catch {}
  return undefined;
}

function activityLabel(
  kind: SubagentLiveActivity['kind'],
  toolNames: string[] = [],
): string {
  if (kind === 'thinking') return 'thinking';
  if (kind === 'streaming_response') return 'streaming response';
  const suffix = toolNames.join(', ');
  if (kind === 'tool_running') return `running tool: ${suffix}`;
  if (kind === 'tool_completed') return `tool completed: ${suffix}`;
  return `tool failed: ${suffix}`;
}

class LiveActivityReducer {
  private trail: SubagentLiveActivity[] = [];
  private activeTools = new Map<string, string>();
  private current?: SubagentLiveActivity;

  project(): SubagentLiveActivityProjection | undefined {
    if (!this.trail.length && !this.current) return undefined;
    return { trail: this.trail.slice(-3), current: this.current };
  }

  thinking(): SubagentLiveActivityProjection | undefined {
    return this.push({ kind: 'thinking', label: activityLabel('thinking') });
  }

  streaming(): SubagentLiveActivityProjection | undefined {
    return this.push({
      kind: 'streaming_response',
      label: activityLabel('streaming_response'),
    });
  }

  toolStart(
    id: string | undefined,
    name: string,
  ): SubagentLiveActivityProjection | undefined {
    if (id) this.activeTools.set(id, name);
    return this.emitRunningTools();
  }

  toolEnd(
    id: string | undefined,
    name: string,
    failed: boolean,
  ): SubagentLiveActivityProjection | undefined {
    if (id) this.activeTools.delete(id);
    this.push({
      kind: failed ? 'tool_failed' : 'tool_completed',
      label: activityLabel(failed ? 'tool_failed' : 'tool_completed', [name]),
      tool_names: [name],
    });
    return this.activeTools.size ? this.emitRunningTools() : this.project();
  }

  private emitRunningTools(): SubagentLiveActivityProjection | undefined {
    const toolNames = [...this.activeTools.values()];
    return this.push({
      kind: 'tool_running',
      label: activityLabel('tool_running', toolNames),
      tool_names: toolNames,
    });
  }

  private push(
    next: SubagentLiveActivity,
  ): SubagentLiveActivityProjection | undefined {
    const last = this.trail.at(-1);
    if (!last || last.label !== next.label || last.kind !== next.kind) {
      this.trail.push(next);
      if (this.trail.length > 3) this.trail = this.trail.slice(-3);
    }
    this.current = next;
    return this.project();
  }
}

function isFinalAssistantMessage(message: any): boolean {
  return (
    message?.role === 'assistant' &&
    (message.stopReason == null ||
      message.stopReason === 'stop' ||
      message.stopReason === 'length') &&
    typeof message.errorMessage !== 'string' &&
    !(
      Array.isArray(message.content) &&
      message.content.some((part: any) => part?.type === 'toolCall')
    )
  );
}

function collectFinalizedAssistantText(
  messages: any[],
  separator = '\n',
): string {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message?.role !== 'assistant') continue;
    return isFinalAssistantMessage(message)
      ? assistantMessageText(message, separator).trim()
      : '';
  }
  return '';
}

export async function promptWithInactivity(
  session: any,
  prompt: string,
  stallTimeoutMs: number,
  signal: AbortSignal,
  onActivity?: (activity: SubagentActivity) => void,
  delegatedContext?: string,
  cwd?: string,
  systemPrompt?: string,
  taskId?: string,
  promptLabel: 'delegated_task' | 'continuation' = 'delegated_task',
  displayPrompt = prompt,
  attempt = 1,
  onQueuedMessageStart?: () => void,
  previousSnapshot?: SubagentThreadSnapshot,
  onQuestionPendingChange?: SubagentOrchestratorChannel['onPendingChange'],
  stallSuspendMaxMs = DEFAULT_STALL_SUSPEND_MAX_MS,
  toolStallTimeoutMs = DEFAULT_TOOL_STALL_TIMEOUT_MS,
  maxTotalTimeoutMs = DEFAULT_MAX_TOTAL_TIMEOUT_MS,
  sessionId?: string,
  waitForEventCapacity?: () => Promise<void> | undefined,
): Promise<{
  result: string;
  usage: UsageStats;
  runtime_metrics: SubagentRuntimeMetrics;
  thread_snapshot?: SubagentThreadSnapshot;
  interaction_request?: SubagentInteractionRequest;
}> {
  let output = '';
  const snapshotBuilder = new ThreadSnapshotBuilder(
    displayPrompt,
    delegatedContext,
    cwd,
    previousSnapshot,
    promptLabel,
    attempt,
  );
  const liveActivity = new LiveActivityReducer();
  let latestInteractionRequest: SubagentInteractionRequest | undefined;
  const seenInteractionRequests = new Set<string>();
  const runtimeMetricsTracker = new SubagentRuntimeMetricsTracker(session);
  let usage = runtimeMetricsTracker.snapshot().usage ?? emptyUsage();
  let transcript = `${systemPrompt ? `# system prompt\n\n${systemPrompt}\n\n` : ''}# ${promptLabel === 'continuation' ? 'continuation prompt' : 'delegated prompt'}\n\n${prompt}\n\n# subagent execution\n`;
  let lastActivity = Date.now();
  let lastSessionEventAt = lastActivity;
  let lastSessionEventType = 'none';
  let settledAfterLastStart = false;
  let stallDetails: Record<string, string> | undefined;
  let stalled = false;
  let compactionStartedAt: number | undefined;
  let retryBackoffStartedAt: number | undefined;
  const initialMessagesLength =
    promptLabel === 'continuation' && Array.isArray(session.messages)
      ? session.messages.length
      : 0;
  let sawToolActivity = false;
  const failedToolNames = new Set<string>();
  const attemptAssistantMessages: any[] = [];
  let sessionCompacted = false;
  let piRetryAttempts = 0;
  let sawInitialUserMessage = false;
  const activeToolCalls = new Map<
    string,
    { name: string; startTime: number; lastUpdate: number; budgetMs: number }
  >();
  const refreshInactivityBudget = (now = Date.now()): void => {
    lastActivity = now;
    for (const tool of activeToolCalls.values()) tool.lastUpdate = now;
  };
  const emitActivity = (
    activity: SubagentActivity & { persist: boolean },
  ): void => {
    const snapshot = runtimeMetricsTracker.snapshot();
    usage = snapshot.usage ?? {
      ...usage,
      turns: snapshot.runtime_metrics.turns ?? usage.turns,
    };
    onActivity?.({
      ...activity,
      usage,
      runtime_metrics: snapshot.runtime_metrics,
    });
  };
  emitActivity({
    persist: false,
    message: 'session started',
    prompt,
    system_prompt: systemPrompt,
    transcript,
    thread_snapshot: snapshotBuilder.snapshot(),
    pi_retry_attempts: piRetryAttempts,
    live_activity: liveActivity.project(),
  });
  const reportInteractionRequest = (
    request: SubagentInteractionRequest,
    thread_snapshot?: SubagentThreadSnapshot,
  ): void => {
    if (seenInteractionRequests.has(request.requestId)) return;
    seenInteractionRequests.add(request.requestId);
    latestInteractionRequest = request;
    debugLog(cwd, 'interaction_bridge_payload_detected', {
      requestId: request.requestId,
      kind: request.kind,
      origin: request.origin,
      requester: request.requester,
      hasPrompt: Boolean(request.prompt),
      hasPayload: request.payload !== undefined,
    });
    emitActivity({
      persist: true,
      message: 'interaction required',
      output,
      transcript,
      thread_snapshot: thread_snapshot ?? snapshotBuilder.snapshot(),
      interaction_request: request,
      pi_retry_attempts: piRetryAttempts,
      live_activity: liveActivity.project(),
    });
  };
  const handleSessionEvent = (event: any) => {
    lastActivity = Date.now();
    lastSessionEventAt = lastActivity;
    lastSessionEventType =
      typeof event?.type === 'string' ? event.type : 'unknown';
    if (event?.type === 'agent_start') settledAfterLastStart = false;
    if (event?.type === 'agent_settled') settledAfterLastStart = true;
    const observedAt = lastActivity;
    // Backoff is silent; any subsequent session event resumes execution.
    if (retryBackoffStartedAt !== undefined) {
      retryBackoffStartedAt = undefined;
      refreshInactivityBudget(observedAt);
    }
    if (event?.type === 'auto_retry_start') retryBackoffStartedAt = observedAt;
    // Interim events and duplicate starts must not extend the compaction ceiling.
    if (event?.type === 'compaction_start') compactionStartedAt ??= observedAt;
    if (event?.type === 'compaction_end' && compactionStartedAt !== undefined) {
      compactionStartedAt = undefined;
      refreshInactivityBudget(observedAt);
    }
    debugLog(cwd, 'runner_event', {
      type: event?.type,
      messageRole: event?.message?.role,
      assistantEventType: event?.assistantMessageEvent?.type,
      hasDelta: typeof event?.assistantMessageEvent?.delta === 'string',
      toolName: event?.toolName,
      toolCallId: event?.toolCallId,
      isError: event?.isError,
      resultKeys:
        event?.result && typeof event.result === 'object'
          ? Object.keys(event.result)
          : undefined,
      interactionCarrier:
        event?.type === 'tool_execution_end'
          ? summarizeInteractionCarrier(event?.result)
          : undefined,
    });
    // Token-level payloads carry liveness only, including unknown update kinds.
    if (event?.type === 'message_update') return;
    if (event?.type === 'tool_execution_update') {
      const toolCallId = eventToolCallId(event);
      const toolCall = toolCallId && activeToolCalls.get(toolCallId);
      if (toolCall) toolCall.lastUpdate = observedAt;
      const request = extractStructuredInteractionRequest(event.partialResult);
      if (request) reportInteractionRequest(request);
      return;
    }
    if (event?.type === 'auto_retry_start') piRetryAttempts += 1;
    if (event?.type === 'compaction_end' && event.result != null)
      sessionCompacted = true;
    if (event?.type === 'message_end' && event.message?.role === 'assistant')
      attemptAssistantMessages.push(event.message);
    if (event?.type === 'message_start' && event?.message?.role === 'user') {
      if (sawInitialUserMessage) onQueuedMessageStart?.();
      sawInitialUserMessage = true;
    }
    if (
      typeof event?.type === 'string' &&
      event.type.startsWith('tool_execution_')
    ) {
      sawToolActivity = true;
      if (event.type === 'tool_execution_end' && event.isError)
        failedToolNames.add(event.toolName ?? event.name ?? 'tool');
      registerSubagentRuntimeToolDefinition(
        taskId,
        event?.toolName,
        toolDefinitionFromSession(session, event?.toolName),
      );
      const toolCallId = eventToolCallId(event);
      if (event.type === 'tool_execution_start' && toolCallId)
        activeToolCalls.set(toolCallId, {
          name: event.toolName ?? event.name ?? 'tool',
          startTime: observedAt,
          lastUpdate: observedAt,
          budgetMs: resolveToolStallBudget(
            event.toolName ?? event.name ?? 'tool',
            event.args,
            Math.max(toolStallTimeoutMs, stallTimeoutMs),
            maxTotalTimeoutMs,
          ),
        });
      if (event.type === 'tool_execution_end' && toolCallId)
        activeToolCalls.delete(toolCallId);
    }
    const runtimeSnapshot = runtimeMetricsTracker.observe(
      event,
      session,
      observedAt,
    );
    usage = runtimeSnapshot.usage ?? {
      ...usage,
      turns: runtimeSnapshot.runtime_metrics.turns ?? usage.turns,
    };
    const snapshotUpdate = snapshotBuilder.update(event);
    const thread_snapshot = snapshotBuilder.snapshot();
    const transcriptChunk = eventTranscript(event);
    transcript += transcriptChunk;
    const interactionRequest = extractStructuredInteractionRequest(
      event?.result ?? event,
    );
    if (interactionRequest) {
      reportInteractionRequest(interactionRequest, thread_snapshot);
    } else if (event?.type === 'tool_execution_end' && event?.isError) {
      const latest = consumeLatestInteractionRequest({ origin: 'subagent' });
      if (latest) {
        debugLog(cwd, 'interaction_bridge_payload_recovered_from_channel', {
          requestId: latest.requestId,
          kind: latest.kind,
          origin: latest.origin,
          requester: latest.requester,
          hasPrompt: Boolean(latest.prompt),
          hasPayload: latest.payload !== undefined,
          carrier: summarizeInteractionCarrier(event.result),
        });
        reportInteractionRequest(latest, thread_snapshot);
      } else {
        debugLog(cwd, 'interaction_bridge_payload_missing', {
          toolName: event.toolName,
          carrier: summarizeInteractionCarrier(event.result),
        });
      }
    }
    if (snapshotUpdate.activityMessage) {
      emitActivity({
        persist: false,
        message: snapshotUpdate.activityMessage,
        output,
        transcript,
        thread_snapshot,
        interaction_request: latestInteractionRequest,
        pi_retry_attempts: piRetryAttempts,
        live_activity: liveActivity.project(),
      });
    }
    if (
      event?.type === 'message_end' &&
      event.message?.role === 'assistant' &&
      !runtimeSnapshot.usage
    )
      usage = addUsage(usage, event.message.usage);
    const assistant_message =
      event?.type === 'message_end'
        ? assistantAccountingMessage(event.message)
        : undefined;
    if (assistant_message) output += transcriptChunk;
    const message =
      activityMessage(event, transcriptChunk) ??
      (event?.type === 'turn_end'
        ? 'turn completed'
        : event?.type === 'compaction_start'
          ? 'context compaction started'
          : event?.type === 'compaction_end'
            ? event.aborted
              ? 'context compaction aborted'
              : 'context compacted'
            : undefined);
    if (!message && !assistant_message) return;
    const toolCallId = eventToolCallId(event);
    const toolName = event?.toolName ?? event?.name ?? 'tool';
    let projection = liveActivity.project();
    if (event?.type === 'tool_execution_start')
      projection = liveActivity.toolStart(toolCallId, toolName);
    else if (event?.type === 'tool_execution_end')
      projection = liveActivity.toolEnd(
        toolCallId,
        toolName,
        Boolean(event?.isError),
      );
    else if (assistant_message)
      projection = transcriptChunk.trim()
        ? liveActivity.streaming()
        : liveActivity.thinking();
    emitActivity({
      persist:
        event?.type === 'tool_execution_end' || event?.type === 'turn_end',
      message: message ?? 'assistant message completed',
      ...(assistant_message ? { output } : {}),
      transcript,
      thread_snapshot,
      interaction_request: latestInteractionRequest,
      pi_retry_attempts: piRetryAttempts,
      live_activity: projection,
      ...(assistant_message
        ? { assistant_message, observed_at: observedAt }
        : {}),
    });
  };
  const unsubscribe =
    session.subscribe?.((event: any) =>
      measureLagSpan('subagents.event', () => handleSessionEvent(event), {
        type: String(event?.type ?? 'unknown'),
      }),
    ) ?? (() => {});
  let pipeWait: Promise<void> | undefined;
  let nativePipeWait:
    | Map<string, { since: number; excluded: number }>
    | undefined;
  // AgentSession publishes activity synchronously. The core agent awaits its
  // subscribers, including AgentSession, in order before producing more events.
  const unsubscribePipeFlow = waitForEventCapacity
    ? (session as AgentSession).agent.subscribe(() => {
        if (pipeWait) return pipeWait;
        const capacity = waitForEventCapacity();
        if (!capacity) return;
        const began = Date.now();
        pipeWait = capacity.finally(() => {
          pipeWait = undefined;
          const ended = Date.now();
          const excluded = (since: number) =>
            Math.max(0, ended - Math.max(began, since));
          lastActivity += excluded(lastActivity);
          for (const tool of activeToolCalls.values())
            tool.lastUpdate += excluded(tool.lastUpdate);
          if (sessionId) {
            const next = new Map<string, { since: number; excluded: number }>();
            for (const { key, since } of listNativeTools(sessionId)) {
              const prior = nativePipeWait?.get(key);
              next.set(key, {
                since,
                excluded:
                  (prior?.since === since ? prior.excluded : 0) +
                  excluded(since),
              });
            }
            nativePipeWait = next;
          }
        });
        return pipeWait;
      })
    : undefined;
  let questionPending = false;
  let outstandingQuestions = 0;
  const unsubscribePending = onQuestionPendingChange?.((pending, count) => {
    if (questionPending && !pending) {
      // Answering resumes a fresh inactivity budget, including other active tools.
      refreshInactivityBudget();
    }
    questionPending = pending;
    outstandingQuestions = count ?? Number(pending);
  });
  const interval = setInterval(
    () => {
      if (stalled) return;
      const stalledAt = Date.now();
      const suspension =
        compactionStartedAt !== undefined
          ? { reason: 'compaction', startedAt: compactionStartedAt }
          : retryBackoffStartedAt !== undefined
            ? { reason: 'auto_retry', startedAt: retryBackoffStartedAt }
            : undefined;
      const nativeTools = sessionId ? listNativeTools(sessionId) : [];
      const nativeBudgetMs = Math.min(
        Math.max(toolStallTimeoutMs, stallTimeoutMs),
        maxTotalTimeoutMs,
      );
      let budgetKind = 'session';
      let budgetMs = stallTimeoutMs;
      // Questions pause ordinary inactivity, not the maintenance safety ceiling.
      if (suspension) {
        if (stalledAt - suspension.startedAt <= stallSuspendMaxMs) return;
      } else {
        if (questionPending || pipeWait) return;
        if (activeToolCalls.size === 0 && nativeTools.length === 0) {
          if (stalledAt - lastActivity <= stallTimeoutMs) return;
        } else {
          const expiredTool = [...activeToolCalls.values()].find(
            (tool) => stalledAt - tool.lastUpdate > tool.budgetMs,
          );
          const expiredNativeTool = nativeTools.find((tool) => {
            const wait = nativePipeWait?.get(tool.key);
            const excluded = wait?.since === tool.since ? wait.excluded : 0;
            return stalledAt - tool.since - excluded > nativeBudgetMs;
          });
          if (!expiredTool && !expiredNativeTool) return;
          budgetKind = 'tool';
          budgetMs = expiredTool?.budgetMs ?? nativeBudgetMs;
        }
      }
      // Capture before abort: cleanup can emit events and clear tracked tools.
      stallDetails = {
        stall_timeout_ms: String(stallTimeoutMs),
        ...(!suspension
          ? {
              stall_budget_kind: budgetKind,
              stall_budget_ms: String(budgetMs),
            }
          : {}),
        ...(suspension
          ? {
              stall_suspend_max_ms: String(stallSuspendMaxMs),
              stall_suspend_reason: suspension.reason,
              ms_since_stall_suspend_start: String(
                stalledAt - suspension.startedAt,
              ),
            }
          : {}),
        ms_since_last_session_event: String(stalledAt - lastSessionEventAt),
        last_session_event_type: lastSessionEventType,
        active_tools:
          [
            ...[...activeToolCalls.values()].map(
              (tool) =>
                `${tool.name} (${stalledAt - tool.lastUpdate}ms since update)`,
            ),
            ...nativeTools.map(
              (tool) =>
                `${tool.name} (${stalledAt - tool.since}ms since update)`,
            ),
          ].join(', ') || 'none',
        settled_after_last_start: String(settledAfterLastStart),
        outstanding_orchestrator_questions: String(outstandingQuestions),
      };
      stalled = true;
      const stallMessage = suspension
        ? `stalled during ${suspension.reason} for ${stallSuspendMaxMs}ms; aborting session`
        : `stalled for ${budgetMs}ms (${budgetKind} budget); aborting session`;
      transcript += `\n\n--- stall ---\n${stallMessage}\n`;
      emitActivity({
        persist: false,
        message: stallMessage,
        output,
        transcript,
        thread_snapshot: snapshotBuilder.snapshot(),
        interaction_request: latestInteractionRequest,
        pi_retry_attempts: piRetryAttempts,
        live_activity: liveActivity.project(),
      });
      session.abort?.().catch?.(() => {});
    },
    Math.min(5000, Math.max(500, stallTimeoutMs / 4)),
  );
  try {
    let promptError: unknown;
    try {
      if (signal.aborted) throw new Error('Subagent was aborted');
      await session.prompt(prompt);
    } catch (error) {
      promptError = error;
    }
    runtimeMetricsTracker.refresh(session);
    const finalRuntimeSnapshot = runtimeMetricsTracker.snapshot();
    usage = finalRuntimeSnapshot.usage ?? {
      ...usage,
      turns: finalRuntimeSnapshot.runtime_metrics.turns ?? usage.turns,
    };
    const currentMessages =
      sessionCompacted && promptLabel === 'continuation'
        ? attemptAssistantMessages
        : (session.messages ?? []).slice(initialMessagesLength);
    let thread_snapshot = snapshotBuilder.finalize(currentMessages);
    debugLog(cwd, 'runner_final_snapshot', {
      source: thread_snapshot?.source,
      items: thread_snapshot?.items.map((item) => ({
        type: item.type,
        label: (item as any).label,
        name: (item as any).name,
        status: (item as any).status,
        assistantContent:
          item.type === 'assistant'
            ? item.message.content.map((part: any) => part.type)
            : undefined,
      })),
    });
    if (stalled) {
      const metadata = normalizeErrorMetadata({
        category: 'stall_timeout',
        phase: 'runner_session',
        partial_result_available: Boolean(
          output.trim() || thread_snapshot?.items?.length,
        ),
        details: stallDetails,
      });
      transcript += `\n\n# subagent failure\n\n${metadata.message}`;
      emitActivity({
        persist: false,
        message: `failed: ${metadata.message}`,
        output: '',
        transcript,
        usage,
        thread_snapshot,
        interaction_request: latestInteractionRequest,
        pi_retry_attempts: piRetryAttempts,
        live_activity: liveActivity.project(),
      });
      throw new SubagentStructuredError(metadata);
    }
    const classificationMessages =
      sessionCompacted ||
      !currentMessages.some((message: any) => message?.role === 'assistant')
        ? attemptAssistantMessages
        : currentMessages;
    const assistantFailure = lastAssistantFailure(classificationMessages);
    if (assistantFailure) {
      const metadata =
        assistantFailure.stopReason === 'aborted'
          ? normalizeErrorMetadata({
              category: 'interrupted',
              phase: 'assistant_final',
              message: 'Assistant aborted without a final response.',
              partial_result_available: false,
              details: { interrupt_reason: 'assistant_aborted' },
            })
          : classifyAssistantFailure({
              ...assistantFailure,
              sawToolActivity,
            });
      if (metadata) {
        transcript += `\n\n# subagent failure\n\n${metadata.message}`;
        emitActivity({
          persist: false,
          message: `failed: ${metadata.message}`,
          output: '',
          transcript,
          usage,
          thread_snapshot,
          interaction_request: latestInteractionRequest,
          pi_retry_attempts: piRetryAttempts,
          live_activity: liveActivity.project(),
        });
        throw new SubagentStructuredError(metadata);
      }
    }
    const finalizedAssistantText = sanitizeInteractionTransportText(
      collectFinalizedAssistantText(
        classificationMessages,
        classificationMessages === attemptAssistantMessages ? '' : '\n',
      ),
    );
    if (promptError && finalizedAssistantText) {
      thread_snapshot = snapshotBuilder.finalize(currentMessages, true);
      transcript += `\n\n# final assistant text\n\n${finalizedAssistantText}`;
      emitActivity({
        persist: false,
        message: 'collected final response',
        output: finalizedAssistantText,
        transcript,
        usage,
        thread_snapshot,
        interaction_request: latestInteractionRequest,
        pi_retry_attempts: piRetryAttempts,
        live_activity: liveActivity.project(),
      });
      return {
        result: finalizedAssistantText,
        usage,
        runtime_metrics: finalRuntimeSnapshot.runtime_metrics,
        thread_snapshot,
        interaction_request: latestInteractionRequest,
      };
    }
    if (promptError) throw promptError;
    const latestClassifiedMessage = classificationMessages.findLast(
      (message: any) => message?.role === 'assistant',
    );
    const messageText = sessionCompacted
      ? collectFinalizedAssistantText(attemptAssistantMessages, '')
      : currentMessages.some((message: any) => message?.role === 'assistant') &&
          isFinalAssistantMessage(latestClassifiedMessage)
        ? collectAssistantText(currentMessages)
        : '';
    const streamedFallback = !isFinalAssistantMessage(latestClassifiedMessage)
      ? ''
      : sawToolActivity || sessionCompacted
        ? collectFinalizedAssistantText(attemptAssistantMessages, '')
        : output.trim();
    const collected = sanitizeInteractionTransportText(
      messageText || streamedFallback,
    );
    if (!collected.trim()) {
      const toolNames = [...failedToolNames].slice(0, 3);
      const metadata = toolNames.length
        ? normalizeErrorMetadata({
            category: 'tool_failure',
            phase: 'tool_execution',
            message:
              'Subagent terminated after tool failure without a final response.',
            partial_result_available: false,
            source: { tool: toolNames[0], operation: 'tool_execution' },
            details: {
              tool_names: toolNames.join(', '),
              tool_status: 'failed',
            },
          })
        : (classifyAssistantFailure({ sawToolActivity }) ??
          normalizeErrorMetadata({
            category: sawToolActivity
              ? 'empty_response_after_tools'
              : 'empty_response_no_tools',
            phase: 'assistant_final',
            message: sawToolActivity
              ? 'Subagent completed tool execution but did not produce a final response.'
              : 'Subagent finished without a final response.',
            partial_result_available: false,
          }));
      transcript += `\n\n# subagent failure\n\n${metadata.message}`;
      emitActivity({
        persist: false,
        message: `failed: ${metadata.message}`,
        output: '',
        transcript,
        usage,
        thread_snapshot,
        interaction_request: latestInteractionRequest,
        pi_retry_attempts: piRetryAttempts,
        live_activity: liveActivity.project(),
      });
      throw new SubagentStructuredError(metadata);
    }
    thread_snapshot = snapshotBuilder.finalize(currentMessages, true);
    transcript += `\n\n# final assistant text\n\n${collected}`;
    emitActivity({
      persist: false,
      message: 'collected final response',
      output: collected,
      transcript,
      usage,
      thread_snapshot,
      interaction_request: latestInteractionRequest,
      pi_retry_attempts: piRetryAttempts,
      live_activity: liveActivity.project(),
    });
    return {
      result: collected,
      usage,
      runtime_metrics: finalRuntimeSnapshot.runtime_metrics,
      thread_snapshot,
      interaction_request: latestInteractionRequest,
    };
  } finally {
    clearInterval(interval);
    unsubscribePending?.();
    unsubscribePipeFlow?.();
    unsubscribe();
    await teardownSubagentSession(session);
  }
}

function assistantMessageText(
  message: { content?: unknown },
  separator = '\n',
): string {
  const content = message?.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join(separator);
}

export function collectAssistantText(messages: any[]): string {
  for (let index = messages.length - 1; index >= 0; index--) {
    const msg = messages[index];
    if (!isFinalAssistantMessage(msg)) continue;
    const text = assistantMessageText(msg).trim();
    if (text) return text;
  }
  return '';
}

export function structuredMetadataFromError(
  error: unknown,
  context: {
    provider?: string;
    model?: string;
    operation?: string;
    phase?:
      | 'runner_invoke'
      | 'runner_session'
      | 'assistant_final'
      | 'tool_execution';
  },
): SubagentErrorMetadata {
  if (error instanceof SubagentStructuredError) return error.error_metadata;
  return classifyThrownError(error, context);
}
