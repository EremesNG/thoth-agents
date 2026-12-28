import assert from 'node:assert/strict';
import test from 'node:test';
import {
  audit,
  candidates,
  changes,
  expand,
  payroll,
  rescue,
  revise,
  solve,
} from './index.mjs';

const morning = {
  id: 'am',
  day: 0,
  start: 480,
  end: 540,
  site: 'east',
  needs: { host: 1 },
};
const noon = { ...morning, id: 'pm', start: 600, end: 680 };
const people = [
  { id: 'amy', rate: 2, skills: { host: 5 }, rest: 70 },
  { id: 'bob', rate: 1, skills: { host: 6 }, target: 80 },
];
const plan = { people, shifts: [noon, morning] };
const a = 'am:host:1';
const b = 'pm:host:1';
test('order and expansion', () => {
  assert.deepEqual(
    expand(plan).map((s) => [s.key, s.start, s.end, s.paid]),
    [
      [a, 480, 540, 60],
      [b, 600, 680, 80],
    ],
  );
});
test('rest and allowed replacements', () => {
  assert.deepEqual(audit(plan, { [a]: 'amy', [b]: 'amy' }), [[b, 'rest']]);
  assert.deepEqual(candidates(plan, { [a]: 'amy' }, b), ['bob']);
});
test('night with a break', () => {
  const night = {
    ...morning,
    day: 0,
    start: 1380,
    end: 60,
    breaks: [[20, 40]],
  };
  assert.deepEqual(payroll({ people, shifts: [night] }, { [a]: 'bob' })[1], {
    id: 'bob',
    minutes: 100,
    regular: 100,
    overtime: 0,
    night: 100,
    weekend: 0,
    pay: 125,
  });
});
test('preserve previous before minimizing deviation', () => {
  const old = { ...plan, previous: { [a]: 'bob', [b]: 'amy' } };
  const result = solve(old);
  assert.deepEqual(result.picks, old.previous);
  assert.deepEqual(changes(old, { [b]: 'amy' }), [[a, 'bob', null]]);
});
test('a pinned rest conflict can be repaired by releasing either seat', () => {
  const conflict = { ...plan, pins: { [a]: 'amy', [b]: 'amy' } };
  assert.equal(solve(conflict), null);
  const result = rescue(conflict);
  assert.equal(result.count, 1);
  assert.deepEqual(
    result.options.map((option) => option.remove),
    [[b], [a]],
  );
});
test('editing is transactional', () => {
  const copy = structuredClone(plan);
  const result = revise(plan, [
    { type: 'close', shift: 'am' },
    { type: 'pin', key: b, id: 'amy' },
  ]);
  assert.deepEqual(result.picks, { [b]: 'amy' });
  assert.deepEqual(plan, copy);
  assert.deepEqual(revise(plan, [{ type: 'close', shift: 'absent' }]), {
    error: 0,
  });
});
