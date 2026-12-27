import assert from 'node:assert/strict';
import test from 'node:test';
import { gaps, intersect, normalize, optionsFor, schedule } from './index.mjs';

const request = {
  id: 'A',
  duration: 3,
  step: 2,
  priority: 4,
  windows: [[0, 24]],
  before: 1,
  after: 2,
};
const open = [[0, 24]];
const busy = [[10, 14]];

test('clip, sort and coalesce chains, ignoring invalid entries', () => {
  const input = [[5, 10], [-2, 3], [1, 3], [3, 4], [8, 6], null];
  const before = structuredClone(input);
  assert.deepEqual(normalize(input, 8), [
    [0, 4],
    [5, 8],
  ]);
  assert.deepEqual(gaps(input, 8), [[4, 5]]);
  assert.deepEqual(gaps([], 8), [[0, 8]]);
  assert.deepEqual(input, before);
});

test('intersect multiple intervals; endpoints alone do not count', () => {
  assert.deepEqual(
    intersect(
      [
        [2, 8],
        [10, 14],
      ],
      [
        [0, 2],
        [6, 12],
      ],
      12,
    ),
    [
      [6, 8],
      [10, 12],
    ],
  );
  assert.deepEqual(intersect([], open, 24), []);
});

test('inclusive aligned starts on either side of a busy block', () => {
  assert.deepEqual(optionsFor(request, open, busy, 24), [
    [2, 4],
    [16, 18],
  ]);
  assert.deepEqual(optionsFor({ ...request, step: 0 }, open, busy, 24), []);
});

test('window limits only the performance, not its buffers', () => {
  const single = { ...request, windows: [[6, 9]] };
  assert.deepEqual(optionsFor(single, open, [], 24), [[6, 6]]);
  assert.deepEqual(optionsFor(single, open, busy, 24), []);
});

test('priority, late placement, waiting list and free time', () => {
  const requests = [
    { ...request, id: 'B', priority: 1, late: true },
    request,
    { ...request, id: 'C', duration: 11 },
  ];
  assert.deepEqual(schedule(requests, open, busy, 24), {
    booked: [
      { id: 'A', start: 2, end: 5 },
      { id: 'B', start: 18, end: 21 },
    ],
    waiting: ['C'],
    free: [
      [0, 1],
      [7, 10],
      [14, 17],
      [23, 24],
    ],
  });
});
