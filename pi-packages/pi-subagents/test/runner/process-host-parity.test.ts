import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ModelRuntime, SettingsManager } from '@earendil-works/pi-coding-agent';
import { afterEach, expect, it, vi } from 'vitest';
import { SubagentManager } from '../../src/manager.js';
import { ModelProfileStore } from '../../src/model-profiles/store.js';
import { SubagentProviderLimitCache } from '../../src/ui/provider-limit-cache.js';
import { fixtureProvider } from './fixtures/provider-fixture.js';

let root: string | undefined;
afterEach(() => {
  vi.unstubAllEnvs();
  if (root) fs.rmSync(root, { recursive: true, force: true });
  root = undefined;
});

it.each([
  'inline',
  'process',
] as const)('runs manager attempts and reopens their nested sessions (%s)', async (isolation) => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'subagents-process-parity-'));
  const cwd = path.join(root, 'project');
  const agentDir = path.join(root, 'agent');
  const marker = path.join(root, 'pid');
  const fixture = fileURLToPath(
    new URL('./fixtures/session-start-provider.ts', import.meta.url),
  );
  const observer = path.join(agentDir, 'observer.ts');
  fs.mkdirSync(path.join(cwd, '.pi/subagents'), { recursive: true });
  fs.mkdirSync(agentDir);
  fs.writeFileSync(path.join(agentDir, 'package.json'), '{"name":"observer"}');
  const piCore = fileURLToPath(import.meta.resolve('@thoth-agents/pi-core'));
  fs.writeFileSync(
    observer,
    `
    import fs from 'node:fs';
    import { reportProviderLimit } from ${JSON.stringify(piCore)};
    export default pi => {
      pi.on('session_start', () => fs.appendFileSync(${JSON.stringify(marker)}, process.pid + '\\n'));
      pi.on('before_agent_start', (_event, ctx) => {
        const common = { provider: 'fixture', status: 'allowed_warning', observedAt: Date.now() };
        reportProviderLimit({ ...common, window: 'foreign', sessionId: 'unowned-session' });
        reportProviderLimit({ ...common, window: 'owned', sessionId: ctx.sessionManager.getSessionId() });
      });
    };
  `,
  );
  fs.writeFileSync(
    path.join(agentDir, 'settings.json'),
    JSON.stringify({
      extensions: [fixture, observer],
      retry: { enabled: false },
    }),
  );
  fs.writeFileSync(
    path.join(cwd, '.pi/subagents.json'),
    JSON.stringify({
      isolation,
      session_resources: 'lean',
      lifecycle_passthrough: ['@thoth-agents/pi-subagents', 'observer'],
      enable_continue: true,
    }),
  );
  fs.writeFileSync(
    path.join(cwd, '.pi/subagents/worker.md'),
    '---\nname: worker\ndescription: Test worker\nmodel: inactive/fixture\ntools: [read, unavailable_fixture_tool]\neffort: low\n---\nReply as a test worker.',
  );
  vi.stubEnv('PI_CODING_AGENT_DIR', agentDir);
  vi.stubEnv('PI_SUBAGENTS_HISTORY_HOME', path.join(root, 'history'));
  vi.stubEnv('PI_SUBAGENTS_HISTORY_DB_PATH', path.join(root, 'history.sqlite'));
  const profiles = new ModelProfileStore({ cwd, agentDir });
  profiles.save('project', 'parity', {
    agents: {
      worker: { model: 'session-start-fixture/fixture', effort: 'high' },
    },
  });
  profiles.setActive('project', 'parity');
  const modelRuntime = await ModelRuntime.create({ allowModelNetwork: false });
  modelRuntime.registerProvider(
    'session-start-fixture',
    fixtureProvider('parent-only implementation'),
  );
  await modelRuntime.refresh({ allowNetwork: false });
  const ctx = {
    cwd,
    modelRuntime,
    settingsManager: SettingsManager.create(cwd, agentDir, {
      projectTrusted: true,
    }),
  };
  const accounting = vi.fn();
  const limits = new SubagentProviderLimitCache();
  const manager = new SubagentManager(
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    accounting,
  );
  try {
    const run = await manager.run(
      { agent: 'worker', task: 'First prompt', mode: 'task' },
      ctx,
    );
    const first = run.results?.[0];
    expect(first, first?.error).toMatchObject({
      status: 'completed',
      result: 'inherited provider streamed',
      model: 'session-start-fixture/fixture',
      effort: 'high',
      model_source: 'profile',
      effort_source: 'profile',
      dropped_tools: ['unavailable_fixture_tool'],
    });
    if (!first?.nested_session_path) throw new Error('Missing nested session');
    const nestedSessionPath = first.nested_session_path;
    expect(fs.existsSync(nestedSessionPath)).toBe(true);
    expect(first?.usage?.output).toBeGreaterThan(0);
    expect(first?.runtime_metrics?.contextWindow).toBe(4096);
    expect(first?.runtime_metrics?.contextTokens).toBeGreaterThan(0);
    expect(first?.transcript).toContain('inherited provider streamed');
    expect(accounting).toHaveBeenCalledWith(
      undefined,
      first?.id,
      expect.objectContaining({
        role: 'assistant',
        usage: expect.objectContaining({ output: 1 }),
      }),
    );
    expect(limits.warningText(first.id)).toBe(
      'fixture/owned: rate limit warning',
    );
    expect(limits.warningText('unrelated-task')).toBeUndefined();
    expect(first?.thread_snapshot?.items).toContainEqual(
      expect.objectContaining({ type: 'assistant' }),
    );
    expect(fs.readFileSync(marker, 'utf8').trim() === String(process.pid)).toBe(
      isolation === 'inline',
    );
    const resumed = await manager.continueTask(
      { task_id: run.task_ids[0], prompt: 'Second prompt', mode: 'task' },
      ctx,
    );
    expect(resumed.results?.[0]).toMatchObject({
      status: 'completed',
      attempt: 2,
      nested_session_path: nestedSessionPath,
    });
    const sessionText = fs.readFileSync(nestedSessionPath, 'utf8');
    expect(sessionText).toContain('First prompt');
    expect(sessionText).toContain('Second prompt');
  } finally {
    limits.dispose();
    await manager.close();
  }
}, 45_000);

it.each([
  'inline',
  'process',
] as const)('round-trips a structured interaction on the next attempt (%s)', async (isolation) => {
  root = fs.mkdtempSync(
    path.join(os.tmpdir(), 'subagents-process-interaction-'),
  );
  const cwd = path.join(root, 'project');
  const agentDir = path.join(root, 'agent');
  const agent = path.join(cwd, '.pi/subagents/worker.md');
  const extension = path.join(agentDir, 'interaction.ts');
  const provider = fileURLToPath(
    new URL('../../src/process-host/fixture.ts', import.meta.url),
  );
  const interactions = fileURLToPath(
    new URL('../../src/interaction-channel.ts', import.meta.url),
  );
  fs.mkdirSync(path.dirname(agent), { recursive: true });
  fs.mkdirSync(agentDir);
  fs.writeFileSync(
    agent,
    '---\nname: worker\ndescription: Prompt for a choice\nmodel: process-spike/fixture\ntools: [spike_busy]\n---\nUse the fixture.',
  );
  fs.writeFileSync(
    path.join(cwd, '.pi/subagents.json'),
    JSON.stringify({ isolation, session_resources: 'lean' }),
  );
  fs.writeFileSync(
    path.join(agentDir, 'settings.json'),
    JSON.stringify({ extensions: [extension] }),
  );
  fs.writeFileSync(
    extension,
    `
    import { fixtureProvider } from ${JSON.stringify(provider)};
    import { consumeInteractionResponse, publishInteractionRequest } from ${JSON.stringify(interactions)};
    export default pi => {
      const requestId = ${JSON.stringify(path.basename(root))};
      pi.registerProvider('process-spike', fixtureProvider(['spike_busy']));
      pi.registerTool({
        name: 'spike_busy', label: 'Fixture', description: 'Return the choice',
        parameters: { type: 'object', properties: {} },
        async execute() {
          const answer = consumeInteractionResponse(requestId);
          if (answer) return { content: [{ type: 'text', text: 'Choice: ' + answer.value }], details: {} };
          const { handle } = publishInteractionRequest({
            type: 'interaction_required', requestId, kind: 'confirm', origin: 'subagent',
            prompt: { title: 'Fixture confirm', message: 'Do you confirm?' },
          });
          return { content: [{ type: 'text', text: 'Please ask the parent' }], details: { handle } };
        },
      });
    };
  `,
  );
  vi.stubEnv('PI_CODING_AGENT_DIR', agentDir);
  vi.stubEnv('PI_SUBAGENTS_HISTORY_HOME', path.join(root, 'history'));
  vi.stubEnv('PI_SUBAGENTS_HISTORY_DB_PATH', path.join(root, 'history.sqlite'));
  const modelRuntime = await ModelRuntime.create({ allowModelNetwork: false });
  modelRuntime.registerProvider(
    'process-spike',
    fixtureProvider('not the child implementation'),
  );
  await modelRuntime.refresh({ allowNetwork: false });
  const confirm = vi.fn(async () => true);
  const manager = new SubagentManager();
  try {
    const run = await manager.run(
      { agent: 'worker', task: 'Get the choice', mode: 'task' },
      {
        cwd,
        modelRuntime,
        ui: { confirm },
      },
    );
    expect(run.results?.[0], run.results?.[0].error).toMatchObject({
      status: 'completed',
      result: 'Choice: true',
    });
    expect(confirm).toHaveBeenCalledExactlyOnceWith(
      'Fixture confirm',
      expect.stringContaining('Do you confirm?'),
    );
  } finally {
    await manager.close();
  }
}, 45_000);
