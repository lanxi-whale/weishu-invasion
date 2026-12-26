import { installRedGateRuntime } from './redGateRuntime.js';
import { installInvasionAddonOffense } from './invasionDesignAddonOffense.js';
import { installInvasionAddonSupport } from './invasionDesignAddonSupport.js';
import { installInvasionAddonDefense } from './invasionDesignAddonDefense.js';
import { installInvasionRushTraits } from './invasionDesignRush.js';
import { installInvasionEmberTraits } from './invasionDesignEmber.js';
import { installInvasionOrigins } from './invasionDesignOrigins.js';
import { installInvasionFormations } from './invasionDesignFormations.js';
import { installInvasionSpecialists } from './invasionDesignSpecialists.js';
import { installInvasionTactics } from './invasionDesignTactics.js';
import { hypot } from '../detmath.js';
import { WEAKNESS_SECONDS, WEAKNESS_LIMIT, applyWeakness, findWeakness } from './invasionWeakness.js';

export const INVASION_DESIGN_VERSION = 'invasion-v2';
const EXTRA = 'invasionDesignExtra';
const EPSILON = 1e-8;
// Keep the handlers for a previously serialized wave outside the live catalogue.
const archivedBonds = new Set(['mon_v2_vanguard', 'mon_v2_mutual', 'mon_v2_smoke']);

export const invasionMeta = unit => {
  const meta = unit?.invasionBonds;
  return meta?.version === INVASION_DESIGN_VERSION && (meta.seat ?? unit.sourcePlayerId) != null ? meta : null;
};
const seat = unit => invasionMeta(unit)?.seat ?? unit?.sourcePlayerId ?? null;
const native = unit => !!invasionMeta(unit) && !unit.invasionBonds.offspring;
const identities = new WeakMap();
function identity(unit) {
  const info = invasionMeta(unit);
  if (!info) return null;
  let id = identities.get(unit);
  if (!id || id.info !== info || id.owner !== unit.ownerId) {
    const sid = info.seat ?? unit.sourcePlayerId;
    id = {
      info, owner: unit.ownerId,
      piece: JSON.stringify([sid, info.sourceUid ?? unit.id]),
      lane: JSON.stringify([sid, info.gate ?? null, unit.ownerId ?? null]),
      laneScope: JSON.stringify([sid, info.gate ?? null]),
      seat: sid,
    };
    identities.set(unit, id);
  }
  return id;
}
const pieceKey = unit => identity(unit)?.piece ?? JSON.stringify([seat(unit), unit?.id]);
const lane = unit => identity(unit)?.lane ?? JSON.stringify([seat(unit), null, unit?.ownerId ?? null]);
const sameLane = (a, b) => !!invasionMeta(a) && !!invasionMeta(b)
  && seat(a) === seat(b) && a.invasionBonds.gate === b.invasionBonds.gate && a.ownerId === b.ownerId;
const onField = unit => !!unit?.alive && unit.deployed && !unit.hidden && unit.hp > 0;
const tileRow = unit => unit.side === 'enemy' ? Math.round(unit.y) : unit.tileR;
const tileCol = unit => unit.side === 'enemy' ? Math.round(unit.x) : unit.tileC;
const cell = unit => ({ x: tileCol(unit), y: tileRow(unit) });
const point = unit => unit?.side ? cell(unit) : unit;
const distanceSq = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
const compareArrival = (a, b) => a.deploySeq - b.deploySeq || a.id - b.id;
const nativeHit = dmg => !dmg?.tags?.includes(EXTRA);

function sortedNear(list, center, radius, filter) {
  const origin = point(center);
  const radiusSq = radius * radius + EPSILON;
  const nearby = [];
  for (const unit of list) {
    const distance = (tileCol(unit) - origin.x) ** 2 + (tileRow(unit) - origin.y) ** 2;
    if (distance <= radiusSq && filter(unit)) nearby.push({ unit, distance });
  }
  nearby.sort((a, b) => a.distance - b.distance || compareArrival(a.unit, b.unit));
  return nearby.map(entry => entry.unit);
}

function scopeKey(unit, scope, target) {
  if (scope === 'seat') return JSON.stringify([seat(unit)]);
  if (scope === 'lane') return identity(unit)?.laneScope ?? JSON.stringify([seat(unit), null]);
  if (scope === 'entity') return unit?.id;
  if (scope === 'roundTarget') return JSON.stringify([seat(unit), target?.ownerId, target?.uid ?? target?.id]);
  if (scope === 'target') return JSON.stringify([seat(unit), target?.id, target?.deploySeq]);
  return pieceKey(unit);
}

// Installed only for a revised invasion wave; ordinary enemy/legacy events never dispatch into this state.
export function installInvasionDesign(battle, ruleset = null) {
  if (battle._invasionDesign) return battle._invasionDesign;
  const listeners = new Map();
  const traitSpecies = new Set(), bondIds = new Set();
  let listenerCount = 0, registration = null;
  let dispatchCache = new WeakMap();
  const byLane = new Map(), bySeat = new Map();
  const usage = new Map();
  for (const [key, entry] of Object.entries(battle.flags.invasionDesignUsage ?? {})) {
    if (Number.isSafeInteger(entry?.n) && entry.n > 0 && Number.isFinite(entry.remaining) && entry.remaining >= 0) {
      usage.set(key, { n: entry.n, next: entry.remaining, carry: true, limited: entry.limited === true });
    }
  }
  const perPiece = new Map();
  const travel = new WeakMap();
  const perEntity = new WeakMap();
  const parents = new WeakMap();
  const growth = battle.invasionGrowthCredits = new Map();

  const route = unit => {
    let record = travel.get(unit);
    if (!record) travel.set(unit, record = { total: 0, continuous: 0, blockedRun: 0, run: 0, last: -Infinity });
    return record;
  };
  function register(event, fn, type = null, identity = null) {
    let index = listeners.get(event);
    if (!index) listeners.set(event, index = { general: [], traits: new Map(), bonds: new Map() });
    const entry = { fn, order: listenerCount++, identity };
    if (type === null) index.general.push(entry);
    else {
      let entries = index[type].get(identity);
      if (!entries) index[type].set(identity, entries = []);
      entries.push(entry);
    }
    registration = null;
    dispatchCache = new WeakMap();
  }
  function handlersFor(index, original) {
    const matchingTraits = original?.trait ? index.traits.get(original.species) : null;
    const tiers = original?.tiers;
    let entries = index.general;
    if (matchingTraits) entries = entries.concat(matchingTraits);
    if (tiers && index.bonds.size) {
      for (const id in tiers) {
        if (!(tiers[id] > 0)) continue;
        const handlers = index.bonds.get(id);
        if (handlers) entries = entries.concat(handlers);
      }
    }
    if (entries !== index.general) entries.sort((a, b) => a.order - b.order);
    return entries;
  }
  function dispatch(event, info) {
    const index = listeners.get(event);
    if (!index) return;
    const unit = info.enemy;
    const meta = invasionMeta(unit);
    const original = meta && !meta.offspring ? meta : null;
    let entries;
    if (original?.revision) {
      // Official waves lock the rule snapshot for each source chess before spawning.
      let record = dispatchCache.get(original);
      if (!record) dispatchCache.set(original, record = new Map());
      if (!record.has(event)) record.set(event, handlersFor(index, original));
      entries = record.get(event);
    } else entries = handlersFor(index, original);
    const tiers = original?.tiers;
    const name = 'invasionDesign:' + event;
    const source = unit ?? info.source ?? info.target;
    for (const { fn, identity } of entries) battle._safe(fn, name, source, info, tiers?.[identity]);
  }

  const api = {
    battle, meta: invasionMeta, native, seat, lane, sameLane, onField, pieceKey, cell, route,
    parent: unit => parents.get(unit) ?? null,
    tier: (unit, id) => native(unit) ? invasionMeta(unit)?.tiers?.[id] ?? 0 : 0,
    value(unit, id, param, fallback) {
      const snapshot = invasionMeta(unit)?.values?.[id];
      const v = snapshot?.params?.[param] ?? snapshot?.[param];
      return Number.isFinite(v) ? v : fallback;
    },
    growth(unit) {
      const meta = invasionMeta(unit);
      const n = meta?.growthPoints ?? 0;
      return (meta?.trait?.growth?.thresholds ?? []).filter(limit => n >= limit).length;
    },
    state(unit) {
      const key = pieceKey(unit);
      let state = perPiece.get(key);
      if (!state) perPiece.set(key, state = Object.create(null));
      return state;
    },
    entityState(unit) {
      let state = perEntity.get(unit);
      if (!state) perEntity.set(unit, state = Object.create(null));
      return state;
    },
    useCount(unit, key, { scope = 'piece', target = null } = {}) {
      return usage.get(JSON.stringify([scope, scopeKey(unit, scope, target), key]))?.n ?? 0;
    },
    take(unit, key, { cooldown = 0, limit = Infinity, scope = 'piece', target = null } = {}) {
      const k = JSON.stringify([scope, scopeKey(unit, scope, target), key]);
      const used = usage.get(k);
      if (used && (used.n >= limit || battle.time + EPSILON < used.next)) return false;
      if (!(limit > 0)) return false;
      const carry = scope === 'piece' || scope === 'seat' || scope === 'lane' || (scope === 'roundTarget' && target?.uid != null);
      usage.set(k, { n: (used?.n ?? 0) + 1, next: battle.time + cooldown, carry, limited: Number.isFinite(limit) });
      return true;
    },
    // A re-entering body is a new entity, but its source piece and original gate remain in this wave.
    roundUsage() {
      const entries = [];
      for (const [key, used] of usage) {
        const remaining = Math.max(0, used.next - battle.time);
        if (used.carry && (used.limited || remaining > EPSILON)) {
          entries.push([key, { n: used.n, remaining, ...(used.limited ? { limited: true } : {}) }]);
        }
      }
      return Object.fromEntries(entries);
    },
    on: register,
    onTrait(species, handlers) {
      for (const [event, handler] of Object.entries(handlers)) {
        traitSpecies.add(species);
        register(event, handler, 'traits', species);
      }
    },
    onBond(id, handlers) {
      if (!archivedBonds.has(id)) bondIds.add(id);
      registration = null;
      for (const [event, handler] of Object.entries(handlers)) register(event, handler, 'bonds', id);
    },
    get registration() {
      return registration ??= Object.freeze({
        traits: Object.freeze([...traitSpecies].sort()),
        bonds: Object.freeze([...bondIds].sort()),
        listenerCount,
      });
    },
    allies(source, { center = source, radius = Infinity, includeSelf = false, offspring = false, sameGate = true, filter = () => true } = {}) {
      const group = identity(source);
      if (!group) return [];
      const list = sameGate ? byLane.get(group.lane) : bySeat.get(group.seat);
      if (!list?.size) return [];
      return sortedNear(list, center, radius, u => onField(u) && (sameGate || u.ownerId === group.owner)
        && (includeSelf || u !== source) && (offspring || native(u)) && filter(u));
    },
    foes(source, { center = source, radius = Infinity, filter = () => true } = {}) {
      return sortedNear(battle.allyUnits, center, radius, u => onField(u) && u.kind === 'op'
        && (source.ownerId == null || source.ownerId === u.ownerId) && filter(u));
    },
    hasStatus(unit, key) { return !!unit?.findBuff(key) || !!unit?.buffs?.some(b => b.status === key); },
    hasMark(source, target, matches) { return !!findWeakness(target, battle.time, lane(source), matches); },
    markSource(source, target, matches) { return findWeakness(target, battle.time, lane(source), matches)?.source ?? null; },
    markedBy(source, target, label) {
      return api.hasMark(source, target, buff => buff.data.label === label);
    },
    mark(source, target, label = '破绽', layers = 1) {
      if (!invasionMeta(source)) return false;
      const stacks = applyWeakness(battle, target, source, lane(source), label, layers);
      if (!stacks) return false;
      api.note(source, label, { target: target.id, duration: WEAKNESS_SECONDS, weaknessStacks: stacks });
      if (stacks >= WEAKNESS_LIMIT) {
        battle.fx('explode', { x: target.x, y: target.y, r: 0.55, id: target.id, kind: 'weaknessBreak' });
        api.note(source, '破绽击倒', { target: target.id, weaknessStacks: stacks });
        battle.kill(target, source, { force: true });
      }
      dispatch('mark', { enemy: source, source, target });
      return true;
    },
    buff(source, target, key, duration, mods) {
      if (!onField(target)) return null;
      const full = 'invasion-v2:' + key;
      const old = target.findBuff(full);
      if (old) {
        // Apply the stronger same-name value; an equal/stronger renewal keeps any remaining duration.
        const change = Object.entries(mods).some(([name, v]) => Math.abs(v - (name.endsWith('Mul') ? 1 : 0))
          >= Math.abs((old.mods?.[name] ?? (name.endsWith('Mul') ? 1 : 0)) - (name.endsWith('Mul') ? 1 : 0)));
        if (!change) return old;
        duration = Math.max(duration, old.timeLeft);
      }
      return battle.addBuff(target, { key: full, source, duration, mods, visible: true });
    },
    moveSpeed(source, target, fraction, duration, effect) {
      return api.buff(source, target, effect, duration, { moveMul: 1 + fraction });
    },
    encourage(source, target, effect, duration = 4, fraction = 0.12) {
      const buff = api.buff(source, target, '鼓舞', duration, { atkPct: fraction });
      if (buff) {
        api.note(source, effect ?? '鼓舞', { target: target.id, duration });
        dispatch('encourage', { enemy: target, source, target, effect, buff });
      }
      return buff;
    },
    heal(source, target, fraction, effect) {
      if (!onField(target)) return 0;
      const amount = battle.heal({ source, target, amount: target.s.maxHp * fraction, invasionDesign: effect });
      if (amount > 0) api.note(source, effect, { target: target.id, healing: amount });
      return amount;
    },
    shield(source, target, key, amount, duration, { transferred = false, onAbsorb, onBreak, shieldType } = {}) {
      if (!onField(target) || !(amount > 0)) return null;
      const full = 'invasion-v2:shield:' + key;
      const old = target.findBuff(full);
      if (old?.shield > amount) {
        old.timeLeft = Math.max(old.timeLeft, duration);
        return old;
      }
      const shield = battle.addBuff(target, { key: full, source, shield: amount, shieldType, duration,
        visible: true, data: { invasionDesign: { source, key, transferred, onAbsorb, onBreak } } });
      if (shield) {
        api.note(source, key, { target: target.id, shield: amount, duration });
        dispatch('shield', { enemy: target, source, target, shield, amount, duration, key, transferred });
      }
      return shield;
    },
    extra(source, target, fraction, type, effect, opts = {}) {
      if (!onField(target)) return 0;
      const { statusTags = [], ...settings } = opts;
      const request = { source, credit: source, target, amount: source.s.atk * fraction,
        ...settings, tags: [EXTRA, ...statusTags] };
      const element = type === 'element';
      const amount = element ? battle.dealElementDamage(request) : battle.dealDamage({ ...request, type });
      if (amount > 0) api.note(source, effect, { target: target.id,
        ...(element ? { element: request.element, gauge: amount } : { damage: amount }) });
      return amount;
    },
    note(source, effect, detail) {
      if (!effect || !battle.hasHook('invasionDesignEffect')) return;
      const info = invasionMeta(source);
      battle.emit('invasionDesignEffect', { effect, seat: seat(source), uid: info?.sourceUid ?? null,
        species: info?.species ?? null, gate: info?.gate ?? null, at: battle.time, ...detail });
    },
    credit(unit) {
      const info = invasionMeta(unit);
      const { sourceUid: uid, trait } = info ?? {};
      if (trait?.lesson) {
        const key = pieceKey(unit);
        if (!native(unit) || !Number.isSafeInteger(uid) || !info.plan?.rate || growth.has(key)) return false;
        growth.set(key, { seat: seat(unit), uid, traitId: trait.id });
        api.note(unit, trait.name, { growth: info.plan.rate, stat: trait.lesson.stat });
        return true;
      }
      const limits = trait?.growth?.thresholds;
      if (!Number.isSafeInteger(uid) || typeof trait?.id !== 'string' || !limits?.length
        || (info.growthPoints ?? 0) >= limits.at(-1)) return false;
      const key = pieceKey(unit);
      if (growth.has(key)) return false;
      growth.set(key, { seat: seat(unit), uid, traitId: trait.id });
      api.note(unit, trait.name, { growth: 1 });
      return true;
    },
  };
  battle._invasionDesign = api;

  function indexEnemy(enemy) {
    const id = identity(enemy);
    if (!id) return;
    let group = byLane.get(id.lane);
    if (!group) byLane.set(id.lane, group = new Set());
    group.add(enemy);
    group = bySeat.get(id.seat);
    if (!group) bySeat.set(id.seat, group = new Set());
    group.add(enemy);
  }
  for (const enemy of battle.enemies) if (enemy.alive) indexEnemy(enemy);
  battle.on('enemySpawn', ({ enemy, parent, offspringKind, triggerUnit }) => {
    if (!invasionMeta(enemy)) return;
    indexEnemy(enemy);
    if (parent) {
      parents.set(enemy, parent);
      const spawn = { enemy: parent, parent, child: enemy, offspringKind };
      if (!triggerUnit || sameLane(parent, triggerUnit)) dispatch('spawnChild', spawn);
      dispatch('addonSpawnChild', spawn);
    }
    dispatch('spawn', { enemy, parent, offspringKind });
  });
  battle.on('invasionRouteMove', ({ enemy, fromX, fromY, distance }) => {
    if (!invasionMeta(enemy)) return;
    const r = route(enemy);
    if (battle.time - r.last > battle.dt + EPSILON) {
      r.continuous = 0;
      r.run++;
    }
    r.total += distance;
    r.continuous += distance;
    r.last = battle.time;
    r.dx = enemy.x - fromX;
    r.dy = enemy.y - fromY;
    const before = { x: Math.round(fromX), y: Math.round(fromY) };
    const after = cell(enemy);
    dispatch('move', { enemy, distance, from: before, to: after, travel: r });
    if (before.x !== after.x || before.y !== after.y) dispatch('enterCell', { enemy, from: before, to: after, travel: r });
  });
  battle.on('blocked', ({ enemy, blocker }) => {
    if (!invasionMeta(enemy)) return;
    const r = route(enemy);
    r.blockedRun = battle.time - r.last <= battle.dt + EPSILON ? r.continuous : 0;
    dispatch('blocked', { enemy, blocker, target: blocker, travel: r });
    r.continuous = 0;
    r.last = -Infinity;
  });
  battle.on('invasionDamageSettled', event => {
    const { source, credit, target, dmg, amount } = event;
    if (!(amount > 0) || !nativeHit(dmg)) return;
    const normal = dmg?.isAttack === true && !dmg.isSkill && dmg.attackType === 'NORMAL';
    // The native mortar deliberately deals sourceless splash damage. Only
    // successful impacts carry attackOwner. Do not change native aggro or credit.
    const enemy = source ?? credit ?? (ruleset === 'red-gates' ? dmg?.attackOwner : null);
    if (invasionMeta(enemy) && target?.kind === 'op') dispatch('hit', { ...event, enemy, normal, tags: dmg.tags });
    if (invasionMeta(target)) dispatch('hurt', { ...event, enemy: target, normal, tags: dmg.tags });
  });
  for (const event of ['beforeAttack', 'attack']) battle.on(event, ctx => {
    if (invasionMeta(ctx.attacker)) dispatch(event, { enemy: ctx.attacker, target: ctx.targets?.[0], ...ctx });
  });
  battle.on('damageCalculate', ctx => {
    if (invasionMeta(ctx.source) && nativeHit(ctx.dmg)) dispatch('beforeHit', { enemy: ctx.source, ...ctx });
  });
  battle.on('damageApplying', ctx => {
    if (!invasionMeta(ctx.target) || !nativeHit(ctx.dmg)) return;
    const event = { ...ctx, enemy: ctx.target };
    dispatch('damageApplying', event);
    ctx.amount = event.amount;
  });
  battle.on('elementApplied', ctx => {
    if (invasionMeta(ctx.source) && nativeHit(ctx.dmg)) dispatch('element', { enemy: ctx.source, ...ctx });
  });
  battle.on('elementHit', ctx => {
    if (invasionMeta(ctx.source) && nativeHit(ctx.dmg)) dispatch('elementQuery', { enemy: ctx.source, ...ctx });
  });
  battle.on('hpChanged', ctx => {
    if (invasionMeta(ctx.target)) dispatch('hp', { enemy: ctx.target, ...ctx });
  });
  battle.on('modifierApplied', ctx => {
    if (ctx.kind === 'heal' && ctx.hpRestored > 0 && (invasionMeta(ctx.source) || invasionMeta(ctx.target))) {
      dispatch('heal', { enemy: invasionMeta(ctx.source) ? ctx.source : ctx.target, ...ctx });
    }
  });
  battle.on('invasionShieldAbsorbed', ctx => {
    if (!invasionMeta(ctx.target)) return;
    const data = ctx.buff.data?.invasionDesign;
    const withEnemy = { enemy: ctx.target, ...ctx, ...(data ? { giver: data.source, key: data.key, transferred: data.transferred } : {}) };
    if (data) {
      data.onAbsorb?.(withEnemy);
      if (ctx.broken) data.onBreak?.(withEnemy);
    }
    dispatch('shieldAbsorb', withEnemy);
    if (ctx.broken) dispatch('shieldBreak', withEnemy);
  });
  battle.on('death', ctx => {
    if (invasionMeta(ctx.unit)) dispatch('beforeNativeDeath', { enemy: ctx.unit, ...ctx });
  }, { priority: 60 });
  battle.on('death', ctx => {
    const group = identity(ctx.unit);
    if (group) {
      byLane.get(group.lane)?.delete(ctx.unit);
      bySeat.get(group.seat)?.delete(ctx.unit);
      dispatch('death', { enemy: ctx.unit, ...ctx });
    }
  });
  battle.on('enemyFormChanged', ctx => {
    if (!invasionMeta(ctx.enemy)) return;
    dispatch('form', ctx);
    if (ctx.revived) dispatch('revive', ctx);
  });
  battle.on('enemyStealthChanged', ctx => { if (invasionMeta(ctx.enemy)) dispatch('stealth', ctx); });
  battle.on('enemyZoneSpawn', ctx => { if (invasionMeta(ctx.source)) dispatch('zone', { enemy: ctx.source, ...ctx }); });
  battle.on('enemyChargeStarted', ctx => { if (invasionMeta(ctx.enemy)) dispatch('charge', ctx); });
  battle.on('enemyBoomerFinished', ctx => { if (invasionMeta(ctx.enemy)) dispatch('boomerFinished', ctx); });
  battle.on('invasionNative', ctx => { if (invasionMeta(ctx.enemy)) dispatch('native', ctx); });
  battle.on('statusApplied', ctx => {
    const enemy = invasionMeta(ctx.source) ? ctx.source : invasionMeta(ctx.target) ? ctx.target : null;
    if (enemy) dispatch('status', { enemy, ...ctx });
  });
  battle.on('tick', ctx => dispatch('tick', ctx));
  api.emit = dispatch;
  api.distance = (a, b) => {
    const p = point(a), q = point(b);
    return hypot(p.x - q.x, p.y - q.y);
  };
  if (ruleset === 'red-gates') {
    installRedGateRuntime(api);
    return api;
  }
  installInvasionRushTraits(api);
  installInvasionEmberTraits(api);
  installInvasionFormations(api);
  installInvasionOrigins(api);
  installInvasionSpecialists(api);
  installInvasionTactics(api);
  installInvasionAddonDefense(api);
  installInvasionAddonSupport(api);
  installInvasionAddonOffense(api);
  return api;
}
