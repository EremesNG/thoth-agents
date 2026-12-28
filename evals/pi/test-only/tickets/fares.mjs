export function passengerCount(party) {
  return party.adults + party.youths;
}

function valid(party) {
  if (!party) return false;
  const { adults, youths, bays } = party;
  const values = [adults, youths, bays];
  if (!values.every(Number.isInteger)) return false;
  if (values.some((n) => n < 0)) return false;
  if (bays > adults) return false;
  if (youths && adults === 0) return false;
  const size = passengerCount(party);
  return size >= 1 && size <= 6;
}

export function departure(config, id) {
  return config.departures.find((entry) => entry.id === id);
}

function savings(config, code, size, fare) {
  if (code == null) return 0;
  if (!Object.hasOwn(config.coupons ?? {}, code)) return null;
  const coupon = config.coupons[code];
  if (size < coupon.minimum) return null;
  const allowed = Math.floor((fare * coupon.percent) / 100);
  return Math.min(coupon.limit, allowed);
}

export function quote(config, id, party, coupon) {
  const trip = departure(config, id);
  if (!trip || !valid(party)) return null;
  const base = party.adults * trip.adult + party.youths * trip.youth;
  const familySeats = Math.min(2, party.adults, party.youths);
  const family = Math.floor((familySeats * trip.youth) / 2);
  const count = passengerCount(party);
  const discount = savings(config, coupon, count, base - family);
  if (discount === null) return null;
  const fee = count * 75;
  const total = base - family - discount + fee;
  return { base, family, discount, fee, total };
}

function better(candidate, best) {
  if (!best) return true;
  if (candidate.distance !== best.distance)
    return candidate.distance < best.distance;
  if (candidate.row !== best.row) return candidate.row < best.row;
  return candidate.column < best.column;
}

function segment(text, row, column, size, taken) {
  const seats = [];
  let bays = 0;
  for (let offset = 0; offset < size; offset++) {
    const symbol = text[column + offset];
    if (symbol !== 'W' && symbol !== '.') return null;
    const id = [row + 1, column + offset + 1].join(':');
    if (taken.has(id)) return null;
    if (symbol === 'W') bays++;
    seats.push(id);
  }
  return {
    row,
    column,
    bays,
    seats,
    distance: Math.abs(2 * column + size - text.length),
  };
}

export function allocate(trip, party, occupied) {
  if (!valid(party)) return null;
  const used = new Set(occupied);
  const size = passengerCount(party);
  let best = null;
  for (const [row, text] of trip.rows.entries()) {
    for (let column = 0; column + size <= text.length; column++) {
      const choice = segment(text, row, column, size, used);
      if (!choice || choice.bays !== party.bays) continue;
      if (better(choice, best)) best = choice;
    }
  }
  return best?.seats ?? null;
}

export function refund(fare, remaining) {
  const amount = fare.total - fare.fee;
  if (remaining >= 120) return amount;
  if (remaining >= 30) return Math.floor(amount / 2);
  return 0;
}
