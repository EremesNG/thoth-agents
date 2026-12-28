import { alphabetical, expand, problems } from './duty.mjs';
import { payroll } from './pay.mjs';

function reassigned(previous, key, id) {
  return Object.hasOwn(previous, key) && previous[key] !== id;
}

export function changes(plan, picks) {
  const result = [];
  const prior = plan.previous ?? {};
  for (const { key } of expand(plan)) {
    const id = picks[key] ?? null;
    if (reassigned(prior, key, id)) {
      result.push([key, prior[key], id]);
    }
  }
  return result;
}

function preference(person, slot) {
  if (!person) return 0;
  let penalty = 0;
  if (person.prefer?.includes(slot.shift)) penalty--;
  if (person.avoid?.includes(slot.shift)) penalty += 3;
  return penalty;
}

function completedScore(plan, persons, picks, partial) {
  let delta = 0;
  let pay = 0;
  for (const summary of payroll(plan, picks)) {
    const target = persons.get(summary.id).target ?? 0;
    delta += Math.abs(summary.minutes - target);
    pay += summary.pay;
  }
  return [...partial, delta, pay];
}
function compareTuples(a, b) {
  for (let index = 0; index < a.length; index++) {
    if (a[index] !== b[index]) return a[index] - b[index];
  }
  return 0;
}
function precedes(slots, a, b) {
  for (const slot of slots) {
    const left = a[slot.key];
    const right = b[slot.key];
    if (left === right) continue;
    if (left === null) return false;
    if (right === null) return true;
    return alphabetical(left, right) < 0;
  }
  return false;
}

function better(slots, best, picks, score) {
  if (!best) return true;
  const comparison = compareTuples(score, best.score);
  if (comparison) return comparison < 0;
  return precedes(slots, picks, best.picks);
}

// Eliminate choices that are illegal even if this were the only slot.
function options(plan, slot) {
  const pin = plan.pins?.[slot.key];
  const eligible = [];
  for (const person of plan.people) {
    if (pin !== undefined && person.id !== pin) continue;
    if (problems(plan, person, slot, []).length) continue;
    eligible.push(person.id);
  }
  if (pin === undefined) eligible.push(null);
  return eligible;
}

function localScore(slot, id, people, previous) {
  return [
    id === null ? slot.weight : 0,
    reassigned(previous, slot.key, id) ? 1 : 0,
    preference(people.get(id), slot),
  ];
}

function addScores(a, b) {
  return a.map((value, index) => value + b[index]);
}

// Dropping interactions yields a lower bound for any continuation. Unlike
// prefix pruning this works when a later preference earns a negative cost.
function lowerBounds(slots, choices, people, previous) {
  const bounds = new Array(slots.length + 1);
  bounds[slots.length] = [0, 0, 0];
  for (let i = slots.length - 1; i >= 0; i--) {
    const scores = choices[i].map((id) =>
      localScore(slots[i], id, people, previous),
    );
    const bestLocal = scores.sort(compareTuples)[0];
    bounds[i] = addScores(bounds[i + 1], bestLocal);
  }
  return bounds;
}

function cannotImprove(best, bounds, index, partial) {
  if (!best) return false;
  const optimistic = addScores(partial, bounds[index]);
  // Equality can improve targets, pay or the final assignment tie-break.
  return compareTuples(optimistic, best.score) > 0;
}

export function solve(plan) {
  const slots = expand(plan);
  const people = new Map(plan.people.map((p) => [p.id, p]));
  const previous = plan.previous ?? {};
  const assignments = new Map(plan.people.map((p) => [p.id, []]));
  const picks = {};
  const choices = slots.map((slot) => options(plan, slot));
  if (choices.some((available) => available.length === 0)) return null;
  const bounds = lowerBounds(slots, choices, people, previous);
  let best = null;
  function search(index, partial) {
    if (cannotImprove(best, bounds, index, partial)) return;
    if (index === slots.length) {
      const score = completedScore(plan, people, picks, partial);
      if (better(slots, best, picks, score)) {
        best = { picks: { ...picks }, score };
      }
      return;
    }
    const slot = slots[index];
    for (const id of choices[index]) {
      const person = people.get(id);
      const earlier = assignments.get(id);
      if (person && problems(plan, person, slot, earlier).length) continue;
      picks[slot.key] = id;
      if (earlier) earlier.push(slot);
      const increment = localScore(slot, id, people, previous);
      search(index + 1, addScores(partial, increment));
      if (earlier) earlier.pop();
      delete picks[slot.key];
    }
  }
  search(0, [0, 0, 0]);
  return best;
}

function editPin(plan, edit) {
  const exists = expand(plan).some((s) => s.key === edit.key);
  if (!exists) return false;
  if (edit.id === null) {
    delete plan.pins[edit.key];
    return true;
  }
  if (!plan.people.some((person) => person.id === edit.id)) return false;
  plan.pins[edit.key] = edit.id;
  return true;
}
function closeShift(plan, edit) {
  const index = plan.shifts.findIndex((shift) => shift.id === edit.shift);
  if (index < 0) return false;
  for (const slot of expand(plan)) {
    if (slot.shift === edit.shift) delete plan.pins[slot.key];
  }
  plan.shifts.splice(index, 1);
  return true;
}
function apply(plan, edit) {
  const person = plan.people.find((p) => p.id === edit.id);
  switch (edit.type) {
    case 'pin':
      return editPin(plan, edit);
    case 'close':
      return closeShift(plan, edit);
    case 'block':
      if (!person || edit.start >= edit.end) return false;
      person.blocked ??= [];
      person.blocked.push([edit.start, edit.end]);
      return true;
    case 'target':
      if (!person || edit.minutes < 0) return false;
      person.target = edit.minutes;
      return true;
    default:
      return false;
  }
}
export function revise(plan, edits) {
  const working = structuredClone(plan);
  working.pins ??= {};
  for (const [index, edit] of edits.entries()) {
    if (!apply(working, edit)) return { error: index };
  }
  const result = solve(working);
  if (!result) return null;
  return {
    ...result,
    changes: changes(working, result.picks),
    payroll: payroll(working, result.picks),
  };
}
