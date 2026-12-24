import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import {
  AgentSession,
  createAgentSession,
  DefaultResourceLoader,
  type ExtensionUIContext,
  initTheme,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  ToolExecutionComponent,
  VERSION,
} from '@earendil-works/pi-coding-agent';
import { stripTerminalSequences, type TUI } from '@earendil-works/pi-tui';
import { getRenderKit } from '@thoth-agents/pi-core';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { sdkSubagentRunner } from '../../pi-subagents/src/runner/sdk-runner.js';

const themePath = fileURLToPath(new URL('../src/index.ts', import.meta.url));
let themePackage: string;
const producerPath = fileURLToPath(
  new URL('./fixtures/render-kit-producer.ts', import.meta.url),
);
let root: string;
let cwd: string;
let agentDir: string;
let producerPackage: string;
let modelRuntime: ModelRuntime;
const sessions: AgentSession[] = [];
const errors: unknown[] = [];

beforeAll(() => initTheme('dark', false));
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'pi-thoth-theme-real-sdk-'));
  cwd = join(root, 'workspace');
  agentDir = join(root, 'agent');
  mkdirSync(cwd);
  // Bound trusted project skill discovery to this fixture, not temp ancestors.
  mkdirSync(join(cwd, '.git'));
  mkdirSync(agentDir);
  themePackage = join(root, 'theme');
  mkdirSync(themePackage);
  writeFileSync(
    join(themePackage, 'package.json'),
    JSON.stringify({
      name: '@thoth-agents/pi-thoth-theme',
      pi: { extensions: ['./index.ts'] },
    }),
  );
  writeFileSync(
    join(themePackage, 'index.ts'),
    `export { default } from ${JSON.stringify(themePath)};
`,
  );
  producerPackage = join(root, 'producer');
  mkdirSync(producerPackage);
  writeFileSync(
    join(producerPackage, 'package.json'),
    JSON.stringify({
      name: '@thoth-agents/kit-probe',
      pi: { extensions: ['./index.ts'] },
    }),
  );
  writeFileSync(
    join(producerPackage, 'index.ts'),
    `export { default } from ${JSON.stringify(producerPath)};\n`,
  );
  // The SDK discovers ~/.agents/skills separately from PI_CODING_AGENT_DIR.
  vi.stubEnv('HOME', root);
  vi.stubEnv('USERPROFILE', root);
  vi.stubEnv('PI_CODING_AGENT_DIR', agentDir);
  vi.stubEnv('PI_SUBAGENTS_HISTORY_HOME', join(root, 'history'));
  writeFileSync(
    join(agentDir, 'pi-thoth-theme.json'),
    JSON.stringify({
      tools: { enabled: true },
      statusLine: { enabled: false },
      welcome: { enabled: false },
    }),
  );
  modelRuntime = await ModelRuntime.create({
    modelsPath: null,
    authPath: join(agentDir, 'auth.json'),
    allowModelNetwork: false,
  });
});

afterEach(async () => {
  try {
    for (const session of sessions.reverse()) {
      await session.extensionRunner.emit({
        type: 'session_shutdown',
        reason: 'quit',
      });
      await session.dispose();
    }
    expect(errors).toEqual([]);
  } finally {
    sessions.length = 0;
    errors.length = 0;
    vi.restoreAllMocks();
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  }
});

async function loadSession(order = 'theme first', hasUI = true) {
  const packages =
    order === 'theme first'
      ? [themePackage, producerPackage]
      : [producerPackage, themePackage];
  const settingsManager = SettingsManager.inMemory({ packages });
  const resourceLoader = new DefaultResourceLoader({
    cwd,
    agentDir,
    settingsManager,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
  });
  await resourceLoader.reload();
  expect(resourceLoader.getExtensions().errors).toEqual([]);
  const { session } = await createAgentSession({
    cwd,
    agentDir,
    modelRuntime,
    resourceLoader,
    settingsManager,
    sessionManager: SessionManager.inMemory(cwd),
  });
  sessions.push(session);
  await session.bindExtensions({
    ...(hasUI
      ? { uiContext: {} as ExtensionUIContext, mode: 'tui' as const }
      : {}),
    onError: (error) => errors.push(error),
  });
  expect(session.extensionRunner.hasUI()).toBe(hasUI);
  return session;
}

function toolComponent(session: AgentSession, name = 'kit_probe') {
  const runner = session.extensionRunner;
  const definition = runner.getToolDefinition(name);
  const renderers = runner.resolveToolRenderers(name, () => definition);
  expect(renderers?.renderShell).toBe('self');
  const requestRender = vi.fn();
  const component = new ToolExecutionComponent(
    name,
    `real-sdk-${name}`,
    name === 'bash' ? { command: 'sleep 10' } : {},
    {},
    renderers,
    { requestRender } as unknown as TUI,
    cwd,
  );
  return { component, requestRender };
}

const text = (component: ToolExecutionComponent) =>
  component.render(64).map(stripTerminalSequences).join('\n');

describe('render kit through Pi SDK 1.11.0', () => {
  it.each([
    'theme first',
    'producer first',
  ])('discovers at render time with %s and leaves package-owned self shells untouched', async (order) => {
    expect(VERSION).toBe('1.11.0');
    const session = await loadSession(order);
    const themeExtension = join(themePackage, 'index.ts');
    const producerExtension = join(producerPackage, 'index.ts');
    expect(session.extensionRunner.getExtensionPaths()).toEqual(
      order === 'theme first'
        ? [themeExtension, producerExtension]
        : [producerExtension, themeExtension],
    );
    expect(getRenderKit()?.version).toBe(1);
    expect(
      session.getAllTools().find((tool) => tool.name === 'kit_probe')
        ?.sourceInfo?.baseDir,
    ).toBe(producerPackage);
    const { component } = toolComponent(session);
    const themed = text(component);
    expect(themed).toContain('Probe');
    expect(themed).toContain('kit active');
    expect(themed.match(/╭/g)).toHaveLength(1);
    await session.extensionRunner.emit({
      type: 'session_shutdown',
      reason: 'quit',
    });
    component.invalidate();
    expect(text(component)).toContain('native fallback');
    expect(text(component)).not.toContain('╭');
  }, 30_000);

  it('recomputes context-derived card footers at the same SDK width and freezes terminal output', async () => {
    await loadSession();
    const kit = getRenderKit();
    if (!kit) throw new Error('No theme kit');
    vi.useFakeTimers({
      toFake: [
        'Date',
        'setInterval',
        'clearInterval',
        'setTimeout',
        'clearTimeout',
      ],
    });
    const requestRender = vi.fn();
    const component = new ToolExecutionComponent(
      'footer_probe',
      'standard-footer-sdk',
      {},
      {},
      {
        renderShell: 'self',
        renderCall(_args, theme, context) {
          return kit.cachedComponent((width) =>
            kit.card(
              theme,
              {
                title: 'Footer probe',
                body: ['call'],
                context,
                status: context.executionStarted ? 'running' : 'pending',
                part: context.state.hasResult ? 'start' : 'full',
              },
              width,
            ),
          );
        },
        renderResult(result, options, theme, context) {
          context.state.hasResult = true;
          return kit.cachedComponent((width) =>
            kit.card(
              theme,
              {
                body: ['output'],
                part: 'end',
                context,
                summary: '1 line',
                status: options.isPartial
                  ? 'running'
                  : result.isError
                    ? 'failed'
                    : 'completed',
              },
              width,
            ),
          );
        },
      },
      { requestRender } as unknown as TUI,
      cwd,
    );
    component.markExecutionStarted();
    expect(text(component)).toContain('△ · 0s');
    component.updateResult(
      {
        content: [{ type: 'text', text: 'partial error' }],
        isError: true,
      },
      true,
    );
    requestRender.mockClear();
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(1000);
    expect(requestRender).toHaveBeenCalledTimes(1);
    expect(text(component)).toContain('◭ · 1s');
    expect(text(component)).not.toContain('\uf00d');
    vi.advanceTimersByTime(1250);
    component.updateResult(
      {
        content: [{ type: 'text', text: 'done' }],
        isError: false,
      },
      false,
    );
    expect(text(component)).toContain('\uf00c · 2s · 1 line');
    expect(text(component).match(/\uf00c/g)).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
    requestRender.mockClear();
    vi.advanceTimersByTime(5000);
    expect(requestRender).not.toHaveBeenCalled();
    component.invalidate();
    expect(text(component)).toContain('\uf00c · 2s · 1 line');
    expect(vi.getTimerCount()).toBe(0);
  }, 30_000);

  it('replaces the kit on native reload and removes it when styling is disabled on reload', async () => {
    const session = await loadSession();
    const original = getRenderKit();
    await session.reload();
    expect(getRenderKit()).toBeDefined();
    expect(getRenderKit()).not.toBe(original);
    expect(text(toolComponent(session).component)).toContain('kit active');
    writeFileSync(
      join(agentDir, 'pi-thoth-theme.json'),
      JSON.stringify({
        tools: { enabled: false },
        statusLine: { enabled: false },
        welcome: { enabled: false },
      }),
    );
    await session.reload();
    expect(getRenderKit()).toBeUndefined();
    expect(text(toolComponent(session).component)).toContain('native fallback');
  }, 30_000);

  it('publishes nothing for a standalone headless SDK session, including reload', async () => {
    const session = await loadSession('theme first', false);
    expect(getRenderKit()).toBeUndefined();
    await session.extensionRunner.emit({ type: 'agent_end', messages: [] });
    await session.reload();
    expect(getRenderKit()).toBeUndefined();
    await session.extensionRunner.emit({
      type: 'session_shutdown',
      reason: 'quit',
    });
    expect(getRenderKit()).toBeUndefined();
  }, 30_000);

  it.each([
    ['default lean', undefined],
    ['theme-passthrough lean', ['@thoth-agents/pi-thoth-theme']],
  ] as const)(
    'preserves the parent kit and ticker across a real %s child start/end/shutdown',
    async (_kind, passthrough) => {
      const parent = await loadSession();
      const kit = getRenderKit();
      expect(kit).toBeDefined();
      // The runner checks the file before prompt() too, so seed a real SDK
      // session rather than leaving its creation retries blocked by fake time.
      const childSessionManager = SessionManager.create(
        cwd,
        join(root, 'child-sessions'),
      );
      childSessionManager.appendMessage({
        role: 'user',
        content: 'check kit lifecycle',
        timestamp: Date.now(),
      });
      const nestedSessionPath = childSessionManager.getSessionFile();
      expect(existsSync(nestedSessionPath ?? '')).toBe(true);
      vi.useFakeTimers({
        toFake: [
          'Date',
          'setInterval',
          'clearInterval',
          'setTimeout',
          'clearTimeout',
        ],
      });
      const { component, requestRender } = toolComponent(parent, 'bash');
      component.markExecutionStarted();
      expect(text(component)).toContain('△ · 0s');
      requestRender.mockClear();
      let childPrompts = 0;
      const prompt = vi
        .spyOn(AgentSession.prototype, 'prompt')
        .mockImplementation(async function (this: AgentSession) {
          childPrompts++;
          expect(this.extensionRunner.hasUI()).toBe(false);
          expect(this.extensionRunner.hasHandlers('session_start')).toBe(
            Boolean(passthrough),
          );
          // The child runner has already dispatched its (filtered) startup event.
          expect(getRenderKit()).toBe(kit);
          vi.advanceTimersByTime(1000);
          expect(requestRender).toHaveBeenCalledTimes(1);
          requestRender.mockClear();
          const message = {
            role: 'assistant',
            content: [{ type: 'text', text: 'done' }],
          } as AssistantMessage;
          this.agent.state.messages.push(message);
          // Mirror real prompt persistence so teardown does not wait on a
          // session file the stub would otherwise never create under fake time.
          this.sessionManager.appendMessage(message);
          expect(existsSync(this.sessionManager.getSessionFile() ?? '')).toBe(
            true,
          );
          await this.extensionRunner.emit({
            type: 'agent_end',
            messages: [message],
          });
          expect(getRenderKit()).toBe(kit);
          vi.advanceTimersByTime(1000);
          expect(requestRender).toHaveBeenCalledTimes(1);
          requestRender.mockClear();
        });
      try {
        await sdkSubagentRunner({
          definition: {
            name: 'kit-child',
            description: 'Offline kit lifecycle check',
            filePath: join(cwd, 'kit-child.md'),
            instructions: 'No network; check the headless lifecycle.',
            tools: ['read'],
          },
          task: 'check kit lifecycle',
          taskId: 'kit-child',
          cwd,
          nested_session_path: nestedSessionPath,
          ctx: {
            cwd,
            modelRuntime,
            settingsManager: parent.settingsManager,
            pi: {
              getActiveTools: () => ['read'],
              getAllTools: () => parent.getAllTools(),
            },
          },
          config: {
            timeout_ms: 10_000,
            stall_timeout_ms: 10_000,
            max_concurrency: 1,
            default_tools: ['read'],
            session_resources: 'lean',
            enable_ask_orchestrator: false,
            ...(passthrough ? { lifecycle_passthrough: [...passthrough] } : {}),
          },
          signal: new AbortController().signal,
          onActivity: (activity) => {
            if (activity.diagnostic) errors.push(activity.message);
          },
        });
      } finally {
        prompt.mockRestore();
      }
      expect(childPrompts).toBe(1);
      // Runner teardown has emitted the child's real shutdown callbacks.
      expect(getRenderKit()).toBe(kit);
      vi.advanceTimersByTime(1000);
      expect(requestRender).toHaveBeenCalledTimes(1);
      expect(text(component)).toContain('◮ · 3s');
      await parent.extensionRunner.emit({ type: 'agent_end', messages: [] });
      requestRender.mockClear();
      vi.advanceTimersByTime(1000);
      expect(requestRender).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
      expect(getRenderKit()).toBe(kit);
      await parent.extensionRunner.emit({
        type: 'session_shutdown',
        reason: 'quit',
      });
      expect(getRenderKit()).toBeUndefined();
    },
    30_000,
  );
});
