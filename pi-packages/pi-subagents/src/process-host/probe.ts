// Offline fixture support for scripts/process-host-bench.ts.
import type { AgentSession } from '@earendil-works/pi-coding-agent';
import { loadPiSdkModule } from '../runner/pi-sdk-module.js';
import { createSession } from '../runner/sdk-runner.js';
import { teardownSubagentSession } from '../runner/session-teardown.js';
import { SubagentRuntimeMetricsTracker } from '../runner/snapshot-builder.js';
import type { SubagentOrchestratorChannel } from '../types.js';
import { busyTool, fixtureProvider, fixtureProviderId } from './fixture.js';
import type { HostEvent, HostResult, StartInput } from './protocol.js';

export async function runProbe(
  input: StartInput,
  channel: SubagentOrchestratorChannel,
  signal: AbortSignal,
  emit: (event: HostEvent) => void,
  onSession: (session: AgentSession | undefined) => void,
  waitForCapacity: () => Promise<void> | undefined,
): Promise<HostResult> {
  const sdk = await loadPiSdkModule();
  let session: AgentSession | undefined;
  const runtime = await sdk.ModelRuntime.create({ allowModelNetwork: false });
  if (input.model.provider === fixtureProviderId) {
    runtime.registerProvider(fixtureProviderId, fixtureProvider(input.tools));
    await runtime.refresh({ allowNetwork: false });
  }
  const registeredModel = () =>
    runtime.getModel(input.model.provider, input.model.id);
  let unsubscribe: (() => void) | undefined;
  let unsubscribeFlow: (() => void) | undefined;
  try {
    const { session: child } = await createSession(
      registeredModel(),
      input.cwd,
      input.tools,
      input.effort,
      { session_resources: 'lean', lean_skills: false },
      {
        cwd: input.cwd,
        isProjectTrusted: () => false,
        modelRuntime: runtime,
        settingsManager: sdk.SettingsManager.inMemory({
          retry: { enabled: false },
        }),
      },
      input.agent.instructions,
      undefined,
      (activity) => {
        if (activity.diagnostic && activity.message)
          emit({ kind: 'diagnostic', message: activity.message });
      },
      channel,
      undefined,
      undefined,
      {
        extensionPaths: input.extensions,
        customTools: input.busyMs === undefined ? [] : [busyTool(input.busyMs)],
      },
    );
    session = child;
    onSession(session);
    if (!session) throw new Error('Pi SDK did not create a session');
    signal.throwIfAborted();
    // The extension loader has now bound and registered child-local providers.
    await runtime.refresh({ allowNetwork: false });
    const model = registeredModel();
    if (!model)
      throw new Error(
        `Model ${input.model.provider}/${input.model.id} not found in child; registered extension providers: ${runtime.getRegisteredProviderIds().join(', ') || '(none)'}`,
      );
    if (
      session.model?.provider !== model.provider ||
      session.model?.id !== model.id
    )
      await session.setModel(model);
    if (input.effort) session.setThinkingLevel(input.effort);
    signal.throwIfAborted();
    const active = session;
    const metrics = new SubagentRuntimeMetricsTracker(active);
    unsubscribe = active.subscribe((event) => {
      const snapshot = metrics.observe(event, active);
      switch (event.type) {
        case 'message_start':
          if (event.message.role === 'assistant')
            emit({ kind: 'assistant-start' });
          break;
        case 'message_update':
          if (event.assistantMessageEvent.type === 'text_delta')
            emit({ kind: 'text', delta: event.assistantMessageEvent.delta });
          break;
        case 'tool_execution_start':
        case 'tool_execution_end':
          emit({
            kind: 'tool',
            phase: event.type === 'tool_execution_start' ? 'start' : 'end',
            name: event.toolName,
            toolCallId: event.toolCallId,
            ...(event.type === 'tool_execution_end'
              ? { isError: event.isError }
              : {}),
          });
          break;
        case 'turn_end':
          emit({ kind: 'metrics', ...snapshot });
          break;
        case 'agent_settled':
          emit({ kind: 'settled' });
          break;
      }
    });
    unsubscribeFlow = active.agent.subscribe(waitForCapacity);
    emit({ kind: 'session', model: input.model });
    await active.prompt(input.prompt);
    signal.throwIfAborted();
    const assistant = active.messages
      .filter((message) => message.role === 'assistant')
      .at(-1);
    if (
      assistant?.stopReason === 'error' ||
      assistant?.stopReason === 'aborted'
    )
      throw new Error(assistant.errorMessage ?? assistant.stopReason);
    metrics.refresh(active);
    return {
      text:
        assistant?.content
          .filter((part) => part.type === 'text')
          .map((part) => part.text)
          .join('') ?? '',
      ...metrics.snapshot(),
    };
  } finally {
    unsubscribeFlow?.();
    unsubscribe?.();
    channel.close('Child session closed');
    try {
      await teardownSubagentSession(session);
    } finally {
      onSession(undefined);
    }
  }
}
