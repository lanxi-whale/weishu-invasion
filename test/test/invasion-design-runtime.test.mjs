import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Battle as InvasionBattle } from '../game/server/sim/Battle.js';
import { Battle as DefenseBattle } from '../game_ops/server/sim/Battle.js';
import { DataSource } from '../game_ops/server/sim/simdata.js';
import { getVersionData } from '../game_ops/server/data.js';
import { chessRec, enemyRec, flatStage } from '../game_ops/test/helpers/battleHarness.js';

const rush = 'mon_v2_rush';
const boar = 'enemy_1309_mhboar_2';
const vine = 'enemy_10067_ftsjc';
const rect = { r0: 9, r1: 12, c0: 0, c1: 20 };
const fighter = chessRec({ id: 'test_revision_defender', stats: { atk: 0, maxHp: 100000, def: 0, res: 0, blockCnt: 8 }, skill: null });
const data = new DataSource({ chess: { [fighter.chessId]: fighter } }, new DataSource(getVersionData('act3autochess@V3_1')));

function field(Battle) {
  const b = new Battle({ data, stage: flatStage(), rect, timeLimit: 60, autoFinish: false, players: [
    { playerId: 'blue', coords: 'field', units: [
      { uid: 1, chessId: fighter.chessId, row: 9, col: 12 },
      { uid: 2, chessId: fighter.chessId, row: 9, col: 10 },
    ] },
  ] });
  b.start();
  return { b, target: b.allyUnits.find(x => x.uid === 1), other: b.allyUnits.find(x => x.uid === 2) };
}

function spawn(b, species, { uid = 7, seat = 'red', gate = 'upper', tier = 0, growthPoints = 0,
  tiers = tier ? { [rush]: tier } : {}, values = {}, start = [9, 18], end = [9, 2], revised = true } = {}) {
  const growth = species === boar ? { thresholds: [1, 3] } : species === vine ? { thresholds: [2, 4] } : null;
  const trait = { id: 'trait:' + species, ...(growth ? { growth } : {}) };
  const info = { ...(revised ? { version: 'invasion-v2', trait } : {}), seat, species, gate, sourceUid: uid, growthPoints,
    members: Object.keys(tiers), tiers, values };
  const plain = species === 'test_follow';
  return b.spawnEnemy(species, {
    route: { start, end, motion: 'WALK', checkpoints: plain ? [{ t: 'wait', s: 100 }] : [] },
    pos: start, sourcePlayerId: seat, invasionBonds: info,
    ...(plain ? { def: enemyRec({ key: species, atk: 10, hp: 1000, speed: 0, applyWay: 'MELEE' }) } : {}),
  });
}

function until(b, condition, limit = 30) {
  while (b.time < limit && !b.finished && !condition()) b.step();
  assert.equal(b.errorCount, 0);
  assert.ok(condition(), 'the expected native event did not settle');
}

function marks(b, unit) {
  return unit.buffs.filter(x => x.key.startsWith('invasion-v2:mark:'));
}

for (const Battle of [InvasionBattle, DefenseBattle]) {
  test(`native boar rush grants a piece growth credit without a bond in ${Battle === InvasionBattle ? 'invasion' : 'defense'}`, () => {
    const { b, target } = field(Battle);
    const first = spawn(b, boar, { growthPoints: 1 });
    spawn(b, boar, { growthPoints: 1 });
    until(b, () => first.blockedBy === target);
    assert.deepEqual(marks(b, target), [], 'blocking does not by itself credit the boar trait');
    let rushes = 0;
    b.on('damageApplied', ({ source, dmg }) => { if (source.defId === boar && dmg.tags.includes('rush')) rushes++; });
    until(b, () => rushes === 2);
    assert.equal(marks(b, target).length, 4);
    assert.deepEqual(b.snapshot().weaknessStacks, [[target.id, 4]]);
    assert.deepEqual([...(b.invasionGrowthCredits?.values() ?? [])], [{ seat: 'red', uid: 7, traitId: 'trait:' + boar }]);
    assert.equal(first.invasionBonds.growthPoints, 1, 'locked points do not change during the wave');
  });
}

for (const [camp, Battle] of [['invasion', InvasionBattle], ['defense', DefenseBattle]]) {
  test(`weakness in ${camp} stacks independently, expires on the sim clock and keeps lane queries local`, () => {
    const { b, target } = field(Battle);
    const source = spawn(b, 'test_follow', { uid: 60 });
    const otherGate = spawn(b, 'test_follow', { uid: 61, gate: 'lower' });
    const count = () => b.snapshot().weaknessStacks?.find(([id]) => id === target.id)?.[1] ?? 0;
    b._invasionDesign.mark(source, target, 'First');
    assert.equal(count(), 1);
    until(b, () => b.time >= 1);
    b._invasionDesign.mark(source, target, 'Second');
    assert.equal(count(), 2);
    assert.equal(b._invasionDesign.markedBy(source, target, 'First'), true);
    assert.equal(b._invasionDesign.markedBy(source, target, 'Second'), true);
    assert.equal(b._invasionDesign.hasMark(otherGate, target), false);
    until(b, () => b.time > 4.05);
    assert.equal(count(), 1);
    assert.equal(b._invasionDesign.markedBy(source, target, 'First'), false);
    assert.equal(b._invasionDesign.markedBy(source, target, 'Second'), true);
    until(b, () => b.time > 5.05);
    assert.equal(count(), 0);
    assert.equal(b._invasionDesign.hasMark(source, target), false);
  });

  test(`the eighth weakness in ${camp} forces an invulnerable operator down and clears the combat marker`, () => {
    const { b, target } = field(Battle);
    const first = spawn(b, 'test_follow', { uid: 60 });
    const last = spawn(b, 'test_follow', { uid: 61, seat: 'other', gate: 'lower' });
    const max = target.s.maxHp;
    b.addBuff(target, { key: 'test:shield', shield: 125.25, duration: 9, flags: { invulnerable: true } });
    let forcedKills = 0;
    b.on('kill', ({ victim }) => {
      if (victim !== target) return;
      forcedKills++;
      victim.hp = max;
    });
    for (let layer = 0; layer < 7; layer++) b._invasionDesign.mark(first, target);
    assert.equal(target.hp, max);
    assert.deepEqual(b.snapshot().weaknessStacks, [[target.id, 7]]);
    assert.deepEqual(b.snapshot().shield, [[target.id, 125.25]]);
    assert.equal(b._invasionDesign.mark(last, target), true);
    assert.equal(target.alive, false);
    assert.equal(target.removeReason, 'killed');
    assert.equal(forcedKills, 1);
    assert.equal(b.snapshot().weaknessStacks, undefined);
    assert.equal(b.snapshot().shield, undefined);
    assert.equal(b._invasionDesign.hasMark(first, target), false);
    assert.equal(b._invasionDesign.mark(last, target), false);
  });
}

test('the second rush tier heals only from the same route and encourages a different source piece', () => {
  const { b, target } = field(DefenseBattle);
  const first = spawn(b, boar, { tier: 2, growthPoints: 3 });
  const wrongGate = spawn(b, 'test_follow', { uid: 8, gate: 'lower' });
  const wrongSeat = spawn(b, 'test_follow', { uid: 9, seat: 'other' });
  const follower = spawn(b, 'test_follow', { uid: 10 });
  until(b, () => first.blockedBy === target);
  assert.equal(marks(b, target).length, 1);
  const full = first.maxHp;
  first.hp = full / 2;
  const hit = (source, tags = []) => b.dealDamage({ source, target, amount: 20, type: 'phys', isAttack: true, tags });
  hit(wrongGate);
  hit(wrongSeat);
  hit(follower, ['invasionDesignExtra']);
  assert.equal(first.hp, full / 2);
  hit(follower);
  assert.ok(Math.abs(first.hp - full * 0.62) < 1e-6);
  assert.ok(Math.abs(follower.atk - 11.2) < 1e-6);
  hit(follower);
  assert.ok(Math.abs(first.hp - full * 0.62) < 1e-6);
});

test('the boar at its highest growth level takes the 14% shield from an existing mark', () => {
  const { b, target } = field(DefenseBattle);
  const first = spawn(b, boar, { uid: 5, tier: 1 });
  const second = spawn(b, boar, { uid: 6, growthPoints: 3 });
  until(b, () => first.blockedBy === target && second.blockedBy === target);
  until(b, () => second.s.shield > 0);
  assert.ok(Math.abs(second.s.shield - second.maxHp * 0.14) < 1e-6);
  assert.equal(b.invasionGrowthCredits.size, 1, 'a capped piece has no credit to settle');
});

test('the vine can grow without a bond but cannot claim a fire that was replaced before the first tick', () => {
  const { b, target, other } = field(DefenseBattle);
  const first = spawn(b, vine, { uid: 5, start: [9, 13] });
  const second = spawn(b, vine, { uid: 6, growthPoints: 2, start: [9, 13] });
  const hit = (source, target) => b.dealDamage({ source, target, amount: 10, type: 'arts', isAttack: true });
  // With no second target, the second vine refreshes the same tile before the first scheduled tick.
  b.retreat(other, { permanent: true });
  hit(first, target);
  hit(second, target);
  let fireHits = 0;
  b.on('damageApplied', ({ dmg }) => { if (dmg.tags.includes('invasionDesignEmber')) fireHits++; });
  until(b, () => fireHits === 1);
  assert.deepEqual([...(b.invasionGrowthCredits?.values() ?? [])], [{ seat: 'red', uid: 6, traitId: 'trait:' + vine }]);
});

test('留土 grows on real zone creation and the top upgrade heals a different same-gate piece', () => {
  const { b } = field(DefenseBattle);
  const source = 'enemy_1267_nhpbr';
  const planter = spawn(b, source, { uid: 91, growthPoints: 2, start: [9, 13] });
  planter.invasionBonds.trait.growth = { thresholds: [2, 4] };
  b.kill(planter);
  assert.deepEqual([...(b.invasionGrowthCredits?.values() ?? [])], [{ seat: 'red', uid: 91, traitId: 'trait:' + source }]);
  const grown = spawn(b, source, { uid: 92, growthPoints: 4, start: [9, 15] });
  grown.invasionBonds.trait.growth = { thresholds: [2, 4] };
  b.kill(grown);
  const otherGate = spawn(b, 'test_follow', { uid: 94, gate: 'lower', start: [9, 16] });
  const friend = spawn(b, 'test_follow', { uid: 95, start: [9, 16] });
  for (const unit of [otherGate, friend]) {
    unit.hp = 500;
    unit.x = 15;
    b.emit('invasionRouteMove', { enemy: unit, fromX: 16, fromY: 9, distance: 1 });
  }
  assert.equal(otherGate.hp, 500);
  assert.equal(friend.hp, 550);
  assert.equal(b.invasionGrowthCredits.size, 1);
});

test('native marks on a 萨卡兹 officer enable exactly one valid allied follow-up', () => {
  const { b, target } = field(DefenseBattle);
  const source = spawn(b, 'enemy_1071_dftman', { uid: 20, start: [9, 13] });
  const friend = spawn(b, 'test_follow', { uid: 21, start: [9, 13] });
  const rival = spawn(b, 'test_follow', { uid: 22, gate: 'lower', start: [9, 13] });
  const court = 'mon_v2_court';
  for (const unit of [source, friend, rival]) unit.invasionBonds.tiers[court] = 3;
  const hit = enemy => b.dealDamage({ source: enemy, target, amount: 10, type: 'phys', isAttack: true });
  const events = [];
  b.on('invasionDesignEffect', e => events.push(e));
  hit(source);
  assert.equal(marks(b, target).length, 1);
  hit(rival);
  assert.equal(events.filter(e => e.effect === '萨卡兹' && e.damage > 0).length, 0);
  hit(friend);
  hit(friend);
  assert.equal(events.filter(e => e.effect === '萨卡兹' && e.damage > 0).length, 1);
});

test('trait and bond startup registrations are inspectable, frozen, and run in registration order', () => {
  const { b } = field(DefenseBattle);
  const enemy = spawn(b, 'test_follow', { tier: 2 });
  const api = b._invasionDesign;
  const fired = [];
  api.onBond(rush, { probe(_e, tier) { fired.push('bond ' + tier); } });
  api.on('probe', () => fired.push('all'));
  api.onTrait('test_follow', { probe() { fired.push('trait'); } });
  api.onTrait('test_other', { probe() { assert.fail('another species ran'); } });
  api.on('probe', () => fired.push('after'));
  api.emit('probe', { enemy });
  assert.deepEqual(fired, ['bond 2', 'all', 'trait', 'after']);
  const registrations = api.registration;
  assert.ok(Object.isFrozen(registrations) && Object.isFrozen(registrations.traits) && Object.isFrozen(registrations.bonds));
  assert.ok(registrations.traits.includes('enemy_1361_dthrow'));
  assert.ok(registrations.bonds.includes('mon_v2_bloodline'));
  assert.equal(registrations.traits.filter(value => value === 'test_follow').length, 1);
  api.onTrait('test_third', { probe() {} });
  assert.ok(api.registration.traits.includes('test_third'));
  assert.ok(!registrations.traits.includes('test_third'));
});

test('高能源石虫 applies 爆心过压 only to the marked targets of a native death blast', () => {
  const { b, target, other } = field(DefenseBattle);
  const slug = spawn(b, 'enemy_1021_bslime', { start: [9, 11] });
  const marksFrom = spawn(b, 'test_follow', { uid: 8 });
  b._invasionDesign.mark(marksFrom, target);
  const blasts = [];
  b.on('invasionDesignEffect', e => { if (e.effect === '爆心过压') blasts.push(e); });
  b.kill(slug);
  assert.deepEqual(blasts.map(e => e.target), [target.id]);
  assert.equal(marks(b, other).length, 0);
});

test('double-stamped blades and decommissioned seals keep per-piece rewards local', () => {
  const { b, target } = field(DefenseBattle);
  const seedling = spawn(b, 'enemy_1195_sfyin', { uid: 20, start: [9, 16] });
  seedling.invasionBonds.trait.growth = { thresholds: [2, 5] };
  const mate = spawn(b, 'test_follow', { uid: 21, start: [9, 16] });
  const rival = spawn(b, 'test_follow', { uid: 22, start: [9, 15], gate: 'lower' });
  const blade = spawn(b, 'enemy_1207_sfji', { uid: 23, start: [9, 13] });
  mate.hp = rival.hp = 500;
  b.kill(seedling);
  const seals = b.enemies.filter(u => u.invasionBonds?.offspring && u.invasionBonds.sourceUid === 20);
  assert.equal(seals.length, 2, 'the native death mechanic still spawns both seals');
  assert.ok(seals.every(u => !u.invasionBonds.trait), 'the seals do not copy the parent trait');
  until(b, () => b.invasionGrowthCredits.size > 0 && b._invasionDesign.markedBy(blade, target, '刃落成阵'));
  assert.equal(mate.hp, 580);
  assert.equal(rival.hp, 500);
  assert.deepEqual([...b.invasionGrowthCredits.values()], [{ seat: 'red', uid: 20, traitId: 'trait:enemy_1195_sfyin' }]);
});

test('妖怪 still flies without attacking while 无声测绘 calibrates a defender tile', () => {
  const { b, target, other } = field(DefenseBattle);
  const drone = spawn(b, 'enemy_1005_yokai', { start: [9, 14] });
  assert.ok(drone.isFlying);
  assert.ok(drone.profile.noAttack);
  const attacks = [];
  b.on('attack', ({ attacker }) => { if (attacker === drone) attacks.push(attacker); });
  until(b, () => b._invasionDesign.calibration(drone, target));
  assert.equal(b._invasionDesign.calibration(drone, other), null);
  assert.equal(attacks.length, 0);
  assert.equal(target.hp, target.s.maxHp);
});

test('the delayed bloodline projectile only marks after its genuine explosion', () => {
  const { b, target } = field(DefenseBattle);
  const gunner = spawn(b, 'enemy_1361_dthrow', { start: [9, 14] });
  until(b, () => b.time >= 3);
  assert.equal(marks(b, target).length, 0);
  until(b, () => b._invasionDesign.markedBy(gunner, target, '延爆输送'));
  assert.ok(b.time >= 4);
  assert.ok(target.hp < target.s.maxHp);
});

test('a newly formed shell can be consumed once by a same-route Sea Born, invoking 摄壳分养', () => {
  const { b } = field(DefenseBattle);
  const feeder = spawn(b, 'enemy_1434_dsshel', { uid: 54, start: [11, 15] });
  const predator = spawn(b, 'enemy_1438_dspred', { uid: 55, start: [11, 15] });
  const next = spawn(b, 'test_follow', { uid: 56, start: [11, 16] });
  const rival = spawn(b, 'test_follow', { uid: 57, start: [11, 15], gate: 'lower' });
  next.hp = rival.hp = 500;
  const baseAttack = predator.s.atk;
  const baseHealth = predator.s.maxHp;
  b.kill(feeder);
  assert.equal(b.unitAt(11, 15)?.defId, 'trap_156_dsshell');
  until(b, () => next.hp > 500);
  assert.equal(next.hp, 620);
  assert.equal(rival.hp, 500);
  assert.ok(Math.abs(predator.s.atk - baseAttack * 1.4) < 1e-8);
  assert.ok(predator.s.maxHp > baseHealth);
  assert.equal(b.unitAt(11, 15), null);
});

test('the soul remnant consumes an allied vortex before its native line can mark', () => {
  const { b, target, other } = field(DefenseBattle);
  const remnant = spawn(b, 'enemy_1429_lrwzrd', { uid: 57, start: [9, 14] });
  const rival = spawn(b, 'enemy_1428_lrsoul', { uid: 58, start: [9, 14], gate: 'lower' });
  const vortex = spawn(b, 'enemy_1428_lrsoul', { uid: 59, start: [9, 14] });
  until(b, () => b._invasionDesign.markedBy(remnant, target, '余响直线'));
  assert.equal(vortex.removeReason, 'soulPickup');
  assert.equal(rival.alive, true);
  assert.ok(b.time < 8);
  assert.ok(other.hp < other.s.maxHp, 'the ray pierces the second operator');
});

test('海嗣 tier three paints its nearby second tile and only aids another member on the same gate', () => {
  const { b, target, other } = field(DefenseBattle);
  const tiers = { mon_v2_seaborn: 3 };
  const locked = { mon_v2_seaborn: { params: { tideSeconds: 7, healPct: 11, speedPct: 22, speedSeconds: 5, cooldown: 0.5 } } };
  const source = spawn(b, 'enemy_1148_dssbr', { uid: 31, tiers, values: locked, start: [9, 13] });
  const friend = spawn(b, 'test_follow', { uid: 32, tiers, values: locked, start: [9, 10] });
  const rival = spawn(b, 'test_follow', { uid: 33, tiers, start: [9, 10], gate: 'lower' });
  const events = [];
  b.on('invasionDesignEffect', event => { if (event.effect === 'tide') events.push(event); });
  b.dealElementDamage({ source, target, element: 'neural', amount: 100 });
  assert.deepEqual(events.map(e => [e.x, e.y, e.duration]), [[12, 9, 7], [10, 9, 4]]);
  friend.hp = rival.hp = 500;
  b.emit('attack', { attacker: rival, targets: [other] });
  b.emit('attack', { attacker: friend, targets: [other] });
  assert.equal(rival.hp, 500);
  assert.equal(friend.hp, 610);
  const speed = friend.findBuff('invasion-v2:海嗣');
  assert.equal(speed.mods.moveMul, 1.22);
  assert.equal(speed.duration, 5);
  b.emit('attack', { attacker: friend, targets: [other] });
  assert.equal(friend.hp, 610);
  until(b, () => b.time >= 0.5);
  b.emit('attack', { attacker: friend, targets: [other] });
  assert.equal(friend.hp, 720);
});

test('源石虫 tier two waits for a different same-gate piece and shields its detonator', () => {
  const { b, target } = field(DefenseBattle);
  const tiers = { mon_v2_slug: 2 };
  const source = spawn(b, 'enemy_1007_slime', { uid: 31, tiers, start: [9, 13] });
  const friend = spawn(b, 'test_follow', { uid: 32, start: [9, 14] });
  const rival = spawn(b, 'test_follow', { uid: 33, start: [9, 14], gate: 'lower' });
  b.dealDamage({ source: target, target: source, amount: source.s.maxHp * 0.6, type: 'true' });
  function enter(enemy) {
    enemy.x = 13;
    b.emit('invasionRouteMove', { enemy, fromX: 14, fromY: 9, distance: 1 });
  }
  enter(rival);
  assert.equal(target.hp, target.s.maxHp);
  enter(friend);
  assert.ok(Math.abs(target.hp - (target.s.maxHp - source.s.atk * 0.55)) < 1e-8);
  assert.equal(friend.s.shield, friend.s.maxHp * 0.08);
  enter(friend);
  assert.ok(Math.abs(target.hp - (target.s.maxHp - source.s.atk * 0.55)) < 1e-8);
});

test('鲜血王庭 tier three shields an actual native rebirth and heals at most once after damage', () => {
  const { b, target } = field(DefenseBattle);
  const tiers = { mon_v2_bloodline: 3 };
  const values = { mon_v2_bloodline: { params: { shieldPct: 18, shieldSeconds: 7, healPct: 12, radius: 3 } } };
  const soldier = spawn(b, 'enemy_1222_dpvt', { uid: 31, tiers, values, start: [11, 14] });
  const mate = spawn(b, 'enemy_1225_dkmage', { uid: 32, tiers, start: [11, 13] });
  const rival = spawn(b, 'test_follow', { uid: 33, start: [11, 14], gate: 'lower' });
  b.kill(soldier);
  const child = () => b.enemies.find(u => u.invasionBonds?.offspring && u.invasionBonds.sourceUid === 31);
  until(b, () => !!child(), 4);
  assert.equal(rival.s.shield, 0);
  assert.equal(mate.s.shield, mate.s.maxHp * 0.18);
  assert.equal(child().s.shield, child().s.maxHp * 0.18);
  assert.equal(mate.findBuff('invasion-v2:shield:鲜血王庭').duration, 7);
  mate.hp = mate.s.maxHp / 2;
  const initial = mate.hp;
  b.dealDamage({ source: target, target: child(), amount: child().s.maxHp * 0.18 + 1, type: 'true' });
  assert.equal(mate.hp, initial + mate.s.maxHp * 0.12);
  b.dealDamage({ source: target, target: mate, amount: mate.s.maxHp * 0.18, type: 'true' });
  assert.equal(mate.hp, initial + mate.s.maxHp * 0.12);
});

test('炎 tier three follows the locked artifact, shield and heal parameters', () => {
  const { b } = field(DefenseBattle);
  const tiers = { mon_v2_yan: 3 };
  const values = { mon_v2_yan: { params: { shieldPct: 27, shieldSeconds: 8, artifactSpeedPct: 35, artifactSeconds: 7, healPct: 14 } } };
  const source = spawn(b, 'enemy_1197_sfshu', { uid: 31, tiers, values, start: [9, 16] });
  const mate = spawn(b, 'test_follow', { uid: 32, start: [9, 17] });
  mate.hp = 500;
  b.kill(source);
  assert.equal(mate.s.shield, 270);
  assert.equal(mate.findBuff('invasion-v2:shield:炎').duration, 8);
  const child = b.enemies.find(u => u.invasionBonds?.offspring);
  assert.equal(child.findBuff('invasion-v2:炎').duration, 7);
  assert.equal(child.findBuff('invasion-v2:炎').mods.moveMul, 1.35);
  until(b, () => mate.hp > 500);
  assert.equal(mate.hp, 640);
});

for (const Battle of [InvasionBattle, DefenseBattle]) {
  test(`legacy bomb and soul enemies retain their previous kit in ${Battle === InvasionBattle ? 'invasion' : 'defense'}`, () => {
    const { b, target } = field(Battle);
    const bomber = spawn(b, 'enemy_1361_dthrow', { start: [9, 14], revised: false });
    const boomer = spawn(b, 'enemy_1405_boomer_2', { uid: 71, start: [11, 17], revised: false });
    const carapace = spawn(b, 'enemy_1431_lrmzrd', { uid: 72, start: [12, 17], revised: false });
    b.dealDamage({ source: target, target: boomer, amount: 20, type: 'true' });
    assert.equal(boomer.s.massLevel, 3);
    assert.equal(bomber.profile.deferHit, undefined);
    until(b, () => target.hp < target.s.maxHp, 4);
    assert.ok(carapace.mem.regFrags?.length);
    assert.equal(b._invasionDesign, undefined);
  });
}

test('an unblocked boomer lights the first physical runner hit and fallback only on a miss', () => {
  const { b, target } = field(DefenseBattle);
  const thrower = spawn(b, 'enemy_1405_boomer_2', { uid: 40, start: [9, 16] });
  b.dealDamage({ source: target, target: thrower, amount: 20, type: 'true' });
  until(b, () => b._invasionDesign.emberAt(thrower, b._invasionDesign.cell(target)));
  assert.equal(b._invasionDesign.emberAt(thrower, { x: 16, y: 9 }), null);
  assert.equal(thrower.s.massLevel, 1);
  const missed = spawn(b, 'enemy_1405_boomer_2', { uid: 41, gate: 'lower', start: [11, 17] });
  b.dealDamage({ source: target, target: missed, amount: 20, type: 'true' });
  until(b, () => b._invasionDesign.emberAt(missed, { x: 17, y: 11 }));
});

function observe(b, event, selected) {
  const records = [];
  b.on(event, value => { if (selected(value)) records.push(value); });
  return records;
}

const damage = (b, source, target, properties = {}) => b.dealDamage({
  source, target, type: 'phys', amount: 100, isAttack: true, ...properties,
});
const foe = (b, species, options) => spawn(b, species, { start: [9, 13], ...options });
const dummy = (b, options) => foe(b, 'test_follow', { uid: 90, ...options });
const mark = (b, owner, target, label) => b._invasionDesign.markedBy(owner, target, label);
const buff = (u, name) => u.findBuff('invasion-v2:' + name);
const shield = (u, name) => buff(u, 'shield:' + name);
function move(b, enemy, x, y = 9) {
  const { x: fromX, y: fromY } = enemy;
  enemy.x = x;
  enemy.y = y;
  b.emit('invasionRouteMove', { enemy, fromX, fromY, distance: Math.hypot(x - fromX, y - fromY) });
}
const zone = (b, kind) => observe(b, 'invasionDesignEffect', e => e.effect === kind);
const advance = (b, seconds) => until(b, () => b.time >= seconds);
const emit = (b, name, args) => b._invasionDesign.emit(name, args);
const closeTo = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} does not equal ${expected}`);

test('小说卷轴 only marks from the first real page of 俗心', () => {
  const { b, target, other } = field(DefenseBattle);
  const source = foe(b, 'enemy_1197_sfshu');
  b.kill(source);
  const [first, second] = b.enemies.filter(u => u.invasionBonds?.offspring);
  move(b, second, 12);
  assert.equal(marks(b, target).length, 0);
  move(b, first, 12);
  assert.ok(mark(b, source, target, '书页作引'));
  move(b, first, 10);
  assert.equal(marks(b, other).length, 0);
});

test('镜中庇护 requires a physical normal attack and picks an injured nearby ally', () => {
  const { b, target } = field(DefenseBattle);
  const mirror = foe(b, 'enemy_1199_sfjin');
  const near = dummy(b, { start: [9, 14] });
  const rival = dummy(b, { uid: 91, gate: 'lower' });
  near.hp = 500;
  rival.hp = 100;
  damage(b, target, mirror, { type: 'arts' });
  assert.ok(!shield(near, '镜中庇护'));
  damage(b, target, mirror, { amount: 6000 });
  assert.equal(shield(near, '镜中庇护')?.shield, 100);
  assert.ok(!shield(rival, '镜中庇护'));
});

test('碎瓷沸汤 can be copied once by a genuine allied artifact', () => {
  const { b } = field(DefenseBattle);
  const tea = foe(b, 'enemy_1203_sfhu', { start: [9, 16] });
  b.kill(tea);
  const records = b.enemies.filter(u => u.invasionBonds?.sourceUid === 7 && u.invasionBonds?.offspring);
  const other = dummy(b, { start: [9, 17] });
  move(b, other, 16);
  assert.equal(b._invasionDesign.emberAt(tea, { x: 15, y: 9 }), null);
  move(b, records[0], 16);
  assert.equal(b._invasionDesign.emberAt(tea, { x: 15, y: 9 })?.secondary, true);
  move(b, records[1], 15);
  assert.equal(b._invasionDesign.emberAt(tea, { x: 14, y: 9 }), null);
});

test('趁隙拔刀 follows actual stealth loss and ignores supplemental attacks', () => {
  const { b, target } = field(DefenseBattle);
  const swordsman = foe(b, 'enemy_1299_ymkilr');
  damage(b, swordsman, target);
  assert.equal(marks(b, target).length, 0);
  b.emit('enemyStealthChanged', { enemy: swordsman, stealthed: false });
  damage(b, swordsman, target, { tags: ['invasionDesignExtra'] });
  assert.equal(marks(b, target).length, 0);
  damage(b, swordsman, target);
  assert.ok(mark(b, swordsman, target, '趁隙拔刀'));
});

test('大火收汁 needs an adjacent fire or weapon and places fire upon first block', () => {
  const { b, target } = field(DefenseBattle);
  const chef = foe(b, 'enemy_10054_cjhot', { start: [9, 17] });
  const effects = zone(b, '大火收汁');
  advance(b, 0.5);
  assert.equal(effects.length, 0);
  b.emit('blocked', { enemy: chef, blocker: target });
  assert.ok(b._invasionDesign.emberAt(chef, b._invasionDesign.cell(chef)));
  until(b, () => effects.length === 1, 3);
});

test('遮灯护送 reacts only to the first nearby same-route stealth loss', () => {
  const { b } = field(DefenseBattle);
  foe(b, 'enemy_1209_sfden');
  const a = dummy(b, { start: [9, 14] });
  const otherGate = dummy(b, { uid: 91, gate: 'lower' });
  const second = dummy(b, { uid: 92, start: [9, 15] });
  b.emit('enemyStealthChanged', { enemy: otherGate, stealthed: false });
  assert.ok(!shield(otherGate, '遮灯护送'));
  b.emit('enemyStealthChanged', { enemy: a, stealthed: false });
  b.emit('enemyStealthChanged', { enemy: second, stealthed: false });
  assert.equal(shield(a, '遮灯护送')?.shield, 100);
  assert.ok(!shield(second, '遮灯护送'));
});

test('腕足留痕 needs a melee hit, and buffs the next same-route neural amount once', () => {
  const { b, target } = field(DefenseBattle);
  const creature = foe(b, 'enemy_1148_dssbr');
  const friend = dummy(b, { uid: 91 });
  const rival = dummy(b, { gate: 'lower' });
  const tiles = zone(b, 'tide');
  damage(b, creature, target, { isProjectile: true });
  assert.equal(tiles.length, 0);
  emit(b, 'hit', { enemy: creature, target, normal: true, dmg: { applyWay: 'MELEE' } });
  assert.equal(tiles.length, 1);
  const buildup = (source) => b.dealElementDamage({ source, target, element: 'neural', amount: 50 });
  closeTo(buildup(rival), 50);
  closeTo(buildup(friend), 60);
  closeTo(buildup(friend), 50);
});

test('潮间觅食 separately checks the first tide contact and the movement threshold', () => {
  const { b } = field(DefenseBattle);
  const hunter = foe(b, 'enemy_1433_dsbasi', { start: [11, 16] });
  const ally = dummy(b, { start: [11, 13] });
  ally.hp = 500;
  hunter.hp = hunter.s.maxHp / 2;
  const tides = zone(b, 'tide');
  move(b, hunter, 14, 11);
  assert.equal(tides.length, 0);
  move(b, hunter, 13, 11);
  assert.equal(tides.length, 1);
  move(b, hunter, 13.2, 11);
  assert.equal(ally.hp, 580);
});

test('蚀骨回声 only spreads original erosion from a tide tile to a nearby operator', () => {
  const { b, target, other } = field(DefenseBattle);
  other.x = other.tileC = 11;
  const fish = foe(b, 'enemy_2021_syfish');
  const painter = foe(b, 'enemy_1435_dsflys', { uid: 8 });
  const secondary = observe(b, 'elementApplied', e => e.target === other && e.dmg.tags.includes('invasionDesignExtra'));
  const strike = element => b.dealElementDamage({ source: fish, target, element, amount: 100 });
  strike('erosion');
  emit(b, 'attack', { enemy: painter, target });
  strike('neural');
  assert.equal(secondary.length, 0);
  strike('erosion');
  assert.equal(secondary[0]?.amount, 35);
  strike('erosion');
  assert.equal(secondary.length, 1);
});

test('高台播潮 waits for an operator rather than a structure for its first attack', () => {
  const { b, target, other } = field(DefenseBattle);
  const flyer = foe(b, 'enemy_1435_dsflys');
  const tides = zone(b, 'tide');
  emit(b, 'attack', { enemy: flyer, target: b.spawnDevice('d', 10, 14) });
  assert.equal(tides.length, 0);
  emit(b, 'attack', { enemy: flyer, target });
  emit(b, 'attack', { enemy: flyer, target: other });
  assert.deepEqual(tides.map(e => e.x), [12]);
});

test('分体护膜 shields genuine split offspring after crossing half HP', () => {
  const { b, target } = field(DefenseBattle);
  const feeder = foe(b, 'enemy_1436_dsdivi', { start: [11, 16] });
  damage(b, target, feeder, { type: 'true', amount: feeder.s.maxHp * 0.49 });
  assert.equal(feeder.s.shield, 0);
  damage(b, target, feeder, { type: 'true', amount: feeder.s.maxHp * 0.02 });
  assert.ok(shield(feeder, '分体护膜'));
  const child = () => b.enemies.find(u => u.invasionBonds?.offspring);
  until(b, () => !!child(), 3);
  assert.ok(shield(child(), '分体护膜'));
  assert.equal(child().invasionBonds.trait, undefined);
});

test('回浪 only splashes once at a nearby defender', () => {
  const { b, target } = field(DefenseBattle);
  const swimmer = foe(b, 'enemy_1234_dsubrl', { start: [9, 17] });
  const effect = zone(b, '回浪');
  b.emit('blocked', { enemy: swimmer, blocker: target });
  assert.equal(effect.length, 0);
  move(b, swimmer, 13);
  b.emit('blocked', { enemy: swimmer, blocker: target });
  b.emit('blocked', { enemy: swimmer, blocker: target });
  assert.equal(effect.length, 1);
});

test('送幼入流 grants its shield only upon a genuine death and sea monster offspring', () => {
  const { b } = field(DefenseBattle);
  const feeder = foe(b, 'enemy_1437_dsfull', { start: [11, 16] });
  const tides = zone(b, 'tide');
  emit(b, 'death', { enemy: feeder, reason: 'leak' });
  assert.equal(tides.length, 0);
  b.kill(feeder);
  assert.deepEqual(tides.map(e => e.x), [16, 15]);
  const child = b.enemies.find(u => u.invasionBonds?.offspring);
  assert.ok(shield(child, '送幼入流'));
});

test('破壳奔潮 uses actual HP lost and paints two forward tiles once', () => {
  const { b, target } = field(DefenseBattle);
  const beast = foe(b, 'enemy_1439_dslntf', { start: [11, 16] });
  const tides = zone(b, 'tide');
  damage(b, target, beast, { type: 'true', amount: beast.s.maxHp * 0.09 });
  assert.equal(tides.length, 0);
  damage(b, target, beast, { type: 'true', amount: beast.s.maxHp * 0.11 });
  assert.deepEqual(tides.map(e => e.x), [15, 14]);
  damage(b, target, beast, { type: 'true', amount: beast.s.maxHp * 0.11 });
  assert.equal(tides.length, 2);
});

test('低空破浪 needs an active tide and pays only on the next original normal hit', () => {
  const { b, target } = field(DefenseBattle);
  const skimmer = foe(b, 'enemy_2025_syufo', { start: [9, 16] });
  const painter = foe(b, 'enemy_1435_dsflys', { uid: 8 });
  const checked = zone(b, '低空破浪');
  damage(b, skimmer, target);
  assert.equal(checked.length, 0);
  emit(b, 'attack', { enemy: painter, target });
  move(b, skimmer, 12);
  damage(b, skimmer, target, { tags: ['invasionDesignExtra'] });
  assert.equal(checked.length, 0);
  damage(b, skimmer, target);
  damage(b, skimmer, target);
  assert.equal(checked.length, 1);
});

test('探路气泡 is laid once on a blocker and can only be claimed by a teammate', () => {
  const { b, target } = field(DefenseBattle);
  const worm = foe(b, 'enemy_1007_slime');
  const ally = dummy(b);
  const bags = zone(b, 'poison');
  b.emit('blocked', { enemy: worm, blocker: target });
  b.emit('blocked', { enemy: worm, blocker: target });
  assert.deepEqual(bags.map(x => x.x), [12]);
  move(b, worm, 12);
  assert.equal(target.hp, target.s.maxHp);
  move(b, ally, 12);
  assert.ok(target.hp < target.s.maxHp);
});

test('沸液破囊 only lets a normal attack ignite a teammate bag immediately', () => {
  const { b, target } = field(DefenseBattle);
  const worm = foe(b, 'enemy_1007_slime');
  const burner = foe(b, 'enemy_1305_mhslim', { uid: 8 });
  b.emit('blocked', { enemy: worm, blocker: target });
  const popped = zone(b, '气囊引爆');
  damage(b, burner, target, { isSkill: true });
  assert.equal(popped.length, 0);
  assert.equal(b._invasionDesign.emberAt(burner, b._invasionDesign.cell(target)), null);
  damage(b, burner, target);
  assert.equal(popped.length, 1);
  assert.ok(b._invasionDesign.emberAt(burner, b._invasionDesign.cell(target)));
});

test('凝霜腔 hinders an operator on the ice worm’s first real explosion', () => {
  const { b, target, other } = field(DefenseBattle);
  const worm = foe(b, 'enemy_1067_snslime');
  damage(b, worm, target);
  assert.ok(!buff(target, '凝霜腔'));
  b.kill(worm);
  assert.ok(buff(target, '凝霜腔'));
  assert.ok(!buff(other, '凝霜腔'));
});

test('逃逸轨迹 creates two bags below half HP and their damage shares a per-target second', () => {
  const { b, target } = field(DefenseBattle);
  const slug = foe(b, 'enemy_10001_trslim');
  const mate = dummy(b, { start: [9, 14] });
  const bag = zone(b, 'poison');
  damage(b, target, slug, { type: 'true', amount: slug.s.maxHp * 0.49 });
  assert.equal(bag.length, 0);
  damage(b, target, slug, { type: 'true', amount: slug.s.maxHp * 0.02 });
  assert.deepEqual(bag.map(e => e.x), [13, 12]);
  const hit = zone(b, '逃逸轨迹');
  move(b, mate, 13);
  move(b, mate, 12);
  assert.equal(hit.length, 1);
});

test('污囊沉积 reduces healing only after a teammate bursts a death bag', () => {
  const { b, target } = field(DefenseBattle);
  const slug = foe(b, 'enemy_1424_lrboom');
  const mate = dummy(b, { start: [9, 14] });
  b.kill(slug);
  assert.equal(target.s.healingTakenMul, 1);
  move(b, mate, 13);
  assert.equal(target.s.healingTakenMul, 0.75);
});

test('贯甲开道 only deals its rear strike when the native charge hits a marked target', () => {
  const { b, target, other } = field(DefenseBattle);
  const lancer = foe(b, 'enemy_1072_dlancer');
  other.x = other.tileC = 11;
  const rear = zone(b, '贯甲开道');
  damage(b, lancer, target, { isAttack: false });
  assert.equal(rear.length, 0);
  b._invasionDesign.mark(lancer, target);
  damage(b, lancer, target, { tags: ['rush'] });
  assert.ok(mark(b, lancer, target, '贯甲开道'));
  assert.deepEqual(rear.filter(x => x.damage > 0).map(e => e.target), [other.id]);
  damage(b, lancer, target, { tags: ['rush'] });
  assert.equal(rear.filter(x => x.damage > 0).length, 1);
});

test('凋亡刀痕 requires an actual apoptosis instance and increases the next one', () => {
  const { b, target } = field(DefenseBattle);
  const source = foe(b, 'enemy_1229_darmy');
  const apply = element => b.dealElementDamage({ source, target, element, amount: 50 });
  closeTo(apply('erosion'), 50);
  assert.equal(marks(b, target).length, 0);
  closeTo(apply('apoptosis'), 50);
  assert.ok(mark(b, source, target, '凋亡刀痕'));
  closeTo(apply('apoptosis'), 60);
  closeTo(apply('apoptosis'), 50);
});

test('赏金冲锋 follows a charge and heals one ally only if the target was marked', () => {
  const { b, target } = field(DefenseBattle);
  const source = foe(b, 'enemy_1413_mmstck');
  const friend = dummy(b);
  friend.hp = 500;
  damage(b, source, target);
  assert.equal(friend.hp, 500);
  b._invasionDesign.mark(source, target);
  damage(b, source, target, { tags: ['rush'] });
  damage(b, source, target, { tags: ['rush'] });
  assert.equal(friend.hp, 600);
});

test('压刃 marks one unmarked melee target and then applies its timed penalty to an existing mark', () => {
  const { b, target, other } = field(DefenseBattle);
  const source = foe(b, 'enemy_1010_demon');
  damage(b, source, target, { isProjectile: true });
  assert.equal(marks(b, target).length, 0);
  damage(b, source, target);
  assert.ok(mark(b, source, target, '压刃'));
  assert.ok(!buff(target, '压刃'));
  damage(b, source, target);
  assert.equal(buff(target, '压刃')?.mods.aspd, -20);
  damage(b, source, other);
  assert.equal(marks(b, other).length, 0);
});

test('王庭宣判 spreads at a tagged channel hit rather than a normal hit', () => {
  const { b, target, other } = field(DefenseBattle);
  const mage = foe(b, 'enemy_1275_dwlock_2');
  b._invasionDesign.mark(mage, target);
  damage(b, mage, target);
  assert.equal(marks(b, other).length, 0);
  damage(b, mage, target, { isSkill: true, tags: ['deathEye'] });
  assert.ok(mark(b, mage, other, '王庭宣判'));
});

test('引敌血契 takes a normal hit from an operator then shields the original knight when a nearby ally follows', () => {
  const { b, target } = field(DefenseBattle);
  const knight = foe(b, 'enemy_1363_spnshd_2');
  const rival = dummy(b, { uid: 91, gate: 'lower' });
  const friend = dummy(b);
  damage(b, target, knight, { type: 'true', isSkill: true });
  assert.equal(marks(b, target).length, 0);
  damage(b, target, knight, { type: 'true' });
  assert.ok(mark(b, knight, target, '引敌血契'));
  damage(b, rival, target);
  assert.ok(!shield(knight, '引敌血契'));
  damage(b, friend, target);
  closeTo(shield(knight, '引敌血契')?.shield, knight.s.maxHp * 0.1);
});

test('破阵缺口 chooses the toughest living target in the native first splash', () => {
  const { b, target, other } = field(DefenseBattle);
  other.tileC = other.x = 11;
  b.addBuff(other, { key: 'test:def', mods: { defFlat: 200 } });
  const officer = foe(b, 'enemy_1320_wdrrl_2');
  damage(b, officer, target, { isAttack: false, tags: ['invasionDesignExtra'] });
  assert.equal(marks(b, other).length, 0);
  damage(b, officer, target);
  assert.ok(mark(b, officer, other, '破阵缺口'));
  assert.equal(marks(b, target).length, 0);
  closeTo(other.s.def, 170);
});

test('以血续阵 needs a knockout and prioritizes the supply vehicle', () => {
  const { b } = field(DefenseBattle);
  const soldier = foe(b, 'enemy_1222_dpvt', { start: [11, 14] });
  const supply = foe(b, 'enemy_1224_dsuply', { uid: 8, start: [11, 15] });
  const friend = dummy(b, { start: [11, 14] });
  friend.hp = 100;
  supply.hp = supply.s.maxHp / 2;
  const old = supply.hp;
  emit(b, 'death', { enemy: soldier, reason: 'leak' });
  assert.equal(supply.hp, old);
  b.kill(soldier);
  closeTo(supply.hp - old, supply.s.maxHp * 0.09);
  assert.equal(friend.hp, 100);
});

test('应急改装 waits six seconds and then prefers a local native rebirth body', () => {
  const { b } = field(DefenseBattle);
  const fixer = foe(b, 'enemy_1223_dmech', { start: [11, 14] });
  const husk = foe(b, 'enemy_1220_dzoms', { uid: 8, start: [11, 14] });
  const distant = dummy(b, { uid: 91, start: [11, 14], gate: 'lower' });
  // Hold them together so the activation time and scope are independent of their native speeds.
  for (const u of [fixer, husk]) b.addBuff(u, { key: 'test:wait', duration: 7, flags: { noMove: true } });
  advance(b, 5.9);
  assert.ok(!shield(husk, '应急改装'));
  until(b, () => !!shield(husk, '应急改装'), 7);
  closeTo(shield(husk, '应急改装').shield, husk.s.maxHp * 0.12);
  assert.ok(!shield(distant, '应急改装'));
});

test('随队输血 ignores other gates and heals the same-route native husk preferentially', () => {
  const { b } = field(DefenseBattle);
  const truck = foe(b, 'enemy_1224_dsuply', { start: [11, 14] });
  const alive = foe(b, 'enemy_1220_dzoms', { uid: 8, start: [11, 14] });
  const outside = foe(b, 'enemy_1220_dzoms', { uid: 9, start: [11, 14], gate: 'lower' });
  for (const u of [truck, alive, outside]) b.addBuff(u, { key: 'test:wait', duration: 7, flags: { noMove: true } });
  alive.hp = alive.s.maxHp / 2;
  outside.hp = outside.s.maxHp / 4;
  const old = alive.hp, other = outside.hp;
  advance(b, 5.9);
  assert.equal(alive.hp, old);
  until(b, () => alive.hp > old, 7);
  closeTo(alive.hp - old, alive.s.maxHp * 0.1);
  assert.equal(outside.hp, other);
});

test('链路转接 marks the second operator from the actual chain and quickens same-route husks', () => {
  const { b, target, other } = field(DefenseBattle);
  other.x = other.tileC = 11;
  const mage = foe(b, 'enemy_1225_dkmage');
  const husk = foe(b, 'enemy_1220_dzoms', { uid: 8, start: [9, 11] });
  const rival = foe(b, 'enemy_1220_dzoms', { uid: 9, start: [9, 11], gate: 'lower' });
  damage(b, mage, target, { isAttack: false });
  assert.equal(marks(b, other).length, 0);
  damage(b, mage, target);
  assert.ok(mark(b, mage, other, '链路转接'));
  assert.equal(marks(b, target).length, 0);
  assert.equal(buff(husk, '链路转接')?.mods.aspd, 15);
  assert.ok(!buff(rival, '链路转接'));
});

test('残响聚恨 arms against the first true knock-down of a nearby native ally', () => {
  const { b, target } = field(DefenseBattle);
  const lord = foe(b, 'enemy_1226_dklord');
  const ally = dummy(b, { start: [9, 14] });
  const rival = dummy(b, { uid: 91, gate: 'lower' });
  const echo = zone(b, '残响聚恨');
  b.kill(rival);
  damage(b, lord, target);
  assert.equal(echo.length, 0);
  b.kill(ally);
  damage(b, lord, target, { isSkill: true });
  assert.equal(echo.length, 0);
  damage(b, lord, target);
  assert.equal(echo.length, 1);
  closeTo(echo[0].damage, lord.s.atk * 0.35);
});

test('血色震荡 arms once after the native stun and applies 25% damage to a nearby husk’s next normal hit', () => {
  const { b, target } = field(DefenseBattle);
  const hammer = foe(b, 'enemy_1362_dfat');
  const husk = foe(b, 'enemy_1220_dzoms', { uid: 8 });
  const hit = () => damage(b, husk, target, { amount: 100 });
  closeTo(hit(), 100);
  // The fourth attack is the native shock, selected using the official kit's skill data.
  const amount = 4;
  for (let i = 0; i < amount; i++) b.emit('attack', { attacker: hammer, targets: [target] });
  assert.ok(target.findBuff('stun'));
  closeTo(hit(), 125);
  closeTo(hit(), 100);
});

test('大君之赐 native spawn remains cross-route while 新血先遣 needs its own route', () => {
  const { b } = field(DefenseBattle);
  const parent = foe(b, 'enemy_9030_acpara', { start: [11, 14] });
  const actor = dummy(b, { start: [11, 14] });
  const victim = dummy(b, { uid: 91, start: [11, 14] });
  const rival = dummy(b, { uid: 92, start: [11, 14], gate: 'lower' });
  actor.hp = 500;
  const children = () => b.enemies.filter(u => u.invasionBonds?.offspring && u.invasionBonds.sourceUid === parent.invasionBonds.sourceUid);
  b.kill(rival);
  assert.equal(children().length, 1);
  assert.ok(!buff(children()[0], '新血先遣'));
  assert.equal(actor.hp, 500);
  b.kill(victim);
  assert.equal(children().length, 2);
  assert.equal(buff(children()[1], '新血先遣')?.mods.moveMul, 1.2);
  assert.equal(actor.hp, 580);
});

test('腐土快步 reacts to entering its route’s active pollution, then lays soil on the blocker', () => {
  const { b, target } = field(DefenseBattle);
  const runner = foe(b, 'enemy_1422_lrsldr', { start: [9, 16] });
  const rival = dummy(b, { gate: 'lower' });
  b._invasionDesign.pollution(rival, { x: 15, y: 9 }, 4);
  move(b, runner, 15);
  assert.ok(!buff(runner, '腐土快步'));
  b._invasionDesign.pollution(runner, { x: 14, y: 9 }, 4);
  move(b, runner, 14);
  assert.equal(buff(runner, '腐土快步')?.mods.moveMul, 1.2);
  b.emit('blocked', { enemy: runner, blocker: target });
  assert.ok(b._invasionDesign.pollutionAt(runner, b._invasionDesign.cell(target)));
});

test('污染弹坑 only paints a ground operator hit by native polluted damage', () => {
  const { b, target, other } = field(DefenseBattle);
  const tank = foe(b, 'enemy_1272_nhtank');
  const find = target => b._invasionDesign.pollutionAt(tank, b._invasionDesign.cell(target));
  damage(b, tank, target, { isAttack: false });
  assert.ok(!find(target));
  other.ground = false;
  damage(b, tank, other, { isAttack: false, tags: ['pollution'] });
  assert.ok(!find(other));
  damage(b, tank, target, { isAttack: false, tags: ['pollution'] });
  assert.ok(find(target));
});

test('种芽护行 leaves a zone only when the first actual seed exits its birth tile', () => {
  const { b } = field(DefenseBattle);
  const flyer = foe(b, 'enemy_1321_wdarft', { start: [11, 18] });
  b.addBuff(flyer, { key: 'test:hold', flags: { noMove: true }, duration: 12 });
  const soil = zone(b, 'originiumPollution');
  advance(b, 9.5);
  assert.equal(soil.length, 0);
  until(b, () => soil.length === 1, 14);
  assert.deepEqual(soil.map(e => [e.x, e.y]), [[18, 11]]);
});

test('异化迁徙 requires real damage on owned soil and paints the furthest ally', () => {
  const { b, target } = field(DefenseBattle);
  const beast = foe(b, 'enemy_1425_lrcmra', { start: [11, 14] });
  const slow = dummy(b, { start: [11, 13] });
  const fast = dummy(b, { uid: 91, start: [11, 15] });
  b._invasionDesign.route(slow).total = 1;
  b._invasionDesign.route(fast).total = 3;
  const soil = e => b._invasionDesign.pollutionAt(beast, b._invasionDesign.cell(e));
  damage(b, target, beast, { type: 'true' });
  assert.ok(!soil(fast));
  b._invasionDesign.pollution(beast, b._invasionDesign.cell(beast), 4);
  damage(b, target, beast, { type: 'true' });
  assert.ok(soil(fast));
  assert.ok(!soil(slow));
});

test('以秽引刃 needs the caster on soil and only strikes opponents on matching soil again', () => {
  const { b, target } = field(DefenseBattle);
  const caster = foe(b, 'enemy_1427_lrnazg');
  const extra = zone(b, '以秽引刃');
  damage(b, caster, target);
  assert.equal(extra.length, 0);
  b._invasionDesign.pollution(caster, b._invasionDesign.cell(caster), 4);
  b._invasionDesign.pollution(caster, b._invasionDesign.cell(target), 4);
  damage(b, caster, target);
  assert.ok(mark(b, caster, target, '以秽引刃'));
  assert.equal(extra.filter(e => e.damage > 0).length, 1);
});

test('近魂引渡 increases only the first native skill damage of a valid carrier after pickup', () => {
  const { b, target } = field(DefenseBattle);
  const carrier = foe(b, 'enemy_1431_lrmzrd');
  const source = foe(b, 'enemy_1428_lrsoul', { uid: 8 });
  assert.equal(buff(source, '近魂引渡')?.mods.moveMul, 1.15);
  move(b, source, source.x + 0.01);
  assert.equal(source.removeReason, 'soulPickup');
  const shot = (isSkill, tags) => damage(b, carrier, target, { type: 'arts', isAttack: !isSkill, isSkill, tags });
  closeTo(shot(false), 100);
  closeTo(shot(true, ['invasionDesignExtra']), 100);
  closeTo(shot(true, ['nativeSoulBall']), 120);
  closeTo(shot(true, ['nativeSoulBall']), 100);
});

test('注能折返 needs a marked native orb hit, or the late normal fallback with no fragment', () => {
  const { b, target } = field(DefenseBattle);
  const sculpt = foe(b, 'enemy_1431_lrmzrd');
  const mate = dummy(b);
  mate.hp = 500;
  damage(b, sculpt, target, { isAttack: false, tags: ['nativeSoulBall'] });
  assert.equal(mate.hp, 500);
  b._invasionDesign.mark(sculpt, target);
  damage(b, sculpt, target, { isAttack: false, tags: ['nativeSoulBall'] });
  damage(b, sculpt, target, { isAttack: false, tags: ['nativeSoulBall'] });
  assert.equal(mate.hp, 600);
});

test('native chalice shares across gates while 赎伤巡礼 uses only damage from its own route', () => {
  const { b, target } = field(DefenseBattle);
  const vessel = foe(b, 'enemy_1430_lrrook');
  const mate = dummy(b);
  const rival = dummy(b, { uid: 91, gate: 'lower' });
  const res = zone(b, '赎伤巡礼');
  damage(b, target, vessel, { type: 'true', amount: 20 });
  damage(b, target, rival, { type: 'true', amount: 300 });
  closeTo(vessel.s.maxHp - vessel.hp, 305);
  assert.equal(res.length, 0);
  mate.hp = 500;
  damage(b, target, mate, { type: 'true', amount: vessel.s.maxHp * .11 });
  assert.equal(res.length, 1);
  assert.equal(res[0].healing, 120);
});

test('开瓶冲刺 waits for two continuous tiles, heals below half and obeys the piece cap', () => {
  const { b, target } = field(DefenseBattle);
  const soda = foe(b, 'enemy_10146_nscola', { start: [9, 16] });
  soda.hp = soda.s.maxHp / 4;
  const start = soda.hp;
  move(b, soda, 15);
  assert.equal(marks(b, target).length, 0);
  move(b, soda, 14);
  closeTo(soda.hp - start, soda.s.maxHp * 0.08);
  assert.ok(mark(b, soda, target, '开瓶冲刺'));
  move(b, soda, 12);
  move(b, soda, 10);
  closeTo(soda.hp - start, soda.s.maxHp * 0.16);
});

test('逆风滑行 speeds an ally after the flyer first takes real operator damage', () => {
  const { b, target } = field(DefenseBattle);
  const flyer = foe(b, 'enemy_10045_parrot');
  const ally = dummy(b, { start: [9, 14] });
  const rival = dummy(b, { uid: 91, gate: 'lower' });
  damage(b, null, flyer, { type: 'true' });
  assert.ok(!buff(ally, '逆风滑行'));
  damage(b, target, flyer, { type: 'true' });
  assert.ok(mark(b, flyer, target, '逆风滑行'));
  assert.equal(buff(ally, '逆风滑行')?.mods.moveMul, 1.2);
  assert.ok(!buff(rival, '逆风滑行'));
});

test('跌撞开道 lengthens the blocker’s attack only if the source recovered before blocking', () => {
  const { b, target, other } = field(DefenseBattle);
  const first = foe(b, 'enemy_10112_ymgds');
  const second = foe(b, 'enemy_10112_ymgds', { uid: 8 });
  b.emit('blocked', { enemy: first, blocker: target });
  assert.ok(mark(b, first, target, '跌撞开道'));
  assert.ok(!buff(target, '跌撞开道'));
  second.unbalanceUntil = 0;
  move(b, second, 12);
  b.emit('blocked', { enemy: second, blocker: other });
  assert.equal(buff(other, '跌撞开道')?.mods.batPct, 0.2);
});

test('开路骑手 arms a shield during a native charge and marks only on its impact', () => {
  const { b, target } = field(DefenseBattle);
  const knight = foe(b, 'enemy_10163_mnctur_2');
  damage(b, knight, target, { isAttack: false, tags: ['paladurisImpact'] });
  assert.equal(marks(b, target).length, 0);
  b.emit('enemyChargeStarted', { enemy: knight });
  closeTo(shield(knight, '开路骑手')?.shield, knight.s.maxHp * 0.08);
  damage(b, knight, target);
  assert.equal(marks(b, target).length, 0);
  damage(b, knight, target, { isAttack: false, tags: ['paladurisImpact'] });
  assert.ok(mark(b, knight, target, '开路骑手'));
});

test('掩护弹 marks on the first native shell and encourages only a teammate on follow-up', () => {
  const { b, target } = field(DefenseBattle);
  const bomber = foe(b, 'enemy_1409_bdguad_2');
  const mate = dummy(b);
  damage(b, bomber, target);
  assert.equal(marks(b, target).length, 0);
  const shot = () => damage(b, bomber, target, { isAttack: false, tags: ['mateoCrossBomb'] });
  shot();
  assert.ok(mark(b, bomber, target, '掩护弹'));
  assert.ok(!buff(mate, '鼓舞'));
  shot();
  assert.ok(buff(mate, '鼓舞'));
});

test('压线 marks after three tiles and speeds the closest trailing native ally', () => {
  const { b, target } = field(DefenseBattle);
  const bus = foe(b, 'enemy_1302_ymtro_2', { start: [9, 16] });
  const mate = dummy(b, { start: [9, 14] });
  move(b, bus, 14);
  assert.equal(marks(b, target).length, 0);
  move(b, bus, 13);
  assert.ok(mark(b, bus, target, '压线'));
  assert.equal(buff(bus, '压线')?.mods.moveMul, 1.1);
  assert.equal(buff(mate, '压线')?.mods.moveMul, 1.1);
});

test('田垄引线 lasts to death and lengthens the fire only after contact', () => {
  const { b, target, other } = field(DefenseBattle);
  const plain = foe(b, 'enemy_10065_ftzlc', { start: [9, 10] });
  b.kill(plain);
  const api = b._invasionDesign;
  assert.equal(api.emberAt(plain, api.cell(other))?.until, 2);
  const keeper = foe(b, 'enemy_10065_ftzlc', { uid: 8 });
  api.ember(keeper, { x: 13, y: 9 });
  move(b, keeper, 12.8);
  b.kill(keeper);
  assert.equal(api.emberAt(keeper, api.cell(target))?.until, 4);
});

test('嗅烬 heals from a burning target and applies the reduced healing only with ember', () => {
  const { b, target } = field(DefenseBattle);
  const hunter = foe(b, 'enemy_1270_nhstlk');
  hunter.hp = hunter.s.maxHp / 2;
  const start = hunter.hp;
  damage(b, hunter, target, { isAttack: false });
  assert.equal(hunter.hp, start);
  b._invasionDesign.ember(hunter, target);
  damage(b, hunter, target);
  closeTo(hunter.hp - start, hunter.s.maxHp * 0.05);
  assert.equal(target.s.healingTakenMul, 0.75);
});

test('重炮封路 places fire from a native impact and does not trigger on supplemental damage', () => {
  const { b, target } = field(DefenseBattle);
  const artillery = foe(b, 'enemy_10122_uacann_2', { start: [9, 14] });
  const api = b._invasionDesign;
  damage(b, artillery, target, { isAttack: false, tags: ['invasionDesignExtra'] });
  assert.equal(api.emberAt(artillery, api.cell(target)), null);
  until(b, () => !!api.emberAt(artillery, api.cell(target)), 5);
});

test('重炮封路 prefers an unlit tile among operators hit by the same shell', () => {
  const { b, target, other } = field(DefenseBattle);
  other.x = other.tileC = 11;
  const cannon = foe(b, 'enemy_10122_uacann_2');
  const api = b._invasionDesign;
  api.ember(cannon, target);
  b.emit('beforeAttack', { attacker: cannon, targets: [target] });
  damage(b, cannon, target);
  assert.ok(api.emberAt(cannon, api.cell(other)));
});

test('枯朽 tier two opens a second tile for a same-gate runner only', () => {
  const { b, target } = field(DefenseBattle);
  const tiers = { mon_v2_decay: 2 };
  const source = foe(b, 'enemy_1272_nhtank', { tiers, start: [9, 15] });
  const runner = foe(b, 'enemy_1422_lrsldr', { uid: 8, tiers, start: [9, 16] });
  const rival = foe(b, 'enemy_1422_lrsldr', { uid: 9, gate: 'lower', tiers, start: [9, 16] });
  const api = b._invasionDesign;
  api.route(source).dx = -1;
  b.emit('blocked', { enemy: source, blocker: target });
  assert.ok(api.pollutionAt(source, { x: 15, y: 9 }));
  assert.ok(api.pollutionAt(source, { x: 14, y: 9 }));
  move(b, rival, 14);
  move(b, runner, 14);
  assert.equal(shield(runner, '枯朽')?.shield, runner.maxHp * 0.12);
  assert.ok(!shield(rival, '枯朽'));
});

test('死魂灵 keeps native cross-gate sharing and grants its shield on local sharing', () => {
  const { b, target } = field(DefenseBattle);
  const tiers = { mon_v2_souls: 1 };
  const vessel = foe(b, 'enemy_1430_lrrook', { tiers });
  const mate = foe(b, 'enemy_1431_lrmzrd', { uid: 8, tiers });
  const rival = dummy(b, { uid: 9, gate: 'lower' });
  mate.hp = mate.maxHp / 4;
  damage(b, target, rival, { type: 'true', amount: 100 });
  assert.ok(!shield(mate, '死魂灵'));
  const hp = mate.hp;
  damage(b, target, mate, { type: 'true', amount: 100 });
  assert.equal(mate.hp, hp);
  closeTo(shield(mate, '死魂灵')?.shield, mate.maxHp * 0.1 - 5);
  assert.ok(!shield(rival, '死魂灵'));
});

test('余火 tier two encourages two partners and pays each a single native follow-up', () => {
  const { b, target } = field(DefenseBattle);
  const tiers = { mon_v2_embers: 2 };
  const source = foe(b, vine, { tiers });
  const first = foe(b, 'enemy_1270_nhstlk', { uid: 8, tiers, start: [9, 12] });
  const second = foe(b, 'enemy_10065_ftzlc', { uid: 9, tiers, start: [9, 13] });
  const rival = foe(b, 'enemy_1270_nhstlk', { uid: 10, gate: 'lower', tiers });
  const follow = zone(b, '火场接棒');
  b._invasionDesign.ember(source, target);
  assert.ok(buff(first, '鼓舞'));
  assert.ok(buff(second, '鼓舞'));
  assert.ok(!buff(rival, '鼓舞'));
  damage(b, rival, target);
  damage(b, first, target, { isSkill: true });
  assert.equal(follow.length, 0);
  damage(b, first, target);
  damage(b, first, target);
  damage(b, second, target);
  assert.equal(follow.length, 2);
});

test('先声 tier three rewards two distinct partners on the marking route only', () => {
  const { b, target } = field(DefenseBattle);
  const tiers = { mon_v2_vanguard: 3 };
  const source = foe(b, 'enemy_1407_hummbd', { tiers, start: [9, 16] });
  const first = foe(b, 'enemy_10146_nscola', { uid: 8, tiers, start: [9, 12] });
  const second = foe(b, 'enemy_1026_aghost', { uid: 9, tiers, start: [9, 13] });
  const rival = foe(b, 'enemy_1026_aghost', { uid: 10, gate: 'lower', tiers });
  b._invasionDesign.mark(source, target);
  assert.equal(buff(first, '先声')?.mods.moveMul, 1.25);
  assert.equal(buff(second, '先声')?.mods.moveMul, 1.25);
  assert.ok(!buff(rival, '先声'));
});

test('temporary battle cells report place, refresh, replacement and expiry then release references at finish', () => {
  const { b } = field(DefenseBattle);
  const first = dummy(b);
  const second = dummy(b, { uid: 91 });
  const pos = { x: 14, y: 9 };
  const area = [];
  b._invasionDesign.on('area', e => area.push([e.kind, e.action]));
  b._invasionDesign.ember(first, pos, { duration: 1 });
  b._invasionDesign.ember(first, pos, { duration: 1 });
  b._invasionDesign.ember(second, pos, { duration: 1 });
  advance(b, 1.1);
  assert.deepEqual(area, [['burning', 'place'], ['burning', 'refresh'], ['burning', 'replace'], ['burning', 'expire']]);
  const fire = b._invasionDesign.ember(second, pos, { duration: 4 });
  const soil = b._invasionDesign.pollution(second, pos, 5);
  b.forceEnd();
  assert.equal(b._sched.length, 0, 'finish releases scheduled battle work');
  assert.ok(fire.timer.cancelled && soil.timer.cancelled);
  assert.ok(!b._invasionDesign.emberAt(second, pos) && !b._invasionDesign.pollutionAt(second, pos));
});

test('fixed seed and wave retain matching events, snapshots and credits in both engines at different playback cadences', () => {
  function simulate(Battle, stepsPerFrame) {
    const { b } = field(Battle);
    spawn(b, boar, { uid: 7, tier: 2 });
    spawn(b, vine, { uid: 8, start: [9, 14] });
    spawn(b, 'enemy_1071_dftman', { uid: 9, start: [9, 16] });
    const effects = observe(b, 'invasionDesignEffect', () => true);
    for (let t = 0; t < 600; t += stepsPerFrame) {
      for (let i = 0; i < stepsPerFrame; i++) b.step();
      if (t === 300) b.snapshot({ inspect: true });
    }
    assert.equal(b.errorCount, 0);
    assert.ok(effects.length > 0);
    assert.ok(b.invasionGrowthCredits.size > 0);
    return { snapshot: b.snapshot(), effects, growth: [...b.invasionGrowthCredits.values()] };
  }
  assert.deepEqual(simulate(InvasionBattle, 1), simulate(DefenseBattle, 2));
});
