import { evaluate } from './evaluate.mjs';
import {
  address,
  compare,
  dependencies,
  name,
  parse,
  point,
  rectangle,
  translate,
} from './syntax.mjs';

function compile(raw) {
  const trees = new Map();
  const parents = new Map();
  for (const [key, source] of raw) {
    try {
      trees.set(key, parse(source));
    } catch {
      trees.set(key, { kind: 'literal', value: '#PARSE!' });
    }
    for (const target of dependencies(source)) {
      if (!parents.has(target)) parents.set(target, new Set());
      parents.get(target).add(key);
    }
  }
  return { raw, trees, parents };
}
function value(graph, key, active = new Set()) {
  if (active.has(key)) return '#CYCLE!';
  if (!graph.trees.has(key)) return null;
  active.add(key);
  try {
    return evaluate(graph.trees.get(key), (target) =>
      value(graph, target, active),
    );
  } finally {
    active.delete(key);
  }
}

function reverse(graph, key) {
  const seen = new Set([key]);
  const pending = [key];
  while (pending.length) {
    const next = pending.pop();
    for (const parent of graph.parents.get(next) ?? []) {
      if (seen.has(parent)) continue;
      pending.push(parent);
      seen.add(parent);
    }
  }
  seen.delete(key);
  return [...seen].sort(compare);
}

function apply(raw, entries) {
  const next = new Map(raw);
  for (const [key, source] of entries) {
    const cell = address(key);
    if (source === null) next.delete(cell);
    else next.set(cell, source);
  }
  return next;
}
function same(a, b) {
  if (a.size !== b.size) return false;
  for (const [key, raw] of a)
    if (!b.has(key) || b.get(key) !== raw) return false;
  return true;
}
function diff(before, after) {
  const targets = new Set([...before.raw.keys(), ...after.raw.keys()]);
  const changes = [];
  for (const key of targets) {
    if (value(before, key) !== value(after, key)) changes.push(key);
  }
  return changes.sort(compare);
}

export function createSheet(initial = {}) {
  let current = compile(apply(new Map(), Object.entries(initial)));
  const history = [];
  const future = [];

  function move(next) {
    const changes = diff(current, next);
    current = next;
    return changes;
  }
  function set(entries) {
    const updated = apply(current.raw, entries);
    if (same(current.raw, updated)) return [];
    const next = compile(updated);
    history.push(current);
    future.length = 0;
    return move(next);
  }
  function copy(start, end, destination) {
    const cells = rectangle(address(start), address(end));
    const [x, y] = point(address(destination));
    const [left, top] = point(cells[0]);
    const dx = x - left;
    const dy = y - top;
    const entries = [];
    for (const source of cells) {
      const [a, b] = point(source);
      const key = name(a + dx, b + dy);
      const raw = current.raw.get(source) ?? null;
      entries.push([key, translate(raw, dx, dy)]);
    }
    return set(entries);
  }
  function rewind(from, to) {
    if (!from.length) return [];
    to.push(current);
    return move(from.pop());
  }
  return {
    get: (key) => value(current, address(key)),
    raw: (key) => current.raw.get(address(key)) ?? null,
    dump: () => Object.fromEntries(current.raw),
    dependents: (key) => reverse(current, address(key)),
    set,
    copy,
    undo: () => rewind(history, future),
    redo: () => rewind(future, history),
  };
}
