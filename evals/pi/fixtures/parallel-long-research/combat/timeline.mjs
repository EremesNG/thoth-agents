const attacks = new Map([
  [
    'sweep',
    { windup: 2, active: 2, recovery: 2, cost: 3, damage: 12, reach: 3 },
  ],
  ['jab', { windup: 1, active: 1, recovery: 1, cost: 1, damage: 6, reach: 2 }],
]);

export function expire(state) {
  if (state.action && state.tick >= state.action.until) {
    state.action = null;
  }
  if (state.tick >= state.comboUntil) {
    state.chain = 0;
  }
}

export function begin(state, kind) {
  const profile = attacks.get(kind);
  if (!profile || state.hero.stamina < profile.cost) return;

  const impact = state.tick + profile.windup;
  const action = {
    kind,
    id: ++state.serial,
    chain: state.chain,
    profile,
    hit: new Set(),
    facing: state.hero.facing,
    origin: state.hero.position,
    impact,
    until: impact + profile.active + profile.recovery,
  };
  state.hero.stamina -= profile.cost;
  state.action = action;
  for (let offset = 0; offset < profile.active; offset++) {
    state.pending.push({
      at: impact + offset,
      kind,
      actionId: action.id,
      sample: offset,
    });
  }
  state.log.push({ type: 'attack', tick: state.tick, id: action.id, kind });
}

export function roll(state) {
  const { hero, tick } = state;
  if (hero.rollReady > tick || hero.stamina < 2) return;
  if (state.action && tick >= state.action.impact) return;

  hero.stamina -= 2;
  hero.evadeUntil = tick + 1;
  hero.rollReady = tick + 5;
  state.action = null;
  state.log.push({ type: 'roll', tick });
}

export function collect(state) {
  const due = [];
  const future = [];
  for (const event of state.pending) {
    if (event.at > state.tick) {
      future.push(event);
      continue;
    }
    if (event.at !== state.tick || !state.action) continue;
    if (state.action.kind === event.kind) due.push(event);
  }
  state.pending = future;
  return due;
}
