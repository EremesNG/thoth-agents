import { describe, expect, it, vi } from 'vitest';
import extension, {
  completionMessage,
  createSubagentsPanelKeyMatcher,
  createSubagentsWorkPanelProvider,
  renderSubagentCompletionMessage,
  resolveRegisteredToolDefinition,
  sendSubagentCompletionMessage,
} from '../index.js';
import * as configModule from '../src/config.js';
import * as errorMetadataModule from '../src/error-metadata.js';
import * as modelProfilesUiModule from '../src/model-profiles-ui.js';
import * as runnerModule from '../src/runner.js';
import * as threadViewModule from '../src/thread-view.js';
import * as toolsModule from '../src/tools.js';
import * as typesModule from '../src/types.js';
import * as uiModule from '../src/ui.js';

async function withIsolatedSubagentsConfig(
  callback: (workspaceDir: string) => void | Promise<void>,
  options: {
    globalConfig?: Record<string, unknown>;
    projectConfig?: Record<string, unknown>;
  } = {},
): Promise<void> {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-subagents-compat-'));
  const agentDir = path.join(root, 'agent');
  const workspaceDir = path.join(root, 'workspace');
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  const previousCwd = process.cwd();

  fs.mkdirSync(agentDir, { recursive: true });
  fs.mkdirSync(workspaceDir, { recursive: true });

  if (options.globalConfig) {
    fs.writeFileSync(
      path.join(agentDir, 'subagents.json'),
      JSON.stringify(options.globalConfig),
    );
  }

  if (options.projectConfig) {
    fs.mkdirSync(path.join(workspaceDir, '.pi'), { recursive: true });
    fs.writeFileSync(
      path.join(workspaceDir, '.pi', 'subagents.json'),
      JSON.stringify(options.projectConfig),
    );
  }

  process.env.PI_CODING_AGENT_DIR = agentDir;
  process.chdir(workspaceDir);

  try {
    await callback(workspaceDir);
  } finally {
    process.chdir(previousCwd);
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
    fs.rmSync(root, { recursive: true, force: true });
  }
}

describe('compatibility smoke', () => {
  it('preserves the root default export and named root exports', () => {
    expect(typeof extension).toBe('function');
    expect(typeof createSubagentsPanelKeyMatcher).toBe('function');
    expect(typeof createSubagentsWorkPanelProvider).toBe('function');
    expect(typeof resolveRegisteredToolDefinition).toBe('function');
    expect(typeof completionMessage).toBe('function');
    expect(typeof sendSubagentCompletionMessage).toBe('function');
    expect(typeof renderSubagentCompletionMessage).toBe('function');
  });

  it('preserves extension registration order and contract names with continuation disabled by default', async () => {
    await withIsolatedSubagentsConfig(() => {
      const calls: string[] = [];
      const shortcuts: string[] = [];
      const commands: string[] = [];
      const tools: string[] = [];
      const definitions: { name: string; exposure?: string }[] = [];
      const events: string[] = [];
      const pi = {
        registerMessageRenderer: vi.fn((name: string) => {
          calls.push(`renderer:${name}`);
        }),
        registerTool: vi.fn((tool: { name: string; exposure?: string }) => {
          calls.push(`tool:${tool.name}`);
          tools.push(tool.name);
          definitions.push(tool);
        }),
        on: vi.fn((name: string) => {
          calls.push(`event:${name}`);
          events.push(name);
        }),
        registerShortcut: vi.fn((name: string) => {
          calls.push(`shortcut:${name}`);
          shortcuts.push(name);
        }),
        registerCommand: vi.fn((name: string) => {
          calls.push(`command:${name}`);
          commands.push(name);
        }),
      };

      extension(pi);

      expect(calls.slice(0, 3)).toEqual([
        'renderer:subagent-completion',
        'renderer:subagent-attention',
        'renderer:subagent-question',
      ]);
      expect(tools).toEqual([
        'subagent_list_agents',
        'subagent_run',
        'subagent_status',
        'subagent_result',
        'subagent_list_tasks',
        'subagent_cancel',
        'subagent_send_message',
        'subagent_extend',
        'subagent_reply',
      ]);
      expect(events).toEqual([
        'turn_end',
        'agent_start',
        'message_start',
        'agent_settled',
        'session_start',
        'session_shutdown',
      ]);
      for (const tool of definitions) {
        expect(tool).toMatchObject({
          exposure: 'model-only',
          label: expect.any(String),
          description: expect.any(String),
          parameters: { type: 'object' },
          execute: expect.any(Function),
          renderShell: 'self',
          renderCall: expect.any(Function),
          renderResult: expect.any(Function),
        });
      }
      expect(shortcuts).toEqual(expect.arrayContaining(['ctrl+,', 'ctrl+h']));
      expect(commands).toEqual([
        'subagents',
        'subagents-history-compact',
        'subagents-model',
        'subagents-tools',
      ]);
    });
  });

  it('restores subagent_continue registration when continuation is explicitly enabled before extension initialization', async () => {
    await withIsolatedSubagentsConfig(
      () => {
        const tools: string[] = [];
        const definitions: { name: string; exposure?: string }[] = [];
        extension({
          registerMessageRenderer: () => undefined,
          registerTool: vi.fn((tool: { name: string; exposure?: string }) => {
            tools.push(tool.name);
            definitions.push(tool);
          }),
          on: () => undefined,
          registerShortcut: () => undefined,
          registerCommand: () => undefined,
        });
        expect(tools).toEqual([
          'subagent_list_agents',
          'subagent_run',
          'subagent_continue',
          'subagent_status',
          'subagent_result',
          'subagent_list_tasks',
          'subagent_cancel',
          'subagent_send_message',
          'subagent_extend',
          'subagent_reply',
        ]);
        expect(
          definitions.every((tool) => tool.exposure === 'model-only'),
        ).toBe(true);
      },
      { projectConfig: { enable_continue: true } },
    );
  });
});
