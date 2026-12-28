import { expand } from './duty.mjs';
import { solve } from './planner.mjs';

function* combinations(items, count, offset = 0, chosen = []) {
  if (!count) {
    yield [...chosen];
    return;
  }
  const last = items.length - count;
  for (let i = offset; i <= last; i++) {
    chosen.push(items[i]);
    yield* combinations(items, count - 1, i + 1, chosen);
    chosen.pop();
  }
}

function scoreOrder(a, b) {
  for (let index = 0; index < a.score.length; index++) {
    const difference = a.score[index] - b.score[index];
    if (difference) return difference;
  }
  return 0;
}

function attempt(plan, remove) {
  const pins = { ...plan.pins };
  for (const key of remove) delete pins[key];
  const result = solve({ ...plan, pins });
  if (!result) return null;
  return { remove, ...result };
}

export function rescue(plan) {
  const pinned = [];
  for (const { key } of expand(plan)) {
    if (plan.pins?.[key] !== undefined) pinned.push(key);
  }
  for (let count = 0; count <= pinned.length; count++) {
    const options = [];
    for (const remove of combinations(pinned, count)) {
      const option = attempt(plan, remove);
      if (option) options.push(option);
    }
    if (options.length) {
      // Combination generation follows slot order. Stable sort keeps equal
      // cost alternatives in the canonical order of their index vectors.
      options.sort(scoreOrder);
      return { count, options };
    }
  }
  throw new Error('Unpinned all-vacant plan unexpectedly infeasible');
}
