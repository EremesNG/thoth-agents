import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { checkWorkspace } from './result-checks';

// Reference implementations exist only in the grader's disposable copy.
const reference = {
  ranges: `
export function normalize(ranges, limit) {
  const sorted = [];
  for (const pair of ranges) {
    if (
      !Array.isArray(pair) ||
      pair.length !== 2 ||
      !pair.every(Number.isInteger)
    )
      continue;
    const start = Math.max(0, pair[0]);
    const end = Math.min(limit, pair[1]);
    if (start < end) sorted.push([start, end]);
  }
  sorted.sort((a, b) => a[0] - b[0]);
  const result = [];
  for (const [start, end] of sorted) {
    const last = result.at(-1);
    if (!last || start > last[1]) result.push([start, end]);
    else last[1] = Math.max(last[1], end);
  }
  return result;
}

export function gaps(ranges, limit) {
  let cursor = 0;
  const result = [];
  for (const [start, end] of normalize(ranges, limit)) {
    if (cursor < start) result.push([cursor, start]);
    cursor = end;
  }
  if (cursor < limit) result.push([cursor, limit]);
  return result;
}

export function intersect(left, right, limit) {
  const a = normalize(left, limit);
  const b = normalize(right, limit);
  let i = 0;
  let j = 0;
  const common = [];
  while (i < a.length && j < b.length) {
    const start = Math.max(a[i][0], b[j][0]);
    const end = Math.min(a[i][1], b[j][1]);
    if (start < end) common.push([start, end]);
    if (a[i][1] < b[j][1]) i++;
    else j++;
  }
  return common;
}

function valid(request) {
  if (typeof request?.id !== 'string' || !request.id.length) return false;
  const { duration, step, before, after, priority, windows } = request;
  return (
    [duration, step].every((n) => Number.isInteger(n) && n > 0) &&
    [before, after].every((n) => Number.isInteger(n) && n >= 0) &&
    Number.isInteger(priority) &&
    Array.isArray(windows)
  );
}

export function optionsFor(request, open, busy, limit) {
  if (!valid(request)) return [];
  const { step, duration, before, after } = request;
  const slots = intersect(open, gaps(busy, limit), limit);
  const windows = normalize(request.windows, limit);
  const choices = [];
  for (const [start, end] of slots) {
    for (const [earliest, latest] of windows) {
      const min = Math.max(earliest, start + before);
      const max = Math.min(latest, end - after) - duration;
      const first = Math.ceil(min / step) * step;
      const last = Math.floor(max / step) * step;
      if (first <= last) choices.push([first, last]);
    }
  }
  return choices;
}

export function schedule(requests, open, busy, limit) {
  const unique = new Map();
  for (const request of requests) {
    if (valid(request) && !unique.has(request.id))
      unique.set(request.id, request);
  }
  const queue = [...unique.values()].sort((a, b) => b.priority - a.priority);
  const booked = [];
  const waiting = [];
  let taken = normalize(busy, limit);
  for (const request of queue) {
    const choices = optionsFor(request, open, taken, limit);
    if (!choices.length) {
      waiting.push(request.id);
      continue;
    }
    const start = request.late === true ? choices.at(-1)[1] : choices[0][0];
    const end = start + request.duration;
    booked.push({ id: request.id, start, end });
    taken = normalize(
      [...taken, [start - request.before, end + request.after]],
      limit,
    );
  }
  const free = intersect(open, gaps(taken, limit), limit);
  return { booked, waiting, free };
}
`,
  scores: `
function name(text) {
  return typeof text === 'string' ? text.trim().toLowerCase() : '';
}

export function replay(events) {
  const attempts = new Map();
  for (const event of events) {
    const id = event?.id;
    if (typeof id !== 'string' || !id) continue;
    const prior = attempts.get(id);
    if (event.type === 'submit') {
      if (prior) continue;
      const player = name(event.player);
      const team = name(event.team);
      if (!player || !team || !Number.isFinite(event.points)) continue;
      if (!Number.isInteger(event.round) || event.round < 1) continue;
      attempts.set(id, {
        id,
        player,
        team,
        round: event.round,
        points: event.points,
        active: true,
      });
    } else if (
      prior &&
      event.type === 'adjust' &&
      Number.isFinite(event.delta)
    ) {
      prior.points += event.delta;
    } else if (prior && (event.type === 'void' || event.type === 'restore')) {
      prior.active = event.type === 'restore';
    }
  }
  return [...attempts.values()]
    .filter((row) => row.active)
    .map(({ active, ...row }) => row);
}

export function scorecards(events, drop) {
  const players = new Map();
  for (const row of replay(events)) {
    if (!players.has(row.player))
      players.set(row.player, { team: row.team, best: new Map() });
    const card = players.get(row.player);
    if (card.team !== row.team) continue;
    const previous = card.best.get(row.round);
    if (!previous || row.points > previous.points)
      card.best.set(row.round, row);
  }
  const result = [];
  for (const [player, { team, best }] of players) {
    const sorted = [...best.values()].sort(
      (a, b) => b.points - a.points || a.round - b.round,
    );
    const kept = sorted.slice(0, Math.max(1, sorted.length - drop));
    const score = kept.reduce((sum, row) => sum + row.points, 0);
    const wins = kept.filter((row) => row.points > 0).length;
    const ids = kept.sort((a, b) => a.round - b.round).map((row) => row.id);
    result.push({ player, team, score, wins, ids });
  }
  return result.sort((a, b) => compare(a.player, b.player));
}

function compare(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function rank(rows, key, take) {
  const ordered = rows.sort(
    (a, b) => b.score - a.score || b.wins - a.wins || compare(a[key], b[key]),
  );
  let rank = 0;
  const result = [];
  for (const [index, row] of ordered.entries()) {
    const prior = ordered[index - 1];
    if (!prior || prior.score !== row.score || prior.wins !== row.wins)
      rank = index + 1;
    if (rank > take) break;
    result.push({ ...row, rank });
  }
  return result;
}

export function leaderboard(events, drop, take) {
  return rank(scorecards(events, drop), 'player', take);
}

export function teams(events, drop, roster, take) {
  const grouped = new Map();
  for (const card of leaderboard(events, drop, Infinity)) {
    if (!grouped.has(card.team)) {
      grouped.set(card.team, {
        team: card.team,
        score: 0,
        wins: 0,
        members: [],
      });
    }
    const row = grouped.get(card.team);
    if (row.members.length === roster) continue;
    row.score += card.score;
    row.wins += card.wins;
    row.members.push(card.player);
  }
  return rank([...grouped.values()], 'team', take);
}

export function movements(before, after, drop) {
  const oldBoard = leaderboard(before, drop, Infinity);
  const newBoard = leaderboard(after, drop, Infinity);
  const oldRanks = new Map(oldBoard.map((row) => [row.player, row.rank]));
  const result = [];
  for (const { player, rank } of newBoard) {
    const oldRank = oldRanks.get(player);
    oldRanks.delete(player);
    if (oldRank !== rank)
      result.push({ player, from: oldRank ?? null, to: rank });
  }
  for (const [player, from] of oldRanks)
    result.push({ player, from, to: null });
  return result;
}
`,
  stock: `
function validId(id) {
  return typeof id === 'string' && id.length > 0;
}

function valid(event) {
  if (!validId(event?.id) || !Number.isInteger(event.day) || event.day < 0)
    return false;
  if (event.type === 'release' || event.type === 'ship')
    return validId(event.hold);
  if (!validId(event.sku) || !Number.isInteger(event.qty) || event.qty <= 0)
    return false;
  if (event.type === 'receive')
    return Number.isInteger(event.expires) && event.expires > event.day;
  return event.type === 'reserve' || event.type === 'sell';
}

function compare(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function allocate(lots, sku, qty) {
  const parts = [];
  for (const lot of lots) {
    if (lot.sku !== sku || !lot.free) continue;
    const amount = Math.min(qty, lot.free);
    parts.push([lot, amount]);
    qty -= amount;
    if (!qty) return parts;
  }
  return null;
}

export function reconcile(events, day) {
  const lots = [];
  const holds = new Map();
  const seen = new Set();
  const rejected = [];
  const expired = [];
  const waste = new Map();
  function expire(now) {
    for (const [id, parts] of holds) {
      if (parts.every(([lot]) => lot.expires > now)) continue;
      for (const [lot, amount] of parts) lot.free += amount;
      holds.delete(id);
      expired.push(id);
    }
    while (lots.length && lots[0].expires <= now) {
      const lot = lots.shift();
      if (lot.free) waste.set(lot.sku, (waste.get(lot.sku) ?? 0) + lot.free);
    }
  }
  const queue = events
    .filter((event) => valid(event) && event.day <= day)
    .sort((a, b) => a.day - b.day);
  for (const event of queue) {
    const { id, type, sku, qty, hold } = event;
    if (seen.has(id)) continue;
    seen.add(id);
    expire(event.day);
    if (type === 'receive') {
      lots.push({ id, sku, expires: event.expires, free: qty });
      lots.sort((a, b) => a.expires - b.expires || compare(a.id, b.id));
      continue;
    }
    if (type === 'release' || type === 'ship') {
      const parts = holds.get(hold);
      if (!parts) rejected.push(id);
      else {
        if (type === 'release')
          for (const [lot, amount] of parts) lot.free += amount;
        holds.delete(hold);
      }
      continue;
    }
    const parts = allocate(lots, sku, qty);
    if (!parts) {
      rejected.push(id);
      continue;
    }
    for (const [lot, amount] of parts) lot.free -= amount;
    if (type === 'reserve') holds.set(id, parts);
  }
  expire(day);
  return {
    lots: lots.map((lot) => [lot.id, lot.sku, lot.expires, lot.free]),
    holds: [...holds].map(([id, parts]) => [
      id,
      parts.map(([lot, n]) => [lot.id, n]),
    ]),
    rejected,
    expired,
    waste: [...waste].sort((a, b) => compare(a[0], b[0])),
  };
}

export function balances(events, day) {
  const { lots, holds } = reconcile(events, day);
  const bySku = new Map();
  const skuFor = new Map();
  for (const [id, sku, , free] of lots) {
    skuFor.set(id, sku);
    if (!bySku.has(sku)) bySku.set(sku, [sku, 0, 0]);
    bySku.get(sku)[1] += free;
  }
  for (const [, parts] of holds) {
    for (const [id, n] of parts) bySku.get(skuFor.get(id))[2] += n;
  }
  return [...bySku.values()]
    .filter(([, free, held]) => free || held)
    .sort((a, b) => compare(a[0], b[0]));
}

export function reorder(events, day, targets) {
  const free = new Map(balances(events, day).map(([sku, n]) => [sku, n]));
  const result = [];
  for (const [sku, target, pack] of targets) {
    const needed = target - (free.get(sku) ?? 0);
    if (needed > 0) result.push([sku, Math.ceil(needed / pack) * pack]);
  }
  return result;
}
`,
};

it('module stubs fail public and hidden checks; independent reference solutions pass both', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'units-'));
  try {
    fs.cpSync(
      new URL('./fixtures/parallel-independent-units/', import.meta.url),
      cwd,
      { recursive: true },
    );
    const visible = (name: string) =>
      execFileSync(process.execPath, ['--test', `${name}/index.test.mjs`], {
        cwd,
        timeout: 5000,
        stdio: 'pipe',
      });
    expect(checkWorkspace('parallel-independent-units', cwd)).toEqual({
      passed: 0,
      total: 12,
    });
    for (const [name, source] of Object.entries(reference)) {
      expect(() => visible(name)).toThrow();
      fs.writeFileSync(path.join(cwd, name, 'index.mjs'), source);
      visible(name);
    }
    expect(checkWorkspace('parallel-independent-units', cwd)).toEqual({
      passed: 12,
      total: 12,
    });
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}, 60000);
