import { drawInvasionZone } from './invasionEffects.js';

const BOND = {
  convoy: 'mon_v2_convoy', carnival: 'mon_v2_carnival', sankta: 'mon_v2_sankta',
  theater: 'mon_v2_theater', jailbreak: 'mon_v2_jailbreak', relief: 'mon_v2_relief',
  delegation: 'mon_v2_delegation', rhine: 'mon_v2_rhine', navigation: 'mon_v2_navigation',
  pathfinder: 'mon_v2_pathfinder',
};
const EPSILON = 1e-8;
const lowHealth = unit => unit.hp < unit.s.maxHp / 2;
const aliveBelowHalf = (api, unit) => api.onField(unit) && lowHealth(unit);
const normalAttack = dmg => dmg?.isAttack && !dmg.isSkill && dmg.attackType === 'NORMAL'
  && !dmg.tags?.includes('invasionCameraRepeat');
const directHit = dmg => !!dmg && !dmg.sourceless && dmg.attackType !== 'BUFF';
const mark = (api, unit, target, name) => api.mark(unit, target, name);

function lowest(units) {
  return units.reduce((best, unit) => !best || unit.hp / unit.s.maxHp < best.hp / best.s.maxHp ? unit : best, null);
}

function nearbyLowest(api, source, radius) {
  return lowest(api.allies(source, { radius }));
}

function ward(api, source, target, name, fraction, duration, opts) {
  if (target) return api.shield(source, target, name, target.s.maxHp * fraction, duration, opts);
  return null;
}

function orthogonal(api, point, unit, radius = 1) {
  const c = api.cell(unit);
  return Math.abs(c.x - point.x) + Math.abs(c.y - point.y) <= radius;
}

function crossTargets(api, source, target) {
  const center = api.cell(target);
  return api.foes(source, { filter: unit => unit !== target && orthogonal(api, center, unit) });
}

function behind(api, source, radius = Infinity) {
  const travel = api.route(source);
  const direction = travel.dx == null ? null : { x: travel.dx, y: travel.dy };
  const route = source.route;
  const waypoint = route?.pts?.[route.ptIdx];
  const leg = route?.legs?.slice(route.legIdx).find(candidate => candidate.t === 'move');
  const dx = direction?.x ?? (waypoint?.x ?? leg?.c ?? source.x) - source.x;
  const dy = direction?.y ?? (waypoint?.y ?? leg?.r ?? source.y) - source.y;
  return api.allies(source, { radius, filter: unit => (unit.x - source.x) * dx + (unit.y - source.y) * dy < -EPSILON });
}

function travelled(api, enemy, key, total, distance) {
  const state = api.entityState(enemy);
  const previous = state[key] ?? 0;
  if (total + EPSILON < previous + distance) return false;
  state[key] = previous + distance;
  return true;
}

function eventOnce(api, unit, effect) {
  return api.take(unit, effect, { limit: 1 });
}

function operatorShieldGrowth(api, source) {
  return ({ source: hitter, credit, amount }) => {
    if ((hitter ?? credit)?.kind === 'op' && amount > 0) api.credit(source);
  };
}

function makeArea(api, groups, source, position, duration, max, style) {
  const { battle } = api;
  const key = api.lane(source);
  const present = groups.get(key)?.filter(area => area.until > battle.time + EPSILON) ?? [];
  const index = style.uniqueTile ? present.findIndex(({ position: p }) => p.x === position.x && p.y === position.y) : -1;
  if (max <= 0 || duration <= 0) return null;
  const reusable = index >= 0 ? present.splice(index, 1)[0] : present.length >= max ? present.shift() : null;
  while (present.length >= max) present.shift();
  let slot = reusable?.slot ?? (max === Infinity ? source.id : 0);
  while (!reusable && present.some(area => area.slot === slot)) slot++;
  const area = { source, position, until: battle.time + duration, slot };
  present.push(area);
  groups.set(key, present);
  drawInvasionZone(battle, position.y, position.x, style.radius, 0.45, duration, style.name, key + ':' + slot);
  return area;
}

function covering(api, groups, unit, radius) {
  return groups.get(api.lane(unit))?.filter(area => area.until > api.battle.time + EPSILON
    && orthogonal(api, area.position, unit, radius)) ?? [];
}

function installConvoy(api) {
  api.onBond(BOND.convoy, {
    move({ enemy, travel }) {
      const v = (name, fallback) => api.value(enemy, BOND.convoy, name, fallback);
      const distance = v('moveTiles', 2);
      if (!(distance > 0) || !travelled(api, enemy, 'convoyDistance', travel.total, distance)) return;
      const friend = api.allies(enemy, { filter: unit => api.tier(unit, BOND.convoy) > 0 })[0];
      if (friend && api.take(enemy, '鸭爵金币', { cooldown: v('cooldown', 6) })) {
        ward(api, enemy, friend, '鸭爵金币', v('shieldPct', 8) / 100, v('shieldSeconds', 4));
      }
    },
  });
  api.onTrait('enemy_2034_sythef', {
    native({ enemy, target, key, status, dmg }) {
      if (key !== 'onHitStatus' || target?.kind !== 'op' || status !== 'stun' || !normalAttack(dmg)
        || !api.take(enemy, '惊险脱身', { cooldown: 7 })) return;
      api.moveSpeed(enemy, enemy, 0.25, 3, '惊险脱身');
      const friend = behind(api, enemy)[0];
      if (friend) api.moveSpeed(enemy, friend, 0.25, 3, '惊险脱身');
    },
  });
  api.onTrait('enemy_2001_duckmi', {
    hurt({ enemy, dmg }) {
      if (!directHit(dmg) || !eventOnce(api, enemy, '急件受击')) return;
      api.state(enemy).duckHitAt = api.route(enemy).total;
      api.state(enemy).duckHitEntity = enemy;
    },
    move({ enemy, travel }) {
      const state = api.state(enemy);
      if (state.duckHitEntity !== enemy || travel.total + EPSILON < state.duckHitAt + 1
        || !eventOnce(api, enemy, '急件先行')) return;
      api.heal(enemy, api.allies(enemy)[0] ?? enemy, 0.06, '急件先行');
    },
  });
  api.onTrait('enemy_2002_bearmi', {
    blocked({ enemy }) {
      if (!eventOnce(api, enemy, '压阵保镖')) return;
      const recipient = lowest(behind(api, enemy, 2)) ?? enemy;
      const growth = api.growth(enemy);
      ward(api, enemy, recipient, '压阵保镖', growth > 0 ? 0.15 : 0.12, 5, {
        onAbsorb: operatorShieldGrowth(api, enemy),
        onBreak: growth > 1 && recipient !== enemy
          ? () => ward(api, enemy, enemy, '压阵保镖回授', 0.07, 3, { transferred: true })
          : undefined,
      });
    },
  });
  api.onTrait('enemy_2085_skzjxd', {
    spawn({ enemy }) { ward(api, enemy, enemy, '随车保单', 0.08, 5); },
    shieldBreak({ enemy }) {
      const friend = api.allies(enemy)[0];
      if (friend && api.take(enemy, '随车保单', { cooldown: 8 })) api.moveSpeed(enemy, friend, 0.30, 3, '随车保单');
    },
  });
}

function installCarnival(api) {
  function cheer(enemy) {
    if (!eventOnce(api, enemy, '狂欢节')) return;
    const radius = api.value(enemy, BOND.carnival, 'radius', 2);
    for (const friend of api.allies(enemy, { radius, includeSelf: true, filter: unit => api.tier(unit, BOND.carnival) > 0 })) {
      api.encourage(enemy, friend, '狂欢节');
    }
  }

  api.onBond(BOND.carnival, {
    stealth({ enemy, stealthed }) { if (!stealthed) cheer(enemy); },
    death({ enemy, reason }) { if (reason === 'killed') cheer(enemy); },
  });
  api.onTrait('enemy_10040_cnvbln', {
    death({ enemy, reason }) {
      if (reason !== 'killed' || !eventOnce(api, enemy, '压轴烟花')) return;
      ward(api, enemy, nearbyLowest(api, enemy, 2), '压轴烟花', 0.10, 5);
      mark(api, enemy, api.foes(enemy, { radius: 2 })[0], '压轴烟花');
    },
  });
  function premiere(enemy) {
    const target = api.foes(enemy)[0];
    if (!target || !eventOnce(api, enemy, '揭幕刺击')) return;
    mark(api, enemy, target, '揭幕刺击');
    api.buff(enemy, target, '揭幕刺击', 4, { defMul: 0.85 });
  }

  api.onTrait('enemy_10031_cnvsld', {
    blocked({ enemy }) { premiere(enemy); },
    stealth({ enemy, stealthed }) { if (!stealthed) premiere(enemy); },
  });
  function encore(enemy) {
    const foes = api.foes(enemy, { radius: 2 });
    const target = foes.find(unit => api.hasMark(enemy, unit)) ?? foes[0];
    if (!target || !api.take(enemy, '返场强拍', { cooldown: 6 })) return;
    for (const foe of [target, ...crossTargets(api, enemy, target)]) api.extra(enemy, foe, 0.55, 'arts', '返场强拍');
  }

  api.onTrait('enemy_10034_cnvsax', {
    encourage({ enemy }) { encore(enemy); },
    stealth({ enemy, stealthed }) { if (!stealthed && eventOnce(api, enemy, '返场失匿')) encore(enemy); },
  });
}

function installSankta(api) {
  const { battle } = api;
  api.on('hurt', event => { event.sanktaLowHp = aliveBelowHalf(api, event.enemy); });
  api.onBond(BOND.sankta, {
    hurt({ enemy, source, sanktaLowHp }) {
      const v = (name, fallback) => api.value(enemy, BOND.sankta, name, fallback);
      if (source?.kind !== 'op' || !sanktaLowHp || !api.take(enemy, '萨科塔', { cooldown: v('cooldown', 8) })) return;
      const radius = v('radius', 2);
      for (const unit of api.allies(enemy, { radius, includeSelf: true, filter: u => api.tier(u, BOND.sankta) > 0 })) {
        api.heal(enemy, unit, v('healPct', 6) / 100, '萨科塔');
      }
    },
  });
  api.onTrait('enemy_10083_hlbird', {
    hurt({ enemy, sanktaLowHp }) {
      if (!sanktaLowHp || !eventOnce(api, enemy, '护翼合拢')) return;
      ward(api, enemy, enemy, '护翼合拢', 0.12, 5);
      ward(api, enemy, nearbyLowest(api, enemy, 2), '护翼合拢', 0.12, 5);
    },
  });
  api.onTrait('enemy_10084_hlegle', {
    hit({ enemy, target, normal }) {
      if (!normal || !(enemy.s.shield > 0 || enemy.s.shieldHits > 0 || lowHealth(enemy))
        || !api.take(enemy, '俯视点名', { cooldown: 6 })) return;
      mark(api, enemy, target, '俯视点名');
      api.buff(enemy, target, '俯视点名', 4, { aspd: -12 });
    },
  });
  api.onTrait('enemy_10087_hlchgr', {
    blocked({ enemy, blocker }) {
      if (blocker?.kind === 'op' && eventOnce(api, enemy, '应答齐射阻挡')) mark(api, enemy, blocker, '应答齐射');
    },
    hit({ enemy, target, normal }) {
      const ammo = enemy.profile.invasionMagazine;
      if (normal && ammo?.left < ammo.capacity && api.hasMark(enemy, target)
        && api.take(enemy, '应答齐射弹药', { cooldown: 8 })) ammo.refill();
    },
  });
  function prayer(enemy) {
    if (!api.onField(enemy) || !eventOnce(api, enemy, '止惧祷词')) return;
    for (const unit of api.allies(enemy, { radius: 2, includeSelf: true })) {
      api.heal(enemy, unit, 0.08, '止惧祷词');
      api.buff(enemy, unit, '止惧祷词', 2, {});
    }
  }

  api.onTrait('enemy_10085_hllevi_2', {
    status({ enemy, target, status, entered }) { if (enemy === target && status === 'fear' && entered) prayer(enemy); },
    hurt({ enemy, sanktaLowHp }) { if (sanktaLowHp) prayer(enemy); },
  });
  battle.on('beforeStatus', info => {
    if (info.status === 'fear' && info.target.findBuff('invasion-v2:止惧祷词')) info.cancel = true;
  });
}

function installTheater(api) {
  const { battle } = api;
  const cameras = new Map();
  const weakShots = new WeakMap();
  const inCamera = unit => covering(api, cameras, unit, 1).length > 0;
  battle._invasionDesignSpecialists = { inCamera };
  api.onBond(BOND.theater, {
    mark({ enemy, target }, tier) {
      const duration = api.value(enemy, BOND.theater, 'duration', tier > 1 ? 6 : 5);
      makeArea(api, cameras, enemy, api.cell(target), duration, 1, { radius: 1, name: 'invasionCamera' });
      api.note(enemy, '蓝卡坞', { target: target.id, duration });
    },
    hit({ enemy, target, normal, dmg }, tier) {
      if (tier < 2 || !normalAttack(dmg) || !normal || !inCamera(enemy) || !api.hasMark(enemy, target)) return;
      const friend = lowest(api.allies(enemy, { filter: unit => api.tier(unit, BOND.theater) > 0 && inCamera(unit) }));
      const cooldown = api.value(enemy, BOND.theater, 'cooldown', 6);
      if (friend && eventOnce(api, enemy, '补光首次命中') && api.take(enemy, '补光', { cooldown, scope: 'seat' })) {
        api.encourage(enemy, friend, '补光');
      }
    },
  });
  api.onTrait('enemy_10094_crstf', {
    hit({ enemy, target, dmg }) {
      if (!normalAttack(dmg) || inCamera(enemy) && !api.hasMark(enemy, target)) return;
      const other = crossTargets(api, enemy, target)[0];
      if (other && api.take(enemy, '定向拾音', { cooldown: 4 })) api.extra(enemy, other, 0.45, 'arts', '定向拾音');
    },
  });
  api.onTrait('enemy_2009_csaudc', {
    blocked({ enemy, blocker }) {
      if (blocker?.kind === 'op' && eventOnce(api, enemy, '倒彩声')) mark(api, enemy, blocker, '倒彩声');
    },
    hit({ enemy, target, dmg }) {
      if (normalAttack(dmg) && api.hasMark(enemy, target) && api.take(enemy, '倒彩声神经', { cooldown: 3 })) {
        api.extra(enemy, target, 0.20, 'element', '倒彩声', { element: 'neural' });
      }
    },
  });
  api.onTrait('enemy_10097_crshd', {
    blocked({ enemy, blocker }) {
      const state = api.entityState(enemy);
      if (blocker?.kind !== 'op' || state.lastDesignerBlocker === blocker.deploySeq
        || !api.take(enemy, '临场走位', { cooldown: 6 })) return;
      state.lastDesignerBlocker = blocker.deploySeq;
      mark(api, enemy, blocker, '临场走位');
      ward(api, enemy, enemy, '临场走位', 0.10, 4);
    },
  });
  function reshoot(enemy) {
    if (!api.take(enemy, '补拍镜头', { cooldown: 6 })) return;
    mark(api, enemy, api.foes(enemy, { radius: 2 })[0], '补拍镜头');
    const existing = enemy.findBuff('invasion-v2:补拍镜头');
    if (existing) existing.timeLeft = 4;
    else api.buff(enemy, enemy, '补拍镜头', 4, {});
  }
  api.onTrait('enemy_10098_crhro', {
    spawn({ enemy }) {
      const original = enemy.profile.rangeBonus;
      enemy.profile.rangeBonus = (b, unit) => (original?.(b, unit) ?? 0)
        + (enemy.findBuff('invasion-v2:补拍镜头') ? 0.5 : 0);
      reshoot(enemy);
    },
    revive({ enemy }) { reshoot(enemy); },
  });
  api.onTrait('enemy_10099_crvln', {
    hit({ enemy, target, dmg }) {
      if (eventOnce(api, enemy, '抢镜命中')) mark(api, enemy, target, '抢镜');
      if (normalAttack(dmg) && api.hasMark(enemy, target) && api.take(enemy, '抢镜削弱', { cooldown: 5 })) {
        api.buff(enemy, target, '抢镜', 4, {});
      }
    },
  });
  battle.on('damageOutput', info => {
    const { source, dmg } = info;
    if (source?.kind !== 'op' || !normalAttack(dmg)) return;
    const selected = weakShots.get(source);
    if (dmg.attackId > 0 && selected === dmg.attackId) {
      info.amount *= 0.8;
    } else if (source.findBuff('invasion-v2:抢镜')) {
      weakShots.set(source, dmg.attackId);
      battle.removeBuff(source, 'invasion-v2:抢镜');
      info.amount *= 0.8;
    }
  });
}

function installJailbreak(api) {
  const { battle } = api;
  const liberated = unit => unit.form === 'liberty' || !!unit.findBuff('ab:liberty');
  api.onBond(BOND.jailbreak, {
    blocked({ enemy }) {
      if (!eventOnce(api, enemy, '曼斯菲尔德') || liberated(enemy)) return;
      const duration = api.value(enemy, BOND.jailbreak, 'duration', 6);
      if (duration > 0) enemy.profile.prisonerLiberation?.(duration);
    },
  });
  battle.on('prisonerLiberated', ({ enemy }) => {
    if (api.native(enemy) && !api.entityState(enemy).countedLiberation) {
      api.entityState(enemy).countedLiberation = true;
      api.emit('liberated', { enemy });
    }
  });
  function escape(enemy) {
    if (!api.take(enemy, '掩护出逃', { cooldown: 7 })) return;
    ward(api, enemy, behind(api, enemy)[0] ?? enemy, '掩护出逃', 0.10, 5);
  }
  api.onTrait('enemy_1116_liprr', {
    hurt({ enemy }) { if (eventOnce(api, enemy, '掩护出逃首次受击')) escape(enemy); },
    liberated({ enemy }) { escape(enemy); },
  });
  api.onTrait('enemy_1118_lidbox_2', {
    hit({ enemy, target, dmg }) {
      if (normalAttack(dmg) && (liberated(enemy) || enemy.s.shield > 0 || enemy.s.shieldHits > 0)
        && api.take(enemy, '冲开铁门', { cooldown: 7 })) api.buff(enemy, target, '冲开铁门', 4, { defMul: 0.82 });
    },
  });
  api.onTrait('enemy_1119_vofsd', {
    hurt({ enemy }) {
      if (!api.onField(enemy)) return;
      const first = eventOnce(api, enemy, '挡下警棍首次受击');
      if (!(first || lowHealth(enemy)) || !api.take(enemy, '挡下警棍', { cooldown: 8 })) return;
      api.buff(enemy, enemy, '挡下警棍', 3, { dmgTakenMul: 0.82, elementalTakenMul: 0.82 });
      const friend = liberated(enemy) && api.allies(enemy, { filter: unit => unit.blockedBy })[0];
      if (friend) api.heal(enemy, friend, 0.08, '挡下警棍');
    },
  });
  api.onTrait('enemy_1121_lifbos', {
    blocked({ enemy, blocker }) {
      if (blocker?.kind === 'op' && eventOnce(api, enemy, '头号通缉')) api.buff(enemy, blocker, '头号通缉', 4, { aspd: -16 });
    },
    liberated({ enemy }) {
      for (const friend of api.allies(enemy, { radius: 2, filter: unit => api.meta(unit).members?.includes(BOND.jailbreak) && liberated(unit) })) {
        api.encourage(enemy, friend, '头号通缉');
      }
    },
  });
}

function installRelief(api) {
  api.onBond(BOND.relief, {
    shieldBreak({ enemy, transferred }, tier) {
      if (transferred) return;
      const v = (name, fallback) => api.value(enemy, BOND.relief, name, fallback);
      const recipient = nearbyLowest(api, enemy, v('radius', 2));
      if (!recipient || !api.take(enemy, '骑士团', { cooldown: v('cooldown', 6) })) return;
      api.encourage(enemy, recipient, '骑士团');
      api.heal(enemy, recipient, v('healPct', tier > 1 ? 8 : 5) / 100, '骑士团');
      if (tier > 1) ward(api, recipient, enemy, '轮换护卫', v('shieldPct', 8) / 100, v('shieldSeconds', 3), { transferred: true });
    },
  });
  api.onTrait('enemy_1328_cbjedi', {
    blocked({ enemy }) { if (eventOnce(api, enemy, '隔盾刺击')) ward(api, enemy, enemy, '隔盾刺击', 0.08, 4); },
    hit({ enemy, target, dmg }) {
      if (normalAttack(dmg) && (enemy.s.shield > 0 || enemy.s.shieldHits > 0 || enemy.findBuff('invasion-v2:鼓舞'))
        && api.take(enemy, '隔盾刺击法抗', { cooldown: 6 })) api.buff(enemy, target, '隔盾刺击', 3, { resFlat: -10 });
    },
  });
  api.onTrait('enemy_1329_cbshld', {
    hp({ enemy, delta }) {
      if (!(delta < 0) || !api.onField(enemy)) return;
      const state = api.state(enemy);
      state.mirrorLoss = (state.mirrorLoss ?? 0) - delta / enemy.s.maxHp;
      while (state.mirrorLoss + EPSILON >= 0.25 && api.take(enemy, '裂镜', { limit: 2 })) {
        state.mirrorLoss -= 0.25;
        ward(api, enemy, enemy, '裂镜', 0.08, 4);
      }
    },
  });
  function returned(enemy) {
    const growth = api.growth(enemy);
    if (!api.take(enemy, '披甲归来', { cooldown: growth > 1 ? 6 : 8 })) return;
    ward(api, enemy, api.allies(enemy)[0] ?? enemy, '披甲归来', growth > 0 ? 0.15 : 0.12, 5,
      { onAbsorb: operatorShieldGrowth(api, enemy) });
  }
  api.onTrait('enemy_1104_lfkght', {
    spawn({ enemy }) { returned(enemy); },
    revive({ enemy }) { returned(enemy); },
  });
  function duel(enemy, target) {
    if (target?.kind === 'op' && api.take(enemy, '接替决斗', { cooldown: 6 })) {
      api.extra(enemy, target, 0.65, 'phys', '接替决斗');
    }
  }
  api.onTrait('enemy_1103_wdkght_2', {
    blocked({ enemy, blocker }) { if (eventOnce(api, enemy, '接替决斗阻挡')) duel(enemy, blocker); },
    encourage({ enemy }) { if (enemy.blockedBy) duel(enemy, enemy.blockedBy); },
  });
}

function installDelegation(api) {
  const { battle } = api;
  const frost = new Map();
  function ice(enemy, target) {
    const duration = api.value(enemy, BOND.delegation, 'duration', 4);
    const max = api.value(enemy, BOND.delegation, 'maxAreas', 2);
    const area = makeArea(api, frost, enemy, api.cell(target), duration, max, { radius: 1, name: 'invasionSnow', uniqueTile: true });
    if (area) api.note(enemy, '访问团', { target: target.id, duration });
  }
  api.onBond(BOND.delegation, {
    status({ enemy, source, target, status }) {
      if (enemy === source && target.kind === 'op' && status === 'cold') ice(enemy, target);
    },
  });
  battle.on('damageApplying', info => {
    const { target, dmg } = info;
    if (dmg.type === 'phys' && api.tier(target, BOND.delegation) && covering(api, frost, target, 1).length) {
      info.amount *= 1 - api.value(target, BOND.delegation, 'damageReductionPct', 15) / 100;
    }
  });
  api.onTrait('enemy_1381_winman', {
    blocked({ enemy, blocker }) {
      if (blocker?.kind !== 'op' || !api.take(enemy, '霜线刺刀', { cooldown: 6 })) return;
      const cold = blocker.findBuff('cold');
      if (cold) {
        cold.timeLeft = Math.max(cold.timeLeft, Math.min(cold.timeLeft + 2, 5));
        if (api.tier(enemy, BOND.delegation)) ice(enemy, blocker);
      } else battle.applyStatus(blocker, 'cold', { source: enemy, duration: 3 });
    },
  });
  api.onTrait('enemy_1389_winbab_2', {
    hit({ enemy, target, dmg }) {
      if (!normalAttack(dmg) || !api.onField(target) || !api.take(enemy, '极夜准星', { cooldown: 6 })) return;
      if (api.hasStatus(target, 'cold')) api.extra(enemy, target, 0.60, 'phys', '极夜准星');
      else battle.applyStatus(target, 'cold', { source: enemy, duration: 2 });
    },
  });
  api.onTrait('enemy_1385_winbom', {
    hurt({ enemy }) {
      if (!aliveBelowHalf(api, enemy) || !eventOnce(api, enemy, '压力泄放')) return;
      const target = api.foes(enemy, { radius: 2 })[0];
      if (!target) return;
      api.extra(enemy, target, 0.45, 'arts', '压力泄放');
      if (api.onField(target)) battle.applyStatus(target, 'cold', { source: enemy, duration: 3 });
    },
  });
  api.onTrait('enemy_1387_winshd', {
    blocked({ enemy, blocker }) {
      if (eventOnce(api, enemy, '冰铸盾缘')) ward(api, enemy, enemy, '冰铸盾缘', api.hasStatus(blocker, 'cold') ? 0.18 : 0.10, 5);
    },
  });
}

function installRhine(api) {
  const { battle } = api;
  const fields = new Map();
  api.onBond(BOND.rhine, {
    shieldBreak({ enemy }) {
      const duration = api.value(enemy, BOND.rhine, 'duration', 4);
      const radius = api.value(enemy, BOND.rhine, 'radius', 1);
      const area = makeArea(api, fields, enemy, api.cell(enemy), duration, 1, { radius: Math.floor(radius), name: 'invasionElectric' });
      if (!area) return;
      area.radius = radius;
      area.damage = api.value(enemy, BOND.rhine, 'damagePct', 18) / 100;
      area.next = battle.time + 1;
    },
  });
  api.on('tick', () => {
    for (const [lane, [area]] of fields) {
      if (area.next <= Math.min(battle.time, area.until) + EPSILON) {
        for (const target of api.foes(area.source, { center: area.position, radius: area.radius })) {
          api.extra(area.source, target, area.damage, 'arts', '哥伦比亚', { periodicOwner: area.source });
        }
        area.next += 1;
      }
      if (area.until <= battle.time + EPSILON) fields.delete(lane);
    }
  });
  api.onTrait('enemy_1251_lysyta', {
    blocked({ enemy, blocker }) {
      if (blocker?.kind !== 'op' || !eventOnce(api, enemy, '应急放电')) return;
      api.extra(enemy, blocker, 0.45, 'arts', '应急放电');
      ward(api, enemy, api.allies(enemy, { radius: 2 })[0], '应急放电', 0.07, 4);
    },
  });
  api.onTrait('enemy_1249_lysdb_2', {
    spawn({ enemy }) {
      ward(api, enemy, enemy, '隔离栅', 0.08, 5);
      ward(api, enemy, nearbyLowest(api, enemy, 1.5), '隔离栅', 0.08, 5);
    },
  });
  api.onTrait('enemy_1252_lysytb_2', {
    hit({ enemy, dmg }) {
      if (!normalAttack(dmg) || !api.take(enemy, '镜像屏障', { cooldown: 7 })) return;
      ward(api, enemy, enemy, '镜像屏障', 0.07, 4);
      ward(api, enemy, nearbyLowest(api, enemy, 2), '镜像屏障', 0.07, 4);
    },
  });
  api.onTrait('enemy_1254_lypa_2', {
    spawn({ enemy }) { ward(api, enemy, enemy, '过载反应', 0.06, 5); },
    shieldBreak({ enemy }) {
      if (!api.take(enemy, '过载反应', { cooldown: 7 })) return;
      for (const target of api.foes(enemy, { radius: 1 })) api.extra(enemy, target, 0.60, 'arts', '过载反应');
    },
  });
}

function installNavigation(api) {
  const { battle } = api;
  const buoys = new Map();
  const docks = new Map();
  const onBuoy = unit => covering(api, buoys, unit, 0).length > 0;
  const boosted = unit => unit.s.moveSpeed > unit.base.moveSpeed + EPSILON;
  function buoy(enemy, duration, supply = 0) {
    const v = (name, fallback) => api.value(enemy, BOND.navigation, name, fallback);
    const area = makeArea(api, buoys, enemy, api.cell(enemy), duration, v('maxAreas', 2), { radius: 0, name: 'invasionBuoy' });
    if (!area) return null;
    area.visitors = new WeakSet();
    area.speed = v('speedPct', 20) / 100;
    area.speedSeconds = v('speedSeconds', 3);
    area.supply = supply;
    return area;
  }
  function collectBuoy(enemy) {
    for (const area of covering(api, buoys, enemy, 0)) {
      if (area.visitors.has(enemy)) continue;
      area.visitors.add(enemy);
      api.moveSpeed(area.source, enemy, area.speed, area.speedSeconds, '引航浮标');
      if (area.supply > 0 && api.tier(enemy, BOND.navigation) && enemy.hp < enemy.s.maxHp) {
        api.heal(area.source, enemy, area.supply, '补给浮标');
        area.supply = 0;
      }
      api.emit('buoyVisit', { enemy, area });
    }
  }
  function collectDock(enemy) {
    for (const area of covering(api, docks, enemy, 0)) {
      if (area.visitors.has(enemy)) continue;
      area.visitors.add(enemy);
      api.heal(area.source, enemy, 0.06, '码头补给');
    }
  }
  api.on('enterCell', ({ enemy }) => {
    collectBuoy(enemy);
    collectDock(enemy);
  });
  api.on('spawn', ({ enemy }) => {
    collectBuoy(enemy);
    collectDock(enemy);
  });
  api.onBond(BOND.navigation, {
    move({ enemy, travel }, tier) {
      const v = (name, fallback) => api.value(enemy, BOND.navigation, name, fallback);
      const distance = v('moveTiles', 3);
      if (!enemy.blockedBy && distance > 0 && travelled(api, enemy, 'navigationDistance', travel.total, distance)) {
        buoy(enemy, v('duration', tier > 1 ? 6 : 5), v('healPct', tier > 1 ? 8 : 0) / 100);
      }
    },
  });
  api.onTrait('enemy_1158_divman', {
    spawn({ enemy }) {
      const original = enemy.profile.rangeBonus;
      enemy.profile.rangeBonus = (b, unit) => (original?.(b, unit) ?? 0)
        + (api.entityState(enemy).diverPierceReady && onBuoy(enemy) ? api.growth(enemy) > 1 ? 1 : 0.5 : 0);
    },
    move({ enemy, travel }) {
      const state = api.entityState(enemy);
      if (!state.diverPierceReady && travelled(api, enemy, 'diverDistance', travel.total, 2)) state.diverPierceReady = true;
    },
    beforeHit({ enemy, dmg }) {
      if (!normalAttack(dmg) || !api.entityState(enemy).diverPierceShots?.has(dmg.attackId)) return;
      dmg.defIgnorePct += api.growth(enemy) > 0 ? 0.25 : 0.20;
    },
    hit({ enemy, dmg }) {
      if (normalAttack(dmg) && api.entityState(enemy).diverPierceShots?.has(dmg.attackId)) api.credit(enemy);
    },
  });
  battle.on('enemyAttackCommitted', ({ enemy, attackId }) => {
    if (!api.native(enemy) || api.meta(enemy).species !== 'enemy_1158_divman') return;
    const state = api.entityState(enemy);
    if (!state.diverPierceReady) return;
    state.diverPierceReady = false;
    state.diverDistance = api.route(enemy).total;
    const shots = state.diverPierceShots ??= new Set();
    shots.add(attackId);
    if (shots.size > 32) shots.delete(shots.values().next().value);
  });
  api.onTrait('enemy_1161_tidmag', {
    hit({ enemy, target, dmg }) {
      if (!normalAttack(dmg)) return;
      const others = crossTargets(api, enemy, target).slice(0, onBuoy(enemy) ? 2 : 1);
      if (others.length && api.take(enemy, '潮汐回流', { cooldown: 5 })) {
        for (const unit of others) api.extra(enemy, unit, 0.35, 'arts', '潮汐回流');
      }
    },
  });
  function regatta(enemy) {
    if (api.take(enemy, '逐标竞渡', { cooldown: 5 })) ward(api, enemy, enemy, '逐标竞渡', 0.08, 4);
  }
  api.onTrait('enemy_10043_sailor', {
    move({ enemy, travel }) {
      if (travel.total + EPSILON >= 2 && eventOnce(api, enemy, '逐标竞渡行进')) regatta(enemy);
    },
    buoyVisit({ enemy }) { regatta(enemy); },
  });
  api.onTrait('enemy_1160_hvyslr', {
    blocked({ enemy }) { api.entityState(enemy).landingEngagement = true; },
    hit({ enemy, target, dmg }) {
      const state = api.entityState(enemy);
      if (!normalAttack(dmg) || target !== enemy.blockedBy || !state.landingEngagement) return;
      state.landingEngagement = false;
      if (!api.take(enemy, '抢先登岸', { cooldown: 6 })) return;
      api.buff(enemy, target, '抢先登岸', 3, { aspd: -12 });
      if (boosted(enemy)) battle.applyStatus(target, 'stun', { source: enemy, duration: 0.6 });
    },
  });
  api.onTrait('enemy_10042_prtrop', {
    move({ enemy, travel }) {
      if (travelled(api, enemy, 'surveyDistance', travel.total, 2) && api.take(enemy, '航路勘测', { limit: 2 })) {
        buoy(enemy, 5);
      }
    },
  });
  api.onTrait('enemy_10044_wintun', {
    hit({ enemy, dmg }) {
      if (!normalAttack(dmg) || !eventOnce(api, enemy, '码头补给')) return;
      const area = makeArea(api, docks, enemy, api.cell(enemy), 4, Infinity, { radius: 0, name: 'invasionDock' });
      area.visitors = new WeakSet();
      collectDock(enemy);
    },
  });
  api.onTrait('enemy_1162_magmot', {
    hurt({ enemy, dmg }) {
      if (dmg?.isAttack && eventOnce(api, enemy, '抛锚受击')) buoy(enemy, 5);
    },
    death({ enemy, reason }) { if (reason === 'killed' && eventOnce(api, enemy, '抛锚损毁')) buoy(enemy, 5); },
  });
}

function installPathfinder(api) {
  const bond = BOND.pathfinder;
  const ammo = unit => unit.profile.invasionMagazine;
  const shot = (unit, dmg) => ammo(unit)?.shot?.(dmg);
  const aimingName = '寻路者';
  const tag = (enemy, target) => mark(api, enemy, target, aimingName);
  function alreadyMarked(enemy, target, cartridge) {
    if (cartridge?.targets?.has(target) && cartridge.last && api.markSource(enemy, target) === enemy) {
      return cartridge.targets.get(target);
    }
    return api.hasMark(enemy, target);
  }
  api.on('native', ({ enemy, key, targets, cartridge }) => {
    if (!api.native(enemy) || key !== 'pathfinderShot' || !cartridge.last) return;
    cartridge.targets = new Map((targets ?? []).map(target => [target, api.hasMark(enemy, target)]));
  });
  api.onTrait('enemy_1406_chghmr', {
    blocked({ enemy, blocker }) {
      if (blocker?.kind !== 'op' || !api.take(enemy, '标定阵地', { cooldown: 6 })) return;
      const marked = api.hasMark(enemy, blocker);
      mark(api, enemy, blocker, '标定阵地');
      if (marked) ward(api, enemy, enemy, '标定阵地', 0.10, 4);
    },
  });
  api.onBond(bond, {
    native({ enemy, key, targets, cartridge }) {
      if (key !== 'pathfinderShot' || !cartridge.last) return;
      for (const target of targets ?? []) tag(enemy, target);
    },
    blocked({ enemy, blocker }) {
      if (blocker?.kind === 'op' && eventOnce(api, enemy, '寻路者阻挡')) tag(enemy, blocker);
    },
    hit({ enemy, target, dmg }) {
      if (!normalAttack(dmg)) return;
      const magazine = ammo(enemy);
      if (!(magazine?.left < magazine.capacity)) return;
      const allyMarked = api.hasMark(enemy, target, buff => buff.data.label === aimingName
        && api.tier(buff.source, bond) && api.pieceKey(buff.source) !== api.pieceKey(enemy));
      if (allyMarked && api.take(enemy, '寻路者补弹', { cooldown: api.value(enemy, bond, 'cooldown', 8) })) {
        magazine.refill(api.value(enemy, bond, 'ammo', 1));
      }
    },
  });
  api.onTrait('enemy_1213_mtrsnp', {
    beforeHit({ enemy, target, dmg }) {
      const cartridge = shot(enemy, dmg);
      if (normalAttack(dmg) && cartridge && alreadyMarked(enemy, target, cartridge)
        && api.take(enemy, '观测射击穿甲', { cooldown: 6 })) dmg.defIgnorePct += 0.25;
    },
    hit({ enemy, target, dmg }) {
      if (normalAttack(dmg) && shot(enemy, dmg) && eventOnce(api, enemy, '观测射击')) tag(enemy, target);
    },
  });
  api.onTrait('enemy_1216_cansld', {
    hit({ enemy, target, dmg }) {
      const cartridge = shot(enemy, dmg);
      if (!normalAttack(dmg) || !cartridge || !api.take(enemy, '破障爆破', { cooldown: 7 })) return;
      api.buff(enemy, target, '破障爆破', 5, { defMul: 0.85 });
      if (!alreadyMarked(enemy, target, cartridge)) return;
      for (const unit of crossTargets(api, enemy, target)) api.extra(enemy, unit, 0.35, 'arts', '破障爆破');
    },
  });
  api.onTrait('enemy_1219_mtrbty', {
    native({ enemy, key, cartridge }) {
      if (key !== 'pathfinderShot' || !cartridge.last || !eventOnce(api, enemy, '弹匣接力')) return;
      const friend = api.allies(enemy, { radius: 2, filter: unit => {
        const magazine = ammo(unit);
        return magazine?.left < magazine.capacity;
      } })[0];
      ammo(friend ?? enemy)?.refill();
      cartridge.relay = true;
    },
    hit({ enemy, target, dmg }) {
      if (normalAttack(dmg) && shot(enemy, dmg)?.relay) tag(enemy, target);
    },
  });

}

export function installInvasionSpecialists(api) {
  installConvoy(api);
  installCarnival(api);
  installSankta(api);
  installTheater(api);
  installJailbreak(api);
  installRelief(api);
  installDelegation(api);
  installRhine(api);
  installNavigation(api);
  installPathfinder(api);
}
