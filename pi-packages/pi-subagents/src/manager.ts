import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { measureLagSpan } from '@thoth-agents/pi-core';
import {
  type AtelierAttemptStatus,
  type AtelierMetadataRun,
  type AtelierMetadataWriter,
  type AtelierSessionOwner,
  captureAtelierSessionOwner,
} from './atelier-metadata.js';
import {
  DEFAULT_ASK_TIMEOUT_MS,
  DEFAULT_ISOLATION,
  DEFAULT_MAX_TIMEOUT_EXTENSIONS,
  DEFAULT_MAX_TOTAL_TIMEOUT_MS,
  DEFAULT_TIMEOUT_WARNING_MS,
  loadSubagents,
  parseEffort,
  parseModel,
  readSubagentsConfig,
  resolveEffectiveSubagentMode,
} from './config.js';
import { resolveContinuationEffectiveMode } from './continuation-mode.js';
import { writeSubagentsDebugLog } from './debug.js';
import {
  classifyThrownError,
  deriveErrorString,
  enrichErrorMetadata,
  normalizeErrorMetadata,
  SubagentStructuredError,
} from './error-metadata.js';
import {
  SubagentHistoryStore,
  type SubagentSessionTaskCounts,
} from './history.js';
import type {
  SubagentInteractionRequest,
  SubagentInteractionResponse,
} from './interaction-channel.js';
import {
  publishInteractionResponse,
  sanitizeInteractionTransportText,
} from './interaction-channel.js';
import {
  eligibleFallbackFailure,
  fallbackAttemptRecord,
  fallbackContinuationPrompt,
} from './model-fallback.js';
import { ModelProfileStore } from './model-profiles/store.js';
import { processSubagentRunner } from './process-host/runner.js';
import {
  profileSourceLabel,
  resolveEffectiveSubagentProfile,
} from './profile-resolver.js';
import { sdkSubagentRunner } from './runner.js';
import { budgetMinutes, budgetTimestamp } from './time-budget.js';
import type {
  EffectiveSubagentProfile,
  LiveSteeringBridge,
  ModelRef,
  SendMessageResult,
  SubagentAssistantAccountingMessage,
  SubagentContinueInput,
  SubagentDefinition,
  SubagentErrorMetadata,
  SubagentFallbackAttempt,
  SubagentIsolation,
  SubagentQuestion,
  SubagentRunInput,
  SubagentRunner,
  SubagentRunResult,
  SubagentsConfig,
  SubagentTask,
} from './types.js';
import { boundCleanupDiagnostics, isTerminalStatus } from './types.js';

type IsolationRunners = Record<SubagentIsolation, SubagentRunner>;

type OrchestratorProblem = Readonly<{
  sessionId: string;
  taskId: string;
  message: string;
  // Per runner invocation, even when interaction retries share a task attempt number.
  runnerSignal: AbortSignal;
  isCurrent: () => boolean;
}>;

const defaultRunners: IsolationRunners = {
  inline: sdkSubagentRunner,
  process: processSubagentRunner,
};

type StopDisposition = {
  status: Extract<
    SubagentTask['status'],
    'failed' | 'cancelled' | 'interrupted'
  >;
  metadata: Partial<SubagentErrorMetadata> & {
    category: SubagentErrorMetadata['category'];
  };
  fallbackError?: string;
};

// Node timers overflow above this delay; long configured deadlines use chunks.
const MAX_TIMER_DELAY_MS = 2_147_483_647;

function nowIso(): string {
  return new Date().toISOString();
}
function atelierStatus(status: SubagentTask['status']): AtelierAttemptStatus {
  return status === 'stopping' ? 'interrupted' : status;
}
function taskId(agent: string): string {
  return `subtask_${agent}_${Date.now()}_${randomUUID().replace(/-/g, '').slice(0, 8)}`;
}
function taskActivityTime(task: SubagentTask): string {
  return task.last_activity_at ?? task.started_at ?? task.created_at;
}
function compareBinaryTextDesc(a: string, b: string): number {
  return Buffer.compare(Buffer.from(b, 'utf8'), Buffer.from(a, 'utf8'));
}
function compareTasksByRecentActivity(
  a: SubagentTask,
  b: SubagentTask,
): number {
  return (
    compareBinaryTextDesc(taskActivityTime(a), taskActivityTime(b)) ||
    compareBinaryTextDesc(a.created_at, b.created_at) ||
    compareBinaryTextDesc(a.id, b.id)
  );
}
function subagentAuditLog(
  cwd: string | undefined,
  event: string,
  data: Record<string, unknown>,
): void {
  writeSubagentsDebugLog(cwd, event, data);
}

function interactionLogFields(
  request: SubagentInteractionRequest | undefined,
): Record<string, unknown> {
  if (!request) return { hasInteractionRequest: false };
  return {
    hasInteractionRequest: true,
    requestId: request.requestId,
    kind: request.kind,
    origin: request.origin,
    reasonCode: request.reasonCode,
    riskLevel: request.riskLevel,
    requester: request.requester,
    hasPrompt: Boolean(request.prompt),
    hasPayload: request.payload !== undefined,
  };
}

function compactOutput(text: string, limit = 800): string {
  const normalized = sanitizeInteractionTransportText(text)
    .replace(/\s+/g, ' ')
    .trim();
  return normalized.length > limit
    ? `…${normalized.slice(-limit)}`
    : normalized;
}

const MAX_DISPLAY_NAME_LENGTH = 80;

function normalizeDisplayName(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const sanitized = sanitizeInteractionTransportText(raw)
    .replace(/\s+/g, ' ')
    .trim();
  if (!sanitized) return undefined;
  return sanitized.slice(0, MAX_DISPLAY_NAME_LENGTH);
}

function resolveDisplayNameInput(
  displayNameRaw?: unknown,
  nameRaw?: unknown,
): string | undefined {
  const displayCandidate = normalizeDisplayName(displayNameRaw);
  if (displayCandidate) return displayCandidate;
  return normalizeDisplayName(nameRaw);
}

function isSqliteBusyError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as {
    code?: unknown;
    errcode?: unknown;
    errstr?: unknown;
    message?: unknown;
  };
  return (
    candidate.code === 'ERR_SQLITE_ERROR' &&
    (candidate.errcode === 5 ||
      candidate.errstr === 'database is locked' ||
      candidate.message === 'database is locked')
  );
}

function modelRefLabel(model: ModelRef | undefined): string | undefined {
  return model ? `${model.provider}/${model.id}` : undefined;
}

function sessionIdFromContext(ctx: any): string | undefined {
  const direct = ctx?.sessionManager?.getSessionId?.() ?? ctx?.sessionId;
  if (typeof direct === 'string' && direct.length > 0) return direct;
  const file = ctx?.sessionManager?.getSessionFile?.();
  return typeof file === 'string' && file.length > 0 ? file : undefined;
}

function sanitizeUnknown<T>(value: T): T {
  if (typeof value === 'string')
    return sanitizeInteractionTransportText(value) as T;
  if (Array.isArray(value))
    return value.map((item) => sanitizeUnknown(item)) as T;
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, entry]) => [
      key,
      sanitizeUnknown(entry),
    ]),
  ) as T;
}

function hasPartialResult(task: SubagentTask): boolean {
  return Boolean(
    task.output_preview ||
      task.result ||
      task.thread_snapshot ||
      task.progress_updates?.length,
  );
}

function enrichTerminalMetadata(
  task: SubagentTask,
  parentSessionId: string | undefined,
  metadata: SubagentErrorMetadata,
): SubagentErrorMetadata {
  return enrichErrorMetadata(metadata, {
    usage_at_failure: task.usage,
    last_activity: task.last_activity,
    partial_result_available: hasPartialResult(task),
    task_id: task.id,
    parent_session_id: parentSessionId,
  });
}

function stopDispositionFromReason(reason: string): StopDisposition {
  if (reason === 'Pi session shutdown') {
    return {
      status: 'interrupted',
      metadata: {
        category: 'interrupted',
        message: `Subagent interrupted: ${reason}`,
        phase: 'manager',
        retryable: false,
        partial_result_available: false,
        details: { interrupt_reason: reason },
      },
      fallbackError: `Subagent interrupted: ${reason}`,
    };
  }
  const phase = reason === 'parent abort' ? 'manager' : 'user';
  return {
    status: 'cancelled',
    metadata: {
      category: 'cancelled',
      message: `Subagent cancelled: ${reason}`,
      phase,
      retryable: false,
      partial_result_available: false,
      details: { cancel_reason: reason },
    },
    fallbackError: `Subagent cancelled: ${reason}`,
  };
}

function resolveContinuationProfile(
  definition: SubagentDefinition,
  config: SubagentsConfig,
  ctx: any,
  input: SubagentContinueInput,
): EffectiveSubagentProfile {
  const resolved = resolveEffectiveSubagentProfile({
    agentName: definition.name,
    definition,
    config,
    ctx,
  });
  const model =
    input.model === undefined
      ? resolved.model
      : (() => {
          const parsed = parseModel(input.model);
          if (!parsed)
            throw new Error(
              `Invalid model override for continuation: ${input.model}`,
            );
          return {
            value: parsed,
            source: 'orchestrator' as const,
            label: profileSourceLabel(
              'orchestrator',
              parsed,
              (value) => `${value.provider}/${value.id}`,
            ),
          };
        })();
  const effort =
    input.effort === undefined
      ? resolved.effort
      : (() => {
          const parsed = parseEffort(input.effort);
          if (!parsed)
            throw new Error(
              `Invalid effort override for continuation: ${input.effort}`,
            );
          return {
            value: parsed,
            source: 'orchestrator' as const,
            label: profileSourceLabel('orchestrator', parsed, String),
          };
        })();
  // An explicit operator model override disables configured fallback chains.
  return {
    ...resolved,
    model,
    effort,
    ...(input.model === undefined ? {} : { fallbackModels: [] }),
  };
}

function interactionPromptMessage(request: SubagentInteractionRequest): string {
  const prompt = request.prompt ?? {};
  const lines = [
    prompt.title ?? `Subagent interaction: ${request.kind}`,
    '',
    prompt.message ??
      request.reason ??
      'A subagent requested main-thread interaction.',
  ];
  const requester =
    request.requester?.subagentName ?? request.requester?.subagentId;
  if (requester) lines.push('', `Requested by: ${requester}`);
  if (prompt.safeTarget) lines.push('', `Target: ${prompt.safeTarget}`);
  if (prompt.safeCommandSummary)
    lines.push('', `Command: ${prompt.safeCommandSummary}`);
  if (prompt.workspaceRoot)
    lines.push('', `Workspace: ${prompt.workspaceRoot}`);
  if (prompt.limitations?.length) lines.push('', ...prompt.limitations);
  if (request.payload !== undefined)
    lines.push('', 'Payload:', JSON.stringify(request.payload, null, 2));
  if (request.response?.instructions)
    lines.push('', 'Expected response:', request.response.instructions);
  return lines.join('\n');
}

function editorInitialValue(request: SubagentInteractionRequest): string {
  return JSON.stringify(
    {
      kind: request.kind,
      prompt: request.prompt,
      payload: request.payload,
      response: request.response,
    },
    null,
    2,
  );
}

function parseEditorResponse(
  raw: string,
  request: SubagentInteractionRequest,
): unknown {
  if (request.response?.expected === 'json') return JSON.parse(raw);
  return raw;
}

async function promptMainThreadForInteraction(
  ctx: any,
  request: SubagentInteractionRequest,
): Promise<SubagentInteractionResponse> {
  const prompt = request.prompt ?? {};
  const message = interactionPromptMessage(request);
  const choices = Array.isArray(prompt.choices)
    ? prompt.choices.filter(
        (choice): choice is string => typeof choice === 'string',
      )
    : [];

  if (choices.length && typeof ctx?.ui?.select === 'function') {
    const value = await ctx.ui.select(message, choices);
    return {
      type: 'interaction_response',
      requestId: request.requestId,
      status: value === undefined ? 'cancelled' : 'answered',
      value,
    };
  }

  if (request.kind === 'confirm' && typeof ctx?.ui?.confirm === 'function') {
    const value = await ctx.ui.confirm(
      prompt.title ?? 'Subagent interaction',
      message,
    );
    return {
      type: 'interaction_response',
      requestId: request.requestId,
      status: 'answered',
      value: Boolean(value),
    };
  }

  if (request.kind === 'input' && typeof ctx?.ui?.input === 'function') {
    const value = await ctx.ui.input(
      message,
      prompt.placeholder ?? prompt.defaultValue ?? '',
    );
    return {
      type: 'interaction_response',
      requestId: request.requestId,
      status: value === undefined ? 'cancelled' : 'answered',
      value,
    };
  }

  if (typeof ctx?.ui?.editor === 'function') {
    try {
      const value = await ctx.ui.editor(message, editorInitialValue(request));
      if (value === undefined)
        return {
          type: 'interaction_response',
          requestId: request.requestId,
          status: 'cancelled',
        };
      return {
        type: 'interaction_response',
        requestId: request.requestId,
        status: 'answered',
        value: parseEditorResponse(value, request),
      };
    } catch (error) {
      return {
        type: 'interaction_response',
        requestId: request.requestId,
        status: 'failed',
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  throw new Error(
    `Subagent interaction ${request.requestId} (${request.kind}) requires main-thread UI support for select, confirm, input, or editor.`,
  );
}

function createLimiter(max: number) {
  let active = 0;
  const queue: Array<() => void> = [];
  return {
    async acquire() {
      if (active < max) {
        active += 1;
        return;
      }
      await new Promise<void>((resolve) => queue.push(resolve));
      active += 1;
    },
    release() {
      active = Math.max(0, active - 1);
      queue.shift()?.();
    },
  };
}

const ACTIVITY_UPDATE_FLUSH_MS = 150;
const SESSION_TASK_CACHE_MS = 1500;
const MAX_PENDING_MESSAGES = 16;
const MAX_MESSAGE_BYTES = 16 * 1024;
const MAX_PENDING_MESSAGE_BYTES = 64 * 1024;

function utf8ByteLength(text: string): number {
  return Buffer.byteLength(text, 'utf8');
}

type PendingMessageEntry = {
  message: string;
  bytes: number;
  forwarded: boolean;
  acknowledged: boolean;
};

type LiveTaskState = {
  parentSessionId?: string;
  attempt: number;
  bridgeReady: boolean;
  bridge?: LiveSteeringBridge;
  pendingMessages: PendingMessageEntry[];
  pendingBytes: number;
  pendingConsumption: number;
};

function closeLiveState(
  task: SubagentTask,
  state: LiveTaskState | undefined,
): void {
  const pendingCount = state
    ? Math.max(0, state.pendingMessages.length - state.pendingConsumption)
    : (task.pending_message_count ?? 0);
  task.pending_message_count = 0;
  task.undelivered_message_count =
    (task.undelivered_message_count ?? 0) + pendingCount;
  if (!state) return;
  state.pendingMessages = [];
  state.pendingBytes = 0;
  state.pendingConsumption = 0;
  state.bridgeReady = true;
  delete state.bridge;
}

type SendMessageInput = {
  task_id: string;
  message: string;
  session_id?: string;
};

type QuestionListener = (
  task: SubagentTask,
  question: SubagentQuestion,
) => void | Promise<void>;

type PendingQuestionEntry = {
  question: SubagentQuestion;
  settle(reply: string | Error): void;
};

type LaunchAttemptInput = {
  definition: SubagentDefinition;
  taskText: string;
  context: string | undefined;
  task: SubagentTask;
  ctx: any;
  config: SubagentsConfig;
  effectiveProfile: EffectiveSubagentProfile;
  parentSessionId: string | undefined;
  nestedSessionPath?: string;
  previousSnapshot?: SubagentTask['thread_snapshot'];
  continuationPrompt?: string;
  parentSignal?: AbortSignal;
  onTaskUpdate?: () => void;
  limiter: ReturnType<typeof createLimiter>;
};

type AttemptRetention = {
  attempt: number;
  settled: boolean;
  durable: boolean;
  consumers: number;
  persistenceFailed: boolean;
};

/** Keep terminal identity and delivery/display data, without execution detail. */
export function summarizeTask(task: SubagentTask): SubagentTask {
  const { transcript, thread_snapshot, system_prompt, ...summary } = task;
  return summary;
}

export class SubagentManager {
  private deadlines = new Map<
    string,
    {
      config: SubagentsConfig;
      warning?: NodeJS.Timeout;
      ceiling?: NodeJS.Timeout;
      warnedGeneration?: number;
      expire: () => void;
      arm: () => void;
    }
  >();
  private tasks = new Map<string, SubagentTask>();
  private taskCwds = new Map<string, string>();
  private attemptRetention = new WeakMap<SubagentTask, AttemptRetention>();
  private releasedTasks = new WeakSet<SubagentTask>();
  private controllers = new Map<string, AbortController>();
  private limiters = new Map<string, ReturnType<typeof createLimiter>>();
  private pendingUpdates = new Map<string, NodeJS.Timeout>();
  private sessionTaskCache = new Map<
    string,
    { expiresAt: number; tasks: SubagentTask[] }
  >();
  private runnerSettlements = new Map<string, Promise<void>>();
  private stopDispositions = new Map<string, StopDisposition>();
  private liveStates = new Map<string, LiveTaskState>();
  private taskUpdateListeners = new Set<() => void>();
  private pendingQuestions = new Map<
    string,
    Map<string, PendingQuestionEntry>
  >();
  private acknowledgedResults = new Map<string, Set<number>>();
  private resultCandidates = new Map<
    string,
    { taskId: string; attempt: number; content: string }
  >();
  private askTimeouts = new Map<string, number>();
  private questionListeners = new Set<QuestionListener>();
  private questionPendingListeners = new Map<
    string,
    Set<(pending: boolean, count?: number) => void>
  >();
  private closePromise?: Promise<void>;
  private closing = false;
  private atelierRuns = new Map<string, AtelierMetadataRun>();
  private readonly runner: SubagentRunner;

  constructor(
    runner: SubagentRunner | IsolationRunners = defaultRunners,
    private history = new SubagentHistoryStore(),
    private onTerminalBackgroundTask?: (
      task: SubagentTask,
      cwd: string,
    ) => void,
    private onInteractionPromptActive?: (active: boolean) => void,
    private atelierMetadata?: AtelierMetadataWriter,
    private onAssistantMessage?: (
      parentSessionId: string | undefined,
      taskId: string,
      message: SubagentAssistantAccountingMessage,
    ) => void,
    private onOrchestratorQuestion?: QuestionListener,
    private onTimeoutAttention?: (
      task: SubagentTask,
      cwd: string,
      attempt: number,
      generation: number,
    ) => void,
    private onTimeoutBackgroundHandoff?: (taskId: string) => Promise<unknown>,
    private onOrchestratorProblem?: (
      problem: OrchestratorProblem,
      recordProgress: () => void,
    ) => void,
  ) {
    this.runner =
      typeof runner === 'function'
        ? runner
        : (input) => runner[input.config.isolation ?? DEFAULT_ISOLATION](input);
  }

  private atelierRun(
    taskId: string,
    cwd: string,
    owner: AtelierSessionOwner | undefined,
  ): AtelierMetadataRun | undefined {
    if (!owner) return undefined;
    const key = `${taskId}\0${owner.sessionId}`;
    const existing = this.atelierRuns.get(key);
    if (existing) return existing;
    const run = this.atelierMetadata?.createRun({ taskId, owner, cwd });
    if (run) this.atelierRuns.set(key, run);
    return run;
  }

  close(): Promise<void> {
    if (this.closePromise) return this.closePromise;
    this.closing = true;
    this.closePromise = Promise.resolve().then(async () => {
      this.cancelRunning('Pi session shutdown');
      await Promise.all(
        [...this.runnerSettlements.values()].map((settlement) =>
          settlement.catch(() => undefined),
        ),
      );
      this.history.close?.();
    });
    return this.closePromise;
  }

  private sessionModelProfile?: string;

  setSessionModelProfile(profile?: string): void {
    this.sessionModelProfile = profile;
  }
  getSessionModelProfile(): string | undefined {
    return this.sessionModelProfile;
  }
  private profileContext(ctx: any, cwd: string): any {
    const modelProfile = new ModelProfileStore({
      cwd,
      agentDir: ctx?.agentDir,
    }).resolve(this.sessionModelProfile);
    for (const warning of modelProfile.warnings)
      ctx?.ui?.notify?.(warning, 'warning');
    return { ...ctx, cwd, modelProfile };
  }

  listAgents(cwd: string, ctx: any = {}) {
    ctx = this.profileContext(ctx, cwd);
    const config = readSubagentsConfig(cwd);
    return loadSubagents(cwd).map((definition) => {
      const profile = resolveEffectiveSubagentProfile({
        agentName: definition.name,
        definition,
        config,
        ctx,
      });
      return {
        name: definition.name,
        description: definition.description,
        filePath: definition.filePath,
        tools: definition.tools,
        model: profile.model.value,
        effort: profile.effort.value,
        profileName: profile.profileName,
        warnings: profile.warnings,
      };
    });
  }

  listTasks(cwd?: string) {
    const active = [...this.tasks.values()].sort(compareTasksByRecentActivity);
    if (!cwd) return active;
    const activeIds = new Set(active.map((task) => task.id));
    const persisted = this.history
      .listTasks(cwd)
      .filter((task) => !activeIds.has(task.id));
    return [...active, ...persisted].sort(compareTasksByRecentActivity);
  }

  listActiveSessionTasks(cwd?: string, sessionId?: string) {
    return [...this.tasks.values()]
      .filter(
        (task) =>
          (!cwd || this.taskCwds.get(task.id) === cwd) &&
          (!sessionId || task.session_id === sessionId),
      )
      .sort(compareTasksByRecentActivity);
  }

  snapshotSessionTaskCounts(
    cwd: string,
    sessionId?: string,
  ): SubagentSessionTaskCounts {
    return sessionId
      ? this.history.snapshotSessionTaskCounts(cwd, sessionId)
      : { counts: {}, statusesById: new Map() };
  }

  /** Separate bounded completion-ranked input; overlays keep activity ranking. */
  listWorkPanelSessionTasks(cwd?: string, sessionId?: string) {
    if (!cwd || !sessionId) return [];
    return this.cachedPersistedSessionTasks(cwd, sessionId, true);
  }

  listSessionTasks(cwd?: string, sessionId?: string) {
    const active = this.listActiveSessionTasks(cwd, sessionId);
    if (!cwd || !sessionId) return active;
    const activeIds = new Set(active.map((task) => task.id));
    const persisted = this.cachedPersistedSessionTasks(cwd, sessionId).filter(
      (task) => !activeIds.has(task.id),
    );
    return [...active, ...persisted].sort(compareTasksByRecentActivity);
  }

  listSessionHistoryByCost(cwd: string, sessionId: string): SubagentTask[] {
    return this.history.listSessionTaskMetadataByCost(cwd, sessionId);
  }

  onTaskUpdate(listener: () => void): () => void {
    this.taskUpdateListeners.add(listener);
    return () => {
      this.taskUpdateListeners.delete(listener);
    };
  }

  /** Awaited before parent delivery; task-mode handoff must use this hook. */
  onQuestion(listener: QuestionListener): () => void {
    this.questionListeners.add(listener);
    return () => {
      this.questionListeners.delete(listener);
    };
  }

  private onQuestionPendingChange(
    taskId: string,
    listener: (pending: boolean, count?: number) => void,
  ): () => void {
    let listeners = this.questionPendingListeners.get(taskId);
    if (!listeners) {
      listeners = new Set();
      this.questionPendingListeners.set(taskId, listeners);
    }
    listeners.add(listener);
    const count = this.pendingQuestions.get(taskId)?.size ?? 0;
    listener(count > 0, count);
    return () => {
      listeners.delete(listener);
      if (!listeners.size) this.questionPendingListeners.delete(taskId);
    };
  }

  private publishPendingQuestions(task: SubagentTask): void {
    const entries = [...(this.pendingQuestions.get(task.id)?.values() ?? [])];
    task.pending_questions = entries.map(({ question }) => ({
      request_id: question.request_id,
      message: question.message,
      created_at: question.created_at,
    }));
    for (const listener of this.questionPendingListeners.get(task.id) ?? [])
      listener(entries.length > 0, entries.length);
    const cwd = this.taskCwds.get(task.id);
    if (cwd) this.record(cwd, task, task.last_activity ?? 'running');
    this.notifyTaskUpdate(task.id, undefined, true);
  }

  isQuestionPending(taskId: string, requestId: string): boolean {
    return this.pendingQuestions.get(taskId)?.has(requestId) ?? false;
  }

  stageResultAcknowledgment(
    toolCallId: string,
    task: SubagentTask,
    content: unknown,
  ): void {
    if (!isTerminalStatus(task.status)) return;
    this.resultCandidates.set(toolCallId, {
      taskId: task.id,
      attempt: task.attempt ?? 1,
      content: JSON.stringify(content),
    });
  }

  confirmResultAcknowledgments(messages: any[]): void {
    for (const message of messages) {
      const candidate = this.resultCandidates.get(message.toolCallId);
      if (!candidate) continue;
      this.resultCandidates.delete(message.toolCallId);
      const task = message.details?.task;
      if (
        message.role !== 'toolResult' ||
        message.toolName !== 'subagent_result' ||
        message.isError !== false ||
        task?.id !== candidate.taskId ||
        (task.attempt ?? 1) !== candidate.attempt ||
        JSON.stringify(message.content) !== candidate.content
      )
        continue;
      let attempts = this.acknowledgedResults.get(candidate.taskId);
      if (!attempts) {
        attempts = new Set();
        this.acknowledgedResults.set(candidate.taskId, attempts);
      }
      attempts.add(candidate.attempt);
    }
  }

  clearResultAcknowledgmentCandidates(): void {
    this.resultCandidates.clear();
  }

  resetResultAcknowledgments(): void {
    this.clearResultAcknowledgmentCandidates();
    this.acknowledgedResults.clear();
  }

  isResultAcknowledged(task: SubagentTask): boolean {
    return (
      this.acknowledgedResults.get(task.id)?.has(task.attempt ?? 1) ?? false
    );
  }

  private async deliverQuestion(
    task: SubagentTask,
    question: SubagentQuestion,
  ): Promise<void> {
    for (const listener of this.questionListeners)
      await listener(task, question);
    // A reply, timeout or cancellation may have settled it during the hook.
    if (this.pendingQuestions.get(task.id)?.has(question.request_id))
      await this.onOrchestratorQuestion?.(task, question);
  }

  async askOrchestrator(
    taskId: string,
    message: string,
    signal?: AbortSignal,
  ): Promise<string> {
    const task = this.tasks.get(taskId);
    if (!task) throw new Error(`Subagent task not found: ${taskId}`);
    if (this.closing)
      throw new Error('ask_orchestrator unavailable: parent session shutdown.');
    if (task.status !== 'running')
      throw new Error(
        `ask_orchestrator unavailable: task ${taskId} is not running.`,
      );
    if (!this.askTimeouts.has(taskId))
      throw new Error('ask_orchestrator is disabled for this task.');
    const taskSignal = this.controllers.get(taskId)?.signal;
    if (signal?.aborted || taskSignal?.aborted)
      throw new Error('ask_orchestrator question cancelled.');
    const text = sanitizeInteractionTransportText(message ?? '');
    if (!text.trim())
      throw new Error('ask_orchestrator message must not be empty.');
    const question: SubagentQuestion = {
      task_id: taskId,
      agent: task.agent,
      request_id: randomUUID(),
      message: text,
      created_at: nowIso(),
    };
    const timeoutMs = this.askTimeouts.get(taskId) ?? DEFAULT_ASK_TIMEOUT_MS;
    return new Promise<string>((resolve, reject) => {
      let settled = false;
      const settle = (result: string | Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        taskSignal?.removeEventListener('abort', onAbort);
        const pending = this.pendingQuestions.get(taskId);
        pending?.delete(question.request_id);
        if (!pending?.size) this.pendingQuestions.delete(taskId);
        task.last_activity =
          result instanceof Error
            ? 'orchestrator question rejected'
            : 'orchestrator question answered';
        task.last_activity_at = nowIso();
        this.publishPendingQuestions(task);
        if (result instanceof Error) reject(result);
        else resolve(result);
      };
      const onAbort = () =>
        settle(
          new Error(
            `ask_orchestrator question ${question.request_id} cancelled: ${task.stop_reason ?? 'task cancellation'}`,
          ),
        );
      const timer = setTimeout(
        () =>
          settle(
            new Error(
              `ask_orchestrator question ${question.request_id} timed out after ${timeoutMs}ms without an orchestrator reply.`,
            ),
          ),
        timeoutMs,
      );
      let pending = this.pendingQuestions.get(taskId);
      if (!pending) {
        pending = new Map();
        this.pendingQuestions.set(taskId, pending);
      }
      pending.set(question.request_id, { question, settle });
      signal?.addEventListener('abort', onAbort, { once: true });
      taskSignal?.addEventListener('abort', onAbort, { once: true });
      task.last_activity = 'awaiting orchestrator reply';
      task.last_activity_at = question.created_at;
      this.publishPendingQuestions(task);
      void this.deliverQuestion(task, question).catch((error) =>
        settle(
          new Error(
            `ask_orchestrator question delivery failed: ${error instanceof Error ? error.message : String(error)}`,
          ),
        ),
      );
    });
  }

  replyToQuestion(
    sessionId: string | undefined,
    taskId: string,
    requestId: string | undefined,
    message: string,
  ): { task_id: string; request_id: string; status: 'replied' } {
    const task = this.tasks.get(taskId);
    if (!task) throw new Error(`Subagent task not found: ${taskId}`);
    if (!sessionId)
      throw new Error(
        'Unable to verify the calling Pi session for this reply.',
      );
    if (!task.session_id || task.session_id !== sessionId)
      throw new Error(
        'Only the exact originating parent Pi session may reply to this task.',
      );
    const pending = this.pendingQuestions.get(taskId);
    if (!pending?.size)
      throw new Error(
        `No pending question for task ${taskId}; the request is unknown or stale.`,
      );
    if (requestId === undefined && pending.size !== 1)
      throw new Error(
        `Ambiguous reply: task ${taskId} has ${pending.size} pending questions; specify request_id.`,
      );
    const entry =
      requestId === undefined
        ? pending.values().next().value
        : pending.get(requestId);
    if (!entry)
      throw new Error(`Unknown or stale question request_id: ${requestId}`);
    const text = sanitizeInteractionTransportText(message ?? '');
    if (!text.trim())
      throw new Error(
        'Orchestrator replies must not be empty or whitespace-only.',
      );
    entry.settle(text);
    return {
      task_id: taskId,
      request_id: entry.question.request_id,
      status: 'replied',
    };
  }

  reportProgress(taskId: string, message: string): void {
    const task = this.tasks.get(taskId);
    if (!task) throw new Error(`Subagent task not found: ${taskId}`);
    if (this.closing || task.status !== 'running')
      throw new Error(
        'notify_orchestrator progress unavailable: task is not running.',
      );
    this.recordProgress(task, this.progressText(message));
  }

  private progressText(message: string): string {
    const text = sanitizeInteractionTransportText(message ?? '');
    if (!text.trim())
      throw new Error('notify_orchestrator message must not be empty.');
    return text;
  }

  private recordProgress(task: SubagentTask, text: string): void {
    const taskId = task.id;
    const created_at = nowIso();
    task.progress_updates = [
      ...(task.progress_updates ?? []),
      { message: text, created_at },
    ].slice(-5);
    task.last_activity = `progress: ${compactOutput(text)}`;
    task.last_activity_at = created_at;
    const cwd = this.taskCwds.get(taskId);
    if (cwd) this.record(cwd, task, task.last_activity);
    this.notifyTaskUpdate(taskId, undefined, true);
  }

  private rejectPendingQuestions(taskId: string, reason: string): void {
    for (const entry of [
      ...(this.pendingQuestions.get(taskId)?.values() ?? []),
    ])
      entry.settle(
        new Error(
          `ask_orchestrator question ${entry.question.request_id} rejected: ${reason}`,
        ),
      );
  }

  getTaskCwd(id: string): string | undefined {
    return this.taskCwds.get(id);
  }

  getTask(id: string, cwd?: string): SubagentTask | undefined {
    const task = this.tasks.get(id);
    if (task && !this.releasedTasks.has(task)) return task;
    const taskCwd = this.taskCwds.get(id) ?? cwd;
    if (!taskCwd) return task;
    try {
      const hydrated = this.history.getTask(taskCwd, id);
      if (!task) return hydrated;
      // A concurrent process may have already persisted a newer attempt.
      if (!hydrated || (hydrated.attempt ?? 1) !== (task.attempt ?? 1))
        return task;
      return {
        ...task,
        transcript: hydrated.transcript,
        thread_snapshot: hydrated.thread_snapshot,
        system_prompt: hydrated.system_prompt,
      };
    } catch {
      // Compaction suspends reads; a summary still serves status and result.
      return task;
    }
  }

  private retainResults(tasks: SubagentTask[]): () => void {
    for (const task of tasks) {
      const retention = this.attemptRetention.get(task);
      if (retention) retention.consumers += 1;
    }
    return () => {
      for (const task of tasks) {
        const retention = this.attemptRetention.get(task);
        if (retention) retention.consumers -= 1;
        this.releaseTask(task);
      }
    };
  }

  private releaseTask(task: SubagentTask): void {
    const retention = this.attemptRetention.get(task);
    if (
      !retention?.settled ||
      !retention.durable ||
      retention.persistenceFailed ||
      retention.consumers ||
      !isTerminalStatus(task.status) ||
      retention.attempt !== (task.attempt ?? 1) ||
      this.tasks.get(task.id) !== task
    )
      return;
    const summary = summarizeTask(task);
    this.releasedTasks.add(summary);
    this.tasks.set(task.id, summary);
  }

  reconcileOrphanedTasks(cwd: string): SubagentTask[] {
    const orphaned = this.history.listTasksByStatus(cwd, ['queued', 'running']);
    const interruptedAt = nowIso();
    const reconciled: SubagentTask[] = [];
    for (const task of orphaned) {
      const updated: SubagentTask = {
        ...task,
        status: 'interrupted',
        stop_reason: 'orphaned active state at startup',
        last_activity_at: interruptedAt,
        last_activity: 'interrupted at startup',
        ended_at: interruptedAt,
        pending_message_count: 0,
        pending_questions: [],
        undelivered_message_count:
          (task.undelivered_message_count ?? 0) +
          (task.pending_message_count ?? 0),
      };
      updated.error_metadata = enrichTerminalMetadata(
        updated,
        updated.session_id,
        normalizeErrorMetadata({
          category: 'interrupted',
          message: 'Subagent interrupted: orphaned active state at startup',
          phase: 'manager',
          retryable: false,
          partial_result_available: hasPartialResult(updated),
          details: { interrupt_reason: 'orphaned active state at startup' },
        }),
      );
      updated.error = deriveErrorString(updated.error_metadata);
      this.record(
        cwd,
        updated,
        updated.last_activity ?? 'interrupted at startup',
      );
      reconciled.push(updated);
    }
    return reconciled;
  }

  cancelRunning(reason = 'cancelled'): SubagentTask[] {
    return [...this.tasks.values()]
      .filter(
        (task) =>
          task.status === 'queued' ||
          task.status === 'running' ||
          task.status === 'stopping',
      )
      .map((task) => this.cancel(task.id, reason));
  }

  sendToBackground(ids: string[], reason?: 'attention'): SubagentTask[] {
    const changed: SubagentTask[] = [];
    for (const id of ids) {
      const task = this.tasks.get(id);
      const cwd = this.taskCwds.get(id);
      if (!task || !cwd) continue;
      if (task.mode === 'background') continue;
      if (
        task.status !== 'queued' &&
        task.status !== 'running' &&
        !(reason === 'attention' && task.status === 'stopping')
      )
        continue;
      // Mode is the durable notification intent; runner cleanup still owns stopping.
      task.mode = 'background';
      task.effective_mode = 'background';
      this.record(cwd, task, task.last_activity ?? 'running');
      changed.push(task);
    }
    return changed;
  }

  hasRunning(): boolean {
    return [...this.tasks.values()].some(
      (task) =>
        task.status === 'queued' ||
        task.status === 'running' ||
        task.status === 'stopping',
    );
  }

  registerLiveBridge(
    taskId: string,
    bridge: LiveSteeringBridge,
    parentSessionId: string | undefined,
    attempt: number,
  ): void {
    const task = this.tasks.get(taskId);
    const current = this.liveStates.get(taskId);
    if (current && current.attempt > attempt) return;
    const state =
      current && current.attempt === attempt
        ? current
        : {
            attempt,
            parentSessionId,
            bridgeReady: false,
            pendingMessages: [],
            pendingBytes: 0,
            pendingConsumption: 0,
          };
    state.parentSessionId = parentSessionId;
    state.attempt = attempt;
    state.bridge = bridge;
    state.bridgeReady = true;
    this.liveStates.set(taskId, state);
    if (task) this.flushPendingLiveMessages(task, state);
  }

  clearLiveBridge(taskId: string, attempt?: number): void {
    const state = this.liveStates.get(taskId);
    if (!state) return;
    if (attempt !== undefined && state.attempt !== attempt) return;
    state.bridgeReady = true;
    delete state.bridge;
  }

  private closeTaskLiveState(
    task: SubagentTask,
    reason = task.stop_reason ?? 'child session shutdown',
  ): void {
    this.rejectPendingQuestions(task.id, reason);
    const state = this.liveStates.get(task.id);
    closeLiveState(task, state);
    this.liveStates.delete(task.id);
  }

  private flushPendingLiveMessages(
    task: SubagentTask,
    state: LiveTaskState,
  ): void {
    if (!state.bridgeReady || !state.bridge?.supported) return;
    for (const entry of [...state.pendingMessages]) {
      if (entry.forwarded) continue;
      void this.forwardLiveMessage(task, state, entry, true);
    }
    task.pending_message_count = state.pendingMessages.length;
  }

  private async forwardLiveMessage(
    task: SubagentTask,
    state: LiveTaskState,
    entry: PendingMessageEntry,
    alreadyAccepted = false,
  ): Promise<'queued' | 'handled' | 'rejected'> {
    entry.forwarded = true;
    let disposition: 'queued' | 'handled';
    try {
      disposition = await state.bridge!.steer(entry.message);
    } catch {
      if (this.removeLiveMessage(task, state, entry)) {
        if (alreadyAccepted)
          task.undelivered_message_count =
            (task.undelivered_message_count ?? 0) + 1;
        this.drainConsumedLiveMessages(task, state);
        this.recordLiveMessageOutcome(task, 'rejected');
      }
      return 'rejected';
    }
    if (
      disposition === 'handled' &&
      this.removeLiveMessage(task, state, entry)
    ) {
      this.drainConsumedLiveMessages(task, state);
      this.recordLiveMessageOutcome(task, 'handled by input extension');
    }
    if (disposition === 'queued' && this.liveStates.get(task.id) === state) {
      entry.acknowledged = true;
      this.drainConsumedLiveMessages(task, state);
    }
    return disposition;
  }

  private recordLiveMessageOutcome(task: SubagentTask, outcome: string): void {
    task.last_activity = `live steering message ${outcome}`;
    task.last_activity_at = nowIso();
    const cwd = this.taskCwds.get(task.id);
    if (cwd) this.record(cwd, task, task.last_activity);
  }

  private removeLiveMessage(
    task: SubagentTask,
    state: LiveTaskState,
    entry: PendingMessageEntry,
  ): boolean {
    if (this.liveStates.get(task.id) !== state) return false;
    const index = state.pendingMessages.indexOf(entry);
    if (index < 0) return false;
    state.pendingMessages.splice(index, 1);
    state.pendingBytes = Math.max(0, state.pendingBytes - entry.bytes);
    task.pending_message_count = state.pendingMessages.length;
    return true;
  }

  consumeQueuedMessage(taskId: string): void {
    const task = this.tasks.get(taskId);
    const state = this.liveStates.get(taskId);
    if (!task || !state || !state.pendingMessages.length) return;
    const forwardedCount = state.pendingMessages.filter(
      (entry) => entry.forwarded,
    ).length;
    if (state.pendingConsumption >= forwardedCount) return;
    state.pendingConsumption += 1;
    this.drainConsumedLiveMessages(task, state);
  }

  private drainConsumedLiveMessages(
    task: SubagentTask,
    state: LiveTaskState,
  ): void {
    while (state.pendingConsumption > 0) {
      const entry = state.pendingMessages.find((entry) => entry.forwarded);
      if (!entry) {
        state.pendingConsumption = 0;
        break;
      }
      // User events can precede steer acknowledgment; skip handled inputs in FIFO order.
      if (!entry.acknowledged) break;
      if (!this.removeLiveMessage(task, state, entry)) break;
      state.pendingConsumption -= 1;
    }
  }

  private clearDeadline(taskId: string, remove = true): void {
    const state = this.deadlines.get(taskId);
    if (state?.warning) clearTimeout(state.warning);
    if (state?.ceiling) clearTimeout(state.ceiling);
    if (remove) this.deadlines.delete(taskId);
  }

  isAttentionCurrent(
    taskId: string,
    attempt: number,
    generation: number,
  ): boolean {
    const task = this.tasks.get(taskId);
    return Boolean(
      task &&
        task.status === 'running' &&
        (task.attempt ?? 1) === attempt &&
        task.timeout_deadline_generation === generation &&
        this.deadlines.has(taskId),
    );
  }

  /** Read-only active deadline defaults for operational UI; validation stays in extendDeadline. */
  getDeadlineExtension(
    taskId: string,
  ): { incrementMs: number; remaining: number } | undefined {
    const state = this.deadlines.get(taskId);
    const task = this.tasks.get(taskId);
    if (!state || !task) return undefined;
    return {
      incrementMs: state.config.timeout_ms,
      remaining: Math.max(
        0,
        (state.config.max_timeout_extensions ??
          DEFAULT_MAX_TIMEOUT_EXTENSIONS) - (task.timeout_extensions_used ?? 0),
      ),
    };
  }

  private deadlineCeiling(startedAt: number, config: SubagentsConfig): number {
    return (
      startedAt +
      Math.max(
        config.timeout_ms,
        config.max_total_timeout_ms ?? DEFAULT_MAX_TOTAL_TIMEOUT_MS,
      )
    );
  }

  extendDeadline(
    taskId: string,
    extraMs: number | undefined,
    ownerSession?: string,
  ) {
    const task = this.tasks.get(taskId);
    if (!task) throw new Error(`Subagent task not found: ${taskId}`);
    if (!ownerSession || task.session_id !== ownerSession)
      throw new Error(
        'Only the exact originating parent Pi session may extend this task.',
      );
    if (task.status !== 'running')
      throw new Error(
        `Subagent task ${taskId} is not running (${task.status}).`,
      );
    const state = this.deadlines.get(taskId);
    if (!state)
      throw new Error('Subagent task has no active execution deadline.');
    const { config } = state;
    const extra = extraMs === undefined ? config.timeout_ms : extraMs;
    if (!Number.isFinite(extra) || extra <= 0 || !Number.isInteger(extra))
      throw new Error('extra_ms must be a positive integer.');
    if (
      (task.timeout_extensions_used ?? 0) >=
      (config.max_timeout_extensions ?? DEFAULT_MAX_TIMEOUT_EXTENSIONS)
    )
      throw new Error('Maximum timeout extension count exhausted.');
    const previous = task.timeout_deadline_at!;
    if (Date.now() >= previous)
      throw new Error('The execution deadline has already elapsed.');
    const ceiling = this.deadlineCeiling(task.timeout_started_at!, config);
    const deadline = Math.min(previous + extra, ceiling);
    if (deadline <= previous)
      throw new Error('Maximum total timeout ceiling already reached.');
    task.timeout_deadline_at = deadline;
    task.timeout_extensions_used = (task.timeout_extensions_used ?? 0) + 1;
    task.timeout_deadline_generation =
      (task.timeout_deadline_generation ?? 1) + 1;
    state.arm();
    const cwd = this.taskCwds.get(taskId);
    if (cwd)
      this.record(cwd, task, `deadline extended by ${deadline - previous}ms`);
    this.notifyTaskUpdate(taskId, undefined, true);
    return {
      task_id: taskId,
      added_ms: deadline - previous,
      deadline_at: deadline,
      extensions_used: task.timeout_extensions_used,
      extensions_remaining:
        (config.max_timeout_extensions ?? DEFAULT_MAX_TIMEOUT_EXTENSIONS) -
        task.timeout_extensions_used,
      childNotice: this.sendDeadlineNotice(
        task,
        ownerSession,
        deadline,
        ceiling,
      ),
    };
  }

  private async sendDeadlineNotice(
    task: SubagentTask,
    ownerSession: string,
    deadline: number,
    ceiling: number,
  ): Promise<'sent' | 'skipped'> {
    if (
      (task.effective_mode ?? task.mode) !== 'background' ||
      !this.liveStates.get(task.id)?.bridge?.supported
    )
      return 'skipped';
    const deadlineAt = budgetTimestamp(deadline);
    const ceilingAt = budgetTimestamp(ceiling);
    if (!deadlineAt || !ceilingAt) return 'skipped';
    try {
      const result = await this.sendMessage({
        task_id: task.id,
        session_id: ownerSession,
        message: `Time budget updated: deadline extended to ${deadlineAt}; hard ceiling ${ceilingAt}.`,
      });
      // This is steering acceptance, not acknowledgement by the model.
      return result.status === 'rejected' ? 'skipped' : 'sent';
    } catch {
      return 'skipped';
    }
  }

  private armDeadline(
    task: SubagentTask,
    config: SubagentsConfig,
    cwd: string,
    expire: () => void,
  ): void {
    let state = this.deadlines.get(task.id);
    if (!state) {
      state = { config, expire, arm: () => {} };
      this.deadlines.set(task.id, state);
    }
    state.expire = expire;
    const deadlineState = state;
    state.arm = () => {
      this.clearDeadline(task.id, false);
      const attempt = task.attempt ?? 1;
      const generation = task.timeout_deadline_generation!;
      const remaining = task.timeout_deadline_at! - Date.now();
      deadlineState.ceiling = setTimeout(
        () => {
          if (!this.isAttentionCurrent(task.id, attempt, generation)) return;
          if (Date.now() < task.timeout_deadline_at!) deadlineState.arm();
          else deadlineState.expire();
        },
        Math.min(MAX_TIMER_DELAY_MS, Math.max(0, remaining)),
      );
      const lead = config.timeout_warning_ms ?? DEFAULT_TIMEOUT_WARNING_MS;
      if (
        lead > 0 &&
        lead < config.timeout_ms &&
        deadlineState.warnedGeneration !== generation
      ) {
        deadlineState.warning = setTimeout(
          () => {
            if (!this.isAttentionCurrent(task.id, attempt, generation)) return;
            if (Date.now() < task.timeout_deadline_at! - lead) {
              deadlineState.arm();
              return;
            }
            deadlineState.warnedGeneration = generation;
            void (async () => {
              if (task.mode === 'task') {
                try {
                  await this.onTimeoutBackgroundHandoff?.(task.id);
                } catch {}
              }
              // Handoff barriers may outlive this attempt or deadline generation.
              if (!this.isAttentionCurrent(task.id, attempt, generation))
                return;
              if (task.notify_orchestrator_available === true) {
                const now = Date.now();
                const elapsed = budgetMinutes(now - task.timeout_started_at!);
                const remaining = budgetMinutes(
                  task.timeout_deadline_at! - now,
                );
                try {
                  // Steering is best-effort: transport must not hold attention.
                  void this.sendMessage({
                    task_id: task.id,
                    session_id: task.session_id,
                    message: `Time budget: ${elapsed} elapsed; ${remaining} remaining. Please report a concise checkpoint (done, pending, touched files) through notify_orchestrator({ message: "..." }), then continue working. This is a checkpoint request, not a stop instruction.`,
                  }).catch(() => {});
                } catch {}
              }
              if (!this.isAttentionCurrent(task.id, attempt, generation))
                return;
              try {
                this.onTimeoutAttention?.(task, cwd, attempt, generation);
              } catch {}
            })();
          },
          Math.min(MAX_TIMER_DELAY_MS, Math.max(0, remaining - lead)),
        );
      }
    };
    state.arm();
  }

  async sendMessage(input: SendMessageInput): Promise<SendMessageResult> {
    const task = this.tasks.get(input.task_id);
    if (!task) {
      return {
        status: 'rejected',
        task_id: input.task_id,
        reason: 'unknown_task',
        message: `Subagent task not found: ${input.task_id}`,
      };
    }
    if (!input.session_id) {
      return {
        status: 'rejected',
        task_id: input.task_id,
        reason: 'caller_identity_unavailable',
        message:
          'Unable to verify the calling Pi session for this live message request.',
      };
    }
    if (task.status !== 'running') {
      return {
        status: 'rejected',
        task_id: input.task_id,
        reason: 'not_running',
        message: `Subagent task ${input.task_id} is not currently running.`,
      };
    }
    if ((task.effective_mode ?? task.mode) !== 'background') {
      return {
        status: 'rejected',
        task_id: input.task_id,
        reason: 'not_background',
        message: `Subagent task ${input.task_id} is not currently running in background mode.`,
      };
    }
    const liveState = this.liveStates.get(input.task_id);
    if (
      !liveState ||
      !liveState.parentSessionId ||
      liveState.parentSessionId !== input.session_id
    ) {
      return {
        status: 'rejected',
        task_id: input.task_id,
        reason: 'not_owner',
        message:
          'Only the exact originating parent Pi session may message this live background task.',
      };
    }
    if (liveState.bridgeReady && !liveState.bridge) {
      return {
        status: 'rejected',
        task_id: input.task_id,
        reason: 'missing_live_session',
        message: `Subagent task ${input.task_id} has no live session available for steering.`,
      };
    }
    if (
      liveState.bridgeReady &&
      liveState.bridge &&
      !liveState.bridge.supported
    ) {
      return {
        status: 'rejected',
        task_id: input.task_id,
        reason: 'unsupported_runtime',
        required_pi_version: '>=1.5.0',
        detected_pi_version: liveState.bridge.detected_pi_version,
        message: `Live background messaging requires Pi runtime >=1.5.0; detected ${liveState.bridge.detected_pi_version}.`,
      };
    }
    const message = sanitizeInteractionTransportText(input.message ?? '');
    if (!message.trim()) {
      return {
        status: 'rejected',
        task_id: input.task_id,
        reason: 'empty_message',
        message:
          'Live background messages must not be empty or whitespace-only.',
      };
    }
    const messageBytes = utf8ByteLength(message);
    if (messageBytes > MAX_MESSAGE_BYTES) {
      return {
        status: 'rejected',
        task_id: input.task_id,
        reason: 'message_too_large',
        message:
          'Live background messages must be at most 16 KiB of UTF-8 text.',
      };
    }
    if (liveState.pendingMessages.length >= MAX_PENDING_MESSAGES) {
      return {
        status: 'rejected',
        task_id: input.task_id,
        reason: 'queue_count_limit',
        message: 'This subagent already has 16 pending live messages queued.',
      };
    }
    if (liveState.pendingBytes + messageBytes > MAX_PENDING_MESSAGE_BYTES) {
      return {
        status: 'rejected',
        task_id: input.task_id,
        reason: 'queue_bytes_limit',
        message:
          'This subagent already has too much queued live-message text pending.',
      };
    }
    const entry: PendingMessageEntry = {
      message,
      bytes: messageBytes,
      forwarded: false,
      acknowledged: false,
    };
    liveState.pendingMessages.push(entry);
    liveState.pendingBytes += messageBytes;
    task.pending_message_count = liveState.pendingMessages.length;
    if (liveState.bridgeReady && liveState.bridge?.supported) {
      const disposition = await this.forwardLiveMessage(task, liveState, entry);
      if (disposition === 'handled') {
        return {
          status: 'handled',
          task_id: input.task_id,
          pending_message_count: liveState.pendingMessages.length,
          message:
            'Message handled by an input extension; this does not prove model consumption.',
        };
      }
      if (disposition === 'rejected') {
        return {
          status: 'rejected',
          task_id: input.task_id,
          reason: 'enqueue_failed',
          message:
            'The live steering queue rejected this message before it could be accepted.',
        };
      }
    }
    return {
      status: 'queued',
      task_id: input.task_id,
      pending_message_count: liveState.pendingMessages.length,
      message:
        'Message accepted into the steering queue; this does not prove model consumption.',
    };
  }

  private limiter(
    cwd: string,
    maxConcurrency: number,
  ): ReturnType<typeof createLimiter> {
    const key = `${cwd}:${maxConcurrency}`;
    let limiter = this.limiters.get(key);
    if (!limiter) {
      limiter = createLimiter(maxConcurrency);
      this.limiters.set(key, limiter);
    }
    return limiter;
  }

  async run(
    input: SubagentRunInput,
    ctx: any,
    parentSignal?: AbortSignal,
    onTaskUpdate?: (tasks: SubagentTask[]) => void,
  ): Promise<SubagentRunResult> {
    const cwd = ctx?.cwd ?? process.cwd();
    ctx = this.profileContext(ctx, cwd);
    const agents = input.agents?.length
      ? input.agents
      : input.agent
        ? [input.agent]
        : [];
    if (!agents.length)
      throw new Error('subagent_run requires agent or agents.');
    const explicitMode = input.mode;
    const config = readSubagentsConfig(cwd);

    const definitions = new Map(
      loadSubagents(cwd).map((definition) => [definition.name, definition]),
    );
    const limiter = this.limiter(cwd, config.max_concurrency);
    const displayName = resolveDisplayNameInput(input.display_name, input.name);
    let ids: string[] = [];
    const notifyUpdate = () =>
      onTaskUpdate?.(ids.map((id) => this.tasks.get(id)!).filter(Boolean));
    ids = agents.map((agent) => {
      const definition = definitions.get(agent.toLowerCase());
      if (!definition) throw new Error(`Subagent not found: ${agent}`);
      return this.startOne(
        definition,
        input.task,
        input.context,
        explicitMode,
        ctx,
        config,
        parentSignal,
        notifyUpdate,
        limiter,
        displayName,
      );
    });
    notifyUpdate();
    const launched = ids.map((id) => this.tasks.get(id)!).filter(Boolean);
    const releaseResults = this.retainResults(launched);
    try {
      const waitedTaskIds = launched
        .filter((task) => task.effective_mode === 'task')
        .map((task) => task.id);
      const backgroundTaskIds = launched
        .filter((task) => task.effective_mode === 'background')
        .map((task) => task.id);
      const resolvedMode: SubagentRunResult['mode'] =
        explicitMode ??
        (waitedTaskIds.length && backgroundTaskIds.length
          ? 'mixed'
          : backgroundTaskIds.length
            ? 'background'
            : 'task');
      if (resolvedMode === 'background' && explicitMode === 'background') {
        return {
          mode: resolvedMode,
          task_ids: ids,
          waited_task_ids: waitedTaskIds,
          background_task_ids: backgroundTaskIds,
        };
      }
      await Promise.all(waitedTaskIds.map((id) => this.wait(id)));
      if (parentSignal?.aborted) throw new Error('Subagent run aborted');
      const results = launched;
      return {
        mode: resolvedMode,
        task_ids: ids,
        waited_task_ids: waitedTaskIds,
        background_task_ids: backgroundTaskIds,
        members: results.map((task) => ({
          task_id: task.id,
          agent: task.agent,
          effective_mode: task.effective_mode ?? task.mode,
          state: task.status,
        })),
        results,
      };
    } finally {
      releaseResults();
    }
  }

  async continueTask(
    input: SubagentContinueInput,
    ctx: any,
    parentSignal?: AbortSignal,
    onTaskUpdate?: (tasks: SubagentTask[]) => void,
  ): Promise<{
    mode: 'task' | 'background';
    task_ids: string[];
    results?: SubagentTask[];
  }> {
    const cwd = ctx?.cwd ?? process.cwd();
    const taskCwd = this.taskCwds.get(input.task_id) ?? cwd;
    ctx = this.profileContext(ctx, taskCwd);
    const existing = this.getTask(input.task_id, taskCwd);
    if (!existing) throw new Error(`Subagent task not found: ${input.task_id}`);
    if (!readSubagentsConfig(taskCwd).enable_continue)
      throw new Error('Subagent task is not available.');
    if (existing.status !== 'stopping' && !isTerminalStatus(existing.status))
      throw new Error(
        'Only completed, failed, or cancelled subagent tasks can continue.',
      );
    await this.awaitRunnerCleanup(existing.id);
    const latest = this.getTask(input.task_id, taskCwd) ?? existing;
    if (!isTerminalStatus(latest.status))
      throw new Error(
        'Only completed, failed, or cancelled subagent tasks can continue.',
      );
    if (
      !latest.nested_session_path ||
      !fs.existsSync(latest.nested_session_path)
    ) {
      throw new Error(
        `Subagent task ${input.task_id} is missing or unreadable nested session file: ${latest.nested_session_path ?? 'unknown'}`,
      );
    }

    const config = readSubagentsConfig(taskCwd);
    const definitions = new Map(
      loadSubagents(taskCwd).map((definition) => [definition.name, definition]),
    );
    const definition = definitions.get(latest.agent.toLowerCase());
    if (!definition)
      throw new Error(
        `Subagent definition not found for continuation: ${latest.agent}`,
      );
    try {
      this.history.upsertTask(taskCwd, {
        ...latest,
        attempt: latest.attempt ?? 1,
      });
    } catch {}
    const effectiveProfile = resolveContinuationProfile(
      definition,
      config,
      ctx,
      input,
    );
    const effectiveMode = resolveContinuationEffectiveMode({
      explicitMode: input.mode,
    });
    const continuationPrompt = sanitizeInteractionTransportText(input.prompt);
    const continuationSessionId = sessionIdFromContext(ctx);
    this.liveStates.delete(latest.id);
    const task: SubagentTask = {
      ...latest,
      mode: effectiveMode,
      effective_mode: effectiveMode,
      status: 'queued',
      attempt: (latest.attempt ?? 1) + 1,
      session_id: continuationSessionId,
      last_activity_at: nowIso(),
      last_activity: 'queued',
      timeout_started_at: undefined,
      timeout_deadline_at: undefined,
      timeout_extensions_used: undefined,
      timeout_deadline_generation: undefined,
      timeout_max_extensions: undefined,
      timeout_continue_enabled: undefined,
      progress_updates: undefined,
      cleanup_diagnostics: undefined,
      started_at: undefined,
      ended_at: undefined,
      output_preview: undefined,
      continuation_prompt: continuationPrompt,
      dropped_tools: undefined,
      notify_orchestrator_available: undefined,
      transcript: undefined,
      model: modelRefLabel(effectiveProfile.model.value),
      effort: effectiveProfile.effort.value,
      model_source: effectiveProfile.model.source,
      effort_source: effectiveProfile.effort.source,
      fallback_used: undefined,
      fallback_attempts: undefined,
      error: undefined,
      error_metadata: undefined,
      result: undefined,
      interaction_request: undefined,
      pending_message_count: 0,
      undelivered_message_count: 0,
    };
    this.launchAttempt({
      definition,
      taskText: latest.task,
      context: latest.context,
      task,
      ctx: { ...ctx, cwd: taskCwd },
      config,
      effectiveProfile,
      parentSessionId: continuationSessionId,
      nestedSessionPath: latest.nested_session_path,
      previousSnapshot: latest.thread_snapshot,
      continuationPrompt,
      parentSignal,
      onTaskUpdate: () =>
        onTaskUpdate?.([this.tasks.get(task.id)!].filter(Boolean)),
      limiter: this.limiter(taskCwd, config.max_concurrency),
    });
    const releaseResults = this.retainResults([task]);
    try {
      if (effectiveMode === 'background')
        return { mode: effectiveMode, task_ids: [task.id] };
      await this.wait(task.id);
      if (parentSignal?.aborted)
        throw new Error('Subagent continuation aborted');
      return {
        mode: effectiveMode,
        task_ids: [task.id],
        results: [task],
      };
    } finally {
      releaseResults();
    }
  }

  cancel(id: string, reason = 'cancelled'): SubagentTask {
    const task = this.tasks.get(id);
    if (!task) throw new Error(`Subagent task not found: ${id}`);
    if (isTerminalStatus(task.status)) return task;
    const disposition = stopDispositionFromReason(reason);
    const cwd = this.taskCwds.get(id);
    if (task.status === 'queued') {
      task.status = disposition.status;
      task.stop_reason = reason;
      task.last_activity = reason;
      task.last_activity_at = nowIso();
      task.ended_at = task.last_activity_at;
      task.error_metadata = enrichTerminalMetadata(
        task,
        task.session_id,
        normalizeErrorMetadata({
          ...disposition.metadata,
          partial_result_available: hasPartialResult(task),
        }),
      );
      task.error = deriveErrorString(task.error_metadata);
      delete task.live_activity;
      task.pending_message_count = 0;
      task.undelivered_message_count = task.undelivered_message_count ?? 0;
      if (cwd) this.record(cwd, task, task.last_activity);
      return task;
    }
    if (task.status === 'stopping') return task;
    this.stopDispositions.set(id, disposition);
    this.transitionToStopping(task, reason, cwd);
    this.notifyTaskUpdate(id, undefined, true);
    this.controllers.get(id)?.abort();
    return task;
  }

  private transitionToStopping(
    task: SubagentTask,
    reason: string,
    cwd?: string,
  ): void {
    if (task.status === 'stopping' || isTerminalStatus(task.status)) return;
    this.clearDeadline(task.id);
    this.closeTaskLiveState(task, reason);
    task.status = 'stopping';
    task.stop_reason = reason;
    task.last_activity = reason;
    task.last_activity_at = nowIso();
    task.ended_at = undefined;
    delete task.interaction_request;
    if (cwd) this.record(cwd, task, reason);
  }

  private finalizeStop(
    task: SubagentTask,
    parentSessionId: string | undefined,
    cwd: string,
    onTaskUpdate?: () => void,
  ): void {
    const disposition =
      this.stopDispositions.get(task.id) ??
      stopDispositionFromReason(task.stop_reason ?? 'cancelled');
    this.closeTaskLiveState(task);
    task.status = disposition.status;
    task.last_activity_at = nowIso();
    task.ended_at = task.last_activity_at;
    task.error_metadata = enrichTerminalMetadata(
      task,
      parentSessionId,
      normalizeErrorMetadata({
        ...disposition.metadata,
        partial_result_available: hasPartialResult(task),
      }),
    );
    task.error = deriveErrorString(task.error_metadata);
    delete task.live_activity;
    task.last_activity =
      disposition.status === 'failed'
        ? `failed: ${task.error}`
        : (task.stop_reason ?? task.error);
    delete task.interaction_request;
    this.stopDispositions.delete(task.id);
    this.record(cwd, task, task.last_activity);
    this.notifyTaskUpdate(task.id, onTaskUpdate, true);
  }

  private startOne(
    definition: SubagentDefinition,
    taskText: string,
    context: string | undefined,
    mode: 'task' | 'background' | undefined,
    ctx: any,
    config: SubagentsConfig,
    parentSignal?: AbortSignal,
    onTaskUpdate?: () => void,
    limiter = createLimiter(1),
    displayName?: string,
  ): string {
    if (this.closing) throw new Error('Subagent manager is closing.');
    const session_id = sessionIdFromContext(ctx);
    const effectiveProfile = resolveEffectiveSubagentProfile({
      agentName: definition.name,
      definition,
      config,
      ctx,
    });
    const effectiveMode = resolveEffectiveSubagentMode({
      invocationMode: mode,
    });
    const task: SubagentTask = {
      id: taskId(definition.name),
      display_name: displayName,
      agent: definition.name,
      mode: effectiveMode,
      effective_mode: effectiveMode,
      status: 'queued',
      task: taskText,
      context,
      model: modelRefLabel(effectiveProfile.model.value),
      effort: effectiveProfile.effort.value,
      model_source: effectiveProfile.model.source,
      effort_source: effectiveProfile.effort.source,
      pending_message_count: 0,
      created_at: nowIso(),
      attempt: 1,
      session_id,
      last_activity_at: nowIso(),
      last_activity: 'queued',
    };
    this.launchAttempt({
      definition,
      taskText,
      context,
      task,
      ctx,
      config,
      effectiveProfile,
      parentSessionId: session_id,
      parentSignal,
      onTaskUpdate,
      limiter,
    });
    return task.id;
  }

  private launchAttempt(input: LaunchAttemptInput): void {
    const {
      definition,
      taskText,
      context,
      task,
      ctx,
      config,
      effectiveProfile,
      parentSessionId,
      nestedSessionPath,
      previousSnapshot,
      continuationPrompt,
      parentSignal,
      onTaskUpdate,
      limiter,
    } = input;
    const cwd = ctx?.cwd ?? process.cwd();
    const id = task.id;
    const atelierOwner = captureAtelierSessionOwner(ctx);
    const atelierRun = this.atelierRun(id, cwd, atelierOwner);
    let atelierStepIndex: number | undefined;
    const metricBaseline = {
      turns: task.runtime_metrics?.turns ?? 0,
      compactions: task.runtime_metrics?.compactions ?? 0,
      generationOutputTokens:
        task.runtime_metrics?.generationOutputTokens ??
        ((task.attempt ?? 1) === 1 ? 0 : undefined),
      generationMs:
        task.runtime_metrics?.generationMs ??
        ((task.attempt ?? 1) === 1 ? 0 : undefined),
    };
    const controller = new AbortController();
    task.notify_orchestrator_available = undefined;
    const retention: AttemptRetention = {
      attempt: task.attempt ?? 1,
      settled: false,
      durable: false,
      consumers: 0,
      persistenceFailed: false,
    };
    this.attemptRetention.set(task, retention);
    this.tasks.set(id, task);
    this.taskCwds.set(id, cwd);
    this.controllers.set(id, controller);
    if (config.enable_ask_orchestrator !== false)
      this.askTimeouts.set(id, config.ask_timeout_ms ?? DEFAULT_ASK_TIMEOUT_MS);
    this.liveStates.set(id, {
      attempt: task.attempt ?? 1,
      parentSessionId,
      bridgeReady: false,
      pendingMessages: [],
      pendingBytes: 0,
      pendingConsumption: 0,
    });
    const abortFromParent = () => this.cancel(id, 'parent abort');
    if (parentSignal?.aborted) abortFromParent();
    else
      parentSignal?.addEventListener('abort', abortFromParent, { once: true });
    this.record(cwd, task, 'queued');
    this.notifyTaskUpdate(id, onTaskUpdate, true);

    const run = async () => {
      let timedOut = false;
      let acquired = false;
      let activeRunnerSettlement: Promise<void> | undefined;
      let notifyAttempt: AbortController | undefined;
      try {
        await limiter.acquire();
        acquired = true;
        if (controller.signal.aborted || isTerminalStatus(task.status)) return;
        task.status = 'running';
        task.started_at = nowIso();
        // Publish deadline metadata with the first running snapshot, not later
        // during a heartbeat that has no lifecycle update.
        const timeoutStartedAt = Date.parse(task.started_at);
        const timeoutCeilingAt = this.deadlineCeiling(timeoutStartedAt, config);
        task.timeout_started_at = timeoutStartedAt;
        task.timeout_deadline_at = timeoutStartedAt + config.timeout_ms;
        task.timeout_extensions_used = 0;
        task.timeout_deadline_generation = 1;
        task.timeout_max_extensions =
          config.max_timeout_extensions ?? DEFAULT_MAX_TIMEOUT_EXTENSIONS;
        if (atelierRun) {
          atelierStepIndex = atelierRun.beginStep({
            agent: definition.name,
            model: task.model,
            startedAt: Date.now(),
          }).index;
          atelierRun.setState('running');
        }
        task.last_activity_at = task.started_at;
        task.last_activity = 'started';
        this.record(cwd, task, 'started');
        this.notifyTaskUpdate(id, onTaskUpdate, true);
        let interactionsHandled = 0;
        let result: Awaited<ReturnType<SubagentRunner>> | undefined;
        // Model fallback state: the chain advances only on eligible provider
        // failures and reopens the persisted nested session on the next model.
        let activeProfile = effectiveProfile;
        let activeNestedSessionPath = nestedSessionPath;
        let activePreviousSnapshot = previousSnapshot;
        let activeContinuationPrompt = continuationPrompt;
        const fallbackChain = effectiveProfile.fallbackModels ?? [];
        let fallbackIndex = 0;
        const fallbackAttempts: SubagentFallbackAttempt[] = [];
        let startupDiagnostics: string[] | undefined;
        let pendingFallback:
          | {
              nextAttempt: number;
              nextLabel: string;
              nextProfile: EffectiveSubagentProfile;
              nextNestedSessionPath?: string;
              nextPreviousSnapshot?: SubagentTask['thread_snapshot'];
              nextContinuationPrompt?: string;
              failedAttemptRecord: SubagentFallbackAttempt;
              activity: string;
            }
          | undefined;
        const runnerMetricOffset = {
          turns: 0,
          compactions: 0,
          generationOutputTokens: 0,
          generationMs: 0,
        };
        const expireDeadline = () => {
          const elapsed = task.timeout_deadline_at! - task.timeout_started_at!;
          const message = `timed out after ${elapsed}ms`;
          timedOut = true;
          this.stopDispositions.set(id, {
            status: 'failed',
            metadata: {
              category: 'total_timeout',
              message,
              phase: 'manager',
              retryable: false,
              partial_result_available: hasPartialResult(task),
              details: { timeout_ms: String(elapsed) },
            },
            fallbackError: message,
          });
          this.transitionToStopping(task, message, cwd);
          this.notifyTaskUpdate(id, onTaskUpdate, true);
          controller.abort();
          return new Error(message);
        };
        while (true) {
          const runnerMetricHighwater = {
            turns: 0,
            compactions: 0,
            generationOutputTokens: 0,
            generationMs: 0,
          };
          const updateRunnerMetrics = (
            metrics: SubagentTask['runtime_metrics'],
          ) => {
            if (!metrics) return;
            for (const key of [
              'turns',
              'compactions',
              'generationOutputTokens',
              'generationMs',
            ] as const) {
              if (metrics[key] !== undefined)
                runnerMetricHighwater[key] = Math.max(
                  runnerMetricHighwater[key],
                  metrics[key],
                );
            }
            task.runtime_metrics = { ...metrics };
            for (const key of [
              'turns',
              'compactions',
              'generationOutputTokens',
              'generationMs',
            ] as const) {
              if (
                metrics[key] !== undefined ||
                key === 'generationOutputTokens' ||
                key === 'generationMs'
              )
                task.runtime_metrics[key] =
                  metricBaseline[key] === undefined
                    ? undefined
                    : metricBaseline[key] +
                      runnerMetricOffset[key] +
                      runnerMetricHighwater[key];
            }
          };
          // Transition persistence and update callbacks can cancel or consume
          // the remaining deadline. Check as the last step before mutating
          // next-attempt state and synchronously invoking the runner.
          if (pendingFallback || fallbackIndex > 0 || interactionsHandled > 0) {
            if (
              controller.signal.aborted ||
              (task as SubagentTask).status !== 'running'
            )
              throw new Error('Subagent was aborted');
            if (
              Date.now() >=
              (task.timeout_deadline_at ?? Number.POSITIVE_INFINITY)
            )
              throw expireDeadline();
          }
          const switchedFallback = pendingFallback !== undefined;
          if (pendingFallback) {
            const transition = pendingFallback;
            pendingFallback = undefined;
            fallbackIndex += 1;
            fallbackAttempts.push(transition.failedAttemptRecord);
            task.fallback_attempts = [...fallbackAttempts];
            task.attempt = transition.nextAttempt;
            task.cleanup_diagnostics = startupDiagnostics;
            retention.attempt = transition.nextAttempt;
            const liveState = this.liveStates.get(id);
            if (liveState) {
              liveState.attempt = transition.nextAttempt;
              delete liveState.bridge;
            }
            activeProfile = transition.nextProfile;
            if (transition.nextNestedSessionPath !== undefined) {
              activeNestedSessionPath = transition.nextNestedSessionPath;
              activePreviousSnapshot = transition.nextPreviousSnapshot;
              activeContinuationPrompt = transition.nextContinuationPrompt;
            }
            task.model = transition.nextLabel;
            task.model_source = 'fallback';
            task.fallback_used = true;
            task.last_activity = transition.activity;
            task.last_activity_at = nowIso();
          }
          const runnerAttempt = task.attempt;
          const attemptLifetime = new AbortController();
          notifyAttempt = attemptLifetime;
          const runnerSignal = AbortSignal.any([
            attemptLifetime.signal,
            controller.signal,
          ]);
          const isCurrent = () =>
            !runnerSignal.aborted &&
            !this.closing &&
            this.tasks.get(id) === task &&
            task.session_id === parentSessionId &&
            task.attempt === runnerAttempt &&
            task.status === 'running';
          const runnerPromise = this.runner({
            definition,
            task: taskText,
            taskId: id,
            parentPiSessionId: parentSessionId,
            context,
            cwd,
            ctx,
            config,
            signal: controller.signal,
            effectiveProfile: activeProfile,
            get timeBudget() {
              // Read at prompt assembly inline, or at start-frame send for
              // the process host: the root can extend during startup.
              return {
                startedAt: timeoutStartedAt,
                deadlineAt: task.timeout_deadline_at!,
                ceilingAt: timeoutCeilingAt,
              };
            },
            nested_session_path: activeNestedSessionPath,
            continuation: activeContinuationPrompt
              ? {
                  prompt: activeContinuationPrompt,
                  attempt: task.attempt ?? 1,
                  previous_snapshot: activePreviousSnapshot,
                }
              : undefined,
            registerLiveBridge: (bridge, promptDeadlineAt) => {
              if (!isCurrent()) return;
              this.registerLiveBridge(
                id,
                bridge,
                parentSessionId,
                runnerAttempt ?? 1,
              );
              const deadline = task.timeout_deadline_at;
              if (
                parentSessionId &&
                promptDeadlineAt !== undefined &&
                deadline !== undefined &&
                deadline !== promptDeadlineAt
              ) {
                void this.sendDeadlineNotice(
                  task,
                  parentSessionId,
                  deadline,
                  timeoutCeilingAt,
                );
              }
            },
            clearLiveBridge: () => this.clearLiveBridge(id, runnerAttempt ?? 1),
            onQueuedMessageStart: () => this.consumeQueuedMessage(id),
            orchestratorChannel:
              config.enable_ask_orchestrator !== false ||
              config.enable_notify_orchestrator !== false
                ? {
                    askQuestion: (message, signal) =>
                      this.askOrchestrator(id, message, signal),
                    reportProgress: (message, kind) => {
                      if (kind !== 'problem')
                        return this.reportProgress(id, message);
                      if (!parentSessionId || !isCurrent()) return;
                      const text = this.progressText(message);
                      const recordProgress = () =>
                        this.recordProgress(task, text);
                      if (this.onOrchestratorProblem) {
                        this.onOrchestratorProblem(
                          {
                            sessionId: parentSessionId,
                            taskId: id,
                            message: text,
                            runnerSignal,
                            isCurrent,
                          },
                          recordProgress,
                        );
                      } else recordProgress();
                    },
                    onPendingChange: (listener) =>
                      this.onQuestionPendingChange(id, listener),
                    close: (reason) => this.rejectPendingQuestions(id, reason),
                  }
                : undefined,
            onActivity: (activity) => {
              if (
                activity.diagnostic &&
                (activity.cleanupDiagnostic ||
                  activity.processHostStartupDiagnostic)
              ) {
                // A stale runner must not overwrite a subsequent or released attempt.
                if (
                  this.tasks.get(id) !== task ||
                  task.attempt !== runnerAttempt
                )
                  return;
                const message = sanitizeInteractionTransportText(
                  activity.message,
                );
                if (activity.processHostStartupDiagnostic) {
                  startupDiagnostics = boundCleanupDiagnostics([
                    ...(startupDiagnostics ?? []),
                    message,
                  ]);
                }
                task.cleanup_diagnostics = boundCleanupDiagnostics([
                  ...(task.cleanup_diagnostics ?? []),
                  message,
                ]);
                this.record(cwd, task, activity.message);
                return;
              }
              if (
                activity.assistant_message &&
                atelierRun &&
                atelierStepIndex !== undefined
              ) {
                atelierRun.recordAssistantMessage(
                  atelierStepIndex,
                  definition.name,
                  activity.assistant_message,
                  activity.observed_at,
                );
              }
              if (activity.assistant_message)
                this.onAssistantMessage?.(
                  parentSessionId,
                  id,
                  activity.assistant_message,
                );
              updateRunnerMetrics(activity.runtime_metrics);
              if (task.status === 'stopping' || isTerminalStatus(task.status))
                return;
              task.last_activity_at = nowIso();
              if (activity.live_activity)
                task.live_activity = activity.live_activity;
              task.last_activity =
                activity.live_activity?.current?.label ?? activity.message;
              if (activity.output)
                task.output_preview = compactOutput(activity.output);
              if (activity.prompt) {
                if (activeContinuationPrompt)
                  task.continuation_prompt = sanitizeInteractionTransportText(
                    activity.prompt,
                  );
                else
                  task.prompt = sanitizeInteractionTransportText(
                    activity.prompt,
                  );
              }
              if (activity.system_prompt)
                task.system_prompt = sanitizeInteractionTransportText(
                  activity.system_prompt,
                );
              if (activity.transcript) {
                const transcript = activity.transcript;
                task.transcript = measureLagSpan(
                  'subagents.manager.sanitizeTranscript',
                  () => sanitizeInteractionTransportText(transcript),
                  { chars: transcript.length },
                );
              }
              if (activity.usage) task.usage = activity.usage;
              if (activity.effort) task.effort = activity.effort;
              if (activity.thread_snapshot)
                task.thread_snapshot = measureLagSpan(
                  'subagents.manager.sanitizeSnapshot',
                  () => sanitizeUnknown(activity.thread_snapshot),
                );
              if (activity.interaction_request)
                task.interaction_request = activity.interaction_request;
              if (activity.nested_session_path)
                task.nested_session_path = activity.nested_session_path;
              if (activity.notify_orchestrator_available !== undefined)
                task.notify_orchestrator_available =
                  activity.notify_orchestrator_available;
              if (activity.dropped_tools !== undefined)
                task.dropped_tools = [...activity.dropped_tools];
              if (activity.pi_retry_attempts !== undefined)
                task.pi_retry_attempts = activity.pi_retry_attempts;
              const importantActivity =
                activity.diagnostic === true ||
                activity.dropped_tools !== undefined ||
                activity.message === 'interaction required' ||
                Boolean(activity.interaction_request) ||
                (Boolean(activity.thread_snapshot) &&
                  !activity.message.startsWith('streaming '));
              // Runner flags are authoritative; unflagged activities write
              // only for the existing immediate diagnostic/interaction classes.
              if (
                activity.persist !== false &&
                (activity.persist === true ||
                  activity.diagnostic === true ||
                  activity.dropped_tools !== undefined ||
                  activity.message === 'interaction required' ||
                  Boolean(activity.interaction_request))
              )
                this.record(cwd, task, activity.message);
              this.notifyTaskUpdate(id, onTaskUpdate, importantActivity);
            },
          });
          const closeNotifyAttempt = () => attemptLifetime.abort();
          activeRunnerSettlement = runnerPromise.then(
            closeNotifyAttempt,
            closeNotifyAttempt,
          );
          if (switchedFallback) {
            if (atelierRun)
              atelierStepIndex = atelierRun.beginStep({
                agent: definition.name,
                model: task.model,
                startedAt: Date.now(),
              }).index;
            this.record(cwd, task, task.last_activity ?? 'model fallback');
            this.notifyTaskUpdate(id, onTaskUpdate, true);
          } else if (fallbackIndex > 0) {
            this.notifyTaskUpdate(id, onTaskUpdate, true);
          }
          const timeoutPromise = new Promise<never>((_resolve, reject) => {
            this.armDeadline(task, config, cwd, () => {
              reject(expireDeadline());
            });
          });
          const abortPromise = new Promise<never>((_resolve, reject) => {
            if (controller.signal.aborted)
              reject(new Error('Subagent was aborted'));
            else
              controller.signal.addEventListener(
                'abort',
                () => reject(new Error('Subagent was aborted')),
                { once: true },
              );
          });
          try {
            result = await Promise.race([
              runnerPromise,
              timeoutPromise,
              abortPromise,
            ]);
          } catch (error) {
            const failure =
              fallbackIndex < fallbackChain.length &&
              !timedOut &&
              !controller.signal.aborted &&
              (task as SubagentTask).status === 'running'
                ? eligibleFallbackFailure(error)
                : undefined;
            // Anything else fails exactly as it would without a fallback chain.
            if (!failure) throw error;
            await activeRunnerSettlement;
            activeRunnerSettlement = undefined;
            for (const key of [
              'turns',
              'compactions',
              'generationOutputTokens',
              'generationMs',
            ] as const)
              runnerMetricOffset[key] += runnerMetricHighwater[key];
            // Abort or the task-wide deadline may land while the failed
            // runner settles; never start another model after either.
            if (
              timedOut ||
              controller.signal.aborted ||
              (task as SubagentTask).status !== 'running' ||
              Date.now() >=
                (task.timeout_deadline_at ?? Number.POSITIVE_INFINITY)
            )
              throw error;
            // Notify listeners of the pending fallback before committing the next
            // attempt so cancellation or deadline expiry stops dispatch cleanly
            // without recording an unstarted model or bumping attempt.
            const nextModel = fallbackChain[fallbackIndex];
            const nextLabel = modelRefLabel(nextModel) ?? 'unknown';
            const failedModel = task.model ?? 'unknown';
            const failedAttempt = task.attempt ?? 1;
            delete task.interaction_request;
            task.last_activity = `model fallback pending: ${failedModel} failed (${failure.category}); switching to ${nextLabel}`;
            task.last_activity_at = nowIso();
            this.notifyTaskUpdate(id, onTaskUpdate, true);
            if (
              controller.signal.aborted ||
              (task as SubagentTask).status !== 'running'
            )
              throw new Error('Subagent was aborted');
            if (
              Date.now() >=
              (task.timeout_deadline_at ?? Number.POSITIVE_INFINITY)
            )
              throw expireDeadline();

            // Finalize and persist only the failed attempt of the model that
            // actually ran; next-attempt state and persistence wait until the
            // final dispatch guard passes and the runner has been invoked.
            const failedAt = nowIso();
            const failedMetadata = enrichTerminalMetadata(
              task,
              parentSessionId,
              failure,
            );
            this.record(
              cwd,
              {
                ...task,
                status: 'failed',
                error: deriveErrorString(failedMetadata),
                error_metadata: failedMetadata,
                last_activity: `failed: ${deriveErrorString(failedMetadata)}`,
                last_activity_at: failedAt,
                ended_at: failedAt,
              },
              'model attempt failed',
            );
            if (atelierRun && atelierStepIndex !== undefined) {
              atelierRun.finishStep(atelierStepIndex, atelierStatus('failed'), {
                model: failedModel,
              });
              atelierStepIndex = undefined;
            }
            const reopenPath =
              task.nested_session_path ?? activeNestedSessionPath;
            const canReopen = Boolean(reopenPath && fs.existsSync(reopenPath));
            pendingFallback = {
              nextAttempt: failedAttempt + 1,
              nextLabel,
              nextProfile: {
                ...activeProfile,
                model: {
                  value: nextModel,
                  source: 'fallback',
                  label: profileSourceLabel(
                    'fallback',
                    nextModel,
                    (value) => `${value.provider}/${value.id}`,
                  ),
                },
              },
              ...(canReopen
                ? {
                    nextNestedSessionPath: reopenPath,
                    nextPreviousSnapshot: task.thread_snapshot,
                    nextContinuationPrompt: fallbackContinuationPrompt({
                      failedModel,
                      nextModel: nextLabel,
                      metadata: failure,
                    }),
                  }
                : {}),
              failedAttemptRecord: fallbackAttemptRecord({
                attempt: failedAttempt,
                model: failedModel,
                metadata: failure,
              }),
              activity: `model fallback: ${failedModel} failed (${failure.category}); continuing on ${nextLabel}`,
            };
            continue;
          }
          await activeRunnerSettlement;
          activeRunnerSettlement = undefined;
          if ((task as SubagentTask).status === 'stopping') {
            this.finalizeStop(task, parentSessionId, cwd, onTaskUpdate);
            return;
          }
          if (isTerminalStatus(task.status)) return;
          // Enforce the absolute total deadline synchronously before accepting
          // any runner completion or interaction request, even if the runner
          // settled before the ceiling timer callback ran.
          if (
            task.timeout_deadline_at !== undefined &&
            Date.now() >= task.timeout_deadline_at
          )
            throw expireDeadline();
          updateRunnerMetrics(result?.runtime_metrics);
          for (const key of [
            'turns',
            'compactions',
            'generationOutputTokens',
            'generationMs',
          ] as const)
            runnerMetricOffset[key] += runnerMetricHighwater[key];

          const interactionRequest = result.interaction_request;
          if (!interactionRequest) break;
          subagentAuditLog(cwd, 'interaction_bridge_request_detected', {
            taskId: id,
            agent: definition.name,
            ...interactionLogFields(interactionRequest),
          });
          if (task.mode === 'background') {
            subagentAuditLog(cwd, 'interaction_bridge_background_blocked', {
              taskId: id,
              agent: definition.name,
              ...interactionLogFields(interactionRequest),
            });
            throw new Error(
              'Subagent interaction requires main-thread handling; rerun in task mode to answer it.',
            );
          }
          interactionsHandled += 1;
          if (interactionsHandled > 5)
            throw new Error('Subagent interaction retry limit exceeded.');

          task.result = sanitizeInteractionTransportText(result.result);
          task.output_preview = compactOutput(result.result);
          task.transcript = sanitizeInteractionTransportText(
            `${task.transcript ?? ''}\n\n# interaction request surfaced to orchestrator\n\n${result.result}`.trim(),
          );
          task.last_activity =
            'interaction required; awaiting main-thread response';
          task.last_activity_at = nowIso();
          task.usage = result.usage ?? task.usage;
          if (result.system_prompt ?? task.system_prompt)
            task.system_prompt = sanitizeInteractionTransportText(
              result.system_prompt ?? task.system_prompt!,
            );
          task.model = result.model;
          task.effort = result.effort ?? task.effort;
          task.fallback_used =
            fallbackAttempts.length > 0 ? true : result.fallback_used;
          if (result.thread_snapshot)
            task.thread_snapshot = sanitizeUnknown(result.thread_snapshot);
          if (result.dropped_tools !== undefined)
            task.dropped_tools = [...result.dropped_tools];
          if (result.nested_session_path)
            task.nested_session_path = result.nested_session_path;
          task.interaction_request = interactionRequest;
          this.record(cwd, task, task.last_activity);
          this.notifyTaskUpdate(id, onTaskUpdate, true);

          subagentAuditLog(cwd, 'interaction_bridge_prompt_main_thread', {
            taskId: id,
            agent: definition.name,
            ...interactionLogFields(interactionRequest),
          });
          this.onInteractionPromptActive?.(true);
          let response: ReturnType<typeof publishInteractionResponse>;
          try {
            response = publishInteractionResponse(
              await Promise.race([
                promptMainThreadForInteraction(ctx, interactionRequest),
                abortPromise,
              ]),
            );
          } finally {
            this.onInteractionPromptActive?.(false);
          }
          subagentAuditLog(cwd, 'interaction_bridge_user_response', {
            taskId: id,
            agent: definition.name,
            requestId: interactionRequest.requestId,
            status: response.status,
          });
          if (response.status === 'cancelled')
            throw new Error(
              `Subagent interaction cancelled by main user: ${interactionRequest.requestId}`,
            );
          if (response.status === 'failed')
            throw new Error(
              `Subagent interaction failed: ${response.error ?? interactionRequest.requestId}`,
            );
          task.last_activity =
            'interaction answered by main user; retrying subagent';
          delete task.interaction_request;
          task.last_activity_at = nowIso();
          this.record(cwd, task, task.last_activity);
          this.notifyTaskUpdate(id, onTaskUpdate, true);
        }

        if (!result) throw new Error('Subagent finished without a result.');
        const finalResult = sanitizeInteractionTransportText(
          result.result ?? '',
        );
        if (!finalResult.trim())
          throw new Error('Subagent finished without a final response.');
        this.stopDispositions.delete(id);
        this.closeTaskLiveState(task);
        task.status = 'completed';
        delete task.stop_reason;
        delete task.live_activity;
        task.result = finalResult;
        task.output_preview = compactOutput(finalResult);
        task.transcript = sanitizeInteractionTransportText(
          `${task.transcript ?? ''}\n\n# response sent to orchestrator\n\n${finalResult}`.trim(),
        );
        task.last_activity = 'completed';
        task.last_activity_at = nowIso();
        task.usage = result.usage ?? task.usage;
        if (result.system_prompt ?? task.system_prompt)
          task.system_prompt = sanitizeInteractionTransportText(
            result.system_prompt ?? task.system_prompt!,
          );
        task.model = result.model;
        task.effort = result.effort ?? task.effort;
        task.fallback_used =
          fallbackAttempts.length > 0 ? true : result.fallback_used;
        if (result.thread_snapshot)
          task.thread_snapshot = sanitizeUnknown(result.thread_snapshot);
        if (result.dropped_tools !== undefined)
          task.dropped_tools = [...result.dropped_tools];
        if (result.nested_session_path)
          task.nested_session_path = result.nested_session_path;
        delete task.interaction_request;
        task.ended_at = task.last_activity_at;
        this.record(cwd, task, 'completed');
        this.notifyTaskUpdate(id, onTaskUpdate, true);
        if (task.mode === 'background') {
          ctx?.ui?.notify?.(
            `Subagent ${definition.name} completed: ${id}`,
            'info',
          );
          this.onTerminalBackgroundTask?.(task, cwd);
        }
      } catch (error) {
        if (task.status === 'stopping') {
          await activeRunnerSettlement?.catch(() => undefined);
          activeRunnerSettlement = undefined;
          this.finalizeStop(task, parentSessionId, cwd, onTaskUpdate);
          if (task.mode === 'background')
            this.onTerminalBackgroundTask?.(task, cwd);
          return;
        }
        if (isTerminalStatus(task.status)) return;
        this.stopDispositions.delete(id);
        task.status = 'failed';
        delete task.live_activity;
        delete task.stop_reason;
        const metadata = timedOut
          ? normalizeErrorMetadata({
              category: 'total_timeout',
              message: `timed out after ${config.timeout_ms}ms`,
              phase: 'manager',
              retryable: false,
              partial_result_available: hasPartialResult(task),
              details: { timeout_ms: String(config.timeout_ms) },
            })
          : error instanceof SubagentStructuredError
            ? error.error_metadata
            : classifyThrownError(error, { phase: 'manager' });
        task.error_metadata = enrichTerminalMetadata(
          task,
          parentSessionId,
          metadata,
        );
        task.error =
          timedOut || error instanceof SubagentStructuredError
            ? deriveErrorString(task.error_metadata)
            : error instanceof Error
              ? error.message
              : String(error);
        this.closeTaskLiveState(task);
        task.last_activity = `failed: ${task.error}`;
        task.last_activity_at = nowIso();
        task.ended_at = task.last_activity_at;
        this.record(cwd, task, task.last_activity);
        this.notifyTaskUpdate(id, onTaskUpdate, true);
        ctx?.ui?.notify?.(
          `Subagent ${definition.name} failed: ${task.error}`,
          'warning',
        );
        if (task.mode === 'background')
          this.onTerminalBackgroundTask?.(task, cwd);
      } finally {
        notifyAttempt?.abort();
        this.clearDeadline(id);
        this.rejectPendingQuestions(
          id,
          task.stop_reason ?? 'child session shutdown',
        );
        this.askTimeouts.delete(id);
        await activeRunnerSettlement?.catch(() => undefined);
        const finalAtelierStatus = atelierStatus(task.status);
        if (atelierRun) {
          if (atelierStepIndex !== undefined)
            atelierRun.finishStep(atelierStepIndex, finalAtelierStatus, {
              model: task.model,
            });
          atelierRun.setState(finalAtelierStatus);
        }
        if (acquired) limiter.release();
        this.clearLiveBridge(id, task.attempt ?? 1);
        parentSignal?.removeEventListener('abort', abortFromParent);
        this.controllers.delete(id);
      }
    };
    const settlement = run().finally(() => {
      this.runnerSettlements.delete(id);
      retention.settled = true;
      this.releaseTask(task);
    });
    this.runnerSettlements.set(id, settlement);
    void settlement;
  }

  private async awaitRunnerCleanup(taskId: string): Promise<void> {
    const pending = this.runnerSettlements.get(taskId);
    if (!pending) return;
    await pending.catch(() => undefined);
  }

  private cachedPersistedSessionTasks(
    cwd: string,
    sessionId: string,
    byCompletion = false,
  ): SubagentTask[] {
    const key = `${cwd}\0${sessionId}${byCompletion ? '\0completion' : ''}`;
    const cached = this.sessionTaskCache.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.tasks;
    try {
      const listMetadata = (this.history as any).listSessionTaskMetadata as
        | ((cwd: string, sessionId: string, limit?: number) => SubagentTask[])
        | undefined;
      const tasks = byCompletion
        ? this.history.listSessionTaskMetadataByCompletion(cwd, sessionId, 100)
        : typeof listMetadata === 'function'
          ? listMetadata.call(this.history, cwd, sessionId, 100)
          : this.history.listSessionTasks(cwd, sessionId, 100, {
              includeSnapshots: false,
            });
      this.sessionTaskCache.set(key, {
        expiresAt: Date.now() + SESSION_TASK_CACHE_MS,
        tasks,
      });
      return tasks;
    } catch (error) {
      if (isSqliteBusyError(error)) return cached?.tasks ?? [];
      throw error;
    }
  }

  private invalidateSessionTaskCache(cwd: string, task: SubagentTask): void {
    if (task.session_id) {
      this.sessionTaskCache.delete(`${cwd}\0${task.session_id}`);
      this.sessionTaskCache.delete(`${cwd}\0${task.session_id}\0completion`);
    }
  }

  private record(cwd: string, task: SubagentTask, activity: string): boolean {
    try {
      this.invalidateSessionTaskCache(cwd, task);
      measureLagSpan('subagents.manager.record', () =>
        this.history.upsertTask(cwd, task),
      );
      const retention = this.attemptRetention.get(task);
      if (retention && isTerminalStatus(task.status)) retention.durable = true;
      return true;
    } catch (error) {
      // A failed terminal write pins this attempt, even if another write succeeds.
      const retention = this.attemptRetention.get(task);
      if (isTerminalStatus(task.status) && !retention?.persistenceFailed) {
        if (retention) retention.persistenceFailed = true;
        console.error(
          `[pi-subagents] Failed to persist terminal task ${task.id} (attempt ${task.attempt ?? 1}); keeping execution detail in memory:`,
          error,
        );
      }
      return false;
    }
  }

  private notifyTaskUpdate(
    taskId: string,
    onTaskUpdate: (() => void) | undefined,
    immediate = false,
  ): void {
    const notify = () => {
      onTaskUpdate?.();
      for (const listener of this.taskUpdateListeners) listener();
    };
    const task = this.tasks.get(taskId);
    if (
      !immediate &&
      task &&
      (task.status === 'stopping' || isTerminalStatus(task.status))
    )
      return;
    if (immediate) {
      const pending = this.pendingUpdates.get(taskId);
      if (pending) clearTimeout(pending);
      this.pendingUpdates.delete(taskId);
      notify();
      return;
    }
    if (!onTaskUpdate && !this.taskUpdateListeners.size) return;
    if (this.pendingUpdates.has(taskId)) return;
    const timer = setTimeout(() => {
      this.pendingUpdates.delete(taskId);
      notify();
    }, ACTIVITY_UPDATE_FLUSH_MS);
    timer.unref?.();
    this.pendingUpdates.set(taskId, timer);
  }

  private async wait(id: string): Promise<void> {
    const task = this.tasks.get(id);
    if (!task) throw new Error(`Subagent task not found: ${id}`);
    const releaseResult = this.retainResults([task]);
    try {
      while (!isTerminalStatus(task.status))
        await new Promise((resolve) => setTimeout(resolve, 50));
    } finally {
      releaseResult();
    }
  }
}
