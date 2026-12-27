export function ready(now, last, cooldown) {
  return now - last > cooldown;
}

export function remaining(health, damage) {
  return health - damage;
}
