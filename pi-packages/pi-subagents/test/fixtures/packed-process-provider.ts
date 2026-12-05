import { createAssistantMessageEventStream } from '@earendil-works/pi-ai';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';

export default function (pi: ExtensionAPI) {
  pi.registerProvider('packed-process-fixture', {
    api: 'openai-completions',
    apiKey: 'offline-fixture',
    baseUrl: 'https://fixture.invalid',
    models: [
      {
        id: 'fixture',
        name: 'Fixture',
        reasoning: false,
        input: ['text'],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 4096,
        maxTokens: 1024,
      },
    ],
    streamSimple(model, context) {
      const delegate = context.messages.some(
        (message) =>
          message.role === 'user' &&
          JSON.stringify(message.content).includes(
            'Delegate to the PID probe.',
          ),
      );
      const firstTurn =
        delegate && !context.messages.some(({ role }) => role === 'toolResult');
      const stream = createAssistantMessageEventStream();
      stream.push({
        type: 'done',
        reason: firstTurn ? 'toolUse' : 'stop',
        message: {
          role: 'assistant',
          content: firstTurn
            ? [
                {
                  type: 'toolCall',
                  id: 'packed-smoke',
                  name: 'subagent_run',
                  arguments: {
                    agent: 'worker',
                    task: 'Return your runtime identity.',
                    mode: 'task',
                  },
                },
              ]
            : [
                {
                  type: 'text',
                  text: JSON.stringify({
                    pid: process.pid,
                    entry: process.argv[1],
                    nodeArgs: process.execArgv,
                  }),
                },
              ],
          api: model.api,
          provider: model.provider,
          model: model.id,
          timestamp: Date.now(),
          stopReason: firstTurn ? 'toolUse' : 'stop',
          usage: {
            input: 1,
            output: 1,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 2,
            cost: {
              input: 0,
              output: 0,
              cacheRead: 0,
              cacheWrite: 0,
              total: 0,
            },
          },
        },
      });
      stream.end();
      return stream;
    },
  });
}
