import { panelVisibleWidth } from '@thoth-agents/pi-core/panel';
import { afterEach, expect, it } from 'vitest';
import { formatUsd, renderCostRows } from '../src/panels/cost.js';
import type { BarStyle } from '../src/panels/meter.js';
import {
  sidebar,
  snapshot,
  strip,
  task,
  theme,
  tracker,
  useMode,
} from './fixture.js';

const releases: Array<() => void> = [];
afterEach(() => {
  for (const off of releases.splice(0).reverse()) off();
});

/** Omitting the style exercises the default. */
const cost = (
  data: ReturnType<typeof tracker>,
  width = 44,
  height = 40,
  subagentCost = 0,
  bars?: BarStyle,
) =>
  sidebar(
    [{ id: 'cost', visible: true }],
    {
      cost: () => data,
      subagentUsage: () => ({ totalCost: subagentCost, runCount: 1 }),
    },
    bars,
  )
    .renderAt(width, height)
    .map(strip);

/** Glyphs per style and the theme role of the remainder segment and marker. */
const LOOKS = {
  thin: { fill: '━', cap: '╸', track: '─', remainder: '○', tone: 'dim' },
  classic: { fill: '█', cap: '▌', track: '░', remainder: '░', tone: 'muted' },
} as const;
const STYLES = ['thin', 'classic'] as const;

it('falls back to the bare command when the normal footer decoration does not fit', () => {
  const rows = cost(tracker([task('a', 1)]), 24);
  expect(rows.at(-2)).toContain('/sidebar cost');
  expect(rows.at(-2)).not.toContain('curves');
  expect(rows.at(-2)).not.toContain('…');
  for (const row of rows) expect(panelVisibleWidth(row)).toBe(24);
});

it('ranks live and persisted tasks by cost, deduplicating by id with live data winning', () => {
  const data = tracker(
    [
      task('live', 0.5, { displayName: 'Live scan', status: 'running' }),
      task('both', 2, { displayName: 'Rewritten' }),
    ],
    [
      task('old', 3, { displayName: 'Old refactor' }),
      task('both', 1, { displayName: 'Stale name' }),
    ],
  );
  expect(data.ranked().map((entry) => [entry.label, entry.cost])).toEqual([
    ['Old refactor', 3],
    ['Rewritten', 2],
    ['Live scan', 0.5],
  ]);
  expect(data.total()).toBe(5.5);
});

it('labels by display name, falling back to the agent and then the id', () => {
  const data = tracker([
    task('t1', 4, { displayName: ' Named ' }),
    task('t2', 3, { displayName: '  ', agent: 'oracle' }),
    task('t3', 2, { agent: '' as never }),
  ]);
  expect(data.ranked().map((entry) => entry.label)).toEqual([
    'Named',
    'oracle',
    't3',
  ]);
});

it('keeps only the ten most expensive tasks and ignores tasks without cost', () => {
  const data = tracker([
    ...Array.from({ length: 14 }, (_, i) => task(`t${i}`, i + 1)),
    task('free', 0),
    { ...task('none', 1), usage: undefined },
  ]);
  const ranked = data.ranked();
  expect(ranked).toHaveLength(10);
  expect(ranked[0].cost).toBe(14);
  expect(ranked[9].cost).toBe(5);
});

it('bumps its revision only when the ranking inputs change', () => {
  const data = tracker([task('a', 1)]);
  const revision = data.revision;
  data.update(snapshot([task('a', 1)]), 2000);
  expect(data.revision).toBe(revision);
  data.update(snapshot([task('a', 1.5)]), 3000);
  expect(data.revision).toBe(revision + 1);
});

it('retains live and history agents for curves while sidebar bars keep only the label', () => {
  const data = tracker(
    [task('live', 3, { agent: 'thoth-worker', displayName: 'Live label' })],
    [task('old', 1, { agent: 'thoth-reviewer', displayName: 'Old label' })],
  );
  expect(data.ranked().map((entry) => entry.agent)).toEqual([
    'thoth-worker',
    'thoth-reviewer',
  ]);
  const rows = cost(data).join('\n');
  expect(rows).toContain('Live label');
  expect(rows).toContain('Old label');
  expect(rows).not.toContain('thoth-worker');
  expect(rows).not.toContain('thoth-reviewer');
  const revision = data.revision;
  data.update(
    snapshot([
      task('live', 3, { agent: 'thoth-oracle', displayName: 'Live label' }),
    ]),
    2000,
  );
  expect(data.revision).toBe(revision + 1);
  expect(data.ranked()[0].agent).toBe('thoth-oracle');
});

// Worked examples from the accepted design: near-equal costs and a long tail.
const FLAT = [
  ['Phase discovery: map cost chart', 0.12],
  ['Final-verification cost chart', 0.12],
  ['Fresh read-only review', 0.11],
  ['Read-only review of plan', 0.06],
  ['Phase implementation', 0.02],
] as const;
const flat = () =>
  tracker(
    FLAT.map(([name, cost], i) => task(`t${i}`, cost, { displayName: name })),
  );
const longTail = () =>
  tracker([
    task('a', 3.42, {
      displayName: 'Phase implementation: cost sidebar share',
    }),
    task('b', 1.96, { displayName: 'Final-verification cost chart' }),
    task('c', 1.31, { displayName: 'Fresh read-only review' }),
    task('d', 0.88, { displayName: 'Phase discovery: map cost chart' }),
    task('e', 0.27, { displayName: 'Hidden largest' }),
    ...Array.from({ length: 18 }, (_, i) => task(`s${i}`, 0.1)),
  ]);
const segments = (rows: string[], bars: BarStyle) => {
  const { fill, cap, track } = LOOKS[bars];
  const part = new RegExp(`${fill}*${cap}|${fill}+|${track}+`, 'g');
  return [...rows[1].slice(2, -2).matchAll(part)].map((match) => match[0]);
};

it.each(
  STYLES,
)('splits the bar by share of the total with largest-remainder cells (%s)', (bars) => {
  const { fill, cap } = LOOKS[bars];
  const rows = cost(flat(), 50, 40, 0.43, bars);
  expect(segments(rows, bars).map((segment) => segment.length)).toEqual([
    13, 13, 12, 6, 2,
  ]);
  expect(rows[1]).toBe(
    `│ ${fill.repeat(12)}${cap}${fill.repeat(12)}${cap}${fill.repeat(11)}${cap}${fill.repeat(5)}${cap}${fill.repeat(2)} │`,
  );
});

it.each(
  STYLES,
)('ends every segment but the last in a half cell so neighbours stay distinct (%s)', (bars) => {
  const { fill, cap } = LOOKS[bars];
  const parts = segments(cost(flat(), 50, 40, 0.43, bars), bars);
  for (const part of parts.slice(0, -1)) expect(part.endsWith(cap)).toBe(true);
  expect(parts.at(-1)).toBe(fill.repeat(2));
});

it.each(
  STYLES,
)('never scales the bar by the largest task and keeps one cell for tiny shares (%s)', (bars) => {
  const dominant = cost(
    tracker([task('big', 9, { displayName: 'Big' }), task('tiny', 0.01)]),
    50,
    40,
    9.01,
    bars,
  );
  expect(segments(dominant, bars).map((segment) => segment.length)).toEqual([
    45, 1,
  ]);
  const half = cost(
    tracker([task('a', 4, { displayName: 'A' }), task('b', 1)]),
    50,
    40,
    0,
    bars,
  );
  expect(segments(half, bars).map((segment) => segment.length)).toEqual([
    37, 9,
  ]);
});

it.each(
  STYLES,
)('fills the whole inner width at every sidebar width (%s)', (bars) => {
  for (const width of [24, 28, 36, 50, 72])
    expect(
      segments(cost(flat(), width, 40, 0.43, bars), bars).reduce(
        (sum, segment) => sum + segment.length,
        0,
      ),
    ).toBe(width - 4);
});

it.each(
  STYLES,
)('renders the remainder entry of a long tail as a trailing track segment (%s)', (bars) => {
  const { fill, cap, track } = LOOKS[bars];
  const rows = cost(longTail(), 50, 40, 9.64, bars);
  expect(rows[1]).toBe(
    `│ ${fill.repeat(15)}${cap}${fill.repeat(9)}${cap}${fill.repeat(5)}${cap}${fill.repeat(3)}${cap}${track.repeat(10)} │`,
  );
});

it('draws thin segments with hairlines and half-cell caps by default', () => {
  // Four tasks within their $3.79 total take 32, 9, 3 and 2 cells at width 50.
  const data = tracker([
    task('a', 2.64, { displayName: 'Implement COST share panel' }),
    task('b', 0.73, { displayName: 'Cost panel redesign mockups' }),
    task('c', 0.25, { displayName: 'Plan review' }),
    task('d', 0.17, { displayName: 'Map sidebar COST chart' }),
  ]);
  const bar = `│ ${'━'.repeat(31)}╸${'━'.repeat(8)}╸━━╸━━ │`;
  expect(cost(data, 50, 40, 3.79)[1]).toBe(bar);
  expect(cost(data, 50, 40, 3.79, 'thin')[1]).toBe(bar);
});

it.each(
  STYLES,
)('keeps one cell for tiny shares and fills the rest of a busy project with the track (%s)', (bars) => {
  const { cap, track, remainder } = LOOKS[bars];
  const busy = tracker([
    task('a', 5, { displayName: 'Alpha' }),
    task('b', 4.5, { displayName: 'Beta' }),
    task('c', 2, { displayName: 'Gamma' }),
    task('d', 2, { displayName: 'Delta' }),
    ...Array.from({ length: 95 }, (_, i) => task(`s${i}`, 2)),
  ]);
  const rows = cost(busy, 50, 40, 203.5, bars);
  expect(rows[1]).toBe(`│ ${cap.repeat(4)}${track.repeat(42)} │`);
  expect(rows[6]).toBe(
    `│ ${remainder} +95 more tasks                    93%  $190  │`,
  );
});

it.each(
  STYLES,
)('hands the bar and the legend lines to the panel (%s)', (bars) => {
  const view = renderCostRows(flat(), 0.43, 50, theme, bars);
  expect(panelVisibleWidth(view.bar)).toBe(46);
  expect(view.entries).toHaveLength(5);
});

it('falls back to the tracked total when no usage total is available', () => {
  const rows = cost(tracker([task('a', 1.25)]), 44, 40, 0);
  expect(rows[0]).toContain('$1.25');
});

it.each(
  STYLES,
)('fills ascii segments with their legend digit and keys the rows by the same digit (%s)', (bars) => {
  releases.push(useMode('ascii'));
  const rows = cost(flat(), 50, 40, 0.43, bars);
  expect(rows[1]).toBe(
    `| ${'1'.repeat(13)}${'2'.repeat(13)}${'3'.repeat(12)}${'4'.repeat(6)}55 |`,
  );
  expect(rows.slice(2, 7)).toEqual([
    '| 1 Final-verification cost chart     28% $0.12  |',
    '| 2 Phase discovery: map cost chart   28% $0.12  |',
    '| 3 Fresh read-only review            26% $0.11  |',
    '| 4 Read-only review of plan          14% $0.06  |',
    '| 5 Phase implementation               5% $0.02  |',
  ]);
  expect(rows.at(-2)).toBe(
    '|                         /sidebar cost > curves |',
  );
});

it.each(
  STYLES,
)('fills the ascii remainder segment and marker with dots (%s)', (bars) => {
  releases.push(useMode('ascii'));
  const rows = cost(longTail(), 50, 40, 9.64, bars);
  expect(rows[1]).toBe(
    `| ${'1'.repeat(16)}${'2'.repeat(10)}${'3'.repeat(6)}${'4'.repeat(4)}${'.'.repeat(10)} |`,
  );
  expect(rows[6]).toBe('| . +19 more tasks                    21% $2.07  |');
});

it.each(
  STYLES.flatMap((bars) =>
    [44, 36, 30, 28, 24].map((width) => [bars, width] as const),
  ),
)('renders only ascii glyphs with %s bars at width %i', (bars, width) => {
  releases.push(useMode('ascii'));
  const rows = cost(longTail(), width, 40, 0, bars);
  expect(rows.join('\n')).not.toMatch(/[█▌░━╸╾─○●▸↑╭│╰…]/);
  for (const row of rows) expect(panelVisibleWidth(row)).toBe(width);
});

// Today's ascii output, which the bar style must not change.
const ASCII_PANELS = {
  50: [
    '+- $ COST ------------------------------- $9.64 -+',
    '| 111111111111111122222222223333334444.......... |',
    '| 1 Phase implementation: cost si...  35% $3.42  |',
    '| 2 Final-verification cost chart     20% $1.96  |',
    '| 3 Fresh read-only review            14% $1.31  |',
    '| 4 Phase discovery: map cost chart    9% $0.88  |',
    '| . +19 more tasks                    21% $2.07  |',
    '|                         /sidebar cost > curves |',
    '+------------------------------------------------+',
  ],
  36: [
    '+- $ COST ----------------- $9.64 -+',
    '| 1111111111122222223333444....... |',
    '| 1 Phase implement...  35% $3.42  |',
    '| 2 Final-verificat...  20% $1.96  |',
    '| 3 Fresh read-only...  14% $1.31  |',
    '| 4 Phase discovery...   9% $0.88  |',
    '| . +19 more tasks      21% $2.07  |',
    '|           /sidebar cost > curves |',
    '+----------------------------------+',
  ],
} as const;

it.each(
  STYLES.flatMap((bars) =>
    ([50, 36] as const).map((width) => [bars, width] as const),
  ),
)('renders the same complete ascii panel with %s bars at width %i', (bars, width) => {
  releases.push(useMode('ascii'));
  expect(cost(longTail(), width, 40, 9.64, bars)).toEqual(ASCII_PANELS[width]);
});

it('lists the ranked tasks under the bar with marker, name, share and amount', () => {
  const rows = cost(flat(), 50, 40, 0.43);
  expect(rows.slice(2, 7)).toEqual([
    '│ ● Final-verification cost chart     28% $0.12  │',
    '│ ● Phase discovery: map cost chart   28% $0.12  │',
    '│ ● Fresh read-only review            26% $0.11  │',
    '│ ● Read-only review of plan          14% $0.06  │',
    '│ ● Phase implementation               5% $0.02  │',
  ]);
  expect(rows.at(-2)).toBe(
    '│                         /sidebar cost ▸ curves │',
  );
  expect(rows[0]).toMatch(/COST .* \$0\.43 ─╮$/);
});

it('end-truncates labels only to the width the share and amount columns leave', () => {
  const data = tracker([
    task('a', 1, {
      displayName: 'Phase implementation: cost sidebar share bar',
    }),
  ]);
  expect(cost(data, 50)[2]).toBe(
    '│ ● Phase implementation: cost side… 100% $1.00  │',
  );
  expect(cost(data, 36)[2]).toBe('│ ● Phase implementat… 100% $1.00  │');
});

it.each([
  [50, 30],
  [36, 14],
])('keeps whole labels of up to the guaranteed width at %i columns', (width, cells) => {
  const name = 'N'.repeat(cells);
  const rows = cost(tracker([task('a', 1, { displayName: name })]), width);
  expect(rows[2]).toContain(` ${name}`);
  expect(rows[2]).not.toContain('…');
  const longer = cost(
    tracker([task('a', 1, { displayName: 'N'.repeat(cells + 40) })]),
    width,
  );
  expect(longer[2]).toContain('…');
});

it('right-aligns amounts and marks shares below one percent', () => {
  const rows = cost(
    tracker([
      task('a', 123.4, { displayName: 'Large' }),
      task('b', 0.5, { displayName: 'Medium' }),
      task('c', 0.01, { displayName: 'Tiny' }),
    ]),
    50,
  );
  expect(rows.slice(2, 5)).toEqual([
    '│ ● Large                            100%  $123  │',
    '│ ● Medium                            <1% $0.50  │',
    '│ ● Tiny                              <1% $0.01  │',
  ]);
});

it('rounds each share on its own, so shares may not add up to 100', () => {
  const rows = cost(
    tracker(
      [task('a', 1), task('b', 1), task('c', 1)].map((t, i) => ({
        ...t,
        displayName: `T${i}`,
      })),
    ),
    50,
  );
  expect(rows.slice(2, 5).map((row) => row.match(/\d+%/)?.[0])).toEqual([
    '33%',
    '33%',
    '33%',
  ]);
});

it.each(
  STYLES,
)('shows at most five entries: five tasks stand alone (%s)', (bars) => {
  const { track, remainder } = LOOKS[bars];
  const rows = cost(flat(), 50, 40, 0.43, bars);
  expect(rows.join('\n')).not.toContain('more task');
  expect(rows.join('\n')).not.toContain(remainder);
  expect(rows[1]).not.toContain(track);
  expect(rows.join('\n').match(/●/g)).toHaveLength(5);
});

it.each(
  STYLES,
)('keeps five task entries despite untracked cost while a task is live (%s)', (bars) => {
  const data = tracker(
    Array.from({ length: 5 }, (_, i) =>
      task(`t${i}`, 1, {
        displayName: `T${i}`,
        status: i === 4 ? 'running' : 'completed',
      }),
    ),
  );
  const baseline = renderCostRows(data, 5, 50, theme, bars);
  for (const total of [5.01, 6, 5]) {
    const view = renderCostRows(data, total, 50, theme, bars);
    expect(view.tasks).toEqual([1, 1, 1, 1, 1]);
    expect(view.entries[4]).toContain('T4');
    expect(view.entries[4]).toContain('↑');
    expect(view.entries.join('\n')).not.toMatch(/more task|other/);
    expect(view.bar).toBe(baseline.bar);
    expect(panelVisibleWidth(view.bar)).toBe(46);
  }
  expect(cost(data, 50, 40, 6, bars)[0]).toContain('$6.00↑');
  expect(renderCostRows(data, 6, 50, theme, bars).entries[4]).toContain('17%');
});

it.each([
  'queued',
  'running',
  'stopping',
] as const)('keeps five settled tasks unfolded when a %s task has no cost yet', (status) => {
  const data = tracker([
    ...Array.from({ length: 5 }, (_, i) => task(`t${i}`, 1)),
    task('new', 0, { status, usage: undefined }),
  ]);
  const view = renderCostRows(data, 5.01, 50, theme, 'thin');
  expect(view.tasks).toEqual([1, 1, 1, 1, 1]);
  expect(view.entries.join('\n')).not.toMatch(/more task|other/);
  expect(data.active()).toBe(false);
});

it('still folds more than five tracked tasks while a task is live', () => {
  const data = tracker(
    Array.from({ length: 6 }, (_, i) =>
      task(`t${i}`, 1, { status: i === 5 ? 'running' : 'completed' }),
    ),
  );
  const view = renderCostRows(data, 6.01, 50, theme, 'thin');
  expect(view.tasks).toEqual([1, 1, 1, 1, 2]);
  expect(view.entries[4]).toContain('+2 more tasks');
  expect(view.entries[4]).toContain('↑');
});

it.each([
  1, 4,
])('shows other for untracked cost only at rest with %i tracked tasks', (count) => {
  const tasks = Array.from({ length: count }, (_, i) => task(`t${i}`, 1));
  const data = tracker([
    ...tasks,
    task('new', 0, { status: 'running', usage: undefined }),
  ]);
  const live = renderCostRows(data, count + 0.01, 50, theme, 'thin');
  expect(live.entries).toHaveLength(count);
  expect(live.entries.join('\n')).not.toContain('other');
  data.update(snapshot(tasks), 2000);
  const idle = renderCostRows(data, count + 0.01, 50, theme, 'thin');
  expect(idle.entries).toHaveLength(count + 1);
  expect(idle.entries.at(-1)).toContain('other');
});

it('bumps revision and refreshes the legend when only snapshot liveness changes', () => {
  const tasks = Array.from({ length: 5 }, (_, i) => task(`t${i}`, 1));
  const data = tracker(tasks);
  const panel = sidebar([{ id: 'cost', visible: true }], {
    cost: () => data,
    subagentUsage: () => ({ totalCost: 5.01, runCount: 1 }),
  });
  const render = () => panel.renderAt(50, 40).map(strip).join('\n');
  const revision = data.revision;
  expect(render()).toContain('+1 more task');
  const next = snapshot([
    ...tasks,
    task('new', 0, { status: 'running', usage: undefined }),
  ]);
  data.update(next, 2000);
  expect(data.revision).toBe(revision + 1);
  expect(data.total()).toBe(5);
  expect(data.active()).toBe(false);
  expect(render()).not.toContain('more task');
  data.update(next, 3000);
  expect(data.revision).toBe(revision + 1);
  data.update(snapshot(tasks), 4000);
  expect(data.revision).toBe(revision + 2);
  expect(render()).toContain('+1 more task');
});

it.each(
  STYLES,
)('folds the tasks beyond the top four into a remainder entry with the leftover share and amount (%s)', (bars) => {
  const rows = cost(longTail(), 50, 40, 9.64, bars);
  expect(rows.slice(2, 7)).toEqual([
    '│ ● Phase implementation: cost side…  35% $3.42  │',
    '│ ● Final-verification cost chart     20% $1.96  │',
    '│ ● Fresh read-only review            14% $1.31  │',
    '│ ● Phase discovery: map cost chart    9% $0.88  │',
    `│ ${LOOKS[bars].remainder} +19 more tasks                    21% $2.07  │`,
  ]);
  expect(rows.at(-2)).toContain('/sidebar cost ▸ curves');
});

it.each(
  STYLES.flatMap((bars) =>
    (
      [
        [6, '+2 more tasks'],
        [5, '+1 more task'],
      ] as const
    ).map(([count, label]) => [bars, count, label] as const),
  ),
)('counts hidden tasks in the remainder with %s bars: %i tracked tasks read %s', (bars, count, label) => {
  // Five equal tasks fit on their own, so one more cent makes the fifth hidden.
  const tasks = Array.from({ length: count }, (_, i) =>
    task(`t${i}`, 1, { displayName: `T${i}` }),
  );
  const rows = cost(
    tracker(tasks),
    50,
    40,
    count === 5 ? count + 0.01 : count,
    bars,
  );
  expect(rows.join('\n')).toContain(`${LOOKS[bars].remainder} ${label}`);
  expect(rows.join('\n').match(/●/g)).toHaveLength(4);
});

it.each(
  STYLES,
)('names untracked cost other when every tracked task is already shown (%s)', (bars) => {
  const { remainder } = LOOKS[bars];
  const data = tracker([
    task('a', 0.6, { displayName: 'First' }),
    task('b', 0.4, { displayName: 'Second' }),
  ]);
  const rows = cost(data, 50, 40, 1.5, bars);
  expect(rows.slice(2, 5)).toEqual([
    '│ ● First                             40% $0.60  │',
    '│ ● Second                            27% $0.40  │',
    `│ ${remainder} other                             33% $0.50  │`,
  ]);
  // Under half a cent is rounding noise and creates no remainder.
  const noisy = cost(data, 50, 40, 1.004, bars);
  expect(noisy.join('\n')).not.toContain('other');
  expect(noisy.join('\n')).not.toContain(remainder);
  expect(noisy[1]).not.toContain(LOOKS[bars].track);
});

it('drops the share column below an inner width of 28', () => {
  const data = tracker([task('a', 1, { displayName: 'Label' })]);
  // Inner 28 keeps the share beside a 14-cell label; inner 27 gives it back.
  expect(cost(data, 32)[2]).toMatch(/^│ ● Label {10}100% \$1\.00 {2}│$/);
  const narrow = cost(data, 31);
  expect(narrow[2]).toMatch(/^│ ● Label {14}\$1\.00 {2}│$/);
  for (const row of narrow) expect(panelVisibleWidth(row)).toBe(31);
  expect(narrow.join('\n')).not.toContain('%');
  expect(cost(data, 24).join('\n')).not.toContain('%');
});

it.each(
  STYLES,
)('keys segments and rows by rank color, with the remainder styled by its tone and shares muted (%s)', (bars) => {
  const { remainder, tone } = LOOKS[bars];
  const tagged = { fg: (role: string, text: string) => `<${role}>${text}</>` };
  const view = renderCostRows(longTail(), 9.64, 50, tagged, bars);
  const roles = [...view.bar.matchAll(/<(\w+)>[^<]+<\/>/g)].map((m) => m[1]);
  expect(roles).toEqual(['warning', 'success', 'mdCode', 'mdLink', tone]);
  const markers = view.entries.map((line) => line.match(/^<(\w+)>/)?.[1]);
  expect(markers).toEqual(roles);
  // Names and amounts are default text; the share is muted.
  expect(strip(view.entries[0])).toMatch(
    /^<warning>●<\/> Phase implementation: cost side… <muted> 35%<\/> \$3\.42/,
  );
  expect(view.entries[4]).toMatch(
    new RegExp(
      `^<${tone}>${remainder}</> <muted>\\+19 more tasks +</> <muted> 21%</> <muted>\\$2\\.07</>`,
    ),
  );
  // The fifth rank has no theme role, so it keeps its fixed hue.
  const flatView = renderCostRows(flat(), 0.43, 50, tagged, bars);
  expect(flatView.bar).toContain('\x1b[38;2;180;142;240m');
});

it.each(
  STYLES,
)('reports the tasks behind every legend line so folding can count them (%s)', (bars) => {
  const view = renderCostRows(longTail(), 9.64, 50, theme, bars);
  expect(view.tasks).toEqual([1, 1, 1, 1, 19]);
});

it('shows one title line carrying the command when there is no cost', () => {
  for (const width of [44, 28]) {
    const rows = cost(tracker([]), width);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain('COST');
    expect(rows[0]).toContain('/sidebar cost');
  }
});

it('formats amounts compactly', () => {
  expect(formatUsd(0.004)).toBe('$0.00');
  expect(formatUsd(1.234)).toBe('$1.23');
  expect(formatUsd(12.34)).toBe('$12.3');
  expect(formatUsd(123.4)).toBe('$123');
});

it('bounds recorded samples and tracked tasks', () => {
  const data = tracker([]);
  for (let i = 1; i <= 400; i++)
    data.update(snapshot([task('grow', i, { status: 'running' })]), i * 10);
  const grow = data.ranked()[0];
  expect(grow.samples.length).toBeLessThanOrEqual(120);
  expect(grow.samples[0].cost).toBe(1);
  expect(grow.samples.at(-1)?.cost).toBe(400);
  data.update(
    snapshot(
      Array.from({ length: 300 }, (_, i) => task(`bulk${i}`, 0.001 * (i + 1))),
    ),
    9999,
  );
  expect(data.total()).toBeGreaterThan(400);
  expect(data.ranked()[0].cost).toBe(400);
});

it('uses startedAt over createdAt when a queued task starts, even without a cost change', () => {
  const data = tracker(
    [task('queued', 1, { status: 'queued', createdAt: 100 })],
    [],
    200,
  );
  data.update(
    snapshot([
      task('queued', 1, { status: 'running', createdAt: 100, startedAt: 1000 }),
    ]),
    2000,
  );
  expect(data.ranked()[0].start).toBe(1000);
});

it('shows only five legend entries while retaining ten tasks for the curves overlay', () => {
  const data = tracker(
    Array.from({ length: 12 }, (_, i) => task(`t${i}`, i + 1)),
  );
  const rows = cost(data);
  expect(rows.filter((row) => /^│ [●░○] /.test(row))).toHaveLength(5);
  expect(rows.join('\n')).toContain('+8 more tasks');
  expect(data.ranked()).toHaveLength(10);
  expect(data.count()).toBe(12);
});

const flags = (data: ReturnType<typeof tracker>) =>
  Object.fromEntries(data.ranked().map((entry) => [entry.id, entry.running]));

it.each([
  ['queued', true],
  ['running', true],
  ['stopping', true],
  ['completed', false],
  ['failed', false],
  ['cancelled', false],
  ['interrupted', false],
] as const)('treats a live %s task as running: %s', (status, running) => {
  const data = tracker([task('a', 1, { status })]);
  expect(flags(data)).toEqual({ a: running });
  expect(data.active()).toBe(running);
});

it('does not treat history entries as running, even with a stale running status', () => {
  const data = tracker([], [task('old', 1, { status: 'running' })]);
  expect(flags(data)).toEqual({ old: false });
  expect(data.active()).toBe(false);
});

it('lets the live snapshot decide when a task is in both lists', () => {
  const data = tracker(
    [task('both', 1, { status: 'running' })],
    [task('both', 1, { status: 'completed' })],
  );
  expect(flags(data)).toEqual({ both: true });
});

it('bumps its revision when a running state changes without any cost change', () => {
  const data = tracker([task('a', 1, { status: 'running' })]);
  const revision = data.revision;
  data.update(snapshot([task('a', 1, { status: 'running' })]), 2000);
  expect(data.revision).toBe(revision);
  data.update(snapshot([task('a', 1, { status: 'completed' })]), 3000);
  expect(data.revision).toBe(revision + 1);
  expect(data.active()).toBe(false);
  data.update(snapshot([task('a', 1, { status: 'completed' })]), 4000);
  expect(data.revision).toBe(revision + 1);
});

it('clears running for a task that left the live snapshot without ever ending', () => {
  const data = tracker([
    task('gone', 2, { status: 'running' }),
    task('stays', 1, { status: 'running' }),
  ]);
  expect(data.ranked().every((entry) => entry.end === undefined)).toBe(true);
  const revision = data.revision;
  data.update(snapshot([task('stays', 1, { status: 'running' })]), 2000);
  expect(flags(data)).toEqual({ gone: false, stays: true });
  expect(data.revision).toBe(revision + 1);
  data.update(snapshot([]), 3000);
  expect(flags(data)).toEqual({ gone: false, stays: false });
  expect(data.active()).toBe(false);
  expect(data.revision).toBe(revision + 2);
  // The task stays tracked and ranked for the legend and the curves.
  expect(data.ranked().map((entry) => entry.id)).toEqual(['gone', 'stays']);
});

it('starts running again when a tracked task reappears in the live snapshot', () => {
  const data = tracker([task('a', 1, { status: 'running' })]);
  data.update(snapshot([]), 2000);
  data.update(snapshot([task('a', 1, { status: 'running' })]), 3000);
  expect(flags(data)).toEqual({ a: true });
});

const live = () =>
  tracker([
    task('a', 0.12, { displayName: 'Alpha', status: 'running' }),
    task('b', 0.11, { displayName: 'Beta' }),
  ]);

it('marks running entries in a trailing column that every entry reserves', () => {
  const rows = cost(live(), 50, 40, 0.23);
  expect(rows[2]).toBe('│ ● Alpha                             52% $0.12↑ │');
  expect(rows[3]).toBe('│ ● Beta                              48% $0.11  │');
  // Finishing the task only blanks the reserved cell; nothing reflows.
  const done = cost(
    tracker([
      task('a', 0.12, { displayName: 'Alpha' }),
      task('b', 0.11, { displayName: 'Beta' }),
    ]),
    50,
    40,
    0.23,
  );
  expect(rows.slice(1).map((row) => row.replace('↑', ' '))).toEqual(
    done.slice(1),
  );
});

it('shows the arrow after the header total while any task runs and only then', () => {
  expect(cost(live(), 50, 40, 0.23)[0]).toMatch(/COST .* \$0\.23↑ ─╮$/);
  const idle = cost(tracker([task('a', 0.12), task('b', 0.11)]), 50, 40, 0.23);
  expect(idle[0]).toMatch(/COST .* \$0\.23 ─╮$/);
  expect(idle.join('\n')).not.toContain('↑');
});

/** Cheapest first, so cost ranks differ from snapshot order. */
const rankedTasks = (...runningRanks: number[]) =>
  Array.from({ length: 12 }, (_, i) =>
    task(`t${i}`, 12 - i, {
      status: runningRanks.includes(i + 1) ? 'running' : 'completed',
    }),
  ).reverse();

it.each(
  STYLES.flatMap((bars) => [5, 11].map((rank) => ({ bars, rank }))),
)('marks the remainder when rank $rank is running ($bars)', ({
  bars,
  rank,
}) => {
  const data = tracker(rankedTasks(rank));
  const rows = cost(data, 50, 40, 0, bars);
  expect(rows[0]).toMatch(/↑ ─╮$/);
  expect(rows.filter((row) => row.includes('↑'))).toHaveLength(2);
  expect(rows.find((row) => row.includes('+8 more tasks'))).toMatch(/↑ │$/);
});

it.each([
  'stops',
  'leaves',
] as const)('clears the remainder when a hidden task %s while a top-four task still runs', (change) => {
  const tasks = rankedTasks(1, 11);
  const data = tracker(tasks);
  const revision = data.revision;
  const remainder = () =>
    cost(data, 50).find((row) => row.includes('+8 more tasks'));
  const running = remainder();
  expect(running).toMatch(/↑ │$/);
  const next = snapshot(
    change === 'leaves'
      ? tasks.filter((entry) => entry.id !== 't10')
      : tasks.map((entry) =>
          entry.id === 't10'
            ? { ...entry, status: 'completed' as const }
            : entry,
        ),
  );
  data.update(next, 2000);
  expect(data.revision).toBe(revision + 1);
  expect(data.active()).toBe(true);
  expect(remainder()).toBe(running?.replace('↑', ' '));
  data.update(next, 3000);
  expect(data.revision).toBe(revision + 1);
});

it.each(
  STYLES,
)('does not mark the remainder when only a top-four task runs (%s)', (bars) => {
  const data = tracker(rankedTasks(4));
  const rows = cost(data, 50, 40, 0, bars);
  expect(rows[0]).toContain('↑');
  expect(rows.find((row) => row.includes('more tasks'))).not.toContain('↑');
  expect(rows.filter((row) => row.includes('↑'))).toHaveLength(2);
});

it.each(
  STYLES,
)('never marks an untracked-only other entry at rest (%s)', (bars) => {
  const data = tracker([
    task('a', 0.12, { displayName: 'Alpha' }),
    task('b', 0.11, { displayName: 'Beta' }),
  ]);
  const rows = cost(data, 50, 40, 1, bars);
  expect(rows.join('\n')).not.toContain('↑');
  expect(rows.find((row) => row.includes('other'))).toMatch(/\$0\.77 {2}│$/);
});

it('keeps the height-pressure fold line unmarked while the header reports a hidden running task', () => {
  const data = tracker(rankedTasks(11));
  const rows = cost(data, 50, 5);
  expect(rows[0]).toContain('↑');
  expect(rows.find((row) => row.includes('+11 more'))).not.toContain('↑');
  expect(rows.filter((row) => row.includes('↑'))).toHaveLength(1);
});

it.each(
  STYLES,
)('keeps a running fifth task marked without a remainder despite untracked cost (%s)', (bars) => {
  const data = tracker(
    Array.from({ length: 5 }, (_, i) =>
      task(`t${i}`, 5 - i, {
        displayName: `T${i}`,
        status: i === 4 ? 'running' : 'completed',
      }),
    ),
  );
  const shown = cost(data, 50, 40, 15, bars);
  expect(shown.join('\n')).not.toContain('more task');
  const skewed = cost(data, 50, 40, 16, bars);
  expect(skewed.join('\n')).not.toMatch(/more task|other/);
  expect(skewed[6]).toMatch(/^│ ● T4 +6% \$1\.00↑ │$/);
  expect(skewed.filter((row) => row.includes('↑'))).toHaveLength(2);
});

it('uses a caret as the running arrow in ascii mode', () => {
  releases.push(useMode('ascii'));
  const rows = cost(live(), 50, 40, 0.23);
  expect(rows[0]).toMatch(/\$0\.23\^ -\+$/);
  expect(rows[2]).toBe('| 1 Alpha                             52% $0.12^ |');
  expect(rows.join('\n')).not.toContain('↑');
});

it.each(STYLES)('paints the arrow with the accent color (%s)', (bars) => {
  const tagged = { fg: (role: string, text: string) => `<${role}>${text}</>` };
  const view = renderCostRows(live(), 0.23, 50, tagged, bars);
  expect(view.entries[0]).toContain('<accent>↑</>');
  expect(view.entries[1]).not.toContain('↑');
});

it.each(
  STYLES.flatMap((bars) =>
    ['unicode', 'ascii'].map((mode) => ({ bars, mode })),
  ),
)('uses the trailing remainder arrow in $mode mode ($bars)', ({
  bars,
  mode,
}) => {
  if (mode === 'ascii') releases.push(useMode('ascii'));
  const data = tracker(rankedTasks(11));
  const tagged = { fg: (role: string, text: string) => `<${role}>${text}</>` };
  const view = renderCostRows(data, 78, 50, tagged, bars);
  const arrow = mode === 'ascii' ? '^' : '↑';
  // The ASCII test kit strips color; without a kit the tagged theme proves accent.
  const trailing = mode === 'ascii' ? '^' : '<accent>↑</>';
  expect(view.entries.at(-1)?.endsWith(trailing)).toBe(true);
  expect(view.entries.slice(0, 4).join('\n')).not.toContain(arrow);
  if (mode === 'ascii') expect(view.entries.join('\n')).not.toContain('↑');
});
