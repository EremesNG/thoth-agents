function damageFor(action, chain) {
  const multiplier = 1 + 0.25 * Math.min(chain, 4);
  return Math.floor(action.profile.damage * multiplier);
}

function inArc(action, enemy) {
  const offset = (enemy.position - action.origin) * action.facing;
  return offset >= 0 && offset <= action.profile.reach;
}

function applyContact(state, action, enemy, sample) {
  const raw = damageFor(action, state.chain);
  const loss = Math.min(enemy.health, Math.max(0, raw - enemy.armor));
  if (!loss) return;
  const first = action.hit.size === 0;
  action.hit.add(enemy.id);
  if (first) {
    state.chain = Math.min(4, state.chain + 1);
    state.comboUntil = state.tick + 8;
  }
  enemy.health -= loss;
  enemy.stunnedUntil = state.tick + 1;
  state.log.push({
    tick: state.tick,
    type: 'hit',
    attack: action.id,
    target: enemy.id,
    sample,
    loss,
  });
}

export function collide(state, event) {
  const action = state.action;
  if (!action) return;
  for (const enemy of state.enemies) {
    if (enemy.health <= 0 || action.hit.has(enemy.id)) continue;
    if (inArc(action, enemy)) {
      applyContact(state, action, enemy, event.sample);
    }
  }
}

export function absorb(state, incoming) {
  const { hero, tick } = state;
  if (hero.evadeUntil > tick) {
    state.log.push({ type: 'evade', tick });
    return;
  }
  const exposed = Math.max(0, incoming - hero.armor);
  const charge = Math.min(hero.guard, incoming);
  hero.guard -= charge;
  const loss = Math.min(hero.health, Math.max(0, exposed - charge));
  hero.health -= loss;
  if (loss > 0) {
    state.chain = 0;
    state.comboUntil = tick;
  }
  state.log.push({ type: 'defend', tick, charge, loss });
}
