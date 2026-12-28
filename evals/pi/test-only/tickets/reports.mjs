import { allocate, departure, quote } from './fares.mjs';
import { replay } from './operations.mjs';

function chronological(a, b) {
  if (a.time !== b.time) return a.time - b.time;
  return a.id === b.id ? 0 : a.id < b.id ? -1 : 1;
}

function capacity(trip) {
  let free = 0;
  for (const row of trip.rows) {
    for (const symbol of row) {
      if (symbol === '.' || symbol === 'W') free++;
    }
  }
  return free;
}

function parties(events) {
  const result = new Map();
  const requests = events
    .filter(
      (event) =>
        event?.type === 'request' &&
        Number.isInteger(event.time) &&
        event.time >= 0,
    )
    .sort((a, b) => a.time - b.time);
  for (const event of requests) {
    if (result.has(event.id)) continue;
    if (event.party)
      result.set(event.id, event.party.adults + event.party.youths);
  }
  return result;
}

function tally(order, row, count) {
  switch (order.status) {
    case 'waiting':
      row.queued += count;
      break;
    case 'held':
      row.held += count;
      break;
    case 'confirmed':
    case 'travelled':
      row.sold += count;
      break;
  }
}
export function report(config, events, at) {
  const state = replay(config, events, at);
  const sizes = parties(events);
  const result = [];
  const trips = [...config.departures].sort(chronological);
  for (const trip of trips) {
    const row = { id: trip.id, free: 0, held: 0, sold: 0, queued: 0, net: 0 };
    const keys = new Set();
    for (const order of state.bookings) {
      if (order.departure !== trip.id) continue;
      keys.add(order.key);
      tally(order, row, sizes.get(order.key));
    }
    for (const [, key, amount] of state.ledger) {
      if (keys.has(key)) row.net += amount;
    }
    if (at < trip.time && !state.closed.includes(trip.id)) {
      row.free = capacity(trip) - row.sold - row.held;
    }
    result.push(row);
  }
  return result;
}

export function alternatives(config, events, at, party, coupon) {
  const state = replay(config, events, at);
  const result = [];
  for (const trip of config.departures) {
    if (at >= trip.time || state.closed.includes(trip.id)) continue;
    const fare = quote(config, trip.id, party, coupon);
    if (!fare) continue;
    const taken = state.bookings
      .filter((order) => order.departure === trip.id)
      .flatMap((order) => order.seats);
    const seats = allocate(trip, party, taken);
    if (!seats) continue;
    result.push({ id: trip.id, time: trip.time, seats, total: fare.total });
  }
  return result.sort((a, b) => a.total - b.total || chronological(a, b));
}

export function statement(config, events, at, key) {
  const state = replay(config, events, at);
  const order = state.bookings.find((entry) => entry.key === key);
  if (!order) return null;
  let paid = 0;
  let refunded = 0;
  for (const [, id, amount] of state.ledger) {
    if (id !== key) continue;
    if (amount < 0) refunded -= amount;
    else paid += amount;
  }
  const balance = order.status === 'held' ? order.total : 0;
  let refundNow = 0;
  if (order.status === 'confirmed') {
    const fee = parties(events).get(key) * 75;
    const fare = order.total - fee;
    const remaining = departure(config, order.departure).time - at;
    if (remaining >= 120) refundNow = fare;
    else if (remaining >= 30) refundNow = Math.floor(fare / 2);
  }
  return { status: order.status, paid, refunded, balance, refundNow };
}
