import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import type { SubagentOrchestratorChannel } from '../types.js';

const parameters = Type.Object(
  {
    message: Type.String({ minLength: 1 }),
  },
  { additionalProperties: false },
);

export function createAskOrchestratorTool(
  channel: SubagentOrchestratorChannel | undefined,
): ToolDefinition<typeof parameters> {
  return {
    name: 'ask_orchestrator',
    executionMode: 'sequential',
    exposure: 'model-only',
    label: 'Ask Orchestrator',
    description:
      'Ask the owning orchestrator a blocking alignment question. Returns the orchestrator reply. This is not a human question or delegation tool.',
    parameters,
    async execute(_id, params, signal) {
      if (!channel)
        throw new Error('ask_orchestrator has no owning task channel.');
      if (signal?.aborted) throw new Error('ask_orchestrator call cancelled.');
      const reply = await channel.askQuestion(params.message, signal);
      return { content: [{ type: 'text', text: reply }], details: {} };
    },
  };
}

const notifyParameters = Type.Object(
  {
    ...parameters.properties,
    kind: Type.Optional(Type.Enum(['progress', 'problem'])),
  },
  { additionalProperties: false },
);

export function createNotifyOrchestratorTool(
  channel: SubagentOrchestratorChannel | undefined,
): ToolDefinition<typeof notifyParameters> {
  return {
    name: 'notify_orchestrator',
    executionMode: 'sequential',
    exposure: 'model-only',
    label: 'Notify Orchestrator',
    description:
      'Nonblocking. Progress (default) is passive; problem wakes root (missing file, broken credential, silent tool failure, task/env blocker).',
    parameters: notifyParameters,
    async execute(_id, params, signal) {
      if (!channel)
        throw new Error('notify_orchestrator has no owning task channel.');
      if (signal?.aborted)
        throw new Error('notify_orchestrator call cancelled.');
      const problem = params.kind === 'problem';
      if (problem) channel.reportProgress(params.message, 'problem');
      else channel.reportProgress(params.message);
      return {
        content: [
          {
            type: 'text',
            text: problem ? 'Problem report submitted.' : 'Progress recorded.',
          },
        ],
        details: {},
      };
    },
  };
}
