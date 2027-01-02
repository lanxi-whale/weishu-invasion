// End-to-end 4v4 smoke test, including the player supplies, signed inter-camp
// wave, real defender AI, actual HP loss, settlement and deterministic replay.
// No synthetic combat triggers and no edits to the battle state after start.
import '../bridge/invasion-default.js';
import assert from 'node:assert/strict';
import { createDuel, duelSource, readDuel, removeDuel } from '../bridge/duel.js';
import { makeMatch as makeDefense } from '../game_ops/test/match/harness.js';
import { createBattleFromSpec } from '../game_ops/server/sim/spec.js';
import { compileInvasionData, compileInvasionDefenseData } from '../bridge/invasion-design.js';
import { getVersionData } from '../game/server/data.js';
import { getVersionData as defenseData } from '../game_ops/server/data.js';
import { makeMatch } from '../game/test/match/harness.js';

const V = 'act3autochess@V3_1_1';
const round = n => Math.round(n * 1000000) / 1000000;
const cards = [
  ['1195_sfyin',16,8], ['1199_sfjin',16,13], ['1197_sfshu',13,8],
  ['1007_slime',16,10], ['1021_bslime',13,11], ['1305_mhslim',13,12],
];
const ops = [['1_14',9,4],['3_27',11,4],['4_07',12,4]];

function observe(b) {
  const log = { spawns:[], damage:[], charges:[], deaths:[], transfers:[] };
  b.on('death',({unit:e,reason})=>{
    if (reason==='killed' && e.invasionBonds && !e.invasionBonds.offspring)
      log.deaths.push({uid:e.invasionBonds.sourceUid,atk:e.s.atk,time:round(b.time)});
  });
  b.on('invasionDesignEffect',({leader,target,value,uid,at})=>{
    if (leader==='vineRelay') log.transfers.push({from:uid,to:target,amount:value,time:round(at)});
  });
  b.on('enemySpawn',({enemy:e})=>{
    const meta=e.invasionBonds;
    if (!meta||meta.offspring) return;
    log.spawns.push({uid:meta.sourceUid, id:e.id, time:round(b.time), name:meta.trait.name, atk:e.s.atk,
      hp:e.s.maxHp, def:e.s.def,res:e.s.res,aspd:e.s.aspd,interval:round(e.s.interval), trained:meta.trained});
  },{ priority:-100 });
  b.on('invasionDamageSettled',({source:e,target,hpRemoved})=>{
    if (!e?.invasionBonds || e.invasionBonds.offspring || target?.kind!=='op') return;
    const meta=e.invasionBonds;
    log.damage.push({ time:round(b.time), uid:meta.sourceUid, id:e.id, target:target.id, actual:round(hpRemoved) });
    if (e.findBuff('invasion-v2:接力急袭')) log.charges.push({uid:meta.sourceUid,id:e.id, time:round(b.time),
      aspd:e.s.aspd, interval:round(e.s.interval), hpRemoved:round(hpRemoved) });
  }, {priority:-100});
  return log;
}
function run(learned=0, withVines=false) {
  const duel = createDuel({ ops:[0,1,2,3], monster:[0,1,2,3] });
  const red = makeMatch({mode:'coop',humans:4,seed:4,data:compileInvasionData(getVersionData(V))});
  const blue = makeDefense({mode:'coop',humans:4,seed:4,clientCombat:true,clients:false,headlessSliceMs:4,data:compileInvasionDefenseData(defenseData(V))});
  const rm=red.m,bm=blue.m;
  try {
    for(const h of [red,blue]) {
      h.m.version=V;
      h.m.opts.duel=duel;
      h.start().toPrep(1, { band:'band_copy' });
      for (const p of h.m.order) p.board.clear();
    }
    for (const h of [red,blue]) h.setStage('act3autochess_m01');
    // Empty first wave keeps the control and variant on the same match state.
    rm.startCombat();
    bm.startCombat();
    blue.runToPhase('SETTLE',1);
    red.runToPhase('SETTLE',1);
    red.toPrep(2);
    blue.toPrep(2);
    const attacker=rm.order[2],recipient=bm.order[1];
    // Seat 2 used to roll a combat-neutral fallback here. Pin a non-combat
    // strategy for the growth control, then repeat with the transfer enabled.
    attacker.bandId=withVines?'band_takecare':'band_price';
    const board=cards.map(([key,r,c])=>{
      const piece=attacker.newPiece('chess','chess_mon_enemy_'+key);
      if (key==='1305_mhslim' && learned) piece.invasionTraining={atk:learned};
      attacker.board.set(r+','+c,piece);
      return piece;
    });
    for (const defense of [recipient,bm.order[0]]) {
      for(const [key,r,c] of ops) defense.board.set(r+','+c,defense.newPiece('chess','chess_char_'+key+'_a',{dir:'RIGHT'}));
    }
    for (const ps of [...rm.order,...bm.order]) ps.recompute();
    const prepared=attacker.privateView?.()?.gates;
    rm.startCombat();
    bm.startCombat();
    const field=bm.fields.find(f=>f.players.includes(recipient.playerId));
    const {spec,battle}=field;
    const signature=readDuel(duel,'round-2-lineups').rules[attacker.seat];
    assert.equal(field.mode,'server');
    assert.deepEqual(spec.flags.invasionRound,{version:signature.invasionVersion,sourceId:duelSource(duel,2,attacker.seat),digest:signature.invasionDigest});
    assert.equal(spec.spawns.length,6);
    const meta=spec.spawns.map(s=>({key:s.enemyKey,uid:s.invasionBonds.sourceUid,gate:s.invasionBonds.gate,time:s.time,
      gifts:s.invasionBonds.plan.gifts, index:s.invasionBonds.plan.index, stats:s.stats, incoming:s.invasionBonds.plan.incoming}));
    assert.equal(Object.keys(prepared.cards).length,board.length);
    for(const entry of meta){
      const card=prepared.cards[entry.uid];
      for (const key of ['gate','index','stats','gifts','incoming']) {
        assert.deepEqual(entry[key],card[key],entry.key+' preview mismatch: '+key);
      }
    }
    const trace=observe(battle);
    const replay=createBattleFromSpec(JSON.parse(JSON.stringify(spec)),bm.ds);
    const replayTrace=observe(replay);
    while(!replay.finished)replay.step();
    assert.ok(blue.run(()=>bm.phase==='SETTLE'));
    assert.ok(red.run(()=>rm.phase==='SETTLE'));
    assert.equal(rm.errorCount+bm.errorCount+battle.errorCount+replay.errorCount,0);
    assert.deepEqual(trace,replayTrace);
    function checkSpawns(log,preview) {
      for(const row of preview.rows) {
        const bodies=log.spawns.filter(s=>s.uid===row.uid);
        assert.equal(bodies.length,row.count);
        for(let i=1;i<bodies.length;i++){
          const wallSeconds=(bodies[i].time-bodies[i-1].time)/bm.gd.combatTimeScale;
          assert.ok(Math.abs(wallSeconds-.2)<.000001);
        }
        const prev=preview.cards[row.uid].prev;
        if(prev != null){
          const preceding=log.spawns.filter(s=>s.uid===prev);
          assert.ok(preceding.at(-1).time<bodies[0].time);
        }
      }
    }
    checkSpawns(trace,prepared);
    const source=board[3].uid;
    const first=trace.spawns.find(e=>e.uid===source);
    const charged=trace.charges.find(e=>e.id===first.id);
    assert.ok(meta.find(e=>e.uid===source).incoming.some(a=>a.name==='炎×源石虫×频次'));
    assert.equal(first.aspd,100);
    assert.equal(first.interval,1.7);
    assert.equal(charged.aspd,112);
    assert.equal(charged.interval,round(1.7*100/112));
    assert.ok(charged.hpRemoved>0);
    // Verify the cadence in the damage log as well as the interval in the stat block.
    const slug=trace.spawns.find(e=>e.uid===board[4].uid);
    const hits=trace.charges.filter(e=>e.id===slug.id).slice(0,4);
    assert.equal(slug.aspd,105);
    assert.equal(hits.length,4);
    for (const [i,h] of hits.entries()){
      assert.equal(h.aspd,117);
      assert.equal(h.interval,round(1.7*100/117));
      assert.ok(h.hpRemoved>0);
      if (!i) continue;
      const delay=h.time-hits[i-1].time;
      assert.ok(delay>=h.interval-1e-5 && delay<=h.interval+1/30 && delay<slug.interval);
    }
    assert.deepEqual(board[0].invasionTraining,{def:34});
    assert.deepEqual(board[5].invasionTraining,{atk:learned+5});
    const next=rm._monsterLineup(attacker.seat).find(p=>p.uid===board[5].uid);
    assert.equal(next.training.atk,learned+5);
    const snapshot=()=>board.map(p=>({uid:p.uid,id:p.id,learned:{...p.invasionTraining}}));
    const results=snapshot();
    for(const p of board) assert.equal(trace.spawns.filter(e=>e.uid===p.uid).length,2);
    assert.deepEqual(results.map(r=>r.learned),[{def:34},{hp:5},{hp:5},{hp:5},{atk:5},{atk:learned+5}]);
    // Let the normal settlement timers advance the match. The pairing rotates to
    // defender 0. Nothing is purchased, re-equipped, edited or moved between waves.
    red.toPrep(3);
    blue.toPrep(3);
    const view3=attacker.privateView().gates;
    const control3=rm._monsterWavePayload(rm._monsterLineup(attacker.seat).map(p=>({...p,training:undefined})));
    const baseline=control3.spawns.find(s=>s.invasionBonds.sourceUid===board[5].uid).stats.atk;
    assert.equal(baseline,80);
    const carried=view3.cards[board[5].uid];
    assert.equal(carried.trained,learned+5);
    assert.equal(view3.cards[board[0].uid].trained,34);
    rm.startCombat();
    bm.startCombat();
    const f3=bm.fields.find(f=>f.players.includes(bm.order[0].playerId));
    assert.equal(f3.mode,'server');
    const signature3=readDuel(duel,'round-3-lineups').rules[attacker.seat];
    assert.deepEqual(f3.spec.flags.invasionRound,{version:signature3.invasionVersion,sourceId:duelSource(duel,3,attacker.seat),digest:signature3.invasionDigest});
    const plan3=f3.spec.spawns.find(s=>s.invasionBonds?.sourceUid===board[5].uid);
    assert.deepEqual(plan3.stats,carried.stats);
    assert.equal(plan3.invasionBonds.trained,learned+5);
    const log3=observe(f3.battle);
    const replay3=createBattleFromSpec(JSON.parse(JSON.stringify(f3.spec)),bm.ds);
    const copy3=observe(replay3);
    while(!replay3.finished)replay3.step();
    assert.ok(blue.run(()=>bm.phase==='SETTLE'));
    assert.ok(red.run(()=>rm.phase==='SETTLE'));
    assert.equal(rm.errorCount+bm.errorCount+f3.battle.errorCount+replay3.errorCount,0);
    assert.deepEqual(log3,copy3);
    checkSpawns(log3,view3);
    const unit=log3.spawns.find(s=>s.uid===board[5].uid);
    assert.equal(unit.atk,carried.stats.atk);
    assert.equal(unit.atk,round(baseline*(1+(learned+5)/100)));
    const firstHit=log3.damage.find(d=>d.uid===unit.uid);
    const inherited=withVines?log3.deaths.find(s=>s.uid===plan3.invasionBonds.plan.prev).atk*.2:0;
    if (withVines) assert.equal(inherited,log3.transfers.find(s=>s.to===firstHit.id).amount);
    assert.equal(firstHit.actual,round((unit.atk+inherited)*.63));
    for(const p of results){
      const bodies=log3.spawns.filter(s=>s.uid===p.uid);
      assert.equal(bodies.length,2);
      assert.ok(bodies.every(s=>s.trained===Object.values(p.learned)[0]));
    }
    assert.equal(log3.spawns.find(s=>s.uid===board[0].uid).def,34);
    assert.deepEqual(board[0].invasionTraining,{def:68});
    assert.equal(unit.trained,learned+5);
    assert.ok(log3.damage.some(d=>d.uid===unit.uid && d.actual>0));
    assert.equal(board[5].invasionTraining.atk,learned+10);
    assert.deepEqual(snapshot().map(r=>r.learned),[{def:68},{hp:10},{hp:10},{hp:10},{atk:10},{atk:learned+10}]);
    return { learned, preview:!!prepared, timeScale:bm.gd.combatTimeScale,rows:prepared.rows,meta, trace, results, round3:{rows:view3.rows,baseline,carried,trace:log3,results:snapshot()} };
  } finally {
    rm.dispose();bm.dispose();removeDuel(duel);
  }
}
const trials = [run(0),run(5)];
const [base,trained]=trials.map(t=>{
  const uid=t.results[5].uid;
  return {first:t.trace.damage.find(e=>e.uid===uid),unit:t.trace.spawns.find(e=>e.uid===uid)};
});
assert.equal(base.first.time,trained.first.time);
assert.equal(base.first.target,trained.first.target);
assert.equal(base.unit.atk,75);
assert.equal(trained.unit.atk,round(base.unit.atk*1.05));
assert.equal(base.first.actual,47.25);
assert.equal(trained.first.actual,round(base.first.actual*1.05));
const vines=run(0,true),uid=vines.results[5].uid;
const donor=vines.meta.find(s=>s.uid===uid).incoming.find(g=>g.leader && g.name==='接枝再战');
assert.ok(donor);
const transfer=vines.trace.deaths.find(s=>s.uid===donor.uid).atk*.2;
const empowered=vines.trace.damage.find(d=>d.uid===uid);
assert.equal(empowered.actual,round((base.unit.atk+transfer)*.63));
assert.ok(empowered.actual>base.first.actual);
process.stdout.write(JSON.stringify(trials));
