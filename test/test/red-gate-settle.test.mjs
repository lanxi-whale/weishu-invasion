import '../bridge/invasion-default.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDuel, duelSource, readDuel, removeDuel } from '../bridge/duel.js';
import { makeMatch as makeDefense } from '../game_ops/test/match/harness.js';
import { createBattleFromSpec } from '../game_ops/server/sim/spec.js';
import { compileInvasionData } from '../bridge/invasion-design.js';
import { SoloOpponent } from '../bridge/soloOpponent.js';
import { getVersionData } from '../game/server/data.js';
import { getVersionData as defenseData } from '../game_ops/server/data.js';
import { makeMatch } from '../game/test/match/harness.js';

test('a solo boar learns attack from its run-up; both bodies share one permanent award', (t) => {
  const version = 'act3autochess@V3_1_1';
  const boarId = 'chess_mon_enemy_1309_mhboar_2';
  const h = makeMatch({ mode: 'solo', modeId: 'mode_single_6', seed: 7, data: compileInvasionData(getVersionData(version)) });
  const { m } = h;
  t.after(() => m.dispose());
  m.version = version;
  h.start().toPrep(1, { band: 'band_copy' });
  h.setStage('act3autochess_m02');
  const [owner] = m.alivePlayers();
  // Make the 5-tier card available without waiting on the shop's random offers.
  assert.ok(m.pool.has(boarId));
  owner.shop.level = 5;
  owner.shop.slots[0] = { kind: 'chess', id: boarId, basePrice: 5 };
  owner.funds = 20;
  assert.deepEqual(m.handle(owner.playerId, { t: 'g.buy', slot: 0 }), { ok: true });
  const boar = owner.allChess().find(piece => piece.id === boarId);
  assert.ok(boar);
  owner.board.clear();
  assert.deepEqual(m.handle(owner.playerId, { t: 'g.move', uid: boar.uid, to: { area: 'board', row: 13, col: 8 }, dir: 'RIGHT' }), { ok: true });

  m._soloOpponent = new SoloOpponent(m, 'ops');
  const defense = m._soloOpponent.prepare(1);
  const defender = defense.order[0];
  // The lower route starts at (9,10). Give the boar at least two tiles of run-up and a live blocker.
  defender.board.clear();
  defender.board.set('9,5', defender.newPiece('chess', 'chess_char_1_02_b', { dir: 'RIGHT' }));
  defender.recompute();
  m.startCombat();
  const { battle } = m.fields[0];
  assert.equal(m.phase, 'COMBAT');
  assert.equal(boar.invasionGrowth, undefined);
  assert.ok(m._invasionGrowthWave.eligible.has(JSON.stringify([owner.playerId, boar.uid])));
  const bodies = [];
  battle.on('enemySpawn', ({ enemy }) => {
    if (enemy.invasionBonds?.sourceUid === boar.uid) bodies.push(enemy);
  });
  assert.ok(h.run(() => m.phase === 'SETTLE'));
  assert.equal(m.errorCount + defense.errorCount + battle.errorCount, 0);
  assert.equal(bodies.length, 2);
  assert.deepEqual(boar.invasionTraining, { atk: 3 });
  const [next] = m._monsterLineup(owner.seat);
  assert.deepEqual(next.training, { atk: 3 });
});


test('4v4 locks a signed lane and pays actual defense evidence to its monster seat', (t) => {
  const version = 'act3autochess@V3_1_1';
  const boarId = 'chess_mon_enemy_1309_mhboar_2';
  const duel = createDuel({ ops: [0, 1, 2, 3], monster: [0, 1, 2, 3] });
  const red = makeMatch({ mode: 'coop', humans: 4, seed: 4,
    data: compileInvasionData(getVersionData(version)) });
  const blue = makeDefense({ mode: 'coop', humans: 4, seed: 4, clientCombat: true, clients: false,
    data: defenseData(version) });
  t.after(() => { red.m.dispose(); blue.m.dispose(); removeDuel(duel); });
  const rm = red.m, bm = blue.m;
  rm.version = bm.version = version;
  rm.opts.duel = bm.opts.duel = duel;
  rm.round = bm.round = 2;
  rm.phase = bm.phase = 'PREP';
  red.setStage('act3autochess_m02');
  blue.setStage('act3autochess_m02');
  for (const m of [rm, bm]) m.wave = { timeLimit: 45, routes: [], spawns: [] };
  const attacker = rm.order[2], recipient = bm.order[1];
  const boar = attacker.newPiece('chess', boarId);
  attacker.board.set('13,8', boar);
  const op = recipient.newPiece('chess', 'chess_char_1_02_b', { dir: 'RIGHT' });
  recipient.board.set('9,5', op);
  for (const ps of [...rm.order, ...bm.order]) ps.recompute();
  rm.startCombat();
  bm.startCombat();
  assert.equal(bm.phase, 'COMBAT');
  assert.equal(bm.fields.find(f => f.players.includes(recipient.playerId)).mode, 'server');
  const laneId = duelSource(duel, 2, attacker.seat);
  const expectedWave = readDuel(duel, 'round-2-lineups');
  const signature = expectedWave.rules[attacker.seat];
  const recipientField = bm.fields.find(f => f.players.includes(recipient.playerId));
  const { spec } = recipientField;
  assert.deepEqual(spec.flags.invasionRound, { version: signature.invasionVersion, sourceId: laneId, digest: signature.invasionDigest });
  assert.equal(spec.spawns[0].invasionBonds.sourceUid, boar.uid);
  assert.equal(spec.spawns[0].invasionBonds.trained, 0);
  const replay = createBattleFromSpec(JSON.parse(JSON.stringify(spec)), bm.ds);
  while (!replay.finished) replay.step();
  assert.deepEqual(replay.fieldMeta().invasionRound, spec.flags.invasionRound);
  assert.deepEqual([...replay.invasionGrowthCredits.values()], [{ seat: attacker.playerId, uid: boar.uid,
    traitId: spec.spawns[0].invasionBonds.trait.id }]);
  assert.ok(blue.run(() => bm.phase === 'SETTLE'));
  assert.ok(red.run(() => rm.phase === 'SETTLE'));
  assert.deepEqual(boar.invasionTraining, { atk: 3 });
  assert.equal(rm.order[0].allChess().some(piece => piece.invasionTraining), false);
});


test('a fielded card and two reserve copies merge by best stat only, selling and reacquiring resets growth', t=>{
  const version='act3autochess@V3_1_1', id='chess_mon_enemy_1309_mhboar_2';
  const h=makeMatch({mode:'solo',modeId:'mode_single_6',seed:7,data:compileInvasionData(getVersionData(version))});
  const {m}=h;
  t.after(()=>m.dispose());
  m.version=version;
  h.start().toPrep(1,{band:'band_copy'});
  const [owner]=m.alivePlayers();
  const [a,b]=[6,13].map(atk=>owner.acquireChess(id,{invasionTraining:{atk}}));
  assert.ok(a && b);
  assert.deepEqual(m.handle(owner.playerId,{t:'g.move',uid:a.uid,to:{area:'board',row:13,col:8},dir:'RIGHT'}),{ok:true});
  const promoted=owner.acquireChess(id,{invasionTraining:{atk:3}});
  assert.equal(promoted.id,owner.gd.goldenIdOf(id));
  assert.deepEqual(promoted.invasionTraining,{atk:13});
  assert.equal(owner.board.get('13,8'),promoted);
  assert.deepEqual(m.handle(owner.playerId,{t:'g.sell',uid:promoted.uid}),{ok:true});
  assert.equal(owner.find(promoted.uid)?.piece,undefined);
  const fresh=owner.acquireChess(id);
  assert.equal(fresh.invasionTraining,undefined);
  assert.equal(m.errorCount,0);
});
