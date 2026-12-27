import { describe, expect, it, vi } from 'vitest';
import type { ToolState } from '../../opencode/tool-rpc';
import { makeToolState } from './fixtures';
import { runToolsFlow, type ToolsFlowPorts } from './flow';

type Opt = {
  title: string;
  value: unknown;
  disabled?: boolean;
  description?: string;
};
type Step = (
  options: readonly Opt[],
  title: string,
  current?: unknown,
) => unknown;

const choose =
  (text: string): Step =>
  (options) => {
    const match = options.find((o) => o.title.includes(text));
    if (!match)
      throw new Error(
        `no option "${text}" in ${options.map((o) => o.title).join(' | ')}`,
      );
    return match.value;
  };
const esc: Step = () => undefined;

function harness(
  steps: Step[],
  opts: {
    prompts?: (string | undefined)[];
    confirms?: boolean[];
    rpc?: Partial<ToolsFlowPorts['rpc']>;
  } = {},
) {
  let state = makeToolState();
  const prompts = [...(opts.prompts ?? [])];
  const confirms = [...(opts.confirms ?? [])];
  const toasts: string[] = [];
  const titles: string[] = [];
  const queue = [...steps];
  const current = async () => ({ ok: true as const, value: state });
  const rpc = {
    state: vi.fn(current),
    save: vi.fn(current),
    reset: vi.fn(current),
    ...opts.rpc,
  } as ToolsFlowPorts['rpc'];
  const ports: ToolsFlowPorts = {
    rpc,
    ui: {
      select: (async (o: {
        options: readonly Opt[];
        title: string;
        current?: unknown;
      }) => {
        const step = queue.shift();
        if (!step) throw new Error(`unexpected select: ${o.title}`);
        titles.push(o.title);
        return step(o.options, o.title, o.current);
      }) as never,
      prompt: async () => prompts.shift(),
      confirm: async () => confirms.shift(),
      alert: async () => undefined,
      toast: { show: (o) => toasts.push(o.message) },
    },
  };
  return {
    run: async () => {
      await runToolsFlow(ports);
      expect(queue).toHaveLength(0);
    },
    rpc,
    toasts,
    titles,
    setState: (next: ToolState) => {
      state = next;
    },
  };
}

describe('tool permissions flow', () => {
  it('lists the three specialists with summaries and scope markers', async () => {
    const h = harness([
      (options) => {
        expect(options.map((o) => o.value)).toEqual([
          'designer',
          'oracle',
          'worker',
        ]);
        expect(options[1]).toMatchObject({
          description: '2 denied, 1 ask',
        });
        expect(options[1].title).toMatch(/^G /);
        expect(options[2].title).toMatch(/^P /);
        return undefined;
      },
    ]);
    await h.run();
    expect(h.rpc.state).toHaveBeenCalledWith({});
  });

  it('defaults scope to the effective scope and edits inherit/allow/ask/deny', async () => {
    const h = harness([
      choose('oracle'),
      (options) => {
        expect(options.find((o) => o.title === 'global')).toBeTruthy();
        return 'global';
      },
      (options, title) => {
        expect(title).toContain('oracle (global)');
        const bash = options.find((o) => o.title.includes('bash'));
        expect(bash?.description).toContain('default (inherited)');
        const gh = options.find((o) => o.title.includes('github'));
        expect(gh?.description).toBe(
          'via github* · github_search, github_issue',
        );
        return choose('bash')(options, title);
      },
      choose('deny'), // set bash deny
      choose('webfetch'),
      choose('Inherit'), // drop webfetch
      (options) => {
        expect(options.find((o) => o.title.includes('Save'))).toBeTruthy();
        expect(
          options.find((o) => o.title.includes('deny  bash'))?.title,
        ).toContain('*');
        return choose('Save changes')(options, '');
      },
      choose('Back'),
      esc,
    ]);
    await h.run();
    expect(h.rpc.save).toHaveBeenCalledWith({
      scope: 'global',
      role: 'oracle',
      baseRevision: 'g1',
      overrides: [
        { action: 'github*', effect: 'ask' },
        { action: 'mcp_gone_*', effect: 'deny' },
        { action: 'bash', effect: 'deny' },
      ],
    });
  });

  it('preselects project scope for a role with project rules', async () => {
    const seen: unknown[] = [];
    const h = harness([
      choose('worker'),
      (options, title, current) => {
        seen.push(current, title);
        return options[1].value;
      },
      esc,
      esc,
    ]);
    await h.run();
    expect(seen[0]).toBe('project');
    expect(seen[1]).toContain('project rules apply after global');
  });

  it('explains Oracle write locks on both the row and the manual pattern path', async () => {
    const h = harness(
      [
        choose('oracle'),
        choose('global'),
        choose('edit'),
        choose('Add pattern'),
        esc,
        esc,
      ],
      { prompts: ['edit', undefined] },
    );
    const state = makeToolState();
    state.inventory.push({ action: 'edit', tools: ['patch'], locked: false });
    state.roles
      .find(({ role }) => role === 'oracle')
      ?.actions.push({
        action: 'edit',
        locked: true,
        baseEffect: 'deny',
        effect: 'deny',
        origin: 'default',
      });
    h.setState(state);
    await h.run();
    expect(h.toasts).toEqual([
      'edit is locked: Oracle is read-only.',
      'edit is locked: Oracle is read-only.',
    ]);
    expect(h.rpc.save).not.toHaveBeenCalled();
  });

  it('shows a toast for the locked subagent row', async () => {
    const h = harness([
      choose('worker'),
      choose('global'),
      (options, title) => {
        const row = options.find((o) => o.title.includes('subagent'));
        expect(row?.description).toContain('locked');
        return choose('subagent')(options, title);
      },
      esc,
      esc,
    ]);
    await h.run();
    expect(h.toasts.join()).toContain('subagent is locked');
    expect(h.rpc.save).not.toHaveBeenCalled();
  });

  it('adds a pattern with live match count and manual-entry list', async () => {
    const h = harness(
      [
        choose('worker'),
        choose('global'),
        (options, title) => {
          expect(
            options.filter((o) => (o as { category?: string }).category),
          ).not.toHaveLength(0);
          return choose('Add pattern')(options, title);
        },
        (_o, title) => {
          expect(title).toContain('github_x* matches 0 actions');
          return 'edit';
        },
        (_o, title) => {
          expect(title).toContain('github* matches 1 action');
          return 'deny';
        },
        (options, title) => {
          expect(
            options.find((o) => o.title.includes('github*'))?.description,
          ).toBe('matches 1 action');
          return choose('Save changes')(options, title);
        },
        choose('Back'),
        esc,
      ],
      { prompts: ['  ', 'subagent', 'github_x*', 'github*'] },
    );
    await h.run();
    expect(h.toasts[0]).toMatch(/Enter/);
    expect(h.toasts[1]).toMatch(/locked/);
    expect(h.rpc.save).toHaveBeenCalledWith(
      expect.objectContaining({
        overrides: [{ action: 'github*', effect: 'deny' }],
      }),
    );
  });

  it('removes manual entries and keeps no-match entries visible', async () => {
    const h = harness([
      choose('oracle'),
      choose('global'),
      (options, title) => {
        expect(
          options.find((o) => o.title.includes('mcp_gone_*'))?.description,
        ).toContain('no registered tool');
        return choose('mcp_gone_*')(options, title);
      },
      choose('Remove entry'),
      choose('Back'),
      choose('Discard'),
      esc,
    ]);
    await h.run();
    expect(h.rpc.save).not.toHaveBeenCalled();
  });

  it('settles dirty drafts on leave: keep editing, then save', async () => {
    const h = harness([
      choose('worker'),
      choose('global'),
      choose('bash'),
      choose('deny'),
      choose('Back'),
      choose('Keep editing'),
      choose('Back'),
      choose('Save'),
      esc,
    ]);
    await h.run();
    expect(h.rpc.save).toHaveBeenCalledOnce();
  });

  it('discarding on leave does not save', async () => {
    const h = harness([
      choose('worker'),
      choose('global'),
      choose('bash'),
      choose('deny'),
      choose('Back'),
      choose('Discard'),
      esc,
    ]);
    await h.run();
    expect(h.rpc.save).not.toHaveBeenCalled();
  });

  it('resets scoped overrides after confirmation', async () => {
    const h = harness(
      [
        choose('oracle'),
        choose('global'),
        choose('Reset global overrides'),
        choose('Back'),
        esc,
      ],
      { confirms: [true] },
    );
    await h.run();
    expect(h.rpc.reset).toHaveBeenCalledWith({
      scope: 'global',
      role: 'oracle',
      baseRevision: 'g1',
    });
  });

  it('does not reset when cancelled', async () => {
    const h = harness(
      [
        choose('oracle'),
        choose('global'),
        choose('Reset global overrides'),
        choose('Back'),
        esc,
      ],
      { confirms: [false] },
    );
    await h.run();
    expect(h.rpc.reset).not.toHaveBeenCalled();
  });

  it('offers reload on TOOLS_CONFLICT and keeps the draft otherwise', async () => {
    const conflict = async () => ({
      ok: false as const,
      error: { code: 'TOOLS_CONFLICT' as const, message: 'changed' },
    });
    const keep = harness(
      [
        choose('oracle'),
        choose('global'),
        choose('bash'),
        choose('deny'),
        choose('Save changes'),
        (options) => {
          expect(
            options.find((o) => o.title.includes('deny  bash'))?.title,
          ).toContain('*');
          return choose('Back')(options, '');
        },
        choose('Discard'),
        esc,
      ],
      { rpc: { save: conflict }, confirms: [false] },
    );
    await keep.run();

    const reload = harness(
      [
        choose('oracle'),
        choose('global'),
        choose('bash'),
        choose('deny'),
        choose('Save changes'),
        (options) => {
          expect(options.find((o) => o.title.includes('Save'))).toBeUndefined();
          return choose('Back')(options, '');
        },
        esc,
      ],
      { rpc: { save: conflict }, confirms: [true] },
    );
    await reload.run();
    expect(reload.rpc.state).toHaveBeenCalledTimes(2);
  });

  it('reports errors as CODE: message toasts', async () => {
    const h = harness(
      [
        choose('oracle'),
        choose('global'),
        choose('bash'),
        choose('deny'),
        choose('Save changes'),
        choose('Back'),
        choose('Discard'),
        esc,
      ],
      {
        rpc: {
          save: async () => ({
            ok: false as const,
            error: { code: 'INVALID_REQUEST' as const, message: 'nope' },
          }),
        },
      },
    );
    await h.run();
    expect(h.toasts).toContain('INVALID_REQUEST: nope');
  });

  it('toasts when state cannot be loaded', async () => {
    const h = harness([], {
      rpc: {
        state: async () => ({
          ok: false as const,
          error: { code: 'OPERATION_FAILED' as const, message: 'boom' },
        }),
      },
    });
    await h.run();
    expect(h.toasts).toEqual(['OPERATION_FAILED: boom']);
  });

  it('shows that an empty project list inherits global without offering a mask', async () => {
    const h = harness([
      choose('oracle'),
      choose('project'),
      (options, title) => {
        expect(title).toContain('inherits global');
        expect(
          options.find((o) => o.title.includes('webfetch'))?.description,
        ).toContain('global override');
        expect(options.some((o) => /mask|save empty/i.test(o.title))).toBe(
          false,
        );
        return choose('Back')(options, title);
      },
      esc,
    ]);
    await h.run();
    expect(h.rpc.save).not.toHaveBeenCalled();
  });

  it('saves only the project draft rules while previewing inherited global rules', async () => {
    const h = harness([
      choose('oracle'),
      choose('project'),
      choose('bash'),
      choose('ask'),
      (options, title) => {
        expect(
          options.find((o) => o.title.includes('ask   bash')),
        ).toBeTruthy();
        expect(
          options.find((o) => o.title.includes('deny  webfetch'))?.description,
        ).toContain('global override');
        return choose('Save changes')(options, title);
      },
      choose('Back'),
      esc,
    ]);
    await h.run();
    expect(h.rpc.save).toHaveBeenCalledWith({
      scope: 'project',
      role: 'oracle',
      baseRevision: 'r0',
      overrides: [{ action: 'bash', effect: 'ask' }],
    });
  });
});
