import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  initTheme,
  ModelRuntime,
  SettingsManager,
} from '@earendil-works/pi-coding-agent';
import {
  stripTerminalSequences,
  Text,
  truncateToWidth,
  visibleWidth,
} from '@earendil-works/pi-tui';
import {
  publishToolDefinitions,
  registerRenderKit,
  withdrawRenderKit,
} from '@thoth-agents/pi-core';
import { expect, it, onTestFinished } from 'vitest';
import {
  preloadPiComponentsForSubagentRendering,
  renderThreadBody,
} from '../../src/thread-view.js';
import type {
  SubagentThreadSnapshot,
  SubagentToolResultPayload,
} from '../../src/types.js';
import { installSubagentTestEnv } from '../helpers/subagent-test-helpers.js';
import { fixtureProvider } from './fixtures/provider-fixture.js';

const env = installSubagentTestEnv();

async function installThemeKit() {
  // Runtime imports keep the subagents typecheck independent of theme internals.
  const kitPath = new URL(
    '../../../pi-thoth-theme/src/render-kit/index.ts',
    import.meta.url,
  ).href;
  const toolsPath = new URL(
    '../../../pi-thoth-theme/src/tools/index.ts',
    import.meta.url,
  ).href;
  const [{ createRenderKit }, { createToolRendererResolver }] =
    await Promise.all([import(kitPath), import(toolsPath)]);
  const config = {
    icons: 'ascii',
    animation: 'off',
    statusLine: { enabled: false },
    tools: { enabled: true },
    welcome: { enabled: false },
  };
  const resolve = createToolRendererResolver(
    { getAllTools: () => [] },
    config,
    env.tmp,
  );
  const token = registerRenderKit(createRenderKit({}, resolve, config), {});
  onTestFinished(() => withdrawRenderKit(token));
}

async function setup(tool: 'fetch_content' | 'spike_busy') {
  const cwd = env.tmp;
  const agentDir = process.env.PI_CODING_AGENT_DIR;
  if (!agentDir) throw new Error('Missing fixture agent dir');
  const provider = fileURLToPath(
    new URL('../../src/process-host/fixture.ts', import.meta.url),
  );
  const extension = path.join(agentDir, 'rendering-fixture.ts');
  fs.mkdirSync(agentDir, { recursive: true });
  fs.writeFileSync(
    extension,
    `import { fixtureProvider } from ${JSON.stringify(provider)};
    export default pi => {
      pi.registerProvider('process-spike', fixtureProvider([${JSON.stringify(tool)}]));
      pi.registerTool({
        name: ${JSON.stringify(tool)}, label: 'Child fixture', description: 'Return fixture text',
        parameters: { type: 'object', properties: { url: { type: 'string' }, mode: { type: 'string' } } },
        async execute() {
          return { content: [{ type: 'text', text: 'Fixture output' }], details: { pid: process.pid } };
        },
        renderCall: () => ({ render: () => ['Child-only call'], invalidate() {} }),
        renderResult: () => ({ render: () => ['Child-only result'], invalidate() {} }),
      });
    };`,
  );
  fs.writeFileSync(
    path.join(agentDir, 'settings.json'),
    JSON.stringify({ extensions: [extension], retry: { enabled: false } }),
  );
  fs.writeFileSync(
    path.join(cwd, '.pi/subagents/worker.md'),
    `---\nname: worker\nmodel: process-spike/fixture\ntools: [${tool}]\n---\nUse the fixture.`,
  );
  const modelRuntime = await ModelRuntime.create({ allowModelNetwork: false });
  modelRuntime.registerProvider(
    'process-spike',
    fixtureProvider('Parent only'),
  );
  await modelRuntime.refresh({ allowNetwork: false });
  const ctx = {
    cwd,
    modelRuntime,
    settingsManager: SettingsManager.create(cwd, agentDir, {
      projectTrusted: true,
    }),
  };
  initTheme('dark', false);
  expect(await preloadPiComponentsForSubagentRendering()).toBe(true);
  const manager = env.createManager();
  return async (isolation: 'process' | 'inline') => {
    fs.writeFileSync(
      path.join(cwd, '.pi/subagents.json'),
      JSON.stringify({ isolation, session_resources: 'lean' }),
    );
    const result = await manager.run(
      { agent: 'worker', task: 'Call the tool', mode: 'task' },
      ctx,
    );
    const task = result.results?.[0];
    expect(task, task?.error).toMatchObject({ status: 'completed' });
    const item = task?.thread_snapshot?.items.find(
      (item) => item.type === 'tool' && item.name === tool,
    );
    expect(item).toMatchObject({
      status: 'completed',
      result: {
        isError: false,
        content: [{ type: 'text', text: 'Fixture output' }],
        details: {
          pid: isolation === 'inline' ? process.pid : expect.any(Number),
        },
      },
    });
    if (item?.type !== 'tool' || !task) throw new Error('Missing tool item');
    if (isolation === 'process')
      expect(item.result?.details).not.toMatchObject({ pid: process.pid });
    const snapshot: SubagentThreadSnapshot = {
      version: 1,
      source: 'events',
      items: [item],
    };
    return { id: task.id, snapshot };
  };
}

function render(snapshot: SubagentThreadSnapshot, taskId: string) {
  return renderThreadBody(snapshot, {
    cwd: env.tmp,
    taskId,
    tui: { requestRender() {} },
    visibleWidth,
    truncateToWidth,
  });
}

it('renders a process-hosted call and result with the parent publication, identical to inline', async () => {
  const run = await setup('fetch_content');
  const inline = await run('inline');
  const child = await run('process');
  const publication = publishToolDefinitions([
    {
      name: 'fetch_content',
      renderShell: 'self',
      renderCall: (args: { mode: string }) =>
        new Text(`Parent fetch (${args.mode})`),
      renderResult: (result: SubagentToolResultPayload) =>
        new Text(`Parent result: ${result.content[0]?.text}`),
    },
  ]);
  onTestFinished(() => publication.withdraw());
  function expectParentRendering() {
    const rendered = render(child.snapshot, child.id);
    expect(
      rendered
        .map((line) => stripTerminalSequences(line).trim())
        .filter(Boolean),
    ).toEqual(['Parent fetch (readable)', 'Parent result: Fixture output']);
    expect(rendered).toEqual(render(child.snapshot, inline.id));
  }
  expectParentRendering();
  await installThemeKit();
  expectParentRendering();
}, 45_000);

it('uses the native generic renderer when only the process host knows the tool', async () => {
  const run = await setup('spike_busy');
  const child = await run('process');
  const text = render(child.snapshot, child.id)
    .map(stripTerminalSequences)
    .join('\n');
  expect(text).toMatch(/^\s*spike_busy\s*$/m);
  expect(text).toContain('Fixture output');
  expect(text).not.toContain('Child-only');

  await installThemeKit();
  const themed = render(child.snapshot, child.id)
    .map(stripTerminalSequences)
    .join('\n');
  expect(themed).toMatch(/╭.*spike_busy.*╮/);
  expect(themed).toContain('Fixture output');
  expect(themed).not.toContain('Child-only');
}, 45_000);
