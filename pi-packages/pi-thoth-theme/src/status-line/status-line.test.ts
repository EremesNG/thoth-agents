import { sep } from 'node:path';
import {
  CustomEditor,
  createEventBus,
  type ExtensionAPI,
  type ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import {
  type Component,
  CURSOR_MARKER,
  renderFakeCursor,
  stripTerminalSequences,
  type TUI,
  visibleWidth,
} from '@earendil-works/pi-tui';
import {
  BACKGROUND_STATE_CHANNEL,
  BACKGROUND_STATE_REQUEST,
  type BackgroundTaskKind,
  type BackgroundTaskStatus,
  type BackgroundTaskSummary,
  onRequest,
  publish,
  SUBAGENTS_STATE_CHANNEL,
  SUBAGENTS_STATE_REQUEST,
  SUBAGENTS_USAGE_CHANNEL,
  SUBAGENTS_USAGE_CHANNEL_V2,
  SUBAGENTS_USAGE_REQUEST,
  type SubagentStatus,
  type SubagentsCounts,
  type SubagentTaskSummary,
} from '@thoth-agents/pi-core';
import { describe, expect, it, vi } from 'vitest';
import { decorateEditor } from '../input-box/decorate.ts';
import { createWorkingState } from '../input-box/state.ts';
import type { ThemeConfig } from '../shared/config.ts';
import { applyLiveSettings } from '../shared/live-settings.ts';
import { registerStatusLine } from './index.ts';

describe('registerStatusLine', () => {
  const defaultConfig: ThemeConfig = {
    icons: 'nerd',
    statusLine: { enabled: true },
    tools: { enabled: true },
    welcome: { enabled: true },
  };

  function createMocks(provider = 'anthropic') {
    const eventHandlers = new Map<string, Array<(event?: unknown) => void>>();
    const unsubs: Array<ReturnType<typeof vi.fn>> = [];
    const events = createEventBus();
    const emit = vi.spyOn(events, 'emit');

    const pi = {
      events,
      on: vi.fn((event: string, handler: (event?: unknown) => void) => {
        if (!eventHandlers.has(event)) {
          eventHandlers.set(event, []);
        }
        eventHandlers.get(event)?.push(handler);
        const unsub = vi.fn(() => {
          const handlers = eventHandlers.get(event);
          const index = handlers?.indexOf(handler) ?? -1;
          if (index >= 0) handlers?.splice(index, 1);
        });
        unsubs.push(unsub);
        return unsub;
      }),
    } as unknown as ExtensionAPI;

    let footerFactory: ((...args: unknown[]) => any) | undefined;
    const ui = {
      setFooter: vi.fn((factory: any) => {
        footerFactory = factory;
      }),
      setEditorComponent: vi.fn(),
    };

    const sessionManager = {
      getSessionId: vi.fn(() => 'parent-session'),
      getLeafId: vi.fn<() => string | null>(() => '1'),
      getEntries: vi.fn(() => [
        {
          type: 'message',
          id: '1',
          parentId: null,
          timestamp: '2026-10-02T10:00:00Z',
          message: {
            role: 'assistant',
            content: [{ type: 'text', text: 'hi' }],
            usage: {
              input: 10,
              output: 10,
              cacheRead: 0,
              cacheWrite: 0,
              totalTokens: 20,
              cost: {
                input: 0.1,
                output: 0.2,
                cacheRead: 0,
                cacheWrite: 0,
                total: 0.3,
              },
            },
          },
        },
      ]),
    };

    const ctx = {
      ui,
      cwd: '/workspace/project',
      model: { id: 'test-model', name: 'Test Model', provider },
      thinkingLevel: 'low',
      getContextUsage: vi.fn(() => ({
        percent: 25,
        tokens: 50000,
        contextWindow: 200000,
      })),
      sessionManager,
    } as unknown as ExtensionContext;

    const branchUnsub = vi.fn();
    const branchCallbacks: Array<() => void> = [];
    const footerData = {
      getGitBranch: vi.fn<() => string | null>(() => 'main'),
      getExtensionStatuses: vi.fn(() => new Map([['pkg', 'active']])),
      getAvailableProviderCount: vi.fn(() => 1),
      onBranchChange: vi.fn((cb: () => void) => {
        branchCallbacks.push(cb);
        return branchUnsub;
      }),
    };

    const tui = {
      requestRender: vi.fn(),
      getFocusedComponent: vi.fn<() => Component | undefined>(),
      terminal: { rows: 24 },
    };

    const theme = {
      fg: vi.fn((_token: string, text: string) => text),
    };

    return {
      pi,
      ctx,
      ui,
      eventHandlers,
      unsubs,
      events,
      emit,
      sessionManager,
      branchCallbacks,
      branchUnsub,
      footerData,
      tui,
      theme,
      getFooterFactory: () => footerFactory,
    };
  }

  function createFooter(
    mocks: ReturnType<typeof createMocks>,
    config = defaultConfig,
  ) {
    registerStatusLine(mocks.pi, mocks.ctx, config);
    const factory = mocks.getFooterFactory();
    if (!factory) throw new Error('Footer factory was not registered');
    return factory(mocks.tui, mocks.theme, mocks.footerData);
  }

  it('refreshes mounted same-width status glyphs after live settings without changing data', () => {
    const mocks = createMocks();
    const config = structuredClone(defaultConfig);
    const footer = createFooter(mocks, config);
    try {
      const initial = footer.render(200);
      applyLiveSettings(
        config,
        { icons: 'ascii' },
        { requestRender: mocks.tui.requestRender },
      );
      const updated = footer.render(200);
      expect(updated).not.toEqual(initial);
      expect(updated.join('\n')).toContain('^10 v10');
      applyLiveSettings(
        config,
        { icons: 'nerd' },
        { requestRender: mocks.tui.requestRender },
      );
      expect(footer.render(200)).toEqual(initial);
    } finally {
      footer.dispose();
    }
  });

  function publishUsage(
    events: ReturnType<typeof createEventBus>,
    sessionId: string,
    totalCost: number,
    runCount: number,
  ) {
    publish(events, SUBAGENTS_USAGE_CHANNEL, {
      source: '@thoth-agents/pi-subagents',
      sessionId,
      data: { totalCost, runCount },
    });
  }

  function publishSubagentState(
    events: ReturnType<typeof createEventBus>,
    sessionId: string,
    statuses: SubagentStatus[],
    details: Array<Partial<SubagentTaskSummary>> = [],
    history: SubagentTaskSummary[] = [],
  ) {
    const counts: SubagentsCounts = {
      queued: 0,
      running: 0,
      stopping: 0,
      completed: 0,
      failed: 0,
      cancelled: 0,
      interrupted: 0,
    };
    const tasks: SubagentTaskSummary[] = statuses.map((status, index) => ({
      id: `bg-${index}`,
      agent: 'worker',
      mode: 'background',
      status,
      createdAt: 0,
      ...details[index],
    }));
    tasks.push({
      id: 'foreground',
      agent: 'worker',
      mode: 'task',
      status: 'running',
      createdAt: 0,
    });
    for (const task of tasks) counts[task.status]++;
    publish(events, SUBAGENTS_STATE_CHANNEL, {
      source: '@thoth-agents/pi-subagents',
      sessionId,
      data: {
        tasks,
        history,
        counts,
        totals: { ...counts, total: tasks.length },
      },
    });
  }

  function publishBackgroundState(
    events: ReturnType<typeof createEventBus>,
    sessionId: string,
    items: Array<[BackgroundTaskKind, BackgroundTaskStatus]>,
    details: Array<Partial<BackgroundTaskSummary>> = [],
  ) {
    const counts = {
      running: 0,
      succeeded: 0,
      failed: 0,
      cancelled: 0,
      timed_out: 0,
    };
    const tasks = items.map(([kind, status], index) => {
      counts[status]++;
      return {
        id: `bg-${index}`,
        kind,
        status,
        createdAt: 0,
        startedAt: 0,
        ...details[index],
      };
    });
    publish(events, BACKGROUND_STATE_CHANNEL, {
      source: '@thoth-agents/pi-background-tasks',
      sessionId,
      data: { tasks, counts },
    });
  }

  function childEvents(mocks: ReturnType<typeof createMocks>) {
    return mocks.emit.mock.calls
      .filter(([channel]) => channel === 'task:subagent:lifecycle')
      .map(([, event]) => event);
  }

  it('bridges pending work from both sources into namespaced Orca child transitions', () => {
    vi.useFakeTimers();
    const mocks = createMocks();
    const sessionId = 'orca-transitions';
    mocks.sessionManager.getSessionId.mockReturnValue(sessionId);
    const component = createFooter(mocks);
    try {
      vi.advanceTimersByTime(0);
      publishSubagentState(
        mocks.events,
        sessionId,
        ['queued', 'running', 'stopping', 'completed'],
        [{ agent: 'explorer', displayName: 'Inspect state' }],
      );
      publishBackgroundState(
        mocks.events,
        sessionId,
        [
          ['process', 'running'],
          ['command_watch', 'running'],
          ['process', 'succeeded'],
        ],
        [{ name: 'Build project' }, { name: 'Wait for checks' }],
      );
      expect(childEvents(mocks)).toEqual([
        {
          id: 'thoth:subagent:bg-0',
          status: 'started',
          agent: 'explorer',
          description: 'Inspect state',
        },
        { id: 'thoth:subagent:bg-1', status: 'started', agent: 'worker' },
        { id: 'thoth:subagent:bg-2', status: 'started', agent: 'worker' },
        {
          id: 'thoth:bg:bg-0',
          status: 'started',
          agent: 'process',
          description: 'Build project',
        },
        {
          id: 'thoth:bg:bg-1',
          status: 'started',
          agent: 'watch',
          description: 'Wait for checks',
        },
      ]);
      mocks.emit.mockClear();
      publishSubagentState(mocks.events, sessionId, [
        'running',
        'stopping',
        'queued',
      ]);
      publishBackgroundState(mocks.events, sessionId, [
        ['process', 'running'],
        ['command_watch', 'running'],
      ]);
      publishSubagentState(mocks.events, 'other-session', []);
      publishBackgroundState(mocks.events, 'other-session', []);
      expect(childEvents(mocks)).toEqual([]);
      publishSubagentState(mocks.events, sessionId, []);
      publishBackgroundState(mocks.events, sessionId, []);
      expect(childEvents(mocks)).toEqual([
        { id: 'thoth:subagent:bg-0', status: 'completed' },
        { id: 'thoth:subagent:bg-1', status: 'completed' },
        { id: 'thoth:subagent:bg-2', status: 'completed' },
        { id: 'thoth:bg:bg-0', status: 'completed' },
        { id: 'thoth:bg:bg-1', status: 'completed' },
      ]);
    } finally {
      component.dispose();
      vi.useRealTimers();
    }
  });

  it.each<[SubagentStatus, string]>([
    ['completed', 'completed'],
    ['failed', 'failed'],
    ['cancelled', 'aborted'],
    ['interrupted', 'aborted'],
  ])('maps subagent terminal status %s to Orca %s', (status, expected) => {
    vi.useFakeTimers();
    const mocks = createMocks();
    const sessionId = `orca-subagent-${status}`;
    mocks.sessionManager.getSessionId.mockReturnValue(sessionId);
    const component = createFooter(mocks, {
      ...defaultConfig,
      inputBox: { enabled: false },
    });
    try {
      vi.advanceTimersByTime(0);
      publishSubagentState(mocks.events, sessionId, ['running']);
      mocks.emit.mockClear();
      publishSubagentState(mocks.events, sessionId, [status]);
      publishSubagentState(mocks.events, sessionId, [status]);
      expect(childEvents(mocks)).toEqual([
        { id: 'thoth:subagent:bg-0', status: expected },
      ]);
    } finally {
      component.dispose();
      vi.useRealTimers();
    }
  });

  it.each<[BackgroundTaskStatus, string]>([
    ['succeeded', 'completed'],
    ['failed', 'failed'],
    ['cancelled', 'aborted'],
    ['timed_out', 'failed'],
  ])('maps background terminal status %s to Orca %s', (status, expected) => {
    vi.useFakeTimers();
    const mocks = createMocks();
    const sessionId = `orca-background-${status}`;
    mocks.sessionManager.getSessionId.mockReturnValue(sessionId);
    const component = createFooter(mocks, {
      ...defaultConfig,
      inputBox: { enabled: false },
    });
    try {
      vi.advanceTimersByTime(0);
      publishBackgroundState(mocks.events, sessionId, [['process', 'running']]);
      mocks.emit.mockClear();
      publishBackgroundState(mocks.events, sessionId, [['process', status]]);
      publishBackgroundState(mocks.events, sessionId, [['process', status]]);
      expect(childEvents(mocks)).toEqual([
        { id: 'thoth:bg:bg-0', status: expected },
      ]);
    } finally {
      component.dispose();
      vi.useRealTimers();
    }
  });

  it('emits one start per live item with the input box disabled, without decorating or animating', () => {
    vi.useFakeTimers();
    const mocks = createMocks();
    const sessionId = 'orca-disabled-input';
    mocks.sessionManager.getSessionId.mockReturnValue(sessionId);
    const editor = createEditor(mocks);
    const nativeRender = editor.render;
    mocks.tui.getFocusedComponent.mockReturnValue(editor);
    const component = createFooter(mocks, {
      ...defaultConfig,
      inputBox: { enabled: false },
    });
    try {
      for (let i = 0; i < 2; i++) {
        publishSubagentState(mocks.events, sessionId, ['running']);
        publishBackgroundState(mocks.events, sessionId, [
          ['process', 'running'],
        ]);
      }
      vi.advanceTimersByTime(0);
      publishSubagentState(mocks.events, sessionId, ['running']);
      publishBackgroundState(mocks.events, sessionId, [['process', 'running']]);
      component.render(100);
      expect(childEvents(mocks)).toEqual([
        { id: 'thoth:subagent:bg-0', status: 'started', agent: 'worker' },
        { id: 'thoth:bg:bg-0', status: 'started', agent: 'process' },
      ]);
      expect(editor.render).toBe(nativeRender);
      expect(mocks.tui.getFocusedComponent).not.toHaveBeenCalled();
      expect(mocks.tui.requestRender).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(1);
    } finally {
      component.dispose();
      vi.useRealTimers();
    }
  });

  it('heartbeats each live Orca child with the same started payload every 30 seconds', () => {
    vi.useFakeTimers();
    const mocks = createMocks();
    const sessionId = 'orca-heartbeat';
    mocks.sessionManager.getSessionId.mockReturnValue(sessionId);
    const component = createFooter(mocks, {
      ...defaultConfig,
      inputBox: { enabled: false },
    });
    const started = [
      {
        id: 'thoth:subagent:bg-0',
        status: 'started',
        agent: 'explorer',
        description: 'Inspect state',
      },
      {
        id: 'thoth:bg:bg-0',
        status: 'started',
        agent: 'watch',
        description: 'Wait for checks',
      },
    ];
    try {
      publishSubagentState(
        mocks.events,
        sessionId,
        ['running'],
        [{ agent: 'explorer', displayName: 'Inspect state' }],
      );
      publishBackgroundState(
        mocks.events,
        sessionId,
        [['command_watch', 'running']],
        [{ name: 'Wait for checks' }],
      );
      vi.advanceTimersByTime(0);
      expect(childEvents(mocks)).toEqual(started);
      for (let heartbeat = 0; heartbeat < 5; heartbeat++) {
        mocks.emit.mockClear();
        vi.advanceTimersByTime(29_999);
        expect(childEvents(mocks)).toEqual([]);
        vi.advanceTimersByTime(1);
        expect(childEvents(mocks)).toEqual(started);
      }
    } finally {
      component.dispose();
      vi.useRealTimers();
    }
  });

  it('heartbeats the latest details without restarting the live child or cadence', () => {
    vi.useFakeTimers();
    const mocks = createMocks();
    const sessionId = 'orca-heartbeat-details';
    mocks.sessionManager.getSessionId.mockReturnValue(sessionId);
    const component = createFooter(mocks, {
      ...defaultConfig,
      inputBox: { enabled: false },
    });
    try {
      vi.advanceTimersByTime(0);
      publishSubagentState(
        mocks.events,
        sessionId,
        ['queued'],
        [{ displayName: 'Queued inspection' }],
      );
      publishBackgroundState(
        mocks.events,
        sessionId,
        [['process', 'running']],
        [{ name: 'Starting checks' }],
      );
      vi.advanceTimersByTime(15_000);
      mocks.emit.mockClear();
      publishSubagentState(
        mocks.events,
        sessionId,
        ['running'],
        [{ agent: 'explorer', displayName: 'Inspecting state' }],
      );
      publishBackgroundState(mocks.events, sessionId, [['process', 'running']]);
      expect(childEvents(mocks)).toEqual([]);
      vi.advanceTimersByTime(15_000);
      expect(childEvents(mocks)).toEqual([
        {
          id: 'thoth:subagent:bg-0',
          status: 'started',
          agent: 'explorer',
          description: 'Inspecting state',
        },
        { id: 'thoth:bg:bg-0', status: 'started', agent: 'process' },
      ]);
    } finally {
      component.dispose();
      vi.useRealTimers();
    }
  });

  it('stops heartbeats as children finish and restarts only when new work appears', () => {
    vi.useFakeTimers();
    const mocks = createMocks();
    const sessionId = 'orca-heartbeat-terminal';
    mocks.sessionManager.getSessionId.mockReturnValue(sessionId);
    const component = createFooter(mocks, {
      ...defaultConfig,
      inputBox: { enabled: false },
    });
    try {
      vi.advanceTimersByTime(0);
      expect(vi.getTimerCount()).toBe(0);
      publishSubagentState(mocks.events, sessionId, ['running']);
      publishBackgroundState(mocks.events, sessionId, [['process', 'running']]);
      publishSubagentState(mocks.events, sessionId, ['failed']);
      mocks.emit.mockClear();
      vi.advanceTimersByTime(30_000);
      expect(childEvents(mocks)).toEqual([
        { id: 'thoth:bg:bg-0', status: 'started', agent: 'process' },
      ]);
      publishBackgroundState(mocks.events, sessionId, [
        ['process', 'succeeded'],
      ]);
      mocks.emit.mockClear();
      expect(vi.getTimerCount()).toBe(0);
      vi.advanceTimersByTime(90_000);
      expect(childEvents(mocks)).toEqual([]);
      publishSubagentState(
        mocks.events,
        sessionId,
        ['queued'],
        [{ id: 'next' }],
      );
      expect(childEvents(mocks)).toEqual([
        { id: 'thoth:subagent:next', status: 'started', agent: 'worker' },
      ]);
      mocks.emit.mockClear();
      vi.advanceTimersByTime(30_000);
      expect(childEvents(mocks)).toEqual([
        { id: 'thoth:subagent:next', status: 'started', agent: 'worker' },
      ]);
    } finally {
      component.dispose();
      vi.useRealTimers();
    }
  });

  it('restarts the heartbeat lease when rebinding a session with announced children', () => {
    vi.useFakeTimers();
    const mocks = createMocks();
    const sessionId = 'orca-heartbeat-rebind';
    mocks.sessionManager.getSessionId.mockReturnValue(sessionId);
    const offSubagents = onRequest(mocks.events, SUBAGENTS_STATE_REQUEST, {
      onRequest: () =>
        publishSubagentState(mocks.events, sessionId, ['running']),
    });
    const component = createFooter(mocks, {
      ...defaultConfig,
      inputBox: { enabled: false },
    });
    try {
      vi.advanceTimersByTime(0);
      vi.advanceTimersByTime(15_000);
      mocks.emit.mockClear();
      for (const handler of [
        ...(mocks.eventHandlers.get('session_start') ?? []),
      ])
        handler();
      expect(childEvents(mocks)).toEqual([]);
      vi.advanceTimersByTime(29_999);
      expect(childEvents(mocks)).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(childEvents(mocks)).toEqual([
        { id: 'thoth:subagent:bg-0', status: 'started', agent: 'worker' },
      ]);
      expect(vi.getTimerCount()).toBe(1);
    } finally {
      component.dispose();
      offSubagents();
      vi.useRealTimers();
    }
  });

  it.each([
    false,
    true,
  ])('emits no Orca child events after disposal (children announced: %s)', (announced) => {
    vi.useFakeTimers();
    const mocks = createMocks();
    const sessionId = `orca-heartbeat-dispose-${announced}`;
    mocks.sessionManager.getSessionId.mockReturnValue(sessionId);
    const component = createFooter(mocks, {
      ...defaultConfig,
      inputBox: { enabled: false },
    });
    try {
      publishSubagentState(mocks.events, sessionId, ['running']);
      publishBackgroundState(mocks.events, sessionId, [['process', 'running']]);
      if (announced) {
        vi.advanceTimersByTime(30_000);
        expect(childEvents(mocks)).toHaveLength(4);
      }
      component.dispose();
      mocks.emit.mockClear();
      vi.advanceTimersByTime(150_000);
      expect(childEvents(mocks)).toEqual([]);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      component.dispose();
      vi.useRealTimers();
    }
  });

  it('does not leak a heartbeat when a lifecycle consumer disposes the footer', () => {
    vi.useFakeTimers();
    const mocks = createMocks();
    const sessionId = 'orca-heartbeat-dispose-during-start';
    mocks.sessionManager.getSessionId.mockReturnValue(sessionId);
    const component = createFooter(mocks, {
      ...defaultConfig,
      inputBox: { enabled: false },
    });
    const offLifecycle = mocks.events.on('task:subagent:lifecycle', () =>
      component.dispose(),
    );
    try {
      vi.advanceTimersByTime(0);
      publishSubagentState(mocks.events, sessionId, ['running']);
      expect(childEvents(mocks)).toHaveLength(1);
      expect(vi.getTimerCount()).toBe(0);
      mocks.emit.mockClear();
      vi.advanceTimersByTime(90_000);
      expect(childEvents(mocks)).toEqual([]);
    } finally {
      component.dispose();
      offLifecycle();
      vi.useRealTimers();
    }
  });

  it('retains announced ids across module reload and reconciles items that ended meanwhile', async () => {
    vi.useFakeTimers();
    const mocks = createMocks();
    const sessionId = 'orca-reload';
    mocks.sessionManager.getSessionId.mockReturnValue(sessionId);
    const offSubagents = onRequest(mocks.events, SUBAGENTS_STATE_REQUEST, {
      onRequest: () =>
        publishSubagentState(mocks.events, sessionId, ['running']),
    });
    let backgroundRunning = true;
    const offBackground = onRequest(mocks.events, BACKGROUND_STATE_REQUEST, {
      onRequest: () =>
        publishBackgroundState(
          mocks.events,
          sessionId,
          backgroundRunning ? [['process', 'running']] : [],
        ),
    });
    const first = createFooter(mocks, {
      ...defaultConfig,
      inputBox: { enabled: false },
    });
    let reloaded: ReturnType<typeof createFooter> | undefined;
    try {
      expect(childEvents(mocks)).toEqual([]);
      vi.advanceTimersByTime(0);
      expect(childEvents(mocks)).toHaveLength(2);
      first.dispose();
      mocks.emit.mockClear();
      vi.advanceTimersByTime(90_000);
      expect(childEvents(mocks)).toEqual([]);
      expect(vi.getTimerCount()).toBe(0);
      backgroundRunning = false;
      mocks.emit.mockClear();
      vi.resetModules();
      const { registerStatusLine: registerReloaded } = await import(
        './index.ts'
      );
      registerReloaded(mocks.pi, mocks.ctx, {
        ...defaultConfig,
        inputBox: { enabled: false },
      });
      const factory = mocks.getFooterFactory();
      if (!factory) throw new Error('Footer factory was not registered');
      reloaded = factory(mocks.tui, mocks.theme, mocks.footerData);
      expect(childEvents(mocks)).toEqual([]);
      vi.advanceTimersByTime(0);
      expect(childEvents(mocks)).toEqual([
        { id: 'thoth:bg:bg-0', status: 'completed' },
      ]);
      mocks.emit.mockClear();
      vi.advanceTimersByTime(30_000);
      expect(childEvents(mocks)).toEqual([
        { id: 'thoth:subagent:bg-0', status: 'started', agent: 'worker' },
      ]);
      mocks.emit.mockClear();
      publishSubagentState(mocks.events, sessionId, ['interrupted']);
      expect(childEvents(mocks)).toEqual([
        { id: 'thoth:subagent:bg-0', status: 'aborted' },
      ]);
    } finally {
      first.dispose();
      reloaded?.dispose();
      offSubagents();
      offBackground();
      vi.useRealTimers();
    }
  });

  it('reconciles remembered children only after Orca restores a returning session', () => {
    vi.useFakeTimers();
    const mocks = createMocks();
    const firstSession = 'orca-switch-first';
    const nextSession = 'orca-switch-next';
    mocks.sessionManager.getSessionId.mockReturnValue(firstSession);
    let firstRunning = true;
    const offSubagents = onRequest(mocks.events, SUBAGENTS_STATE_REQUEST, {
      onRequest: ({ sessionId }) =>
        publishSubagentState(
          mocks.events,
          sessionId,
          sessionId === firstSession && firstRunning ? ['running'] : [],
        ),
    });
    const offBackground = onRequest(mocks.events, BACKGROUND_STATE_REQUEST, {
      onRequest: ({ sessionId }) =>
        publishBackgroundState(
          mocks.events,
          sessionId,
          sessionId === firstSession
            ? firstRunning
              ? [['process', 'running']]
              : []
            : [['command_watch', 'running']],
          [{ id: sessionId === firstSession ? 'bg-0' : 'other-bg' }],
        ),
    });
    const active = new Set<string>();
    const parked = new Map<string, Set<string>>();
    let previousSession = firstSession;
    const offLifecycle = mocks.events.on('task:subagent:lifecycle', (data) => {
      const event = data as { id: string; status: string };
      if (event.status === 'started') active.add(event.id);
      else active.delete(event.id);
    });
    const component = createFooter(mocks, {
      ...defaultConfig,
      inputBox: { enabled: false },
    });
    const offOrca = mocks.pi.on('session_start', () => {
      parked.set(previousSession, new Set(active));
      active.clear();
      const current = mocks.sessionManager.getSessionId();
      for (const id of parked.get(current) ?? []) active.add(id);
      previousSession = current;
    });
    const switchTo = (sessionId: string) => {
      mocks.sessionManager.getSessionId.mockReturnValue(sessionId);
      for (const handler of [
        ...(mocks.eventHandlers.get('session_start') ?? []),
      ])
        handler();
    };
    try {
      vi.advanceTimersByTime(0);
      expect([...active]).toEqual(['thoth:subagent:bg-0', 'thoth:bg:bg-0']);
      vi.advanceTimersByTime(15_000);
      mocks.emit.mockClear();
      switchTo(nextSession);
      expect(childEvents(mocks)).toEqual([]);
      expect([...active]).toEqual([]);
      vi.advanceTimersByTime(0);
      expect(childEvents(mocks)).toEqual([
        { id: 'thoth:bg:other-bg', status: 'started', agent: 'watch' },
      ]);
      firstRunning = false;
      mocks.emit.mockClear();
      publishSubagentState(mocks.events, firstSession, []);
      publishBackgroundState(mocks.events, firstSession, []);
      vi.advanceTimersByTime(29_999);
      expect(childEvents(mocks)).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(childEvents(mocks)).toEqual([
        { id: 'thoth:bg:other-bg', status: 'started', agent: 'watch' },
      ]);
      mocks.emit.mockClear();
      switchTo(firstSession);
      expect(childEvents(mocks)).toEqual([]);
      expect([...active]).toEqual(['thoth:subagent:bg-0', 'thoth:bg:bg-0']);
      vi.advanceTimersByTime(0);
      expect(childEvents(mocks)).toEqual([
        { id: 'thoth:subagent:bg-0', status: 'completed' },
        { id: 'thoth:bg:bg-0', status: 'completed' },
      ]);
      expect([...active]).toEqual([]);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      component.dispose();
      offSubagents();
      offBackground();
      offLifecycle();
      offOrca();
      vi.useRealTimers();
    }
  });

  it('uses retained subagent history for terminal outcomes without treating history as live', () => {
    vi.useFakeTimers();
    const mocks = createMocks();
    const sessionId = 'orca-history';
    mocks.sessionManager.getSessionId.mockReturnValue(sessionId);
    const component = createFooter(mocks, {
      ...defaultConfig,
      inputBox: { enabled: false },
    });
    try {
      vi.advanceTimersByTime(0);
      publishSubagentState(mocks.events, sessionId, ['running']);
      mocks.emit.mockClear();
      publishSubagentState(
        mocks.events,
        sessionId,
        [],
        [],
        [
          {
            id: 'bg-0',
            agent: 'worker',
            mode: 'background',
            status: 'failed',
            createdAt: 0,
          },
          {
            id: 'history-only',
            agent: 'worker',
            mode: 'background',
            status: 'running',
            createdAt: 0,
          },
        ],
      );
      expect(childEvents(mocks)).toEqual([
        { id: 'thoth:subagent:bg-0', status: 'failed' },
      ]);
    } finally {
      component.dispose();
      vi.useRealTimers();
    }
  });

  it.each([
    'dispose',
    'dispose-active',
    'session_shutdown',
  ])('cancels child reconciliation and ignores snapshots after %s', (event) => {
    vi.useFakeTimers();
    const mocks = createMocks();
    const sessionId = `orca-disposed-${event}`;
    mocks.sessionManager.getSessionId.mockReturnValue(sessionId);
    const component = createFooter(mocks, {
      ...defaultConfig,
      inputBox: { enabled: false },
    });
    const queued = [...(mocks.eventHandlers.get('session_start') ?? [])];
    try {
      publishSubagentState(mocks.events, sessionId, ['running']);
      publishBackgroundState(mocks.events, sessionId, [['process', 'running']]);
      expect(vi.getTimerCount()).toBe(1);
      if (event === 'dispose-active') vi.advanceTimersByTime(0);
      if (event !== 'session_shutdown') component.dispose();
      else
        for (const handler of [...(mocks.eventHandlers.get(event) ?? [])])
          handler();
      mocks.emit.mockClear();
      for (const handler of queued) handler();
      publishSubagentState(mocks.events, sessionId, ['running']);
      publishBackgroundState(mocks.events, sessionId, [['process', 'running']]);
      vi.advanceTimersByTime(0);
      expect(childEvents(mocks)).toEqual([]);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      component.dispose();
      vi.useRealTimers();
    }
  });

  it('stops emitting if a child lifecycle listener disposes the footer during reconciliation', () => {
    vi.useFakeTimers();
    const mocks = createMocks();
    const sessionId = 'orca-disposed-during-emit';
    mocks.sessionManager.getSessionId.mockReturnValue(sessionId);
    const component = createFooter(mocks, {
      ...defaultConfig,
      inputBox: { enabled: false },
    });
    const offLifecycle = mocks.events.on('task:subagent:lifecycle', () =>
      component.dispose(),
    );
    try {
      publishSubagentState(mocks.events, sessionId, ['running', 'running']);
      publishBackgroundState(mocks.events, sessionId, [['process', 'running']]);
      vi.advanceTimersByTime(0);
      expect(childEvents(mocks)).toEqual([
        { id: 'thoth:subagent:bg-0', status: 'started', agent: 'worker' },
      ]);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      component.dispose();
      offLifecycle();
      vi.useRealTimers();
    }
  });

  /** Plain top/bottom borders of a decorated editor at `width`. */
  function borders(
    editor: { render(width: number): readonly string[] },
    width: number,
  ) {
    const lines = editor.render(width).map(stripTerminalSequences);
    return {
      top: lines[0],
      bottom: lines.find((line) => line.startsWith('╰')) ?? '',
    };
  }

  it.each([
    {
      mode: 'ascii' as const,
      before: '$1.000 (sub) | ^10 v10 | cache 0% | — tok/s',
      after: '$0.500 | ^10 v10 | cache 0% | — tok/s',
      narrow: '$0.500',
    },
    {
      mode: 'nerd' as const,
      before:
        '\uf155 1.000 (sub) · \uf06210 \uf06310 · \u{f01bc} 0% · \u{f04c5} — tok/s',
      after:
        '\uf155 0.500 · \uf06210 \uf06310 · \u{f01bc} 0% · \u{f04c5} — tok/s',
      narrow: '\uf155 0.500',
    },
  ])('preserves literal footer bytes across current-provider changes and cumulative snapshot replacement ($mode)', ({
    mode,
    before,
    after,
    narrow,
  }) => {
    const mocks = createMocks('claude-bridge');
    const component = createFooter(mocks, { ...defaultConfig, icons: mode });
    try {
      publishUsage(mocks.events, 'parent-session', 0.7, 1);
      expect(component.render(120)).toEqual([before]);
      publishUsage(mocks.events, 'parent-session', 0.2, 2);
      const currentModel = mocks.ctx.model;
      if (!currentModel) throw new Error('Missing fixture model');
      mocks.ctx.model = { ...currentModel, provider: 'anthropic' };
      for (const handler of mocks.eventHandlers.get('model_select') ?? [])
        handler();
      expect(component.render(120)).toEqual([after]);
      expect(component.render(9)).toEqual([narrow]);
    } finally {
      component.dispose();
    }
  });

  it('sets the footer without registering an editor factory', () => {
    const mocks = createMocks();
    registerStatusLine(mocks.pi, mocks.ctx, defaultConfig);

    expect(mocks.ui.setFooter).toHaveBeenCalledTimes(1);
    expect(mocks.ui.setEditorComponent).not.toHaveBeenCalled();
  });

  it('provides the shared snapshot before the first footer or editor render', () => {
    const mocks = createMocks('claude-bridge');
    const component = createFooter(mocks);
    try {
      const snapshot = component.getStatusSnapshot();
      expect(snapshot).toMatchObject({
        modelName: 'Test Model',
        modelId: 'test-model',
        thinkingLevel: 'low',
        gitBranch: 'main',
        cwd: '/workspace/project',
        contextTokens: 50000,
        contextPercent: 25,
        contextWindow: 200000,
        cost: 0.3,
        subagentUsage: undefined,
        isSubscription: true,
        tokenTotals: { input: 10, output: 10, cacheRead: 0, cacheWrite: 0 },
        tokensPerSecond: null,
      });
      component.render(120);
      expect(component.getStatusSnapshot()).toBe(snapshot);
      expect(mocks.sessionManager.getEntries).toHaveBeenCalledTimes(1);
      expect(mocks.ui.setEditorComponent).not.toHaveBeenCalled();
    } finally {
      component.dispose();
    }
  });

  function createEditor(mocks: ReturnType<typeof createMocks>) {
    const plain = (text: string) => text;
    const editor = new CustomEditor(
      mocks.tui as unknown as TUI,
      {
        borderColor: plain,
        selectList: {
          selectedPrefix: plain,
          selectedText: plain,
          description: plain,
          scrollInfo: plain,
          noMatch: plain,
        },
      },
      { matches: () => false } as unknown as ConstructorParameters<
        typeof CustomEditor
      >[2],
      { embedWorkingStatus: true },
    );
    editor.focused = true;
    return editor;
  }

  it('refreshes the decorator snapshot and invalidates the footer cache on thinking changes before footer rendering', () => {
    const mocks = createMocks();
    const editor = createEditor(mocks);
    mocks.tui.getFocusedComponent.mockReturnValue(editor);
    const component = createFooter(mocks);
    const unusedWorking = createWorkingState(() => {});
    try {
      const initial = component.render(120);
      const decoration = decorateEditor(editor, {
        theme: mocks.theme,
        working: unusedWorking,
      });
      mocks.ctx.thinkingLevel = 'high';
      mocks.tui.requestRender.mockClear();
      for (const handler of mocks.eventHandlers.get('thinking_level_select') ??
        [])
        handler();
      expect(decoration?.getStatusSnapshot()?.thinkingLevel).toBe('high');
      expect(mocks.tui.requestRender).toHaveBeenCalledTimes(1);
      editor.render(120);
      const changed = component.render(120);
      expect(changed).toBe(initial);
      expect(borders(editor, 120).bottom).toContain(
        '\u{f06a9} Test Model · \u{f09d1} high',
      );
      expect(changed[0]).not.toContain('◐');

      // A refresh must invalidate presentation even when data is unchanged.
      mocks.theme.fg.mockImplementation((token, text) =>
        token === 'accent' ? `<accent:${text}>` : text,
      );
      for (const handler of mocks.eventHandlers.get('thinking_level_select') ??
        [])
        handler();
      expect(component.render(120)[0]).toContain('<accent:\uf155 0.300>');
    } finally {
      component.dispose();
      unusedWorking.dispose();
    }
  });

  it.each([
    'model_select',
    'thinking_level_select',
    'branch_change',
    'message_end',
    'turn_end',
    'session_compact',
    'agent_start',
    'agent_end',
  ])('requests border/footer refresh and invalidates cached presentation on %s', (event) => {
    vi.useFakeTimers();
    const mocks = createMocks();
    const component = createFooter(mocks);
    try {
      component.render(120);
      mocks.tui.requestRender.mockClear();
      mocks.theme.fg.mockImplementation((token, text) =>
        token === 'accent' ? `<new:${text}>` : text,
      );
      const callbacks =
        event === 'branch_change'
          ? mocks.branchCallbacks
          : (mocks.eventHandlers.get(event) ?? []);
      expect(callbacks.length).toBeGreaterThan(0);
      for (const handler of callbacks) handler();
      expect(mocks.tui.requestRender).toHaveBeenCalled();
      expect(component.render(120)[0]).toContain('<new:\uf155 0.300>');
    } finally {
      component.dispose();
      expect(vi.getTimerCount()).toBe(0);
      vi.useRealTimers();
    }
  });

  it('animates working status on the shared clock, preserves native retry, and cleans up lifecycle ownership', () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const mocks = createMocks();
    const editor = createEditor(mocks);
    const originalRender = editor.render;
    mocks.tui.getFocusedComponent.mockReturnValue(editor);
    const component = createFooter(mocks);
    const attach = (kind: string, text: string) => {
      editor.setWorkingStatusIndicator({
        kind,
        renderInBorder: () => text,
      } as unknown as Parameters<CustomEditor['setWorkingStatusIndicator']>[0]);
    };
    try {
      const footer = component.render(80);
      attach('working', '◭ working…');
      const queuedStart = [...(mocks.eventHandlers.get('agent_start') ?? [])];
      for (const handler of queuedStart) handler();
      expect(stripTerminalSequences(editor.render(80)[0])).toContain(
        '◭ working… · 0s',
      );
      mocks.tui.requestRender.mockClear();
      vi.advanceTimersByTime(2499);
      expect(mocks.tui.requestRender).toHaveBeenCalledTimes(24);
      vi.advanceTimersByTime(1);
      expect(stripTerminalSequences(editor.render(80)[0])).toContain(
        '◭ working… · 2s',
      );
      expect(mocks.tui.requestRender).toHaveBeenCalledTimes(25);
      expect(component.render(80)).toBe(footer);
      expect(mocks.sessionManager.getEntries).toHaveBeenCalledTimes(1);
      attach('retry', 'retrying…');
      expect(editor.render(80)[0]).toContain('retrying…');
      expect(editor.render(80)[0]).not.toContain('2s');
      editor.setWorkingStatusIndicator(undefined);
      for (const handler of mocks.eventHandlers.get('agent_end') ?? [])
        handler();
      expect(editor.render(80)[0]).toContain('▲ ready');
      expect(vi.getTimerCount()).toBe(0);

      for (const handler of queuedStart) handler();
      component.dispose();
      mocks.tui.requestRender.mockClear();
      for (const handler of queuedStart) handler();
      vi.advanceTimersByTime(3000);
      expect(vi.getTimerCount()).toBe(0);
      expect(mocks.tui.requestRender).not.toHaveBeenCalled();
      expect(editor.render).toBe(originalRender);
      expect(mocks.eventHandlers.get('agent_start')).toEqual([]);
      expect(mocks.eventHandlers.get('agent_end')).toEqual([]);
      for (const unsub of mocks.unsubs) expect(unsub).toHaveBeenCalledTimes(1);
    } finally {
      component.dispose();
      vi.useRealTimers();
    }
  });

  it('keeps animating pending subagents, processes and watches after agent_end until both sources settle', () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const mocks = createMocks();
    const editor = createEditor(mocks);
    mocks.tui.getFocusedComponent.mockReturnValue(editor);
    const component = createFooter(mocks);
    try {
      component.render(100);
      for (const handler of mocks.eventHandlers.get('agent_start') ?? [])
        handler();
      editor.setWorkingStatusIndicator({
        kind: 'working',
        renderInBorder: () => '△ working…',
      } as unknown as Parameters<CustomEditor['setWorkingStatusIndicator']>[0]);
      const native = editor.render(100)[0];
      publishSubagentState(mocks.events, 'parent-session', [
        'queued',
        'running',
        'stopping',
        'completed',
        'failed',
        'cancelled',
        'interrupted',
      ]);
      publishBackgroundState(mocks.events, 'parent-session', [
        ['process', 'running'],
        ['command_watch', 'running'],
        ['process', 'succeeded'],
        ['process', 'failed'],
        ['process', 'cancelled'],
        ['command_watch', 'timed_out'],
      ]);
      expect(editor.render(100)[0]).toBe(native);
      editor.setWorkingStatusIndicator(undefined);
      for (const handler of mocks.eventHandlers.get('agent_end') ?? [])
        handler();
      vi.advanceTimersByTime(0);
      const first = editor.render(100)[0];
      expect(stripTerminalSequences(first)).toContain('working… · 5 bg');
      expect(vi.getTimerCount()).toBe(2); // Animation and Orca lease heartbeat.
      mocks.tui.requestRender.mockClear();
      vi.advanceTimersByTime(250);
      expect(mocks.tui.requestRender).toHaveBeenCalledTimes(2);
      expect(editor.render(100)[0]).not.toBe(first);
      expect(borders(editor, 100).top).toContain('working… · 5 bg');
      publishSubagentState(mocks.events, 'parent-session', ['completed']);
      expect(borders(editor, 100).top).toContain('working… · 2 bg');
      publishBackgroundState(mocks.events, 'parent-session', [
        ['command_watch', 'succeeded'],
      ]);
      expect(borders(editor, 100).top).toContain('▲ ready');
      expect(vi.getTimerCount()).toBe(0);
      mocks.tui.requestRender.mockClear();
      vi.advanceTimersByTime(500);
      expect(mocks.tui.requestRender).not.toHaveBeenCalled();
    } finally {
      component.dispose();
      vi.useRealTimers();
    }
  });

  it('requests both initial snapshots after subscribing and rebinds pending work to the current session', () => {
    vi.useFakeTimers();
    const mocks = createMocks();
    const editor = createEditor(mocks);
    mocks.tui.getFocusedComponent.mockReturnValue(editor);
    const offSubagents = onRequest(mocks.events, SUBAGENTS_STATE_REQUEST, {
      onRequest: ({ sessionId }) =>
        publishSubagentState(mocks.events, sessionId, ['running']),
    });
    const offBackground = onRequest(mocks.events, BACKGROUND_STATE_REQUEST, {
      onRequest: ({ sessionId }) =>
        publishBackgroundState(mocks.events, sessionId, [
          ['command_watch', 'running'],
        ]),
    });
    const component = createFooter(mocks);
    try {
      component.render(100);
      expect(borders(editor, 100).top).toContain('working… · 2 bg');
      for (const sessionId of ['parent-session', 'next-session']) {
        if (sessionId === 'next-session') {
          mocks.sessionManager.getSessionId.mockReturnValue(sessionId);
          for (const handler of mocks.eventHandlers.get('session_start') ?? [])
            handler();
        }
        for (const channel of [
          SUBAGENTS_STATE_REQUEST,
          BACKGROUND_STATE_REQUEST,
        ]) {
          expect(mocks.emit).toHaveBeenCalledWith(channel.name, {
            v: channel.version,
            source: '@thoth-agents/pi-thoth-theme',
            sessionId,
            at: expect.any(Number),
            data: {},
          });
        }
        expect(borders(editor, 100).top).toContain('working… · 2 bg');
        mocks.tui.requestRender.mockClear();
        publishSubagentState(mocks.events, 'other-session', []);
        publishBackgroundState(mocks.events, 'other-session', []);
        expect(mocks.tui.requestRender).not.toHaveBeenCalled();
        expect(borders(editor, 100).top).toContain('working… · 2 bg');
      }
      publishSubagentState(mocks.events, 'parent-session', []);
      publishBackgroundState(mocks.events, 'parent-session', []);
      expect(borders(editor, 100).top).toContain('working… · 2 bg');
      mocks.sessionManager.getSessionId.mockReturnValue('empty-session');
      offSubagents();
      offBackground();
      for (const handler of mocks.eventHandlers.get('session_start') ?? [])
        handler();
      expect(borders(editor, 100).top).toContain('▲ ready');
      vi.advanceTimersByTime(0);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      component.dispose();
      offSubagents();
      offBackground();
      vi.useRealTimers();
    }
  });

  it('releases pending-work subscriptions and animation on session shutdown', () => {
    vi.useFakeTimers();
    const mocks = createMocks();
    const component = createFooter(mocks);
    try {
      vi.advanceTimersByTime(0);
      publishBackgroundState(mocks.events, 'parent-session', [
        ['process', 'running'],
      ]);
      expect(vi.getTimerCount()).toBe(2); // Animation and Orca lease heartbeat.
      for (const handler of [
        ...(mocks.eventHandlers.get('session_shutdown') ?? []),
      ])
        handler();
      mocks.tui.requestRender.mockClear();
      publishSubagentState(mocks.events, 'parent-session', ['running']);
      publishBackgroundState(mocks.events, 'parent-session', [
        ['process', 'running'],
      ]);
      vi.advanceTimersByTime(500);
      expect(vi.getTimerCount()).toBe(0);
      expect(mocks.tui.requestRender).not.toHaveBeenCalled();
      for (const unsub of mocks.unsubs) expect(unsub).toHaveBeenCalledTimes(1);
    } finally {
      component.dispose();
      vi.useRealTimers();
    }
  });

  it('discovers focus before cache hits and decorates each replacement once while preserving the footer', () => {
    const mocks = createMocks();
    const overlay = { render: () => ['other focus'], invalidate() {} };
    mocks.tui.getFocusedComponent.mockReturnValue(overlay);
    const component = createFooter(mocks);
    const footer = component.render(80);
    expect(footer).toHaveLength(1);
    const first = createEditor(mocks);
    const originalFirstRender = first.render;
    mocks.tui.getFocusedComponent.mockReturnValue(first);
    expect(component.render(80)).toBe(footer);
    expect(mocks.tui.requestRender).toHaveBeenCalledTimes(1);
    expect(mocks.tui.getFocusedComponent()).toBe(first);
    const decoratedFirstRender = first.render;
    expect(decoratedFirstRender).not.toBe(originalFirstRender);
    expect(first.render(80)[0]).toContain('╭─ ▲ ready');
    expect(component.render(80)).toBe(footer);
    expect(first.render).toBe(decoratedFirstRender);

    mocks.tui.getFocusedComponent.mockReturnValue(overlay);
    expect(component.render(80)).toBe(footer);
    expect(component.render(80)).toBe(footer);
    expect(mocks.tui.requestRender).toHaveBeenCalledTimes(1);

    const replacement = createEditor(mocks);
    const originalReplacementRender = replacement.render;
    mocks.tui.getFocusedComponent.mockReturnValue(replacement);
    expect(component.render(80)).toBe(footer);
    expect(mocks.tui.requestRender).toHaveBeenCalledTimes(2);
    expect(replacement.render(80)[0]).toContain('╭─ ▲ ready');
    expect(component.render(80)).toBe(footer);

    mocks.tui.getFocusedComponent.mockReturnValue(first);
    expect(first.render(80)).toHaveLength(3);
    expect(component.render(80)).toBe(footer);
    expect(first.render).toBe(decoratedFirstRender);
    expect(mocks.tui.requestRender).toHaveBeenCalledTimes(2);
    first.render(10);
    expect(component.render(10)).toHaveLength(1);
    expect(mocks.ui.setEditorComponent).not.toHaveBeenCalled();
    component.dispose();
    expect(first.render).toBe(originalFirstRender);
    expect(replacement.render).toBe(originalReplacementRender);
  });

  it('falls back to native editor geometry when current padding leaves one content column without changing the footer', () => {
    const mocks = createMocks();
    const editor = createEditor(mocks);
    editor.setText('界');
    editor.setPaddingX(7);
    const native = editor.render(17);
    expect(native.map(visibleWidth)).toEqual([17, 17, 17]);
    mocks.tui.getFocusedComponent.mockReturnValue(editor);
    const component = createFooter(mocks);
    try {
      const footer = component.render(17);
      expect(footer).toHaveLength(1);
      editor.setPaddingX(0);
      expect(editor.render(17)[0]).toContain('╭');
      expect(component.render(17)).toBe(footer);

      editor.setPaddingX(7);
      expect(editor.render(17)).toEqual(native);
      expect(component.render(17)).toBe(footer);
      const safeBox = editor.render(18);
      expect(safeBox[0]).toContain('╭');
      expect(safeBox.map(visibleWidth)).toEqual([18, 18, 18]);
      expect(component.render(18)).toHaveLength(1);
    } finally {
      component.dispose();
    }
  });

  it('retains footer-only behavior and no elapsed ticker when the input box is disabled', () => {
    vi.useFakeTimers();
    const mocks = createMocks();
    const editor = createEditor(mocks);
    const originalRender = editor.render;
    const native = editor.render(120);
    mocks.tui.getFocusedComponent.mockReturnValue(editor);
    const component = createFooter(mocks, {
      ...defaultConfig,
      inputBox: { enabled: false },
    });
    try {
      const footer = component.render(120);
      publishSubagentState(mocks.events, 'parent-session', ['running']);
      publishBackgroundState(mocks.events, 'parent-session', [
        ['process', 'running'],
      ]);
      for (const handler of mocks.eventHandlers.get('agent_start') ?? [])
        handler();
      expect(editor.render).toBe(originalRender);
      expect(editor.render(120)).toEqual(native);
      mocks.tui.requestRender.mockClear();
      vi.advanceTimersByTime(2500);
      expect(editor.render(120)).toEqual(native);
      expect(mocks.tui.requestRender).not.toHaveBeenCalled();
      expect(component.render(120)).toBe(footer);
      expect(mocks.tui.getFocusedComponent).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(1); // Orca lease only; no elapsed ticker.
      expect(mocks.ui.setEditorComponent).not.toHaveBeenCalled();
    } finally {
      component.dispose();
      vi.useRealTimers();
    }
  });

  it('keeps the status as a one-row footer below the decorated editor on every render', () => {
    const mocks = createMocks();
    const editor = createEditor(mocks);
    mocks.tui.getFocusedComponent.mockReturnValue(editor);
    const component = createFooter(mocks);
    try {
      const initialFooter = component.render(120);
      expect(initialFooter).toEqual([
        '\uf155 0.300 · \uf06210 \uf06310 · \u{f01bc} 0% · \u{f04c5} — tok/s',
      ]);
      expect(mocks.tui.requestRender).toHaveBeenCalledTimes(1);

      const box = editor.render(120);
      expect(box[0]).toMatch(/^╭─ ▲ ready /);
      expect(box[1]).toContain(
        `${CURSOR_MARKER}${renderFakeCursor(' ')}type or / for commands`,
      );
      expect(box[2]).toMatch(
        /^╰─ \u{f06a9} Test Model · \u{f09d1} low ─+ \uf2db ━━────── 25% 50K\/200K ─╯$/u,
      );
      expect(box[0]).toMatch(/ (?:\u{f07c}|dir) \/workspace\/project ─╮$/u);
      expect(box.map(visibleWidth)).toEqual([120, 120, 120]);
      expect(component.render(120)).toBe(initialFooter);
      expect(component.render(120)).toBe(initialFooter);

      publishUsage(mocks.events, 'parent-session', 0.7, 1);
      expect(editor.render(120)[2]).toBe(box[2]);
      expect(component.render(120)).toEqual([
        '\uf155 1.000 · \uf06210 \uf06310 · \u{f01bc} 0% · \u{f04c5} — tok/s',
      ]);
      expect(mocks.ui.setEditorComponent).not.toHaveBeenCalled();
    } finally {
      component.dispose();
    }
  });

  it('honors the live icon mode in border segments while preserving exact widths', () => {
    const mocks = createMocks();
    const editor = createEditor(mocks);
    mocks.tui.getFocusedComponent.mockReturnValue(editor);
    const config: ThemeConfig = { ...defaultConfig, icons: 'ascii' };
    const component = createFooter(mocks, config);
    try {
      expect(component.render(80)).toEqual([
        '$0.300 | ^10 v10 | cache 0% | — tok/s',
      ]);
      const { top, bottom } = borders(editor, 80);
      expect(top).toBe(
        `╭─ ^ ready | git main ${'─'.repeat(32)} dir /workspace/project ─╮`,
      );
      expect(bottom).toBe(
        `╰─ * Test Model | o low ${'─'.repeat(25)} ctx [##------] 25% 50K/200K ─╯`,
      );
      for (let width = 16; width <= 200; width++) {
        const rendered = borders(editor, width);
        expect(visibleWidth(rendered.top)).toBe(width);
        expect(visibleWidth(rendered.bottom)).toBe(width);
      }

      config.icons = 'nerd';
      const unicode = borders(editor, 80);
      expect(unicode.top).toContain('· \ue0a0 main');
      expect(unicode.bottom).toContain('\u{f06a9} Test Model · \u{f09d1} low');
      expect(unicode.bottom).toContain('━━──────');
      expect(visibleWidth(unicode.top)).toBe(80);
      expect(visibleWidth(unicode.bottom)).toBe(80);
    } finally {
      component.dispose();
    }
  });

  it('renders one footer row with only cost, tokens, cache and tok/s', () => {
    const mocks = createMocks();
    const component = createFooter(mocks);
    const lines = component.render(120);

    expect(lines).toHaveLength(1);
    const row = lines[0];
    expect(row).toBe(
      '\uf155 0.300 · \uf06210 \uf06310 · \u{f01bc} 0% · \u{f04c5} — tok/s',
    );
    for (const hidden of ['Test Model', '◐', '⑂', '/workspace', '50K', '25%'])
      expect(row).not.toContain(hidden);
  });

  it.each([
    {
      home: '/home/test',
      userProfile: '/other/home',
      expected: `~${sep}project${sep}src`,
    },
    {
      home: undefined,
      userProfile: '/home/test',
      expected: `~${sep}project${sep}src`,
    },
    {
      home: '',
      userProfile: '/home/test',
      expected: `~${sep}project${sep}src`,
    },
    {
      home: undefined,
      userProfile: undefined,
      expected: '/home/test/project/src',
    },
    {
      home: '/other/home',
      userProfile: '/home/test',
      expected: '/home/test/project/src',
    },
  ])('formats ctx.cwd using HOME=$home before USERPROFILE=$userProfile', ({
    home,
    userProfile,
    expected,
  }) => {
    vi.stubEnv('HOME', home);
    vi.stubEnv('USERPROFILE', userProfile);
    const mocks = createMocks();
    mocks.ctx.cwd = '/home/test/project/src';
    const editor = createEditor(mocks);
    mocks.tui.getFocusedComponent.mockReturnValue(editor);
    const component = createFooter(mocks);
    try {
      component.render(200);
      const { top } = borders(editor, 200);
      expect(top).toContain('· \ue0a0 main');
      expect(top).toContain(` ${expected} ─╮`);
    } finally {
      component.dispose();
      vi.unstubAllEnvs();
    }
  });

  it('refreshes border cwd and branch live while omitting an absent branch', () => {
    const mocks = createMocks();
    const editor = createEditor(mocks);
    mocks.tui.getFocusedComponent.mockReturnValue(editor);
    const component = createFooter(mocks);
    try {
      component.render(200);
      expect(borders(editor, 200).top).toMatch(
        /^╭─ ▲ ready · \ue0a0 main ─+ \u{f07c} \/workspace\/project ─╮$/u,
      );

      mocks.ctx.cwd = '/workspace/other';
      expect(borders(editor, 200).top).toContain(' /workspace/other ─╮');

      mocks.footerData.getGitBranch.mockReturnValue('feature/new');
      for (const cb of mocks.branchCallbacks) cb();
      expect(borders(editor, 200).top).toContain('· \ue0a0 feature/new');

      mocks.footerData.getGitBranch.mockReturnValue(null);
      const { top } = borders(editor, 200);
      expect(top).not.toContain('⑂');
      expect(top).not.toContain('null');
      expect(top).toMatch(/^╭─ ▲ ready ─+ \u{f07c} \/workspace\/other ─╮$/u);
      expect(component.render(200)[0]).not.toContain('/workspace');
    } finally {
      component.dispose();
    }
  });

  it('adds the latest cumulative subagent snapshot to session cost, replacing earlier snapshots', () => {
    const mocks = createMocks();
    const component = createFooter(mocks);
    try {
      expect(component.render(120)[0]).toContain('\uf155 0.300');

      mocks.tui.requestRender.mockClear();
      publishUsage(mocks.events, 'parent-session', 0.7, 1);
      expect(component.render(120)[0]).toContain('\uf155 1.000');
      expect(mocks.tui.requestRender).toHaveBeenCalledTimes(1);

      publishUsage(mocks.events, 'parent-session', 1.2, 2);
      expect(component.render(120)[0]).toContain('\uf155 1.500');
      expect(mocks.tui.requestRender).toHaveBeenCalledTimes(2);

      publishUsage(mocks.events, 'parent-session', 0, 0);
      expect(component.render(120)[0]).toContain('\uf155 0.300');
    } finally {
      component.dispose();
    }
  });

  it('shows persisted native cost before a snapshot and counts owned spend exactly once after v2', () => {
    const mocks = createMocks();
    const appendUsage = (id: string, input: number, total: number) => {
      const entries = mocks.ctx.sessionManager.getEntries();
      vi.mocked(mocks.ctx.sessionManager.getEntries).mockReturnValue([
        ...entries,
        {
          id,
          parentId: mocks.sessionManager.getLeafId(),
          timestamp: '2026-10-02T10:01:00Z',
          type: 'usage',
          kind: 'subagent',
          provider: 'anthropic',
          model: 'child-model',
          usage: {
            input,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: input,
            cost: {
              input: total,
              output: 0,
              cacheRead: 0,
              cacheWrite: 0,
              total,
            },
          },
        },
      ]);
      mocks.sessionManager.getLeafId.mockReturnValue(id);
    };
    const publishV2 = () =>
      publish(mocks.events, SUBAGENTS_USAGE_CHANNEL_V2, {
        source: '@thoth-agents/pi-subagents',
        sessionId: 'parent-session',
        data: { totalCost: 0.8, nativeCost: 0.3, runCount: 1 },
      });
    appendUsage('owned', 40, 0.3);
    const component = createFooter(mocks);
    try {
      expect(component.render(120)[0]).toContain('\uf155 0.600');
      publishV2();
      expect(component.render(120)[0]).toContain('\uf155 1.100');
      expect(component.getStatusSnapshot().tokenTotals.input).toBe(50);

      mocks.tui.requestRender.mockClear();
      appendUsage('zero-cost', 100, 0);
      publishV2();
      expect(mocks.tui.requestRender).toHaveBeenCalledTimes(1);
      expect(component.getStatusSnapshot().tokenTotals.input).toBe(150);
      expect(component.render(120)[0]).toContain('\uf155 1.100');
    } finally {
      component.dispose();
    }
  });

  it('requests a refresh for every v1 snapshot, including repeated totals', () => {
    const mocks = createMocks();
    const component = createFooter(mocks);
    try {
      publishUsage(mocks.events, 'parent-session', 0.7, 1);
      const current = component.render(120);
      mocks.tui.requestRender.mockClear();

      publishUsage(mocks.events, 'parent-session', 0.7, 1);
      publishUsage(mocks.events, 'parent-session', 0.7, 2);
      expect(mocks.tui.requestRender).toHaveBeenCalledTimes(2);
      expect(component.render(120)).toBe(current);
    } finally {
      component.dispose();
    }
  });

  it('ignores subagent snapshots from other parent sessions', () => {
    const mocks = createMocks();
    const component = createFooter(mocks);
    publishUsage(mocks.events, 'parent-session', 0.7, 1);
    const current = component.render(120);
    mocks.tui.requestRender.mockClear();

    publishUsage(mocks.events, 'other-session', 99, 5);
    expect(component.render(120)).toBe(current);
    expect(mocks.tui.requestRender).not.toHaveBeenCalled();
  });

  it('ignores malformed envelopes, unsupported versions, and raw usage snapshots', () => {
    const mocks = createMocks();
    const component = createFooter(mocks);
    publishUsage(mocks.events, 'parent-session', 0.7, 1);
    const current = component.render(120);
    mocks.tui.requestRender.mockClear();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const validEnvelope = {
      v: 1,
      source: '@thoth-agents/pi-subagents',
      sessionId: 'parent-session',
      at: 0,
      data: { totalCost: 2, runCount: 1 },
    };

    try {
      for (const snapshot of [
        null,
        undefined,
        'not a snapshot',
        {},
        { ...validEnvelope, v: 2 },
        { ...validEnvelope, v: 3 },
        { ...validEnvelope, source: '' },
        { ...validEnvelope, sessionId: '' },
        { ...validEnvelope, at: Number.NaN },
        ...[
          { totalCost: '2', runCount: 1 },
          { totalCost: Number.NaN, runCount: 1 },
          { totalCost: Number.POSITIVE_INFINITY, runCount: 1 },
          { totalCost: -1, runCount: 1 },
          { totalCost: 2 },
          { totalCost: 2, runCount: -1 },
          { totalCost: 2, runCount: 1.5 },
          { totalCost: 2, runCount: 1, parentSessionId: 'parent-session' },
        ].map((data) => ({ ...validEnvelope, data })),
      ]) {
        mocks.events.emit(SUBAGENTS_USAGE_CHANNEL.name, snapshot);
        expect(component.render(120)).toBe(current);
      }
      mocks.events.emit('thoth:subagent-usage', {
        parentSessionId: 'parent-session',
        totalCost: 99,
        runCount: 5,
      });
      expect(component.render(120)).toBe(current);
      expect(mocks.tui.requestRender).not.toHaveBeenCalled();
      expect(errors).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
      component.dispose();
    }
  });

  it('requests an envelope after subscribing when the footer is created, recovering prior usage', () => {
    const mocks = createMocks();
    publishUsage(mocks.events, 'parent-session', 0.7, 1);
    const offRequest = onRequest(mocks.events, SUBAGENTS_USAGE_REQUEST, {
      sessionId: 'parent-session',
      onRequest: () => publishUsage(mocks.events, 'parent-session', 0.7, 1),
    });
    const component = createFooter(mocks);

    try {
      expect(mocks.emit).toHaveBeenCalledWith('thoth:subagents:usage:request', {
        v: 1,
        source: '@thoth-agents/pi-thoth-theme',
        sessionId: 'parent-session',
        at: expect.any(Number),
        data: {},
      });
      expect(component.render(120)[0]).toContain('\uf155 1.000');
      expect(mocks.emit.mock.calls.map(([channel]) => channel)).not.toContain(
        'thoth:subagent-usage:request',
      );
    } finally {
      component.dispose();
      offRequest();
    }
  });

  it('resets cost and requests the current session snapshot on session start', () => {
    const mocks = createMocks();
    const component = createFooter(mocks);
    publishUsage(mocks.events, 'parent-session', 0.7, 1);
    expect(component.render(120)[0]).toContain('\uf155 1.000');

    mocks.sessionManager.getSessionId.mockReturnValue('next-session');
    mocks.sessionManager.getEntries.mockReturnValue([]);
    mocks.emit.mockClear();
    for (const handler of mocks.eventHandlers.get('session_start') ?? [])
      handler();

    expect(mocks.emit).toHaveBeenCalledWith('thoth:subagents:usage:request', {
      v: 1,
      source: '@thoth-agents/pi-thoth-theme',
      sessionId: 'next-session',
      at: expect.any(Number),
      data: {},
    });
    expect(component.render(120)[0]).toContain('\uf155 0.000');
    publishUsage(mocks.events, 'parent-session', 10, 2);
    expect(component.render(120)[0]).toContain('\uf155 0.000');
    publishUsage(mocks.events, 'next-session', 0.2, 1);
    expect(component.render(120)[0]).toContain('\uf155 0.200');
  });

  it('rebinds before requesting a synchronous usage response on session start', () => {
    const mocks = createMocks();
    const component = createFooter(mocks);
    const offRequest = onRequest(mocks.events, SUBAGENTS_USAGE_REQUEST, {
      sessionId: 'next-session',
      onRequest: () => publishUsage(mocks.events, 'next-session', 0.2, 1),
    });

    try {
      publishUsage(mocks.events, 'parent-session', 0.7, 1);
      expect(component.getStatusSnapshot().subagentUsage?.totalCost).toBe(0.7);
      mocks.sessionManager.getSessionId.mockReturnValue('next-session');
      mocks.sessionManager.getEntries.mockReturnValue([]);
      for (const handler of mocks.eventHandlers.get('session_start') ?? [])
        handler();

      expect(component.getStatusSnapshot().subagentUsage?.totalCost).toBe(0.2);
      expect(component.render(120)[0]).toContain('\uf155 0.200');
      mocks.tui.requestRender.mockClear();
      publishUsage(mocks.events, 'parent-session', 99, 5);
      expect(component.getStatusSnapshot().subagentUsage?.totalCost).toBe(0.2);
      expect(mocks.tui.requestRender).not.toHaveBeenCalled();

      component.dispose();
      publishUsage(mocks.events, 'next-session', 1, 2);
      expect(component.getStatusSnapshot().subagentUsage?.totalCost).toBe(0.2);
      expect(mocks.tui.requestRender).not.toHaveBeenCalled();
    } finally {
      component.dispose();
      offRequest();
    }
  });

  it.each([
    {
      provider: 'claude-bridge',
      providers: undefined,
      expected: '\uf155 1.000 (sub)',
    },
    {
      provider: 'antigravity',
      providers: undefined,
      expected: '\uf155 1.000 (sub)',
    },
    { provider: 'anthropic', providers: undefined, expected: '\uf155 1.000' },
    {
      provider: 'custom-subscription',
      providers: ['custom-subscription'],
      expected: '\uf155 1.000 (sub)',
    },
    { provider: 'claude-bridge', providers: [], expected: '\uf155 1.000' },
    { provider: 'antigravity', providers: [], expected: '\uf155 1.000' },
    {
      provider: 'antigravity',
      providers: ['claude-bridge'],
      expected: '\uf155 1.000',
    },
  ])('marks cost for provider $provider with configured providers $providers', ({
    provider,
    providers,
    expected,
  }) => {
    const mocks = createMocks(provider);
    const component = createFooter(mocks, {
      ...defaultConfig,
      statusLine: { enabled: true, subscriptionProviders: providers },
    });
    publishUsage(mocks.events, 'parent-session', 0.7, 1);

    expect(component.render(120)[0].split(' · ')[0]).toBe(expected);
  });

  it('updates the cached subscription flag when only the model provider changes', () => {
    const mocks = createMocks();
    const component = createFooter(mocks);
    const unmarked = component.render(120);
    expect(unmarked[0]).not.toContain('(sub)');

    Object.assign(mocks.ctx.model ?? {}, { provider: 'claude-bridge' });
    for (const handler of mocks.eventHandlers.get('model_select') ?? [])
      handler();
    const marked = component.render(120);
    expect(marked[0]).toContain('\uf155 0.300 (sub)');
    expect(marked).not.toBe(unmarked);
    expect(component.render(120)).toBe(marked);

    Object.assign(mocks.ctx.model ?? {}, { provider: 'anthropic' });
    for (const handler of mocks.eventHandlers.get('model_select') ?? [])
      handler();
    expect(component.render(120)[0]).not.toContain('(sub)');
  });

  it('re-renders on branch change and pi events (message_end, turn_end, model_select)', () => {
    const mocks = createMocks();
    const component = createFooter(mocks);

    // Initial render setup does not require requestRender
    mocks.tui.requestRender.mockClear();

    // Trigger branch change
    for (const cb of mocks.branchCallbacks) cb();
    expect(mocks.tui.requestRender).toHaveBeenCalledTimes(1);

    // Trigger message_end
    const msgEndHandlers = mocks.eventHandlers.get('message_end') ?? [];
    for (const h of msgEndHandlers) h();
    expect(mocks.tui.requestRender).toHaveBeenCalledTimes(2);

    // Trigger turn_end
    const turnEndHandlers = mocks.eventHandlers.get('turn_end') ?? [];
    for (const h of turnEndHandlers) h();
    expect(mocks.tui.requestRender).toHaveBeenCalledTimes(3);

    // Trigger model_select
    const modelSelectHandlers = mocks.eventHandlers.get('model_select') ?? [];
    for (const h of modelSelectHandlers) h();
    expect(mocks.tui.requestRender).toHaveBeenCalledTimes(4);

    // Invalidate triggers render
    component.invalidate();
    expect(mocks.tui.requestRender).toHaveBeenCalledTimes(5);
  });

  it('refreshes session data on usage snapshots and caches repeat frames with subscription marking', () => {
    const mocks = createMocks('claude-bridge');
    const component = createFooter(mocks);

    publishUsage(mocks.events, 'parent-session', 0.7, 1);
    const first = component.render(120);
    expect(first[0]).toContain('\uf155 1.000 (sub)');
    const fgCalls = mocks.theme.fg.mock.calls.length;
    const identityReads = mocks.sessionManager.getSessionId.mock.calls.length;
    const emissions = mocks.emit.mock.calls.length;
    for (let i = 0; i < 20; i++) expect(component.render(120)).toBe(first);

    expect(mocks.sessionManager.getEntries).toHaveBeenCalledTimes(2);
    expect(mocks.ctx.getContextUsage).toHaveBeenCalledTimes(2);
    expect(mocks.sessionManager.getSessionId).toHaveBeenCalledTimes(
      identityReads,
    );
    expect(mocks.emit).toHaveBeenCalledTimes(emissions);
    expect(fgCalls).toBeGreaterThan(0);
    expect(mocks.theme.fg.mock.calls.length).toBe(fgCalls);

    publishUsage(mocks.events, 'parent-session', 0.7, 2);
    expect(component.render(120)).toBe(first);
    expect(mocks.sessionManager.getEntries).toHaveBeenCalledTimes(3);
  });

  it('exposes main-session totals and runtime tok/s before footer rendering while excluding subagent tokens', () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const mocks = createMocks();
    const component = createFooter(mocks);
    const dispatch = (
      type: 'message_start' | 'message_end',
      message: unknown,
    ) => {
      for (const handler of mocks.eventHandlers.get(type) ?? [])
        handler({ type, message });
    };
    try {
      expect(component.getStatusSnapshot().tokensPerSecond).toBeNull();
      dispatch('message_start', { role: 'assistant' });
      vi.setSystemTime(250);
      dispatch('message_end', { role: 'assistant', usage: { output: 10 } });
      const [entry] = mocks.sessionManager.getEntries();
      const cachedEntry = {
        ...entry,
        message: {
          ...entry.message,
          usage: { ...entry.message.usage, cacheRead: 40, cacheWrite: 10 },
        },
      };
      mocks.sessionManager.getEntries.mockReturnValue([
        cachedEntry,
        cachedEntry,
      ]);
      expect(component.getStatusSnapshot()).toMatchObject({
        tokenTotals: { input: 20, output: 20, cacheRead: 80, cacheWrite: 20 },
        tokensPerSecond: 40,
      });
      publishUsage(mocks.events, 'parent-session', 0.7, 1);
      expect(component.getStatusSnapshot()).toMatchObject({
        cost: 0.6,
        subagentUsage: { totalCost: 0.7, runCount: 1 },
        tokenTotals: { input: 20, output: 20, cacheRead: 80, cacheWrite: 20 },
        tokensPerSecond: 40,
      });
      expect(component.render(120)[0]).toBe(
        '\uf155 1.300 · \uf062120 \uf06320 · \u{f01bc} 67% · \u{f04c5} 40 tok/s',
      );
    } finally {
      component.dispose();
      vi.useRealTimers();
    }
  });

  it.each([
    'parent-session',
    'next-session',
  ])('clears runtime throughput and pending messages on session_start for %s', (sessionId) => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const mocks = createMocks();
    const component = createFooter(mocks);
    const dispatch = (
      type: 'message_start' | 'message_end',
      message: unknown,
    ) => {
      for (const handler of mocks.eventHandlers.get(type) ?? [])
        handler({ type, message });
    };
    const began = { role: 'assistant', id: 'reused' };
    const ended = { role: 'assistant', id: 'reused', usage: { output: 20 } };
    try {
      dispatch('message_start', began);
      vi.setSystemTime(1000);
      dispatch('message_end', ended);
      expect(component.getStatusSnapshot().tokensPerSecond).toBe(20);
      dispatch('message_start', { role: 'assistant', id: 'pending' });
      mocks.sessionManager.getSessionId.mockReturnValue(sessionId);
      mocks.sessionManager.getEntries.mockReturnValue([]);
      for (const handler of mocks.eventHandlers.get('session_start') ?? [])
        handler();
      expect(component.getStatusSnapshot()).toMatchObject({
        tokenTotals: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        tokensPerSecond: null,
      });
      vi.setSystemTime(2000);
      dispatch('message_end', {
        role: 'assistant',
        id: 'pending',
        usage: { output: 999 },
      });
      expect(component.getStatusSnapshot().tokensPerSecond).toBeNull();
      dispatch('message_start', began);
      vi.setSystemTime(4000);
      dispatch('message_end', ended);
      expect(component.getStatusSnapshot().tokensPerSecond).toBe(10);
    } finally {
      component.dispose();
      vi.useRealTimers();
    }
  });

  it('ignores queued generation events after footer disposal', () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const mocks = createMocks();
    const component = createFooter(mocks);
    const starts = [...(mocks.eventHandlers.get('message_start') ?? [])];
    const ends = [...(mocks.eventHandlers.get('message_end') ?? [])];
    try {
      component.dispose();
      mocks.tui.requestRender.mockClear();
      for (const handler of starts)
        handler({ type: 'message_start', message: { role: 'assistant' } });
      vi.setSystemTime(1000);
      for (const handler of ends)
        handler({
          type: 'message_end',
          message: { role: 'assistant', usage: { output: 100 } },
        });
      expect(component.getStatusSnapshot().tokensPerSecond).toBeNull();
      expect(mocks.tui.requestRender).not.toHaveBeenCalled();
    } finally {
      component.dispose();
      vi.useRealTimers();
    }
  });

  it('refreshes a snapshot read before message-end persistence on the next read without another event', () => {
    const mocks = createMocks();
    const [entry] = mocks.sessionManager.getEntries();
    mocks.sessionManager.getEntries.mockReturnValue([]);
    mocks.sessionManager.getLeafId.mockReturnValue(null);
    (mocks.ctx.getContextUsage as ReturnType<typeof vi.fn>).mockReturnValue({
      percent: 0,
      tokens: 0,
      contextWindow: 200000,
    });
    const component = createFooter(mocks);
    try {
      for (const handler of mocks.eventHandlers.get('message_end') ?? [])
        handler({ type: 'message_end', message: entry.message });

      // Another extension can still be awaiting work: Pi has not appended yet.
      const beforePersistence = component.getStatusSnapshot();
      expect(beforePersistence).toMatchObject({
        cost: 0,
        tokenTotals: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextTokens: 0,
        contextPercent: 0,
      });
      expect(component.getStatusSnapshot()).toBe(beforePersistence);

      mocks.sessionManager.getEntries.mockReturnValue([entry]);
      mocks.sessionManager.getLeafId.mockReturnValue(entry.id);
      (mocks.ctx.getContextUsage as ReturnType<typeof vi.fn>).mockReturnValue({
        percent: 25,
        tokens: 50000,
        contextWindow: 200000,
      });
      // No turn_end, agent_end, or other invalidation follows persistence.
      const persisted = component.getStatusSnapshot();
      expect(persisted).toMatchObject({
        cost: 0.3,
        tokenTotals: { input: 10, output: 10, cacheRead: 0, cacheWrite: 0 },
        contextTokens: 50000,
        contextPercent: 25,
        contextWindow: 200000,
      });
      expect(component.getStatusSnapshot()).toBe(persisted);
      expect(component.render(120)[0]).toBe(
        '\uf155 0.300 · \uf06210 \uf06310 · \u{f01bc} 0% · \u{f04c5} — tok/s',
      );
    } finally {
      component.dispose();
    }
  });

  it('samples message-end session changes after persistence but before the next footer render', () => {
    const mocks = createMocks();
    const component = createFooter(mocks);
    try {
      for (const handler of mocks.eventHandlers.get('message_end') ?? [])
        handler();
      // Pi emits extension message_end before appending to SessionManager.
      const [entry] = mocks.sessionManager.getEntries();
      mocks.sessionManager.getEntries.mockReturnValue([entry, entry]);
      (mocks.ctx.getContextUsage as ReturnType<typeof vi.fn>).mockReturnValue({
        percent: 80,
        tokens: 160000,
        contextWindow: 200000,
      });
      expect(component.getStatusSnapshot()).toMatchObject({
        cost: 0.6,
        contextTokens: 160000,
        contextPercent: 80,
      });
    } finally {
      component.dispose();
    }
  });

  it('refreshes cost and context after session events', () => {
    const mocks = createMocks();
    const editor = createEditor(mocks);
    mocks.tui.getFocusedComponent.mockReturnValue(editor);
    const component = createFooter(mocks);
    expect(component.render(120)[0]).toContain('\uf155 0.300');
    publishUsage(mocks.events, 'parent-session', 0.7, 1);
    expect(component.render(120)[0]).toContain('\uf155 1.000');
    expect(borders(editor, 120).bottom).toContain('25% 50K/200K');

    const { sessionManager } = mocks;
    const [entry] = sessionManager.getEntries();
    sessionManager.getEntries.mockReturnValue([entry, entry]);
    (mocks.ctx.getContextUsage as ReturnType<typeof vi.fn>).mockReturnValue({
      percent: 80,
      tokens: 160000,
      contextWindow: 200000,
    });

    for (const event of ['turn_end', 'agent_end', 'session_compact']) {
      expect(mocks.eventHandlers.get(event)?.length ?? 0).toBeGreaterThan(0);
    }
    for (const h of mocks.eventHandlers.get('agent_end') ?? []) h();
    const row = component.render(120)[0];
    expect(row).toContain('\uf155 1.300');
    expect(row).not.toContain('80%');
    expect(borders(editor, 120).bottom).toContain('━━━━━━╾─ 80% 160K/200K');
  });

  it('shows a dash when context usage is not reported', () => {
    const mocks = createMocks();
    (mocks.ctx.getContextUsage as ReturnType<typeof vi.fn>).mockReturnValue({
      percent: null,
      tokens: null,
      contextWindow: 200000,
    });
    const editor = createEditor(mocks);
    mocks.tui.getFocusedComponent.mockReturnValue(editor);
    const component = createFooter(mocks);
    component.render(120);
    const { bottom } = borders(editor, 120);
    expect(bottom).toMatch(/ —\/200K ─╯$/);
    expect(bottom).not.toContain('%');
  });

  it('ignores lifecycle callbacks already queued when the footer is disposed', () => {
    const mocks = createMocks();
    const component = createFooter(mocks);
    const queued = [
      ...(mocks.eventHandlers.get('session_start') ?? []),
      ...(mocks.eventHandlers.get('message_end') ?? []),
      ...mocks.branchCallbacks,
    ];
    component.dispose();
    mocks.emit.mockClear();
    mocks.tui.requestRender.mockClear();
    mocks.sessionManager.getEntries.mockClear();
    (mocks.ctx.getContextUsage as ReturnType<typeof vi.fn>).mockClear();

    for (const handler of queued) handler();
    expect(mocks.emit).not.toHaveBeenCalled();
    expect(mocks.tui.requestRender).not.toHaveBeenCalled();
    expect(mocks.sessionManager.getEntries).not.toHaveBeenCalled();
    expect(mocks.ctx.getContextUsage).not.toHaveBeenCalled();
  });

  describe('prompt-cache counter', () => {
    const NOW = 1_800_000_000_000;
    const MINUTE = 60_000;

    function cacheEntries(timestamp: number, provider = 'anthropic') {
      return [
        {
          type: 'message',
          id: '1',
          parentId: null,
          timestamp: '2026-10-02T10:00:00Z',
          message: { role: 'user', content: [{ type: 'text', text: 'hi' }] },
        },
        {
          type: 'message',
          id: '2',
          parentId: '1',
          timestamp: '2026-10-02T10:00:01Z',
          message: {
            role: 'assistant',
            content: [{ type: 'text', text: 'hello' }],
            provider,
            model: 'previous',
            timestamp,
          },
        },
      ];
    }

    /** Points the mocked session at an assistant request started `ageMs` ago. */
    function anchorAt(
      mocks: ReturnType<typeof createMocks>,
      ageMs: number,
      provider = 'anthropic',
    ) {
      mocks.sessionManager.getLeafId.mockReturnValue('2');
      mocks.sessionManager.getEntries.mockReturnValue(
        cacheEntries(NOW - ageMs, provider) as never,
      );
    }

    function fire(mocks: ReturnType<typeof createMocks>, event: string) {
      for (const handler of mocks.eventHandlers.get(event) ?? []) handler();
    }

    /** Focuses a real editor so the bordered counter can actually render. */
    function mountEditor(mocks: ReturnType<typeof createMocks>) {
      const editor = createEditor(mocks);
      mocks.tui.getFocusedComponent.mockReturnValue(editor);
      return editor;
    }

    /** True when the idle counter re-rendered the footer within `ms`. */
    function ticks(mocks: ReturnType<typeof createMocks>, ms: number): boolean {
      mocks.tui.requestRender.mockClear();
      vi.advanceTimersByTime(ms);
      return mocks.tui.requestRender.mock.calls.length > 0;
    }

    it.each([
      true,
      false,
    ])('uses the anchored Anthropic model for OAuth (%s), not the selected subscription', (oauth) => {
      const mocks = createMocks('claude-bridge');
      const previous = { provider: 'anthropic', id: 'previous' };
      const find = vi.fn(() => previous);
      Object.assign(mocks.ctx, {
        modelRegistry: {
          find,
          isUsingOAuth: (model: unknown) => model === previous && oauth,
        },
      });
      mocks.sessionManager.getLeafId.mockReturnValue('2');
      mocks.sessionManager.getEntries.mockReturnValue(
        cacheEntries(Date.now() - 600000) as never,
      );
      const component = createFooter(mocks);
      try {
        expect(component.getStatusSnapshot().cacheAge?.color).toBe(
          oauth ? 'success' : 'error',
        );
        expect(find).toHaveBeenCalledWith('anthropic', 'previous');
      } finally {
        component.dispose();
      }
    });

    it('counts up from the latest assistant request', () => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
      const mocks = createMocks();
      anchorAt(mocks, 10 * MINUTE);
      const component = createFooter(mocks);
      try {
        const editor = mountEditor(mocks);
        const first = component.getStatusSnapshot();
        expect(first.cacheAge?.elapsedMs).toBe(10 * MINUTE);
        component.render(100);
        expect(borders(editor, 100).bottom).toContain('\u{f051f} 10:00');

        expect(ticks(mocks, 1000)).toBe(true);
        const next = component.getStatusSnapshot();
        // A new snapshot object drives the footer and border render keys.
        expect(next).not.toBe(first);
        expect(next.cacheAge?.elapsedMs).toBe(10 * MINUTE + 1000);
      } finally {
        component.dispose();
        vi.useRealTimers();
      }
    });

    it('hides the counter and stops ticking while a request is in flight', () => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
      const mocks = createMocks();
      anchorAt(mocks, 10 * MINUTE);
      const component = createFooter(mocks);
      try {
        const editor = mountEditor(mocks);
        component.render(100);
        expect(borders(editor, 100).bottom).toContain('\u{f051f} 10:00');
        expect(component.getStatusSnapshot().cacheAge?.elapsedMs).toBe(
          10 * MINUTE,
        );
        fire(mocks, 'agent_start');
        expect(
          component.getStatusSnapshot().cacheAge?.elapsedMs,
        ).toBeUndefined();
        vi.advanceTimersByTime(1000);
        expect(
          component.getStatusSnapshot().cacheAge?.elapsedMs,
        ).toBeUndefined();

        fire(mocks, 'agent_end');
        expect(component.getStatusSnapshot().cacheAge?.elapsedMs).toBe(
          10 * MINUTE + 1000,
        );
        expect(ticks(mocks, 1000)).toBe(true);
      } finally {
        component.dispose();
        vi.useRealTimers();
      }
    });

    it('keeps counting beyond the API threshold after switching providers', () => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
      const mocks = createMocks();
      anchorAt(mocks, 10 * MINUTE, 'openai-codex');
      const component = createFooter(mocks);
      try {
        expect(component.getStatusSnapshot().cacheAge?.elapsedMs).toBe(
          10 * MINUTE,
        );
        anchorAt(mocks, 45 * MINUTE, 'openai');
        fire(mocks, 'message_end');
        expect(component.getStatusSnapshot().cacheAge?.elapsedMs).toBe(
          45 * MINUTE,
        );
        expect(component.getStatusSnapshot().cacheAge?.color).toBe('error');
        const editor = createEditor(mocks);
        mocks.tui.getFocusedComponent.mockReturnValue(editor);
        component.render(100);
        expect(borders(editor, 100).bottom).toContain('45:00');
      } finally {
        component.dispose();
        vi.useRealTimers();
      }
    });

    it('stays hidden without an assistant request and stops when disabled live', () => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
      const mocks = createMocks();
      const config = structuredClone(defaultConfig);
      mocks.sessionManager.getEntries.mockReturnValue([
        {
          type: 'message',
          id: '1',
          parentId: null,
          timestamp: '2026-10-02T10:00:00Z',
          message: { role: 'user', content: [] },
        },
      ] as never);
      const component = createFooter(mocks, config);
      try {
        const editor = mountEditor(mocks);
        component.render(100);
        expect(
          component.getStatusSnapshot().cacheAge?.elapsedMs,
        ).toBeUndefined();
        expect(ticks(mocks, 2000)).toBe(false);

        anchorAt(mocks, 5 * MINUTE);
        fire(mocks, 'message_end');
        component.render(100);
        borders(editor, 100);
        expect(component.getStatusSnapshot().cacheAge?.elapsedMs).toBe(
          5 * MINUTE + 2000,
        );
        expect(ticks(mocks, 1000)).toBe(true);

        applyLiveSettings(
          config,
          { cacheExpiry: { enabled: false } },
          { requestRender: mocks.tui.requestRender },
        );
        component.render(100);
        expect(
          component.getStatusSnapshot().cacheAge?.elapsedMs,
        ).toBeUndefined();
        vi.advanceTimersByTime(1000);
        expect(ticks(mocks, 2000)).toBe(false);

        applyLiveSettings(
          config,
          { cacheExpiry: { enabled: true } },
          { requestRender: mocks.tui.requestRender },
        );
        component.render(100);
        expect(component.getStatusSnapshot().cacheAge?.elapsedMs).toBe(
          5 * MINUTE + 6000,
        );
        expect(ticks(mocks, 1000)).toBe(true);
      } finally {
        component.dispose();
        vi.useRealTimers();
      }
    });

    it('clears the counter timer on session shutdown', () => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
      const mocks = createMocks();
      anchorAt(mocks, MINUTE);
      const component = createFooter(mocks);
      const editor = mountEditor(mocks);
      component.render(100);
      borders(editor, 100);
      expect(ticks(mocks, 1000)).toBe(true);
      fire(mocks, 'session_shutdown');
      expect(vi.getTimerCount()).toBe(0);
      component.dispose();
      vi.useRealTimers();
    });

    it('runs no counter timer while the input box module is disabled', () => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
      const mocks = createMocks();
      anchorAt(mocks, 10 * MINUTE);
      const component = createFooter(mocks, {
        ...structuredClone(defaultConfig),
        inputBox: { enabled: false },
      });
      try {
        const editor = mountEditor(mocks);
        component.render(100);
        // No border segment exists, so no one-second timer may run.
        editor.render(100);
        expect(component.getStatusSnapshot().cacheAge?.elapsedMs).toBe(
          10 * MINUTE,
        );
        expect(ticks(mocks, 3000)).toBe(false);
      } finally {
        component.dispose();
        vi.useRealTimers();
      }
    });

    it('stops ticking when a narrow border drops the counter and rearms on resize', () => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
      const mocks = createMocks();
      anchorAt(mocks, 10 * MINUTE);
      const component = createFooter(mocks);
      try {
        const editor = mountEditor(mocks);
        component.render(40);
        const narrow = borders(editor, 40).bottom;
        expect(narrow).not.toContain('10:00');
        expect(ticks(mocks, 1000)).toBe(false);

        // The border re-render alone re-arms the timer once the segment fits.
        const wide = borders(editor, 120).bottom;
        expect(wide).toContain('\u{f051f} 10:01');
        expect(ticks(mocks, 1000)).toBe(true);
      } finally {
        component.dispose();
        vi.useRealTimers();
      }
    });

    it('runs no interval when an ASCII cache-named model hides the counter', () => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
      const mocks = createMocks();
      anchorAt(mocks, 10 * MINUTE);
      if (!mocks.ctx.model) throw new Error('Missing fixture model');
      mocks.ctx.model = {
        ...mocks.ctx.model,
        id: 'cache-model',
        name: 'cache-model',
      };
      const component = createFooter(mocks, {
        ...structuredClone(defaultConfig),
        icons: 'ascii',
      });
      try {
        const editor = mountEditor(mocks);
        component.render(60);
        // The word glyph "cache" also appears in the model name, so only the
        // chosen layout variant may arm the timer.
        let firstWithCounter = 0;
        for (let width = 40; width <= 140; width++) {
          if (borders(editor, width).bottom.includes('cache 10:00')) {
            firstWithCounter = width;
            break;
          }
        }
        expect(firstWithCounter).toBeGreaterThan(41);
        const narrow = borders(editor, firstWithCounter - 1).bottom;
        expect(narrow).toContain('cache-model');
        expect(narrow).not.toContain('cache 10:00');
        vi.advanceTimersByTime(0);
        expect(ticks(mocks, 3000)).toBe(false);

        expect(borders(editor, 140).bottom).toContain('cache 10:03');
        expect(ticks(mocks, 1000)).toBe(true);
      } finally {
        component.dispose();
        vi.useRealTimers();
      }
    });

    it('keeps one interval and requests no per-frame repaint when an overlay takes focus', () => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
      const mocks = createMocks();
      anchorAt(mocks, 10 * MINUTE);
      const component = createFooter(mocks);
      try {
        const editor = mountEditor(mocks);
        component.render(100);
        expect(borders(editor, 100).bottom).toContain('\u{f051f} 10:00');
        // Settle the one-shot session reconcile timeout: only the interval stays.
        vi.advanceTimersByTime(0);
        const timers = vi.getTimerCount();
        expect(timers).toBe(1);

        // An overlay takes focus while the decorated editor keeps rendering
        // beneath it: visibility must not flip, so nothing self-requests a frame.
        const overlay = { render: () => ['overlay'], invalidate() {} };
        mocks.tui.getFocusedComponent.mockReturnValue(overlay);
        mocks.tui.requestRender.mockClear();
        for (let pass = 0; pass < 5; pass++) {
          component.render(100);
          borders(editor, 100);
        }
        expect(mocks.tui.requestRender).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(timers);

        // The single interval still ticks the counter once per second.
        expect(vi.getTimerCount()).toBe(timers);
        expect(ticks(mocks, 1000)).toBe(true);
        expect(vi.getTimerCount()).toBe(timers);
      } finally {
        component.dispose();
        vi.useRealTimers();
      }
    });
  });

  it('disposes all event and branch subscriptions on component dispose', () => {
    const mocks = createMocks();
    const busUnsubs: Array<ReturnType<typeof vi.fn>> = [];
    const on = mocks.events.on;
    vi.spyOn(mocks.events, 'on').mockImplementation((channel, handler) => {
      const off = vi.fn(on(channel, handler));
      busUnsubs.push(off);
      return off;
    });
    const component = createFooter(mocks);

    expect(mocks.branchUnsub).not.toHaveBeenCalled();
    publishUsage(mocks.events, 'parent-session', 0.7, 1);
    const current = component.render(120);

    component.dispose();
    component.dispose();
    mocks.tui.requestRender.mockClear();
    publishUsage(mocks.events, 'parent-session', 2, 2);
    expect(component.render(120)).toBe(current);
    expect(mocks.tui.requestRender).not.toHaveBeenCalled();

    expect(mocks.branchUnsub).toHaveBeenCalledTimes(1);
    for (const unsub of mocks.unsubs.values()) {
      expect(unsub).toHaveBeenCalledTimes(1);
    }
    expect(busUnsubs).toHaveLength(4);
    for (const unsub of busUnsubs) expect(unsub).toHaveBeenCalledTimes(1);
  });
});
