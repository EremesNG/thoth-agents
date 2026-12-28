import { allocate, departure, quote, refund } from './fares.mjs';

const terminal = new Set(['expired', 'cancelled', 'travelled']);

function release(order, status) {
  order.status = status;
  order.expires = null;
  order.seats = [];
}

function snapshot(order) {
  return {
    key: order.key,
    status: order.status,
    departure: order.departure,
    seats: [...order.seats],
    expires: order.expires,
    total: order.fare.total,
  };
}

function acceptedEvents(events, at) {
  const valid = events.filter(
    (event) =>
      typeof event?.id === 'string' &&
      event.id.length > 0 &&
      Number.isInteger(event.time) &&
      event.time >= 0 &&
      event.time <= at,
  );
  valid.sort((a, b) => a.time - b.time);
  const seen = new Set();
  return valid.filter((event) => {
    if (seen.has(event.id)) return false;
    seen.add(event.id);
    return true;
  });
}

function inventory(config) {
  const orders = new Map();
  const closed = new Set();
  const ledger = [];
  const rejected = [];

  function open(id, now) {
    const trip = departure(config, id);
    if (!trip || trip.time <= now || closed.has(id)) return null;
    return trip;
  }
  function available(trip, party) {
    const seats = [];
    for (const order of orders.values()) {
      if (order.departure === trip.id) seats.push(...order.seats);
    }
    return allocate(trip, party, seats);
  }
  function promote(now) {
    for (const order of orders.values()) {
      if (order.status !== 'waiting') continue;
      const trip = open(order.departure, now);
      if (!trip) continue;
      const seats = available(trip, order.party);
      if (!seats) continue;
      order.status = 'held';
      order.seats = seats;
      order.expires = Math.min(now + config.holdMinutes, trip.time);
    }
  }
  function sweep(now) {
    for (const order of orders.values()) {
      if (terminal.has(order.status)) continue;
      if (order.status === 'held' && order.expires <= now) {
        release(order, 'expired');
        continue;
      }
      const trip = departure(config, order.departure);
      if (trip.time <= now) {
        const status = order.status === 'confirmed' ? 'travelled' : 'expired';
        release(order, status);
      }
    }
    promote(now);
  }
  function request(event) {
    const { departure: id, party, coupon, time } = event;
    const trip = open(id, time);
    if (!trip) return false;
    const fare = quote(config, id, party, coupon);
    if (!fare || !allocate(trip, party, [])) return false;
    const seats = available(trip, party);
    const order = {
      key: event.id,
      departure: id,
      party,
      coupon,
      fare,
      status: seats ? 'held' : 'waiting',
      seats: seats ?? [],
      expires: seats ? Math.min(time + config.holdMinutes, trip.time) : null,
    };
    orders.set(order.key, order);
    return true;
  }
  function pay(event, order) {
    if (order?.status !== 'held') return false;
    if (event.amount !== order.fare.total) return false;
    order.status = 'confirmed';
    order.expires = null;
    ledger.push([event.id, order.key, event.amount]);
    return true;
  }
  function voidBooking(order, event, involuntary) {
    if (order.status === 'confirmed') {
      const trip = departure(config, order.departure);
      const amount = involuntary
        ? order.fare.total
        : refund(order.fare, trip.time - event.time);
      if (amount > 0) ledger.push([event.id, order.key, -amount]);
    }
    release(order, 'cancelled');
  }
  function cancel(event, order) {
    if (!order || terminal.has(order.status)) return false;
    if (!open(order.departure, event.time)) return false;
    voidBooking(order, event, false);
    promote(event.time);
    return true;
  }
  function close(event) {
    const trip = open(event.departure, event.time);
    if (!trip) return false;
    closed.add(trip.id);
    for (const order of orders.values()) {
      if (order.departure !== trip.id || terminal.has(order.status)) continue;
      voidBooking(order, event, true);
    }
    return true;
  }
  function move(event, order) {
    if (order?.status !== 'held') return false;
    if (event.departure === order.departure) return false;
    const trip = open(event.departure, event.time);
    if (!trip) return false;
    const fare = quote(config, trip.id, order.party, order.coupon);
    if (!fare) return false;
    const seats = available(trip, order.party);
    if (!seats) return false;
    order.seats = seats;
    order.departure = trip.id;
    order.fare = fare;
    order.expires = Math.min(trip.time, order.expires);
    promote(event.time);
    return true;
  }
  function dispatch(event) {
    const order = orders.get(event.key);
    switch (event.type) {
      case 'request':
        return request(event);
      case 'pay':
        return pay(event, order);
      case 'cancel':
        return cancel(event, order);
      case 'move':
        return move(event, order);
      case 'close':
        return close(event);
      default:
        return false;
    }
  }
  function accept(event) {
    sweep(event.time);
    if (!dispatch(event)) rejected.push(event.id);
  }
  function finish(at) {
    sweep(at);
    return {
      bookings: [...orders.values()].map(snapshot),
      rejected,
      closed: [...closed],
      ledger,
    };
  }
  return { accept, finish };
}

export function replay(config, events, at) {
  const state = inventory(config);
  for (const event of acceptedEvents(events, at)) {
    state.accept(event);
  }
  return state.finish(at);
}
