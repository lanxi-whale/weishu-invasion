import { hypot } from '../detmath.js';

const BLOOD = 'mon_v2_bloodline';
const DECAY = 'mon_v2_decay';
const SOULS = 'mon_v2_souls';
const HUSK = /^(enemy_1220_dzoms|enemy_1221_dzomg)(_|$)/;
const betterHealth = (a, b) => a.hpRatio - b.hpRatio || a.deploySeq - b.deploySeq || a.id - b.id;
const isHusk = unit => !!unit && HUSK.test(unit.defId);
const before = (a, b) => a.deploySeq - b.deploySeq || a.id - b.id;

function bloodline(api) {
  const { battle } = api;
  const nearbyHusks = (enemy, radius, center = enemy) =>
    api.allies(enemy, { center, radius, offspring: true, filter: isHusk });

  function reviveGift(enemy, child, tier) {
    if (!api.take(enemy, '鲜血王庭:首次', { limit: 1 }) || !api.take(enemy, BLOOD, { scope: 'seat',
      cooldown: api.value(enemy, BLOOD, 'cooldown', 5) })) return;
    const radius = api.value(enemy, BLOOD, 'radius', 2);
    const friend = api.allies(enemy, { radius, filter: u => api.pieceKey(u) !== api.pieceKey(enemy) })[0];
    const units = [friend, child].filter(Boolean);
    let repaid = false;
    for (const target of units) {
      const percent = api.value(enemy, BLOOD, 'shieldPct', [10, 14, 16][tier - 1]);
      api.shield(enemy, target, '鲜血王庭', target.s.maxHp * percent / 100, api.value(enemy, BLOOD, 'shieldSeconds', 5), {
        onBreak() {
          if (repaid || tier < 2 || (tier === 2 && target !== friend)) return;
          const recipient = tier === 2 ? enemy : api.allies(enemy, { center: target, radius, includeSelf: true,
            filter: u => api.tier(u, BLOOD) > 0 && u.hp < u.s.maxHp })[0];
          if (!recipient || !api.onField(recipient)) return;
          repaid = true;
          api.heal(target, recipient, api.value(enemy, BLOOD, 'healPct', tier === 2 ? 6 : 8) / 100, '鲜血王庭');
        },
      });
    }
  }
  api.onBond(BLOOD, {
    revive({ enemy }, tier) { reviveGift(enemy, null, tier); },
    spawnChild({ enemy, child, offspringKind }, tier) {
      if (isHusk(child) && (offspringKind === 'death' || offspringKind === 'revive')) reviveGift(enemy, child, tier);
    },
  });
  api.onTrait('enemy_1222_dpvt', { death({ enemy, reason }) {
    if (reason !== 'killed' || !api.take(enemy, '以血续阵', { limit: 1 })) return;
    const mates = api.allies(enemy, { radius: 2 }).sort((a, b) =>
      Number(api.meta(b)?.species === 'enemy_1224_dsuply') - Number(api.meta(a)?.species === 'enemy_1224_dsuply')
      || betterHealth(a, b));
    if (mates[0]) api.heal(enemy, mates[0], 0.09, '以血续阵');
  } });
  api.onTrait('enemy_1223_dmech', { spawn({ enemy }) {
    battle.after(6, () => {
      if (!api.onField(enemy)) return;
      const target = nearbyHusks(enemy, 1).sort(betterHealth)[0] || api.allies(enemy, { radius: 1 }).sort(betterHealth)[0];
      if (target && api.take(enemy, '应急改装', { limit: 1 })) api.shield(enemy, target, '应急改装', target.s.maxHp * 0.12, 5);
    }, { owner: enemy });
  } });
  api.onTrait('enemy_1224_dsuply', { spawn({ enemy }) {
    battle.every(6, () => {
      if (!api.onField(enemy)) return;
      const husk = nearbyHusks(enemy, 2).sort(betterHealth)[0];
      const mate = husk || api.allies(enemy, { radius: 2 }).sort(betterHealth)[0];
      if (mate && api.take(enemy, '随队输血', { cooldown: 6 })) api.heal(enemy, mate, husk ? 0.10 : 0.05, '随队输血');
    }, { owner: enemy });
  } });
  api.onTrait('enemy_1361_dthrow', { hit({ enemy, tags, target }) {
    if (!tags.includes('dthrowBlast') || !api.take(enemy, '延爆输送', { cooldown: 6 })) return;
    api.mark(enemy, target, '延爆输送');
    const husk = nearbyHusks(enemy, 0, target).sort(betterHealth)[0];
    if (husk) api.shield(enemy, husk, '延爆输送', husk.s.maxHp * 0.10, 4);
  } });
  api.onTrait('enemy_1225_dkmage', { hit({ enemy, target, tags }) {
    if (!tags.includes('nativeChainSecond') || !api.take(enemy, '链路转接', { cooldown: 6 })) return;
    api.mark(enemy, target, '链路转接');
    for (const husk of nearbyHusks(enemy, 1, target)) api.buff(enemy, husk, '链路转接', 4, { aspd: 15 });
  } });
  api.on('death', ({ enemy, reason }) => {
    if (!api.native(enemy) || reason !== 'killed' || !api.take(enemy, '残响聚恨:友军倒下', { limit: 1 })) return;
    for (const lord of api.allies(enemy, { radius: 2, filter: u => api.meta(u)?.species === 'enemy_1226_dklord' })) {
      if (api.take(lord, '残响聚恨', { cooldown: 6 })) api.state(lord).rageEcho = true;
    }
  });
  api.onTrait('enemy_1226_dklord', { hit({ enemy, target, normal }) {
    if (!normal || !api.state(enemy).rageEcho) return;
    delete api.state(enemy).rageEcho;
    api.extra(enemy, target, 0.35, 'arts', '残响聚恨');
  } });
  api.on('revive', ({ enemy }) => {
    if (!api.native(enemy)) return;
    for (const lord of api.allies(enemy, { radius: 2, filter: u => api.meta(u)?.species === 'enemy_1226_dklord' })) {
      if (api.take(lord, '残响聚恨:重生', { cooldown: 6 })) api.heal(lord, enemy, 0.08, '残响聚恨');
    }
  });
  api.on('spawnChild', ({ enemy, child, offspringKind }) => {
    if (!api.native(enemy) || !isHusk(child) || (offspringKind !== 'death' && offspringKind !== 'revive')) return;
    for (const lord of api.allies(child, { radius: 2, filter: u => api.meta(u)?.species === 'enemy_1226_dklord' })) {
      if (api.take(lord, '残响聚恨:重生', { cooldown: 6 })) api.heal(lord, child, 0.08, '残响聚恨');
    }
  });
  const attackBoost = new WeakMap();
  api.onTrait('enemy_1362_dfat', { status({ enemy, target, source, status }) {
    if (source !== enemy || status !== 'stun' || target?.kind !== 'op' || !api.take(enemy, '血色震荡', { cooldown: 8 })) return;
    attackBoost.set(nearbyHusks(enemy, 2)[0] || enemy, { enemy, until: battle.time + 5 });
  } });
  api.on('beforeHit', ({ enemy, target, dmg }) => {
    const entry = attackBoost.get(enemy);
    if (!entry || !dmg.isAttack || dmg.isSkill || target?.kind !== 'op' || !(battle.time < entry.until)) return;
    attackBoost.delete(enemy);
    dmg.mul *= 1.25;
    api.note(entry.enemy, '血色震荡', { target: enemy.id, damagePct: 25 });
  });
  api.onTrait('enemy_9030_acpara', { spawnChild({ enemy, child }) {
    if (!isHusk(child) || !api.take(enemy, '新血先遣', { limit: 1 })) return;
    api.moveSpeed(enemy, child, 0.20, 4, '新血先遣');
    const mate = api.allies(child, { radius: 1, filter: unit => api.pieceKey(unit) !== api.pieceKey(enemy) })[0];
    if (mate) api.heal(enemy, mate, 0.08, '新血先遣');
  } });
}

function decay(api, fields, nextTile) {
  const { battle } = api;
  const ground = fields(api, 'originiumPollution');
  api.pollutionAt = ground.at;
  api.pollution = (enemy, pos, duration, { trait = false, tier = 0 } = {}) => {
    const previous = pos && ground.at(enemy, pos);
    const hasUpgrade = trait && api.growth(enemy) >= 2;
    return ground.put(enemy, pos, Math.max(duration, (previous?.until ?? 0) - battle.time), {
      traitSource: hasUpgrade ? enemy : previous?.traitSource, tier: Math.max(tier, previous?.tier ?? 0),
      bondSource: tier >= (previous?.tier ?? 0) ? enemy : previous.bondSource,
    });
  };
  api.onBond(DECAY, { blocked({ enemy }, tier) {
    if (!api.take(enemy, DECAY, { limit: 1 })) return;
    const pos = api.cell(enemy), duration = api.value(enemy, DECAY, 'duration', 5);
    api.pollution(enemy, pos, duration, { tier });
    const next = tier > 1 && nextTile(api, enemy, 1, pos);
    if (next && battle.grid.walkable(next.y, next.x)) api.pollution(enemy, next, duration, { tier });
  } });
  function enter(enemy, pos) {
    const zone = ground.at(enemy, pos);
    if (!zone || !api.native(enemy)) return;
    const { tier, bondSource, traitSource } = zone;
    if (tier && api.tier(enemy, DECAY) && api.pieceKey(enemy) !== api.pieceKey(bondSource)
      && api.take(enemy, '枯朽:护盾', { cooldown: api.value(bondSource, DECAY, 'cooldown', 6) })) {
      const amount = enemy.s.maxHp * api.value(bondSource, DECAY, 'shieldPct', tier > 1 ? 12 : 8) / 100;
      api.shield(bondSource, enemy, '枯朽', amount, api.value(bondSource, DECAY, 'shieldSeconds', tier > 1 ? 5 : 4));
    }
    if (traitSource && api.pieceKey(enemy) !== api.pieceKey(traitSource)
      && api.take(traitSource, '留土:治疗', { limit: 1 })) api.heal(traitSource, enemy, 0.05, '留土');
  }
  api.on('enterCell', ({ enemy, to }) => enter(enemy, to));
  api.on('spawn', ({ enemy }) => enter(enemy, api.cell(enemy)));
  function leaveSoil(enemy) {
    const here = api.cell(enemy);
    const pos = ground.at(enemy, here) ? nextTile(api, enemy, -1, here) : here;
    if (!pos || !battle.grid.inRect(pos.y, pos.x) || !api.take(enemy, '留土', { limit: 1 })) return;
    if (api.pollution(enemy, pos, api.growth(enemy) ? 6 : 5, { trait: true })) api.credit(enemy);
  }
  api.onTrait('enemy_1267_nhpbr', {
    blocked({ enemy }) { leaveSoil(enemy); },
    death({ enemy, reason }) { if (reason === 'killed') leaveSoil(enemy); },
  });
  api.onTrait('enemy_1422_lrsldr', {
    spawn({ enemy }) {
      battle.after(6, () => {
        if (api.onField(enemy) && !api.state(enemy).touchedSoil && api.take(enemy, '腐土快步:补区', { limit: 1 })) {
          api.pollution(enemy, api.cell(enemy), 4);
        }
      }, { owner: enemy });
    },
    move({ enemy, to }) {
      if (!ground.at(enemy, to) || !api.take(enemy, '腐土快步', { limit: 1 })) return;
      api.state(enemy).touchedSoil = true;
      api.moveSpeed(enemy, enemy, 0.20, 3, '腐土快步');
    },
    blocked({ enemy, target }) {
      if (api.state(enemy).touchedSoil && api.take(enemy, '腐土快步:接敌', { limit: 1 })) api.pollution(enemy, api.cell(target), 4);
    },
  });
  api.onTrait('enemy_1272_nhtank', { hit({ enemy, tags, target }) {
    if (tags.includes('pollution') && target.ground && api.take(enemy, '污染弹坑', { cooldown: 8 })) api.pollution(enemy, api.cell(target), 5);
  } });
  api.onTrait('enemy_1321_wdarft', { spawnChild({ enemy, child }) {
    if (child.defId === 'enemy_1269_nhfly' && api.take(enemy, '种芽护行', { cooldown: 6 })) {
      api.entityState(child).seedOrigin = api.cell(child);
    }
  } });
  api.on('enterCell', ({ enemy }) => {
    const state = api.entityState(enemy);
    const parent = api.parent(enemy);
    if (state.seedOrigin && parent) {
      api.pollution(parent, state.seedOrigin, 5);
      delete state.seedOrigin;
    }
  });
  api.onTrait('enemy_1425_lrcmra', { hurt({ enemy }) {
    if (!ground.at(enemy)) return;
    const furthest = api.allies(enemy, { radius: 2, filter: u => !u.isFlying })
      .sort((a, b) => api.route(b).total - api.route(a).total || before(a, b))[0];
    if (furthest && api.take(enemy, '异化迁徙', { cooldown: 8 })) api.pollution(enemy, api.cell(furthest), 4);
  } });
  api.onTrait('enemy_1427_lrnazg', { hit({ enemy, normal, target }) {
    if (!normal || !ground.at(enemy) || !api.take(enemy, '以秽引刃', { cooldown: 6 })) return;
    api.mark(enemy, target, '以秽引刃');
    if (ground.at(enemy, api.cell(target))) api.extra(enemy, target, 0.35, 'phys', '以秽引刃');
  } });
}

export function installSoulCarriers(api, nativeOnly = false) {
  const { battle } = api;
  const soul = 'enemy_1428_lrsoul';
  const remnant = 'enemy_1429_lrwzrd';
  const carapace = 'enemy_1431_lrmzrd';
  const chalice = 'enemy_1430_lrrook';
  const nativeLaneShare = tags => tags.includes('chalice') && !tags.includes('invasionOutOfLaneChalice');
  const carries = enemy => api.meta(enemy)?.species === remnant || api.meta(enemy)?.species === carapace;
  const boost = new WeakMap();
  const close = (one, two) => hypot(one.x - two.x, one.y - two.y) <= 0.25;
  function borrow(enemy, carrier) {
    const state = api.entityState(carrier);
    if ((state.soulCount ?? 0) >= 3 || !api.onField(enemy) || !api.onField(carrier)) return;
    state.soulCount = (state.soulCount ?? 0) + 1;
    state.soulHeld = true;
    if (!nativeOnly && !boost.has(carrier) && api.take(enemy, '近魂引渡', { limit: 1 })) {
      boost.set(carrier, { enemy, until: battle.time + 6 });
    }
    api.emit('soulPickup', { enemy: carrier, soul: enemy });
    battle._remove(enemy, 'soulPickup');
  }
  api.onTrait(soul, {
    spawn({ enemy }) { if (!nativeOnly) api.moveSpeed(enemy, enemy, 0.15, 4, '近魂引渡'); },
    move({ enemy }) {
      const carrier = api.allies(enemy, { radius: 2, filter: u => carries(u) && close(enemy, u) })[0];
      if (carrier) borrow(enemy, carrier);
    },
  });
  api.on('move', ({ enemy }) => {
    if (!carries(enemy)) return;
    const other = api.allies(enemy, { radius: 2, filter: u => api.meta(u)?.species === soul && close(enemy, u) })[0];
    if (other) borrow(other, enemy);
  });
  api.takeSoulFragments = (enemy, limit = 3) => {
    const state = api.entityState(enemy);
    const consumed = Math.min(state.soulCount ?? 0, limit);
    state.soulCount = (state.soulCount ?? 0) - consumed;
    return consumed;
  };
  if (nativeOnly) return;
  function shieldForShare(enemy) {
    if (!api.take(enemy, SOULS, { scope: 'seat', cooldown: api.value(enemy, SOULS, 'cooldown', 6) })) return;
    const mate = api.allies(enemy, { radius: api.value(enemy, SOULS, 'radius', 2), includeSelf: true }).sort(betterHealth)[0];
    if (mate) api.shield(enemy, mate, '死魂灵', mate.s.maxHp * api.value(enemy, SOULS, 'shieldPct', 10) / 100,
      api.value(enemy, SOULS, 'shieldSeconds', 4));
  }
  api.onBond(SOULS, {
    soulPickup({ enemy }) { shieldForShare(enemy); },
    hurt({ enemy, tags }) {
      if (nativeLaneShare(tags) && api.take(enemy, '死魂灵:分摊', { limit: 1 })) shieldForShare(enemy);
    },
  });
  api.on('beforeHit', ({ enemy, target, dmg }) => {
    const next = boost.get(enemy);
    if (!next || target?.kind !== 'op' || dmg.isAttack || !dmg.isSkill || !(battle.time < next.until)) return;
    boost.delete(enemy);
    dmg.mul *= 1.2;
    api.note(next.enemy, '近魂引渡', { target: enemy.id, damagePct: 20 });
  });
  api.onTrait(remnant, { hit({ enemy, target, tags, normal }) {
    const state = api.entityState(enemy);
    if ((tags.includes('nativeSoulLaser') || (normal && !state.soulHeld && battle.time >= enemy.deployedAt + 8))
      && api.take(enemy, '余响直线', { limit: 1 })) api.mark(enemy, target, '余响直线');
  } });
  api.onTrait(carapace, { hit({ enemy, target, tags, normal }) {
    const state = api.entityState(enemy);
    if (!(tags.includes('nativeSoulBall') && api.hasMark(enemy, target))
      && !(normal && !state.soulHeld && battle.time >= enemy.deployedAt + 8)) return;
    const mate = api.allies(enemy)[0];
    if (mate && api.take(enemy, '注能折返', { limit: 1 })) api.heal(enemy, mate, 0.10, '注能折返');
  } });
  api.onTrait(chalice, { hurt({ enemy, hpRemoved, tags }) {
    if (!nativeLaneShare(tags)) return;
    const progress = api.state(enemy);
    progress.sharedDamage = (progress.sharedDamage ?? 0) + hpRemoved;
    if (!(progress.sharedDamage >= enemy.s.maxHp * 0.1)) return;
    const receiver = api.allies(enemy, { radius: enemy.mem.ab?.list[0]?.r ?? 1.7, filter: u => !u.isFlying }).sort(betterHealth)[0];
    if (receiver && api.take(enemy, '赎伤巡礼', { cooldown: 8 })) {
      progress.sharedDamage = 0;
      api.heal(enemy, receiver, 0.12, '赎伤巡礼');
    }
  } });
}

export function installInvasionBloodline(api, fields, nextTile) {
  bloodline(api);
  decay(api, fields, nextTile);
  installSoulCarriers(api);
}
