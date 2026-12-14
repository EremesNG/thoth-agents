import { createHash, randomUUID } from 'node:crypto';
import type {
  ExtensionContext,
  MessageStartEvent,
} from '@earendil-works/pi-coding-agent';
import {
  bindWorkPanelLifecycle,
  ensureWorkPanel,
  installEventLoopLagMonitor,
  publishToolDefinitions,
  registerSessionLivenessProvider,
  registerWorkPanelProvider,
  type ToolDefinitionHandle,
  type ToolDefinitionLike,
} from '@thoth-agents/pi-core';
import {
  AtelierMetadataWriter,
  type AtelierSessionOwner,
  captureAtelierSessionOwner,
} from '../atelier-metadata.js';
import {
  DEFAULT_HISTORY_DETAIL_RETENTION_DAYS,
  readSubagentsConfig,
  subagentSourceWarnings,
} from '../config.js';
import { SubagentHistoryStore } from '../history.js';
import { SubagentManager, summarizeTask } from '../manager.js';
import { applyProfileOrchestrator } from '../model-profiles/orchestrator.js';
import { SessionModelProfile } from '../model-profiles/session.js';
import { ModelProfileStore } from '../model-profiles/store.js';
import { runSubagentModelsCommand } from '../model-profiles-ui.js';
import { processHostPool } from '../process-host/prewarm.js';
import { runProcessSubagent } from '../process-host/runner.js';
import {
  renderSubagentAttentionMessage,
  sendSubagentAttentionMessage,
} from '../render/attention-message.js';
import {
  renderSubagentCompletionMessage,
  sendSubagentCompletionMessage,
} from '../render/completion-message.js';
import {
  renderSubagentProblemMessage,
  SUBAGENT_PROBLEM_MESSAGE,
  sendSubagentProblemMessage,
} from '../render/problem-message.js';
import {
  renderSubagentQuestionMessage,
  sendSubagentQuestionMessage,
} from '../render/question-message.js';
import { sdkSubagentRunner } from '../runner.js';
import { SubagentsStatePublisher } from '../task-state-events.js';
import {
  preloadPiComponentsForSubagentRendering,
  registerSubagentExternalToolDefinition,
  withdrawSubagentExternalToolDefinitions,
} from '../thread-view.js';
import { triggerTaskBackgroundHandoff } from '../tools/background-handoff-state.js';
import {
  registerSubagentTools,
  triggerClaudeBackgroundHandoff,
} from '../tools.js';
import { registerToolsCommand } from '../tools-panel/command.js';
import {
  registerSubagentsPanelOpener,
  showSubagentsPanel,
} from '../ui/panel-overlay.js';
import { SubagentProviderLimitCache } from '../ui/provider-limit-cache.js';
import { createSubagentsWorkPanelProvider } from '../ui/work-panel-provider.js';
import { isStaleContextError, SubagentUsageEvents } from '../usage-events.js';

const HISTORY_PRUNE_INTERVAL_MS = 60 * 60 * 1000;
// Leave startup and the initial interaction clear of legacy-history maintenance.
const HISTORY_PRUNE_DELAY_MS = 30000;
const HISTORY_PRUNE_KEY = Symbol.for('pi.subagents.historyPruning.v1');
const shared = globalThis as typeof globalThis & {
  [HISTORY_PRUNE_KEY]?: {
    lastRunAt: number;
    pending: boolean;
    managers: Set<SubagentManager>;
    idleWaiters: Set<() => void>;
  };
};
// Child session loaders can evaluate separate copies of this module in one process.
shared[HISTORY_PRUNE_KEY] ??= {
  lastRunAt: -Infinity,
  pending: false,
  managers: new Set(),
  idleWaiters: new Set(),
};
const historyPruning = shared[HISTORY_PRUNE_KEY];
// /reload can retain the v1 object created before activity gating existed.
historyPruning.managers ??= new Set();
historyPruning.idleWaiters ??= new Set();

function waitForHistoryIdle(signal: AbortSignal): Promise<void> | undefined {
  if (signal.aborted || !hasActiveHistoryTasks()) return;
  return new Promise((resolve) => {
    const finish = () => {
      historyPruning.idleWaiters.delete(check);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const check = () => {
      if (!hasActiveHistoryTasks()) finish();
    };
    historyPruning.idleWaiters.add(check);
    signal.addEventListener('abort', finish, { once: true });
    if (signal.aborted) finish();
  });
}

function hasActiveHistoryTasks(): boolean {
  return [...historyPruning.managers].some((manager) =>
    manager
      .listTasks()
      .some(
        (task) =>
          task.status === 'queued' ||
          task.status === 'running' ||
          task.status === 'stopping',
      ),
  );
}

function notifyHistoryActivity(): void {
  for (const check of historyPruning.idleWaiters) check();
}

function currentSessionId(ctx: any): string | undefined {
  const direct = ctx?.sessionManager?.getSessionId?.() ?? ctx?.sessionId;
  if (typeof direct === 'string' && direct.length > 0) return direct;
  const file = ctx?.sessionManager?.getSessionFile?.();
  return typeof file === 'string' && file.length > 0 ? file : undefined;
}

export default function subagentsExtension(pi: any): void {
  // Opt-in (PI_LAG_DEBUG=1): detect stalls from load, not only after the first span.
  installEventLoopLagMonitor();
  // Capture is extension-owned, never gated by UI readiness or row subscriptions.
  const providerLimits = new SubagentProviderLimitCache();
  const definitions: ToolDefinitionLike[] = [];
  const toolDefinitionOwner = Symbol('subagentsExtension');
  let publication: ToolDefinitionHandle | undefined;
  const originalRegisterTool =
    typeof pi.registerTool === 'function'
      ? pi.registerTool.bind(pi)
      : undefined;
  if (originalRegisterTool) {
    pi.registerTool = (tool: any) => {
      registerSubagentExternalToolDefinition(
        tool?.name,
        tool,
        toolDefinitionOwner,
      );
      const result = originalRegisterTool(tool);
      definitions.push(tool);
      publication?.publish([tool]);
      return result;
    };
  }
  pi.registerMessageRenderer?.(
    'subagent-completion',
    renderSubagentCompletionMessage,
  );
  pi.registerMessageRenderer?.(
    'subagent-attention',
    renderSubagentAttentionMessage,
  );
  pi.registerMessageRenderer?.(
    'subagent-question',
    renderSubagentQuestionMessage,
  );
  pi.registerMessageRenderer?.(
    SUBAGENT_PROBLEM_MESSAGE,
    renderSubagentProblemMessage,
  );
  let activeSessionId: string | undefined;
  let unregisterLiveness: (() => void) | undefined;
  let rootRunActive = false;
  let notificationCtx: ExtensionContext | undefined;
  let cancelHistoryPruning: (() => Promise<void>) | undefined;
  // Pi steering cannot be selectively cancelled once queued, so hold entries
  // until the next turn boundary and recheck them there, like queued user input.
  const notificationOutbox = new Set<() => void>();
  const flushNotificationOutbox = () => {
    for (const send of notificationOutbox) {
      notificationOutbox.delete(send);
      try {
        send();
      } catch (error) {
        console.error(
          '[pi-subagents] Failed to deliver parent notification:',
          error,
        );
      }
    }
  };
  const deliverNotification = (send: () => void) => {
    // signal is live before our agent_start handler, unlike the event-owned flag.
    // Compaction/tree controllers are separate and do not appear in ctx.signal.
    if (rootRunActive || notificationCtx?.signal) notificationOutbox.add(send);
    else send();
  };
  type HandedOffWake = {
    fingerprint: string;
    phase: 'handed-off';
    wakeId: string;
    consuming: boolean;
  };
  // This map belongs to the active session; attempts own queued entries only.
  const problemWakes = new Map<
    string,
    | { fingerprint: string; phase: 'queued'; discard: () => void }
    | HandedOffWake
  >();
  const clearProblemWakes = () => {
    for (const wake of problemWakes.values())
      if (wake.phase === 'queued') wake.discard();
    problemWakes.clear();
  };
  let activeSessionOwner: AtelierSessionOwner | undefined;
  const usageEvents = pi.events
    ? new SubagentUsageEvents(
        pi.events,
        typeof pi.appendEntry === 'function'
          ? (customType, data) => pi.appendEntry(customType, data)
          : undefined,
        (parentSessionId, record) => {
          if (
            activeSessionOwner?.sessionId !== parentSessionId ||
            typeof pi.appendUsage !== 'function'
          )
            return false;
          pi.appendUsage(record);
          return true;
        },
      )
    : undefined;
  const prewarmOwner = Symbol('pi-subagents session');
  const refreshPrewarm = (cwd: string) => {
    void processHostPool.prepare(
      prewarmOwner,
      readSubagentsConfig(cwd).isolation === 'process' ? cwd : undefined,
    );
  };
  const manager: SubagentManager = new SubagentManager(
    {
      inline: sdkSubagentRunner,
      process: (input) => runProcessSubagent(input, prewarmOwner),
    },
    undefined,
    (task, cwd) => {
      const taskSessionId =
        typeof task?.session_id === 'string' && task.session_id.length > 0
          ? task.session_id
          : undefined;
      if (taskSessionId && taskSessionId !== activeSessionId) return;
      // Freeze this attempt's result and acknowledgment identity before continuation.
      const completion = summarizeTask(task);
      deliverNotification(() => {
        if (taskSessionId && taskSessionId !== activeSessionId) return;
        if (manager.isResultAcknowledged(completion)) return;
        try {
          sendSubagentCompletionMessage(pi, completion, cwd);
        } catch (error) {
          if (!isStaleContextError(error)) throw error;
        }
      });
    },
    undefined,
    new AtelierMetadataWriter({
      appendEntry: (customType, data) => {
        pi.appendEntry?.(customType, data);
      },
      getCurrentOwner: () => activeSessionOwner,
    }),
    (parentSessionId, taskId, message) =>
      usageEvents?.recordAssistantMessage(parentSessionId, taskId, message),
    (task, question) => {
      if (!task.session_id || task.session_id !== activeSessionId)
        throw new Error(
          'The originating parent Pi session is no longer active.',
        );
      const pending = summarizeTask(task);
      deliverNotification(() => {
        if (pending.session_id !== activeSessionId) return;
        if (!manager.isQuestionPending(pending.id, question.request_id)) return;
        try {
          sendSubagentQuestionMessage(pi, pending, question);
        } catch (error) {
          if (isStaleContextError(error))
            throw new Error(
              'Parent Pi session shutdown or replacement prevents question delivery.',
            );
          throw error;
        }
      });
    },
    (task, cwd, attempt, generation) => {
      const sessionId = task.session_id;
      const taskId = task.id;
      if (!sessionId || sessionId !== activeSessionId) return;
      deliverNotification(() => {
        if (
          sessionId !== activeSessionId ||
          !manager.isAttentionCurrent(taskId, attempt, generation)
        )
          return;
        const current = manager.getTask(taskId, cwd);
        if (!current || current.session_id !== sessionId) return;
        try {
          sendSubagentAttentionMessage(pi, summarizeTask(current));
        } catch (error) {
          if (!isStaleContextError(error)) throw error;
        }
      });
    },
    (taskId) => triggerTaskBackgroundHandoff(manager, taskId, 'attention'),
    (report, recordProgress) => {
      const { sessionId, taskId, message, runnerSignal } = report;
      const current = () => {
        if (sessionId !== activeSessionId || !report.isCurrent()) return false;
        try {
          return sessionId === currentSessionId(notificationCtx);
        } catch (error) {
          if (isStaleContextError(error)) return false;
          throw error;
        }
      };
      if (!current()) return;
      const fingerprint = createHash('sha256')
        .update(message, 'utf16le')
        .digest('hex');
      const pending = problemWakes.get(taskId);
      if (pending) {
        if (pending.fingerprint !== fingerprint) recordProgress();
        return;
      }
      const discard = () => {
        runnerSignal.removeEventListener('abort', discard);
        notificationOutbox.delete(handoff);
        if (problemWakes.get(taskId) === queued) problemWakes.delete(taskId);
      };
      const queued = { phase: 'queued', fingerprint, discard } as const;
      const handoff = () => {
        if (problemWakes.get(taskId) !== queued) return;
        discard();
        if (!current()) return;
        const wakeId = randomUUID();
        const sent: HandedOffWake = {
          phase: 'handed-off',
          fingerprint,
          wakeId,
          consuming: false,
        };
        problemWakes.set(taskId, sent);
        try {
          // The SDK's void sendMessage exposes synchronous failures only.
          // Without the matching message_start, never infer delivery or failure.
          sendSubagentProblemMessage(pi, taskId, wakeId, message);
        } catch (error) {
          if (problemWakes.get(taskId) === sent) problemWakes.delete(taskId);
          if (!isStaleContextError(error)) {
            console.error(
              '[pi-subagents] Failed to deliver parent problem notification:',
              error,
            );
          }
        }
      };
      problemWakes.set(taskId, queued);
      runnerSignal.addEventListener('abort', discard, { once: true });
      try {
        recordProgress();
        if (problemWakes.get(taskId) === queued) deliverNotification(handoff);
      } catch (error) {
        discard();
        throw error;
      }
    },
  );
  historyPruning.managers.add(manager);
  const releaseHistoryActivity = manager.onTaskUpdate(notifyHistoryActivity);
  const sessionModelProfile = new SessionModelProfile(
    typeof pi.appendEntry === 'function'
      ? (type, data) => pi.appendEntry(type, data)
      : undefined,
  );
  const setSessionModelProfile = (profile?: string) => {
    sessionModelProfile.set(profile);
    manager.setSessionModelProfile(sessionModelProfile.get());
  };
  registerSubagentTools(pi, manager, process.cwd());
  const taskStateEvents = pi.events
    ? new SubagentsStatePublisher(pi.events, manager)
    : undefined;

  let panelCtx: any;
  let unregisterWorkPanel: (() => void) | undefined;
  let releaseWorkPanel: (() => void) | undefined;
  let releaseWorkPanelLifecycle: (() => void) | undefined;
  let workPanelGeneration = 0;
  let activePanelCancelSelected: (() => void) | undefined;
  let activePanelRequestRender: (() => void) | undefined;

  const openPanel = async (
    ctx: any,
    selectedTaskId?: string,
  ): Promise<void> => {
    await preloadPiComponentsForSubagentRendering();
    await showSubagentsPanel({
      ctx,
      pi,
      manager,
      selectedTaskId,
      providerLimits,
      setActivePanelCancelSelected: (fn) => {
        activePanelCancelSelected = fn;
      },
      setActivePanelRequestRender: (fn) => {
        activePanelRequestRender = fn;
      },
    });
  };

  const clearWorkPanel = () => {
    workPanelGeneration += 1;
    unregisterWorkPanel?.();
    unregisterWorkPanel = undefined;
    releaseWorkPanel?.();
    releaseWorkPanel = undefined;
    releaseWorkPanelLifecycle?.();
    releaseWorkPanelLifecycle = undefined;
    panelCtx = undefined;
  };

  // turn_end carries final tool messages after every message_end interceptor.
  pi.on?.('turn_end', (event: any, ctx: ExtensionContext) => {
    if (currentSessionId(ctx) !== activeSessionId) return;
    manager.confirmResultAcknowledgments(event.toolResults ?? []);
    // Steer after this turn's tool results, before the next LLM call. Failed or
    // aborted turns keep holding until the run settles.
    if (event.outcome === 'aborted' || event.outcome === 'error') return;
    flushNotificationOutbox();
  });

  pi.on?.('agent_start', (_event: unknown, ctx: ExtensionContext) => {
    if (currentSessionId(ctx) !== activeSessionId) return;
    rootRunActive = true;
    // Re-read isolation at the next turn after a config edit.
    if (notificationCtx) refreshPrewarm(ctx?.cwd ?? process.cwd());
  });

  pi.on?.(
    'message_start',
    ({ message }: MessageStartEvent, ctx: ExtensionContext) => {
      if (currentSessionId(ctx) !== activeSessionId) return;
      // Unlike agent_start, this identifies the actual custom message, including
      // when Pi admits a queued message in a run started by a different message.
      if (
        message.role !== 'custom' ||
        message.customType !== SUBAGENT_PROBLEM_MESSAGE
      )
        return;
      const details = message.details as
        | { task_id?: string; wake_id?: string }
        | undefined;
      if (!details?.task_id) return;
      const wake = problemWakes.get(details.task_id);
      if (wake?.phase === 'handed-off' && wake.wakeId === details.wake_id)
        wake.consuming = true;
    },
  );

  pi.on?.('agent_settled', (_event: unknown, ctx: ExtensionContext) => {
    if (currentSessionId(ctx) !== activeSessionId) return;
    manager.clearResultAcknowledgmentCandidates();
    for (const [taskId, wake] of problemWakes)
      if (wake.phase === 'handed-off' && wake.consuming)
        problemWakes.delete(taskId);
    flushNotificationOutbox();
    rootRunActive = false;
  });

  pi.on?.('session_start', async (event: any, ctx: any) => {
    if (notificationCtx !== ctx) void cancelHistoryPruning?.();
    clearProblemWakes();
    notificationOutbox.clear();
    rootRunActive = false;
    notificationCtx = ctx;
    manager.resetResultAcknowledgments();
    sessionModelProfile.restore(
      ctx?.sessionManager?.getBranch?.() ??
        ctx?.sessionManager?.getEntries?.() ??
        [],
    );
    manager.setSessionModelProfile(sessionModelProfile.get());
    checkToolsOwnership(ctx);
    if (ctx.hasUI && !publication)
      publication = publishToolDefinitions(definitions);
    void preloadPiComponentsForSubagentRendering();
    clearWorkPanel();
    const sessionId = currentSessionId(ctx);
    unregisterLiveness?.();
    unregisterLiveness = undefined;
    if (typeof sessionId === 'string' && sessionId.trim().length > 0) {
      const cwd = ctx.cwd;
      try {
        unregisterLiveness = registerSessionLivenessProvider({
          name: 'thoth-agents/pi-subagents',
          sessionId,
          sessionFile: ctx.sessionManager?.getSessionFile?.(),
          isActive: () =>
            manager
              .listActiveSessionTasks(cwd, sessionId)
              .some(
                (task) =>
                  (task.effective_mode ?? task.mode) === 'background' &&
                  (task.status === 'queued' ||
                    task.status === 'running' ||
                    task.status === 'stopping'),
              ),
        });
      } catch (error) {
        console.error(
          '[pi-subagents] Failed to register session liveness provider:',
          error,
        );
      }
    }
    activeSessionId = sessionId;
    activeSessionOwner = captureAtelierSessionOwner(ctx);
    usageEvents?.startSession(
      activeSessionId,
      ctx?.sessionManager?.getEntries?.() ??
        ctx?.sessionManager?.getBranch?.() ??
        [],
    );
    const cwd = ctx?.cwd ?? process.cwd();
    refreshPrewarm(cwd);
    manager.reconcileOrphanedTasks(cwd);
    taskStateEvents?.startSession(cwd, sessionId);
    const store = new ModelProfileStore({ cwd, agentDir: ctx?.agentDir });
    for (const warning of [
      ...subagentSourceWarnings(cwd),
      ...store.resolve(sessionModelProfile.get()).warnings,
    ])
      ctx?.ui?.notify?.(warning, 'warning');
    // Full history matters: a branch reset can hide existing messages.
    const history = ctx?.sessionManager?.getEntries?.();
    const isNew =
      event?.reason === 'new' ||
      (event?.reason === 'startup' &&
        Array.isArray(history) &&
        !history.some((entry: any) => entry.type === 'message'));
    if (isNew) {
      const outcome = await applyProfileOrchestrator(
        pi,
        ctx,
        store.resolve().profile,
      );
      if (outcome.status === 'unavailable' || outcome.status === 'clamped')
        ctx?.ui?.notify?.(outcome.message, 'warning');
    }
    panelCtx = ctx;
    registerSubagentsPanelOpener((taskId?: string) =>
      openPanel(panelCtx ?? ctx, taskId),
    );
    if (ctx.hasUI && ctx.mode === 'tui') {
      releaseWorkPanelLifecycle = bindWorkPanelLifecycle(pi, ctx);
      const generation = workPanelGeneration;
      unregisterWorkPanel = registerWorkPanelProvider(
        ctx,
        createSubagentsWorkPanelProvider({
          listTasks: () => manager.listActiveSessionTasks(cwd, sessionId),
          listCompletionRankedSessionTasks: () =>
            manager.listWorkPanelSessionTasks(cwd, sessionId),
          persistedCounts: manager.snapshotSessionTaskCounts(cwd, sessionId),
          providerLimits,
          onTaskUpdate: (notify) => manager.onTaskUpdate(notify),
          cancel: (id, reason) => manager.cancel(id, reason),
          open: (id, liveCtx) => openPanel(liveCtx, id),
          openHistory: (liveCtx) => openPanel(liveCtx),
          theme: () => ctx.ui.theme,
        }),
      );
      const release = await ensureWorkPanel(ctx);
      // A replacement or shutdown may finish while the host loads its optional peers.
      if (generation !== workPanelGeneration) release();
      else releaseWorkPanel = release;
    }
    if (
      !historyPruning.pending &&
      Date.now() - historyPruning.lastRunAt >= HISTORY_PRUNE_INTERVAL_MS
    ) {
      historyPruning.pending = true;
      const controller = new AbortController();
      const previousLastRunAt = historyPruning.lastRunAt;
      let started = false;
      let aborted = false;
      let resolveDone = () => {};
      const done = new Promise<void>((resolve) => {
        resolveDone = resolve;
      });
      const finish = () => {
        if (aborted || controller.signal.aborted)
          historyPruning.lastRunAt = previousLastRunAt;
        historyPruning.pending = false;
        cancelHistoryPruning = undefined;
        resolveDone();
      };
      // No DB work or config reads on the startup path, and no recurring timer.
      const timer = setTimeout(async () => {
        started = true;
        try {
          if (controller.signal.aborted || notificationCtx !== ctx) return;
          const days =
            readSubagentsConfig(cwd).history_detail_retention_days ??
            DEFAULT_HISTORY_DETAIL_RETENTION_DAYS;
          if (days === 0) return;
          historyPruning.lastRunAt = Date.now();
          const history = new SubagentHistoryStore();
          try {
            const result = await history.pruneExecutionDetail({
              olderThanMs: Date.now() - days * 86400000,
              waitUntilIdle: waitForHistoryIdle,
              signal: controller.signal,
            });
            aborted = result.aborted === true;
          } finally {
            history.close();
          }
        } catch (error) {
          console.error(
            '[pi-subagents] Failed to prune history execution detail:',
            error,
          );
        } finally {
          finish();
        }
      }, HISTORY_PRUNE_DELAY_MS);
      timer.unref();
      cancelHistoryPruning = () => {
        controller.abort();
        if (!started) {
          clearTimeout(timer);
          finish();
        }
        return done;
      };
    }
  });

  if (usageEvents && typeof pi.appendEntry === 'function')
    pi.on?.('agent_end', () => usageEvents.flush());

  pi.on?.('session_shutdown', async () => {
    unregisterLiveness?.();
    unregisterLiveness = undefined;
    const canceledHistoryPruning = cancelHistoryPruning?.();
    const prewarmDisposed = processHostPool.dispose(prewarmOwner);
    clearProblemWakes();
    notificationOutbox.clear();
    rootRunActive = false;
    notificationCtx = undefined;
    manager.resetResultAcknowledgments();
    publication?.withdraw();
    publication = undefined;
    withdrawSubagentExternalToolDefinitions(toolDefinitionOwner);
    definitions.length = 0;
    activeSessionId = undefined;
    activeSessionOwner = undefined;
    registerSubagentsPanelOpener(undefined);
    clearWorkPanel();
    taskStateEvents?.dispose();
    try {
      // Pi emits session_shutdown for replacement and quit. Wait for runner
      // settlement (including job/supervisor cleanup) before releasing history.
      await manager.close();
    } catch (error) {
      console.error(
        '[pi-subagents] Failed to close subagent history during session shutdown:',
        error,
      );
    } finally {
      await Promise.all([canceledHistoryPruning, prewarmDisposed]);
      releaseHistoryActivity();
      historyPruning.managers.delete(manager);
      notifyHistoryActivity();
      // Keep capture installed through the final child report during shutdown.
      providerLimits.dispose();
      usageEvents?.dispose();
    }
  });

  if (taskStateEvents) {
    for (const event of ['session_tree', 'session_compact'])
      pi.on?.(event, (_event: unknown, ctx: ExtensionContext) => {
        taskStateEvents.startSession(
          ctx?.cwd ?? process.cwd(),
          currentSessionId(ctx),
        );
      });
  }

  const historyPanelShortcut =
    readSubagentsConfig(process.cwd()).history_panel_shortcut ?? 'ctrl+,';
  pi.registerShortcut?.(historyPanelShortcut, {
    description: 'Show subagent history panel',
    handler: (ctx: any) => openPanel(ctx),
  });

  const detailCancelShortcut =
    readSubagentsConfig(process.cwd()).detail_cancel_shortcut ?? 'x';
  if (detailCancelShortcut.startsWith('ctrl+')) {
    pi.registerShortcut?.(detailCancelShortcut, {
      description:
        'Cancel selected running subagent from the active subagents detail panel',
      handler: async () => {
        activePanelCancelSelected?.();
        activePanelRequestRender?.();
      },
    });
  }

  const backgroundHandoffShortcut =
    readSubagentsConfig(process.cwd()).background_handoff_shortcut ?? 'ctrl+h';
  pi.registerShortcut?.(backgroundHandoffShortcut, {
    description: 'Send running subagent task to background',
    handler: async () => {
      triggerClaudeBackgroundHandoff();
    },
  });

  pi.registerCommand?.('subagents', {
    description: 'Show subagent history panel',
    handler: (_args: string, ctx: any) => openPanel({ ...ctx, pi }),
  });

  pi.registerCommand?.('subagents-history-compact', {
    description: 'Prune expired execution detail and compact subagent history',
    handler: async (_args: string, ctx: any) => {
      ctx?.ui?.notify?.(
        'Compacting subagent history. VACUUM can need up to twice the database size in free disk space.',
        'warning',
      );
      try {
        const days =
          readSubagentsConfig(ctx?.cwd ?? process.cwd())
            .history_detail_retention_days ??
          DEFAULT_HISTORY_DETAIL_RETENTION_DAYS;
        const result = await SubagentHistoryStore.compactHistory({
          olderThanMs: days === 0 ? undefined : Date.now() - days * 86400000,
        });
        ctx?.ui?.notify?.(
          `History compacted (database + WAL): ${result.beforeBytes.toLocaleString('en-US')} bytes → ${result.afterBytes.toLocaleString('en-US')} bytes.`,
          'info',
        );
      } catch (error) {
        ctx?.ui?.notify?.(
          error instanceof Error ? error.message : String(error),
          'error',
        );
      }
    },
  });

  pi.registerCommand?.('subagents-model', {
    description: 'Configure subagent model profiles',
    handler: async (_args: string, ctx: any) =>
      // Preserve native context getters instead of freezing them with a spread.
      runSubagentModelsCommand(
        Object.assign(Object.create(ctx), {
          pi,
          getSessionModel: () => ctx.model,
          getSessionThinkingLevel: () => pi.getThinkingLevel(),
          getSessionModelProfile: () => sessionModelProfile.get(),
          setSessionModelProfile,
          applyEffectiveProfileOrchestrator: () => {
            const store = new ModelProfileStore({
              cwd: ctx.cwd ?? process.cwd(),
              agentDir: ctx.agentDir,
            });
            return applyProfileOrchestrator(
              pi,
              ctx,
              store.resolve(sessionModelProfile.get()).profile,
            );
          },
        }),
      ),
  });
  const checkToolsOwnership = registerToolsCommand(pi);
}
