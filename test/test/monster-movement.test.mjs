import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeMatch, give, legalTileFor } from '../game/test/match/harness.js';
import { getVersionData as monsterData } from '../game/server/data.js';
import { GameData as MonsterGameData } from '../game/server/match/gamedata.js';
import { MatchCombat } from '../game/server/match/match/combat.js';
import { getVersionData } from '../game_ops/server/data.js';
import { GameData } from '../game_ops/server/match/gamedata.js';
import { applyOpsWave } from '../game_ops/server/match/waves.js';
import { DataSource } from '../game_ops/server/sim/simdata.js';
import { Battle } from '../game_ops/server/sim/Battle.js';
import { Battle as MonsterBattle } from '../game/server/sim/Battle.js';
import { checkInvariants, chessRec, flatStage } from '../game_ops/test/helpers/battleHarness.js';
import { buildBattleSpec, createBattleFromSpec } from '../game_ops/server/sim/spec.js';
import { OPS_RECT } from '../game/server/match/monsterWave.js';

const version = 'act3autochess@V3_1';
const raw = getVersionData(version);
const gd = new GameData(raw, 'mode_single_6');
const ds = new DataSource(raw);

test('both preparation engines keep monster speed modifiers while operators and preparation pieces stay in place', () => {
  const data = new DataSource(monsterData(version));
  for (const Engine of [Battle, MonsterBattle]) {
    const b = new Engine({ data, stage: flatStage(), rect: OPS_RECT, kind: 'normal', content: 'none', timeLimit: 10,
      players: [{ playerId: 'p', coords: 'field', units: [
        { uid: 1, chessId: 'chess_mon_enemy_1131_sbeast', row: 9, col: 4 },
        { uid: 2, chessId: 'chess_char_1_01_a', row: 9, col: 5 },
      ] }], spawns: [], routes: [], autoFinish: false });
    b.start();
    const monster = b.allyUnits.find((u) => u.uid === 1);
    const operator = b.allyUnits.find((u) => u.uid === 2);
    assert.ok(monster.deployed && operator.deployed);
    assert.equal(monster.s.moveSpeed, 1.7);
    assert.equal(operator.s.moveSpeed, 0);
    b.addBuff(monster, { key: 'test:speed', mods: { moveFlat: 0.3, moveMul: 1.5 } });
    assert.equal(monster.s.moveSpeed, 3);
    for (let i = 0; i < 60; i++) b.step();
    assert.deepEqual([monster.y, monster.x], [9, 4]);
    assert.deepEqual([operator.y, operator.x], [9, 5]);
    assert.equal(b.errorCount, 0);
  }
});

test('real prepared ground and flying monsters retain native speed and move after the round-four spawns', () => {
  const h = makeMatch({ mode: 'solo', data: monsterData(version), modeId: 'mode_single_6', seed: 673 });
  try {
    h.autoHumans().start().runToPhase('PREP', 1);
    const m = h.m, ps = m.order[0];
    ps.autoplay = false;
    ps.board.clear(); ps.hand.fill(null); ps.temp.fill(null); ps.recompute();
    const ids = ['chess_mon_enemy_1005_yokai', 'chess_mon_enemy_1131_sbeast',
      'chess_mon_enemy_1000_gopro_2', 'chess_mon_enemy_1017_defdrn_b',
      'chess_mon_enemy_1067_snslime', 'chess_mon_enemy_10083_hlbird'];
    for (const id of ids) give(m, ps, id, 'board', legalTileFor(m, ps, id));
    m.round = 4;
    const lineup = m._monsterLineup();
    for (const p of lineup) {
      assert.equal(p.stats.moveSpeed, m.gd.chess(p.chessId).stats.moveSpeed, p.chessId);
      assert.ok(p.stats.moveSpeed > 0, `${p.chessId}: preparation must not zero movement`);
    }
    const payload = JSON.parse(JSON.stringify(m._monsterWavePayload(lineup)));
    const wave = applyOpsWave(raw.waves.act3autochess_04, payload, gd);
    for (const stageId of raw.config.mapRotation) {
      const opts = { seed: 1, kind: 'normal', stageId, rect: OPS_RECT, round: 4,
        modeId: 'mode_single_6', timeLimit: 90, players: [], content: 'full',
        routes: wave.routes, enemyOverrides: wave.overrides,
        spawns: wave.spawns.map((s) => ({ ...s, time: 0 })) };
      // Both the authoritative server and the browser's serialized input must walk.
      for (const b of [new Battle({ ...opts, data: ds }), createBattleFromSpec(buildBattleSpec(opts), ds)]) {
        b.start(); b.step();
        assert.equal(b.enemies.length, ids.length);
        const enemies = b.enemies.slice();
        for (let i = 0; i < 240 && !b.finished; i++) b.step();
        for (const e of enemies) {
          assert.ok(e.x !== e.spawnX || e.y !== e.spawnY, `${stageId}/${e.defId}: stayed at red gate`);
          assert.ok(e.route.legIdx > 0 || e.route.ptIdx > 0 || e.moving || !e.alive,
            `${stageId}/${e.defId}: no route progress`);
        }
        assert.equal(b.errorCount, 0, stageId);
      }
    }
  } finally { h.m.dispose(); }
});

const knightKey = 'enemy_1413_mmstck';
const grandKnightKey = 'enemy_1413_mmstck_2';

function advanceTo(battle, time) {
  while (!battle.finished && battle.time < time - 1e-9) battle.step();
  assert.equal(battle.errorCount, 0);
}

test('both stars of the invasion knight accelerate on a serialized wave in both battle engines', () => {
  const m = Object.assign(Object.create(MatchCombat.prototype), {
    gd: new MonsterGameData(monsterData(version), 'mode_single_6'),
    players: new Map(), disabledBonds: [], round: 4,
  });
  const chessId = 'chess_mon_' + knightKey;
  const lineup = [
    { chessId, r: 16, c: 8, sourcePlayerId: 'first-star' },
    { chessId: chessId + '_b', r: 13, c: 8, sourcePlayerId: 'second-star' },
  ];
  const payload = JSON.parse(JSON.stringify(m._monsterWavePayload(lineup)));
  assert.deepEqual(Object.fromEntries(payload.spawns.map(({ star, enemyKey }) => [star, enemyKey])), { 1: knightKey, 2: knightKey });
  const wave = applyOpsWave({ routes: [] }, payload, gd);
  const stage = flatStage();
  const spec = buildBattleSpec({ kind: 'normal', seed: 1, round: 4, stageId: stage.id, rect: OPS_RECT,
    modeId: 'mode_single_6', timeLimit: 30, players: [], spawns: wave.spawns, routes: wave.routes });
  for (const [Engine, source] of [[Battle, raw], [MonsterBattle, monsterData(version)]]) {
    const data = { ...source, stages: { ...source.stages, [stage.id]: stage } };
    const battle = createBattleFromSpec(spec, data, { BattleClass: Engine });
    const firstSpawn = wave.spawns[0].time;
    advanceTo(battle, firstSpawn + 0.55);
    const leaders = lineup.map(({ sourcePlayerId }) => battle.enemies.find(e => e.sourcePlayerId === sourcePlayerId));
    assert.deepEqual(leaders.map(e => e.s.moveSpeed), [0.25, 0.25]);
    advanceTo(battle, firstSpawn + 0.65);
    assert.deepEqual(leaders.map(e => e.s.moveSpeed), [0.375, 0.375]);
    advanceTo(battle, firstSpawn + 1.15);
    assert.deepEqual(leaders.map(e => e.s.moveSpeed), [0.5, 0.5]);
    advanceTo(battle, firstSpawn + 3.15);
    for (const e of leaders) {
      assert.equal(e.s.moveSpeed, 1);
      assert.ok(Math.hypot(e.x - e.spawnX, e.y - e.spawnY) > 0.8, 'the unit gained actual route distance');
    }
    checkInvariants(battle);
  }
});

const rushRoute = { motion: 'WALK', start: [9, 18], end: [9, 2], checkpoints: [] };
const rushRect = { r0: 9, r1: 12, c0: 0, c1: 20 };
const boarKey = 'enemy_1309_mhboar_2';
const sodaKey = 'enemy_10146_nscola';

function closeTo(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-8, `expected ${expected}, got ${actual}`);
}

// Deploy from the real preparation board, serialize the cross-camp payload, and measure each
// creature by its own spawn time. The two stars can reach different gates at different times.
function preparedSpec(enemyKey) {
  const h = makeMatch({ mode: 'solo', data: monsterData(version), modeId: 'mode_single_6', seed: 673 });
  try {
    h.autoHumans().start().runToPhase('PREP', 1);
    const m = h.m, ps = m.order[0];
    ps.autoplay = false;
    ps.board.clear(); ps.hand.fill(null); ps.temp.fill(null); ps.recompute();
    for (const suffix of ['', '_b']) {
      const id = 'chess_mon_' + enemyKey + suffix;
      give(m, ps, id, 'board', legalTileFor(m, ps, id));
    }
    m.round = 4;
    const payload = JSON.parse(JSON.stringify(m._monsterWavePayload(m._monsterLineup())));
    assert.deepEqual(payload.spawns.map(s => s.star).sort(), [1, 2]);
    const wave = applyOpsWave(raw.waves.act3autochess_04, payload, gd);
    return buildBattleSpec({ seed: 17, round: 4, kind: 'normal', stageId: raw.config.mapRotation[0],
      rect: OPS_RECT, timeLimit: 60, modeId: 'mode_single_6', players: [], spawns: wave.spawns,
      routes: wave.routes, enemyOverrides: wave.overrides });
  } finally { h.m.dispose(); }
}

for (const [name, enemyKey, earlySpeed, laterSpeed, minDistance] of [
  ['boar', boarKey, 0.4, 1.5988, 2],
  ['soda bottle', sodaKey, 0.84, 1.38, 2.3],
  ['Sarkaz lancer', 'enemy_1072_dlancer', 1, 1.75, 2.7],
  ['bounty knight', knightKey, 0.875, 1.625, 2.6],
]) {
  test(`both deployed stars of the ${name} accelerate and gain route distance on the receiving 4v4 map`, () => {
    const spec = preparedSpec(enemyKey);
    for (const [Engine, source] of [[Battle, raw], [MonsterBattle, monsterData(version)]]) {
      const b = createBattleFromSpec(spec, source, { BattleClass: Engine });
      const seen = new Set();
      const distance = new Map();
      const last = new Map();
      while (b.time < 30 && !b.finished) {
        b.step();
        for (const e of b.enemies) {
          const previous = last.get(e.id) ?? [e.spawnX, e.spawnY];
          distance.set(e.id, (distance.get(e.id) ?? 0) + Math.hypot(e.x - previous[0], e.y - previous[1]));
          last.set(e.id, [e.x, e.y]);
          const ageTicks = Math.round((b.time - e.deployedAt) * 30);
          if (ageTicks === 91) closeTo(e.s.moveSpeed, earlySpeed);
          if (ageTicks === 181) {
            closeTo(e.s.moveSpeed, laterSpeed);
            assert.ok(distance.get(e.id) > minDistance, `${name} moved ${distance.get(e.id)} tiles`);
            seen.add(e.spawnStats.maxHp);
          }
        }
        if (seen.size === 2) break;
      }
      assert.equal(seen.size, 2, 'both prepared stars reached six seconds');
      checkInvariants(b);
    }
  });
}

test('boar rush consumes its delayed attempts, clears on hard control, and starts a fresh delay', () => {
  for (const status of ['stun', 'bind', 'freeze', 'levitate']) {
    const battle = new Battle({ data: ds, stage: flatStage(), rect: rushRect, autoFinish: false, timeLimit: 60 });
    battle.start();
    const e = battle.spawnEnemy(boarKey, { route: { ...rushRoute, checkpoints: [[9, 3], [9, 18]] } });
    advanceTo(battle, 3.3);
    closeTo(e.s.moveSpeed, 0.4);
    advanceTo(battle, 3.4);
    closeTo(e.s.moveSpeed, 0.5332);
    advanceTo(battle, 12.1);
    closeTo(e.s.moveSpeed, 3.8632); // first 9 of the 35 attempts land in the three-second delay
    battle.applyStatus(e, status, { duration: 1 });
    advanceTo(battle, 12.35);
    closeTo(e.s.moveSpeed, status === 'bind' ? 0 : 0.4);
    const stopped = [e.x, e.y];
    advanceTo(battle, 12.9);
    assert.deepEqual([e.x, e.y], stopped);
    advanceTo(battle, 16.35);
    closeTo(e.s.moveSpeed, 0.4);
    advanceTo(battle, 16.65);
    closeTo(e.s.moveSpeed, 0.5332);
    checkInvariants(battle);
  }
});

test('the boar hits an insufficient blocker once in passing and spends its rush on the two-block defender', () => {
  const guard = chessRec({ id: 't_rush_two', stats: { atk: 0, maxHp: 100000, def: 0, blockCnt: 2 }, skill: null });
  const scout = chessRec({ id: 't_rush_one', stats: { atk: 0, maxHp: 100000, def: 0, blockCnt: 1 }, skill: null });
  const data = new DataSource({ chess: { [guard.chessId]: guard, [scout.chessId]: scout } }, ds);
  const b = new Battle({ data, stage: flatStage(), rect: rushRect, autoFinish: false, timeLimit: 40,
    players: [{ playerId: 'p', coords: 'field', units: [
      { chessId: scout.chessId, row: 9, col: 16 }, { chessId: guard.chessId, row: 9, col: 12 },
    ] }] });
  b.start();
  const boar = b.spawnEnemy(boarKey, { route: rushRoute });
  const crashes = [], strikes = [];
  b.on('damaged', ({ source, target, amount, dmg }) => {
    if (source !== boar || dmg.isAttack) return;
    if (target.defId === scout.chessId) crashes.push({ amount, speed: boar.s.moveSpeed, dmg });
    if (target.defId === guard.chessId && dmg.tags.includes('rush')) strikes.push({ amount, dmg });
  }, { priority: 100 });
  while (b.time < 18 && !boar.blockedBy) b.step();
  assert.equal(boar.blockedBy?.defId, guard.chessId);
  assert.equal(crashes.length, 1);
  closeTo(crashes[0].amount, crashes[0].speed * 800);
  assert.equal(crashes[0].dmg.noSp, false);
  b.applyStatus(boar, 'disarm', { duration: 0.6 });
  advanceTo(b, b.time + 0.4);
  assert.ok(boar.s.moveSpeed > 0.4);
  advanceTo(b, b.time + 5);
  assert.equal(strikes.length, 1);
  assert.ok(strikes[0].amount > 600);
  assert.equal(strikes[0].dmg.noSp, false);
  closeTo(boar.s.moveSpeed, 0.4);
  b.retreat(boar.blockedBy);
  advanceTo(b, b.time + 3);
  closeTo(boar.s.moveSpeed, 0.4);
  advanceTo(b, b.time + 0.6);
  assert.ok(boar.s.moveSpeed > 0.4);
  checkInvariants(b);
});

test('the soda bottle loses fixed HP per tick, caps speed, and rebuilds after a bind or a flying block', () => {
  const blocker = chessRec({ id: 't_air_block', stats: { atk: 0, maxHp: 100000, blockCnt: 1 }, skill: null });
  const data = new DataSource({ chess: { [blocker.chessId]: blocker } }, ds);
  const b = new Battle({ data, stage: flatStage(), rect: rushRect, autoFinish: false, timeLimit: 45,
    players: [{ playerId: 'p', coords: 'field', units: [{ chessId: blocker.chessId, row: 9, col: 13 }] }] });
  b.start();
  const wall = b.allyUnits[0];
  b.addBuff(wall, { key: 'test:airblock', flags: { blockFly: true } });
  const e = b.spawnEnemy(sodaKey, { route: { ...rushRoute, motion: 'FLY', checkpoints: [[9, 3], [9, 18]] } });
  advanceTo(b, 1.1);
  closeTo(e.hp, e.s.maxHp - 132);
  closeTo(e.s.moveSpeed, 0.48);
  b.applyStatus(e, 'bind', { duration: 1 });
  advanceTo(b, 1.7);
  closeTo(e.s.moveSpeed, 0);
  advanceTo(b, 2.2);
  closeTo(e.s.moveSpeed, 0.3);
  advanceTo(b, 2.6);
  closeTo(e.s.moveSpeed, 0.39);
  while (b.time < 22 && !e.blockedBy) b.step();
  assert.equal(e.blockedBy, wall);
  const atBlock = e.s.moveSpeed;
  advanceTo(b, b.time + 1);
  closeTo(e.s.moveSpeed, atBlock); // layers clear, but the client refreshes the speed modifier only when unblocked
  b.retreat(wall);
  advanceTo(b, b.time + 0.5);
  closeTo(e.s.moveSpeed, 0.39);
  advanceTo(b, b.time + 12.5);
  closeTo(e.s.moveSpeed, 2.55);
  checkInvariants(b);
});

test('Paladuris pursues a marked tile, lands one collision and returns to its route in both engines', () => {
  const key = 'enemy_10163_mnctur_2';
  const wall = chessRec({ id: 't_paladuris_wall', stats: { atk: 0, maxHp: 100000, def: 0, blockCnt: 0 }, skill: null });
  const stage = flatStage(), input = preparedSpec(key);
  // A route corner before the marked tile makes a missing pursuit observable in the unit's position.
  const spec = { ...input, stageId: stage.id, rect: rushRect, routes: [
    { ...rushRoute, checkpoints: [[9, 14], [12, 14], [12, 2]] },
  ], spawns: input.spawns.map(s => ({ ...s, pos: [9, 18], routeIndex: 0 })),
  players: [{ playerId: 'p', coords: 'field', units: [{ chessId: wall.chessId, row: 9, col: 11 }] }] };
  for (const [Engine, source] of [[Battle, raw], [MonsterBattle, monsterData(version)]]) {
    const data = { ...source, stages: { ...source.stages, [stage.id]: stage }, chess: { ...source.chess, [wall.chessId]: wall } };
    const b = createBattleFromSpec(spec, data, { BattleClass: Engine });
    const impacts = new Map(), resumed = new Set();
    b.on('damaged', ({ source, target, amount, dmg }) => {
      if (source?.defId !== key || dmg.isAttack || target.defId !== wall.chessId) return;
      const existing = impacts.get(source.id) ?? [];
      existing.push(amount);
      impacts.set(source.id, existing);
      closeTo(amount, source.s.atk * 2);
      assert.equal(dmg.type, 'phys');
      assert.equal(dmg.applyWay, 'NONE');
      assert.ok(Math.abs(source.y - 9) < 0.1 && source.x < 12);
    });
    b.start();
    while (!b.finished && b.time < 60) {
      b.step();
      for (const e of b.enemies) {
        closeTo(e.s.moveSpeed, 0.8);
        if (impacts.has(e.id) && e.y > 10.5) resumed.add(e.id);
      }
    }
    assert.ok(impacts.size >= 2, 'both prepared stars reached the marked tile beyond the route corner');
    assert.deepEqual([...impacts.values()].map(hits => hits.length), Array(impacts.size).fill(1));
    assert.equal(resumed.size, impacts.size);
    checkInvariants(b);
  }
});

test('the knight caps at 25 stacks and builds up from base speed after stun or bind', () => {
  for (const status of ['stun', 'bind']) {
    const battle = new Battle({ data: ds, stage: flatStage(), rect: rushRect, autoFinish: false, timeLimit: 60 });
    battle.start();
    const knight = battle.spawnEnemy(knightKey, { route: rushRoute });
    advanceTo(battle, 12.55);
    assert.equal(knight.s.moveSpeed, 3.25, status);
    advanceTo(battle, 13.15);
    assert.equal(knight.s.moveSpeed, 3.375, status);
    battle.applyStatus(knight, status, { duration: 1 });
    advanceTo(battle, 14.3);
    assert.equal(knight.s.moveSpeed, 0.25, status);
    advanceTo(battle, 14.85);
    assert.equal(knight.s.moveSpeed, 0.375, status);
    checkInvariants(battle);
  }
});

test('both knight variants spend their rush on one extra melee arts hit against the blocker', () => {
  const wall = chessRec({ id: 't_knight_wall', stats: { atk: 0, maxHp: 10000, def: 1000, res: 20, blockCnt: 3 }, skill: null });
  const data = new DataSource({ chess: { [wall.chessId]: wall } }, ds);
  const standard = raw.enemies[knightKey];
  // This native elite variant is in the official enemy database but not in this season's roster.
  const grand = { ...standard, key: grandKnightKey, stats: { ...standard.stats, atk: 500 },
    talents: { ...standard.talents, bb: { ...standard.talents.bb, 'FirstAttack.atk_scale': 650 } } };
  for (const [record, bonusScale, normalDamage] of [[standard, 550, 320], [grand, 650, 400]]) {
    const battle = new Battle({ data, stage: flatStage(), rect: rushRect, autoFinish: false, timeLimit: 60,
      players: [{ playerId: 'defender', coords: 'field', units: [{ chessId: wall.chessId, row: 9, col: 15 }] }] });
    battle.start();
    const knight = battle.spawnEnemy(record.key, { route: rushRoute, def: record });
    const hits = [];
    battle.on('damaged', ({ source, amount, dmg }) => {
      if (source === knight) hits.push({ amount, dmg, speed: knight.s.moveSpeed });
    }, { priority: 100 });
    while (battle.time < 20 && !knight.blockedBy) battle.step();
    assert.ok(knight.blockedBy, record.key);
    const blocker = knight.blockedBy;
    const atBlock = knight.s.moveSpeed;
    battle.applyStatus(knight, 'disarm', { duration: 1 });
    advanceTo(battle, battle.time + 0.55);
    assert.ok(knight.s.moveSpeed > atBlock, 'the active rush continues until the first hit');
    assert.equal(blocker.hp, blocker.s.maxHp);
    advanceTo(battle, battle.time + 6);
    const normal = hits.filter(h => h.dmg.isAttack);
    const extra = hits.filter(h => !h.dmg.isAttack);
    assert.deepEqual(normal.map(h => h.amount), [normalDamage, normalDamage]);
    assert.equal(extra.length, 1, record.key);
    assert.equal(extra[0].dmg.type, 'arts');
    assert.equal(extra[0].dmg.attackType, 'NORMAL');
    assert.equal(extra[0].dmg.applyWay, 'MELEE');
    assert.equal(extra[0].dmg.noSp, true);
    assert.ok(Math.abs(extra[0].amount - normal[0].speed * bonusScale * 0.8) < 1e-9, record.key);
    assert.equal(knight.s.moveSpeed, 0.25, 'still blocked with the stacks spent');
    battle.retreat(blocker);
    advanceTo(battle, battle.time + 0.8);
    assert.equal(knight.s.moveSpeed, 0.375, 'another rush once the blocker leaves');
    checkInvariants(battle);
  }
});
