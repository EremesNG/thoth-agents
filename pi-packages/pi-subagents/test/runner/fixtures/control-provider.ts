import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  type AssistantMessage,
  createAssistantMessageEventStream,
} from '@earendil-works/pi-ai';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { fixtureProvider } from '../../../src/process-host/fixture.js';

export default function controlProvider(pi: ExtensionAPI) {
  const ask = fixtureProvider(['ask_orchestrator']);
  const askStream = ask.streamSimple;
  const busyStream = fixtureProvider(['spike_busy']).streamSimple;
  if (!askStream || !busyStream) throw new Error('Missing fixture streams');
  let blocking = false;
  pi.registerProvider('control-fixture', {
    ...ask,
    streamSimple(model, context, options) {
      const users = JSON.stringify(
        context.messages.filter((message) => message.role === 'user'),
      );
      blocking = users.includes('block the host');
      const reportProblem = users.includes('report a problem first');
      if (
        (reportProblem || users.includes('notify first')) &&
        !context.messages.some((message) => message.role === 'toolResult')
      ) {
        const message: AssistantMessage = {
          role: 'assistant',
          content: [
            {
              type: 'toolCall',
              id: 'notify',
              name: 'notify_orchestrator',
              arguments: reportProblem
                ? { message: 'Missing credential', kind: 'problem' }
                : { message: 'Discovery complete' },
            },
          ],
          api: model.api,
          provider: model.provider,
          model: model.id,
          timestamp: Date.now(),
          stopReason: 'toolUse',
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
        };
        const stream = createAssistantMessageEventStream();
        stream.push({ type: 'done', reason: 'toolUse', message });
        stream.end(message);
        return stream;
      }
      const stream =
        blocking || users.includes('run a silent tool')
          ? busyStream
          : askStream;
      return stream(model, context, options);
    },
  });
  pi.registerTool({
    name: 'spike_busy',
    label: 'Silent test tool',
    description: 'Wait without emitting progress.',
    parameters: Type.Object({}),
    async execute(_id, _params, signal, _onUpdate, ctx) {
      if (blocking) {
        fs.writeFileSync(
          path.join(ctx.cwd, 'blocked-host-pid'),
          String(process.pid),
        );
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10_000);
      } else {
        await delay(10_000, undefined, { signal });
      }
      return {
        content: [{ type: 'text', text: 'Tool finished without cancellation' }],
        details: {},
      };
    },
  });
  pi.on('session_shutdown', async (_event, ctx) => {
    fs.writeFileSync(path.join(ctx.cwd, 'child-shutdown'), String(process.pid));
    if (fs.existsSync(path.join(ctx.cwd, 'hold-teardown'))) await delay(1_500);
  });
  let toolAborted = false;
  pi.on('input', (event, ctx) => {
    if (event.text !== 'abort child operation') return;
    // Abort the SDK's tool signal, not the parent manager's task signal.
    toolAborted = true;
    ctx.abort();
    return { action: 'handled' };
  });
  pi.on('tool_result', async (event) => {
    if (toolAborted && event.toolName === 'ask_orchestrator' && event.isError) {
      // Keep the child live after tool abort so the test observes registry
      // cleanup from the tool signal, rather than from task teardown.
      await delay(2_000);
    }
  });
}
