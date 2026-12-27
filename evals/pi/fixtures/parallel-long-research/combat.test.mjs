import assert from 'node:assert/strict';
import test from 'node:test';
import { encounter, run, step } from './combat/encounter.mjs';
import { resume, save } from './combat/save.mjs';

const swing = { command: 'sweep' };
const roll = { command: 'roll' };

test('a sweep applies equal damage to identical enemies', () => {
  const fight = run(encounter([{}, {}]), [swing, {}, {}]);
  assert.deepEqual(
    fight.enemies.map((e) => e.health),
    [48, 48],
  );
  assert.equal(fight.chain, 1);
});

test('a target can enter reach on the second sample', () => {
  const fight = encounter([{ id: 'archer', position: 5 }]);
  run(fight, [swing, {}, {}, { enemies: { archer: -3 } }]);
  assert.equal(fight.enemies[0].health, 48);
});

test('the same contact cannot count twice', () => {
  const fight = run(encounter([{}]), [swing, {}, {}, {}]);
  assert.equal(fight.enemies[0].health, 48);
});

test('combo bonus belongs to the following attack', () => {
  const fight = run(encounter([{}]), [
    swing,
    {},
    {},
    {},
    {},
    {},
    swing,
    {},
    {},
  ]);
  assert.deepEqual(
    fight.log.filter((e) => e.type === 'hit').map((e) => e.loss),
    [12, 15],
  );
});

test('rolling during windup cancels a sweep and evades on the roll tick', () => {
  const fight = run(encounter([{}]), [
    swing,
    { ...roll, incoming: 90 },
    {},
    {},
  ]);
  assert.equal(fight.enemies[0].health, 60);
  assert.equal(fight.hero.health, 100);
  assert.equal(fight.hero.guard, 8);
});

test('passive armor absorbs small blows before guard', () => {
  const fight = step(encounter([]), { incoming: 1 });
  assert.equal(fight.hero.guard, 8);
  assert.equal(fight.hero.health, 100);
});

test('unblocked damage reduces health and breaks a streak', () => {
  const fight = run(encounter([{}]), [swing, {}, { incoming: 14 }]);
  assert.equal(fight.hero.health, 96);
  assert.equal(fight.chain, 0);
});

test('a checkpoint during windup preserves a pending impact', () => {
  const fight = resume(save(step(encounter([{}]), swing)));
  run(fight, [{}, {}]);
  assert.equal(fight.enemies[0].health, 48);
});
