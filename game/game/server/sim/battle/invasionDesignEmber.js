import { placeTileFx, removeTileFx } from './tileFx.js';

const EMBER = 'mon_v2_embers';
const VINE = 'enemy_10067_ftsjc';
const SEED = 'enemy_10065_ftzlc';
const STALKER = 'enemy_1270_nhstlk';
const CANNON = 'enemy_10122_uacann_2';
const BOOMER = 'enemy_1405_boomer_2';
const EPSILON = 1e-8;

export function installInvasionEmberTraits(api) {
  const { battle } = api;
  const zones = new Map();
  battle.on('battleEnd', () => {
    for (const fire of zones.values()) fire.timer?.cancel();
    zones.clear();
  });
  const cellKey = (source, pos) => JSON.stringify([api.seat(source), pos.x, pos.y]);
  const get = (source, pos) => {
    const fire = zones.get(cellKey(source, pos));
    return fire && battle.time < fire.until - EPSILON ? fire : null;
  };

  api.emberAt = get;
  api.ember = (source, posOrTarget, { duration = 4, credit = false, coefficient = 0.12, secondary = false } = {}) => {
    const target = posOrTarget?.kind === 'op' ? posOrTarget : null;
    const pos = target ? api.cell(target) : posOrTarget;
    if (!pos || !battle.grid.inRect(pos.y, pos.x) || duration <= 0) return null;
    const key = cellKey(source, pos);
    const previous = zones.get(key);
    previous?.timer?.cancel();
    const attack = source.s.atk;
    const fire = { source, pos, until: battle.time + duration, credit, attacked: new Set(), boosted: new Set(), secondary };
    zones.set(key, fire);
    placeTileFx(battle, 'burning:' + key, 'burning', pos.x, pos.y, 0, duration);
    battle.fx('zone', { x: pos.x, y: pos.y, r: 0.49, dur: duration, kind: 'burning', tileFx: true });
    api.note(source, '余火', { x: pos.x, y: pos.y, duration });
    for (const unit of api.allies(source, { center: pos, includeSelf: true, radius: 0,
      filter: u => api.meta(u)?.species === SEED })) api.state(unit).emberWick = true;
    api.emit('area', { action: previous ? previous.source === source ? 'refresh' : 'replace' : 'place',
      kind: 'burning', enemy: source, pos, fire });
    api.emit('ember', { enemy: source, source, target, pos, fire, secondary });
    let credited = false;
    fire.timer = battle.every(1, (_battle, timer) => {
      if (zones.get(key) !== fire) { timer.cancel(); return; }
      if (battle.time <= fire.until + EPSILON) for (const enemy of api.foes(source, { center: pos, radius: 0 })) {
        const damage = battle.dealDamage({ source: api.onField(source) ? source : null, credit: source, target: enemy,
          amount: attack * coefficient, type: 'arts', attackType: 'BUFF', periodicOwner: source,
          tags: ['invasionDesignExtra', 'invasionDesignEmber'], canDodge: false });
        if (damage > 0 && credit && !credited && zones.get(key) === fire) { api.credit(source); credited = true; }
      }
      if (battle.time + EPSILON >= fire.until && zones.get(key) === fire) {
        zones.delete(key);
        timer.cancel();
        removeTileFx(battle, 'burning:' + key);
        api.emit('area', { action: 'expire', kind: 'burning', enemy: source, pos, fire });
      }
    });
    return fire;
  };

  api.onBond(EMBER, {
    ember({ enemy, target, fire, pos }, tier) {
      if (!target) return;
      const range = api.value(enemy, EMBER, 'encourageRange', 2);
      const allies = api.allies(enemy, { center: pos, radius: range, filter: u => api.tier(u, EMBER) > 0 });
      const count = api.value(enemy, EMBER, 'encourageCount', tier > 1 ? 2 : 1);
      if (!allies.length || !api.take(enemy, EMBER, { cooldown: api.value(enemy, EMBER, 'cooldown', 6) })) return;
      for (const ally of allies.slice(0, count)) {
        api.encourage(enemy, ally, '余火');
        if (tier > 1) fire.boosted.add(ally);
      }
    },
  });
  api.on('hit', ({ enemy, target, normal }) => {
    if (!normal) return;
    const fire = get(enemy, api.cell(target));
    if (!fire?.boosted.has(enemy) || fire.attacked.has(enemy) || !api.sameLane(fire.source, enemy)) return;
    fire.attacked.add(enemy);
    api.extra(enemy, target, api.value(fire.source, EMBER, 'bonusDamagePct', 20) / 100, 'arts', '火场接棒');
  });

  function igniteVine(enemy, target) {
    if (!target || !api.take(enemy, '引火根须', { limit: 1 })) return;
    const level = api.growth(enemy);
    const duration = level >= 1 ? 5 : api.value(enemy, EMBER, 'emberSeconds', 4);
    const preferred = get(enemy, api.cell(target)) && api.foes(enemy, { center: target, radius: level >= 2 ? 3 : 2,
      filter: u => u !== target })[0];
    api.ember(enemy, preferred || target, { duration, credit: true, coefficient: api.value(enemy, EMBER, 'emberDamagePct', 12) / 100 });
  }
  api.onTrait(VINE, {
    attack({ enemy, target, isSkill }) { if (!isSkill && target?.kind === 'op') igniteVine(enemy, target); },
    hit({ enemy, target, normal }) {
      // A simulated native hit can carry no attack turn (e.g. an imported headless replay tick).
      if (normal) igniteVine(enemy, target);
    },
  });

  api.onTrait(SEED, {
    move({ enemy, to }) { if (get(enemy, to)) api.state(enemy).emberWick = true; },
    death({ enemy, reason }) {
      if (reason !== 'killed') return;
      const target = api.foes(enemy, { radius: 2 })[0];
      if (!target) return;
      const lit = api.state(enemy).emberWick || !!enemy.mem.ab?.ignited;
      api.ember(enemy, target, { duration: lit ? api.value(enemy, EMBER, 'emberSeconds', 4) : 2,
        coefficient: api.value(enemy, EMBER, 'emberDamagePct', 12) / 100 });
    },
  });

  api.onTrait(STALKER, {
    hit({ enemy, target, normal }) {
      const fire = get(enemy, api.cell(target));
      if (!normal || !(fire || api.hasStatus(target, 'ab:bleed') || api.hasStatus(target, 'burn'))
        || !api.take(enemy, '嗅烬', { cooldown: 6 })) return;
      api.heal(enemy, enemy, 0.05, '嗅烬');
      if (fire) api.buff(enemy, target, '嗅烬', 3, { healingTakenMul: 0.75 });
    },
  });

  api.onTrait(CANNON, {
    native({ enemy, targets, kind }) {
      if (kind !== 'artilleryImpact') return;
      const landed = targets.filter(unit => unit.kind === 'op' && api.onField(unit));
      const target = landed.find(unit => !get(enemy, api.cell(unit))) ?? landed[0];
      if (!target || !api.take(enemy, '重炮封路', { cooldown: 8 })) return;
      api.ember(enemy, target, { duration: api.value(enemy, EMBER, 'emberSeconds', 4),
        coefficient: api.value(enemy, EMBER, 'emberDamagePct', 12) / 100 });
    },
  });

  api.onTrait(BOOMER, {
    hit({ enemy, target, tags }) {
      if (!tags.includes('boomerProjectile') || !api.take(enemy, '曳光引信', { limit: 1 })) return;
      api.ember(enemy, target, { duration: api.value(enemy, EMBER, 'emberSeconds', 4),
        coefficient: api.value(enemy, EMBER, 'emberDamagePct', 12) / 100 });
    },
    boomerFinished({ enemy, pos }) {
      if (api.take(enemy, '曳光引信', { limit: 1 })) api.ember(enemy, pos, {
        duration: api.value(enemy, EMBER, 'emberSeconds', 4), coefficient: api.value(enemy, EMBER, 'emberDamagePct', 12) / 100,
      });
    },
  });
}
