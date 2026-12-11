import path from 'node:path';
import {
  type ProviderLimitEntry,
  reportProviderLimit,
} from '@thoth-agents/pi-core';
import { consumeInteractionResponse } from '../interaction-channel.js';
import { resolveEffectiveSubagentProfile } from '../profile-resolver.js';
import { getInteractionSessionRegistry } from '../runner/interaction-session-registry.js';
import { readToolNames, sdkSubagentRunner } from '../runner/sdk-runner.js';
import { hasToolGlob } from '../tool-patterns.js';
import type { SubagentRunner } from '../types.js';
import { ProcessHostBuildMismatch } from './build-identity.js';
import { launchProcessHost, type ProcessHost } from './client.js';
import {
  PROCESS_HOST_READY_TIMEOUT_MS,
  processHostEnvironment,
  processHostPool,
} from './prewarm.js';
import type { RunInput, RunResult } from './protocol.js';

const ABORT_GRACE_MS = 1_000;

// The manager publishes an interaction answer before retrying with the same
// task signal. Copy only that answer, never the parent's global registry.
const interactionRequests = new WeakMap<
  AbortSignal,
  { requestId: string; taskId?: string }
>();

function startInput(input: Parameters<SubagentRunner>[0]): RunInput {
  const {
    definition,
    task,
    taskId,
    context,
    cwd,
    ctx,
    config,
    nested_session_path,
    continuation,
  } = input;
  const parentCwd = ctx?.sessionManager?.getCwd?.() ?? ctx?.cwd;
  let parentProjectTrusted: boolean | undefined;
  try {
    const live =
      ctx?.isProjectTrusted?.() ?? ctx?.settingsManager?.isProjectTrusted?.();
    if (typeof live === 'boolean') parentProjectTrusted = live;
  } catch {
    // Match the inline trust decision's fail-closed treatment of live API errors.
    parentProjectTrusted = false;
  }
  const effectiveProfile =
    input.effectiveProfile ??
    resolveEffectiveSubagentProfile({
      agentName: definition.name,
      definition,
      config,
      ctx: { ...ctx, cwd },
    });
  const ref = effectiveProfile.model.value;
  const model =
    ref &&
    ((effectiveProfile.model.source === 'orchestrator'
      ? ctx?.model
      : undefined) ??
      ctx?.modelRuntime?.getModel?.(ref.provider, ref.id) ??
      ctx?.modelRegistry?.find?.(ref.provider, ref.id));
  const needsToolNames = [
    ...(definition.tools.length ? definition.tools : config.default_tools),
    ...(definition.toolOverlay?.add ?? []),
  ].some(hasToolGlob);
  const interaction = interactionRequests.get(input.signal);
  interactionRequests.delete(input.signal);
  return {
    definition,
    task,
    taskId,
    context,
    config,
    continuation,
    cwd: path.resolve(cwd),
    nested_session_path:
      nested_session_path && path.resolve(nested_session_path),
    parentPiSessionId:
      input.parentPiSessionId ?? ctx?.sessionManager?.getSessionId?.(),
    parentCwd:
      typeof parentCwd === 'string' ? path.resolve(parentCwd) : undefined,
    parentProjectTrusted,
    parentGlobalSettings: ctx?.settingsManager?.getGlobalSettings?.(),
    registeredToolNames: needsToolNames
      ? readToolNames(ctx, ['getAllTools'])
      : undefined,
    effectiveProfile,
    virtualModel: model?.api === 'pi-virtual',
    hasOrchestratorChannel: Boolean(input.orchestratorChannel),
    interactionResponse:
      interaction && interaction.taskId === taskId
        ? consumeInteractionResponse(interaction.requestId)
        : undefined,
    timeBudget: input.timeBudget,
  };
}

function relayProviderLimit(entry: ProviderLimitEntry, input: RunInput) {
  const registry = getInteractionSessionRegistry();
  const previous = registry.get(entry.sessionId);
  registry.set(entry.sessionId, {
    origin: 'subagent',
    requester: { taskId: input.taskId, subagentName: input.definition.name },
    parent: input.parentPiSessionId
      ? { piSessionId: input.parentPiSessionId }
      : undefined,
  });
  try {
    // The UI cache observes synchronously and captures the child association.
    reportProviderLimit(entry);
  } finally {
    if (previous === undefined) registry.delete(entry.sessionId);
    else registry.set(entry.sessionId, previous);
  }
}

type RunnerInput = Parameters<SubagentRunner>[0];

async function closeHost(
  host: ProcessHost,
  input: RunnerInput,
  settled = false,
) {
  function cleanupDiagnostic(message: string) {
    input.onActivity?.({ message, diagnostic: true, cleanupDiagnostic: true });
  }
  const cleanup = await host.close().catch((error) => {
    cleanupDiagnostic(
      `Process host cleanup could not be confirmed: ${String(error)}`,
    );
    if (settled) throw error;
  });
  if (cleanup && (cleanup.unverifiedCount || cleanup.errors.length)) {
    const candidates = cleanup.unverifiedCount
      ? `${cleanup.unverifiedCount} unverified process candidates (PIDs: ${cleanup.unverified.join(', ')}${cleanup.unverifiedCount > cleanup.unverified.length ? ', ...' : ''}).`
      : '';
    cleanupDiagnostic(
      `Process host cleanup: ${[candidates, ...cleanup.errors].filter(Boolean).join(' ')}`,
    );
  }
}

async function launchReadyHost(
  cwd: string,
  env: NodeJS.ProcessEnv,
  input: RunnerInput,
): Promise<ProcessHost> {
  let host: ProcessHost | undefined;
  let abandoned = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const { signal } = input;
  let abort: (() => void) | undefined;
  try {
    return await Promise.race([
      launchProcessHost(cwd, { env }).then(async (candidate) => {
        if (abandoned) {
          // The transport may acknowledge launch after we have moved on.
          await closeHost(candidate, input);
          return candidate;
        }
        host = candidate;
        await host.ready;
        if (!host.available) throw new Error('Host exited before start');
        return host;
      }),
      new Promise<never>((_, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) abort();
        timer = setTimeout(() => {
          const phase = host ? 'ready' : 'launch';
          reject(
            new Error(
              `${phase} timed out after ${PROCESS_HOST_READY_TIMEOUT_MS} ms`,
            ),
          );
        }, PROCESS_HOST_READY_TIMEOUT_MS);
      }),
    ]);
  } catch (error) {
    abandoned = true;
    if (host) await closeHost(host, input);
    throw error;
  } finally {
    if (abort) signal.removeEventListener('abort', abort);
    clearTimeout(timer);
  }
}

function startupFailureReason(error: unknown): string {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  const message = error instanceof Error ? error.message : String(error);
  return typeof code === 'string' && !message.includes(code)
    ? `${code}: ${message}`
    : message;
}

export const processSubagentRunner: SubagentRunner = runProcessSubagent;

export async function runProcessSubagent(
  input: Parameters<SubagentRunner>[0],
  owner?: symbol,
): Promise<RunResult> {
  const { signal, orchestratorChannel } = input;
  signal.throwIfAborted();
  const cwd = path.resolve(input.cwd);
  const env = processHostEnvironment();
  let host: ProcessHost;
  try {
    const mismatch = owner && processHostPool.getBuildMismatch(owner);
    if (mismatch) throw await mismatch;
    const warm = owner ? processHostPool.take(owner, cwd, env) : undefined;
    host = warm ?? (await launchReadyHost(cwd, env, input));
  } catch (error) {
    if (owner && error instanceof ProcessHostBuildMismatch)
      await processHostPool.rejectBuild(owner, error);
    signal.throwIfAborted();
    interactionRequests.delete(signal);
    input.onActivity?.({
      message: `Process host startup failed; running inline: ${startupFailureReason(error)}`,
      diagnostic: true,
      processHostStartupDiagnostic: true,
    });
    return sdkSubagentRunner(input);
  }
  let abortTimer: ReturnType<typeof setTimeout> | undefined;
  let hasBridge = false;
  let promptDeadlineAt: number | undefined;
  const abort = () => {
    void host.abort().catch(() => {});
    // Acknowledging the abort is not settlement: the host may still be
    // blocked in a tool or in session teardown. Bound the wait for both.
    abortTimer = setTimeout(
      () => void host.close().catch(() => {}),
      ABORT_GRACE_MS,
    );
  };

  host.events.on('activity', (activity) => input.onActivity?.(activity));
  host.events.on('bridge', (bridge) => {
    if (bridge) {
      hasBridge = true;
      input.registerLiveBridge?.(
        { ...bridge, steer: host.steer },
        promptDeadlineAt,
      );
    } else if (hasBridge) {
      hasBridge = false;
      input.clearLiveBridge?.();
    }
  });
  host.events.on('queue-consumed', () => input.onQueuedMessageStart?.());
  host.events.on('notify', (message, kind) => {
    if (kind === 'problem') orchestratorChannel?.reportProgress(message, kind);
    else orchestratorChannel?.reportProgress(message);
  });
  let settled = false;
  try {
    // A warm lease starts in the same turn as the availability check. This
    // block is outside startup fallback: an attempt must never run twice.
    // Building the payload consumes an interaction answer, so defer it until
    // the host is ready. On inline fallback the answer stays in the parent.
    signal.throwIfAborted();
    const payload = startInput(input);
    // The host only knows the budget sent in this frame, which may become
    // stale while its session starts. Reconcile it when the bridge arrives.
    promptDeadlineAt = payload.timeBudget?.deadlineAt;
    host.events.on('provider-limit', (entry) =>
      relayProviderLimit(entry, payload),
    );
    signal.throwIfAborted();
    signal.addEventListener('abort', abort, { once: true });
    const result = await host.run(payload, {
      ask:
        orchestratorChannel &&
        ((message, questionSignal) =>
          orchestratorChannel.askQuestion(
            message,
            AbortSignal.any([signal, questionSignal]),
          )),
      onPendingChange:
        orchestratorChannel &&
        ((listener) => orchestratorChannel.onPendingChange(listener)),
      closeQuestions:
        orchestratorChannel && ((reason) => orchestratorChannel.close(reason)),
    });
    if (result.interaction_request)
      interactionRequests.set(signal, {
        requestId: result.interaction_request.requestId,
        taskId: payload.taskId,
      });
    settled = true;
    return result;
  } catch (error) {
    // A hard stop closes IPC without a runner reply; cancellation is not a
    // host failure or a signal to try another model.
    if (signal.aborted) throw new Error('Subagent was aborted');
    throw error;
  } finally {
    signal.removeEventListener('abort', abort);
    if (abortTimer) clearTimeout(abortTimer);
    try {
      if (hasBridge) input.clearLiveBridge?.();
    } finally {
      // Do not mask a classified provider failure (the manager may fall back).
      await closeHost(host, input, settled);
    }
  }
}
