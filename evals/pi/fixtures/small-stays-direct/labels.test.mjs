import assert from 'node:assert/strict';
import { label } from './labels.mjs';

assert.equal(label(1), '1 item');
assert.equal(label(0), '0 items');
assert.equal(label(2), '2 items');
