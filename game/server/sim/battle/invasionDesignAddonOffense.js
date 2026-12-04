const ELEMENT = 'mon_v2_addon_element';
const DOT = 'mon_v2_addon_dot';
const CRITIC = 'mon_v2_addon_critic';
const INVISIBLE = 'mon_v2_addon_invisible';
const EPSILON = 1e-8;
const PERIODIC_TAGS = new Set(['dot', 'periodic', 'parasite', 'invasionDesignEmber']);
const INDIRECT_TAGS = new Set(['invasionDesignExtra', 'invasionBond', 'invasionCameraRepeat', 'burst', 'hpLoss']);

const periodic = dmg => dmg.attackType === 'BUFF' || !!dmg.periodicOwner || dmg.tags?.some(tag => PERIODIC_TAGS.has(tag));
const direct = dmg => dmg && !dmg.sourceless && !dmg.origin && dmg.attackType !== 'ADDITION'
  && !periodic(dmg) && !dmg.tags?.some(tag => INDIRECT_TAGS.has(tag));
const operator = unit => unit?.side === 'ally' && unit.kind === 'op';
const roundTarget = target => ({ scope: 'roundTarget', target });
const hasAttack = dmg => Number.isSafeInteger(dmg.attackId) && dmg.attackId > 0;

function installElement(api) {
  const { battle } = api;
  const bySource = new WeakMap();

  function attacks(enemy, target) {
    let byTarget = bySource.get(enemy);
    if (!byTarget) bySource.set(enemy, byTarget = new WeakMap());
    let records = byTarget.get(target);
    if (!records) byTarget.set(target, records = new Map());
    return records;
  }

  function boosted(enemy, target, dmg) {
    const record = attacks(enemy, target).get(dmg.attackId);
    return record ?? (api.useCount(enemy, ELEMENT, roundTarget(target)) + 1 >= api.value(enemy, ELEMENT, 'attackCount', 2));
  }

  function recordAttack({ enemy, target, dmg }) {
    const records = attacks(enemy, target);
    if (records.has(dmg.attackId)) return;
    records.set(dmg.attackId, boosted(enemy, target, dmg));
    api.take(enemy, ELEMENT, { ...roundTarget(target), limit: Number.MAX_SAFE_INTEGER });
  }

  api.onBond(ELEMENT, {
    addonElementLanded: recordAttack,
    addonElementInput({ enemy, target, dmg }, tier) {
      if (boosted(enemy, target, dmg)) dmg.mul *= 1 + api.value(enemy, ELEMENT, 'elementPct', tier > 1 ? 35 : 20) / 100;
    },
    addonElementBurst({ enemy, target, dmg }, tier) {
      const seconds = api.value(enemy, ELEMENT, 'encourageSeconds', tier > 1 ? 4 : 0);
      if (tier > 1 && seconds > 0 && attacks(enemy, target).get(dmg.attackId)) api.encourage(enemy, enemy, '元素', seconds);
    },
  });

  const dispatch = (event, source, target, dmg) => {
    if (operator(target) && api.tier(source, ELEMENT) && direct(dmg) && hasAttack(dmg)) {
      api.emit(event, { enemy: source, target, dmg });
    }
  };
  const landed = ({ source, target, dmg }) => dispatch('addonElementLanded', source, target, dmg);
  // Positive HP damage is registered before native on-damage kits apply riders from that hit.
  battle.on('damageApplied', landed, { priority: 200 });
  battle.on('invasionShieldAbsorbed', landed);
  battle.on('elementHit', ({ source, target, dmg }) => dispatch('addonElementInput', source, target, dmg), { priority: 100 });
  battle.on('elementApplied', landed, { priority: 200 });
  battle.on('elementBurst', ({ source, target, dmg }) => dispatch('addonElementBurst', source, target, dmg));
}

function installDot(api) {
  api.onBond(DOT, {
    addonDot({ enemy, damage }, tier) {
      damage.amount *= 1 + api.value(enemy, DOT, 'damagePct', tier > 1 ? 40 : 25) / 100;
    },
  });
  api.battle.on('damageOutput', damage => {
    const { source, target, dmg } = damage;
    const enemy = dmg.periodicOwner ?? source;
    if (target.side === 'ally' && api.tier(enemy, DOT) && !dmg.origin && periodic(dmg)) {
      api.emit('addonDot', { enemy, damage });
    }
  });
}

function installCritic(api) {
  const { battle } = api;
  const byTarget = new WeakMap(), processed = new WeakSet();
  function hit({ enemy, target, source, dmg }, tier) {
    if (enemy !== source || !direct(dmg) || !api.onField(target) || processed.has(dmg)) return;
    processed.add(dmg);
    let record = byTarget.get(target);
    if (record?.deployment !== target.deploySeq) {
      byTarget.set(target, record = { deployment: target.deploySeq, lanes: new Map() });
    }
    const lane = api.lane(enemy), piece = api.pieceKey(enemy);
    let hits = record.lanes.get(lane);
    if (!hits) record.lanes.set(lane, hits = new Map());
    const window = api.value(enemy, CRITIC, 'windowSeconds', 4);
    let partner = false;
    for (const [key, at] of hits) {
      if (battle.time - at > window + EPSILON) hits.delete(key);
      else if (key !== piece) partner = true;
    }
    hits.set(piece, battle.time);
    const layers = api.value(enemy, CRITIC, 'weaknessLayers', tier);
    if (partner && layers > 0 && api.take(enemy, CRITIC, { ...roundTarget(target), cooldown: api.value(enemy, CRITIC, 'cooldown', 6) })) {
      api.mark(enemy, target, '致命', layers);
    }
  }

  api.onBond(CRITIC, { hit, addonCriticShieldHit: hit });
  battle.on('invasionShieldAbsorbed', ({ source, target, dmg }) => {
    if (operator(target) && api.tier(source, CRITIC)) api.emit('addonCriticShieldHit', { enemy: source, source, target, dmg });
  });
}

export function installInvasionAddonOffense(api) {
  installElement(api);
  installDot(api);
  installCritic(api);
  api.onBond(INVISIBLE, {
    stealth({ enemy }, tier) {
      if (!api.onField(enemy)) return;
      const fraction = api.value(enemy, INVISIBLE, 'damagePct', tier > 1 ? 80 : 50) / 100;
      const center = api.cell(enemy);
      const targets = api.foes(enemy, { center, radius: Math.SQRT2,
        filter: target => target.tileC !== center.x || target.tileR !== center.y });
      for (const target of targets) api.extra(enemy, target, fraction, 'true', '隐匿', { attackType: 'SPLASH', ignoreSelect: true });
    },
  });
}
