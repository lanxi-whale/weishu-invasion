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
import { allianceSpawnSchedule } from '../game/server/match/monsterWave.js';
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

test('a unit occupies one slot even when a commander targets only some of its creatures', () => {
  const m = match(), roster = yan().concat(lineup('1234_dsubrl',4,7,13));
  const raw = m._baseMonsterSpawns(roster);
  const a = unit(raw,1), b = unit(raw,2), c = unit(raw,3);
  a.time = .3; a.count = 1; b.time = .55; c.time = .8;
  raw.push({...a, count: 2, time: .55});
  const wave = planRedGates(freeze(raw));
  const timeline = gateTimeline(wave);
  assert.deepEqual(timeline.map(r=>[r.gate,r.uid,r.rank,r.count,r.ms]),[
    ['lower',4,1,2,300],['upper',1,1,3,300],['upper',2,2,2,900],['upper',3,3,2,1300],
  ]);
  assert.deepEqual(wave.filter(s=>s.uid===1).map(s=>s.time),[.3,.5]);
  assert.ok(wave.every(s=>s.interval===.2));
  assert.equal(unit(wave,2).invasionBonds.plan.prev,1);
  assert.equal(unit(wave,1).invasionBonds.plan.mirror,4);
  assert.equal(unit(wave,2).invasionBonds.plan.mirror,undefined);
  assert.ok(timeline.filter(c=>c.ms===300).every(c=>c.sync));
  assert.deepEqual(wave.filter(s=>s.uid===1).map(s=>s.invasionBonds.plan.next), [2,2]);
  assert.ok(Math.abs(unit(wave,3).stats.def - c.stats.def - (b.stats.def * 0.10 + b.stats.res + 36)) < 1e-8);
  assert.equal(unit(wave,1).stats.res, a.stats.res + 4);
  assert.equal(unit(wave,2).stats.atk, b.stats.atk + a.stats.res);
  assert.deepEqual(planRedGates(wave), wave);
});

test('200 ms inside a unit on BOTH clocks, even when the same species leads both lanes',()=>{
  const m=match();
  const raw=m._baseMonsterSpawns([lineup('1007_slime',1,8),lineup('1007_slime',2,9),lineup('1007_slime',3,8,13)]);
  for(const s of raw){s.time=2;s.count=s.uid===1?4:2;}
  m.players.set('one',{bandId:'band_jesica'});
  const planned=applyInvasionOrders(m,freeze(raw));
  const rows=gateTimeline(planned);
  assert.equal(rows.length,3);
  assert.deepEqual(rows.filter(r=>r.gate==='upper').map(r=>[r.uid,r.count,r.ms,r.sync]),[[1,4,2000,true],[2,2,2800,false]]);
  assert.equal(unit(planned,1).invasionBonds.plan.next,2);
  assert.equal(unit(planned,2).invasionBonds.plan.prev,1);
  assert.equal(unit(planned,3).invasionBonds.plan.mirror,1);
  assert.equal(unit(planned,1).invasionBonds.plan.gifts.run,undefined);
  assert.equal(unit(planned,2).invasionBonds.plan.gifts.run,14);
  // Salt now marks the first melee UNIT on each lane. No commander fragment
  // may occupy another number or restrict the effect to just two bodies.
  assert.equal(planned.length,3);
  assert.deepEqual(planned.filter(s=>s.invasionBonds.plan.leader?.kind==='saltErosion')
    .map(s=>[s.uid,s.count]).sort(),[[1,4],[3,2]]);
  for(const scale of [1,2,3]){
    const sent=allianceSpawnSchedule(planned,scale);
    for(const uid of [1,2,3]){
      const times=sent.filter(s=>s.uid===uid).flatMap(s=>Array.from({length:s.count},(_,i)=>Math.round((s.time+i*s.interval)*1000/scale)));
      assert.deepEqual(times,times.map((_,i)=>times[0]+200*i));
    }
    assert.ok(unit(sent,2).time>unit(sent,1).time+.6*scale);
    assert.equal(unit(sent,1).time,unit(sent,3).time);
  }
});

test('batch advance moves the whole selected unit directly behind its partner without splitting it',()=>{
  const m=match(),raw=m._baseMonsterSpawns(yan());
  unit(raw,1).time=1;unit(raw,2).time=1.3;unit(raw,3).time=4;
  unit(raw,3).count=5;
  m.players.set('one',{m,bandId:'band_jenga',invasionOrder:{round:1,kind:'batchAdvance',target:{uid:1,otherUid:3}}});
  const wave=applyInvasionOrders(m,freeze(raw));
  assert.deepEqual(gateTimeline(wave).map(r=>[r.uid,r.count,r.ms]),[[1,2,1000],[3,5,1400],[2,2,2400]]);
  assert.equal(unit(wave,1).invasionBonds.plan.next,3);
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
