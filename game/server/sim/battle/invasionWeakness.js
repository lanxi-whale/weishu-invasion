export const WEAKNESS_SECONDS = 4;
export const WEAKNESS_LIMIT = 8;
export const WEAKNESS_KEY = 'invasion-v2:mark:weakness';

const applies = unit => unit?.kind === 'op' && unit.alive && unit.deployed && !unit.hidden && unit.hp > 0;
const active = (buff, time) => buff.key === WEAKNESS_KEY && buff.data.expiresAt > time + 1e-8;

export function weaknessStacks(unit, time) {
  if (!applies(unit)) return 0;
  let count = 0;
  for (const buff of unit.buffs) if (active(buff, time)) count++;
  return count;
}

export function findWeakness(unit, time, lane, matches) {
  if (!applies(unit)) return null;
  for (let i = unit.buffs.length - 1; i >= 0; i--) {
    const buff = unit.buffs[i];
    if (active(buff, time) && buff.data.lane === lane && (!matches || matches(buff))) return buff;
  }
  return null;
}

export function applyWeakness(battle, target, source, lane, label, layers) {
  if (!applies(target) || !Number.isSafeInteger(layers) || layers < 1) return 0;
  const previous = weaknessStacks(target, battle.time);
  const count = Math.min(layers, WEAKNESS_LIMIT - previous);
  const expiresAt = battle.time + WEAKNESS_SECONDS;
  for (let i = 0; i < count; i++) {
    const buff = battle.addBuff(target, {
      key: WEAKNESS_KEY, source, refresh: 'independent', maxStacks: WEAKNESS_LIMIT, data: { expiresAt, lane, label },
    });
    // The absolute expiry makes four seconds independent of the tick phase that applied the layer.
    battle.after(WEAKNESS_SECONDS, () => battle.removeBuff(target, buff));
  }
  return previous + count;
}
