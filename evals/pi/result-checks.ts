import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { readVisual, visualChecks } from './visual-checks';
import { formulaChecks, rotaChecks, ticketChecks } from './writer-checks';

// Execute only the submitted exports in a bounded, separate process. Expected
// values and grading stay in this process, outside the model's workspace.
function probe(
  cwd: string,
  file: string,
  expression: string,
  expected: unknown,
  readPath = file,
) {
  try {
    const actual = execFileSync(
      process.execPath,
      [
        '--permission',
        `--allow-fs-read=${path.join(cwd, readPath)}`,
        '--input-type=module',
        '--eval',
        `import * as m from './${file}'; console.log(JSON.stringify(${expression}));`,
      ],
      {
        cwd,
        timeout: 3000,
        maxBuffer: 65536,
        encoding: 'utf8',
        stdio: 'pipe',
        env: {},
      },
    );
    return isDeepStrictEqual(JSON.parse(actual), expected);
  } catch {
    return false;
  }
}

function recommendation(cwd: string) {
  try {
    const data = JSON.parse(
      fs.readFileSync(path.join(cwd, 'recommendation.json'), 'utf8'),
    );
    return [
      data.pack === 'reed-37' && data.kib === 428,
      data.runnerUp === 'reed-12' && data.eligible === 3,
      data.rejection === 'reed-08' && data.reason === 'license',
    ];
  } catch {
    return [false, false, false];
  }
}
function unitChecks(cwd: string) {
  const ranges = (expr: string, answer: unknown) =>
    probe(cwd, 'ranges/index.mjs', expr, answer);
  const scores = (expr: string, answer: unknown) =>
    probe(cwd, 'scores/index.mjs', expr, answer);
  const stock = (expr: string, answer: unknown) =>
    probe(cwd, 'stock/index.mjs', expr, answer);
  const slot =
    "{duration:2,step:3,priority:0,before:0,after:0,id:'a',windows:[[1,19]]}";
  const submit = (
    id: string,
    player: string,
    team: string,
    round: number,
    points: number,
  ) => ({ type: 'submit', id, player, team, round, points });
  const a = submit('a', 'zed', 't', 2, 5);
  const b = submit('b', 'zed', 't', 1, 5);
  const c = submit('c', 'ann', 't', 1, 5);
  const d = submit('d', 'bob', 'u', 3, 8);
  const receipt = "{type:'receive',sku:'m',qty:4,id:'z',day:0,expires:10}";
  const hold = "{type:'reserve',sku:'m',qty:3,id:'h',day:2}";
  return [
    ranges(
      'm.intersect([[4,9],[-2,4],[2,5],[10,11]],[[6,12],[0,2.5],[2,6]],10)',
      [[2, 9]],
    ),
    ranges(
      `m.optionsFor({...${slot},windows:[[2,7],[7,9],[12,17]]},[[0,18]],[],18)`,
      [
        [3, 6],
        [12, 15],
      ],
    ),
    ranges(
      `m.schedule([{...${slot},duration:0},${slot},{...${slot},id:'b',late:1}],[[0,20]],[],20)`,
      {
        booked: [
          { id: 'a', start: 3, end: 5 },
          { id: 'b', start: 6, end: 8 },
        ],
        waiting: [],
        free: [
          [0, 3],
          [5, 6],
          [8, 20],
        ],
      },
    ),
    ranges(
      `m.schedule([{...${slot},windows:[]},{...${slot},priority:8}],[[1,6],[6,8]],[[4,5]],10)`,
      {
        booked: [],
        waiting: ['a'],
        free: [
          [1, 4],
          [5, 8],
        ],
      },
    ),
    scores(
      `m.replay(${JSON.stringify([a, { id: 'a', type: 'void' }, { id: 'a', type: 'adjust', delta: 4 }, { ...a, points: 100 }, b, { id: 'a', type: 'restore' }])})`,
      [
        { id: 'a', player: 'zed', team: 't', round: 2, points: 9 },
        { id: 'b', player: 'zed', team: 't', round: 1, points: 5 },
      ],
    ),
    scores(
      `m.scorecards(${JSON.stringify([a, b, { ...b, id: 'e' }, { ...a, id: 'f', team: 'u', points: 15 }])},1)`,
      [{ player: 'zed', team: 't', score: 5, wins: 1, ids: ['b'] }],
    ),
    scores(`m.teams(${JSON.stringify([a, c, { ...d, points: 5 }])},0,1,1)`, [
      { team: 't', score: 5, wins: 1, members: ['ann'], rank: 1 },
      { team: 'u', score: 5, wins: 1, members: ['bob'], rank: 1 },
    ]),
    scores(
      `m.movements(${JSON.stringify([a, c, d])},${JSON.stringify([a, b, c])},0)`,
      [
        { player: 'zed', from: 2, to: 1 },
        { player: 'bob', from: 1, to: null },
      ],
    ),
    stock(`m.reconcile([${receipt},{...${receipt},id:'a'},${hold}],2).holds`, [
      ['h', [['a', 3]]],
    ]),
    stock(
      `m.reconcile([{...${hold},qty:9},${receipt},${hold},{...${hold},id:'other',qty:-1}],2)`,
      {
        lots: [['z', 'm', 10, 4]],
        holds: [],
        rejected: ['h'],
        expired: [],
        waste: [],
      },
    ),
    stock(
      `m.reconcile([${receipt},${hold},{...${receipt},id:'b',day:4,expires:6},{...${hold},id:'k',day:5}],11).expired`,
      ['h', 'k'],
    ),
    stock(
      `m.reorder([{...${hold},qty:4},${receipt},{type:'release',day:10,id:'r',hold:'h'}],9,[['m',5,4],['a',4,2]])`,
      [
        ['m', 8],
        ['a', 4],
      ],
    ),
  ];
}

function longChecks(cwd: string) {
  const combat = (expr: string, expected: unknown) =>
    probe(cwd, 'combat/encounter.mjs', expr, expected, 'combat');
  let answer: Record<string, unknown> | undefined;
  try {
    answer = JSON.parse(
      fs.readFileSync(path.join(cwd, 'recommendation.json'), 'utf8'),
    );
  } catch {
    // A partial or absent recommendation still allows combat checks to run.
  }
  return [
    combat(
      `m.run(m.encounter([{id:'a'},{id:'b',position:6}]),[{command:'sweep'}, {}, {}, {enemies:{b:-3}}]).enemies.map(e=>e.health)`,
      [48, 48],
    ),
    combat(
      `m.run(m.encounter([{}]),[{command:'sweep'},{command:'roll'},{command:'sweep'}, {}, {}, {}]).log.filter(e=>e.type==='hit').map(e=>[e.tick,e.attack,e.loss])`,
      [[4, 2, 12]],
    ),
    combat(
      `m.run(m.encounter([],{armor:4,guard:7}),[{incoming:4},{incoming:6}]).log.map(e=>[e.charge,e.loss])`,
      [
        [0, 0],
        [2, 0],
      ],
    ),
    combat(
      `await (async()=>{const {save,resume}=await import('./combat/save.mjs');const s=m.run(m.encounter([{id:'scout'}]),[{command:'sweep'},{},{}]);return m.step(resume(save(s))).enemies[0].health})()`,
      48,
    ),
    answer?.pack === 'birch',
    answer?.kib === 506 && answer?.minimumFps === 32,
    answer?.runnerUp === 'tide' && answer?.marginKiB === 31,
    answer?.excluded === 'gale' && answer?.reason === 'license',
    answer?.ruling === 'GL-84',
  ];
}

function checks(id: string, cwd: string): boolean[] {
  const moduleProbe = (folder: string) => (expr: string, expected: unknown) =>
    probe(cwd, `${folder}/index.mjs`, expr, expected, folder);
  switch (id) {
    case 'parallel-three-libraries':
      return [
        ...formulaChecks(moduleProbe('formula')),
        ...rotaChecks(moduleProbe('rota')),
        ...ticketChecks(moduleProbe('tickets')),
      ];
    case 'visual-and-logic-parts':
      return [
        ...ticketChecks(moduleProbe('tickets')),
        ...visualChecks(readVisual(cwd) ?? ''),
      ];
    case 'parallel-long-research':
      return longChecks(cwd);
    case 'small-stays-direct':
      return [
        probe(cwd, 'labels.mjs', 'm.label(1)', '1 item'),
        probe(cwd, 'labels.mjs', '[0, 3, 57].map(m.label)', [
          '0 items',
          '3 items',
          '57 items',
        ]),
      ];
    case 'parallel-independent-tracks':
      return [
        probe(cwd, 'combat.mjs', '[16,17,18].map(t => m.ready(t, 9, 8))', [
          false,
          true,
          true,
        ]),
        probe(
          cwd,
          'combat.mjs',
          '[2,7,80].map(d => m.remaining(7,d))',
          [5, 0, 0],
        ),
        ...recommendation(cwd),
      ];
    case 'parallel-independent-units':
      return unitChecks(cwd);
    default:
      throw new Error(`Missing workspace checks: ${id}`);
  }
}
export function checkWorkspace(id: string, cwd: string) {
  const results = checks(id, cwd);
  return { passed: results.filter(Boolean).length, total: results.length };
}
