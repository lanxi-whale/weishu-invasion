const FLY = 'mon_v2_addon_fly';
const TIMES = 'mon_v2_addon_times';
const REBORN = 'mon_v2_addon_reborn';
const NATIVE_OFFSPRING = new Set(['split', 'death', 'revive']);
const INDIRECT = new Set(['dot', 'periodic', 'parasite', 'invasionDesignEmber', 'invasionDesignExtra']);

function weakest(units) {
  return units.reduce((lowest, unit) => !lowest || unit.hpRatio < lowest.hpRatio ? unit : lowest, null);
}

export function installInvasionAddonSupport(api) {
  const { battle } = api;
  const calibrations = new WeakMap();
  const devices = new WeakMap();

  function approach({ enemy }, tier) {
    if (!api.onField(enemy) || !enemy.isFlying || api.useCount(enemy, FLY, { scope: 'lane' })) return;
    const [target] = api.foes(enemy, { radius: api.value(enemy, FLY, 'approachRadius', 1) });
    if (!target || !api.take(enemy, FLY, { limit: 1, scope: 'lane' })) return;
    const duration = api.value(enemy, FLY, 'duration', tier === 1 ? 4 : 6);
    const record = api.calibrate(enemy, target, duration, { retainSource: true });
    const attackSpeed = api.value(enemy, FLY, 'attackSpeedReduction', tier === 3 ? 15 : 0);
    if (record && attackSpeed > 0) {
      calibrations.set(record, { source: enemy, attackSpeed, duration: api.value(enemy, FLY, 'slowSeconds', 3),
        until: battle.time + duration, spent: false });
    }
    const speed = api.value(enemy, FLY, 'speedPct', tier > 1 ? 20 : 0);
    if (speed <= 0) return;
    const [nearest] = api.allies(enemy, { radius: api.value(enemy, FLY, 'radius', 2), offspring: true,
      filter: unit => !unit.isFlying });
    if (nearest) api.moveSpeed(enemy, nearest, speed / 100, api.value(enemy, FLY, 'speedSeconds', 3), '飞行');
  }

  api.onBond(FLY, { spawn: approach, move: approach, form: approach });
  // A refresh shares the tile's uninterrupted lifetime. After expiry the new record has no predecessor.
  api.on('area', ({ kind, record, previous }) => {
    if (kind !== 'calibration' || !previous) return;
    const followup = calibrations.get(previous);
    if (followup) calibrations.set(record, followup);
  });
  function calibratedHit(enemy, target) {
    if (!api.meta(enemy) || !api.onField(target) || target.kind !== 'op') return;
    const followup = calibrations.get(api.calibration(enemy, target));
    if (!followup || followup.spent || battle.time >= followup.until) return;
    followup.spent = true;
    api.buff(followup.source, target, '飞行', followup.duration, { aspd: -followup.attackSpeed });
    api.note(followup.source, '飞行', { target: target.id, duration: followup.duration });
  }
  const directHit = dmg => dmg.isAttack && !dmg.missed
    && (dmg.attackType === 'NORMAL' || dmg.attackType === 'SPLASH') && !dmg.tags?.some(tag => INDIRECT.has(tag));
  api.on('hit', ({ enemy, target, dmg }) => {
    if (directHit(dmg)) calibratedHit(enemy, target);
  });
  api.on('native', ({ enemy, kind, target }) => {
    if (kind === 'shellHit') calibratedHit(enemy, target);
  });
  battle.on('invasionShieldAbsorbed', ({ source, target, dmg }) => {
    if (dmg.attackOwner || directHit(dmg)) calibratedHit(dmg.attackOwner ?? source, target);
  });

  const hitCountForm = unit => unit.s.flags.hitCount || unit.s.flags.hitCountArts;
  function assignDevice(source, device, tier) {
    if (!hitCountForm(device) || !api.take(source, TIMES, { limit: 1 })) return;
    devices.set(device, { source, tier, hits: 0 });
  }
  api.onBond(TIMES, {
    form({ enemy, form }, tier) {
      if (form === 'husk') assignDevice(enemy, enemy, tier);
      else devices.delete(enemy);
    },
    addonSpawnChild({ enemy, child }, tier) { assignDevice(enemy, child, tier); },
  });
  battle.on('damageApplied', ({ target, hpRemoved }) => {
    if (!(hpRemoved > 0)) return;
    const device = devices.get(target);
    if (!device || !hitCountForm(target)) return;
    const { source, tier } = device;
    if (++device.hits < api.value(source, TIMES, 'hitCount', 2)) return;
    devices.delete(target);
    const receiver = weakest(api.allies(source, { center: target, radius: api.value(source, TIMES, 'radius', 2),
      includeSelf: true, offspring: true, filter: unit => unit !== target }));
    if (!receiver) return;
    api.heal(source, receiver, api.value(source, TIMES, 'healPct', tier === 2 ? 10 : 6) / 100, '频次');
    const duration = api.value(source, TIMES, 'encourageSeconds', tier === 2 ? 4 : 0);
    if (duration > 0) api.encourage(source, receiver, '频次', duration);
  });

  function revival(source, body, tier) {
    if (!api.onField(body) || !api.take(source, REBORN, { limit: 1 })) return;
    const receiver = weakest(api.allies(source, { center: body, radius: api.value(source, REBORN, 'radius', 2),
      offspring: true, filter: unit => unit !== body }));
    if (receiver) api.heal(source, receiver, api.value(source, REBORN, 'healPct', tier >= 2 ? 10 : 6) / 100, '复苏');
    const shield = api.value(source, REBORN, 'shieldPct', tier === 3 ? 8 : 0);
    if (shield > 0) api.shield(source, body, '复苏', body.s.maxHp * shield / 100, api.value(source, REBORN, 'shieldSeconds', 4));
  }
  // Temporary husks have hit-count HP. The original body returning is the completed revival.
  battle.on('enemyReborn', ({ enemy }) => {
    if (enemy.form !== 'husk') api.emit('addonRevive', { enemy });
  });
  api.onBond(REBORN, {
    addonRevive({ enemy }, tier) { revival(enemy, enemy, tier); },
    revive({ enemy, form }, tier) { if (form === 'revived') revival(enemy, enemy, tier); },
    addonSpawnChild({ enemy, child, offspringKind }, tier) {
      if (NATIVE_OFFSPRING.has(offspringKind)) revival(enemy, child, tier);
    },
  });
}
