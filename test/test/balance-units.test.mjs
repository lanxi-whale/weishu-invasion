import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const directory = mkdtempSync(join(tmpdir(), 'sp-balance-units-'));
process.env.SP_BALANCE_OVERRIDE = join(directory, 'balance.local.json');
process.env.SP_ROUND_SCALING_OVERRIDE = join(directory, 'round.local.json');
after(() => rmSync(directory, { recursive: true, force: true }));

const alliance = await import('../game_ops/test/match/harness.js');
const invasion = await import('../game/test/match/harness.js');
const { getVersionData: allianceData } = await import('../game_ops/server/data.js');
const { getVersionData: invasionData } = await import('../game/server/data.js');
const { buildBattleSpec, createBattleFromSpec } = await import('../game_ops/server/sim/spec.js');
const { DataSource } = await import('../game_ops/server/sim/simdata.js');
const { createDataStore, data: displayedData } = await import('../game_ops/public/js/data.js');
const { atPotential } = await import('../game_ops/shared/potential.js');
const { createBalanceAdmin } = await import('../bridge/balance-admin.js');
const { applyOpsWave, previewOf } = await import('../game_ops/server/match/waves.js');
const { groupEnemies } = await import('../game_ops/public/js/ui/gameLogic/enemies.js');
const { resolveDetail } = await import('../game_ops/public/js/ui/detailPanel.js');
const { Battle: InvasionBattle } = await import('../game/server/sim/Battle.js');
const { waveFromLineup } = await import('../game/server/match/monsterWave.js');
const current = 'act3autochess@V3_1';

function save(groups = {}, fromOtherProcess = false) {
  const overrides = { operators: {}, monsters: {}, allianceBonds: {}, invasionBonds: {}, ...groups };
  const pending = join(directory, 'pending');
  if (fromOtherProcess) {
    execFileSync(process.execPath, ['--input-type=module', '-e',
      "import fs from 'node:fs'; fs.writeFileSync(process.argv[1], fs.readFileSync(0)); fs.renameSync(process.argv[1], process.env.SP_BALANCE_OVERRIDE);",
      pending], { input: JSON.stringify({ overrides }) });
    return;
  }
  writeFileSync(pending, JSON.stringify({ overrides }));
  renameSync(join(directory, 'pending'), process.env.SP_BALANCE_OVERRIDE);
}
beforeEach(() => save());

function board(t, helpers, data, ids) {
  const h = helpers.makeMatch({ mode: 'solo', data, modeId: data.config.version?.id === current ? 'mode_single_6' : 'mode_single_normal' });
  t.after(() => h.m.dispose());
  h.autoHumans().start().runToPhase('PREP', 1);
  const ps = h.m.order[0];
  ps.board.clear();
  ps.hand.fill(null);
  ps.temp.fill(null);
  ps.recompute();
  const pieces = ids.map(id => helpers.give(h.m, ps, id, 'board', helpers.legalTileFor(h.m, ps, id)));
  return { h, m: h.m, ps, pieces };
}

test('the roster names distinct operators across versions, including reserves and custom picks', async () => {
  const { unitBalanceCatalog } = await import('../bridge/balance-units.js');
  const { operators, monsters } = unitBalanceCatalog();
  for (const entries of [operators, monsters]) {
    assert.equal(new Set(entries.map(x => x.id)).size, entries.length);
    assert.ok(entries.every(x => x.fields.every(f => Number.isFinite(f.value))));
  }
  const branch = operators.find(x => x.id === 'char_4207_branch');
  assert.equal(branch.name, '折桠');
  assert.equal(branch.fields.find(f => f.key === 'atk').value, 637);
  assert.ok(operators.some(x => x.id === 'char_003_kalts'));
  assert.ok(operators.some(x => x.id === 'char_600_cpione'));
  const balloon = monsters.find(x => x.id === 'chess_mon_enemy_10040_cnvbln');
  assert.equal(balloon.name, '节日气球');
  assert.equal(balloon.fields.find(f => f.key === 'maxHp').value, 2000);
});

test('an invasion edit updates an open prep, then locks its star- and round-scaled wave', t => {
  const id = 'chess_mon_enemy_10054_cjhot';
  const { m, ps, h, pieces } = board(t, invasion, invasionData(current), [id, id + '_b']);
  const inspect = () => {
    assert.equal(m.handle(ps.playerId, { t: 'g.unitStats', seq: 1 }).ok, true);
    const units = h.lastTo(ps.playerId, 'm.unitStats').units;
    return pieces.map(p => units.find(u => u.uid === p.uid));
  };
  assert.deepEqual(inspect().map(u => u.base.maxHp), [15000, 24000]);
  save({ monsters: { [id]: { maxHp: 5000, atk: 0 } } }, true);
  assert.deepEqual(inspect().map(u => [u.base.maxHp, u.maxHp, u.atk]), [[5000, 10500, 0], [8000, 16800, 0]]);
  const waveHp = () => m._monsterWavePayload(m._monsterLineup()).spawns.map(s => s.stats.maxHp).sort((a, b) => a - b);
  assert.deepEqual(waveHp(), [10500, 16800]);
  m.startCombat();
  save({ monsters: { [id]: { maxHp: 1000 } } });
  assert.deepEqual(waveHp(), [10500, 16800]);
});

test('an operator edit reaches server prep, battle, browser cards and replays by character identity', async t => {
  const raw = allianceData(current);
  const id = 'chess_char_1_01_a';
  const { h, m, ps, pieces } = board(t, alliance, raw, [id, raw.chess[id].goldenId]);
  const spec = () => buildBattleSpec({ ...m._normalOpts(ps), version: current });
  const replay = s => createBattleFromSpec(JSON.parse(JSON.stringify(s)), new DataSource(raw)).allyUnits.map(u => u.base.maxHp);
  const original = spec();
  assert.deepEqual(replay(original), [2849, 3824]);
  save({ operators: { char_4207_branch: { maxHp: 5698, atk: 0, massLevel: 4 } } });
  const edited = spec();
  const shop = createDataStore({ fetch: async () => ({ ok: true, json: async () => raw.chess }) });
  await shop.load('chess');
  const message = m.publicView();
  shop.setUnitBalance(JSON.parse(JSON.stringify(message.unitBalance)), message.balanceRevision);
  assert.equal(shop.lookup('chess', id).stats.maxHp, 5698);
  assert.equal(shop.get('chess')[id].stats.maxHp, 5698);
  assert.equal(shop.getRaw('chess')[id].stats.maxHp, 2849);
  // Unmodified elite HP is 3614 without its default +210 HP module.
  assert.deepEqual(replay(edited), [5698, 7438]);
  const deployed = m._normalBattle(ps).allyUnits;
  assert.deepEqual(deployed.map(u => u.base.maxHp), [5698, 7438]);
  assert.deepEqual(deployed.map(u => u.weight), [4, 4]);
  assert.equal(m.handle(ps.playerId, { t: 'g.unitStats', seq: 1 }).ok, true);
  const inspected = h.lastTo(ps.playerId, 'm.unitStats').units.find(u => u.uid === pieces[0].uid);
  assert.equal(inspected.base.atk, 0);
  assert.deepEqual(replay(original), [2849, 3824]);
  // The same chess slot fields a different operator in the second official season.
  const earlier = allianceData('act2autochess');
  assert.notEqual(earlier.chess[id].charId, raw.chess[id].charId);
  const old = board(t, alliance, earlier, [id]);
  assert.equal(old.m._normalBattle(old.ps).allyUnits[0].base.maxHp, earlier.chess[id].stats.maxHp);
  save();
  const reset = m.publicView();
  shop.setUnitBalance(reset.unitBalance, reset.balanceRevision);
  assert.equal(shop.lookup('chess', id).stats.maxHp, 2849);
  assert.deepEqual(replay(edited), [5698, 7438]);
  assert.deepEqual(replay(spec()), [2849, 3824]);
});

test('custom picks, actual stand-ins and low-potential shop cards retain their own training forms', async t => {
  const raw = allianceData(current);
  const { m, ps } = board(t, alliance, raw, []);
  save({ operators: {
    char_003_kalts: { atk: 834 },
    char_600_cpione: { atk: 640 },
    char_4207_branch: { maxHp: 1 },
  } });
  const pick = { charId: 'char_003_kalts', skillIndex: 0, uniEquipId: 'none' };
  const units = [
    { chessId: 'chess_char_5_diy1_a', diy: pick },
    { chessId: 'chess_char_5_diy1_b', diy: pick },
    { chessId: 'chess_char_5_24_a', standIn: true },
    { chessId: 'chess_char_1_01_a', potential: 1 },
  ].map((u, i) => ({ ...u, uid: i + 1, row: 10, col: i + 1 }));
  const spec = buildBattleSpec({ ...m._normalOpts(ps), version: current, players: [{ ...ps.battleInput(), units }] });
  const field = createBattleFromSpec(spec, new DataSource(raw));
  assert.deepEqual(field.allyUnits.slice(0, 3).map(u => u.base.atk), [834, 964, 640]);
  assert.equal(field.allyUnits[3].base.maxHp, 1);
  const shop = createDataStore({ fetch: async () => ({ ok: true, json: async () => raw.chess }) });
  await shop.load('chess');
  const pub = m.publicView();
  shop.setUnitBalance(pub.unitBalance, pub.balanceRevision);
  assert.equal(atPotential(shop.lookup('chess', 'chess_char_1_01_a'), 1).stats.maxHp, 1);
});

test('saved native enemy stats survive prep, actual spawns, regeneration and defender replays', t => {
  const id = 'chess_mon_enemy_1041_lazerd';
  const upper = id + '_b';
  const attackers = board(t, invasion, invasionData(current), [id, upper]);
  const defenders = board(t, alliance, allianceData(current), []);
  const admin = createBalanceAdmin();
  const entries = admin.read().catalog.monsters;
  const fields = entries.find(e => e.id === id).fields;
  assert.equal(fields.find(f => f.key === 'rangeRadius')?.value, 1.8);
  assert.equal(fields.find(f => f.key === 'blockCnt')?.value, 1);
  const payload = () => attackers.m._monsterWavePayload(attackers.m._monsterLineup());
  const original = payload();
  assert.ok(original.spawns.every(s => !Object.hasOwn(s.stats, 'rangeRadius')));
  const changes = { rangeRadius: 3.6, massLevel: 4, blockCnt: 3, tauntLevel: -2,
    epResistance: 35, epDamageResistance: 45, aspd: 200, hpRecoveryPerSec: 30, moveSpeed: 0 };
  admin.save({ revision: admin.read().revision, section: 'monsters', id, changes });
  const edited = JSON.parse(JSON.stringify(payload()));
  const attackView = previewOf(edited.spawns);
  const groups = groupEnemies(attackView);
  assert.equal(groups.find(r => r.enemyKey === 'enemy_1041_lazerd_2').stats.rangeRadius, 6);
  displayedData.setContent({ id: current, values: { enemies: allianceData(current).enemies } });
  t.after(() => displayedData.setContent(null));
  const elite = groups.find(r => r.enemyKey === 'enemy_1041_lazerd_2');
  const card = resolveDetail({ kind: 'enemy', id: elite.enemyKey, stats: elite.stats }, new Map());
  assert.equal(card.enemy.stats.rangeRadius, 6);
  const server = defenders.m;
  server.wave = applyOpsWave(server.wave, edited, server.gd);
  const defenderElite = server.nextEnemiesFor(defenders.ps).find(e => e.enemyKey === elite.enemyKey);
  assert.equal(defenderElite.sourceUid, attackers.pieces[1].uid);
  assert.equal(defenderElite.stats.rangeRadius, elite.stats.rangeRadius);
  const options = server._normalOpts(defenders.ps);
  const spec = buildBattleSpec({ ...options, version: current });
  const attackCount = speed => {
    const spawn = spec.spawns.find(s => s.enemyKey === 'enemy_1041_lazerd');
    const duel = createBattleFromSpec(buildBattleSpec({ ...spec, content: 'generic',
      players: [{ playerId: 'p', units: [{ chessId: 'chess_char_1_01_a', uid: 1, row: 10, col: 3 }] }],
      spawns: [{ ...spawn, time: 0, count: 1, pos: [10, 5], stats: { ...spawn.stats, atk: 5, aspd: speed } }],
    }), defenders.m.ds);
    duel.start();
    for (let i = 0; i < 150 && !duel.finished; i++) duel.step();
    return duel.enemies[0].stats.attacks;
  };
  assert.ok(attackCount(edited.spawns[0].stats.aspd) > attackCount(100), 'the edited ASPD increases attacks against a stationary defender');
  const localWave = waveFromLineup(attackers.m.wave, attackers.m._monsterLineup(), attackers.m.gd, 1);
  const local = new InvasionBattle({ ...options, routes: localWave.routes, spawns: localWave.spawns, data: attackers.m.ds });
  for (const battle of [server._normalBattle(defenders.ps), createBattleFromSpec(spec, defenders.m.ds), local]) {
    battle.start();
    const last = Math.max(...battle.opts.spawns.map(s => s.time));
    while (!battle.finished && battle.time < last + 1 / 30) battle.step();
    for (const [enemyKey, radius, bat] of [['enemy_1041_lazerd', 3.6, 2.15], ['enemy_1041_lazerd_2', 6, 3.5]]) {
      const enemy = battle.enemies.find(u => u.defId === enemyKey);
      assert.ok(enemy);
      assert.deepEqual([enemy.base.rangeRadius, enemy.weight, enemy.blockWeight, enemy.s.taunt], [radius, 4, 3, -2]);
      assert.deepEqual([enemy.def.epResistance, enemy.def.epDamageResistance], [35, 45]);
      assert.equal(enemy.s.interval, bat / 2);
      assert.equal(enemy.s.hpRegen, 30);
      enemy.hp -= 100;
      const injured = enemy.hp;
      for (let i = 0; i < 15; i++) battle.step();
      assert.ok(Math.abs(enemy.hp - injured - 15) < 0.001, `${enemyKey}: recovered ${enemy.hp - injured} in 15 ticks (dt ${battle.dt}, alive ${enemy.alive}, deployed ${enemy.deployed}, finished ${battle.finished})`);
    }
  }
  admin.save({ revision: admin.read().revision, section: 'monsters', id,
    changes: Object.fromEntries(Object.keys(changes).map(key => [key, null])) });
  assert.deepEqual(payload().spawns.map(s => s.stats), original.spawns.map(s => s.stats));
});
