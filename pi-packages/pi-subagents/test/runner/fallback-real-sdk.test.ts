import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRegistry,
  ModelRuntime,
  SessionManager,
  SettingsManager,
} from '@earendil-works/pi-coding-agent';
import { afterEach, expect, it, vi } from 'vitest';
import { SubagentHistoryStore } from '../../src/history.js';
import { SubagentManager } from '../../src/manager.js';
import type { SubagentThreadSnapshot } from '../../src/types.js';

const providerExtension = fileURLToPath(
  new URL('./fixtures/fallback-provider.ts', import.meta.url),
);

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it.each([
  { isolation: 'inline', resources: 'lean' },
  { isolation: 'process', resources: 'lean' },
  { isolation: 'inline', resources: 'full' },
] as const)('switches prompts on mid-turn fallback ($isolation, $resources)', async (options) => {
  const { isolation, resources } = options;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-subagents-fallback-'));
  const agentDir = path.join(root, 'agent');
  const cwd = path.join(root, 'workspace');
  fs.mkdirSync(agentDir, { recursive: true });
  fs.mkdirSync(path.join(cwd, '.pi', 'subagents'), { recursive: true });
  fs.writeFileSync(path.join(cwd, 'notes.txt'), 'NOTES-CONTENT-123\n');
  fs.writeFileSync(
    path.join(cwd, '.pi', 'subagents', 'worker.md'),
    [
      '---',
      'name: worker',
      'description: fallback worker',
      'model: fallback-fixture/gpt-5',
      'fallback_models:',
      '  - fallback-fixture/claude-sonnet',
      'model_family_openai: OpenAI only',
      'model_family_claude: Claude only',
      'tools:',
      '  - read',
      '---',
      'You are a worker.',
    ].join('\n'),
  );
  fs.writeFileSync(
    path.join(cwd, '.pi', 'subagents.json'),
    JSON.stringify({
      isolation,
      session_resources: resources,
      enable_ask_orchestrator: false,
      enable_notify_orchestrator: false,
      stall_timeout_ms: 20_000,
      timeout_ms: 60_000,
    }),
  );
  const traceFile = path.join(root, 'trace.jsonl');
  fs.writeFileSync(traceFile, '');
  vi.stubEnv('PI_CODING_AGENT_DIR', agentDir);
  vi.stubEnv('PI_SUBAGENTS_HISTORY_DB_PATH', path.join(root, 'history.sqlite'));
  vi.stubEnv('PI_SUBAGENTS_HISTORY_HOME', path.join(root, 'history'));
  vi.stubEnv('PI_SUBAGENTS_FALLBACK_TRACE', traceFile);

  const settingsManager = SettingsManager.inMemory({
    extensions: [providerExtension],
    retry: { enabled: false },
  });
  const loader = new DefaultResourceLoader({
    cwd,
    agentDir,
    settingsManager,
    noExtensions: true,
    additionalExtensionPaths: [providerExtension],
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
  });
  await loader.reload();
  const modelRuntime = await ModelRuntime.create({
    modelsPath: null,
    authPath: path.join(agentDir, 'auth.json'),
  });
  const parent = await createAgentSession({
    cwd,
    agentDir,
    settingsManager,
    modelRuntime,
    resourceLoader: loader,
    tools: [],
    sessionManager: SessionManager.inMemory(cwd),
  });
  const modelRegistry = new ModelRegistry(modelRuntime);
  await modelRegistry.refresh({ allowNetwork: false });
  const history = new SubagentHistoryStore();
  const manager = new SubagentManager(undefined, history);
  try {
    const prompts: {
      attempt?: number;
      system?: string;
      transcript?: string;
    }[] = [];
    const snapshots: SubagentThreadSnapshot[] = [];
    const run = await manager.run(
      { agent: 'worker', task: 'Summarize notes.txt', mode: 'task' },
      {
        cwd,
        modelRegistry,
        settingsManager,
        pi: { getActiveTools: () => ['read'], getAllTools: () => ['read'] },
      },
      undefined,
      ([task]) => {
        if (task?.system_prompt)
          prompts.push({
            attempt: task.attempt,
            system: task.system_prompt,
            transcript: task.transcript,
          });
        if (task?.thread_snapshot?.source === 'events')
          snapshots.push(task.thread_snapshot);
      },
    );
    const task = run.results![0];
    expect(task.error).toBeUndefined();
    expect(task.status).toBe('completed');
    expect(task.result).toBe('finished on two');
    expect(task).toMatchObject({
      model: 'fallback-fixture/claude-sonnet',
      model_source: 'fallback',
      fallback_used: true,
      attempt: 2,
    });
    expect(task.fallback_attempts).toEqual([
      expect.objectContaining({
        attempt: 1,
        model: 'fallback-fixture/gpt-5',
        category: 'provider_api_error',
      }),
    ]);

    // One history row per model attempt, both on the same session file.
    const attempts = history.listTaskAttempts(cwd, task.id);
    expect(attempts.map((a) => [a.attempt, a.model, a.status])).toEqual([
      [1, 'fallback-fixture/gpt-5', 'failed'],
      [2, 'fallback-fixture/claude-sonnet', 'completed'],
    ]);
    expect(attempts[0].error_metadata?.category).toBe('provider_api_error');
    const sessionPath = attempts[1].nested_session_path;
    expect(sessionPath).toBeTruthy();
    expect(attempts[0].nested_session_path).toBe(sessionPath);
    expect(snapshots.flatMap((snapshot) => snapshot.items)).toContainEqual(
      expect.objectContaining({
        type: 'tool',
        name: 'read',
        arguments: { path: 'notes.txt' },
        result: expect.objectContaining({
          content: [
            expect.objectContaining({
              text: expect.stringContaining('NOTES-CONTENT-123'),
            }),
          ],
        }),
      }),
    );

    // The persisted session holds turns from both models.
    const sessionText = fs.readFileSync(sessionPath!, 'utf8');
    expect(sessionText).toContain('"model":"gpt-5"');
    expect(sessionText).toContain('"model":"claude-sonnet"');
    expect(sessionText).toContain('NOTES-CONTENT-123');

    // The fallback model saw the earlier tool activity and the short
    // continuation, while the delegated task appears only as session history.
    const traces = fs
      .readFileSync(traceFile, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(traces.map((t) => t.event)).toEqual([
      'stream:gpt-5',
      'stream:gpt-5',
      'stream:claude-sonnet',
    ]);
    if (isolation === 'process')
      expect(traces.every((t) => t.pid !== process.pid)).toBe(true);
    for (const [index, family] of ['OpenAI', 'Claude'].entries()) {
      const sent = traces[index * 2].payload.systemPrompt;
      expect(sent.split(`${family} only`)).toHaveLength(2);
      if (resources === 'lean')
        expect(sent).toContain(`You are a worker.\n\n${family} only`);
      else expect(sent).not.toContain('You are a worker.');
      expect(sent).not.toContain(index ? 'OpenAI only' : 'Claude only');
      const updates = prompts.filter((p) => p.attempt === index + 1);
      expect(updates.length).toBeGreaterThan(0);
      expect(updates.every((p) => p.system === sent)).toBe(true);
      expect(
        updates.some((p) =>
          p.transcript?.includes(`# system prompt\n\n${sent}`),
        ),
      ).toBe(true);
    }
    const contextForTwo = JSON.stringify(traces[2].payload.messages);
    expect(contextForTwo).toContain('NOTES-CONTENT-123');
    expect(contextForTwo).toContain('call_notes');
    expect(contextForTwo).toContain('fallback-fixture/claude-sonnet');
    expect(contextForTwo.split('Summarize notes.txt')).toHaveLength(2);
  } finally {
    await manager.close();
    history.close();
    parent.session.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  }
}, 60_000);
