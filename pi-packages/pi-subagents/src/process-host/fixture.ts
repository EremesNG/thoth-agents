import {
  type AssistantMessage,
  createAssistantMessageEventStream,
} from '@earendil-works/pi-ai';
import type {
  ProviderConfig,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';

export const fixtureProviderId = 'process-spike';
const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

export function fixtureProvider(
  tools: string[],
  busyCalls = 1,
): ProviderConfig {
  return {
    api: 'openai-completions',
    apiKey: 'offline-fixture',
    baseUrl: 'https://fixture.invalid',
    models: [
      {
        id: 'fixture',
        name: 'Process spike fixture',
        reasoning: false,
        input: ['text'],
        cost,
        contextWindow: 4096,
        maxTokens: 1024,
      },
    ],
    streamSimple(model, context, options) {
      const stream = createAssistantMessageEventStream();
      const message: AssistantMessage = {
        role: 'assistant',
        content: [],
        api: model.api,
        provider: model.provider,
        model: model.id,
        timestamp: Date.now(),
        stopReason: 'stop',
        usage: {
          input: 1,
          output: 1,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 2,
          cost: { ...cost, total: 0 },
        },
      };
      stream.push({ type: 'start', partial: message });
      const results = context.messages.filter(
        (entry) => entry.role === 'toolResult',
      );
      const prior = results.at(-1);
      const userText = context.messages
        .filter((entry) => entry.role === 'user')
        .map((entry) =>
          typeof entry.content === 'string'
            ? entry.content
            : entry.content
                .map((part) => (part.type === 'text' ? part.text : ''))
                .join(''),
        );
      if (!prior && userText.includes('wait-for-abort')) {
        const abort = () => {
          message.stopReason = 'aborted';
          message.errorMessage = 'Fixture aborted';
          stream.push({ type: 'error', reason: 'aborted', error: message });
          stream.end(message);
        };
        if (options?.signal?.aborted) abort();
        else options?.signal?.addEventListener('abort', abort, { once: true });
        return stream;
      }
      const tool =
        results.length < busyCalls && tools.includes('spike_busy')
          ? 'spike_busy'
          : !prior && tools.includes('fetch_content')
            ? 'fetch_content'
            : prior?.toolName !== 'ask_orchestrator' &&
                tools.includes('ask_orchestrator')
              ? 'ask_orchestrator'
              : undefined;
      if (tool) {
        message.stopReason = 'toolUse';
        const args: Extract<
          AssistantMessage['content'][number],
          { type: 'toolCall' }
        >['arguments'] = {};
        if (tool === 'spike_busy' && busyCalls > 1) args.index = results.length;
        if (tool === 'ask_orchestrator') args.message = 'fixture question';
        if (tool === 'fetch_content') {
          args.url =
            'https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/iframe';
          args.mode = 'readable';
        }
        message.content = [
          {
            type: 'toolCall',
            id: `call-${tool}${busyCalls > 1 ? `-${results.length}` : ''}`,
            name: tool,
            arguments: args,
          },
        ];
      } else {
        const answer =
          prior?.content.find((part) => part.type === 'text')?.text ?? 'OK';
        const text =
          prior?.toolName === 'fetch_content' && !prior.isError
            ? `Readable result (${answer.length} chars)`
            : userText.includes('steered')
              ? `${answer} (steered)`
              : answer;
        message.content = [{ type: 'text', text }];
        stream.push({
          type: 'text_delta',
          contentIndex: 0,
          delta: text,
          partial: message,
        });
      }
      stream.push({ type: 'done', reason: tool ? 'toolUse' : 'stop', message });
      stream.end(message);
      return stream;
    },
  };
}

export function busyTool(ms: number): ToolDefinition {
  return {
    name: 'spike_busy',
    label: 'Synchronous spike probe',
    description:
      'Block the child event loop for the configured probe duration.',
    parameters: Type.Object({}),
    async execute() {
      const end = performance.now() + ms;
      while (performance.now() < end) {
        /* deliberate synchronous workload */
      }
      return {
        content: [{ type: 'text', text: 'Busy probe complete' }],
        details: {},
      };
    },
  };
}
