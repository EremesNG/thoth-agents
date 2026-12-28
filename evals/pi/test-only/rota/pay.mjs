import { alphabetical, dayLength, expand, paidIntervals } from './duty.mjs';

function classify(start) {
  const day = Math.floor(start / dayLength);
  const offset = start % dayLength;
  const weekDay = day % 7;
  const weekend = weekDay === 5 || weekDay === 6;
  const morning = 6 * 60;
  const evening = 22 * 60;
  const night = offset < morning || offset >= evening;
  let boundary;
  if (offset < morning) {
    boundary = morning;
  } else if (offset < evening) {
    boundary = evening;
  } else {
    boundary = dayLength;
  }
  return { night, weekend, boundary: day * dayLength + boundary };
}

function segments(plan, picks) {
  const shifts = new Map();
  for (const shift of plan.shifts) {
    shifts.set(shift.id, paidIntervals(shift));
  }
  const byPerson = new Map();
  for (const slot of expand(plan)) {
    const id = picks[slot.key];
    if (!id) continue;
    const rows = byPerson.get(id) ?? [];
    rows.push(...shifts.get(slot.shift));
    byPerson.set(id, rows);
  }
  return byPerson;
}
function blank(id) {
  return {
    id,
    minutes: 0,
    regular: 0,
    overtime: 0,
    night: 0,
    weekend: 0,
    pay: 0,
  };
}
function payPerson(person, intervals) {
  const summary = blank(person.id);
  let centsTimes100 = 0;
  for (const [start, end] of intervals) {
    let cursor = start;
    while (cursor < end) {
      const { night, weekend, boundary } = classify(cursor);
      const balance = (person.regular ?? Infinity) - summary.minutes;
      const overtime = balance <= 0;
      const cut = overtime ? Infinity : cursor + balance;
      const next = Math.min(end, boundary, cut);
      const minutes = next - cursor;
      summary.minutes += minutes;
      let multiplier = 100;
      if (overtime) {
        summary.overtime += minutes;
        multiplier += 50;
      } else {
        summary.regular += minutes;
      }
      if (weekend) {
        summary.weekend += minutes;
        multiplier += 20;
      }
      if (night) {
        summary.night += minutes;
        multiplier += 25;
      }
      centsTimes100 += minutes * person.rate * multiplier;
      cursor = next;
    }
  }
  summary.pay = Math.round(centsTimes100 / 100);
  return summary;
}

export function payroll(plan, picks) {
  const byPerson = segments(plan, picks);
  return plan.people
    .map((person) => payPerson(person, byPerson.get(person.id) ?? []))
    .sort((a, b) => alphabetical(a.id, b.id));
}
