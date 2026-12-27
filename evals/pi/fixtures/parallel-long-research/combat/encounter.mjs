import { absorb, collide } from './impact.mjs';
import { begin, collect, expire, roll } from './timeline.mjs';

function opponent(spec, index) {
  const { id = `mob-${index}`, health = 60, position = 1, armor = 0 } = spec;
  return { id, health, position, armor, stunnedUntil: 0 };
}

export function encounter(foes, equipment = {}) {
  const enemies = foes.map(opponent);
  if (new Set(enemies.map((enemy) => enemy.id)).size !== enemies.length) {
    throw new Error('Duplicate enemy id');
  }
  return {
    tick: 0,
    serial: 0,
    chain: 0,
    comboUntil: 0,
    hero: {
      health: 100,
      position: 0,
      facing: 1,
      guard: equipment.guard ?? 8,
      armor: equipment.armor ?? 2,
      stamina: 12,
      evadeUntil: 0,
      rollReady: 0,
    },
    enemies,
    pending: [],
    action: null,
    log: [],
  };
}

function control(state, frame) {
  const { hero, tick } = state;
  if (tick < hero.evadeUntil) return;
  if (frame.command === 'roll') {
    roll(state);
    return;
  }
  if (state.action) return;
  if (frame.move) {
    hero.facing = Math.sign(frame.move);
    hero.position += hero.facing;
  }
  if (frame.command) begin(state, frame.command);
  else hero.stamina = Math.min(hero.stamina + 1, 12);
}

function moveEnemies(state, movement = {}) {
  for (const enemy of state.enemies) {
    if (enemy.health <= 0 || enemy.stunnedUntil > state.tick) continue;
    const delta = movement[enemy.id];
    if (Number.isFinite(delta)) enemy.position += delta;
  }
}

export function step(state, frame = {}) {
  if (state.hero.health <= 0) return state;
  expire(state);
  control(state, frame);
  moveEnemies(state, frame.enemies);
  for (const event of collect(state)) {
    collide(state, event);
  }
  if (frame.incoming > 0) absorb(state, frame.incoming);
  state.tick += 1;
  return state;
}

export function run(state, frames) {
  for (const frame of frames) step(state, frame);
  return state;
}
