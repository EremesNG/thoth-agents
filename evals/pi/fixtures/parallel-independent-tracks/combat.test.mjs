import assert from 'node:assert/strict';
import test from 'node:test';
import { ready, remaining } from './combat.mjs';

test('cooldown expires on the boundary', () => {
  assert.equal(ready(15, 10, 5), true);
  assert.equal(ready(14, 10, 5), false);
});

test('overkill stops at zero', () => {
  assert.equal(remaining(3, 5), 0);
  assert.equal(remaining(8, 2), 6);
});
