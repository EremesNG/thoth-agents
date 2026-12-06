import path from 'node:path';
import {
  type ProviderLimitEntry,
  reportProviderLimit,
} from '@thoth-agents/pi-core';
import { consumeInteractionResponse } from '../interaction-channel.js';
import { resolveEffectiveSubagentProfile } from '../profile-resolver.js';
import { getInteractionSessionRegistry } from '../runner/interaction-session-registry.js';
import { readToolNames } from '../runner/sdk-runner.js';
import { hasToolGlob } from '../tool-patterns.js';
import type { SubagentRunner } from '../types.js';
import { launchProcessHost } from './client.js';
import { processHostEnvironment, processHostPool } from './prewarm.js';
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

export const processSubagentRunner: SubagentRunner = runProcessSubagent;

export async function runProcessSubagent(
  input: Parameters<SubagentRunner>[0],
  owner?: symbol,
): Promise<RunResult> {
  const { signal, orchestratorChannel } = input;
  signal.throwIfAborted();
  const payload = startInput(input);
  const env = processHostEnvironment();
  const warm = owner && processHostPool.take(owner, payload.cwd, env);
  const host = warm ?? (await launchProcessHost(payload.cwd, { env }));
  let abortTimer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let hasBridge = false;
  const abort = () => {
    if (!running) {
      void host.close().catch(() => {});
      return;
    }
    void host.abort().catch(() => {});
    // Acknowledging the abort is not settlement: the host may still be
    // blocked in a tool or in session teardown. Bound the wait for both.
    abortTimer = setTimeout(
      () => void host.close().catch(() => {}),
      ABORT_GRACE_MS,
    );
  };
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) abort();

  host.events.on('activity', (activity) => input.onActivity?.(activity));
  host.events.on('provider-limit', (entry) =>
    relayProviderLimit(entry, payload),
  );
  host.events.on('bridge', (bridge) => {
    if (bridge) {
      hasBridge = true;
      input.registerLiveBridge?.({ ...bridge, steer: host.steer });
    } else if (hasBridge) {
      hasBridge = false;
      input.clearLiveBridge?.();
    }
  });
  host.events.on('queue-consumed', () => input.onQueuedMessageStart?.());
  host.events.on('notify', (message) =>
    orchestratorChannel?.reportProgress(message),
  );
  function cleanupDiagnostic(message: string) {
    input.onActivity?.({ message, diagnostic: true, cleanupDiagnostic: true });
  }
  let settled = false;
  try {
    // A warm lease is ready already. Send its start in the same turn as the
    // availability check; an attempt must not retry after start was sent.
    if (!warm) await host.ready;
    signal.throwIfAborted();
    running = true;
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
  }
}
