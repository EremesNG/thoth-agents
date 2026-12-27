import { afterEach, expect, it, vi } from 'vitest';
import { evaluateCase, liveCases } from './live-cases';
import { RootBudget } from './root-budget';

const cost = { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 };
const model = { id: 'claude-opus-5-6', cost };
const id = 'parallel-long-research';
afterEach(() => vi.unstubAllGlobals());

it('admits the actual long-case prompt and tool catalog under $1', async () => {
  const item = liveCases.find((entry) => entry.id === id);
  if (!item) throw new Error('Missing case');
  const send = vi.fn(
    async (_url: unknown, _init?: RequestInit) =>
      new Response(null, { status: 400 }),
  );
  vi.stubGlobal('fetch', send);
  const result = await evaluateCase(item, {
    offline: true,
    model: { provider: 'anthropic', id: model.id },
    provider: { apiKey: 'offline', baseUrl: 'https://fixture.invalid' },
  });
  expect(send, result.reasons.join(';')).toHaveBeenCalledOnce();
  const body = String(send.mock.calls[0][1]?.body);
  expect(JSON.parse(body).max_tokens).toBe(12000);
  const reservation =
    ((Buffer.byteLength(body) + 2048) * cost.cacheWrite + 12000 * cost.output) /
    1e6;
  console.log('Long-case first request USD', reservation);
  expect(reservation).toBeLessThan(1);
}, 90000);

// Estimated output tokens: short archive lookups, diagnosis, implementation
// and a final verification/report. The longer stress trace grows to 45k.
function outputTokens(turn: number, stress: boolean) {
  if (stress) return 400 + ((turn * 83) % 501);
  if (turn < 9) return 400;
  if (turn < 13) return 900;
  return turn < 19 ? 560 : 450;
}

function inputTokens(
  turn: number,
  stress: boolean,
  prefix: number,
  previousOutput: number,
) {
  if (stress)
    return (
      Math.round(
        6800 + (30200 * turn) / 29 + Math.min(Math.max(turn - 10, 0), 8) * 1000,
      ) - prefix
    );
  if (turn === 0) return 6600;
  // Nine archive rounds (~23 KB) plus 8k for combat code and diagnostics.
  const archive = [340, 350, 1150, 1150, 1150, 1150, 450, 450, 450];
  return previousOutput + (archive[turn - 1] ?? (turn <= 17 ? 1000 : 0));
}

async function simulate(turns: 22 | 30) {
  const refusal = vi.fn();
  const transport = vi.fn(async () => new Response());
  const budget = new RootBudget(model, 1, refusal, transport);
  const messages: { role: string; content: string }[] = [];
  let prefix = 0;
  let spent = 0;
  let margin = 0;
  let previousOutput = 0;
  // Each character group represents one token. Use all new input as a cache
  // write, the full preceding input as a read and bill all generated tokens.
  for (let i = 0; i < turns; i++) {
    const output = outputTokens(i, turns === 30);
    const fresh = inputTokens(i, turns === 30, prefix, previousOutput);
    const addition = { role: 'user', content: 'word'.repeat(fresh) };
    messages.push(addition);
    const body = JSON.stringify({
      model: model.id,
      max_tokens: 12000,
      messages,
    });
    const request = budget.request();
    const reservation =
      ((prefix +
        2048 +
        Buffer.byteLength(i ? JSON.stringify([addition]) : body)) *
        cost.cacheWrite +
        12000 * cost.output) /
      1e6;
    margin = 1 - spent - reservation;
    try {
      await request.fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        body,
      });
    } catch (error) {
      expect(String(error)).toMatch(/root cost cap/);
      break;
    }
    const total =
      (prefix * cost.cacheRead +
        fresh * cost.cacheWrite +
        output * cost.output) /
      1e6;
    request.finish({
      stopReason: 'toolUse',
      usage: {
        input: 0,
        cacheRead: prefix,
        cacheWrite: fresh,
        cost: { total },
      },
    });
    prefix += fresh;
    previousOutput = output;
    spent += total;
  }
  return {
    calls: transport.mock.calls.length,
    refused: refusal.mock.calls.length,
    prefix,
    margin,
    spent,
  };
}

it('allows a direct 22-request solve with headroom and refuses the larger stress trace', async () => {
  const direct = await simulate(22);
  console.log('Simulated direct solve', direct);
  expect(direct.calls).toBe(22);
  expect(direct.refused).toBe(0);
  expect(direct.margin).toBeGreaterThanOrEqual(0.1);
  const stress = await simulate(30);
  expect(stress.calls).toBeLessThan(30);
  expect(stress.refused).toBe(1);
});
