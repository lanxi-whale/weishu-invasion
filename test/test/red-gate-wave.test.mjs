import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../bridge/invasion-default.js';
import { compileInvasionData, compileInvasionDefenseData, invasionDesign } from '../bridge/invasion-design.js';
import { getVersionData } from '../game/server/data.js';
import { getVersionData as opsData } from '../game_ops/server/data.js';
import { GameData } from '../game/server/match/gamedata.js';
import { GameData as AllianceData } from '../game_ops/server/match/gamedata.js';
import { MatchCombat } from '../game/server/match/match/combat.js';
import { applyOpsWave } from '../game_ops/server/match/waves.js';
import { validInvasionWave } from '../bridge/duel.js';
import { applyInvasionOrders } from '../game/server/match/invasionWave.js';
import { lockInvasionGrowthWave, creditInvasionGrowth } from '../game/server/match/invasionGrowth.js';
import { planRedGates, gateTimeline } from '../game/server/match/gateFormation.js';

const version = 'act3autochess@V3_1_1', mode = 'mode_multi_normal';
const gd = new GameData(compileInvasionData(getVersionData(version)), mode);
const alliance = new AllianceData(compileInvasionDefenseData(opsData(version)), mode);
const match = () => Object.assign(Object.create(MatchCombat.prototype), { gd, round: 1, players: new Map(), disabledBonds: [] });
const lineup = (key, uid, c, r=16, sourcePlayerId='one') => ({ uid, chessId:'chess_mon_enemy_'+key, sourcePlayerId, r, c });
const unit = (s, id, player = 'one') => s.find(x => x.invasionBonds.sourceUid === id && x.sourcePlayerId === player);
const yan = () => [lineup('1195_sfyin',1,7),lineup('1199_sfjin',2,8),lineup('1197_sfshu',3,10)];
const freeze = v => { if (v && typeof v === 'object' && !Object.isFrozen(v)) { Object.freeze(v); Object.values(v).forEach(freeze); } return v; };

test('both timelines interleave all copies, but a split command can never make a card its own relay', () => {
  const m = match(), roster = yan().concat(lineup('1234_dsubrl',4,7,13));
  const raw = m._baseMonsterSpawns(roster);
  const a = unit(raw,1), b = unit(raw,2), c = unit(raw,3);
  a.time = .3; a.count = 1; b.time = .55; c.time = .8;
  raw.push({...a, count: 2, time: .55});
  const wave = planRedGates(freeze(raw));
  const timeline = gateTimeline(wave);
  assert.deepEqual(timeline.slice(0,5).map(c => [c.gate,c.uid,c.ms]), [['lower',4,300],['upper',1,300],['lower',4,550],['upper',2,550],['upper',1,550]]);
  assert.equal(timeline.length, raw.reduce((sum,s) => sum+s.count,0));
  assert.equal(timeline.filter(c => c.uid===1 && c.first).length, 1);
  assert.deepEqual(timeline.filter(c=>c.uid===1).map(c=>c.copy), [1,2,3]);
  assert.ok(timeline.filter(c=>c.ms===300).every(c=>c.sync));
  assert.deepEqual(wave.filter(s=>s.uid===1).map(s=>s.invasionBonds.plan.next), [2,2]);
  assert.ok(Math.abs(unit(wave,3).stats.def - c.stats.def - (b.stats.def * 0.10 + b.stats.res + 36)) < 1e-8);
  assert.equal(unit(wave,1).stats.res, a.stats.res + 4);
  assert.equal(unit(wave,2).stats.atk, b.stats.atk + a.stats.res);
  assert.deepEqual(planRedGates(wave), wave);
});

test('one player cannot grant another benefits despite an identical uid, time, or gate', () => {
  const m = match();
  const raw = m._baseMonsterSpawns(yan().concat(lineup('1197_sfshu',2,8,16,'two')));
  const actual = applyInvasionOrders(m,raw);
  const solo = unit(actual,2,'two');
  assert.deepEqual(solo.invasionBonds.plan.incoming, []);
  assert.deepEqual(solo.invasionBonds.plan.outgoing, []);
  assert.equal(solo.invasionBonds.plan.rate, 3);
  assert.equal(unit(actual,1).invasionBonds.plan.rate, 34);
});

test('direct permanent stats reach both clients once and are independent of temporary gifts', () => {
  const m = match(), line = yan();
  line[0].training = { def: 68 };
  const sp = m._baseMonsterSpawns(line);
  const preview = applyInvasionOrders(m,sp);
  const wave = m._monsterWavePayload(line);
  assert.equal(unit(preview,1).stats.def, 68);
  assert.ok(validInvasionWave(wave.spawns, wave));
  const defense = applyOpsWave({ routes: [] }, JSON.parse(JSON.stringify(wave)), alliance);
  for (const s of defense.spawns) {
    const p = unit(preview,s.invasionBonds.sourceUid);
    assert.deepEqual(s.invasionBonds, p.invasionBonds);
    assert.deepEqual(s.stats, p.stats);
  }
  assert.equal(wave.spawns[0].time, 1.2 * gd.combatTimeScale);
  assert.equal(unit(preview,2).stats.atk, unit(sp,2).stats.atk + 26.8);
});

test('training is derived from the locked card, not credit input, and is awarded only once per wave', () => {
  const m=match(), piece = { kind: 'chess', uid:1, id:yan()[0].chessId };
  m.players.set('one', { gd, alive:true, find:()=>({piece}), dirty(){} });
  const w=m._monsterWavePayload(yan());
  const proof={seat:'one',uid:1,traitId:invasionDesign.traits.enemy_1195_sfyin.id,amount:9999};
  lockInvasionGrowthWave(m,w.spawns);
  m.phase='PREP';creditInvasionGrowth(m,[proof]);
  m.phase='COMBAT';creditInvasionGrowth(m,[{...proof,uid:2},{...proof,traitId:'wrong'}]);
  assert.equal(piece.invasionTraining,undefined);
  creditInvasionGrowth(m,[proof,proof]);
  m.phase='UNITE';creditInvasionGrowth(m,[proof]);
  assert.deepEqual(piece.invasionTraining,{def:34});
  assert.deepEqual(piece.lastTraining,{round:1,value:34});
  assert.equal(piece.invasionGrowth,undefined);
  piece.invasionTraining.def=206;
  m.round++;lockInvasionGrowthWave(m,w.spawns);
  creditInvasionGrowth(m,[proof]);
  assert.deepEqual(piece.invasionTraining,{def:210});
  assert.deepEqual(piece.lastTraining,{round:2,value:4});
});

test('an active primary to minor relay through an active addon creates a specific third effect', () => {
  const line = [lineup('1195_sfyin',1,7),lineup('1199_sfjin',2,9),lineup('1197_sfshu',3,8,13),
    lineup('1007_slime',4,8),lineup('1021_bslime',5,9,13),lineup('1305_mhslim',6,10)];
  const m=match();
  const raw=m._baseMonsterSpawns(line);
  unit(raw,4).time=.4; unit(raw,2).time=.5;
  const planned=planRedGates(raw);
  assert.ok(unit(planned,4).invasionBonds.plan.incoming.some(e=>e.name.includes('炎') && e.name.includes('源石虫') && e.name.includes('频次')));
  assert.ok(unit(planned,4).invasionBonds.plan.gifts.charge);
});
