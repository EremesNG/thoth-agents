import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  type AssistantMessage,
  createAssistantMessageEventStream,
  type Message,
  type Usage,
} from '@earendil-works/pi-ai';
import {
  createAgentSession,
  DefaultResourceLoader,
  type ExtensionAPI,
  type InlineExtension,
  ModelRuntime,
  type ProviderConfig,
  SessionManager,
  SettingsManager,
} from '@earendil-works/pi-coding-agent';
import { SUBAGENTS_STATE_CHANNEL, subscribe } from '@thoth-agents/pi-core';
import { expect, it, vi } from 'vitest';
import subagentsExtension from '../../src/extension/subagents-extension.js';
import { SubagentManager } from '../../src/manager.js';
import { SubagentUsageEvents } from '../../src/usage-events.js';
import { fixtureProvider } from './fixtures/provider-fixture.js';

const childUsage: Usage = {
  input: 8,
  output: 4,
  cacheRead: 1,
  cacheWrite: 2,
  totalTokens: 15,
  reasoning: 2,
  cacheWrite1h: 1,
  cost: {
    input: 0.125,
    output: 0.125,
    cacheRead: 0,
    cacheWrite: 0,
    total: 0.25,
    totalFromProvider: true,
  },
};

function scriptedProvider(
  reply: (
    message: AssistantMessage,
    context: Message[],
  ) => void | Promise<void>,
): ProviderConfig {
  return {
    ...fixtureProvider('unused'),
    streamSimple(model, context) {
      const stream = createAssistantMessageEventStream();
      const message: AssistantMessage = {
        role: 'assistant',
        content: [{ type: 'text', text: 'done' }],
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
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      };
      stream.push({ type: 'start', partial: message });
      void Promise.resolve(reply(message, context.messages)).then(
        () => {
          stream.push({
            type: 'done',
            reason: message.stopReason === 'toolUse' ? 'toolUse' : 'stop',
            message,
          });
          stream.end(message);
        },
        (error) => {
          message.stopReason = 'error';
          message.errorMessage = String(error);
          stream.push({ type: 'error', reason: 'error', error: message });
          stream.end(message);
        },
      );
      return stream;
    },
  };
}

async function makeParent(
  cwd: string,
  providers: Record<string, ProviderConfig>,
  extensions: InlineExtension[],
  tools: string[] = [],
) {
  const agentDir = path.join(cwd, 'agent');
  fs.mkdirSync(agentDir, { recursive: true });
  const settingsManager = SettingsManager.inMemory({
    retry: { enabled: false },
  });
  const modelRuntime = await ModelRuntime.create({
    modelsPath: null,
    authPath: path.join(agentDir, 'auth.json'),
    allowModelNetwork: false,
  });
  for (const [name, provider] of Object.entries(providers))
    modelRuntime.registerProvider(name, provider);
  await modelRuntime.refresh({ allowNetwork: false });
  const resourceLoader = new DefaultResourceLoader({
    cwd,
    agentDir,
    settingsManager,
    extensionFactories: extensions,
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
  });
  await resourceLoader.reload();
  const model = modelRuntime.getModel('fixture-parent', 'fixture');
  if (!model) throw new Error('Parent fixture model did not register');
  const { session, extensionsResult } = await createAgentSession({
    cwd,
    agentDir,
    settingsManager,
    modelRuntime,
    resourceLoader,
    tools,
    model,
    sessionManager: SessionManager.inMemory(cwd),
  });
  expect(extensionsResult.errors).toEqual([]);
  await session.extensionRunner.emit({
    type: 'session_start',
    reason: 'startup',
  });
  return session;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

async function within<T>(promise: Promise<T>, description: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Timed out waiting for ${description}`)),
          4_000,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

it('accounts a background child during parent streaming without changing parent message ancestry or LLM context', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-native-usage-'));
  vi.stubEnv('PI_CODING_AGENT_DIR', path.join(cwd, 'agent'));
  vi.stubEnv('PI_SUBAGENTS_HISTORY_DB_PATH', path.join(cwd, 'history.sqlite'));
  const definitions = path.join(cwd, '.pi', 'subagents');
  fs.mkdirSync(definitions, { recursive: true });
  fs.writeFileSync(
    path.join(definitions, 'analyst.md'),
    '---\nname: analyst\ndescription: Analyst fixture\nmodel: fixture-child/fixture\n---\nComplete the fixture.\n',
  );
  // The scripted child provider closes over this process's timing gate.
  fs.writeFileSync(
    path.join(cwd, '.pi', 'subagents.json'),
    JSON.stringify({ isolation: 'inline' }),
  );
  const childGate = deferred<void>();
  const parentGate = deferred<void>();
  const parentResumed = deferred<Message[]>();
  const childFinished = deferred<string>();
  const unresolved = {
    parent: undefined as Awaited<ReturnType<typeof makeParent>> | undefined,
    prompt: undefined as Promise<void> | undefined,
  };
  try {
    let parentCalls = 0;
    const parentProvider = scriptedProvider(async (message, messages) => {
      parentCalls++;
      if (parentCalls === 1) {
        message.content = [
          {
            type: 'toolCall',
            id: 'delegate',
            name: 'subagent_run',
            arguments: {
              agent: 'analyst',
              task: 'Complete the fixture',
              mode: 'background',
            },
          },
        ];
        message.stopReason = 'toolUse';
      } else if (parentCalls === 2) {
        parentResumed.resolve(structuredClone(messages));
        await parentGate.promise;
      }
    });
    const childProvider = scriptedProvider(async (message) => {
      await childGate.promise;
      message.responseModel = 'actual-child-model';
      message.usage = childUsage;
    });
    const parent = await makeParent(
      cwd,
      { 'fixture-parent': parentProvider, 'fixture-child': childProvider },
      [
        subagentsExtension,
        (pi) => {
          subscribe(pi.events, SUBAGENTS_STATE_CHANNEL, {
            onSnapshot: ({ data }) => {
              const task = data.tasks.find((task) => task.agent === 'analyst');
              if (task?.status === 'completed') childFinished.resolve(task.id);
              else if (task?.status === 'failed')
                childFinished.reject(new Error(JSON.stringify(task)));
            },
          });
        },
      ],
      ['subagent_run'],
    );
    unresolved.parent = parent;
    unresolved.prompt = parent.prompt('Delegate to the fixture child.');
    const providerContext = await within(
      parentResumed.promise,
      'parent streaming after background launch',
    );
    const manager = parent.sessionManager;
    const parentId = manager.getSessionId();
    const projectedBefore = structuredClone(
      manager.buildSessionContext().messages,
    );
    const previousLeaf = manager.getLeafId();
    const messagesBefore = manager
      .getBranch()
      .filter((entry) => entry.type === 'message');
    expect(providerContext.map((msg) => msg.role)).toEqual([
      'system',
      'user',
      'assistant',
      'toolResult',
    ]);
    expect(projectedBefore.map((msg) => msg.role)).toEqual([
      'system',
      'user',
      'assistant',
      'toolResult',
    ]);
    const toolResult = providerContext.at(-1);
    expect(
      toolResult?.role === 'toolResult' && !toolResult.isError,
      JSON.stringify(toolResult),
    ).toBe(true);
    childGate.resolve();
    const taskId = await within(
      childFinished.promise,
      'background child completion',
    );
    expect(parent.isStreaming).toBe(true);
    const usage = manager
      .getEntries()
      .filter((entry) => entry.type === 'usage');
    expect(usage).toEqual([
      expect.objectContaining({
        kind: 'subagent',
        provider: 'fixture-child',
        model: 'actual-child-model',
        usage: childUsage,
        note: expect.stringContaining(`thoth-subagent:${parentId}:${taskId}:`),
      }),
    ]);
    const usageBranch = manager.getBranch(usage[0].id);
    expect(usageBranch.map((entry) => entry.id)).toContain(previousLeaf);
    expect(usageBranch.filter((entry) => entry.type === 'message')).toEqual(
      messagesBefore,
    );
    expect(manager.buildSessionContext().messages).toEqual(projectedBefore);
    expect(
      manager.getBranch().filter((entry) => entry.type === 'message'),
    ).toEqual(messagesBefore);
    expect(parent.getSessionStats().cost).toBe(0.25);
    parentGate.resolve();
    await within(unresolved.prompt, 'parent completion');
    const branch = manager.getBranch();
    expect(branch.map((entry) => entry.id)).toContain(usage[0].id);
    const messagesAfter = branch.filter((entry) => entry.type === 'message');
    expect(messagesAfter.slice(0, messagesBefore.length)).toEqual(
      messagesBefore,
    );
    expect(messagesAfter[messagesBefore.length]?.message.role).toBe(
      'assistant',
    );
  } finally {
    childGate.resolve();
    parentGate.resolve();
    try {
      if (unresolved.prompt)
        await within(
          unresolved.prompt.catch(() => {}),
          'parent teardown',
        );
      await unresolved.parent?.extensionRunner.emit({
        type: 'session_shutdown',
        reason: 'quit',
      });
    } finally {
      unresolved.parent?.dispose();
      vi.unstubAllEnvs();
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  }
});

it.each([
  'native append',
  'checkpoint timer',
] as const)('handles a real disposed SDK API during %s without a second stale call', async (pathKind) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-stale-usage-'));
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  let api: ExtensionAPI | undefined;
  let child: SubagentManager | undefined;
  const started = deferred<void>();
  const release = deferred<void>();
  const parent = await makeParent(
    cwd,
    { 'fixture-parent': fixtureProvider('done') },
    [
      (pi) => {
        api = pi;
      },
    ],
  );
  if (pathKind === 'checkpoint timer') vi.useFakeTimers();
  try {
    const boundApi = api;
    if (!boundApi) throw new Error('Fixture extension did not load');
    const appendEntry = vi.fn(boundApi.appendEntry.bind(boundApi));
    const appendUsage = vi.fn(
      (
        _parentId: string,
        record: Parameters<ExtensionAPI['appendUsage']>[0],
      ) => {
        boundApi.appendUsage(record);
        return true;
      },
    );
    const ledger = new SubagentUsageEvents(
      boundApi.events,
      appendEntry,
      appendUsage,
    );
    const parentId = parent.sessionManager.getSessionId();
    ledger.startSession(parentId, []);
    const message = {
      id: 'child-answer',
      role: 'assistant' as const,
      provider: 'child',
      model: 'fixture',
      usage: childUsage,
    };
    if (pathKind === 'native append') {
      vi.stubEnv(
        'PI_SUBAGENTS_HISTORY_DB_PATH',
        path.join(cwd, 'history.sqlite'),
      );
      const definitions = path.join(cwd, '.pi', 'subagents');
      fs.mkdirSync(definitions, { recursive: true });
      fs.writeFileSync(
        path.join(definitions, 'worker.md'),
        '---\nname: worker\ndescription: Fixture\n---\nReport usage.\n',
      );
      child = new SubagentManager(
        async ({ onActivity }) => {
          started.resolve();
          await release.promise;
          onActivity?.({
            message: 'assistant ended',
            assistant_message: message,
          });
          return { result: 'done' };
        },
        undefined,
        undefined,
        undefined,
        undefined,
        (sessionId, taskId, msg) =>
          ledger.recordAssistantMessage(sessionId, taskId, msg),
      );
      const run = child.run(
        { agent: 'worker', task: 'Report usage', mode: 'task' },
        { cwd, sessionManager: parent.sessionManager },
      );
      await within(started.promise, 'child start');
      parent.dispose();
      release.resolve();
      const result = await within(run, 'child completion after disposal');
      expect(child.getTask(result.task_ids[0], cwd)?.status).toBe('completed');
      expect(appendUsage).toHaveBeenCalledTimes(1);
    } else {
      ledger.recordAssistantMessage(parentId, 'task', message);
      ledger.recordAssistantMessage(parentId, 'task', {
        ...message,
        id: 'second',
      });
      expect(appendEntry).toHaveBeenCalledTimes(1);
      parent.dispose();
      expect(() => vi.advanceTimersByTime(5_000)).not.toThrow();
    }
    ledger.dispose();
    expect(appendEntry).toHaveBeenCalledTimes(
      pathKind === 'checkpoint timer' ? 2 : 0,
    );
    expect(warning).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining(parentId),
      expect.any(Error),
    );
  } finally {
    release.resolve();
    await child?.close();
    vi.useRealTimers();
    vi.unstubAllEnvs();
    warning.mockRestore();
    parent.dispose();
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});
