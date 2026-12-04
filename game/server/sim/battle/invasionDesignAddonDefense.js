const SPECIAL = 'mon_v2_addon_special';
const REFLECTION = 'mon_v2_addon_reflection';
const SPECIAL_SHIELD = 'invasion-v2:shield:特异';
const CONTROLS = new Set(['stun', 'freeze', 'bind']);
const INDIRECT_TAGS = new Set(['dot', 'periodic', 'parasite', 'invasionDesignEmber', 'invasionDesignExtra']);

export function installInvasionAddonDefense(api) {
  const { battle } = api;
  const controlProtection = new WeakMap();
  const reflectionHits = new WeakMap();

  battle.on('invasionControlEnded', ({ target, status }) => {
    if (CONTROLS.has(status) && api.onField(target)) api.emit('addonControlEnded', { enemy: target });
  });
  api.onBond(SPECIAL, {
    addonControlEnded({ enemy }, tier) {
      if (!api.take(enemy, SPECIAL, { limit: 1 })) return;
      const allies = api.allies(enemy, { radius: api.value(enemy, SPECIAL, 'radius', 2), offspring: true });
      const weakest = allies.reduce((lowest, unit) => !lowest || unit.hpRatio < lowest.hpRatio ? unit : lowest, null);
      const target = weakest ?? enemy;
      const pct = api.value(enemy, SPECIAL, 'shieldPct', tier === 1 ? 8 : 12);
      const shield = api.shield(enemy, target, '特异', target.s.maxHp * pct / 100,
        api.value(enemy, SPECIAL, 'shieldSeconds', 4));
      const reduction = api.value(enemy, SPECIAL, 'controlReductionPct', tier === 3 ? 30 : 0);
      if (shield && reduction > 0) controlProtection.set(shield, reduction);
    },
  });
  battle.on('invasionControlApplying', event => {
    if (!CONTROLS.has(event.status)) return;
    const shield = event.target.findBuff(SPECIAL_SHIELD);
    const pct = controlProtection.get(shield);
    if (!(shield?.shield > 0 && pct > 0)) return;
    controlProtection.delete(shield);
    event.duration *= 1 - pct / 100;
  });

  function giveReflectionShield({ enemy, dmg }, tier) {
    // Partial absorption emits both hurt and shieldAbsorb for the same damage instance.
    if (reflectionHits.get(dmg) !== enemy) return;
    reflectionHits.delete(dmg);
    if (!api.take(enemy, REFLECTION, { cooldown: api.value(enemy, REFLECTION, 'cooldown', 8) })) return;
    const [nearest] = api.allies(enemy, { radius: api.value(enemy, REFLECTION, 'radius', 2),
      filter: unit => api.tier(unit, REFLECTION) > 0 });
    const target = nearest ?? enemy;
    const pct = api.value(enemy, REFLECTION, 'shieldPct', tier === 2 ? 10 : 6);
    const reduction = api.value(enemy, REFLECTION, 'resReduction', tier === 2 ? 8 : 0);
    api.shield(enemy, target, '折射', target.s.maxHp * pct / 100, api.value(enemy, REFLECTION, 'shieldSeconds', 4), {
      shieldType: 'arts',
      onBreak({ source: breaker }) {
        if (reduction > 0 && breaker?.kind === 'op') {
          api.buff(enemy, breaker, '折射', api.value(enemy, REFLECTION, 'resSeconds', 3), { resFlat: -reduction });
        }
      },
    });
  }

  api.onBond(REFLECTION, {
    damageApplying({ enemy, source, dmg, amount }) {
      reflectionHits.delete(dmg);
      if (amount > 0 && source?.kind === 'op' && dmg.type === 'arts' && dmg.isAttack
        && (dmg.attackType === 'NORMAL' || dmg.attackType === 'SPLASH') && !dmg.tags.some(tag => INDIRECT_TAGS.has(tag))
        && !enemy.s.flags.silence && enemy.findBuff('ab:refraction')) reflectionHits.set(dmg, enemy);
    },
    hurt: giveReflectionShield,
    shieldAbsorb: giveReflectionShield,
  });
}
