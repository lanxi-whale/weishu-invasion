import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Battle as InvasionBattle } from '../game/server/sim/Battle.js';
import { Battle as DefenseBattle } from '../game_ops/server/sim/Battle.js';
import { getVersionData } from '../game_ops/server/data.js';
import { DataSource } from '../game_ops/server/sim/simdata.js';
import { chessRec, enemyRec, flatStage } from '../game_ops/test/helpers/battleHarness.js';

const FLY = 'mon_v2_addon_fly';
const TIMES = 'mon_v2_addon_times';
const REBORN = 'mon_v2_addon_reborn';
const op = chessRec({ id: 'test_addon_support', stats: { atk: 0, maxHp: 10000, def: 0, res: 0 }, skill: null });
const data = new DataSource({ chess: { [op.chessId]: op } }, new DataSource(getVersionData('act3autochess@V3_1')));

function field(Battle, flags) {
  const b = new Battle({ data, flags, stage: flatStage(), timeLimit: 60, autoFinish: false,
    rect: { r0: 9, r1: 12, c0: 0, c1: 20 },
    players: [{ playerId: 'blue', coords: 'field', units: [
      { uid: 1, chessId: op.chessId, row: 9, col: 7 }, { uid: 2, chessId: op.chessId, row: 12, col: 7 },
    ] }] });
  b.start();
  const [allied, lower] = b.allyUnits;
  let nextUid = 10;
  function spawn(key, { bond, tier = 1, uid = nextUid++, row = 9, col = 7, gate = 'upper', seat = 'red',
    flying = false, fixture = true, parent, offspringKind } = {}) {
    const pos = [row, col];
    const tiers = bond ? { [bond]: tier } : {};
    const invasionBonds = { version: 'invasion-v2', seat, gate, species: key, sourceUid: uid, tiers,
      trait: { id: 'trait:' + key }, ...(parent ? { offspring: true } : {}) };
    const enemy = b.spawnEnemy(key, {
      ownerPlayerId: 'blue', sourcePlayerId: seat, pos, parent, offspringKind,
      route: { start: pos, end: [9, 3], motion: flying ? 'FLY' : 'WALK', checkpoints: [{ t: 'wait', s: 100 }] },
      ...(fixture ? { def: enemyRec({ key, hp: 1000, atk: 10, speed: 0,
        applyWay: 'NONE', motion: flying ? 'FLY' : 'WALK' }) } : {}), invasionBonds,
    });
    assert.ok(enemy, key);
    return enemy;
  }
  const hit = (source, target, opts) => b.dealDamage({ source, target, amount: 20, type: 'true',
    canDodge: false, isAttack: true, ...opts });
  return { b, allied, lower, spawn, hit };
}

const status = (unit, effect) => unit.findBuff('invasion-v2:' + effect);
const shield = (unit, effect) => status(unit, 'shield:' + effect);
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-7, String(actual) + ' != ' + expected);
function tick(b, condition, seconds) {
  const deadline = b.time + seconds;
  while (b.time < deadline && !condition()) b.step();
  assert.ok(condition());
  assert.equal(b.errorCount, 0);
}

for (const [name, Battle] of [['侵略', InvasionBattle], ['防守', DefenseBattle]]) {
  test(name + ' 飞行 uses each red gate once, buffs the nearest ground unit and waits for a landed direct hit', () => {
    const { b, allied, lower, spawn, hit } = field(Battle);
    const ground = spawn('ground', { col: 8 });
    const farther = spawn('farther', { col: 10 });
    const below = spawn('lower_lane', { row: 12, col: 8, gate: 'lower' });
    const f = spawn('flyer', { col: 9, flying: true, bond: FLY, tier: 3 });
    assert.equal(b._invasionDesign.calibration(f, allied), null);
    f.x = 8;
    b.emit('invasionRouteMove', { enemy: f, fromX: 9, fromY: 9, distance: 1 });
    close(b._invasionDesign.calibration(f, allied)?.until, 6);
    assert.equal(status(ground, '飞行')?.mods.moveMul, 1.2);
    assert.equal(status(farther, '飞行'), null);
    assert.equal(status(below, '飞行'), null);
    hit(below, allied);
    hit(ground, allied, { attackType: 'BUFF', tags: ['dot'] });
    assert.equal(status(allied, '飞行'), null);
    b.addBuff(allied, { key: 'test:shield', shieldHits: 1, duration: 10 });
    assert.equal(hit(ground, allied), 0);
    const loss = status(allied, '飞行');
    assert.equal(loss?.mods.aspd, -15);
    b.removeBuff(allied, loss);
    hit(f, allied);
    assert.equal(status(allied, '飞行'), null);
    const f2 = spawn('lower_flyer', { row: 12, col: 8, gate: 'lower', flying: true, bond: FLY, tier: 1 });
    close(b._invasionDesign.calibration(f2, lower)?.until, 4);
    assert.equal(status(below, '飞行'), null);
    hit(below, lower);
    assert.equal(status(lower, '飞行'), null);
    assert.equal(b.errorCount, 0);
  });

  test(name + ' 飞行 calibration stays on its tile and follows a continuous refresh without proccing on a subsequent calibration', () => {
    const { b, allied, lower, hit, spawn } = field(Battle);
    const f = spawn('flyer', { col: 8, flying: true, bond: FLY, tier: 3 });
    const other = spawn('same_route', { col: 6 });
    const tile = { x: 7, y: 9 };
    assert.ok(b.relocate(allied, 9, 8));
    hit(other, allied);
    assert.equal(status(allied, '飞行'), null);
    assert.ok(b.relocate(lower, 9, 7));
    b.time = 1;
    b._invasionDesign.calibrate(other, tile, 10);
    hit(other, lower);
    assert.equal(status(lower, '飞行')?.mods.aspd, -15);

    const extended = field(Battle);
    extended.spawn('flyer', { col: 8, flying: true, bond: FLY, tier: 3 });
    const extender = extended.spawn('same_route', { col: 6 });
    extended.b.time = 1;
    extended.b._invasionDesign.calibrate(extender, tile, 10);
    extended.b.time = 6.2;
    assert.ok(extended.b._invasionDesign.calibration(extender, tile));
    extended.hit(extender, extended.allied);
    assert.equal(status(extended.allied, '飞行'), null);

    const fresh = field(Battle);
    fresh.spawn('flyer', { col: 8, flying: true, bond: FLY, tier: 3 });
    const next = fresh.spawn('same_route', { col: 6 });
    fresh.b.time = 6.2;
    fresh.b._invasionDesign.calibrate(next, tile, 5);
    fresh.hit(next, fresh.allied);
    assert.equal(status(fresh.allied, '飞行'), null);
    const replay = field(Battle, { invasionDesignUsage: b._invasionDesign.roundUsage() });
    const returner = replay.spawn('flyer', { col: 8, flying: true, bond: FLY, tier: 3 });
    assert.equal(replay.b._invasionDesign.calibration(returner, replay.allied), null);
    assert.equal(b.errorCount + extended.b.errorCount + fresh.b.errorCount + replay.b.errorCount, 0);
  });

  test(name + ' 飞行 detects a launched mortar shell after HP damage or full absorption', () => {
    for (const absorbed of [false, true]) {
      const { b, allied, spawn } = field(Battle);
      spawn('ready_flyer', { col: 8, flying: true, bond: FLY, tier: 3 });
      const mortar = spawn('enemy_1112_emppnt', { fixture: false, col: 8, flying: true });
      const startingHp = allied.hp;
      if (absorbed) b.addBuff(allied, { key: 'test:guard', shieldHits: 1, duration: 6 });
      let landed = false;
      b.on('invasionNative', ({ enemy, kind, target }) => {
        if (enemy === mortar && kind === 'shellHit' && target === allied) landed = true;
      });
      tick(b, () => absorbed ? !allied.findBuff('test:guard') : landed, 5);
      assert.equal(allied.hp === startingHp, absorbed);
      assert.equal(status(allied, '飞行')?.mods.aspd, -15);
    }
  });

  test(name + ' 频次 reserves the first real child even when another is struck first', () => {
    const { b, allied, spawn, hit } = field(Battle);
    const parent = spawn('enemy_1195_sfyin', { fixture: false, bond: TIMES, tier: 2, uid: 22 });
    const friend = spawn('recipient', { col: 8 });
    friend.hp = 400;
    const wrongGate = spawn('wrong_gate', { gate: 'lower' });
    wrongGate.hp = 100;
    b.kill(parent, allied);
    const [a, c] = b.enemies.filter(e => e.invasionBonds?.offspring);
    assert.ok(a?.s.flags.hitCount && c?.s.flags.hitCount);
    hit(allied, c);
    hit(allied, c);
    assert.equal(friend.hp, 400);
    b.addBuff(a, { key: 'test:guard', shieldHits: 1, duration: 10 });
    assert.equal(hit(allied, a), 0);
    assert.equal(hit(allied, a), 1);
    assert.equal(friend.hp, 400);
    assert.equal(hit(allied, a), 1);
    assert.equal(friend.hp, 500);
    assert.equal(status(friend, '鼓舞')?.mods.atkPct, 0.12);
    assert.equal(wrongGate.hp, 100);
    const duplicate = spawn('enemy_1195_sfyin', { fixture: false, bond: TIMES, tier: 2, uid: 22 });
    b.kill(duplicate, allied);
    const another = b.enemies.at(-2);
    hit(allied, another);
    hit(allied, another);
    assert.equal(friend.hp, 500);
    assert.equal(b.errorCount, 0);
  });

  test(name + ' 频次 recognizes the native puppet form, and arts-only hit-count HP ignores physical damage', () => {
    const { b, allied, spawn, hit } = field(Battle);
    const puppet = spawn('enemy_9010_acpupp', { fixture: false, bond: TIMES });
    const friend = spawn('recipient', { col: 8 });
    friend.hp = 500;
    b.kill(puppet, allied);
    assert.equal(puppet.form, 'husk');
    tick(b, () => b.time > 1.1, 2);
    hit(allied, puppet);
    hit(allied, puppet);
    assert.equal(friend.hp, 560);
    assert.equal(status(friend, '鼓舞'), null);

    const caster = spawn('test_teaware_source', { bond: TIMES });
    const pottery = spawn('enemy_1204_msfhu', { fixture: false, parent: caster, offspringKind: 'death' });
    assert.equal(pottery.s.flags.hitCountArts, true);
    assert.equal(hit(allied, pottery, { type: 'phys' }), 0);
    assert.equal(hit(allied, pottery, { type: 'arts' }), 1);
    assert.equal(friend.hp, 560);
    assert.equal(hit(allied, pottery), 1);
    assert.equal(friend.hp, 620);
    assert.equal(b.errorCount, 0);
  });

  test(name + ' 频次 counts fractional HP remaining as one effective hit', () => {
    const { b, allied, spawn, hit } = field(Battle);
    const parent = spawn('enemy_1195_sfyin', { fixture: false, bond: TIMES });
    const friend = spawn('recipient', { col: 8 });
    friend.hp = 400;
    b.kill(parent, allied);
    const first = b.enemies.find(e => e.invasionBonds?.offspring);
    b.dealHPLose({ source: allied, target: first, amount: 0.5, type: 'true' });
    assert.equal(hit(allied, first), 1);
    assert.equal(friend.hp, 400);
    assert.equal(hit(allied, first), 0.5);
    assert.equal(friend.hp, 460);
  });

  test(name + ' 复苏 applies to a native death summon triggered on a different route', () => {
    const { b, allied, spawn } = field(Battle);
    spawn('enemy_9030_acpara', { fixture: false, bond: REBORN, tier: 3 });
    const friend = spawn('recipient', { col: 8 });
    friend.hp = 300;
    const victim = spawn('lower_gate_victim', { gate: 'lower' });
    b.kill(victim, allied);
    const child = b.enemies.find(e => e.invasionBonds?.offspring && e.defId === 'enemy_1221_dzomg');
    assert.ok(child);
    assert.equal(child.invasionBonds.offspringKind, 'death');
    assert.equal(friend.hp, 400);
    close(shield(child, '复苏')?.shield, child.s.maxHp * 0.08);
    assert.equal(b.errorCount, 0);
  });

  test(name + ' 复苏 waits for a native split and shields only its first offspring', () => {
    const { b, allied, spawn } = field(Battle);
    const parent = spawn('enemy_1131_sbeast', { fixture: false, bond: REBORN, tier: 3, uid: 22 });
    const friend = spawn('recipient', { col: 8 });
    friend.hp = 500;
    const wrongGate = spawn('wrong_gate', { gate: 'lower' });
    wrongGate.hp = 100;
    spawn('unrelated_summon', { parent });
    assert.equal(friend.hp, 500);
    b.kill(parent, allied);
    tick(b, () => b.enemies.filter(e => e.invasionBonds?.offspring && e.invasionBonds.gate === 'upper').length >= 3, 4);
    const [first, second] = b.enemies.slice(-2);
    // 雏群护母 also restores 7% when a 变异沙地兽 child arrives.
    assert.equal(friend.hp, 670);
    close(shield(first, '复苏')?.shield, first.s.maxHp * 0.08);
    assert.equal(shield(second, '复苏'), null);
    assert.equal(wrongGate.hp, 100);
  });

  test(name + ' 复苏 waits for re-entry of the original native form and respects its previous round use', () => {
    const { b, allied, spawn } = field(Battle);
    const parent = spawn('enemy_9010_acpupp', { fixture: false, bond: REBORN, tier: 3, uid: 22 });
    const friend = spawn('recipient', { col: 8 });
    friend.hp = 500;
    b.kill(parent, allied);
    tick(b, () => b.time > 1.1, 2);
    assert.equal(friend.hp, 500);
    tick(b, () => parent.form === 'revived', 25);
    assert.equal(friend.hp, 600);
    close(shield(parent, '复苏')?.shield, parent.s.maxHp * 0.08);
    const carry = field(Battle, { invasionDesignUsage: b._invasionDesign.roundUsage() });
    const returned = carry.spawn('enemy_9010_acpupp', { fixture: false, bond: REBORN, tier: 3, uid: 22 });
    const neighbor = carry.spawn('recipient', { col: 8 });
    neighbor.hp = 500;
    carry.b.kill(returned, carry.allied);
    tick(carry.b, () => returned.form === 'revived', 25);
    assert.equal(neighbor.hp, 500);
    assert.equal(shield(returned, '复苏'), null);
  });
}
