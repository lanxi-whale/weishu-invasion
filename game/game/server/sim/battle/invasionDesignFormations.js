import { enemyStealthed } from '../targeting.js';
import { placeTileFx, removeTileFx } from './tileFx.js';

const SHIELDLINE = 'mon_v2_shieldline';
const REUNION_NAME = '整合运动';
const AIRSTRIKE = 'mon_v2_airstrike';
const ENSEMBLE = 'mon_v2_ensemble';
const SIMULANT = 'mon_v2_simulant';
const BUDDING = 'mon_v2_budding';
const DUBLINN = 'mon_v2_dublinn';
const HOUNDS = 'mon_v2_hounds';
const EXTRA = 'invasionDesignExtra';
const EPSILON = 1e-8;
const RETURN_BEAT = '巫王余响·返拍';
const installed = new WeakSet();

const isOp = unit => unit?.kind === 'op';
const isFlying = unit => unit.isFlying;
const isRanged = unit => (unit.side === 'ally' ? unit.def?.position === 'RANGED' : unit.def?.applyWay === 'RANGED') || unit.base.rangeRadius > 0;
const isBlocked = unit => !!unit.blockedBy;
const injured = unit => unit.hp < unit.s.maxHp;
const byArrival = (a, b) => a.deploySeq - b.deploySeq || a.id - b.id;
const weakest = units => units.sort((a, b) => a.hpRatio - b.hpRatio || byArrival(a, b))[0];
const normalAttack = dmg => dmg?.isAttack && !dmg.isSkill && dmg.attackType === 'NORMAL' && !dmg.tags?.includes(EXTRA);
const DOT_TAGS = new Set(['dot', 'periodic', 'parasite', 'invasionDesignEmber']);
const dot = dmg => dmg?.attackType === 'BUFF' || dmg?.tags?.some(tag => DOT_TAGS.has(tag));
const direct = dmg => !!dmg && !dot(dmg) && !dmg.tags?.includes(EXTRA);
const nativeAttack = dmg => dmg?.isAttack && direct(dmg);

export function installInvasionFormations(api) {
  if (installed.has(api)) return;
  installed.add(api);
  const { battle } = api;
  const calibrations = new Map();
  const positionOf = point => isOp(point) || point?.side === 'enemy' ? api.cell(point) : point;
  const calibrationKey = (source, pos) => JSON.stringify([api.lane(source), pos.x, pos.y]);
  api.calibration = (source, point) => {
    const pos = positionOf(point);
    if (!pos) return null;
    const active = calibrations.get(calibrationKey(source, pos));
    return active && active.until > battle.time + EPSILON ? active : null;
  };
  api.calibrate = (source, point, duration, { extendBy = 0, retainSource = false, data } = {}) => {
    const pos = positionOf(point);
    if (!api.meta(source) || !Number.isInteger(pos?.x) || !Number.isInteger(pos?.y) || !(duration > 0)
      || !battle.grid.inRect(pos.y, pos.x)) return null;
    const key = calibrationKey(source, pos);
    const previous = api.calibration(source, pos);
    const extension = previous && (retainSource || extendBy > 0);
    const until = extension ? Math.max(battle.time + duration, previous.until + extendBy) : battle.time + duration;
    const record = { source: extension ? previous.source : source, pos: { x: pos.x, y: pos.y }, until,
      data: extension ? Object.assign({}, previous.data, data) : data };
    calibrations.set(key, record);
    previous?.timer.cancel();
    if (previous) api.emit('calibrationEnd', { enemy: previous.source, source: previous.source, pos, record: previous, reason: extension ? 'refresh' : 'replace' });
    record.timer = battle.after(until - battle.time, () => {
      if (calibrations.get(key) !== record) return;
      calibrations.delete(key);
      removeTileFx(battle, 'calibration:' + key);
      api.emit('calibrationEnd', { enemy: record.source, source: record.source, pos, record, reason: 'expire' });
      api.emit('area', { action: 'expire', kind: 'calibration', enemy: record.source, pos, record });
    });
    const target = isOp(point) ? point : null;
    placeTileFx(battle, 'calibration:' + key, 'invasionCalibration', pos.x, pos.y, 0, until - battle.time);
    battle.fx('zone', { x: pos.x, y: pos.y, r: 0.49, dur: until - battle.time, kind: 'invasionCalibration', key: 'calibration:' + key, tileFx: true });
    api.note(source, '校准格', { x: pos.x, y: pos.y, duration: until - battle.time });
    let action = 'place';
    if (previous) action = extension || previous.source === source ? 'refresh' : 'replace';
    api.emit('area', { action, kind: 'calibration', enemy: source, pos, record, previous });
    api.emit('calibrate', { enemy: source, source, target, pos, record });
    return record;
  };

  const shield = (source, target, effect, pct, seconds, options) => pct > 0 && seconds > 0
    ? api.shield(source, target, effect, target.s.maxHp * pct / 100, seconds, options) : null;
  const counterpart = (source, target) => target && api.pieceKey(source) !== api.pieceKey(target);
  const allies = (enemy, options = {}) => api.allies(enemy, options);
  const members = (enemy, id, options = {}) => allies(enemy, { ...options, filter: u => api.tier(u, id) > 0
    && counterpart(enemy, u) && (!options.filter || options.filter(u)) });
  const first = (enemy, key, options = {}) => api.take(enemy, key, { limit: 1, ...options });
  const seatCooldown = (enemy, key, seconds) => api.take(enemy, key, { cooldown: seconds, scope: 'seat' });
  const bondPct = (enemy, id, key, fallback) => api.value(enemy, id, key, fallback) / 100;
  const enemyByDefense = enemy => {
    const last = enemy.route?.legs?.at(-1);
    const center = last && Number.isFinite(last.c) && Number.isFinite(last.r) ? { x: last.c, y: last.r } : enemy;
    return api.foes(enemy, { center })[0];
  };
  const emberAt = (enemy, pos) => {
    const fire = api.emberAt(enemy, pos);
    return fire && api.sameLane(enemy, fire.source) ? fire : null;
  };
  const areaHas = (enemy, radius, lookup, includeCenter = true) => {
    const pos = api.cell(enemy);
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if ((includeCenter || dx !== 0 || dy !== 0) && dx * dx + dy * dy <= radius * radius
          && lookup(enemy, { x: pos.x + dx, y: pos.y + dy })) return true;
      }
    }
    return false;
  };
  const embersNear = (enemy, radius) => areaHas(enemy, radius, emberAt);
  const adjacentEmbers = enemy => areaHas(enemy, 1, emberAt, false);
  const followedMark = (enemy, target) => api.hasMark(enemy, target, buff => counterpart(enemy, buff.source));
  const movingStep = (enemy, travel, key, distance) => {
    const step = distance > 0 ? Math.floor((travel.continuous + EPSILON) / distance) : travel.continuous;
    const state = api.entityState(enemy);
    const count = state[key]?.run === travel.run ? state[key].step : 0;
    if (step <= count) return false;
    state[key] = { run: travel.run, step };
    return true;
  };

  api.onBond(SHIELDLINE, {
    blocked({ enemy, blocker }) {
      if (first(enemy, 'shieldline:first-block')) api.mark(enemy, blocker, REUNION_NAME);
    },
    hit({ enemy, target, dmg }, tier) {
      if (!nativeAttack(dmg) || !followedMark(enemy, target)) return;
      const blocked = allies(enemy, { includeSelf: true, filter: u => isBlocked(u) && api.tier(u, SHIELDLINE) > 0 });
      const nearest = blocked[0];
      if (!nearest || !seatCooldown(enemy, SHIELDLINE, api.value(enemy, SHIELDLINE, 'cooldown', 6))) return;
      api.heal(enemy, nearest, bondPct(enemy, SHIELDLINE, 'healPct', [8, 11, 12][tier - 1]), REUNION_NAME);
      const pct = api.value(enemy, SHIELDLINE, 'shieldPct', [0, 6, 8][tier - 1]);
      const duration = api.value(enemy, SHIELDLINE, 'shieldSeconds', 4);
      shield(enemy, nearest, REUNION_NAME, pct, duration);
      if (tier < 3) return;
      const radius = api.value(enemy, SHIELDLINE, 'radius', 2);
      const selected = weakest(blocked.filter(u => u !== nearest && api.distance(u, nearest) <= radius + EPSILON));
      if (selected) shield(enemy, selected, REUNION_NAME, pct, duration);
    },
  });

  const airstrikeAttacks = new WeakMap();
  function airstrikeOnHit(enemy, target, tier, attackId) {
    const record = api.calibration(enemy, target);
    if (!counterpart(enemy, record?.source) || !isOp(target) || !api.onField(target)) return;
    if (attackId && airstrikeAttacks.get(enemy) === attackId) return;
    if (!seatCooldown(enemy, AIRSTRIKE, api.value(enemy, AIRSTRIKE, 'cooldown', 3))) return;
    if (attackId) airstrikeAttacks.set(enemy, attackId);
    api.extra(enemy, target, bondPct(enemy, AIRSTRIKE, 'damagePct', tier === 1 ? 25 : 35), 'phys', '无人机');
    if (tier > 1 && isFlying(enemy)) api.buff(enemy, target, '无人机', 3,
      { batPct: bondPct(enemy, AIRSTRIKE, 'attackIntervalPct', 15) });
  }
  api.onBond(AIRSTRIKE, {
    spawn({ enemy }) {
      if (!isFlying(enemy)) return;
      const target = enemyByDefense(enemy);
      if (target) api.calibrate(enemy, target, api.value(enemy, AIRSTRIKE, 'duration', 5), { retainSource: true });
    },
    hit({ enemy, target, normal, dmg }, tier) {
      if (normal) airstrikeOnHit(enemy, target, tier, dmg.attackId);
    },
    native({ enemy, kind, target, attackId }, tier) {
      if (kind === 'shellHit') airstrikeOnHit(enemy, target, tier, attackId);
    },
  });

  const ensembleOpening = (enemy, which) => {
    if (!first(enemy, 'ensemble:' + which)) return;
    const friend = members(enemy, ENSEMBLE)[0];
    if (friend && seatCooldown(enemy, 'ensemble:open', api.value(enemy, ENSEMBLE, 'cooldown', 4))) api.encourage(enemy, friend, '巫王余响');
  };
  const encouraged = enemy => enemy.findBuff('invasion-v2:鼓舞');
  api.onBond(ENSEMBLE, {
    blocked({ enemy }) { ensembleOpening(enemy, 'block'); },
    attack({ enemy, isSkill, targets }, tier) {
      if (isSkill || !targets?.length) return;
      const eligibleBeat = encouraged(enemy) && api.entityState(enemy).regularBeatUntil > battle.time + EPSILON;
      ensembleOpening(enemy, 'attack');
      if (!eligibleBeat) return;
      const friend = members(enemy, ENSEMBLE)[0];
      if (!friend || !seatCooldown(enemy, 'ensemble:heal', api.value(enemy, ENSEMBLE, 'cooldown', 4))) return;
      const amount = api.heal(enemy, friend, bondPct(enemy, ENSEMBLE, 'healPct', tier === 1 ? 5 : 8), '巫王余响');
      if (tier > 1 && amount > 0) api.encourage(enemy, friend, RETURN_BEAT);
    },
  });
  api.on('encourage', ({ target, effect, buff }) => {
    if (effect !== RETURN_BEAT) api.entityState(target).regularBeatUntil = battle.time + buff.timeLeft;
  });

  api.onBond(SIMULANT, {
    hurt({ enemy, source, dmg }) {
      if (isOp(source) && direct(dmg) && first(enemy, SIMULANT)) {
        const duration = api.value(enemy, SIMULANT, 'duration', 5);
        if (duration <= 0) return;
        const active = api.calibration(enemy, source);
        const pending = active?.data?.shield;
        const shield = pending?.until > battle.time
          ? { ...pending, until: Math.max(pending.until, battle.time + duration) }
          : { source: enemy, target: source, until: battle.time + duration, used: false };
        api.calibrate(enemy, source, duration, { retainSource: true, data: { shield } });
      }
    },
    hit({ enemy, target, dmg }, tier) {
      const followup = api.calibration(enemy, target)?.data?.shield;
      if (!nativeAttack(dmg) || !counterpart(enemy, followup?.source) || followup.target !== target
        || followup.used || followup.until <= battle.time) return;
      followup.used = true;
      shield(enemy, enemy, '假想敌', api.value(enemy, SIMULANT, 'shieldPct', [10, 14, 16][tier - 1]),
        api.value(enemy, SIMULANT, 'shieldSeconds', 4), { onBreak() {
          if (tier < 2) return;
          api.encourage(followup.source, enemy, '假想敌');
          if (tier < 3) return;
          const friend = members(enemy, SIMULANT, { radius: api.value(enemy, SIMULANT, 'radius', 2) })[0];
          if (friend) api.encourage(followup.source, friend, '假想敌');
        } });
    },
  });

  api.onBond(BUDDING, {
    spawnChild({ enemy, child, offspringKind }) {
      if (offspringKind !== 'split' && offspringKind !== 'death') return;
      const friend = allies(enemy, { center: child, includeSelf: true })[0];
      if (friend && seatCooldown(enemy, BUDDING, api.value(enemy, BUDDING, 'cooldown', 4))) {
        shield(enemy, friend, '变异生物', api.value(enemy, BUDDING, 'shieldPct', 8), api.value(enemy, BUDDING, 'shieldSeconds', 4));
      }
    },
  });

  function markDublinn(enemy) {
    const target = api.foes(enemy)[0];
    if (target && first(enemy, DUBLINN)) api.mark(enemy, target, '深池');
  }
  api.onBond(DUBLINN, {
    hurt({ enemy, dmg }) { if (dmg.type === 'arts') markDublinn(enemy); },
    stealth({ enemy, stealthed }) { if (!stealthed) markDublinn(enemy); },
    hit({ enemy, target, normal }, tier) {
      if (!normal || !followedMark(enemy, target) || !seatCooldown(enemy, DUBLINN, api.value(enemy, DUBLINN, 'cooldown', tier === 1 ? 5 : 4))) return;
      api.ember(enemy, target, { duration: api.value(enemy, DUBLINN, 'emberSeconds', tier === 1 ? 4 : 5) });
      if (tier < 3) return;
      const next = weakest(api.foes(enemy, { center: target, radius: 1, filter: u => u !== target }));
      if (next) api.ember(enemy, next, { duration: api.value(enemy, DUBLINN, 'sideEmberSeconds', 3), secondary: true });
    },
  });

  api.onBond(HOUNDS, {
    move({ enemy, travel }) {
      if (!movingStep(enemy, travel, HOUNDS, api.value(enemy, HOUNDS, 'moveTiles', 2))) return;
      const friend = members(enemy, HOUNDS)[0];
      if (friend && api.take(enemy, HOUNDS, { cooldown: api.value(enemy, HOUNDS, 'cooldown', 5) })) {
        api.moveSpeed(enemy, friend, bondPct(enemy, HOUNDS, 'speedPct', 20), api.value(enemy, HOUNDS, 'duration', 3), '猎犬');
      }
    },
  });

  installShieldline(api, { first, shield, allies, counterpart });
  installAirstrike(api, { first, shield, allies, counterpart, areaHas });
  installEnsemble(api, { first, shield, allies, encouraged });
  installSimulant(api, { first, shield, allies });
  installBudding(api, { first, shield, allies });
  installDublinn(api, { first, shield, allies, emberAt, embersNear, adjacentEmbers, movingStep });
  installHounds(api, { first, allies });
}



function installShieldline(api, { first, shield, allies, counterpart }) {
  const { battle } = api;
  const lost = ({ enemy, delta }, threshold) => delta < 0 && api.onField(enemy)
    && enemy.hpRatio < threshold && enemy.hp - delta >= enemy.s.maxHp * threshold;
  const nextAttacks = new WeakMap();
  const damageReduction = new WeakMap();
  const transfers = new Set();
  api.onTrait('enemy_1009_lurker', {
    stealth({ enemy, stealthed }) {
      if (stealthed || !first(enemy, '潜行引路')) return;
      const friend = allies(enemy, { filter: u => !isBlocked(u) })[0];
      if (friend) api.moveSpeed(enemy, friend, 0.25, 3, '潜行引路');
    },
  });
  api.onTrait('enemy_1019_jshoot', {
    hit({ enemy, target, normal }) {
      if (!normal || !api.hasMark(enemy, target)) return;
      const friend = allies(enemy, { center: target, filter: u => u.def?.applyWay === 'MELEE' })[0];
      if (friend && api.take(enemy, '掩体冷箭', { cooldown: 5 })) shield(enemy, friend, '掩体冷箭', 7, 4);
    },
  });
  api.onTrait('enemy_1043_zomsbr', {
    hp({ enemy, kind }) {
      if (kind !== 'regen') return;
      const friend = allies(enemy, { filter: injured })[0];
      if (friend && api.take(enemy, '血肉屏障', { cooldown: 8 })) api.heal(enemy, friend, 0.06, '血肉屏障');
    },
  });
  api.onTrait('enemy_1064_snsbr', {
    blocked({ enemy, blocker }) {
      if (!first(enemy, '雪线伏击')) return;
      const cold = api.hasStatus(blocker, 'cold');
      battle.applyStatus(blocker, cold ? 'freeze' : 'cold', { duration: cold ? 1.5 : 3, source: enemy });
    },
  });
  api.onTrait('enemy_1023_jmage', {
    attack({ enemy, target }) {
      if (!isOp(target) || !first(enemy, '暗处穿甲', { scope: 'target', target })) return;
      api.buff(enemy, target, '暗处穿甲', 4, { resFlat: -8 });
      if (api.hasMark(enemy, target)) api.mark(enemy, target, '暗处穿甲');
    },
  });
  api.onTrait('enemy_1025_reveng', {
    hp(info) {
      const { enemy } = info;
      if (!lost(info, 0.5) || !first(enemy, '替阵迎刃')) return;
      if (enemy.blockedBy) api.mark(enemy, enemy.blockedBy, '替阵迎刃');
      else api.moveSpeed(enemy, enemy, 0.20, 3, '替阵迎刃');
    },
  });
  api.onTrait('enemy_1403_gunsho', {
    hit({ enemy, target, tags }) {
      if (!tags?.includes('nativeQuickCrossbowFirst') || !api.hasMark(enemy, target)) return;
      const other = api.foes(enemy, { center: target, filter: u => u !== target })[0];
      if (other && api.take(enemy, '交叉箭阵', { cooldown: 5 })) api.extra(enemy, other, 0.40, 'phys', '交叉箭阵');
    },
  });
  api.onTrait('enemy_1006_shield', {
    blocked({ enemy, blocker }) {
      if (!first(enemy, '盾沿牵制')) return;
      api.mark(enemy, blocker, '盾沿牵制');
      damageReduction.set(enemy, blocker);
    },
  });
  battle.on('damageApplying', ctx => {
    const blocker = damageReduction.get(ctx.target);
    if (blocker !== ctx.source || !blocker || !normalAttack(ctx.dmg) || !(ctx.amount > 0)) return;
    damageReduction.delete(ctx.target);
    ctx.amount *= 0.75;
    api.note(ctx.target, '盾沿牵制', { target: blocker.id });
  });
  api.onTrait('enemy_1061_zomshd', {
    blocked({ enemy }) { transfers.add(enemy); },
  });
  api.on('tick', () => {
    for (const enemy of transfers) {
      if (!api.onField(enemy)) { transfers.delete(enemy); continue; }
      if (!isBlocked(enemy) || enemy.hpRatio <= 0.5) continue;
      const friend = allies(enemy, { radius: 1, filter: u => u.hpRatio < 0.4 && counterpart(enemy, u) })[0];
      if (!friend || !first(enemy, '应急输血')) continue;
      transfers.delete(enemy);
      battle.dealHPLose({ source: enemy, target: enemy, amount: enemy.hp * 0.08 });
      api.heal(enemy, friend, 0.14, '应急输血');
    }
  });
  api.onTrait('enemy_1045_hammer', {
    status({ enemy, source, target, status }) {
      if (source !== enemy || !isOp(target) || status !== 'stun' || !api.take(enemy, '落锤开道', { cooldown: 6 })) return;
      api.mark(enemy, target, '落锤开道');
      const friend = allies(enemy)[0];
      if (friend) api.encourage(enemy, friend, '落锤开道');
    },
  });
  api.onTrait('enemy_1081_sotisd', {
    hurt({ enemy, source, normal, dmg }) {
      if (!normal || !isOp(source) || (dmg.applyWay !== 'RANGED' && !isRanged(source)) || !first(enemy, '举盾吸火')) return;
      api.mark(enemy, source, '举盾吸火');
      const friend = weakest(allies(enemy, { radius: 2 }));
      if (friend) shield(enemy, friend, '举盾吸火', 8, 4);
    },
  });
  api.onTrait('enemy_1402_tgshd_2', {
    native({ enemy, kind, target }) {
      if (kind === 'scoutExpose' && isOp(target) && first(enemy, '反向侦察', { scope: 'target', target })) {
        api.mark(enemy, target, '反向侦察', enemy.s.shield > 0 ? 2 : 1);
      }
    },
  });
  api.onTrait('enemy_1062_rager_2', {
    hp(info) {
      const { enemy } = info;
      if (lost(info, 0.4) && first(enemy, '濒危破阵')) api.entityState(enemy).ragerStrike = battle.time + 5;
    },
    hit({ enemy, target, normal }) {
      const state = api.entityState(enemy);
      if (!normal || !(state.ragerStrike > battle.time)) return;
      delete state.ragerStrike;
      api.extra(enemy, target, 0.45, 'phys', '濒危破阵');
      api.mark(enemy, target, '濒危破阵');
    },
  });
  // Freezing before the injury preserves the icebreaker's native multiplier against frozen targets.
  battle.on('hit', ({ source, target, dmg }) => {
    if (api.meta(source)?.species === 'enemy_1069_icebrk_2' && isOp(target) && normalAttack(dmg)) {
      api.emit('icebreakerHit', { enemy: source, target });
    }
  }, { priority: 250 });
  api.onTrait('enemy_1069_icebrk_2', {
    icebreakerHit({ enemy, target }) {
      if (!first(enemy, '碎冰号令:首次')) return;
      const cold = api.hasStatus(target, 'cold');
      battle.applyStatus(target, cold ? 'freeze' : 'cold', { duration: cold ? 1 : 2, source: enemy });
    },
    hit({ enemy, target, normal }) {
      if (!normal || !api.hasStatus(target, 'freeze')) return;
      const friend = allies(enemy, { filter: u => api.meta(u)?.members?.includes(SHIELDLINE) })[0];
      if (friend && api.take(enemy, '碎冰号令', { cooldown: 6 })) api.encourage(enemy, friend, '碎冰号令');
    },
  });
  api.onTrait('enemy_10124_uashld_2', {
    blocked({ enemy }) {
      if (!first(enemy, '侧翼盾墙')) return;
      const friend = allies(enemy)[0];
      if (!friend) return;
      shield(enemy, friend, '侧翼盾墙', 12, 4);
      if (!isRanged(friend)) return;
      if (!nextAttacks.has(friend)) {
        const original = friend.profile?.rangeBonus;
        friend.profile = { ...friend.profile, rangeBonus(b, unit) {
          return (original?.call(this, b, unit) ?? 0) + (nextAttacks.get(unit) > b.time ? 0.5 : 0);
        } };
      }
      nextAttacks.set(friend, battle.time + 4);
    },
  });
  function consumeRange(enemy) {
    if (nextAttacks.has(enemy)) nextAttacks.set(enemy, 0);
  }
  api.on('attack', ({ enemy, isSkill, targets }) => {
    if (!isSkill && targets?.length) consumeRange(enemy);
  });
  api.on('native', ({ enemy, kind }) => {
    if (kind === 'quickCrossbowCast') consumeRange(enemy);
  });
}

function installAirstrike(api, { first, shield, allies, counterpart, areaHas }) {
  const { battle } = api;
  const escorts = new Set();
  const frosts = new Set();
  const escorted = new WeakMap();
  api.onTrait('enemy_1005_yokai', {
    move({ enemy }) {
      if (!isFlying(enemy)) return;
      const target = api.foes(enemy, { radius: 1 })[0];
      if (target && first(enemy, '无声测绘')) api.calibrate(enemy, target, 6, { extendBy: 2 });
    },
  });
  api.onTrait('enemy_1041_lazerd', {
    hit({ enemy, target, dmg }) {
      if (!nativeAttack(dmg) || !api.calibration(enemy, target)) return;
      const other = api.foes(enemy, { center: target, radius: 1, filter: u => u !== target })[0];
      if (other && api.take(enemy, '沿线电弧', { cooldown: 4 })) api.extra(enemy, other, 0.35, 'arts', '沿线电弧');
    },
  });
  api.onTrait('enemy_1042_frostd', {
    spawn({ enemy }) {
      const target = api.foes(enemy)[0];
      if (target) api.calibrate(enemy, target, 5);
      frosts.add(enemy);
    },
  });
  api.onTrait('enemy_1017_defdrn', { spawn({ enemy }) { escorts.add(enemy); } });
  api.on('tick', () => {
    for (const enemy of escorts) {
      if (!api.onField(enemy)) { escorts.delete(enemy); continue; }
      const friend = allies(enemy, { radius: 2, filter: u => isFlying(u) && counterpart(enemy, u) })[0];
      if (!friend || !first(enemy, '护航编队')) continue;
      escorts.delete(enemy);
      shield(enemy, friend, '护航编队', 10, 4);
      let defenders = escorted.get(friend);
      if (!defenders) escorted.set(friend, defenders = []);
      defenders.push(enemy);
    }
  });
  battle.on('damageApplying', ctx => {
    if (!frosts.size || !isOp(ctx.source) || !normalAttack(ctx.dmg) || !api.native(ctx.target) || !isFlying(ctx.target)) return;
    for (const enemy of frosts) {
      if (!api.onField(enemy)) { frosts.delete(enemy); continue; }
      if (!api.sameLane(enemy, ctx.target) || !areaHas(enemy, 2, api.calibration)) continue;
      if (allies(enemy, { filter: isFlying })[0] !== ctx.target) continue;
      ctx.amount *= 0.88;
      api.note(enemy, '空降冷区', { target: ctx.target.id, reduction: 0.12 });
      break;
    }
  });
  function escortReturn(enemy, target) {
    const defenders = escorted.get(enemy);
    if (!defenders?.length || !api.calibration(enemy, target)) return;
    escorted.delete(enemy);
    for (const guard of defenders) if (api.onField(guard)) shield(guard, guard, '护航编队', 10, 4);
  }
  api.on('hit', ({ enemy, target, dmg }) => { if (nativeAttack(dmg)) escortReturn(enemy, target); });
  api.on('native', ({ enemy, kind, target }) => { if (kind === 'shellHit') escortReturn(enemy, target); });
  api.onTrait('enemy_1040_bombd', {
    native({ enemy, kind, pos, targets }) {
      if (kind !== 'bombdLanding' || !first(enemy, '航弹报点')) return;
      api.calibrate(enemy, pos, 6);
      if (targets[0]) api.buff(enemy, targets[0], '航弹报点', 3, { aspd: -12 });
    },
  });
  api.onTrait('enemy_1112_emppnt', {
    native({ enemy, kind, target }) {
      if (kind !== 'shellHit' || !isOp(target)) return;
      const record = api.calibration(enemy, target);
      if (!record || !api.take(enemy, '引导弹幕', { cooldown: 6 })) return;
      const { pos } = record;
      battle.after(1, () => {
        for (const u of api.foes(enemy, { center: pos, radius: 1 })) api.extra(enemy, u, 0.35, 'phys', '引导弹幕');
      });
    },
  });
}



function installBudding(api, { first, shield, allies }) {
  const { battle } = api;
  const nests = new Map();
  const keyAt = (enemy, pos) => JSON.stringify([api.lane(enemy), pos.x, pos.y]);
  api.onTrait('enemy_1131_sbeast', {
    spawnChild({ enemy, child, offspringKind }) {
      if (offspringKind !== 'split' && offspringKind !== 'death') return;
      const friend = allies(enemy, { center: child, includeSelf: true, filter: injured })[0];
      if (friend && api.take(enemy, '雏群护母', { cooldown: 6 })) api.heal(enemy, friend, 0.07, '雏群护母');
    },
  });
  api.onTrait('enemy_1132_sarchn', {
    death({ enemy, reason }) {
      if (reason !== 'killed' || !first(enemy, '蛛壳育床')) return;
      const pos = api.cell(enemy);
      const key = keyAt(enemy, pos);
      const nest = { enemy, until: battle.time + 4 };
      nests.set(key, nest);
      api.note(enemy, '蛛壳育床', { ...pos, duration: 4 });
      placeTileFx(battle, 'buddingNest:' + key, 'invasionBuddingNest', pos.x, pos.y, 0, 4);
      battle.fx('zone', { ...pos, dur: 4, r: 0.49, kind: 'invasionBuddingNest', key: 'buddingNest:' + key, tileFx: true });
      battle.after(4, () => { if (nests.get(key) === nest) nests.delete(key); });
    },
  });
  function enterNest({ enemy, to = api.cell(enemy) }) {
    if (!api.native(enemy)) return;
    const key = keyAt(enemy, to);
    const nest = nests.get(key);
    if (!nest || nest.enemy === enemy || nest.until <= battle.time + EPSILON) return;
    nests.delete(key);
    api.heal(nest.enemy, enemy, 0.10, '蛛壳育床');
  }
  api.on('enterCell', enterNest);
  api.on('spawn', enterNest);
  api.onTrait('enemy_1133_harchn', {
    spawnChild({ enemy, child, offspringKind }) {
      if (offspringKind !== 'split' || !api.onField(enemy)) return;
      const friend = allies(enemy, { center: child, filter: injured })[0];
      if (!friend || !api.take(enemy, '活体巢卫', { cooldown: 6 })) return;
      if (friend.s.shield > 0) api.heal(enemy, friend, 0.05, '活体巢卫');
      else shield(enemy, friend, '活体巢卫', 8, 3);
    },
  });
  function protectSplit({ enemy, source, dmg }) {
    if (!isOp(source) || !direct(dmg)) return;
    const child = weakest(allies(enemy, { radius: 1, offspring: true, filter: u => api.meta(u)?.offspringKind === 'split' }));
    if (child && api.take(enemy, '幼体庇护', { cooldown: 4 })) shield(enemy, child, '幼体庇护', 20, 4);
  }
  api.onTrait('enemy_10127_rkmbst_2', { hurt: protectSplit, shieldAbsorb: protectSplit });
}

function installDublinn(api, { first, shield, allies, emberAt, embersNear, adjacentEmbers, movingStep }) {
  const { battle } = api;
  const hounds = new Map();
  const phalanxes = new Map();
  const vanguards = new WeakMap();
  const strikeByGuard = new WeakMap();
  api.onTrait('enemy_1165_duhond', {
    spawn({ enemy }) { hounds.set(enemy, battle.time); },
    blocked({ enemy, blocker, travel }) {
      hounds.set(enemy, battle.time);
      if (travel.total + EPSILON < 2 || !first(enemy, '焦痕引线')) return;
      hounds.delete(enemy);
      api.ember(enemy, blocker);
    },
  });
  api.on('tick', () => {
    for (const [enemy, since] of hounds) {
      if (!api.onField(enemy)) { hounds.delete(enemy); continue; }
      if (isBlocked(enemy)) { hounds.set(enemy, battle.time); continue; }
      if (battle.time + EPSILON < since + 6) continue;
      const target = api.foes(enemy)[0];
      if (!target) continue;
      hounds.delete(enemy);
      if (first(enemy, '焦痕引线')) api.ember(enemy, target);
    }
    for (const [enemy, previous] of phalanxes) {
      if (!api.onField(enemy)) { phalanxes.delete(enemy); continue; }
      const neighbors = allies(enemy, { radius: 1 });
      phalanxes.set(enemy, new Set(neighbors));
      if (!neighbors.some(friend => !previous.has(friend))) continue;
      const friend = weakest(neighbors);
      if (api.take(enemy, '结阵向前', { cooldown: 8 })) shield(enemy, friend, '结阵向前', adjacentEmbers(enemy) ? 13 : 9, 4);
    }
  });
  api.onTrait('enemy_1166_dusbr', {
    move({ enemy, travel }) {
      if (!movingStep(enemy, travel, '潜伏测位', 2)) return;
      const target = api.foes(enemy)[0];
      if (!target || !api.take(enemy, '潜伏测位', { cooldown: 6 })) return;
      api.mark(enemy, target, '潜伏测位');
      if (embersNear(enemy, 2)) shield(enemy, enemy, '潜伏测位', 8, 4);
    },
  });
  api.onTrait('enemy_1288_duskls', {
    hit({ enemy, target, normal }) {
      if (normal && emberAt(enemy, api.cell(target)) && api.take(enemy, '借火攻垒', { cooldown: 5, scope: 'target', target })) {
        api.extra(enemy, target, 0.35, 'arts', '借火攻垒');
      }
    },
    form({ enemy, form }) {
      if (form === 'husk' && first(enemy, '借火攻垒:余烬')) api.ember(enemy, api.cell(enemy));
    },
  });
  api.onTrait('enemy_1168_dumage', {
    hit({ enemy, target, normal }) {
      if (!normal || !api.hasMark(enemy, target) || !api.take(enemy, '折光弹', { cooldown: 6 })) return;
      if (emberAt(enemy, api.cell(target))) api.buff(enemy, target, '折光弹', 3, { resFlat: -8 });
      else api.ember(enemy, target);
    },
  });
  api.onTrait('enemy_1169_duphlx', { spawn({ enemy }) { phalanxes.set(enemy, new Set()); } });
  function armVanguard(enemy, dmg) {
    if (dmg?.type !== 'arts' || dmg.tags?.includes(EXTRA) || !first(enemy, '迎法盾击')) return;
    const state = vanguards.get(enemy) ?? {};
    state.pending = true;
    vanguards.set(enemy, state);
  }
  api.onTrait('enemy_1170_dushld', {
    hurt({ enemy, dmg }) { armVanguard(enemy, dmg); },
    shieldAbsorb({ enemy, dmg }) {
      const state = vanguards.get(enemy) ?? {};
      state.absorbed = true;
      vanguards.set(enemy, state);
      armVanguard(enemy, dmg);
    },
    hit({ enemy, target, normal }) {
      const state = vanguards.get(enemy);
      if (!normal || !state?.pending) return;
      state.pending = false;
      api.mark(enemy, target, '迎法盾击');
      if (state.absorbed) api.extra(enemy, target, 0.35, 'phys', '迎法盾击');
    },
  });
  function protectGuard(enemy) {
    if (!first(enemy, '火后重整')) return;
    const friend = allies(enemy)[0];
    if (friend) shield(enemy, friend, '火后重整', 12, 4);
    if (adjacentEmbers(enemy)) api.heal(enemy, enemy, 0.08, '火后重整');
  }
  api.onTrait('enemy_1292_duskld', {
    hp({ enemy, delta }) {
      if (delta < 0 && api.onField(enemy) && enemy.hpRatio < 0.4 && enemy.hp - delta >= enemy.s.maxHp * 0.4) protectGuard(enemy);
    },
    revive({ enemy }) { protectGuard(enemy); },
  });
  api.onTrait('enemy_1174_duholy', {
    hurt({ enemy, source, dmg }) {
      if (!isOp(source) || !direct(dmg)) return;
      const friend = allies(enemy, { radius: 2, filter: enemyStealthed })[0];
      if (!friend || !api.take(enemy, '卫队传讯', { cooldown: 5 })) return;
      shield(enemy, friend, '卫队传讯', 10, 4);
      api.mark(enemy, source, '卫队传讯');
    },
  });
  api.onTrait('enemy_1175_dushdo_2', {
    stealth({ enemy, stealthed }) {
      if (stealthed || !first(enemy, '烟中剔刃')) return;
      api.ember(enemy, enemy.blockedBy || api.cell(enemy));
      const friend = allies(enemy, { radius: 2, filter: u => api.meta(u).species === 'enemy_1174_duholy' })[0];
      if (friend) strikeByGuard.set(enemy, true);
    },
    hit({ enemy, target, normal }) {
      if (!normal || !strikeByGuard.get(enemy)) return;
      strikeByGuard.delete(enemy);
      api.extra(enemy, target, 0.45, 'phys', '烟中剔刃');
    },
  });
}

function installHounds(api, { first, allies }) {
  const { battle } = api;
  const visited = new Set();
  const tracking = new Set();
  const isHound = unit => {
    const species = api.meta(unit)?.species;
    return species === 'enemy_1000_gopro_2' || species === 'enemy_1325_cbgpro';
  };
  const tileKey = (enemy, pos) => JSON.stringify([api.lane(enemy), pos.x, pos.y]);
  api.on('spawn', ({ enemy }) => { if (api.native(enemy)) visited.add(tileKey(enemy, api.cell(enemy))); });
  api.on('enterCell', ({ enemy, from, to }) => {
    if (!api.native(enemy)) return;
    const key = tileKey(enemy, to);
    if (visited.has(key)) return;
    visited.add(key);
    api.emit('firstEnterCell', { enemy, from, to });
  });
  api.onTrait('enemy_1000_gopro_2', {
    firstEnterCell({ enemy, from, to }) {
      const dx = to.x - from.x, dy = to.y - from.y;
      const target = api.foes(enemy, { radius: 2, filter: u => {
        const pos = api.cell(u);
        return (pos.x - to.x) * dx + (pos.y - to.y) * dy > 0;
      } })[0];
      if (!target || !first(enemy, '探路短吠')) return;
      api.mark(enemy, target, '探路短吠');
      const friend = allies(enemy, { filter: isHound })[0];
      if (friend) api.moveSpeed(enemy, friend, 0.15, 2, '探路短吠');
    },
  });
  function observeBoosts(enemy) {
    const state = api.entityState(enemy);
    const boosters = enemy.buffs.filter(buff => buff.source !== enemy && api.sameLane(enemy, buff.source) && buff.mods?.moveMul > 1);
    const previous = state.houndsBoosters ?? new Map();
    const current = new Map();
    for (const buff of boosters) {
      const end = battle.time + buff.timeLeft;
      if ((previous.get(buff) ?? -Infinity) < end - EPSILON) state.houndsBoost = true;
      current.set(buff, end);
    }
    state.houndsBoosters = current;
    return state;
  }
  api.onTrait('enemy_1325_cbgpro', {
    spawn({ enemy }) { tracking.add(enemy); },
    hit({ enemy, target, normal }) {
      if (!normal) return;
      const state = observeBoosts(enemy);
      if (!state.houndsBoost) return;
      state.houndsBoost = false;
      if (!api.take(enemy, '循声压阵', { cooldown: 5 })) return;
      api.extra(enemy, target, 0.30, 'phys', '循声压阵');
      if (!api.hasMark(enemy, target)) return;
      const friend = allies(enemy, { filter: isHound })[0];
      if (friend) api.heal(enemy, friend, 0.06, '循声压阵');
    },
  });
  api.on('tick', () => {
    for (const enemy of tracking) {
      if (!api.onField(enemy)) { tracking.delete(enemy); continue; }
      observeBoosts(enemy);
    }
  });
}



function installEnsemble(api, { first, shield, allies, encouraged }) {
  const { battle } = api;
  const drummers = new Set();
  const clarinets = new Map();
  const doubleHits = new WeakMap();
  const beatDamage = new WeakMap();
  const isMusician = unit => api.meta(unit)?.members?.includes(ENSEMBLE)
    || /^enemy_137[356]_ltn/.test(api.meta(unit)?.species ?? '');
  const musicians = (enemy, options = {}) => allies(enemy, { ...options, filter: isMusician });
  api.onTrait('enemy_1373_ltnhor', {
    attack({ enemy }) {
      if (!first(enemy, '弱拍起奏')) return;
      const friend = musicians(enemy)[0];
      if (!friend) return;
      if (encouraged(friend)) api.heal(enemy, friend, 0.06, '弱拍起奏');
      else api.encourage(enemy, friend, '弱拍起奏');
    },
  });
  function heardBoth(enemy, target, dmg, key, cooldown) {
    if (!dmg?.isAttack || !dmg.attackId) return null;
    let record = doubleHits.get(enemy);
    if (record?.id !== dmg.attackId) {
      record = { id: dmg.attackId, targets: new Set() };
      doubleHits.set(enemy, record);
    }
    record.targets.add(target);
    if (record.targets.size !== 2 || record.triggered) return null;
    record.triggered = true;
    if (!api.take(enemy, key, { cooldown })) return null;
    return [...record.targets].sort((a, b) => api.distance(enemy, a) - api.distance(enemy, b) || byArrival(a, b));
  }
  api.onTrait('enemy_1373_ltnhor_2', {
    hit({ enemy, target, dmg }) {
      const targets = heardBoth(enemy, target, dmg, '双声应答', 5);
      if (!targets) return;
      api.mark(enemy, targets[0], '双声应答');
      if (encouraged(enemy)) api.mark(enemy, targets[1], '双声应答');
    },
  });
  api.onTrait('enemy_1376_ltndru', { spawn({ enemy }) { drummers.add(enemy); } });
  api.on('tick', () => {
    for (const enemy of drummers) {
      if (!api.onField(enemy)) { drummers.delete(enemy); continue; }
      const friend = musicians(enemy, { radius: 2 })[0];
      if (!friend || !first(enemy, '近路响鼓')) continue;
      drummers.delete(enemy);
      api.encourage(enemy, friend, '近路响鼓');
      if (isRanged(friend)) beatDamage.set(friend, { until: battle.time + 4 });
    }
    for (const [enemy, since] of clarinets) {
      if (!api.onField(enemy)) { clarinets.delete(enemy); continue; }
      if (isBlocked(enemy)) clarinets.set(enemy, null);
      else if (since === null) clarinets.set(enemy, battle.time);
    }
  });
  battle.on('damageApplying', ctx => {
    const { source, dmg } = ctx;
    const beat = beatDamage.get(source);
    if (!beat || !normalAttack(dmg)) return;
    if (beat.attackId != null ? beat.attackId !== dmg.attackId : beat.until <= battle.time + EPSILON) {
      beatDamage.delete(source);
      return;
    }
    if (dmg.attackId) beat.attackId = dmg.attackId;
    else beatDamage.delete(source);
    ctx.amount *= 1.15;
    api.note(source, '近路响鼓', { target: ctx.target.id });
  });
  api.onTrait('enemy_1375_ltnclr', {
    spawn({ enemy }) { clarinets.set(enemy, battle.time); },
    blocked({ enemy }) { clarinets.set(enemy, null); },
    attack({ enemy }) {
      const since = clarinets.get(enemy);
      if (isBlocked(enemy) || since == null || battle.time + EPSILON < since + 3) return;
      const friend = musicians(enemy)[0];
      if (!friend || !api.take(enemy, '延音回护', { cooldown: 6 })) return;
      clarinets.set(enemy, battle.time);
      shield(enemy, friend, '延音回护', 8, 4);
    },
  });
  api.onTrait('enemy_1375_ltnclr_2', {
    hit({ enemy, target, normal }) {
      if (!normal || !encouraged(enemy) || !api.take(enemy, '重音休止', { cooldown: 5 })) return;
      api.buff(enemy, target, '重音休止', 3, { aspd: -20 });
      if (api.hasMark(enemy, target)) api.extra(enemy, target, 0.25, 'arts', '重音休止');
    },
  });
  api.onTrait('enemy_1376_ltndru_2', {
    hit({ enemy, target, dmg }) {
      if (!heardBoth(enemy, target, dmg, '余音不绝', 6)) return;
      const friend = weakest(allies(enemy, { radius: 2 }));
      if (!friend) return;
      api.heal(enemy, friend, 0.08, '余音不绝');
      if (encouraged(enemy)) api.moveSpeed(enemy, friend, 0.20, 3, '余音不绝');
    },
  });
}

function installSimulant(api, { first, shield, allies }) {
  const { battle } = api;
  const isExperiment = unit => api.meta(unit)?.members?.includes(SIMULANT)
    || /^enemy_90(?:06_actoxi|08_acbunn|10_acpupp|11_acrefr|31_acrefd|40_accrit|09_acfort|34_acblk|39_acrefm|07_acelem|22_acdumm)$/.test(api.meta(unit)?.species ?? '');
  const suppressStrike = new WeakMap();
  const infections = new WeakMap();
  const toxins = new Set();
  const knockedBy = new WeakMap();
  api.onTrait('enemy_9006_actoxi', {
    death({ enemy, killer, reason }) {
      if (reason !== 'killed' || !isOp(killer) || !first(enemy, '裂口试剂')) return;
      if (api.calibrate(enemy, killer, 5, { data: { toxic: true } })) toxins.add(enemy);
    },
  });
  api.onTrait('enemy_9008_acbunn', {
    hit({ enemy, target, dmg }) {
      if (!nativeAttack(dmg) || !enemyStealthed(enemy) || !api.calibration(enemy, target)) return;
      const friend = allies(enemy, { filter: isExperiment })[0];
      if (friend && api.take(enemy, '三点穿测', { cooldown: 4 })) api.heal(enemy, friend, 0.05, '三点穿测');
    },
  });
  api.onTrait('enemy_9010_acpupp', {
    hp({ enemy, source, credit, delta }) {
      const killer = source ?? credit;
      if (delta < 0 && enemy.hp <= 0 && isOp(killer)) knockedBy.set(enemy, killer);
    },
    revive({ enemy }) {
      if (!first(enemy, '再生样本:复活')) return;
      const friend = allies(enemy)[0];
      if (friend) api.heal(enemy, friend, 0.10, '再生样本');
    },
  });
  battle.on('enemyReborn', ({ enemy }) => {
    if (!api.native(enemy) || api.meta(enemy).species !== 'enemy_9010_acpupp' || !api.meta(enemy).trait
      || !first(enemy, '再生样本:转形')) return;
    const killer = knockedBy.get(enemy);
    if (killer) api.calibrate(enemy, killer, 6);
  });
  api.onTrait('enemy_9031_acrefd', {
    death({ enemy, killer, reason }) {
      if (reason !== 'killed' || !first(enemy, '镜面遗赠')) return;
      const friend = allies(enemy)[0];
      if (friend) shield(enemy, friend, '镜面遗赠', 12, 4);
      if (isOp(killer)) api.calibrate(enemy, killer, 5);
    },
  });
  api.onTrait('enemy_9040_accrit', {
    hit({ enemy, target, dmg }) {
      if (!nativeAttack(dmg) || !first(enemy, '剪除组织', { scope: 'target', target })) return;
      if (api.calibration(enemy, target)) api.buff(enemy, target, '剪除组织', 4, { aspd: -15 });
    },
  });
  api.onTrait('enemy_9009_acfort', {
    spawn({ enemy }) {
      if (!first(enemy, '空投记录:入场')) return;
      const target = api.foes(enemy)[0];
      if (target) api.calibrate(enemy, target, 5);
    },
    hit({ enemy, target, tags }) {
      if (!tags?.includes('nativeBlackCloudAmmo') || !api.calibration(enemy, target) || !first(enemy, '空投记录')) return;
      const friend = allies(enemy, { filter: isFlying })[0];
      if (friend) shield(enemy, friend, '空投记录', 10, 4);
    },
  });
  api.onTrait('enemy_9034_acblk', {
    stealth({ enemy, stealthed }) {
      if (stealthed || !first(enemy, '影缝')) return;
      const target = enemy.blockedBy || api.foes(enemy)[0];
      if (target) api.calibrate(enemy, target, 6);
    },
  });
  api.onTrait('enemy_9039_acrefm', {
    hurt({ enemy, source, dmg }) {
      if (!isOp(source) || dmg.type !== 'arts' || !direct(dmg) || !api.calibration(enemy, source)
        || !first(enemy, '法术回读', { scope: 'target', target: source })) return;
      suppressStrike.set(source, { enemy, until: battle.time + 4 });
    },
  });
  battle.on('damageApplying', ctx => {
    const { source, dmg } = ctx;
    const suppressed = suppressStrike.get(source);
    if (suppressed && suppressed.until > battle.time && ctx.amount > 0 && normalAttack(dmg)) {
      suppressStrike.delete(source);
      ctx.amount *= 0.80;
      api.note(suppressed.enemy, '法术回读', { target: source.id });
    }
  });
  api.onTrait('enemy_9011_acrefr', {
    damageApplying(ctx) {
      const { enemy, source, dmg } = ctx;
      if (!isOp(source) || !enemy.findBuff('ab:refraction') || dmg.type !== 'arts' || !direct(dmg)
        || !(ctx.amount > 0) || !first(enemy, '反光记录')) return;
      ctx.amount *= 0.80;
      api.calibrate(enemy, source, 6);
    },
  });
  api.onTrait('enemy_9007_acelem', {
    native({ enemy, kind, target }) {
      if (kind !== 'parasiteAttached' || !isOp(target)) return;
      api.calibrate(enemy, target, 5);
      let samples = infections.get(target);
      if (!samples) infections.set(target, samples = new Set());
      samples.add(enemy);
    },
  });
  battle.on('invasionDamageSettled', ({ source, credit, target, dmg }) => {
    if (!isOp(target) || !dot(dmg) || !api.onField(target)) return;
    const dealer = source ?? credit;
    for (const enemy of infections.get(target) ?? []) {
      if (dealer === enemy || (api.meta(dealer) && !api.sameLane(enemy, dealer)) || !api.onField(enemy)
        || target.findBuff('ab:parasite')?.data?.src !== enemy
        || !first(enemy, '淤痕留样', { scope: 'target', target })) continue;
      api.extra(enemy, target, 0.30, 'arts', '淤痕留样');
    }
    for (const enemy of toxins) {
      const record = api.calibration(enemy, target);
      if (record?.source !== enemy || !record.data?.toxic || (api.meta(dealer) && !api.sameLane(enemy, dealer))) continue;
      record.data.toxic = false;
      toxins.delete(enemy);
      api.buff(enemy, target, '裂口试剂', 3, { healingTakenMul: 0.70 });
    }
  });
  api.on('calibrationEnd', ({ record, reason }) => {
    if (reason !== 'refresh' && record.data?.toxic) toxins.delete(record.source);
  });
  api.onTrait('enemy_9022_acdumm', {
    hit({ enemy, target, normal }) {
      if (!normal || !api.calibration(enemy, target) || !api.take(enemy, '读谱瞄准', { cooldown: 5 })) return;
      api.extra(enemy, target, 0.30, 'arts', '读谱瞄准');
      const friend = allies(enemy, { radius: 1 })[0];
      if (friend) api.heal(enemy, friend, 0.04, '读谱瞄准');
    },
  });
}

