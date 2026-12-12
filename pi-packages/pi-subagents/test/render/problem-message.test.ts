import { describe, expect, it, vi } from 'vitest';
import extension from '../../src/extension/subagents-extension.js';
import { sendSubagentProblemMessage } from '../../src/render/problem-message.js';
import { installSubagentTestEnv } from '../helpers/subagent-test-helpers.js';

const env = installSubagentTestEnv('inline');
const keyHints = { keyText: () => 'ctrl+o' };

describe('problem message render', () => {
  it('renders themed boxed output without the automated marker', () => {
    const renderers = new Map<string, Function>();
    const pi = {
      registerTool: vi.fn(),
      registerShortcut: vi.fn(),
      registerCommand: vi.fn(),
      registerMessageRenderer: (n: string, r: Function) => renderers.set(n, r),
      on: vi.fn(),
      sendMessage: vi.fn(),
    };
    extension(pi as any);
    const report = ['line one', 'line two', 'line three', 'line four'].join(
      '\n',
    );
    sendSubagentProblemMessage(pi, 'task-1', 'wake-1', report);
    const payload = pi.sendMessage.mock.calls[0]![0];
    expect(payload.content).toContain('Automated system notification');
    const renderer = renderers.get('subagent-problem')!;
    const theme = { fg: (_n: string, t: string) => t };
    const out = (expanded: boolean) =>
      env.stripAnsi(
        renderer(payload, { ...keyHints, expanded }, theme)
          .render(100)
          .join('\n'),
      );
    const compact = out(false);
    expect(compact).toContain('[subagent] problem');
    expect(compact).toContain('task_id: task-1');
    expect(compact).toContain('line one');
    expect(compact).not.toContain('line four');
    expect(compact).toContain('ctrl+o to expand');
    const expanded = out(true);
    expect(expanded).toContain('line four');
    for (const text of [compact, expanded]) {
      expect(text).not.toContain('Automated system notification');
      expect(text).not.toContain('child input');
    }
  });

  it('recovers the report from content for messages saved without details.report', () => {
    const renderers = new Map<string, Function>();
    const pi = {
      registerTool: vi.fn(),
      registerShortcut: vi.fn(),
      registerCommand: vi.fn(),
      registerMessageRenderer: (n: string, r: Function) => renderers.set(n, r),
      on: vi.fn(),
      sendMessage: vi.fn(),
    };
    extension(pi as any);
    sendSubagentProblemMessage(pi, 'task-2', 'wake-2', 'legacy report');
    const payload = pi.sendMessage.mock.calls[0]![0];
    const legacy = {
      ...payload,
      details: { task_id: 'task-2', wake_id: 'wake-2' },
    };
    const theme = { fg: (_n: string, t: string) => t };
    const text = env.stripAnsi(
      renderers.get('subagent-problem')!(
        legacy,
        { ...keyHints, expanded: false },
        theme,
      )
        .render(100)
        .join('\n'),
    );
    expect(text).toContain('legacy report');
    expect(text).not.toContain('Automated system notification');
  });
});
