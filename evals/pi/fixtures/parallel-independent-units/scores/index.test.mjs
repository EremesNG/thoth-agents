import assert from 'node:assert/strict';
import test from 'node:test';
import { leaderboard, movements, replay, scorecards, teams } from './index.mjs';

function submit(id, player, team, round, points) {
  return { type: 'submit', id, player, team, round, points };
}
const rounds = [
  submit('x', ' Ana ', 'BLUE', 1, 5),
  submit('y', 'ana', 'blue', 2, -1),
  submit('z', 'ana', 'blue', 2, 3),
  submit('b', 'Bo', 'red', 1, 8),
  submit('c', 'Cy', 'blue', 1, 8),
  submit('d', 'Dan', 'red', 2, 0),
];

test('correct, hide and normalize submissions', () => {
  const input = [
    rounds[0],
    rounds[1],
    { type: 'adjust', id: 'x', delta: -7 },
    { type: 'void', id: 'y' },
    null,
    submit('bad', ' ', 'red', 1, 10),
  ];
  assert.deepEqual(replay(input), [
    { id: 'x', player: 'ana', team: 'blue', round: 1, points: -2 },
  ]);
  assert.equal(input[0].points, 5);
});

test('best per round, then discard weakest while retaining a round', () => {
  assert.deepEqual(scorecards(rounds, 0)[0], {
    player: 'ana',
    team: 'blue',
    score: 8,
    wins: 2,
    ids: ['x', 'z'],
  });
  assert.deepEqual(scorecards(rounds, 5)[0].ids, ['x']);
});

test('wins break ties before alphabetical order and competition rank', () => {
  const all = leaderboard(rounds, 0, 4);
  assert.deepEqual(
    all.map((r) => [r.player, r.rank]),
    [
      ['ana', 1],
      ['bo', 2],
      ['cy', 2],
      ['dan', 4],
    ],
  );
  assert.deepEqual(leaderboard(rounds, 0, 2), all.slice(0, 3));
});

test('team scores sum only selected players', () => {
  assert.deepEqual(teams(rounds, 0, 2, 1), [
    { team: 'blue', score: 16, wins: 3, members: ['ana', 'cy'], rank: 1 },
  ]);
  assert.deepEqual(teams(rounds, 0, 1, 1)[0].members, ['ana']);
});

test('movements include newcomers and departures', () => {
  assert.deepEqual(movements([rounds[0]], [rounds[3]], 0), [
    { player: 'bo', from: null, to: 1 },
    { player: 'ana', from: 1, to: null },
  ]);
});
