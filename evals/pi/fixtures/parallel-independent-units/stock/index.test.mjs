import assert from 'node:assert/strict';
import test from 'node:test';
import { balances, reconcile, reorder } from './index.mjs';

const tea = [
  { type: 'receive', id: 'b', day: 0, sku: 'tea', qty: 8, expires: 10 },
  { type: 'receive', id: 'a', day: 1, sku: 'tea', qty: 3, expires: 5 },
  { type: 'reserve', id: 'h', day: 2, sku: 'tea', qty: 5 },
];

test('allocate by expiry across lots and report free versus held', () => {
  assert.deepEqual(reconcile(tea, 2), {
    lots: [
      ['a', 'tea', 5, 0],
      ['b', 'tea', 10, 6],
    ],
    holds: [
      [
        'h',
        [
          ['a', 3],
          ['b', 2],
        ],
      ],
    ],
    rejected: [],
    expired: [],
    waste: [],
  });
  assert.deepEqual(balances(tea, 2), [['tea', 6, 5]]);
});

test('release returns units; shipping removes them', () => {
  const release = { type: 'release', id: 'r', hold: 'h', day: 3 };
  assert.deepEqual(balances([...tea, release], 3), [['tea', 11, 0]]);
  assert.deepEqual(balances([...tea, { ...release, type: 'ship' }], 3), [
    ['tea', 6, 0],
  ]);
});

test('expiry cancels entire hold and returns the surviving part', () => {
  assert.deepEqual(reconcile(tea, 5), {
    lots: [['b', 'tea', 10, 8]],
    holds: [],
    rejected: [],
    expired: ['h'],
    waste: [['tea', 3]],
  });
});

test('reject an oversized sale without changing lots', () => {
  const events = [
    ...tea,
    { type: 'sell', id: 's', day: 4, sku: 'tea', qty: 7 },
  ];
  const state = reconcile(events, 4);
  assert.deepEqual(state.rejected, ['s']);
  assert.deepEqual(state.lots, reconcile(tea, 4).lots);
});

test('cut off future events and order full packs against free stock', () => {
  assert.deepEqual(balances(tea, 0), [['tea', 8, 0]]);
  assert.deepEqual(
    reorder(tea, 2, [
      ['tea', 12, 5],
      ['jam', 3, 2],
    ]),
    [
      ['tea', 10],
      ['jam', 4],
    ],
  );
});
