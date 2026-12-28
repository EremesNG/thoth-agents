import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';
import { evaluateCase, liveCases } from './live-cases';
import { checkWorkspace } from './result-checks';
import { RootBudget } from './root-budget';
import { syntheticProvider } from './synthetic-provider';
import { visualChecks } from './visual-checks';

const code = 'parallel-three-libraries';
const visual = 'visual-and-logic-parts';
const cases = [code, visual];
const caseUsd = (id: string) => (id === code ? 4 : 3);
const references = fileURLToPath(new URL('./test-only/', import.meta.url));
const fixture = (id: string) =>
  fileURLToPath(new URL(`./fixtures/${id}/`, import.meta.url));
const page = (name: string) =>
  fs.readFileSync(path.join(references, `${name}.html`), 'utf8');
function item(id: string) {
  const result = liveCases.find((c) => c.id === id);
  if (!result) throw new Error(`Missing case ${id}`);
  return result;
}
afterEach(() => vi.unstubAllGlobals());

it.each(cases)('registers a neutral %s with the writer limits', (id) => {
  const { live } = item(id);
  expect(live.caps).toEqual({
    caseUsd: caseUsd(id),
    turns: 60,
    timeMs: 2400000,
  });
  expect(live.expectations).toEqual([
    'positive-progress',
    'overlapping-results',
  ]);
  expect(live.prompt).not.toMatch(
    /agent|parallel|split|independent|delegat|meanwhile|hurry|minutes|worker|designer|roles/i,
  );
});

it.each(
  cases,
)('shipped stubs fail and test-only implementations pass public and hidden probes for %s', (id) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'large-writers-'));
  try {
    fs.cpSync(fixture(id), cwd, { recursive: true });
    const checks = () => checkWorkspace(id, cwd);
    const baseline = checks();
    expect(baseline.passed).toBe(0);
    const modules = id === code ? ['formula', 'rota', 'tickets'] : ['tickets'];
    let previousScore = 0;
    for (const name of modules) {
      const visible = () =>
        execFileSync(process.execPath, ['--test', `${name}/index.test.mjs`], {
          cwd,
          stdio: 'pipe',
          timeout: 6000,
        });
      expect(visible).toThrow();
      const target = path.join(cwd, name);
      fs.cpSync(path.join(references, name), target, { recursive: true });
      visible();
      const reference = checks().passed;
      expect(reference - previousScore).toBeGreaterThanOrEqual(10);
      // Common shortcuts: ignore absolute addresses, omit the overtime
      // allowance, or skip queue promotion after cancellation.
      const file = path.join(target, 'index.mjs');
      const source = fs.readFileSync(file, 'utf8');
      const naive = {
        formula: 'export { dependencies, translate } from',
        rota: 'export { payroll } from',
        tickets: 'export { replay } from',
      }[name];
      if (!naive) throw new Error(name);
      const shortcuts: Record<string, string> = {
        formula: `export { dependencies } from './syntax.mjs'; export const translate = (s,dx,dy) => s.replace(/([A-Z])(\\d+)/g, (_,c,n) => String.fromCharCode(c.charCodeAt(0)+dx)+(Number(n)+dy));`,
        rota: `import {payroll as wages} from './pay.mjs'; export const payroll=(plan,picks)=>wages({...plan, people:plan.people.map(person=>({...person,regular:Infinity}))},picks);`,
        tickets: `import {replay as engine} from './operations.mjs'; export const replay=(config,events,at)=>engine(config,events.filter(e=>e.type!=='cancel'),at);`,
      };
      const rewritten = source
        .split('\n')
        .map((line) => (line.startsWith(naive) ? shortcuts[name] : line))
        .join('\n');
      expect(rewritten).not.toBe(source);
      fs.writeFileSync(file, rewritten);
      const partial = checks().passed;
      expect(partial).toBeGreaterThan(previousScore);
      expect(partial).toBeLessThan(reference);
      fs.writeFileSync(file, source);
      previousScore = reference;
    }
    if (id === visual) {
      fs.writeFileSync(path.join(cwd, 'site/index.html'), page('atlas'));
      expect(checks().passed - previousScore).toBeGreaterThanOrEqual(8);
    }
    expect(checks()).toEqual({ passed: baseline.total, total: baseline.total });
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}, 90000);

it('accepts two distinct presentations, not placeholders, remote requests, illegible text or missing labels', () => {
  const atlas = page('atlas');
  for (const html of [atlas, page('timetable')]) {
    const checks = visualChecks(html);
    expect(checks.length).toBeGreaterThanOrEqual(8);
    expect(checks).not.toContain(false);
  }
  expect(
    visualChecks('<html><body>Night Ridge</body></html>').filter(Boolean)
      .length,
  ).toBeLessThan(3);
  for (const altered of [
    atlas.replace(
      '</body>',
      '<img src="https://example.invalid/track"></body>',
    ),
    atlas.replace(
      '</style>',
      'body{background:url(//remote.invalid/image)}</style>',
    ),
    atlas.replaceAll('#f6f1de', '#101820'),
    atlas.replaceAll('for="', 'for="broken-'),
    atlas.replace('</main>', ''),
  ]) {
    expect(altered).not.toBe(atlas);
    expect(visualChecks(altered)).toContain(false);
  }
});

it('retains the exact visual outside the disposed SDK workspace even if grading fails', async () => {
  const html = page('timetable');
  const result = await evaluateCase(item(visual), {
    offline: true,
    model: { provider: 'eval-fixture', id: 'fixture' },
    provider: syntheticProvider([
      {
        calls: [
          { name: 'write', args: { path: 'site/index.html', content: html } },
        ],
      },
      { text: 'Done.' },
    ]),
  });
  const file = result.visualFile;
  if (!file) throw new Error(result.reasons.join(';'));
  try {
    expect(fs.existsSync(result.workspace ?? '')).toBe(false);
    expect(fs.readFileSync(file, 'utf8')).toBe(html);
    expect(result.status).toBe('FAIL');
  } finally {
    fs.unlinkSync(file);
    fs.rmdirSync(path.dirname(file));
  }
}, 90000);

const model = {
  id: 'claude-opus-5-6',
  cost: { input: 4, cacheRead: 0.2, cacheWrite: 5, output: 20 },
};
it.each(
  cases,
)('admits the first real SDK payload of %s using fake transport', async (id) => {
  const send = vi.fn(
    async (_url: unknown, _init?: RequestInit) =>
      new Response(null, { status: 400 }),
  );
  vi.stubGlobal('fetch', send);
  const result = await evaluateCase(item(id), {
    offline: true,
    model: { provider: 'anthropic', id: model.id },
    provider: { apiKey: 'offline', baseUrl: 'https://fixture.invalid' },
  });
  expect(send, result.reasons.join(';')).toHaveBeenCalledOnce();
  const body = String(send.mock.calls[0][1]?.body);
  expect(JSON.parse(body).max_tokens).toBe(32000);
  const usd = ((Buffer.byteLength(body) + 2048) * 5 + 32000 * 20) / 1e6;
  console.log(id, 'first request USD', usd);
  expect(usd).toBeLessThan(caseUsd(id));
}, 90000);

it.each(
  cases,
)('leaves room for a direct %s implementation with cached prefixes', async (id) => {
  const modules = id === code ? ['formula', 'rota', 'tickets'] : ['tickets'];
  const referenceFiles = modules.flatMap((name) =>
    fs
      .readdirSync(path.join(references, name))
      .map((f) => path.join(references, name, f)),
  );
  const inputs = modules.flatMap((name) =>
    fs
      .readdirSync(path.join(fixture(id), name))
      .map((f) => path.join(fixture(id), name, f)),
  );
  if (id === visual) inputs.push(path.join(fixture(id), 'site/BRIEF.md'));
  const tokens = (files: string[]) =>
    Math.ceil(
      files.reduce((total, file) => total + fs.statSync(file).size, 0) / 3,
    );
  // Price entire reference code at 3 bytes/token; a bespoke visual gets
  // 10k tokens. Allow 12k further output for reasoning, commands and repairs.
  const generated =
    tokens(referenceFiles) + (id === visual ? 10000 : 0) + 12000;
  const read = tokens(inputs) + 8500;
  const send = vi.fn(async () => new Response());
  const refused = vi.fn();
  const guard = new RootBudget(model, caseUsd(id), refused, send, 32000);
  let prefix = 0,
    spent = 0,
    margin = caseUsd(id),
    previous = 0;
  const messages = [];
  for (let turn = 0; turn < 30; turn++) {
    const output =
      turn < 6 || turn >= 24 ? 400 : Math.ceil((generated - 4800) / 18);
    const fresh =
      previous + (turn === 0 ? 6600 : turn < 7 ? Math.ceil(read / 6) : 0);
    const message = { role: 'user', content: 'abc'.repeat(fresh) };
    messages.push(message);
    const body = JSON.stringify({
      model: model.id,
      max_tokens: 32000,
      messages,
    });
    const bound =
      ((prefix +
        2048 +
        Buffer.byteLength(turn ? JSON.stringify([message]) : body)) *
        5 +
        32000 * 20) /
      1e6;
    margin = Math.min(margin, caseUsd(id) - spent - bound);
    const req = guard.request();
    await req.fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      body,
    });
    const total = (prefix * 0.2 + fresh * 5 + output * 20) / 1e6;
    req.finish({
      stopReason: 'toolUse',
      usage: {
        input: 0,
        cacheRead: prefix,
        cacheWrite: fresh,
        cost: { total },
      },
    });
    spent += total;
    prefix += fresh;
    previous = output;
  }
  console.log(id, 'direct simulation', {
    generated,
    read,
    prefix,
    spent,
    margin,
  });
  expect(refused).not.toHaveBeenCalled();
  expect(send).toHaveBeenCalledTimes(30);
  expect(margin).toBeGreaterThan(0);
});
