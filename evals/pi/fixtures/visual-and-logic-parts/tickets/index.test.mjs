import assert from 'node:assert/strict';
import test from 'node:test';
import {
  allocate,
  alternatives,
  quote,
  replay,
  report,
  statement,
} from './index.mjs';

const party = { adults: 1, youths: 1, bays: 0 };
const trip = {
  id: 'tram',
  time: 240,
  rows: ['..|W.'],
  adult: 1000,
  youth: 500,
};
const config = {
  holdMinutes: 10,
  departures: [trip],
  coupons: { SAVE: { percent: 20, limit: 400, minimum: 2 } },
};
const order = { id: 'a', type: 'request', time: 1, departure: 'tram', party };
const pay = { id: 'p', type: 'pay', time: 4, key: 'a', amount: 1400 };
test('family savings before coupon', () => {
  assert.deepEqual(quote(config, 'tram', party, 'SAVE'), {
    base: 1500,
    family: 250,
    discount: 250,
    fee: 150,
    total: 1150,
  });
  assert.equal(quote(config, 'tram', party, 'bad'), null);
});
test('an aisle splits runs and bays require a matching party', () => {
  assert.deepEqual(allocate(trip, party, []), ['1:1', '1:2']);
  assert.deepEqual(allocate(trip, { ...party, bays: 1 }, []), ['1:4', '1:5']);
  assert.equal(allocate(trip, party, ['1:1']), null);
});
test('holds turn into purchases; late payment is rejected', () => {
  const result = replay(config, [pay, order], 4);
  assert.equal(result.bookings[0].status, 'confirmed');
  assert.deepEqual(result.ledger, [['p', 'a', 1400]]);
  assert.deepEqual(replay(config, [order, { ...pay, time: 11 }], 11).rejected, [
    'p',
  ]);
});
test('expiration promotes a queued party', () => {
  const result = replay(config, [order, { ...order, id: 'b' }], 11);
  assert.deepEqual(
    result.bookings.map((b) => [b.key, b.status, b.expires]),
    [
      ['a', 'expired', null],
      ['b', 'held', 21],
    ],
  );
});
test('cancellation and per-service reports', () => {
  const events = [order, pay, { type: 'cancel', id: 'x', key: 'a', time: 60 }];
  assert.deepEqual(report(config, events, 60), [
    { id: 'tram', free: 4, held: 0, sold: 0, queued: 0, net: 150 },
  ]);
  assert.deepEqual(statement(config, events, 60, 'a'), {
    status: 'cancelled',
    paid: 1400,
    refunded: 1250,
    balance: 0,
    refundNow: 0,
  });
});
test('alternative trips depend on availability', () => {
  assert.deepEqual(alternatives(config, [order], 3, party), []);
  assert.equal(alternatives(config, [], 3, party)[0].total, 1400);
});
