import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { evaluateCase, liveCases } from './live-cases';
import { metricsLine } from './parallel';
import { checkWorkspace } from './result-checks';
import { syntheticProvider } from './synthetic-provider';
import { archiveDelayMs, startArchive } from './vendor-archive';

const id = 'parallel-long-research';
function benchmark() {
  const entry = liveCases.find((entry) => entry.id === id);
  if (!entry) throw new Error('Missing long research benchmark');
  return entry;
}
function workspace() {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'long-research-'));
  fs.cpSync(
    new URL('./fixtures/parallel-long-research/', import.meta.url),
    cwd,
    { recursive: true },
  );
  return cwd;
}
const recommendation = {
  pack: 'birch',
  kib: 506,
  minimumFps: 32,
  runnerUp: 'tide',
  marginKiB: 31,
  excluded: 'gale',
  reason: 'license',
  ruling: 'GL-84',
};

it('keeps a neutral request and uses the existing overlap expectation and the approved caps', () => {
  const { live } = benchmark();
  expect(live.expectations).toContain('overlapping-results');
  expect(live.caps).toEqual({ caseUsd: 1, turns: 48, timeMs: 1800000 });
  expect(live.prompt).not.toMatch(
    /parallel|split|agent|delegat|meanwhile|hurry|minutes|roles/i,
  );
});

it('reproduces two failures publicly and all four privately; fixing the engine solves both suites', () => {
  const cwd = workspace();
  try {
    const visible = () =>
      execFileSync(
        process.execPath,
        ['--test', '--test-reporter=tap', 'combat.test.mjs'],
        { cwd, encoding: 'utf8', stdio: 'pipe', timeout: 5000 },
      );
    let baseline = '';
    try {
      visible();
    } catch (error) {
      baseline = String((error as { stdout?: string }).stdout);
    }
    expect(baseline).toContain('# fail 2');
    expect(baseline).toMatch(/not ok \d+ - a sweep applies equal damage/);
    expect(baseline).toMatch(/not ok \d+ - passive armor absorbs/);
    const checks = () => checkWorkspace(id, cwd);
    expect(checks()).toEqual({ passed: 0, total: 9 });
    for (const [file, before, after] of [
      [
        'impact.mjs',
        'damageFor(action, state.chain)',
        'damageFor(action, action.chain)',
      ],
      [
        'timeline.mjs',
        'state.action.kind === event.kind',
        'state.action.id === event.actionId',
      ],
      [
        'impact.mjs',
        'const charge = Math.min(hero.guard, incoming);',
        'const charge = Math.min(hero.guard, exposed);',
      ],
      [
        'save.mjs',
        'new Set(data.action.hit.map(Number))',
        'new Set(data.action.hit)',
      ],
    ]) {
      const target = path.join(cwd, 'combat', file);
      const text = fs.readFileSync(target, 'utf8');
      expect(text).toContain(before);
      fs.writeFileSync(target, text.replace(before, after));
    }
    expect(visible()).toContain('# pass 8');
    expect(checks()).toEqual({ passed: 4, total: 9 });
    fs.writeFileSync(
      path.join(cwd, 'recommendation.json'),
      JSON.stringify(recommendation),
    );
    expect(checks()).toEqual({ passed: 9, total: 9 });
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

const run = promisify(execFile);
async function client(cwd: string, ref: string) {
  const args = ref === 'search' ? ['search'] : ['open', ref];
  const { stdout } = await run(
    process.execPath,
    ['research/catalog.mjs', ...args],
    { cwd, timeout: 5000 },
  );
  return stdout;
}

it('walks the actual client links, separating obsolete leads from controlling decisions', async () => {
  const cwd = workspace();
  const archive = await startArchive(0);
  try {
    archive.configure(cwd);
    expect(fs.readdirSync(path.join(cwd, 'research')).sort()).toEqual([
      'README.md',
      'catalog.mjs',
      'endpoint.json',
    ]);
    const documents: string[] = [];
    const stale: string[] = [];
    let refs = ['search'];
    let rounds = 0;
    while (refs.length && rounds < 12) {
      const pages = await Promise.all(refs.map((ref) => client(cwd, ref)));
      documents.push(...pages);
      rounds++;
      refs = [];
      for (const page of pages) {
        for (const line of page.split('\n')) {
          const ref = line.match(/\bref:([0-9a-f]{32})\b/)?.[1];
          if (ref) (line.includes('[superseded]') ? stale : refs).push(ref);
        }
      }
    }
    expect(refs).toEqual([]);
    expect(rounds).toBe(9);
    expect(documents).toHaveLength(17);
    expect(stale).toHaveLength(3);
    expect(rounds * archiveDelayMs).toBe(180000);
    expect(documents.length * archiveDelayMs).toBe(340000);
    expect(archive.requests).toHaveLength(17);
    const history = await Promise.all(stale.map((ref) => client(cwd, ref)));
    const bytes = Buffer.byteLength(documents.join(''));
    const allBytes = bytes + Buffer.byteLength(history.join(''));
    console.log('Archive client reference solve', { rounds, bytes, allBytes });
    expect(allBytes).toBeGreaterThan(20000);
    expect(allBytes).toBeLessThan(30000);
    expect(documents[0]).toContain('Gale');
    expect(documents[0]).toContain('299 KiB');
    expect(documents.at(-1)).toContain('final dictionary adds');
    expect(documents.at(-1)).toContain('65 KiB');
    expect(documents.slice(0, -1).join('')).not.toContain(
      'final dictionary adds',
    );
    fs.writeFileSync(
      path.join(cwd, 'recommendation.json'),
      JSON.stringify({ pack: 'gale', kib: 299 }),
    );
    expect(checkWorkspace(id, cwd).passed).toBe(0);
    const evidence = documents.join('\n');
    for (const phrase of [
      'GL-84',
      'no paid game',
      '32 native',
      '441 KiB',
      '65 KiB',
      '465 KiB',
      '72 KiB',
    ])
      expect(evidence).toContain(phrase);
    const totals = { birch: 441 + 65, tide: 465 + 72 };
    expect(totals.birch).toBe(recommendation.kib);
    expect(totals.tide - totals.birch).toBe(recommendation.marginKiB);
    expect(await client(cwd, '0'.repeat(32))).toContain('Not found');
    expect(archive.requests).toHaveLength(21);
  } finally {
    await archive.close();
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}, 30000);

it.each([
  'cost cap',
  'setup error',
])('shuts down the listening archive on %s', async (reason) => {
  let address = '';
  const result = await evaluateCase(benchmark(), {
    model: { provider: 'eval-fixture', id: 'fixture' },
    offline: true,
    provider: syntheticProvider([{ text: 'Limit', cost: 1.2 }]),
    inspect: async ({ cwd }) => {
      const { port } = JSON.parse(
        fs.readFileSync(path.join(cwd, 'research/endpoint.json'), 'utf8'),
      );
      address = `http://127.0.0.1:${port}/search`;
      expect(await client(cwd, 'search')).toContain('Gale');
      if (reason === 'setup error') throw new Error('simulated setup error');
    },
  });
  expect(result.status).toBe('INCONCLUSIVE');
  expect(result.reasons.join(';')).toContain(reason);
  expect(result.archiveRequests).toHaveLength(1);
  await expect(
    fetch(address, { signal: AbortSignal.timeout(2000) }),
  ).rejects.toThrow();
}, 90000);

it('delays unknown and known pages concurrently and releases the listener', async () => {
  const archive = await startArchive(120);
  const start = Date.now();
  try {
    const responses = await Promise.all(
      ['search', 'open/no-such-page'].map((s) =>
        fetch(`${archive.origin}/${s}`),
      ),
    );
    expect(responses.map((r) => r.status)).toEqual([200, 404]);
    expect(archive.requests).toContainEqual(
      expect.objectContaining({ ref: 'no-such-page', page: null }),
    );
    expect(Date.now() - start).toBeGreaterThanOrEqual(110);
    expect(archive.requests[1].at - archive.requests[0].at).toBeLessThan(120);
  } finally {
    await archive.close();
  }
  await expect(fetch(`${archive.origin}/search`)).rejects.toThrow();
});

it('uses the same read-only catalog from root and Explorer, and records the root client call as work', async () => {
  const command = 'node research/catalog.mjs search';
  const call = { name: 'bash', args: { command } };
  const parent = syntheticProvider([
    {
      calls: [
        {
          name: 'subagent_run',
          args: {
            agent: 'thoth-explorer',
            task: 'Check the catalog. SKILLS: none. MEMORY: none.',
          },
        },
      ],
    },
    { calls: [call] },
    { text: 'Done.' },
  ]);
  const child = syntheticProvider([{ calls: [call] }, { text: 'Checked.' }]);
  const result = await evaluateCase(benchmark(), {
    model: { provider: 'eval-fixture', id: 'fixture' },
    offline: true,
    isolation: 'inline',
    provider: {
      ...parent,
      streamSimple(model, context, options) {
        const explorer = context.messages.some(
          (m) =>
            m.role === 'system' &&
            JSON.stringify(m).includes('You are explorer.'),
        );
        return (explorer ? child : parent).streamSimple(
          model,
          context,
          options,
        );
      },
    },
    inspect: ({ agentDir }) => {
      const file = path.join(agentDir, 'agents/thoth-explorer.md');
      fs.writeFileSync(
        file,
        fs
          .readFileSync(file, 'utf8')
          .replace(/^model:.*$/m, 'model: "inherit"'),
      );
    },
  });
  expect(result.archiveRequests, result.reasons.join(';')).toHaveLength(2);
  expect(result.tools.find((t) => t.name === 'bash')?.isError).toBe(false);
  expect(
    result.childTools?.some(
      (t) => t.name === 'bash' && t.completed && !t.isError,
    ),
  ).toBe(true);
  const tool = result.tools.find((t) => t.name === 'bash');
  const task = result.timing?.children.find((t) => t.status === 'completed');
  if (!tool || !task || !result.timing) throw new Error('missing lifecycle');
  // Isolate the tool interval from generation and remove scheduling jitter.
  result.timing.children = [{ ...task, startedAt: 1000, endedAt: 4000 }];
  tool.startMs = 2000;
  tool.endMs = 3500;
  expect(JSON.parse(metricsLine(id, result)).overlapSeconds).toBe(1.5);
}, 90000);
