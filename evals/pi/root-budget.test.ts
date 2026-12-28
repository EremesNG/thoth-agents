import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { afterEach, expect, it, vi } from 'vitest';
import { runEvaluation } from './harness';
import { liveCases } from './live-cases';
import { bindRootBudget, RootBudget } from './root-budget';
import { syntheticProvider } from './synthetic-provider';

const cost = { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 };
const model = { id: 'claude-opus-5-6', cost };
const url = 'https://api.anthropic.com/v1/messages';
function request(text: string, extra = '') {
  return {
    method: 'POST',
    body: JSON.stringify({
      model: model.id,
      max_tokens: 100000,
      messages: [
        { role: 'user', content: text },
        ...(extra ? [{ role: 'assistant', content: extra }] : []),
      ],
    }),
  };
}
const usage = {
  input: 10,
  cacheRead: 1000,
  cacheWrite: 2000,
  cost: { total: 0.08 },
};
function fixture(limit = 0.2) {
  const refuse = vi.fn();
  const transport = vi.fn(
    async (_input: unknown, _init?: RequestInit) => new Response(),
  );
  const budget = new RootBudget(model, limit, refuse, transport, 1000);
  return { transport, budget, refuse };
}
afterEach(() => vi.unstubAllGlobals());

it('clamps output, charges cache-write rates and holds simultaneous and unknown requests', async () => {
  const { budget, transport, refuse } = fixture();
  const body = request('ü'.repeat(10000));
  const first = budget.request();
  const pending = first.fetch(url, body);
  await expect(budget.request().fetch(url, body)).rejects.toThrow(
    /root cost cap/,
  );
  await pending;
  expect(JSON.parse(String(transport.mock.calls[0][1]?.body)).max_tokens).toBe(
    1000,
  );
  expect(transport).toHaveBeenCalledTimes(1);
  expect(refuse).toHaveBeenCalledOnce();
});

it('settles only the successful attempt; a timed-out retry remains reserved', async () => {
  const { budget, transport } = fixture(0.26);
  const turn = budget.request();
  const body = request('x'.repeat(18000));
  transport.mockRejectedValueOnce(new Error('timeout'));
  await expect(turn.fetch(url, body)).rejects.toThrow('timeout');
  await turn.fetch(url, body);
  turn.finish({ stopReason: 'toolUse', usage });
  await expect(
    budget.request().fetch(url, request('y'.repeat(13000))),
  ).rejects.toThrow(/root cost cap/);
  expect(transport).toHaveBeenCalledTimes(2);
});

it('uses reported input including cache only for an identical prefix, and reserves new bytes', async () => {
  const { budget, transport } = fixture(0.17);
  const first = budget.request();
  const text = 'x'.repeat(18000);
  await first.fetch(url, request(text));
  first.finish({ stopReason: 'toolUse', usage });
  const next = budget.request();
  await next.fetch(url, request(text, 'ok'));
  next.finish({
    stopReason: 'toolUse',
    usage: { ...usage, cost: { total: 0.01 } },
  });
  await expect(
    budget.request().fetch(url, request(`y${text.slice(1)}`, 'ok')),
  ).rejects.toThrow(/root cost cap/);
  expect(transport).toHaveBeenCalledTimes(2);
});

it('counts the reported cache reads and writes and all newly appended bytes', async () => {
  const { budget, transport } = fixture(0.15);
  const first = budget.request();
  const text = 'a'.repeat(5000);
  await first.fetch(url, request(text));
  first.finish({ stopReason: 'toolUse', usage });
  // $0.08 reported + $0.02 output + 0.05 for 10k tokens. This extension
  // fits only if the cache tokens or the appended UTF-8 bytes are dropped.
  await expect(
    budget.request().fetch(url, request(text, 'é'.repeat(3400))),
  ).rejects.toThrow(/root cost cap/);
  expect(transport).toHaveBeenCalledOnce();
});

it('keeps the full reservation for unknown usage and rejects unsupported inputs', async () => {
  const { budget, transport } = fixture();
  const turn = budget.request();
  await turn.fetch(url, request('x'.repeat(20000)));
  turn.finish({ stopReason: 'error', usage: { ...usage, cost: { total: 0 } } });
  await expect(
    budget.request().fetch(url, request('x'.repeat(20000))),
  ).rejects.toThrow(/root cost cap/);
  expect(transport).toHaveBeenCalledOnce();
  const other = fixture();
  await expect(
    other.budget.request().fetch(url, {
      ...request(''),
      body: request('image').body.replace('"image"', '[{"type":"image"}]'),
    }),
  ).rejects.toThrow();
  expect(other.transport).not.toHaveBeenCalled();
});

it('reserves the documented image maximum instead of the encoded bytes', async () => {
  const image = (source: object) => ({
    ...request(''),
    body: JSON.stringify({
      model: model.id,
      max_tokens: 1000,
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'shot',
              content: [{ type: 'image', source }],
            },
          ],
        },
      ],
    }),
  });
  const png = (data: string) => image({ type: 'base64', data });
  // $0.02 output + about $0.036 for 5000 image and 2048 framing tokens.
  const tight = fixture(0.05);
  await expect(
    tight.budget.request().fetch(url, png('A'.repeat(200000))),
  ).rejects.toThrow(/root cost cap/);
  const enough = fixture(0.06);
  const turn = enough.budget.request();
  await turn.fetch(url, png('A'.repeat(200000)));
  expect(enough.transport).toHaveBeenCalledOnce();
  const remote = fixture();
  await expect(
    remote.budget
      .request()
      .fetch(url, image({ type: 'url', url: 'https://fixture.invalid/a.png' })),
  ).rejects.toThrow(/unsupported media/);
  expect(remote.transport).not.toHaveBeenCalled();
});

it.each([
  { child: 0.65, reason: undefined },
  { child: 1, reason: 'child cost cap' },
])('separates benchmark root and child case limits with $child reported child cost', async ({
  child,
  reason,
}) => {
  const result = await runEvaluation({
    benchmark: 'small-stays-direct',
    offline: true,
    prompt: 'Test accounting.',
    model: { provider: 'eval-fixture', id: 'fixture' },
    provider: syntheticProvider([{ text: 'Done.', cost: 0.6 }]),
    caps: { caseUsd: 1, timeMs: 60000 },
    inspect: ({ session, events }) => {
      events.emit('thoth:subagents:usage', {
        v: 2,
        source: 'fixture',
        at: Date.now(),
        sessionId: session.sessionManager.getSessionId(),
        data: { totalCost: child, nativeCost: child, runCount: 1 },
      });
    },
  });
  expect(result.childCost).toBe(child);
  expect(result.status, result.reasons.join(';')).toBe(
    reason ? 'INCONCLUSIVE' : 'PASS',
  );
  if (reason) expect(result.reasons).toContain(reason);
  else expect(result.parentCost).toBe(0.6);
}, 70000);

it('refusal stops the harness without waiting for the wall-time cap', async () => {
  const transport = vi.fn(async () => new Response(null, { status: 400 }));
  vi.stubGlobal('fetch', transport);
  const result = await runEvaluation({
    benchmark: 'small-stays-direct',
    offline: true,
    model: { provider: 'anthropic', id: model.id },
    provider: { apiKey: 'offline', baseUrl: 'https://fixture.invalid' },
    prompt: 'Offline test.',
    caps: { caseUsd: 0.01, timeMs: 60000 },
  });
  expect(result.status, result.reasons.join(';')).toBe('INCONCLUSIVE');
  expect(result.reasons).toEqual([expect.stringContaining('root cost cap')]);
  expect(transport).not.toHaveBeenCalled();
}, 70000);

it('admits a real SDK fixture prompt under $1 and sends only the clamped output limit', async () => {
  const transport = vi.fn(
    async (_url: unknown, _init?: RequestInit) =>
      new Response(null, { status: 400 }),
  );
  vi.stubGlobal('fetch', transport);
  const result = await runEvaluation({
    benchmark: 'parallel-independent-tracks',
    offline: true,
    model: { provider: 'anthropic', id: model.id },
    provider: { apiKey: 'offline', baseUrl: 'https://fixture.invalid' },
    prompt:
      liveCases.find((entry) => entry.id === 'parallel-independent-tracks')
        ?.live.prompt ?? '',
    caps: { caseUsd: 1, timeMs: 60000 },
  });
  expect(transport, result.reasons.join(';')).toHaveBeenCalledTimes(1);
  const body = JSON.parse(String(transport.mock.calls[0][1]?.body));
  expect(body.max_tokens).toBe(12000);
  const inputBound = Buffer.byteLength(JSON.stringify(body)) + 2048;
  const reservation =
    (inputBound * cost.cacheWrite + body.max_tokens * cost.output) / 1e6;
  console.log('Offline initial root reservation USD:', reservation);
  expect(reservation).toBeLessThan(1);
  expect(body.tools.length).toBeGreaterThan(0);
  expect(body.thread).toBeUndefined();
  expect(result.thinkingLevel).toBe('high');
}, 70000);

it('does not treat a truncated answer as completion', async () => {
  const { budget, refuse } = fixture();
  const turn = budget.request();
  await turn.fetch(url, request('hello'));
  turn.finish({ stopReason: 'length', usage });
  expect(refuse).toHaveBeenCalledWith(expect.stringContaining('max_tokens'));
});

it('guards a real Pi Anthropic provider retry below onPayload, with no network fallback', async () => {
  const fallback = vi.fn(async () => new Response(null, { status: 400 }));
  vi.stubGlobal('fetch', fallback);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'offline-model-'));
  const runtime = await ModelRuntime.create({
    authPath: path.join(home, 'auth.json'),
    modelsStorePath: path.join(home, 'models'),
    modelsPath: null,
    refreshOnCreate: false,
  });
  try {
    const root = runtime.getModel('anthropic', model.id);
    if (!root) throw new Error('missing offline catalog model');
    const send = vi.fn(
      async () =>
        new Response('{}', { status: 429, headers: { 'retry-after': '0.01' } }),
    );
    const refuse = vi.fn();
    const budget = new RootBudget(root, 0.3, refuse, send);
    bindRootBudget(runtime, budget);
    const response = await runtime.completeSimple(
      root,
      {
        messages: [{ role: 'user', content: 'hello', timestamp: Date.now() }],
      },
      { apiKey: 'offline', maxRetries: 1 },
    );
    expect(response.stopReason).toBe('error');
    expect(refuse).toHaveBeenCalledWith(
      expect.stringContaining('root cost cap'),
    );
    expect(send).toHaveBeenCalledTimes(1);
    expect(fallback).not.toHaveBeenCalled();
  } finally {
    runtime.dispose();
    fs.rmSync(home, { recursive: true, force: true });
  }
}, 15000);
