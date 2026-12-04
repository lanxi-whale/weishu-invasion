const PURSUIT = 'mon_v2_pursuit';
const ESCORT = 'mon_v2_escort';
const TUNDRA = 'mon_v2_tundra';
const REBIRTH = 'mon_v2_rebirth';
const RANGING = 'mon_v2_ranging';
const MUTUAL = 'mon_v2_mutual';
const SMOKE = 'mon_v2_smoke';

const isNormal = dmg => dmg.isAttack && !dmg.isSkill && dmg.attackType === 'NORMAL';
const shielded = unit => unit.buffs.some(buff => buff.shield > 0 || buff.shieldHits > 0);
const lost = reason => reason === 'killed';
const lowest = candidates => candidates.sort((a, b) => a.hpRatio - b.hpRatio)[0];
const highestAttack = candidates => candidates.sort((a, b) => b.s.atk - a.s.atk)[0];

export function installInvasionTactics(api) {
  const { battle } = api;
  const once = (enemy, name) => api.take(enemy, name, { limit: 1 });
  const pct = (enemy, bond, key, fallback) => api.value(enemy, bond, key, fallback) / 100;
  const cold = (source, target) => target && battle.applyStatus(target, 'cold', { source, duration: 3 });
  const coldNow = target => api.hasStatus(target, 'cold') || api.hasStatus(target, 'freeze');
  const sameTile = (a, b) => a.x === b.x && a.y === b.y;
  const different = (a, b) => api.pieceKey(a) !== api.pieceKey(b);

  const pursuit = new WeakMap();
  api.onBond(PURSUIT, {
    mark({ enemy, target }, tier) {
      const follower = api.allies(enemy, { filter: u => api.tier(u, PURSUIT) && different(u, enemy) })[0];
      if (!follower || !api.onField(target)) return;
      let byLane = pursuit.get(target);
      if (!byLane) pursuit.set(target, byLane = new Map());
      const lane = api.lane(enemy);
      const pending = byLane.get(lane);
      if (pending?.seq === target.deploySeq && pending.until > battle.time) return;
      byLane.set(lane, { source: enemy, follower, tier, seq: target.deploySeq,
        until: battle.time + api.value(enemy, PURSUIT, 'markSeconds', 4) });
    },
    hit({ enemy, target, normal }) {
      if (!normal) return;
      const byLane = pursuit.get(target);
      const lane = api.lane(enemy);
      const link = byLane?.get(lane);
      if (!link || link.follower !== enemy || link.until <= battle.time || link.seq !== target.deploySeq
        || !api.hasMark(enemy, target) || !api.onField(target)) return;
      if (!api.take(enemy, PURSUIT, { cooldown: api.value(link.source, PURSUIT, 'cooldown', 6) })) return;
      api.extra(enemy, target, pct(link.source, PURSUIT, 'damagePct', link.tier === 2 ? 48 : 35), 'phys', '猎隙');
      if (api.onField(target)) api.mark(link.source, target, '猎隙');
      byLane.delete(lane);
      if (link.tier === 2 && api.onField(link.source)) api.encourage(enemy, link.source, '猎隙');
    },
  });

  api.onTrait('enemy_1407_hummbd', {
    hit({ enemy, target, dmg, normal }) {
      if (normal && dmg.applyWay === 'RANGED' && once(enemy, '远眺:远射')) api.mark(enemy, target, '远眺');
    },
    death({ enemy, reason }) {
      if (!lost(reason)) return;
      const target = highestAttack(api.foes(enemy, { radius: 2 }));
      if (target && once(enemy, '远眺:倒下')) {
        api.mark(enemy, target, '远眺');
        api.buff(enemy, target, '远眺', 4, { physTakenMul: 1.10 });
      }
    },
  });

  api.onTrait('enemy_1026_aghost', {
    move({ enemy }) {
      const target = api.foes(enemy, { radius: 1 })[0];
      if (target && once(enemy, '幽灵组长')) {
        api.mark(enemy, target, '幽灵组长');
        api.buff(enemy, target, '幽灵组长', 3, { batPct: 0.15 });
      }
    },
  });

  api.onTrait('enemy_1404_msnip', {
    hit({ enemy, target, tags }) {
      if (!tags.includes('v2CrossbowBolt')) return;
      const marked = api.hasMark(enemy, target);
      const a = api.cell(enemy), b = api.cell(target);
      api.mark(enemy, target, '重弩突袭者');
      const next = { x: b.x + Math.sign(b.x - a.x), y: b.y + Math.sign(b.y - a.y) };
      const behind = marked && !sameTile(next, b) && api.foes(enemy, { center: next, radius: 0 })[0];
      if (behind && api.take(enemy, '重弩突袭者', { cooldown: 5 })) api.extra(enemy, behind, 0.45, 'arts', '重弩突袭者');
    },
  });

  api.onTrait('enemy_1183_mlasrt', {
    hit({ enemy, target, normal }) {
      if (!normal) return;
      const state = api.entityState(enemy);
      if (state.sweeperTarget !== target) {
        state.sweeperTarget = target;
        state.sweeperHits = 0;
      }
      if (++state.sweeperHits === 2) api.mark(enemy, target, '无胄盟清扫小队');
    },
    elementQuery({ enemy, target, dmg }) {
      if (dmg.element === 'erosion' && api.hasMark(enemy, target)) dmg.amount *= 1.25;
    },
  });

  api.onTrait('enemy_2135_shkrbt', {
    hurt({ enemy, source }) {
      if (source?.kind === 'op' && once(enemy, '聆风猎手:受击')) api.mark(enemy, source, '聆风猎手');
    },
    native({ enemy, key }) {
      if (key === 'shkrbtTeleport') api.entityState(enemy).hunterTeleported = true;
    },
    hit({ enemy, target, normal }) {
      const state = api.entityState(enemy);
      if (!normal || !state.hunterTeleported) return;
      state.hunterTeleported = false;
      if (api.hasMark(enemy, target) && once(enemy, '聆风猎手:传送')) api.heal(enemy, enemy, 0.10, '聆风猎手');
    },
  });

  api.onTrait('enemy_10116_ymgtop', {
    native({ enemy, key }) {
      if (key !== 'ninjaStartsSpin') return;
      const target = api.foes(enemy, { radius: 2 })[0];
      if (target && once(enemy, '水遁忍者:旋转')) api.mark(enemy, target, '水遁忍者');
    },
    hit({ enemy, target, tags }) {
      if (tags.includes('v2NinjaSpin') && api.hasMark(enemy, target) && once(enemy, '水遁忍者:减攻')) {
        api.buff(enemy, target, '水遁忍者', 3, { atkPct: -0.16 });
      }
    },
  });

  api.onTrait('enemy_1283_sgkill', {
    beforeAttack({ enemy, target, isSkill }) {
      if (!isSkill && enemy._lastStealth) api.entityState(enemy).assassinStealthTarget = target;
    },
    beforeHit({ enemy, target, dmg }) {
      if (isNormal(dmg) && api.hasMark(enemy, target)) dmg.defIgnorePct += 0.18;
    },
    hit({ enemy, target, normal }) {
      const state = api.entityState(enemy);
      if (normal && state.assassinStealthTarget === target && once(enemy, '家族灭迹人')) {
        delete state.assassinStealthTarget;
        api.mark(enemy, target, '家族灭迹人');
      }
    },
  });

  api.onBond(ESCORT, {
    shield({ enemy, amount, transferred }, tier) {
      if (transferred) return;
      const ally = lowest(api.allies(enemy, { radius: api.value(enemy, ESCORT, 'radius', 2), offspring: true }));
      if (!ally || !api.take(enemy, ESCORT, { cooldown: api.value(enemy, ESCORT, 'cooldown', 6) })) return;
      const heal = pct(enemy, ESCORT, 'healPct', tier === 2 ? 5 : 0);
      api.shield(enemy, ally, '护运', amount * pct(enemy, ESCORT, 'shieldPct', tier === 2 ? 55 : 40),
        api.value(enemy, ESCORT, 'shieldSeconds', 4), {
          transferred: true,
          onBreak() { if (heal > 0) api.heal(ally, enemy, heal, '护运'); },
        });
    },
  });

  api.onTrait('enemy_1046_agent', {
    blocked({ enemy }) {
      if (!once(enemy, '步兵')) return;
      const amount = enemy.s.maxHp * 0.08;
      api.shield(enemy, enemy, '步兵', amount, 5);
      const ally = lowest(api.allies(enemy, { radius: 1, offspring: true }));
      if (ally) api.shield(enemy, ally, '步兵', amount, 5);
    },
  });

  api.onTrait('enemy_10073_mpcar', {
    spawn({ enemy }) {
      api.shield(enemy, enemy, '修理小助手', enemy.s.maxHp * 0.06, 4);
      battle.every(6, () => {
        if (!api.onField(enemy)) return;
        const ally = lowest(api.allies(enemy, { radius: 2, includeSelf: true, offspring: true, filter: shielded }));
        if (ally) api.heal(enemy, ally, 0.06, '修理小助手');
      }, { owner: enemy });
    },
  });

  api.onTrait('enemy_10147_nsbomb', {
    move({ enemy }) {
      if (enemy.isFlying && api.foes(enemy, { radius: 1 }).length && once(enemy, '遮天面包机:近接')) {
        api.shield(enemy, enemy, '遮天面包机', enemy.s.maxHp * 0.05, 4);
      }
    },
    hit({ enemy, target, dmg }) {
      if (!shielded(enemy) || !dmg.tags.includes('v2BreadSplash')) return;
      const ally = api.allies(enemy, { center: target, filter: u => u.blockedBy === target })[0];
      if (ally && api.take(enemy, '遮天面包机:治疗', { cooldown: 5 })) api.heal(enemy, ally, 0.06, '遮天面包机');
    },
  });

  api.onTrait('enemy_10077_mpbarr', {
    blocked({ enemy }) {
      if (once(enemy, '出餐终端')) api.shield(enemy, enemy, '出餐终端', enemy.s.maxHp * 0.08, 5);
    },
    spawnChild({ enemy, child }) {
      if (api.meta(child)?.species !== 'enemy_10073_mpcar' && !child.defId.startsWith('enemy_10073_mpcar')) return;
      if (!once(enemy, '出餐终端')) return;
      const shield = enemy.s.maxHp * 0.08;
      api.shield(enemy, enemy, '出餐终端', shield, 5);
      api.shield(enemy, child, '出餐终端', shield, 5);
    },
  });

  function packAnimal(enemy) {
    if (api.take(enemy, '木驮兽', { limit: 2 })) {
      const target = api.allies(enemy, { offspring: true })[0] ?? enemy;
      api.shield(enemy, target, '木驮兽', enemy.s.maxHp * 0.06, 4);
    }
  }
  api.onTrait('enemy_10159_mntrjn', {
    spawn({ enemy }) { packAnimal(enemy); },
    move({ enemy, travel }) {
      const state = api.entityState(enemy);
      if (travel.total >= (state.packAnimalMark ?? 4)) {
        state.packAnimalMark = (state.packAnimalMark ?? 4) + 4;
        packAnimal(enemy);
      }
    },
  });

  api.onTrait('enemy_10229_agactr_2', {
    move({ enemy }) {
      if (!api.foes(enemy, { radius: 2 }).length || !once(enemy, '炫目刀技厨师')) return;
      const ally = api.allies(enemy, { offspring: true })[0];
      for (const target of [enemy, ally].filter(Boolean)) {
        api.heal(enemy, target, 0.06, '炫目刀技厨师');
        if (shielded(target)) api.encourage(enemy, target, '炫目刀技厨师');
      }
    },
  });

  api.on('hp', ({ enemy, delta, target }) => {
    const unit = target ?? enemy;
    const prior = unit.hp - delta;
    if (!api.onField(unit) || unit.hpRatio >= 0.5 || !(prior >= unit.s.maxHp * 0.5)) return;
    const foodCourier = ally => api.meta(ally)?.species === 'enemy_10196_ubba' && api.native(ally);
    const candidates = api.allies(unit, { radius: 2, filter: foodCourier });
    if (foodCourier(unit) && api.allies(unit).length === 0) candidates.push(unit);
    for (const courier of candidates) api.emit('guardHalfHp', { enemy: courier, target: unit });
  });
  api.onTrait('enemy_10196_ubba', {
    guardHalfHp({ enemy, target }) {
      if (once(enemy, '搏命养家者')) api.shield(enemy, target, '搏命养家者', enemy.s.maxHp * 0.12, 4);
    },
  });

  const frostSources = new WeakMap();
  api.onBond(TUNDRA, {
    status({ enemy, target, source, status }, tier) {
      if (target?.kind !== 'op' || source !== enemy || status !== 'cold' || !coldNow(target)) return;
      let lanes = frostSources.get(target);
      if (!lanes) frostSources.set(target, lanes = new Map());
      const lane = api.lane(enemy);
      const old = lanes.get(lane);
      if (!old || old.until <= battle.time || old.seq !== target.deploySeq) {
        lanes.set(lane, { enemy, tier, seq: target.deploySeq, until: battle.time + (target.findBuff('cold')?.timeLeft ?? 3) });
      }
    },
    hit({ enemy, target, normal }) {
      if (!normal || !coldNow(target)) return;
      const info = frostSources.get(target)?.get(api.lane(enemy));
      if (!info || info.until <= battle.time || info.seq !== target.deploySeq || !different(enemy, info.enemy)
        || !api.take(enemy, TUNDRA, { scope: 'target', target, cooldown: api.value(enemy, TUNDRA, 'cooldown', 8) })) return;
      api.buff(enemy, target, '冻原', api.value(enemy, TUNDRA, 'duration', 3),
        { batPct: pct(enemy, TUNDRA, 'attackIntervalPct', info.tier === 2 ? 28 : 20) });
      api.heal(enemy, enemy, pct(enemy, TUNDRA, 'healPct', 6), '冻原');
      const shield = pct(enemy, TUNDRA, 'shieldPct', info.tier > 1 ? 8 : 0);
      if (shield > 0 && api.onField(info.enemy)) api.shield(enemy, info.enemy, '冻原',
        info.enemy.s.maxHp * shield, api.value(enemy, TUNDRA, 'shieldSeconds', 4));
    },
  });

  api.onTrait('enemy_10141_xdpeng_2', {
    move({ enemy }) {
      const target = api.foes(enemy, { radius: 2 })[0];
      if (target && once(enemy, '拥霜羽兽:近接')) cold(enemy, target);
      if (enemy.findBuff('ab:noEgg') && battle.time >= enemy.unbalanceUntil
        && api.foes(enemy, { radius: 2, filter: coldNow }).length && once(enemy, '拥霜羽兽:恢复')) {
        api.heal(enemy, enemy, 0.10, '拥霜羽兽');
      }
    },
  });

  api.onTrait('enemy_1191_krgrg', {
    blocked({ enemy, target }) {
      if (target?.kind === 'op' && once(enemy, '冰原卫法者:受阻')) cold(enemy, target);
    },
    death({ enemy, reason }) {
      if (!lost(reason) || !once(enemy, '冰原卫法者:落败')) return;
      for (const target of api.foes(enemy, { radius: 1, filter: coldNow })) api.extra(enemy, target, 0.35, 'arts', '冰原卫法者');
    },
  });

  function snowContact(enemy) {
    const target = api.foes(enemy, { radius: 2 })[0];
    if (target && once(enemy, '雪孩子')) {
      cold(enemy, target);
      api.shield(enemy, enemy, '雪孩子', enemy.s.maxHp * 0.08, 4);
    }
  }
  api.onTrait('enemy_10138_xdsnow', {
    blocked({ enemy, travel }) { if (travel.blockedRun >= 2) snowContact(enemy); },
    beforeAttack({ enemy }) { if (api.route(enemy).continuous >= 2) snowContact(enemy); },
    native({ enemy, key }) { if (key === 'snowChildWall') snowContact(enemy); },
  });

  api.onTrait('enemy_1388_wingnt', {
    hit({ enemy, target, tags }) {
      if (!tags.includes('v2WingntSnowball') || !once(enemy, '投石机雪球')) return;
      if (!coldNow(target)) cold(enemy, target);
      else cold(enemy, api.foes(enemy, { center: target, radius: 1, filter: u => u !== target })[0]);
    },
  });

  function snowMountain(enemy) {
    const target = highestAttack(api.foes(enemy, { radius: 2 }));
    if (target && api.take(enemy, '不眠雪山', { cooldown: 7 })) cold(enemy, target);
  }
  api.onTrait('enemy_9024_acsgnt', {
    spawn({ enemy }) { snowMountain(enemy); },
    form({ enemy }) { snowMountain(enemy); },
  });

  api.onBond(REBIRTH, {
    death({ enemy, reason }) {
      if (!lost(reason)) return;
      const ally = lowest(api.allies(enemy, { radius: api.value(enemy, REBIRTH, 'radius', 2), offspring: true }));
      if (!ally || !once(enemy, REBIRTH)) return;
      api.shield(enemy, ally, '再生', ally.s.maxHp * pct(enemy, REBIRTH, 'shieldPct', 8),
        api.value(enemy, REBIRTH, 'shieldSeconds', 5), { onBreak() { api.encourage(enemy, ally, '再生'); } });
    },
  });

  api.onTrait('enemy_10156_mncrer', {
    death({ enemy, reason }) {
      if (!lost(reason)) return;
      const ally = lowest(api.allies(enemy, { radius: 2, offspring: true }));
      if (!ally || !once(enemy, '新手祭司学徒')) return;
      const urgent = ally.hpRatio < 0.5;
      api.heal(enemy, ally, 0.10, '新手祭司学徒');
      if (urgent) api.encourage(enemy, ally, '新手祭司学徒');
    },
  });

  api.onTrait('enemy_1360_dfello', {
    death({ enemy, reason }) {
      if (!lost(reason)) return;
      const ally = lowest(api.allies(enemy, { radius: 2, offspring: true }));
      if (ally && once(enemy, '新生血裔')) api.heal(enemy, ally, 0.08, '新生血裔');
    },
    native({ enemy, key, healing }) {
      if (key === 'dfelloLeech' && shielded(enemy)) healing.amount *= 1.30;
    },
  });

  api.onTrait('enemy_1172_dugago', {
    form({ enemy, form }) {
      const state = api.entityState(enemy);
      if (form === 'stone' && once(enemy, '守墓石像')) {
        const ally = lowest(api.allies(enemy, { radius: 2, offspring: true }));
        if (ally) api.shield(enemy, ally, '守墓石像', enemy.s.maxHp * 0.10, 5);
        else state.statueShieldPending = true;
      }
      if (form === 'fly' && state.statueShieldPending) {
        state.statueShieldPending = false;
        api.shield(enemy, enemy, '守墓石像', enemy.s.maxHp * 0.10, 5);
      }
    },
  });

  api.onTrait('enemy_1104_lfkght_3', {
    form({ enemy, form, revived }) {
      const state = api.entityState(enemy);
      if (form === 'reborn' && !revived && once(enemy, '泰特斯:重生')) {
        state.titusRebirthing = true;
        const target = highestAttack(api.foes(enemy, { radius: 3 }));
        if (api.mark(enemy, target, '泰特斯')) state.titusMarked = target;
      }
      if (!revived || !state.titusRebirthing) return;
      state.titusRebirthing = false;
      api.shield(enemy, enemy, '泰特斯', enemy.s.maxHp * 0.12, 5);
      if (state.titusMarked && api.hasMark(enemy, state.titusMarked)) api.heal(enemy, enemy, 0.08, '泰特斯');
    },
  });

  api.onBond(RANGING, {
    hit({ enemy, target, normal }, tier) {
      if (!normal || !api.onField(target)) return;
      const pos = api.cell(target);
      const aim = api.calibration(enemy, pos);
      const blocking = api.allies(enemy, { includeSelf: true, filter: u => u.blockedBy === target });
      if (blocking.length && once(enemy, RANGING + ':first')) api.calibrate(enemy, target, api.value(enemy, RANGING, 'duration', 4));
      if (!aim || !api.tier(aim.source, RANGING) || !different(aim.source, enemy)
        || !api.take(enemy, RANGING + ':' + aim.pos.x + ',' + aim.pos.y, { scope: 'lane', cooldown: api.value(enemy, RANGING, 'cooldown', 6) })) return;
      const damage = pct(enemy, RANGING, 'damagePct', tier === 2 ? 40 : 30);
      api.extra(enemy, target, damage, 'phys', '攻坚测距');
      let splashed = false;
      for (const ally of api.foes(enemy, { center: pos, radius: 1, filter: u => u !== target })) {
        if (api.extra(enemy, ally, damage, 'phys', '攻坚测距') > 0) splashed = true;
      }
      const shield = pct(enemy, RANGING, 'shieldPct', tier === 2 ? 10 : 0);
      if (splashed && shield > 0) {
        const ally = api.allies(enemy, { center: pos, includeSelf: true, filter: u => !!u.blockedBy })[0];
        if (ally) api.shield(enemy, ally, '攻坚测距', ally.s.maxHp * shield, api.value(enemy, RANGING, 'shieldSeconds', 4));
      }
    },
  });

  api.onTrait('enemy_10018_sgrobh', {
    hit({ enemy, target, normal }) {
      if (!normal) return;
      const state = api.entityState(enemy);
      if (!state.wheelbarrowVolley) {
        state.wheelbarrowVolley = new Set();
        battle.after(0, () => {
          const candidates = [...state.wheelbarrowVolley].filter(api.onField);
          delete state.wheelbarrowVolley;
          const pick = candidates.sort((a, b) => b.s.def - a.s.def)[0];
          if (pick && api.take(enemy, '独轮车玩具', { cooldown: 7 })) api.calibrate(enemy, pick, candidates.length > 1 ? 4 : 2);
        }, { owner: enemy });
      }
      state.wheelbarrowVolley.add(target);
    },
  });

  api.onTrait('enemy_9028_acfncb', {
    beforeHit({ enemy, target, dmg }) {
      if (target.kind !== 'op' || !isNormal(dmg) || !once(enemy, '量变之械')) return;
      const level = api.growth(enemy);
      const aim = api.calibrate(enemy, target, level >= 2 ? 6 : 4);
      api.buff(enemy, target, '量变之械', level >= 1 ? 4 : 3, { defPct: -0.15 });
      if (aim) api.entityState(enemy).gearHit = { target, dmg };
    },
    hit({ enemy, target, dmg }) {
      const state = api.entityState(enemy);
      if (state.gearHit?.target === target && state.gearHit.dmg === dmg) {
        delete state.gearHit;
        api.credit(enemy);
      }
    },
  });

  function translator(enemy) {
    const target = api.foes(enemy, { radius: 2 })[0];
    if (target && once(enemy, '转译基底')) {
      api.calibrate(enemy, target, 4);
      api.shield(enemy, enemy, '转译基底', enemy.s.maxHp * 0.08, 4);
    }
  }
  api.onTrait('enemy_10081_mpplai', {
    blocked({ enemy }) { translator(enemy); },
    native({ enemy, key }) { if (key === 'translatorComplete') translator(enemy); },
  });

  api.onTrait('enemy_1273_stmgun_2', {
    native({ enemy, key, target, volley, shot }) {
      if (key !== 'stmgunShot') return;
      const state = api.entityState(enemy);
      const calibrated = api.calibration(enemy, target);
      state.stmgunShot = calibrated && state.stmgunPenetrated !== volley ? { target, volley } : null;
      if (shot === 1) api.calibrate(enemy, target, 4);
    },
    beforeHit({ enemy, target, dmg }) {
      const state = api.entityState(enemy);
      if (!dmg.tags.includes('v2StmgunShell') || state.stmgunShot?.target !== target) return;
      dmg.resIgnorePct += 0.20;
      state.stmgunPenetrated = state.stmgunShot.volley;
      state.stmgunShot = null;
    },
  });

  api.onTrait('enemy_10162_mnctpt', {
    native({ enemy, key, shot, total, target, pos }) {
      if (key !== 'catapultStone') return;
      const state = api.entityState(enemy);
      if (shot === 0 && target && api.take(enemy, '自制投石机', { cooldown: 7 })) {
        state.catapultAim = api.calibrate(enemy, pos, 4);
      }
      if (shot !== total - 1) return;
      const aim = state.catapultAim;
      state.catapultAim = null;
      if (!aim || !sameTile(aim.pos, pos) || aim.until <= battle.time) return;
      const splash = api.foes(enemy, { center: pos, radius: 1, filter: u => u !== target })[0];
      if (splash) api.extra(enemy, splash, 0.40, 'phys', '自制投石机');
    },
  });

  api.onTrait('enemy_10123_uareap', {
    blocked({ enemy, target }) {
      if (target?.kind === 'op' && once(enemy, '破城者:受阻')) api.calibrate(enemy, target, 4);
    },
    hit({ enemy, target, tags }) {
      if (tags.includes('v2UareapMissile') && api.calibration(enemy, target) && api.take(enemy, '破城者:炮击', { cooldown: 6 })) {
        api.buff(enemy, target, '破城者', 4, { defPct: -0.12 });
      }
    },
  });

  api.on('shield', event => api.emit('giveShield', { ...event, enemy: event.source }));
  api.onBond(MUTUAL, {
    giveShield({ source, target, transferred }, tier) {
      if (source === target || transferred || !api.sameLane(source, target)) return;
      if (!api.take(source, MUTUAL, { cooldown: api.value(source, MUTUAL, 'cooldown', 6) })) return;
      api.entityState(source).mutualProtection = {
        target, until: battle.time + api.value(source, MUTUAL, 'duration', 3),
        reduction: pct(source, MUTUAL, 'damageReductionPct', tier === 2 ? 35 : 25),
        healing: pct(source, MUTUAL, 'healPct', tier === 2 ? 6 : 0),
      };
    },
  });

  function cover({ enemy, pos }, tier) {
    const selected = [];
    const sources = new Set();
    for (const ally of api.allies(enemy, { center: pos, radius: api.value(enemy, SMOKE, 'radius', 2),
      includeSelf: true, filter: u => !u.isFlying })) {
      const key = api.pieceKey(ally);
      if (sources.has(key)) continue;
      sources.add(key);
      selected.push(ally);
      if (selected.length === (tier === 3 ? 2 : 1)) break;
    }
    if (!selected.length || !api.take(enemy, SMOKE, { scope: 'seat', cooldown: api.value(enemy, SMOKE, 'cooldown', 6) })) return;
    for (const ally of selected) api.entityState(ally).smokeProtection = {
      source: enemy, until: battle.time + api.value(enemy, SMOKE, 'duration', 4),
      reduction: pct(enemy, SMOKE, 'damageReductionPct', tier > 1 ? 40 : 30),
      speed: pct(enemy, SMOKE, 'speedPct', tier > 1 ? 15 : 0),
    };
  }
  api.onBond(SMOKE, { ember: cover, calibrate: cover });
  const usedProtection = new WeakMap();
  api.on('damageApplying', ctx => {
    const { enemy, dmg } = ctx;
    if (!(ctx.amount > 0) || !isNormal(dmg)) return;
    const state = api.entityState(enemy);
    const mutual = state.mutualProtection;
    const smoke = dmg.type === 'phys' && dmg.applyWay === 'RANGED' ? state.smokeProtection : null;
    let active = null;
    if (mutual?.until > battle.time) {
      ctx.amount *= 1 - mutual.reduction;
      active = { mutual };
    }
    if (smoke?.until > battle.time) {
      ctx.amount *= 1 - smoke.reduction;
      active = { ...active, smoke };
    }
    if (active) usedProtection.set(dmg, active);
  });
  api.on('hurt', ({ enemy, dmg }) => {
    const applied = usedProtection.get(dmg);
    if (!applied) return;
    usedProtection.delete(dmg);
    const state = api.entityState(enemy);
    if (applied.mutual) {
      delete state.mutualProtection;
      if (applied.mutual.healing > 0) api.heal(enemy, applied.mutual.target, applied.mutual.healing, '互保');
    }
    if (applied.smoke) {
      delete state.smokeProtection;
      if (applied.smoke.speed > 0) api.moveSpeed(applied.smoke.source, enemy, applied.smoke.speed,
        api.value(applied.smoke.source, SMOKE, 'speedSeconds', 3), '烟幕掩进');
    }
  });
}
