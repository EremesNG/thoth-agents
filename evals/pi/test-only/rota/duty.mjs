export const dayLength = 1440;

export function alphabetical(a, b) {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}
export function span(shift) {
  const start = dayLength * shift.day + shift.start;
  const midnight = shift.end <= shift.start ? dayLength : 0;
  const end = dayLength * shift.day + shift.end + midnight;
  return { start, end };
}

export function paidIntervals(shift) {
  const { start, end } = span(shift);
  const cuts = [];
  for (const [a, b] of shift.breaks ?? []) {
    const left = Math.max(start, start + a);
    const right = Math.min(end, start + b);
    if (left < right) cuts.push([left, right]);
  }
  cuts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const intervals = [];
  let cursor = start;
  for (const [left, right] of cuts) {
    if (cursor < left) intervals.push([cursor, left]);
    cursor = Math.max(cursor, right);
  }
  if (cursor < end) intervals.push([cursor, end]);
  return intervals;
}

function seats(shift) {
  const { start, end } = span(shift);
  const paid = paidIntervals(shift).reduce((sum, [a, b]) => sum + b - a, 0);
  const result = [];
  for (const [skill, count] of Object.entries(shift.needs)) {
    for (let seat = 1; seat <= count; seat++) {
      const key = [shift.id, skill, seat].join(':');
      result.push({
        key,
        shift: shift.id,
        site: shift.site,
        skill,
        start,
        end,
        paid,
        weight: shift.weight ?? 1,
      });
    }
  }
  return result;
}
export function expand(plan) {
  return plan.shifts
    .flatMap(seats)
    .sort((a, b) => a.start - b.start || alphabetical(a.key, b.key));
}

function lastDay(slot) {
  return Math.floor((slot.end - 1) / dayLength);
}
function dutyDays(slots) {
  const days = new Set();
  for (const slot of slots) {
    const start = Math.floor(slot.start / dayLength);
    for (let day = start; day <= lastDay(slot); day++) days.add(day);
  }
  return [...days].sort((a, b) => a - b);
}
function longestRun(days) {
  let previous = -2;
  let longest = 0;
  let count = 0;
  for (const day of days) {
    count = day === previous + 1 ? count + 1 : 1;
    previous = day;
    longest = Math.max(longest, count);
  }
  return longest;
}
function travel(plan, from, to) {
  if (from === to) return 0;
  return plan.travel?.[`${from}:${to}`] ?? 0;
}
function overlapping(slot, other) {
  return slot.start < other.end && other.start < slot.end;
}

export function problems(plan, person, slot, earlier) {
  const codes = [];
  const expires = person.skills[slot.skill];
  if (expires === undefined || expires < lastDay(slot)) codes.push('skill');
  if (person.sites && !person.sites.includes(slot.site)) codes.push('site');
  if (person.blocked?.some(([start, end]) => overlapping(slot, { start, end })))
    codes.push('blocked');
  const prior = earlier.at(-1);
  if (earlier.some((old) => overlapping(slot, old))) {
    codes.push('overlap');
  } else if (prior) {
    const gap = slot.start - prior.end;
    const requirement =
      (person.rest ?? 0) + travel(plan, prior.site, slot.site);
    if (gap < requirement) codes.push('rest');
  }
  if (person.limit !== undefined) {
    const sum = earlier.reduce((minutes, job) => minutes + job.paid, slot.paid);
    if (sum > person.limit) codes.push('limit');
  }
  if (person.streak !== undefined) {
    const days = dutyDays([...earlier, slot]);
    if (longestRun(days) > person.streak) codes.push('streak');
  }
  return codes;
}
export function audit(plan, picks) {
  const violations = [];
  const people = new Map(plan.people.map((person) => [person.id, person]));
  const worked = new Map();
  for (const slot of expand(plan)) {
    const { key } = slot;
    const id = picks[key] ?? null;
    const pinned = plan.pins?.[key];
    if (pinned !== undefined && pinned !== id) violations.push([key, 'pin']);
    if (id === null) continue;
    const person = people.get(id);
    if (!person) {
      violations.push([key, 'unknown']);
      continue;
    }
    const earlier = worked.get(id) ?? [];
    for (const issue of problems(plan, person, slot, earlier)) {
      violations.push([key, issue]);
    }
    earlier.push(slot);
    worked.set(id, earlier);
  }
  return violations;
}
export function candidates(plan, picks, key) {
  if (!expand(plan).some((slot) => slot.key === key)) return [];
  const result = [];
  for (const { id } of plan.people) {
    const next = { ...picks, [key]: id };
    if (!audit(plan, next).length) result.push(id);
  }
  return result.sort(alphabetical);
}
