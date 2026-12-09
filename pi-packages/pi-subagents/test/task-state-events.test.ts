import { createEventBus } from '@earendil-works/pi-coding-agent';
import {
  isSubagentsSnapshot,
  request,
  SUBAGENTS_STATE_CHANNEL,
  SUBAGENTS_STATE_REQUEST,
  type SubagentsSnapshot,
  type ThothEnvelope,
} from '@thoth-agents/pi-core';
import { describe, expect, it, vi } from 'vitest';
import subagentsExtension from '../src/extension/subagents-extension.js';
import type { SubagentSessionTaskCounts } from '../src/history.js';
import { visibleWidth } from '../src/render/text-width.js';
import { SubagentsStatePublisher } from '../src/task-state-events.js';
import type { SubagentActivity, SubagentTask } from '../src/types.js';
import { formatTaskSummary } from '../src/ui/background-widget.js';
import { installSubagentTestEnv } from './helpers/subagent-test-helpers.js';

const env = installSubagentTestEnv('inline');

function collectSnapshots() {
  const events = createEventBus();
  const snapshots: ThothEnvelope<SubagentsSnapshot>[] = [];
  events.on(SUBAGENTS_STATE_CHANNEL.name, (snapshot) => {
    snapshots.push(JSON.parse(JSON.stringify(snapshot)));
  });
  return { events, snapshots };
}

function task(overrides: Partial<SubagentTask> = {}): SubagentTask {
  return {
    id: 'task-a',
    agent: 'worker',
    mode: 'background',
    status: 'completed',
    task: 'private task text',
    created_at: '2026-01-01T00:00:00.000Z',
    session_id: 'parent-a',
    ...overrides,
  };
}

function taskSource(
  tasks: SubagentTask[],
  persistedCounts: SubagentSessionTaskCounts = {
    counts: { completed: 141, failed: 17 },
    statusesById: new Map(),
  },
) {
  const listeners = new Set<() => void>();
  return {
    listActiveSessionTasks: vi.fn((_cwd?: string, sessionId?: string) =>
      tasks.filter((entry) => !sessionId || entry.session_id === sessionId),
    ),
    listSessionHistoryByCost: vi.fn(() => [] as SubagentTask[]),
    snapshotSessionTaskCounts: vi.fn(() => persistedCounts),
    onTaskUpdate(notify: () => void) {
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
    update() {
      for (const notify of listeners) notify();
    },
  };
}

describe('subagent task-state publication', () => {
  it.each([
    'live',
    'history',
  ] as const)('derives short display names for %s snapshots without persisting them', (kind) => {
    const { events, snapshots } = collectSnapshots();
    const tasks = [
      task({
        id: 'derived',
        task: '# delegated task\n  Review   the   API contract  \nOther details',
      }),
      task({ id: 'wide', task: '界'.repeat(80) }),
      task({
        id: 'named',
        display_name: 'Explicit name',
        task: 'Ignored task',
      }),
      task({
        id: 'empty',
        task: '  \n  ',
      }),
    ];
    const source = taskSource(kind === 'live' ? tasks : []);
    if (kind === 'history')
      source.listSessionHistoryByCost.mockReturnValue(tasks);
    const publisher = new SubagentsStatePublisher(events, source);
    try {
      publisher.startSession('/workspace', 'parent-a');
      const summaries =
        kind === 'live' ? snapshots[0].data.tasks : snapshots[0].data.history;
      expect(summaries.map(({ displayName }) => displayName)).toEqual([
        'Review the API contract',
        formatTaskSummary(tasks[1]),
        'Explicit name',
        'worker',
      ]);
      expect(visibleWidth(summaries[1].displayName ?? '')).toBeLessThanOrEqual(
        60,
      );
      expect(summaries[0].displayName).toBe(formatTaskSummary(tasks[0]));
      expect(tasks[0].display_name).toBeUndefined();
      expect(isSubagentsSnapshot(snapshots[0].data)).toBe(true);
    } finally {
      publisher.dispose();
    }
  });

  it('scopes real manager tasks to the active session while retaining history-only tasks in totals, not details', async () => {
    env.writeAgent('worker');
    const history = env.createHistoryStore();
    const manager = env.createManager(env.mockRunner(), history);
    const a = await manager.run(
      { agent: 'worker', task: 'private parent-a task', mode: 'task' },
      { cwd: env.tmp, sessionId: 'parent-a' },
    );
    const b = await manager.run(
      { agent: 'worker', task: 'private parent-b task', mode: 'task' },
      { cwd: env.tmp, sessionId: 'parent-b' },
    );
    history.upsertTask(env.tmp, task({ id: 'history-only' }));
    const { events, snapshots } = collectSnapshots();
    const publisher = new SubagentsStatePublisher(events, manager);
    try {
      publisher.startSession(env.tmp, 'parent-a');
      expect(snapshots[0]?.data.tasks.map(({ id }) => id)).toEqual(a.task_ids);
      expect(snapshots[0]?.data.history.map(({ id }) => id)).toEqual([
        'history-only',
      ]);
      expect(snapshots[0]?.data.counts.completed).toBe(1);
      expect(snapshots[0]?.data.totals).toMatchObject({
        total: 2,
        completed: 2,
      });
      publisher.startSession(env.tmp, 'parent-b');
      expect(snapshots[1]?.sessionId).toBe('parent-b');
      expect(snapshots[1]?.data.tasks.map(({ id }) => id)).toEqual(b.task_ids);
      expect(snapshots[1]?.data.totals).toMatchObject({
        total: 1,
        completed: 1,
      });
      publisher.startSession(env.tmp, 'empty-parent');
      expect(snapshots[2]?.data).toMatchObject({
        tasks: [],
        totals: { total: 0 },
      });
      expect(snapshots.every(({ data }) => isSubagentsSnapshot(data))).toBe(
        true,
      );
    } finally {
      publisher.dispose();
    }
  });

  it('publishes the highest-cost persisted history beyond the newest 100, without live overlaps or foreign tasks', async () => {
    env.writeAgent('worker');
    const history = env.createHistoryStore();
    const manager = env.createManager(env.mockRunner(), history);
    const live = await manager.run(
      { agent: 'worker', task: 'live', mode: 'task' },
      { cwd: env.tmp, sessionId: 'parent-a' },
    );
    const usage = (cost: number) => ({
      input: 1,
      output: 2,
      cost,
      cacheRead: 0,
      cacheWrite: 0,
      contextTokens: 0,
      turns: 1,
    });
    history.upsertTask(
      env.tmp,
      task({
        id: 'old-expensive',
        display_name: 'Old review',
        usage: usage(50),
        prompt: 'private',
        output_preview: 'x'.repeat(900),
      }),
    );
    for (let i = 0; i < 110; i++)
      history.upsertTask(
        env.tmp,
        task({
          task: 'New task',
          id: `new-${i}`,
          created_at: new Date(
            Date.parse('2026-02-01T00:00:00Z') + i,
          ).toISOString(),
          usage: usage(i / 100),
        }),
      );
    history.upsertTask(
      env.tmp,
      task({ id: 'foreign', session_id: 'parent-b', usage: usage(100) }),
    );
    history.upsertTask(
      `${env.tmp}/foreign-cwd`,
      task({ id: 'foreign-cwd', usage: usage(200) }),
    );
    expect(
      history.listSessionTasks(env.tmp, 'parent-a').map(({ id }) => id),
    ).not.toContain('old-expensive');
    expect(
      manager.listSessionTasks(env.tmp, 'parent-a').map(({ id }) => id),
    ).not.toContain('old-expensive');
    const { events, snapshots } = collectSnapshots();
    const publisher = new SubagentsStatePublisher(events, manager);
    try {
      publisher.startSession(env.tmp, 'parent-a');
      const snapshot = snapshots[0];
      if (!snapshot) throw new Error('Expected history snapshot');
      expect(snapshot.v).toBe(2);
      expect(snapshot.data.history).toHaveLength(100);
      expect(snapshot.data.history[0]).toMatchObject({
        id: 'old-expensive',
        displayName: 'Old review',
        usage: { cost: 50 },
        preview: 'x'.repeat(800),
      });
      expect(snapshot.data.history.map(({ id }) => id)).not.toContain(
        'foreign',
      );
      expect(snapshot.data.history.map(({ id }) => id)).not.toContain(
        'foreign-cwd',
      );
      expect(snapshot.data.history[1]?.usage?.cost).toBe(1.09);
      expect(snapshot.data.history.at(-1)?.usage?.cost).toBe(0.11);
      expect(snapshot.data.history.map(({ id }) => id)).not.toContain(
        live.task_ids[0],
      );
      expect(isSubagentsSnapshot(snapshot.data)).toBe(true);
      expect(JSON.stringify(snapshot)).not.toContain('private');
    } finally {
      publisher.dispose();
    }
  });

  it('coalesces activity, usage and previews across four tasks into one leading and one latest trailing snapshot', () => {
    vi.useFakeTimers();
    const { events, snapshots } = collectSnapshots();
    const tasks = ['a', 'b', 'c', 'd'].map((id) =>
      task({ id, status: 'running' }),
    );
    const source = taskSource(tasks);
    const publisher = new SubagentsStatePublisher(events, source);
    try {
      publisher.startSession('/workspace', 'parent-a');
      vi.advanceTimersByTime(150);
      snapshots.length = 0;
      source.listSessionHistoryByCost.mockClear();
      source.snapshotSessionTaskCounts.mockClear();

      for (const entry of tasks) {
        entry.output_preview = `first ${entry.id}`;
        source.update();
      }
      expect(snapshots).toHaveLength(1);
      expect(snapshots[0].data.tasks.map(({ preview }) => preview)).toEqual([
        'first a',
        undefined,
        undefined,
        undefined,
      ]);
      expect(source.listSessionHistoryByCost).toHaveBeenCalledTimes(1);
      expect(source.snapshotSessionTaskCounts).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(100);
      for (const entry of tasks) {
        entry.output_preview = `latest ${entry.id}`;
        entry.last_activity_at = '2026-01-01T00:00:01.000Z';
        entry.usage = {
          input: 12,
          output: 34,
          cost: 0.125,
          cacheRead: 0,
          cacheWrite: 0,
          contextTokens: 0,
          turns: 1,
        };
        source.update();
      }
      vi.advanceTimersByTime(49);
      expect(snapshots).toHaveLength(1);
      vi.advanceTimersByTime(1);
      expect(snapshots).toHaveLength(2);
      expect(snapshots[1].data.tasks.map(({ preview }) => preview)).toEqual([
        'latest a',
        'latest b',
        'latest c',
        'latest d',
      ]);
      expect(
        snapshots[1].data.tasks.every(
          ({ lastActivityAt }) => lastActivityAt === 1767225601000,
        ),
      ).toBe(true);
      expect(snapshots[1].data.tasks.map(({ usage }) => usage)).toEqual([
        { input: 12, output: 34, cost: 0.125 },
        { input: 12, output: 34, cost: 0.125 },
        { input: 12, output: 34, cost: 0.125 },
        { input: 12, output: 34, cost: 0.125 },
      ]);
      expect(source.listSessionHistoryByCost).toHaveBeenCalledTimes(2);
      expect(source.snapshotSessionTaskCounts).toHaveBeenCalledTimes(2);
      expect(snapshots.every(({ data }) => isSubagentsSnapshot(data))).toBe(
        true,
      );
      expect(vi.getTimerCount()).toBe(0);
      vi.advanceTimersByTime(300);
      expect(snapshots).toHaveLength(2);
      source.update();
      expect(snapshots).toHaveLength(3);
    } finally {
      publisher.dispose();
      vi.useRealTimers();
    }
  });

  it.each([
    'addition',
    'removal',
    'replacement',
    'status',
  ] as const)('publishes a task %s immediately during a pending activity window', (change) => {
    vi.useFakeTimers();
    const { events, snapshots } = collectSnapshots();
    const tasks = [
      task({ status: 'running' }),
      task({ id: 'task-b', status: 'running' }),
    ];
    const source = taskSource(tasks);
    const publisher = new SubagentsStatePublisher(events, source);
    try {
      publisher.startSession('/workspace', 'parent-a');
      vi.advanceTimersByTime(50);
      tasks[0].output_preview = 'pending activity';
      source.update();
      expect(snapshots).toHaveLength(1);
      expect(vi.getTimerCount()).toBe(1);

      switch (change) {
        case 'addition':
          tasks.push(task({ id: 'task-c', status: 'queued' }));
          break;
        case 'removal':
          tasks.pop();
          break;
        case 'replacement':
          tasks[1] = task({ id: 'task-c', status: 'running' });
          break;
        case 'status':
          tasks[1].status = 'completed';
          break;
      }
      source.update();
      expect(snapshots).toHaveLength(2);
      expect(snapshots[1].data.tasks[0].preview).toBe('pending activity');
      const expectedTasks = {
        addition: [
          ['task-a', 'running'],
          ['task-b', 'running'],
          ['task-c', 'queued'],
        ],
        removal: [['task-a', 'running']],
        replacement: [
          ['task-a', 'running'],
          ['task-c', 'running'],
        ],
        status: [
          ['task-a', 'running'],
          ['task-b', 'completed'],
        ],
      };
      expect(
        snapshots[1].data.tasks.map(({ id, status }) => [id, status]),
      ).toEqual(expectedTasks[change]);
      expect(vi.getTimerCount()).toBe(0);
      vi.advanceTimersByTime(150);
      expect(snapshots).toHaveLength(2);
    } finally {
      publisher.dispose();
      vi.useRealTimers();
    }
  });

  it.each([
    ['effort', { effort: 'high' }, 'high'],
    ['model', { model: 'provider/new-model' }, 'provider/new-model'],
    ['model', { model: undefined }, undefined],
    ['displayName', { display_name: 'New name' }, 'New name'],
    ['agent', { agent: 'reviewer' }, 'reviewer'],
    ['mode', { mode: 'task' }, 'task'],
    ['createdAt', { created_at: '2026-01-01T00:00:01.000Z' }, 1767225601000],
    ['startedAt', { started_at: '2026-01-01T00:00:01.000Z' }, 1767225601000],
    ['endedAt', { ended_at: '2026-01-01T00:00:02.000Z' }, 1767225602000],
  ] as const)('publishes a same-status %s change (%j) immediately during a pending activity window', (field, change, expected) => {
    vi.useFakeTimers();
    const { events, snapshots } = collectSnapshots();
    const tasks = [
      task({
        status: 'running',
        effort: 'low',
        model: 'provider/old-model',
        display_name: 'Old name',
      }),
    ];
    const source = taskSource(tasks);
    const publisher = new SubagentsStatePublisher(events, source);
    try {
      publisher.startSession('/workspace', 'parent-a');
      vi.advanceTimersByTime(50);
      tasks[0].output_preview = 'pending activity';
      source.update();
      expect(snapshots).toHaveLength(1);
      expect(vi.getTimerCount()).toBe(1);

      Object.assign(tasks[0], change);
      source.update();
      expect(snapshots).toHaveLength(2);
      expect(snapshots[1].data.tasks[0]).toMatchObject({
        status: 'running',
        preview: 'pending activity',
      });
      expect(snapshots[1].data.tasks[0][field]).toBe(expected);
      expect(isSubagentsSnapshot(snapshots[1].data)).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
      vi.advanceTimersByTime(150);
      expect(snapshots).toHaveLength(2);
    } finally {
      publisher.dispose();
      vi.useRealTimers();
    }
  });

  it('answers requests immediately with the latest complete state and cancels pending activity publication', () => {
    vi.useFakeTimers();
    const { events, snapshots } = collectSnapshots();
    const tasks = [task({ status: 'running' })];
    const source = taskSource(tasks);
    const publisher = new SubagentsStatePublisher(events, source);
    try {
      publisher.startSession('/workspace', 'parent-a');
      vi.advanceTimersByTime(50);
      tasks[0].output_preview = 'pending activity';
      source.update();
      expect(snapshots).toHaveLength(1);
      request(events, SUBAGENTS_STATE_REQUEST, {
        sessionId: 'parent-a',
        source: 'consumer',
        data: {},
      });
      expect(snapshots).toHaveLength(2);
      expect(snapshots[1].data.tasks[0].preview).toBe('pending activity');
      expect(isSubagentsSnapshot(snapshots[1].data)).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
      vi.advanceTimersByTime(100);
      tasks[0].output_preview = 'after request';
      source.update();
      expect(snapshots).toHaveLength(2);
      vi.advanceTimersByTime(50);
      expect(snapshots).toHaveLength(3);
      expect(snapshots[2].data.tasks[0].preview).toBe('after request');
    } finally {
      publisher.dispose();
      vi.useRealTimers();
    }
  });

  it.each([
    ['dispose', undefined],
    ['end', undefined],
    ['replace', 'parent-b'],
    ['refresh', 'parent-a'],
  ] as const)('clears pending activity publication on session %s', (action, sessionId) => {
    vi.useFakeTimers();
    const { events, snapshots } = collectSnapshots();
    const tasks = [
      task({ status: 'running' }),
      task({ id: 'task-b', session_id: 'parent-b', status: 'running' }),
    ];
    const source = taskSource(tasks);
    const publisher = new SubagentsStatePublisher(events, source);
    try {
      publisher.startSession('/workspace', 'parent-a');
      vi.advanceTimersByTime(50);
      tasks[0].output_preview = 'old session activity';
      source.update();
      expect(snapshots).toHaveLength(1);
      expect(vi.getTimerCount()).toBe(1);
      if (action === 'dispose') publisher.dispose();
      else publisher.startSession('/workspace', sessionId);
      expect(vi.getTimerCount()).toBe(0);
      expect(snapshots).toHaveLength(sessionId ? 2 : 1);
      if (action === 'replace') {
        expect(snapshots[1].sessionId).toBe('parent-b');
        expect(snapshots[1].data.tasks.map(({ id }) => id)).toEqual(['task-b']);
      }
      snapshots.length = 0;
      vi.advanceTimersByTime(300);
      expect(snapshots).toEqual([]);
      if (action === 'dispose' || action === 'end') {
        source.update();
        expect(snapshots).toEqual([]);
        expect(vi.getTimerCount()).toBe(0);
      }
    } finally {
      publisher.dispose();
      vi.useRealTimers();
    }
  });

  it('reuses the manager 150-ms activity coalescing without delaying lifecycle transitions', async () => {
    env.writeAgent('worker');
    let reportActivity!: (activity: SubagentActivity) => void;
    let markStarted!: () => void;
    let finishRunner!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const finished = new Promise<void>((resolve) => {
      finishRunner = resolve;
    });
    const manager = env.createManager(async ({ onActivity }) => {
      if (!onActivity) throw new Error('Missing runner activity callback');
      reportActivity = onActivity;
      markStarted();
      await finished;
      return { result: 'finished' };
    });
    const { events, snapshots } = collectSnapshots();
    const publisher = new SubagentsStatePublisher(events, manager);
    vi.useFakeTimers();
    try {
      publisher.startSession(env.tmp, 'parent-a');
      const run = await manager.run(
        { agent: 'worker', task: 'work', mode: 'background' },
        { cwd: env.tmp, sessionId: 'parent-a' },
      );
      await started;
      expect(snapshots.map(({ data }) => data.tasks[0]?.status)).toEqual([
        undefined,
        'queued',
        'running',
      ]);
      snapshots.length = 0;
      reportActivity({ message: 'streaming output', output: 'first' });
      reportActivity({ message: 'streaming output', output: 'latest' });
      await vi.advanceTimersByTimeAsync(149);
      expect(snapshots).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(snapshots).toHaveLength(1);
      expect(snapshots[0]?.data.tasks[0]).toMatchObject({
        status: 'running',
        preview: 'latest',
      });
      snapshots.length = 0;
      reportActivity({ message: 'streaming output', output: 'pending' });
      manager.cancel(run.task_ids[0]);
      expect(snapshots).toHaveLength(1);
      expect(snapshots[0]?.data.tasks[0]?.status).toBe('stopping');
      finishRunner();
      await manager.close();
      expect(snapshots).toHaveLength(2);
      expect(snapshots[1]?.data.tasks[0]?.status).toBe('cancelled');
      await vi.advanceTimersByTimeAsync(150);
      expect(snapshots).toHaveLength(2);
      expect(snapshots.every(({ data }) => isSubagentsSnapshot(data))).toBe(
        true,
      );
    } finally {
      publisher.dispose();
      finishRunner();
      await manager.close();
      vi.useRealTimers();
    }
  });

  it('wires readiness, switch, tree and compaction snapshots into the extension and disposes on shutdown', async () => {
    const { events, snapshots } = collectSnapshots();
    const history = env.createHistoryStore();
    history.upsertTask(env.tmp, task({ id: 'persisted-a' }));
    history.upsertTask(
      env.tmp,
      task({ id: 'persisted-b', session_id: 'parent-b', status: 'failed' }),
    );
    const handlers = new Map<
      string,
      Array<(event: unknown, ctx: unknown) => unknown>
    >();
    subagentsExtension({
      events,
      registerTool: () => {},
      on(name: string, handler: (event: unknown, ctx: unknown) => unknown) {
        const registered = handlers.get(name) ?? [];
        registered.push(handler);
        handlers.set(name, registered);
      },
    });
    let sessionId: string | undefined = 'parent-a';
    const ctx = {
      cwd: env.tmp,
      hasUI: false,
      sessionManager: { getSessionId: () => sessionId },
    };
    const emit = async (name: string) => {
      for (const handler of handlers.get(name) ?? []) await handler({}, ctx);
    };
    request(events, SUBAGENTS_STATE_REQUEST, {
      sessionId: 'parent-a',
      source: 'consumer',
      data: {},
    });
    expect(snapshots).toEqual([]);
    try {
      await emit('session_start');
      expect(snapshots).toHaveLength(1);
      expect(snapshots[0]?.data).toMatchObject({
        tasks: [],
        totals: { total: 1, completed: 1 },
      });
      for (const name of ['session_start', 'session_tree', 'session_compact']) {
        snapshots.length = 0;
        sessionId = 'parent-b';
        if (name === 'session_start') {
          request(events, SUBAGENTS_STATE_REQUEST, {
            sessionId: 'parent-b',
            source: 'consumer',
            data: {},
          });
          request(events, SUBAGENTS_STATE_REQUEST, {
            sessionId: 'parent-b',
            source: 'consumer',
            data: {},
          });
          expect(snapshots).toEqual([]);
        }
        await emit(name);
        expect(snapshots).toHaveLength(1);
        expect(snapshots[0]?.sessionId).toBe('parent-b');
        expect(snapshots[0]?.data).toMatchObject({
          tasks: [],
          totals: { total: 1, failed: 1, completed: 0 },
        });
      }
      snapshots.length = 0;
      sessionId = 'empty-parent';
      await emit('session_start');
      expect(snapshots[0]?.data).toMatchObject({
        tasks: [],
        totals: { total: 0 },
      });
      snapshots.length = 0;
      sessionId = undefined;
      await emit('session_start');
      request(events, SUBAGENTS_STATE_REQUEST, {
        sessionId: 'parent-b',
        source: 'consumer',
        data: {},
      });
      expect(snapshots).toEqual([]);
    } finally {
      await emit('session_shutdown');
    }
    request(events, SUBAGENTS_STATE_REQUEST, {
      sessionId: 'parent-a',
      source: 'consumer',
      data: {},
    });
    expect(snapshots).toEqual([]);
  });

  it('publishes complete live counts and freshly read history and totals for the switched session on each publication', () => {
    vi.useFakeTimers();
    const { events, snapshots } = collectSnapshots();
    const tasks = [
      task(),
      task({ id: 'task-b', session_id: 'parent-b', status: 'running' }),
      task({ id: 'unowned', session_id: undefined }),
    ];
    const source = taskSource(tasks);
    const publisher = new SubagentsStatePublisher(events, source);
    try {
      publisher.startSession('/workspace-a', 'parent-a');
      source.snapshotSessionTaskCounts.mockReturnValue({
        counts: { running: 1, completed: 2 },
        statusesById: new Map(),
      });
      publisher.startSession('/workspace-b', 'parent-b');
      expect(snapshots[1]?.data.tasks).toEqual([
        {
          id: 'task-b',
          agent: 'worker',
          displayName: 'private task text',
          mode: 'background',
          status: 'running',
          createdAt: 1767225600000,
        },
      ]);
      snapshots.length = 0;
      tasks[1].status = 'stopping';
      source.snapshotSessionTaskCounts.mockReturnValue({
        counts: { stopping: 1, completed: 2 },
        statusesById: new Map(),
      });
      source.update();
      expect(snapshots).toHaveLength(1);
      expect(snapshots[0]?.sessionId).toBe('parent-b');
      expect(
        snapshots[0]?.data.tasks.map(({ id, status }) => ({ id, status })),
      ).toEqual([{ id: 'task-b', status: 'stopping' }]);
      expect(snapshots[0]?.data.counts).toEqual({
        queued: 0,
        running: 0,
        stopping: 1,
        completed: 0,
        failed: 0,
        cancelled: 0,
        interrupted: 0,
      });
      expect(snapshots[0]?.data.totals).toEqual({
        total: 3,
        queued: 0,
        running: 0,
        stopping: 1,
        completed: 2,
        failed: 0,
        cancelled: 0,
        interrupted: 0,
      });
      expect(source.listActiveSessionTasks).toHaveBeenLastCalledWith(
        '/workspace-b',
        'parent-b',
      );
      expect(source.snapshotSessionTaskCounts).toHaveBeenLastCalledWith(
        '/workspace-b',
        'parent-b',
      );
      source.listSessionHistoryByCost.mockClear();
      source.snapshotSessionTaskCounts.mockClear();
      vi.advanceTimersByTime(150);
      source.snapshotSessionTaskCounts.mockReturnValue({
        counts: { stopping: 1, completed: 3 },
        statusesById: new Map(),
      });
      source.update();
      expect(snapshots).toHaveLength(2);
      expect(snapshots[1].data.totals).toMatchObject({
        total: 4,
        completed: 3,
      });

      vi.advanceTimersByTime(50);
      source.snapshotSessionTaskCounts.mockReturnValue({
        counts: { stopping: 1, completed: 4 },
        statusesById: new Map(),
      });
      source.update();
      vi.advanceTimersByTime(99);
      expect(snapshots).toHaveLength(2);
      expect(source.snapshotSessionTaskCounts).toHaveBeenCalledTimes(1);
      expect(source.listSessionHistoryByCost).toHaveBeenCalledTimes(1);
      // Changes persisted after the notification must be read at publication time.
      source.snapshotSessionTaskCounts.mockReturnValue({
        counts: { stopping: 1, completed: 5 },
        statusesById: new Map(),
      });
      source.listSessionHistoryByCost.mockReturnValue([
        task({ id: 'latest-history', session_id: 'parent-b' }),
      ]);
      vi.advanceTimersByTime(1);
      expect(snapshots).toHaveLength(3);
      expect(snapshots[2].data.totals).toMatchObject({
        total: 6,
        completed: 5,
      });
      expect(snapshots[2].data.counts.stopping).toBe(1);
      expect(snapshots[2].data.history.map(({ id }) => id)).toEqual([
        'latest-history',
      ]);
      expect(source.snapshotSessionTaskCounts).toHaveBeenCalledTimes(2);
      expect(source.listSessionHistoryByCost).toHaveBeenCalledTimes(2);
      snapshots.length = 0;
      publisher.startSession('/workspace-b', undefined);
      source.update();
      expect(snapshots).toEqual([]);
    } finally {
      publisher.dispose();
      vi.useRealTimers();
    }
    snapshots.length = 0;
    source.update();
    expect(snapshots).toEqual([]);
  });

  it('coalesces early requests into the readiness snapshot and answers only the current session thereafter', () => {
    const { events, snapshots } = collectSnapshots();
    const source = taskSource([task()]);
    const publisher = new SubagentsStatePublisher(events, source);
    const ask = (sessionId: string) =>
      request(events, SUBAGENTS_STATE_REQUEST, {
        sessionId,
        source: 'consumer',
        data: {},
      });
    try {
      ask('parent-a');
      ask('parent-a');
      ask('foreign-parent');
      source.update();
      expect(snapshots).toEqual([]);
      expect(source.listActiveSessionTasks).not.toHaveBeenCalled();
      publisher.startSession('/workspace', undefined);
      expect(snapshots).toEqual([]);
      publisher.startSession('/workspace', 'parent-a');
      expect(snapshots).toHaveLength(1);
      snapshots.length = 0;
      ask('parent-a');
      ask('foreign-parent');
      events.emit(SUBAGENTS_STATE_REQUEST.name, {
        v: 2,
        source: 'consumer',
        sessionId: 'parent-a',
        at: 0,
        data: {},
      });
      events.emit(SUBAGENTS_STATE_REQUEST.name, {
        v: 2,
        source: 'consumer',
        sessionId: 'parent-a',
        at: 0,
        data: { prompt: 'excluded' },
      });
      expect(snapshots).toHaveLength(1);
      expect(snapshots[0]?.sessionId).toBe('parent-a');
    } finally {
      publisher.dispose();
    }
    snapshots.length = 0;
    ask('parent-a');
    source.update();
    expect(snapshots).toEqual([]);
  });

  it('serializes only summary keys with bounded preview, Unix-ms times and uncapped persisted totals', () => {
    const { events, snapshots } = collectSnapshots();
    const source = taskSource([
      task({
        display_name: 'Review',
        started_at: '2026-01-01T00:00:01.000Z',
        ended_at: '2026-01-01T00:00:02.000Z',
        last_activity_at: '2026-01-01T00:00:01.500Z',
        model: 'provider/model',
        effort: 'max',
        output_preview: 'x'.repeat(900),
        usage: {
          input: 12,
          output: 34,
          cost: 0.125,
          cacheRead: 56,
          cacheWrite: 78,
          turns: 9,
          contextTokens: 90,
        },
        prompt: 'private prompt',
        continuation_prompt: 'private continuation',
        system_prompt: 'private system prompt',
        context: 'private context',
        transcript: 'private transcript',
        result: 'private result',
        thread_snapshot: {
          version: 1,
          source: 'events',
          items: [{ type: 'status', text: 'private thread' }],
        },
        progress_updates: [
          {
            message: 'private progress',
            created_at: '2026-01-01T00:00:01.000Z',
          },
        ],
        pending_questions: [
          {
            request_id: 'private question',
            message: 'private question text',
            created_at: '2026-01-01T00:00:01.000Z',
          },
        ],
        nested_session_path: 'private path',
      }),
    ]);
    const publisher = new SubagentsStatePublisher(events, source);
    try {
      publisher.startSession('/workspace', 'parent-a');
      expect(snapshots).toHaveLength(1);
      const snapshot = snapshots[0];
      expect(Object.keys(snapshot).sort()).toEqual([
        'at',
        'data',
        'sessionId',
        'source',
        'v',
      ]);
      expect(snapshot).toMatchObject({
        v: 2,
        source: '@thoth-agents/pi-subagents',
        sessionId: 'parent-a',
        at: expect.any(Number),
      });
      expect(isSubagentsSnapshot(snapshot.data)).toBe(true);
      expect(Object.keys(snapshot.data).sort()).toEqual([
        'counts',
        'history',
        'tasks',
        'totals',
      ]);
      expect(snapshot.data.tasks).toEqual([
        {
          id: 'task-a',
          agent: 'worker',
          displayName: 'Review',
          mode: 'background',
          status: 'completed',
          model: 'provider/model',
          effort: 'max',
          createdAt: 1767225600000,
          startedAt: 1767225601000,
          endedAt: 1767225602000,
          lastActivityAt: 1767225601500,
          usage: { input: 12, output: 34, cost: 0.125 },
          preview: 'x'.repeat(800),
        },
      ]);
      expect(snapshot.data.counts).toEqual({
        queued: 0,
        running: 0,
        stopping: 0,
        completed: 1,
        failed: 0,
        cancelled: 0,
        interrupted: 0,
      });
      expect(snapshot.data.totals).toEqual({
        total: 158,
        queued: 0,
        running: 0,
        stopping: 0,
        completed: 141,
        failed: 17,
        cancelled: 0,
        interrupted: 0,
      });
      expect(JSON.stringify(snapshot)).not.toContain('private');
      expect(source.listActiveSessionTasks).toHaveBeenCalledWith(
        '/workspace',
        'parent-a',
      );
      expect(source.snapshotSessionTaskCounts).toHaveBeenCalledWith(
        '/workspace',
        'parent-a',
      );
    } finally {
      publisher.dispose();
    }
  });
});

it.each([
  [
    'PHASE: implement / CHANGE: pi-sidebar-ux / SIDEBAR UNIT B (cost)',
    'pi-sidebar-ux · SIDEBAR UNIT B (cost)',
  ],
  [
    'change: pi-sidebar-ux / phase: converge / Verify curves',
    'pi-sidebar-ux · Verify curves',
  ],
  [
    String.raw`PHASE: implement / CHANGE: pi-panel-standard / UNIT 2 (AC-2). Repo root C:\Users\EremesNG\orca\workspaces\thoth-agents\sidebar (git worktree, branch sidebar...`,
    'pi-panel-standard · UNIT 2 (AC-2)',
  ],
  [
    String.raw`PHASE: implement / CHANGE: pi-panel-standard. Repo root C:\Users\...`,
    'pi-panel-standard',
  ],
  [
    'PHASE: implement / CHANGE: pi-panel-standard / UNIT 2; rEpO rOoT /home/user/repo,',
    'pi-panel-standard · UNIT 2',
  ],
  ['Review /home/user/repo / ~/project/src; ~\\project\\src,', 'Review'],
  [
    String.raw`Review C:/Users/name/repo · C:\Users\name\repo; done.`,
    'Review · done',
  ],
  ['Review / Repo root; / fixes,', 'Review / fixes'],
  ['Repo root.', ''],
  [String.raw`Repo root "C:\tmp\x"; Verify labels`, 'Verify labels'],
  ['see `/usr/local/bin` then build', 'see then build'],
  ["'~/.pi/agent' settings", 'settings'],
  ['"fix a/b" toggle', '"fix a/b" toggle'],
  ['`/subagents` command', '`/subagents` command'],
  [String.raw`"~\project\src" settings`, 'settings'],
  [String.raw`'C:\tmp\x' settings`, 'settings'],
  ['"https://example.com/path" toggle', '"https://example.com/path" toggle'],
  [
    String.raw`PHASE: converge / CHANGE: pi-sidebar-ux / Repo root "C:\tmp\x"; Verify labels`,
    'pi-sidebar-ux · Verify labels',
  ],
  [
    'PHASE: converge / CHANGE: pi-sidebar-ux / see `/usr/local/bin` then build',
    'pi-sidebar-ux · see then build',
  ],
  [
    "PHASE: converge / CHANGE: pi-sidebar-ux / '~/.pi/agent' settings",
    'pi-sidebar-ux · settings',
  ],
  [
    'PHASE: converge / CHANGE: pi-sidebar-ux / "fix a/b" toggle',
    'pi-sidebar-ux · "fix a/b" toggle',
  ],
  [
    'PHASE: converge / CHANGE: pi-sidebar-ux / `/subagents` command',
    'pi-sidebar-ux · `/subagents` command',
  ],
  [String.raw`C:\Users\name\repo`, ''],
  ['/home/user/repo', ''],
  ['~/project/src', ''],
  ['~\\project\\src', ''],
  [
    'Keep /single and https://example.com/path',
    'Keep /single and https://example.com/path',
  ],
  ['./a/b toggle', './a/b toggle'],
  ['../a/b toggle', '../a/b toggle'],
  ['Review (/home/user/repo) toggle', 'Review ( ) toggle'],
  [String.raw`Review (C:\Users\name\repo) toggle`, 'Review ( ) toggle'],
  ['fix ./a/b toggle', 'fix ./a/b toggle'],
  ['fix a/b toggle', 'fix a/b toggle'],
  ['AC-1/AC-2 sync', 'AC-1/AC-2 sync'],
  [
    'PHASE: implement / CHANGE: pi-sidebar-ux / fix ./a/b toggle',
    'pi-sidebar-ux · fix ./a/b toggle',
  ],
  [
    'PHASE: implement / CHANGE: pi-sidebar-ux / fix a/b toggle',
    'pi-sidebar-ux · fix a/b toggle',
  ],
  [
    'PHASE: implement / CHANGE: pi-sidebar-ux / AC-1/AC-2 sync',
    'pi-sidebar-ux · AC-1/AC-2 sync',
  ],
  ['/subagents command', '/subagents command'],
  ['fix /subagents ▸ detail', 'fix /subagents ▸ detail'],
  ['https://example.com/path/', 'https://example.com/path/'],
  [
    'PHASE: implement / CHANGE: pi-sidebar-ux / /subagents command',
    'pi-sidebar-ux · /subagents command',
  ],
  [
    'PHASE: implement / CHANGE: pi-sidebar-ux / fix /subagents ▸ detail',
    'pi-sidebar-ux · fix /subagents ▸ detail',
  ],
  [
    'PHASE: implement / CHANGE: pi-sidebar-ux / https://example.com/path/',
    'pi-sidebar-ux · https://example.com/path/',
  ],
  ['PHASE: verify / CHANGE: pi-sidebar-ux', 'pi-sidebar-ux'],
  ['PHASE: verify', ''],
  ['CHANGE: pi-sidebar-ux / PHASE: verify', 'pi-sidebar-ux'],
  ['PHASE: implement / Fix the plot', 'Fix the plot'],
  ['CHANGE: pi-sidebar-ux / Fix the plot', 'pi-sidebar-ux · Fix the plot'],
  [
    'Keep PHASE: implement / in task text',
    'Keep PHASE: implement / in task text',
  ],
])('derives envelope-free live and persisted labels from %s', (raw, expected) => {
  const { events, snapshots } = collectSnapshots();
  const source = taskSource([
    task({ id: 'live', task: `## delegated task\n${raw}` }),
  ]);
  source.listSessionHistoryByCost.mockReturnValue([
    task({ id: 'old', task: raw }),
    task({
      id: 'named',
      task: raw,
      display_name: String.raw` Explicit Repo root C:\Users\name\repo; `,
    }),
  ]);
  const publisher = new SubagentsStatePublisher(events, source);
  try {
    publisher.startSession('/workspace', 'parent-a');
    expect(snapshots[0].data.tasks[0].displayName).toBe(expected || 'worker');
    expect(snapshots[0].data.history.map((entry) => entry.displayName)).toEqual(
      [
        expected || 'worker',
        String.raw` Explicit Repo root C:\Users\name\repo; `,
      ],
    );
    expect(
      formatTaskSummary(
        source.listActiveSessionTasks('/workspace', 'parent-a')[0],
      ),
    ).toBe(expected);
  } finally {
    publisher.dispose();
  }
});
