import assert from 'node:assert/strict';
import test from 'node:test';
import { createSheet, dependencies, translate } from './index.mjs';

test('arithmetic and references', () => {
  const s = createSheet({ a1: 4, B1: '=a1*3+2', C1: '=2^3^2', D1: '=-2^2' });
  assert.deepEqual(['A1', 'b1', 'C1', 'D1'].map(s.get), [4, 14, 512, -4]);
});
test('ranges, comparisons and calls', () => {
  const s = createSheet({
    A1: 2,
    B1: 6,
    A2: 'text',
    B2: true,
    C1: '=IF(AVG(B2:A1)>=4, SUM(A1:B2), 1/0)',
    D1: '=COUNT(A1:B2)',
  });
  assert.equal(s.get('C1'), 8);
  assert.equal(s.get('D1'), 2);
});
test('syntax and lookup errors', () => {
  const s = createSheet({
    A1: '=1+',
    A2: '=A1',
    B1: '=unknown()',
    C1: '=Z100',
    D1: '=1/0',
  });
  assert.deepEqual(['A2', 'B1', 'C1', 'D1'].map(s.get), [
    '#PARSE!',
    '#NAME?',
    '#REF!',
    '#DIV/0!',
  ]);
});
test('standalone translation and dependencies', () => {
  assert.equal(translate('=a2+$B$3', 1, 2), '=B4+$B$3');
  assert.deepEqual(dependencies('=if(C1,A1,SUM(A1:B2))'), [
    'A1',
    'B1',
    'C1',
    'A2',
    'B2',
  ]);
});
test('cycles and repair', () => {
  const s = createSheet({ A1: '=B1', B1: '=A1', C1: '=A1+1' });
  assert.equal(s.get('C1'), '#CYCLE!');
  assert.deepEqual(s.set([['a1', 8]]), ['A1', 'B1', 'C1']);
  assert.equal(s.get('C1'), 9);
});
test('history and copy', () => {
  const s = createSheet({ A1: 2, B1: '=A1+1' });
  assert.deepEqual(s.copy('A1', 'B1', 'A2'), ['A2', 'B2']);
  assert.equal(s.raw('B2'), '=A2+1');
  assert.deepEqual(s.undo(), ['A2', 'B2']);
  assert.equal(s.get('B2'), null);
  s.redo();
  assert.deepEqual(s.dependents('A2'), ['B2']);
});
