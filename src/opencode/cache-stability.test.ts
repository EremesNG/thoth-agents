import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Plugin } from '@opencode/plugin';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import plugin from '../index';

type Context = Plugin.Context;
type TransformDomain = 'agent' | 'tool' | 'mcp' | 'command' | 'skill';
type Transform<D extends TransformDomain> = Parameters<
  Context[D]['transform']
>[0];
type Editor<D extends TransformDomain> = Parameters<Transform<D>>[0];
type Callback = (input: never) => void | Promise<void>;

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'thoth-cache-'));
  // Exercise the real config loader without reading the operator's config.
  vi.stubEnv('OPENCODE_CONFIG_DIR', join(directory, 'config'));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  await rm(directory, { recursive: true, force: true });
});

async function host() {
  const transforms: { [D in TransformDomain]: Transform<D>[] } = {
    agent: [],
    tool: [],
    mcp: [],
    command: [],
    skill: [],
  };
  const hooks = new Map<string, Callback[]>();
  const registrations: string[] = [];
  const registration = { dispose: async () => {} };
  function transform<D extends TransformDomain>(domain: D) {
    return async (callback: Transform<D>) => {
      registrations.push(`${domain}.transform`);
      transforms[domain].push(callback);
      return registration;
    };
  }
  function hook(domain: string) {
    return async (name: string, callback: Callback) => {
      const key = `${domain}.${name}`;
      registrations.push(key);
      hooks.set(key, [...(hooks.get(key) ?? []), callback]);
      return registration;
    };
  }
  const put = vi.fn<Context['session']['instructions']['entry']['put']>(
    async () => {},
  );
  const subscriptions: Parameters<Context['event']['subscribe']>[0][] = [];
  let finishEvents = () => {};
  const eventsDone = new Promise<void>((resolve) => {
    finishEvents = resolve;
  });
  const subscribe: Context['event']['subscribe'] = (options) => {
    registrations.push('event.subscribe');
    subscriptions.push(options);
    return {
      async *[Symbol.asyncIterator]() {
        // A finite subscription leaves no detached consumer after setup.
        yield* [];
        finishEvents();
      },
    };
  };
  const stored = new Map<
    string,
    Awaited<ReturnType<Context['storage']['get']>>
  >();
  const storage = {
    get: async (key) => stored.get(key),
    set: async (key, value) => {
      stored.set(key, value);
    },
  } satisfies Pick<Context['storage'], 'get' | 'set'>;
  const domains = {
    agent: { transform: transform('agent') },
    tool: { transform: transform('tool'), hook: hook('tool') },
    mcp: { transform: transform('mcp') },
    command: { transform: transform('command') },
    skill: { transform: transform('skill') },
    permission: { hook: hook('permission') },
    session: {
      hook: hook('session'),
      instructions: { entry: { put } },
    },
    event: { subscribe },
    rpc: { register: vi.fn(async () => registration) },
  } satisfies {
    [D in TransformDomain]: Pick<Context[D], 'transform'>;
  } & {
    permission: Pick<Context['permission'], 'hook'>;
    session: Pick<Context['session'], 'hook'> & {
      instructions: {
        entry: Pick<Context['session']['instructions']['entry'], 'put'>;
      };
    };
    event: Pick<Context['event'], 'subscribe'>;
    rpc: { register: ReturnType<typeof vi.fn> };
  };
  // Only the registration surface is needed; absent host APIs fail loudly.
  await plugin.setup({
    location: { directory },
    storage,
    ...domains,
  } as unknown as Context);
  await eventsDone;
  async function call(name: string, input: unknown) {
    const callbacks = hooks.get(name);
    expect(callbacks, `missing registration: ${name}`).toBeDefined();
    for (const callback of callbacks ?? []) await callback(input as never);
  }
  return { transforms, hooks, registrations, subscriptions, put, call };
}

type Host = Awaited<ReturnType<typeof host>>;

function definitions(h: Host) {
  const agents: { id: string; system: string | undefined }[] = [];
  const tools: { name: string; description: string; schema: unknown }[] = [];
  const editor = {
    update(id, update) {
      const agent = { id } as Parameters<typeof update>[0];
      update(agent);
      agents.push({ id, system: agent.system });
    },
    default() {},
    remove() {},
  } satisfies Pick<Editor<'agent'>, 'update' | 'default' | 'remove'>;
  for (const transform of h.transforms.agent)
    transform(editor as Editor<'agent'>);
  const toolEditor = {
    add(tool) {
      tools.push({
        name: tool.name,
        description: tool.description,
        schema: z.toJSONSchema(tool.input as z.ZodType),
      });
    },
  } satisfies Pick<Editor<'tool'>, 'add'>;
  for (const transform of h.transforms.tool)
    transform(toolEditor as Editor<'tool'>);
  return { agents, tools };
}

function prefix() {
  return {
    system: [{ text: 'Host system prefix' }],
    tools: {
      existing: { description: 'Host tool', input: { type: 'object' } },
    },
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'Earlier request' }] },
      {
        role: 'assistant',
        content: [{ type: 'text', text: 'Earlier answer' }],
      },
    ],
  };
}

async function record(id: string, title = id) {
  const root = join(directory, '.thoth', 'changes');
  await mkdir(root, { recursive: true });
  await writeFile(join(root, `${id}.md`), `# ${title}\n`);
}

describe('real v2 setup cache-stability guard', () => {
  it('captures every registration including the single request context hook', async () => {
    const h = await host();
    expect(h.registrations).toEqual([
      'agent.transform',
      'tool.transform',
      'mcp.transform',
      'command.transform',
      'skill.transform',
      'permission.evaluate',
      'tool.execute.before',
      'tool.execute.after',
      'session.retry',
      'session.prompt',
      'session.compaction',
      'session.context',
      'event.subscribe',
    ]);
    expect(h.hooks.get('session.context')).toHaveLength(1);
    expect(h.subscriptions).toEqual([
      {
        types: ['session.created', 'session.status', 'session.deleted'],
        signal: expect.any(AbortSignal),
      },
    ]);
  });

  it('renders byte-identical agent systems and tool definitions in independent setups', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2025-01-01T00:00:00Z'));
    const first = definitions(await host());
    vi.setSystemTime(new Date('2026-06-15T12:34:56Z'));
    // No sorting/canonicalization: iteration order is part of the cached bytes.
    const second = definitions(await host());
    expect(first.agents).toHaveLength(4);
    expect(first.tools).toHaveLength(6);
    for (const agent of first.agents) expect(agent.system).toBeTruthy();
    for (const tool of first.tools) {
      expect(tool.description).toBeTruthy();
      expect(tool.schema).toMatchObject({ type: 'object' });
    }
    expect(JSON.stringify(second.agents)).toBe(JSON.stringify(first.agents));
    expect(JSON.stringify(second.tools)).toBe(JSON.stringify(first.tools));
  });

  it('publishes deterministic keyed instructions only when the rendered state changes', async () => {
    await record('zeta');
    await record('alpha');
    const first = await host();
    const second = await host();
    const input = { sessionID: 'parent', ...prefix() };
    const original = structuredClone(input);
    for (const h of [first, second]) {
      await h.call('session.prompt', input);
      await Promise.all([
        h.call('session.prompt', input),
        h.call('session.prompt', input),
      ]);
      expect(h.put).toHaveBeenCalledTimes(1);
    }
    expect(input).toEqual(original);
    expect(first.put.mock.calls).toEqual(second.put.mock.calls);
    expect(first.put.mock.calls[0][0]).toEqual({
      sessionID: 'parent',
      key: 'thoth.state',
      value:
        'Thoth state\nActive SDD records:\n- .thoth/changes/alpha.md — alpha\n- .thoth/changes/zeta.md — zeta\nRunning delegated sessions:\n- none',
    });
    // Inventory changed, rendered value did not: still no write.
    await record('alpha');
    await first.call('session.prompt', input);
    expect(first.put).toHaveBeenCalledTimes(1);
    await record('beta');
    await first.call('session.prompt', input);
    expect(first.put).toHaveBeenCalledTimes(2);
    expect(first.put.mock.calls[1][0].value).toContain('beta.md — beta');
    await first.call('session.prompt', input);
    expect(first.put).toHaveBeenCalledTimes(2);
  });

  it('keeps the request prefix byte-stable after an Oracle verdict and a record edit', async () => {
    const h = await host();
    const recordPath = join(directory, 'reviewed.md');
    await writeFile(recordPath, '## Authorization\nAUTHORIZED\n');
    const envelope = {
      schemaVersion: 1,
      role: 'oracle',
      status: 'complete',
      conclusion: 'The implementation passed.',
      evidence: [
        {
          id: 'e1',
          kind: 'file',
          locator: 'src/example.ts',
          claim: 'Checked.',
          basis: 'observed',
          uncertainty: 'none',
        },
      ],
      verification: [
        {
          check: 'focused tests',
          method: 'vitest',
          outcome: 'pass',
          evidenceIds: ['e1'],
          reason: 'Passed.',
        },
      ],
      risks: [],
      openQuestions: [],
      nextAction: null,
      review: {
        kind: 'final-verification',
        verdict: 'PASS',
        reviewedRecord: 'reviewed.md',
        // SHA-256 of the empty prefix before the Authorization heading.
        reviewedRecordSha256:
          'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      },
    };
    const text = `<subagent sessionID="child" state="completed" description="Verify">\n\`\`\`thoth-result\n${JSON.stringify(envelope)}\n\`\`\`\n</subagent>`;
    const completion = {
      id: 'msg_completion',
      role: 'user',
      metadata: {
        source: 'subagent',
        childID: 'child',
        agent: 'oracle',
        state: 'completed',
      },
      content: [{ type: 'text', text }],
    };
    const transcript = { sessionID: 'ses_parent', ...prefix() };
    transcript.messages.push(completion);
    const original = structuredClone(transcript);
    const first = { ...transcript };
    await h.call('session.context', first);
    const delivered = first.messages.at(-1)?.content[0].text;
    expect(delivered?.slice(text.length)).toMatch(
      /^\n\nthoth-gate-verdict .*"valid":true.*"recordDigest":"match"/,
    );
    expect(transcript).toEqual(original);
    expect(first.messages.slice(0, -1)).toEqual(original.messages.slice(0, -1));
    const cachedBytes = JSON.stringify(first);

    await writeFile(recordPath, '# Changed\n## Authorization\nAUTHORIZED\n');
    const next = structuredClone(transcript);
    next.messages.push({
      role: 'user',
      content: [{ type: 'text', text: 'Later request' }],
    });
    await h.call('session.context', next);

    expect(
      JSON.stringify({ ...next, messages: next.messages.slice(0, -1) }),
    ).toBe(cachedBytes);
  });

  it('appends one deterministic model-family part for Thoth agents only', async () => {
    const h = await host();
    const request = (agent: string, id: string) => ({
      sessionID: 'ses_family',
      agent,
      model: { providerID: 'p', id },
      ...prefix(),
    });
    const claude = request('worker', 'claude-sonnet-5-5');
    await h.call('session.context', claude);
    expect(claude.system).toHaveLength(2);
    expect(claude.system[0]).toEqual({ text: 'Host system prefix' });
    expect(claude.system[1]).toMatchObject({ type: 'text' });
    expect(claude.system[1].text).toMatch(/^<model-profile family="claude">/);
    expect(claude.messages).toEqual(prefix().messages);
    expect(claude.tools).toEqual(prefix().tools);
    const bytes = JSON.stringify(claude);

    // Same model: byte-identical request; repeated hook runs do not duplicate.
    const again = request('worker', 'claude-sonnet-5-5');
    await h.call('session.context', again);
    expect(JSON.stringify(again)).toBe(bytes);
    await h.call('session.context', again);
    expect(again.system).toHaveLength(2);

    // A fallback retry on another family swaps the part.
    const fallback = request('orchestrator', 'gemini-3.1-pro');
    await h.call('session.context', fallback);
    expect(fallback.system).toHaveLength(2);
    expect(fallback.system[1].text).toMatch(/family="gemini"/);

    for (const untouched of [
      request('build', 'claude-sonnet-5-5'),
      request('oracle', 'gemma-4-31b-it'),
    ]) {
      await h.call('session.context', untouched);
      expect(untouched.system).toEqual(prefix().system);
    }
  });

  it('never removes or mutates host parts that resemble a family overlay', async () => {
    const h = await host();
    const house = {
      text: '<model-profile family="house">\n- host rule\n</model-profile>\nMore host instructions',
    };
    const hostSystem = [{ text: 'Host system prefix' }, house];
    const request = {
      sessionID: 'ses_collide',
      agent: 'worker',
      model: { providerID: 'p', id: 'claude-sonnet-5-5' },
      ...prefix(),
      system: hostSystem,
    };
    await h.call('session.context', request);
    expect(hostSystem).toEqual([{ text: 'Host system prefix' }, house]);
    expect(request.system.slice(0, 2)).toEqual(hostSystem);
    expect(request.system).toHaveLength(3);
    expect(request.system[2].text).toMatch(/^<model-profile family="claude">/);

    // Same request object, switched model: the Thoth part is replaced once.
    request.model = { providerID: 'p', id: 'gemini-4-neon' };
    await h.call('session.context', request);
    expect(request.system.slice(0, 2)).toEqual(hostSystem);
    expect(request.system).toHaveLength(3);
    expect(request.system[2].text).toMatch(/^<model-profile family="gemini">/);

    // Generic model: only the Thoth part goes; host parts stay.
    request.model = { providerID: 'p', id: 'gemma-4-31b-it' };
    await h.call('session.context', request);
    expect(request.system).toEqual(hostSystem);
  });

  it('keeps retry and permission decisions out of the cached prefix', async () => {
    const h = await host();
    const retry = {
      ...prefix(),
      sessionID: 'parent',
      agent: 'worker',
      model: { providerID: 'p', id: 'a' },
      error: { type: 'provider.rate-limit', message: 'limited' },
      attempt: 1,
      decision: { retry: false },
    };
    const original = structuredClone(retry);
    await h.call('session.retry', retry);
    expect({ ...retry, decision: original.decision }).toEqual(original);
    const permission = {
      ...prefix(),
      sessionID: 'parent',
      agent: 'worker',
      action: 'subagent',
      resources: ['oracle'],
      effect: 'allow',
    };
    const originalPermission = structuredClone(permission);
    await h.call('permission.evaluate', permission);
    expect(permission.effect).toBe('deny');
    expect(permission.system).toEqual(originalPermission.system);
    expect(permission.tools).toEqual(originalPermission.tools);
    expect(permission.messages).toEqual(originalPermission.messages);
  });

  it.each([
    false,
    true,
  ])('preserves the compaction prefix and host result (result=%s)', async (hasResult) => {
    const h = await host();
    const input = {
      sessionID: 'parent',
      ...prefix(),
      ...(hasResult
        ? { result: { summary: 'Host summary', metadata: { host: true } } }
        : {}),
    };
    const original = structuredClone(input);
    const result = input.result;
    const messages = [...input.messages];
    await h.call('session.compaction', input);
    expect(input.system).toEqual(original.system);
    expect(input.tools).toEqual(original.tools);
    expect(input.messages.slice(0, messages.length)).toEqual(original.messages);
    for (const [index, message] of messages.entries())
      expect(input.messages[index]).toBe(message);
    if (result) {
      expect(input.result).toBe(result);
      expect(input.result?.summary).toBe(
        `Host summary\n\n${h.put.mock.calls[0][0].value}`,
      );
      expect(input.result?.metadata).toEqual({ host: true });
      expect(input.messages).toHaveLength(messages.length);
    } else {
      expect(input).not.toHaveProperty('result');
      expect(input.messages).toHaveLength(messages.length + 1);
      expect(input.messages.at(-1)?.content[0].text).toBe(
        `Preserve this current Thoth state in the compaction summary:\n${h.put.mock.calls[0][0].value}`,
      );
    }
  });
});
