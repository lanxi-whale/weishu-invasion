import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const directory = mkdtempSync(join(tmpdir(), 'sp-invasion-bonds-'));
const overrideFile = join(directory, 'balance.json');
process.env.SP_BALANCE_OVERRIDE = overrideFile;
after(() => rmSync(directory, { recursive: true, force: true }));

const version = 'act3autochess@V3_1';
const modeId = 'mode_multi_normal';
const { getVersionData } = await import('../game/server/data.js');
const { GameData } = await import('../game/server/match/gamedata.js');
const { MatchCombat } = await import('../game/server/match/match/combat.js');
const { sizeMonsterLineup } = await import('../game/server/match/monsterUnits.js');
const { scaleInvasionRound } = await import('../game/server/match/monsterBonuses.js');
const { GameData: DefenderData } = await import('../game_ops/server/match/gamedata.js');
const { getVersionData: defenderRecords } = await import('../game_ops/server/data.js');
const { applyOpsWave } = await import('../game_ops/server/match/waves.js');
const invasion = getVersionData(version);
const defenders = defenderRecords(version);
const defender = new DefenderData(defenders, modeId);
const drone = 'mon_main_drone';
const slug = 'mon_main_slug';
const special = 'mon_minor_special';

function configure(invasionBonds) {
  writeFileSync(overrideFile + '.tmp', JSON.stringify({ overrides: { operators: {}, monsters: {}, allianceBonds: {}, invasionBonds } }));
  renameSync(overrideFile + '.tmp', overrideFile);
}

function match() {
  return Object.assign(Object.create(MatchCombat.prototype), {
    gd: new GameData(invasion, modeId), round: 5, players: new Map(), opts: { duel: true },
    _startDuelCombat() {},
  });
}

function member(gd, bond, predicate = () => true) {
  const chessId = gd.visibleChess.find(id => gd.chess(id).bonds.includes(bond) && predicate(gd.chess(id)));
  assert.ok(chessId, bond);
  return { chessId, sourcePlayerId: 'invader', r: 16, c: 7 };
}

test('every playable invasion bond can activate from one distinct species after editing its first threshold', async () => {
  configure({});
  const original = match().gd;
  assert.equal(original.bondIds.length, 32);
  configure(Object.fromEntries(original.bondIds.map(id => [id, { threshold1: 1 }])));
  const gd = match().gd;
  for (const id of gd.bondIds) {
    const card = member(gd, id);
    assert.equal(sizeMonsterLineup([card], gd)[0].invasionBonds.tiers[id], 1, id);
    assert.equal(gd.bond(id).thresholds[0], 1, id);
  }
  const { invasionBondBalanceCatalog } = await import('../bridge/balance-invasion-bonds.js');
  const catalog = invasionBondBalanceCatalog();
  assert.deepEqual(new Set(catalog.map(e => e.id)), new Set(original.bondIds));
  for (const { id, fields } of catalog) {
    assert.equal(fields.find(f => f.key === 'threshold1').value, original.bond(id).thresholds[0]);
    assert.ok(fields.some(f => !f.key.startsWith('threshold')), id);
    assert.equal(new Set(fields.map(f => f.key)).size, fields.length, id);
  }
});

test('adjusted reinforcements, special payouts and post-round stats reach the monster formation', () => {
  configure({
    [slug]: { threshold1: 1, extraPerUnit1: 5 },
    [special]: { threshold1: 1, statMultiplier1: 1.7, coins3: 9 },
  });
  const { gd } = match();
  const [reinforced] = sizeMonsterLineup([member(gd, slug, rec => rec.tier < 6)], gd);
  assert.equal(reinforced.count, 7);
  const [reward] = sizeMonsterLineup([member(gd, special, rec => rec.tier === 3)], gd);
  assert.equal(reward.invasionBonds.specialCoins, 9);
  assert.equal(scaleInvasionRound({ atk: 100 }, 5, reward.invasionBonds, { atk: 2 }).atk, 340);
});

test('a malformed external numeric edit falls back to the native reinforcement count', () => {
  configure({ [slug]: { threshold1: 1, extraPerUnit1: 99999 } });
  const { gd } = match();
  const [unit] = sizeMonsterLineup([member(gd, slug, rec => rec.tier < 6)], gd);
  assert.equal(unit.count, 5);
});

test('native offspring and the next joint field keep the edited cohort effects in their original snapshot', async () => {
  const yan = 'mon_main_yan';
  configure({ [yan]: { threshold1: 1, artifactLimit1: 4, movePct1: 73 } });
  const attacker = match();
  const formation = [{ ...member(attacker.gd, yan), chessId: 'chess_mon_enemy_1203_sfhu' }];
  const wave = applyOpsWave({ routes: [] }, attacker._monsterWavePayload(formation), defender);
  const { buildBattleSpec, createBattleFromSpec } = await import('../game_ops/server/sim/spec.js');
  const { planUnite } = await import('../game_ops/server/match/unite.js');
  const { MatchUnite } = await import('../game_ops/server/match/match/unitePhase.js');
  const input = playerId => ({ playerId, units: [], bonds: {} });
  const opts = { log: {}, seed: 5, round: 5, kind: 'normal', modeId, stageId: 'act3autochess_m04',
    flags: { duelGateLeaks: true }, players: [input('defender')], routes: wave.routes, timeLimit: 60,
    spawns: wave.spawns.map(s => ({ ...s, count: 2, time: 0, interval: 0 })),
  };
  const lane = createBattleFromSpec(buildBattleSpec(opts), defenders);
  while (lane.enemies.length < 2 && !lane.finished) lane.step();
  const [first, survivor] = lane.enemies;
  configure({ [yan]: { threshold1: 1, artifactLimit1: 1, movePct1: 10 } });
  lane.kill(first);
  const artifacts = lane.aliveEnemies().filter(e => e.defId === 'enemy_1204_msfhu');
  assert.equal(artifacts.length, 4);
  for (const artifact of artifacts) {
    assert.equal(artifact.findBuff('invasionBond:yanArtifact')?.mods.moveMul, 1.73);
    lane.kill(artifact);
  }
  lane.leak(survivor);
  lane.step();
  const player = { playerId: 'defender', seat: 0, board: new Map(), bounties: [], bonds: {} };
  const helper = { ...player, playerId: 'helper', seat: 1, battleInput: () => input('helper') };
  const lastResults = new Map([['defender', lane.result().perPlayer.defender], ['helper', { perfect: true, leaked: [] }]]);
  const host = { gd: defender, opts: { duel: true }, round: 5, seed: 5, stageId: opts.stageId, modeId, lastResults,
    alivePlayers: () => [player, helper], dispatch() {}, _sanitizeSpawns: spawns => spawns };
  const jointOpts = MatchUnite.prototype._uniteOpts.call(host, planUnite(host, lastResults), 60);
  const joint = createBattleFromSpec(buildBattleSpec(jointOpts), defenders);
  while (!joint.finished && !joint.enemies.length) joint.step();
  const [reentered] = joint.enemies;
  assert.equal(reentered.invasionBonds.values[yan].movePct, 73);
  joint.kill(reentered);
  assert.equal(joint.aliveEnemies().filter(e => e.findBuff('invasionBond:yanArtifact')).length, 0);
  assert.equal(lane.errorCount + joint.errorCount, 0);
});

test('full first-control resistance protects only the first eligible application in a defending fight', async () => {
  const specialControl = 'mon_sub_special';
  configure({ [specialControl]: { threshold1: 1, reductionPct1: 100 } });
  const attacker = match();
  const captured = attacker._monsterWavePayload([member(attacker.gd, specialControl)]);
  const { routes, spawns } = applyOpsWave({ routes: [] }, captured, defender);
  const { buildBattleSpec, createBattleFromSpec } = await import('../game_ops/server/sim/spec.js');
  const battle = createBattleFromSpec(buildBattleSpec({
    seed: 7, round: 5, kind: 'normal', modeId, fieldId: 'lane', stageId: 'act3autochess_m04',
    timeLimit: 60, players: [{ playerId: 'defender', units: [], bonds: {} }], routes,
    spawns: spawns.map(s => ({ ...s, count: 1, time: 0 })),
  }), defenders);
  battle.step();
  const target = battle.enemies[0];
  assert.equal(battle.applyStatus(target, 'stun', { duration: 4, force: true }), false);
  assert.equal(battle.applyStatus(target, 'stun', { duration: 4, force: true }), true);
  assert.equal(target.findBuff('stun').duration, 4);
});

test('a running prep refreshes the displayed thresholds and power, then restores the imported defaults', async t => {
  configure({});
  const { makeMatch, give, legalTileFor } = await import('../game/test/match/harness.js');
  const { createDataStore } = await import('../game/public/js/data.js');
  const h = makeMatch({ mode: 'solo', data: invasion, modeId: 'mode_single_6', instant: false });
  t.after(() => h.m.dispose());
  h.autoHumans().start().runToPhase('PREP', 1);
  const attacker = h.m;
  const player = attacker.order[0];
  player.autoplay = false;
  player.board.clear();
  player.hand.fill(null);
  player.temp.fill(null);
  const card = member(attacker.gd, drone);
  give(attacker, player, card.chessId, 'board', legalTileFor(attacker, player, card.chessId));
  assert.equal(player.bonds[drone].tier, 0);
  const store = createDataStore({ fetch: async () => ({ ok: true, json: async () => invasion.bonds }) });
  await store.loadAll('bonds');
  const original = store.lookup('bonds', drone);
  const syncView = () => {
    const pub = attacker.publicView();
    store.setInvasionBondView(pub.invasionBondView, pub.invasionBondRevision);
  };
  for (const [rules, expectedTier, percent] of [
    [{ [drone]: { threshold1: 1, shieldPct1: 49 } }, 1, 49],
    [{ [drone]: { threshold1: 1, shieldPct1: 31 } }, 1, 31],
    [{}, 0, 0],
  ]) {
    configure(rules);
    syncView(); // A player action can broadcast the public view between an edit and the next prep refresh.
    h.sched.advance(501);
    assert.equal(attacker.phase, 'PREP');
    assert.equal(player.bonds[drone].tier, expectedTier);
    syncView();
    const displayed = store.lookup('bonds', drone);
    assert.equal(displayed.thresholds[0], expectedTier ? 1 : 4);
    if (expectedTier) assert.ok(displayed.desc.includes(percent + '%'));
    else assert.equal(displayed.desc, original.desc);
  }
});

test('the defending battle and both copies of the browser simulator use the captured drone shield', async () => {
  configure({ [drone]: { threshold1: 1, shieldPct1: 48 } });
  const attacker = match();
  const formation = [member(attacker.gd, drone)];
  const payload = () => attacker._monsterWavePayload(formation);
  const makeSpec = (build, raw) => {
    const { routes, spawns } = applyOpsWave({ routes: [] }, JSON.parse(JSON.stringify(raw)), defender);
    return build({ seed: 3, round: 5, kind: 'normal', modeId, fieldId: 'lane',
      stageId: 'act3autochess_m04', timeLimit: 60, routes, players: [{ playerId: 'defender', units: [], bonds: {} }],
      spawns: spawns.map(s => ({ ...s, count: 1, time: 0 })),
    });
  };
  attacker.startCombat();
  const captured = payload();
  configure({ [drone]: { threshold1: 1, shieldPct1: 13 } });
  const afterEdit = payload();
  attacker.round++;
  const nextRound = payload();
  for (const module of ['../game/server/sim/spec.js', '../game_ops/server/sim/spec.js']) {
    const { buildBattleSpec, createBattleFromSpec } = await import(module);
    for (const [wave, percent] of [[captured, 48], [afterEdit, 48], [nextRound, 13]]) {
      const spec = makeSpec(buildBattleSpec, wave);
      const battle = createBattleFromSpec(JSON.parse(JSON.stringify(spec)), defenders);
      battle.step();
      const [enemy] = battle.enemies;
      assert.ok(enemy, 'defending field spawns the invading drone');
      assert.equal(enemy.findBuff('invasionBond:droneShield')?.shield, enemy.s.maxHp * (percent / 100));
      assert.equal(battle.errorCount, 0);
    }
  }
});
