import { installInvasionBloodline } from './invasionDesignBloodline.js';
import { placeTileFx, removeTileFx } from './tileFx.js';

const EPS = 1e-8;
const YAN = 'mon_v2_yan', SEA = 'mon_v2_seaborn', SLUG = 'mon_v2_slug', COURT = 'mon_v2_court';
const SEEDLING = 'enemy_1195_sfyin', TEA = 'enemy_1203_sfhu', PAGES = 'enemy_1197_sfshu';
const artifact = ({ child, offspringKind }) => offspringKind === 'death' && /^enemy_(1196|1198|120[02468]|1210)_/.test(child.defId);
const fellBelow = (event, ratio) => event.delta < 0 && event.enemy.hpRatio < ratio && event.enemy.hp - event.delta >= event.enemy.s.maxHp * ratio;
export const injuredFirst = (a, b) => a.hpRatio - b.hpRatio || a.deploySeq - b.deploySeq || a.id - b.id;

export function nextInvasionTile(api, unit, amount = 1, from = api.cell(unit)) {
  const route = unit.route;
  const waypoint = route?.pts?.slice(route.ptIdx).find(p => Math.round(p.x) !== from.x || Math.round(p.y) !== from.y);
  const leg = route?.legs?.slice(route.legIdx).find(l => l.t === 'move' && (l.c !== from.x || l.r !== from.y));
  const dx = (waypoint?.x ?? leg?.c ?? from.x + (unit.facing ?? -1)) - from.x;
  const dy = (waypoint?.y ?? leg?.r ?? from.y) - from.y;
  const axis = Math.abs(dx) >= Math.abs(dy) ? { x: Math.sign(dx) || -1, y: 0 } : { x: 0, y: Math.sign(dy) };
  const pos = { x: from.x + axis.x * amount, y: from.y + axis.y * amount };
  return api.battle.grid.inRect(pos.y, pos.x) ? pos : null;
}

function fields(api, kind) {
  const records = new Map();
  const { battle } = api;
  const key = (source, pos) => JSON.stringify([api.lane(source), pos.x, pos.y]);
  function announce(action, record) {
    api.emit('area', { action, kind, enemy: record.source, ...record });
  }
  function remove(id, record, action) {
    if (records.get(id) !== record) return;
    records.delete(id);
    record.timer.cancel();
    removeTileFx(battle, kind + ':' + id);
    announce(action, record);
  }
  battle.on('battleEnd', () => {
    for (const record of records.values()) record.timer.cancel();
    records.clear();
  });
  return {
    at(source, pos = api.cell(source)) {
      const record = records.get(key(source, pos));
      return record && battle.time + EPS < record.until ? record : null;
    },
    put(source, pos, duration, data = {}) {
      if (!pos || !battle.grid.inRect(pos.y, pos.x) || !(duration > 0)) return null;
      const id = key(source, pos);
      const previous = records.get(id);
      const action = previous ? previous.source === source ? 'refresh' : 'replace' : 'place';
      previous?.timer.cancel();
      const record = { ...data, source, pos, until: battle.time + duration };
      records.set(id, record);
      record.timer = battle.after(duration, () => remove(id, record, 'expire'));
      placeTileFx(battle, kind + ':' + id, kind, pos.x, pos.y, 0, duration);
      battle.fx('zone', { ...pos, r: 0.49, dur: duration, kind, tileFx: true });
      api.note(source, kind, { ...pos, duration });
      announce(action, record);
      return record;
    },
    remove(source, pos) {
      const id = key(source, pos), record = records.get(id);
      if (record) remove(id, record, 'remove');
    },
  };
}

function flame(api) {
  const { battle } = api;
  const convoy = new WeakMap();
  api.onBond(YAN, {
    beforeNativeDeath({ enemy, reason }, tier) {
      if (reason !== 'killed' || !api.take(enemy, YAN, { limit: 1 })) return;
      const mate = api.allies(enemy, { radius: 2 })[0];
      convoy.set(enemy, { mate, tier });
      if (mate) api.shield(enemy, mate, '炎', mate.s.maxHp * api.value(enemy, YAN, 'shieldPct', tier > 1 ? 16 : 12) / 100,
        api.value(enemy, YAN, 'shieldSeconds', 5), {
        onBreak() { if (tier > 1 && api.tier(mate, YAN)) api.encourage(enemy, mate, '炎'); },
      });
    },
    spawnChild(ctx) {
      if (!artifact(ctx) || !convoy.has(ctx.parent)) return;
      api.moveSpeed(ctx.parent, ctx.child, api.value(ctx.parent, YAN, 'artifactSpeedPct', 20) / 100,
        api.value(ctx.parent, YAN, 'artifactSeconds', 4), '炎');
    },
  });
  api.on('move', ({ enemy, travel, to }) => {
    const parent = api.parent(enemy);
    if (!parent || !artifact({ child: enemy, offspringKind: api.meta(enemy).offspringKind })) return;
    const group = convoy.get(parent);
    if (group?.tier === 3 && travel.total + EPS >= 1 && api.onField(group.mate) && api.take(parent, '炎:后队跟进', { limit: 1 })) {
      api.heal(parent, group.mate, api.value(parent, YAN, 'healPct', 6) / 100, '后队跟进');
    }
    api.emit('artifactMove', { enemy: parent, artifact: enemy, travel, to });
    const fire = api.emberAt(parent, to);
    if (fire && api.meta(fire.source)?.species === TEA && !fire.secondary && api.sameLane(fire.source, parent)) {
      const next = nextInvasionTile(api, enemy, 1, to);
      if (next && api.take(fire.source, '碎瓷沸汤:复制', { limit: 1 })) api.ember(fire.source, next, { secondary: true });
    }
  });
  api.onTrait(SEEDLING, { artifactMove({ enemy, artifact: seal, travel }) {
    if (travel.total + EPS < 1) return;
    const state = api.state(enemy);
    if (api.take(enemy, '双印递信', { limit: 1 })) {
      const mate = api.allies(enemy, { center: seal, filter: u => api.pieceKey(u) !== api.pieceKey(enemy) })[0];
      state.firstSeal = { seal, mate };
      if (mate && api.heal(enemy, mate, api.growth(enemy) > 0 ? 0.11 : 0.08, '双印递信') > 0) api.credit(enemy);
    } else if (api.growth(enemy) >= 2 && state.firstSeal?.seal !== seal && api.onField(state.firstSeal?.mate)
      && api.take(enemy, '双印递信:二印', { limit: 1 })) {
      const mate = state.firstSeal.mate;
      api.shield(enemy, mate, '双印递信', mate.s.maxHp * 0.06, 4);
    }
  } });
  api.onTrait(PAGES, {
    spawnChild(ctx) {
      if (artifact(ctx)) api.state(ctx.enemy).firstPage ??= ctx.child;
    },
    artifactMove({ enemy, artifact: page, to }) {
      if (api.state(enemy).firstPage !== page) return;
      const target = api.foes(enemy, { center: to, radius: 0 })[0];
      if (target && api.take(enemy, '书页作引', { limit: 1 })) api.mark(enemy, target, '书页作引');
    },
  });
  api.onTrait('enemy_1199_sfjin', { hurt({ enemy, source, dmg, normal }) {
    if (source?.side !== 'ally' || !normal || dmg.type !== 'phys' || !api.take(enemy, '镜中庇护', { limit: 1 })) return;
    const friend = api.allies(enemy, { radius: 1 }).sort(injuredFirst)[0];
    if (friend) api.shield(enemy, friend, '镜中庇护', friend.s.maxHp * 0.10, 5);
  } });
  api.onTrait(TEA, { death({ enemy, reason }) {
    if (reason === 'killed' && api.take(enemy, '碎瓷沸汤', { limit: 1 })) api.ember(enemy, api.cell(enemy));
  } });
  api.onTrait('enemy_1299_ymkilr', {
    stealth({ enemy, stealthed }) {
      if (!stealthed && api.take(enemy, '趁隙拔刀:脱隐', { limit: 1 })) api.state(enemy).drawBladeUntil = battle.time + 4;
    },
    hit({ enemy, target, normal }) {
      if (!normal || !(battle.time < api.state(enemy).drawBladeUntil) || !api.take(enemy, '趁隙拔刀', { limit: 1 })) return;
      if (api.hasMark(enemy, target)) api.extra(enemy, target, 0.45, 'phys', '趁隙拔刀');
      else api.mark(enemy, target, '趁隙拔刀');
    },
  });
  api.onTrait('enemy_10054_cjhot', {
    spawn({ enemy }) {
      battle.every(0.5, () => {
        if (!api.onField(enemy)) return;
        const nearby = api.allies(enemy, { radius: 1, offspring: true, filter: u => api.meta(u).offspring && artifact({ child: u, offspringKind: api.meta(u).offspringKind }) });
        const here = api.cell(enemy);
        const flameNearby = [[0,0],[0,1],[1,0],[0,-1],[-1,0]].some(([dx,dy]) => api.emberAt(enemy, { x: here.x + dx, y: here.y + dy }));
        const target = api.foes(enemy)[0];
        if (target && (nearby.length || flameNearby) && api.take(enemy, '大火收汁', { cooldown: 6 })) {
          api.extra(enemy, target, 0.35, 'arts', '大火收汁');
        }
      }, { owner: enemy });
    },
    blocked({ enemy }) {
      if (api.take(enemy, '大火收汁:受阻', { limit: 1 })) api.ember(enemy, api.cell(enemy));
    },
  });
  api.on('stealth', ({ enemy, stealthed }) => {
    if (stealthed || !api.native(enemy)) return;
    const lanterns = api.allies(enemy, { radius: 2, filter: u => api.meta(u)?.species === 'enemy_1209_sfden' });
    for (const lantern of lanterns) {
      const radius = lantern.def.raw?.stats?.rawRangeRadius ?? 2;
      const dx = lantern.x - enemy.x, dy = lantern.y - enemy.y;
      if (dx * dx + dy * dy <= radius * radius + EPS) {
        api.emit('nearbyStealthLost', { enemy: lantern, target: enemy });
      }
    }
  });
  api.onTrait('enemy_1209_sfden', { nearbyStealthLost({ enemy, target }) {
    if (api.take(enemy, '遮灯护送', { limit: 1 })) api.shield(enemy, target, '遮灯护送', target.s.maxHp * 0.10, 4);
  } });
  api.onTrait('enemy_1207_sfji', {
    native({ enemy, kind, target }) {
      if (kind === 'spentBlade' && api.take(enemy, '刃落成阵', { limit: 1 })) api.mark(enemy, target, '刃落成阵');
    },
    death({ enemy, reason }) {
      if (reason === 'killed' && api.take(enemy, '刃落成阵', { limit: 1 })) api.mark(enemy, api.foes(enemy, { radius: 2 })[0], '刃落成阵');
    },
  });
}

function seaborn(api) {
  const { battle } = api;
  const tide = fields(api, 'tide');
  const painted = (enemy, pos, duration = 4) => tide.put(enemy, pos, duration);
  const nextElement = new WeakMap();
  const markElement = (enemy, target, element) => nextElement.set(target, {
    enemy, element, until: battle.time + 4, deployment: target.deploySeq,
  });
  api.raiseNextElement = markElement;
  api.on('elementQuery', ({ dmg, target, enemy }) => {
    const mark = nextElement.get(target);
    if (mark?.element !== dmg.element || mark.deployment !== target.deploySeq || !(battle.time < mark.until) || !api.sameLane(enemy, mark.enemy)) return;
    dmg.mul *= 1.2;
    nextElement.delete(target);
  });
  api.onBond(SEA, {
    element({ enemy, target }, tier) {
      if (target.kind !== 'op' || !api.take(enemy, SEA, { cooldown: api.value(enemy, SEA, 'cooldown', 6) })) return;
      painted(enemy, api.cell(target), api.value(enemy, SEA, 'tideSeconds', tier > 1 ? 6 : 4));
      if (tier >= 3) {
        const mate = api.foes(enemy, { center: target, radius: 2, filter: u => u !== target })[0];
        if (mate) painted(enemy, api.cell(mate));
      }
    },
    attack({ enemy, target }, tier) {
      if (!target) return;
      const pos = api.cell(enemy);
      const nearby = [[0,0],[0,1],[1,0],[0,-1],[-1,0]].map(([x, y]) => tide.at(enemy, { x: pos.x + x, y: pos.y + y }));
      if (!nearby.some(z => z && api.pieceKey(z.source) !== api.pieceKey(enemy))
        || !api.take(enemy, '海嗣:回复', { cooldown: api.value(enemy, SEA, 'cooldown', 6) })) return;
      const actual = api.heal(enemy, enemy, api.value(enemy, SEA, 'healPct', 6) / 100, '海嗣');
      if (actual > 0 && tier > 1) {
        api.moveSpeed(enemy, enemy, api.value(enemy, SEA, 'speedPct', 10) / 100, api.value(enemy, SEA, 'speedSeconds', 3), '海嗣');
      }
    },
  });
  api.onTrait('enemy_1148_dssbr', { hit({ enemy, target, normal, dmg }) {
    if (normal && dmg.applyWay === 'MELEE' && api.take(enemy, '腕足留痕', { limit: 1 })) {
      painted(enemy, api.cell(target));
      markElement(enemy, target, 'neural');
    }
  } });
  api.onTrait('enemy_1433_dsbasi', { move({ enemy, travel, to }) {
    if (tide.at(enemy, to) && api.take(enemy, '潮间觅食:体力', { limit: 1 })) {
      api.heal(enemy, enemy, 0.08, '潮间觅食');
      const mate = api.allies(enemy, { radius: 1 }).sort(injuredFirst)[0];
      if (mate) api.heal(enemy, mate, 0.08, '潮间觅食');
    } else if (travel.total + EPS >= 3 && !api.state(enemy).tideFed && api.take(enemy, '潮间觅食:造潮', { limit: 1 })) {
      painted(enemy, to);
    }
    if (tide.at(enemy, to)) api.state(enemy).tideFed = true;
  } });
  api.onTrait('enemy_2021_syfish', { element({ enemy, target, dmg, amount }) {
    if (dmg.element !== 'erosion' || !tide.at(enemy, api.cell(target))) return;
    const near = api.foes(enemy, { center: target, radius: 1, filter: u => u !== target })[0];
    if (near && api.take(enemy, '蚀骨回声', { cooldown: 8 })) {
      battle.dealElementDamage({ source: enemy, target: near, element: 'erosion',
        amount: amount * 0.35, tags: ['invasionDesignExtra'] });
    }
  } });
  api.onTrait('enemy_1435_dsflys', { attack({ enemy, target }) {
    if (!target || target.kind !== 'op' || !api.take(enemy, '高台播潮', { limit: 1 })) return;
    painted(enemy, api.cell(target));
    if (battle.grid.tile(target.tileR, target.tileC).height === 'HIGH') {
      const near = api.foes(enemy, { center: target, radius: 1, filter: u => u !== target && u.ground })[0];
      if (near) painted(enemy, api.cell(near));
    }
  } });
  api.onTrait('enemy_1436_dsdivi', {
    hp(e) {
      if (!fellBelow(e, 0.5) || !api.take(e.enemy, '分体护膜', { limit: 1 })) return;
      const { enemy } = e;
      api.entityState(enemy).splitCoat = true;
      api.shield(enemy, enemy, '分体护膜', enemy.s.maxHp * 0.12, 4);
      painted(enemy, api.cell(enemy));
    },
    spawnChild({ enemy, child, offspringKind }) {
      if (offspringKind === 'split' && api.entityState(enemy).splitCoat) {
        api.entityState(enemy).splitCoat = false;
        api.shield(enemy, child, '分体护膜', child.s.maxHp * 0.12, 4);
      }
    },
  });
  function waveBack(enemy) {
    const targets = api.foes(enemy, { radius: 1 }).slice(0, 2);
    if (!targets.length || !api.take(enemy, '回浪', { limit: 1 })) return;
    for (const target of targets) { api.extra(enemy, target, 0.30, 'arts', '回浪'); painted(enemy, api.cell(target)); }
  }
  api.onTrait('enemy_1234_dsubrl', {
    move({ enemy, to }) { if (tide.at(enemy, to)) waveBack(enemy); },
    blocked({ enemy }) { waveBack(enemy); },
  });
  api.onTrait('enemy_1437_dsfull', {
    death({ enemy, reason }) {
      if (reason !== 'killed' || !api.take(enemy, '送幼入流', { limit: 1 })) return;
      const pos = api.cell(enemy);
      painted(enemy, pos);
      painted(enemy, nextInvasionTile(api, enemy, 1, pos));
    },
    spawnChild({ enemy, child, offspringKind }) {
      if (offspringKind === 'death' && api.take(enemy, '送幼入流:幼体', { limit: 1 })) api.shield(enemy, child, '送幼入流', child.s.maxHp * 0.12, 5);
    },
  });
  function shareShell(enemy) {
    const mate = api.allies(enemy, { radius: 2 }).sort(injuredFirst)[0];
    if (mate && api.take(enemy, '摄壳分养', { limit: 1 })) api.heal(enemy, mate, 0.12, '摄壳分养');
  }
  api.onTrait('enemy_1438_dspred', {
    native({ enemy, kind }) { if (kind === 'shellConsumed') shareShell(enemy); },
    attack({ enemy }) { if (tide.at(enemy)) shareShell(enemy); },
  });
  api.onTrait('enemy_1439_dslntf', { hp(e) {
    const { enemy } = e;
    if ((!fellBelow(e, 0.5) && !(-e.delta > enemy.s.maxHp * 0.1)) || !api.take(enemy, '破壳奔潮', { limit: 1 })) return;
    for (const n of [1, 2]) painted(enemy, nextInvasionTile(api, enemy, n));
    api.moveSpeed(enemy, enemy, 0.15, 4, '破壳奔潮');
  } });
  api.onTrait('enemy_2025_syufo', {
    move({ enemy, to }) {
      if (tide.at(enemy, to) && api.take(enemy, '低空破浪', { cooldown: 8 })) {
        api.moveSpeed(enemy, enemy, 0.20, 3, '低空破浪');
        api.entityState(enemy).lowTide = true;
      }
    },
    hit({ enemy, target, normal }) {
      if (!normal || !api.entityState(enemy).lowTide) return;
      delete api.entityState(enemy).lowTide;
      api.extra(enemy, target, 0.25, 'arts', '低空破浪');
    },
  });
}

function slugs(api) {
  const { battle } = api;
  const bags = fields(api, 'poison');
  function put(enemy, pos, tier = 0, name = '源石虫') {
    const percent = api.value(enemy, SLUG, 'damagePct', tier > 1 ? 55 : 40) / 100;
    const duration = name === '源石虫' ? api.value(enemy, SLUG, 'duration', 4) : 4;
    return bags.put(enemy, pos, duration, { percent, tier, name });
  }
  function burst(enemy, bag) {
    if (!bag || api.pieceKey(enemy) === api.pieceKey(bag.source)) return;
    if (bag.name === '源石虫' && !api.take(enemy, '源石虫:引爆', { scope: 'seat', cooldown: api.value(bag.source, SLUG, 'cooldown', 5) })) return;
    bags.remove(enemy, bag.pos);
    api.note(bag.source, '气囊引爆', bag.pos);
    const targets = api.foes(enemy, { center: bag.pos, radius: 1 });
    const mark = api.meta(enemy).species === 'enemy_1021_bslime' && api.take(enemy, '爆心过压', { limit: 1 });
    const chill = api.meta(enemy).species === 'enemy_1067_snslime' && api.take(enemy, '凝霜腔', { limit: 1 });
    const healingCut = api.meta(bag.source).species === 'enemy_1424_lrboom' && api.take(bag.source, '污囊沉积', { limit: 1 });
    for (const target of targets) {
      if (bag.name !== '逃逸轨迹' || api.take(bag.source, '逃逸轨迹:伤害', { scope: 'target', target, cooldown: 1 })) {
        api.extra(bag.source, target, bag.percent, 'arts', bag.name);
      }
      if (mark) api.mark(enemy, target, '爆心过压');
      if (chill) api.buff(enemy, target, '凝霜腔', 3, { moveMul: 0.85, aspd: -15 });
      if (healingCut) api.buff(bag.source, target, '污囊沉积', 4, { healingTakenMul: 0.75 });
    }
    if (bag.tier > 1) api.shield(bag.source, enemy, '源石虫', enemy.s.maxHp * api.value(bag.source, SLUG, 'shieldPct', 8) / 100, 4);
    battle.fx('explode', { ...bag.pos, r: 1, kind: 'deathBoom' });
  }
  api.onBond(SLUG, {
    hp(e, tier) {
      if (fellBelow(e, 0.5) && api.take(e.enemy, SLUG, { limit: 1 })) put(e.enemy, api.cell(e.enemy), tier);
    },
    death({ enemy, reason }, tier) {
      if (reason === 'killed' && api.take(enemy, SLUG, { limit: 1 })) put(enemy, api.cell(enemy), tier);
    },
  });
  api.on('enterCell', ({ enemy, to }) => { if (api.native(enemy)) burst(enemy, bags.at(enemy, to)); });
  api.onTrait('enemy_1007_slime', { blocked({ enemy, target }) {
    if (api.take(enemy, '探路气泡', { limit: 1 })) put(enemy, api.cell(target), api.tier(enemy, SLUG), '探路气泡');
  } });
  api.onTrait('enemy_1021_bslime', { hit({ enemy, target, tags }) {
    if (tags.includes('nativeDeathExplosion') && api.hasMark(enemy, target)) api.extra(enemy, target, 0.35, 'arts', '爆心过压');
  } });
  api.onTrait('enemy_1305_mhslim', { hit({ enemy, target, normal }) {
    if (!normal || !api.take(enemy, '沸液破囊', { cooldown: 8 })) return;
    const pos = api.cell(target);
    api.ember(enemy, target);
    burst(enemy, bags.at(enemy, pos));
  } });
  api.onTrait('enemy_1067_snslime', {
    native({ enemy, kind, targets }) {
      if (kind !== 'deathExplosion' || !api.take(enemy, '凝霜腔', { limit: 1 })) return;
      for (const target of targets) if (target.kind === 'op') api.buff(enemy, target, '凝霜腔', 3, { moveMul: 0.85, aspd: -15 });
    },
  });
  api.onTrait('enemy_10001_trslim', { hp(e) {
    if (!fellBelow(e, 0.5) || !api.take(e.enemy, '逃逸轨迹', { limit: 1 })) return;
    put(e.enemy, api.cell(e.enemy), api.tier(e.enemy, SLUG), '逃逸轨迹');
    put(e.enemy, nextInvasionTile(api, e.enemy), api.tier(e.enemy, SLUG), '逃逸轨迹');
  } });
  api.onTrait('enemy_1424_lrboom', { death({ enemy, reason }) {
    if (reason === 'killed') put(enemy, api.cell(enemy), api.tier(enemy, SLUG), '污囊沉积');
  } });
}

function court(api) {
  const { battle } = api;
  api.onBond(COURT, { mark({ enemy, target }, tier) {
    const mate = api.allies(enemy, { center: target, radius: api.value(enemy, COURT, 'radius', 2),
      filter: u => api.tier(u, COURT) > 0 && api.pieceKey(u) !== api.pieceKey(enemy) })[0];
    if (mate && api.take(enemy, COURT, { scope: 'seat', cooldown: api.value(enemy, COURT, 'cooldown', 4) })) {
      const duration = api.value(enemy, COURT, 'markSeconds', 4);
      api.entityState(mate).courtHit = { enemy, target, tier, deployment: target.deploySeq, until: battle.time + duration };
    }
  } });
  api.on('hit', ({ enemy, target, normal }) => {
    const entry = api.entityState(enemy).courtHit;
    if (!normal || !entry || entry.target !== target || entry.deployment !== target.deploySeq || !(battle.time < entry.until)) return;
    delete api.entityState(enemy).courtHit;
    const value = (key, fallback) => api.value(entry.enemy, COURT, key, fallback);
    const extra = api.extra(enemy, target, value('damagePct', [30, 42, 48][entry.tier - 1]) / 100, 'phys', '萨卡兹', {
      defIgnorePct: value('ignoreDefPct', entry.tier > 1 ? 15 : 0) / 100,
    });
    if (extra > 0 && entry.tier > 2 && api.onField(entry.enemy)) api.encourage(enemy, entry.enemy, '传令进击');
  });
  api.onTrait('enemy_1071_dftman', { hit({ enemy, target }) {
    if (!api.take(enemy, '试锋', { limit: 1 })) return;
    api.mark(enemy, target, '试锋');
    const mate = api.allies(enemy, { center: target, filter: u => u.def.applyWay === 'MELEE'
      && api.pieceKey(u) !== api.pieceKey(enemy) })[0];
    if (mate) api.moveSpeed(enemy, mate, 0.15, 3, '试锋');
  } });
  api.onTrait('enemy_1072_dlancer', { hit({ enemy, target, tags }) {
    if (!tags.includes('rush') || !api.take(enemy, '贯甲开道', { cooldown: 8 })) return;
    const has = api.hasMark(enemy, target);
    api.mark(enemy, target, '贯甲开道');
    if (!has) return;
    const at = nextInvasionTile(api, enemy, 1, api.cell(target));
    if (at) for (const victim of api.foes(enemy, { center: at, radius: 0 })) api.extra(enemy, victim, 0.40, 'phys', '贯甲开道');
  } });
  api.onTrait('enemy_1229_darmy', { element({ enemy, target, dmg }) {
    if (dmg.element === 'apoptosis' && api.take(enemy, '凋亡刀痕', { limit: 1 })) {
      api.mark(enemy, target, '凋亡刀痕');
      api.raiseNextElement(enemy, target, 'apoptosis');
    }
  } });
  api.onTrait('enemy_1413_mmstck', { hit({ enemy, target, tags }) {
    if (!tags.includes('rush') || !api.take(enemy, '赏金冲锋', { limit: 1 })) return;
    if (!api.hasMark(enemy, target)) api.mark(enemy, target, '赏金冲锋');
    else {
      const ally = api.allies(enemy, { radius: 1 }).sort(injuredFirst)[0];
      if (ally) api.heal(enemy, ally, 0.10, '赏金冲锋');
    }
  } });
  api.onTrait('enemy_1010_demon', { hit({ enemy, target, normal, dmg }) {
    if (!normal) return;
    if (api.hasMark(enemy, target)) {
      if (api.take(enemy, '压刃', { cooldown: 6 })) api.buff(enemy, target, '压刃', 4, { aspd: -20 });
    } else if (dmg.applyWay === 'MELEE' && api.take(enemy, '压刃:首击', { limit: 1 })) api.mark(enemy, target, '压刃');
  } });
  api.onTrait('enemy_1275_dwlock_2', { hit({ enemy, target, tags }) {
    if (!tags.includes('deathEye') || !api.hasMark(enemy, target)) return;
    const neighbor = api.foes(enemy, { center: target, filter: u => u !== target })[0];
    if (neighbor && api.take(enemy, '王庭宣判', { cooldown: 8 })) api.mark(enemy, neighbor, '王庭宣判');
  } });
  const bounty = new WeakMap();
  api.onTrait('enemy_1363_spnshd_2', { hurt({ enemy, source, normal }) {
    if (!normal || source?.kind !== 'op' || !api.take(enemy, '引敌血契', { limit: 1 })) return;
    api.mark(enemy, source, '引敌血契');
    const entries = bounty.get(source) ?? [];
    entries.push({ enemy, deployment: source.deploySeq });
    bounty.set(source, entries);
  } });
  api.on('hit', ({ enemy, target }) => {
    const entries = bounty.get(target);
    if (!entries) return;
    for (let i = entries.length - 1; i >= 0; i--) {
      const entry = entries[i];
      if (!api.onField(entry.enemy) || target.deploySeq !== entry.deployment || !api.hasMark(entry.enemy, target)) { entries.splice(i, 1); continue; }
      if (entry.enemy === enemy || !api.sameLane(entry.enemy, enemy) || api.distance(entry.enemy, enemy) > 2) continue;
      entries.splice(i, 1);
      api.shield(enemy, entry.enemy, '引敌血契', entry.enemy.s.maxHp * 0.10, 5);
    }
  });
  api.onTrait('enemy_1320_wdrrl_2', { native({ enemy, kind, targets }) {
    if (kind !== 'firstAoe' || !api.take(enemy, '破阵缺口', { limit: 1 })) return;
    const tough = targets.filter(u => u.kind === 'op' && api.onField(u)).sort((a, b) => b.s.def - a.s.def || a.id - b.id)[0];
    if (!tough) return;
    api.mark(enemy, tough, '破阵缺口');
    api.buff(enemy, tough, '破阵缺口', 4, { defMul: 0.85 });
  } });
}

export function installInvasionOrigins(api) {
  flame(api);
  seaborn(api);
  slugs(api);
  court(api);
  installInvasionBloodline(api, fields, nextInvasionTile);
}
