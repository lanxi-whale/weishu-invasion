// Exercise real 4v4 drafts, preparation, inter-camp scheduling, combat,
// settlement and a second battle reconstructed solely from the wire spec.
import '../bridge/invasion-default.js';
import assert from 'node:assert/strict';
import { createDuel, duelSource, readDuel, removeDuel, duelPairings } from '../bridge/duel.js';
import { makeMatch as makeDefense } from '../game_ops/test/match/harness.js';
import { createBattleFromSpec } from '../game_ops/server/sim/spec.js';
import { compileInvasionData, compileInvasionDefenseData } from '../bridge/invasion-design.js';
import { getVersionData } from '../game/server/data.js';
import { getVersionData as defenseData } from '../game_ops/server/data.js';
import { makeMatch } from '../game/test/match/harness.js';
import { applyInvasionOrders } from '../game/server/match/invasionWave.js';

const V = 'act3autochess@V3_1_1';
const N = 4; // even shop round, after the unlock for 潜流脱身 and 破城军饷
const slug='1007_slime',dog='1000_gopro_2', ranged='1407_hummbd', split='1195_sfyin', tough='1197_sfshu';
const id = key => 'chess_mon_enemy_'+key;
const requests = [
  ['amiya','sarkazb','emperor','qalaisa'],
  ['ioleta','survive','price','transfer'],
  ['dance','copy','jenga','evolve'],
  ['jesica','takecare','shield','smith'],
  ['invasion_pompeii','jenga','emperor','shield'],
];
const round = x => Math.round(x*1e6)/1e6;
const formations = {
  ioleta:[[ranged,slug],[ranged,slug]], survive:[[ranged,slug],[tough]],
  copy:[[split,slug],[split,tough]], jenga:[[slug,slug,slug],[dog]],
  takecare:[[slug,slug,tough],[slug,tough]], price:[[slug],[]],
  transfer:[[dog,slug],[slug]], smith:[[dog,dog],[dog,dog]],
  invasion_pompeii:[[slug,tough],[slug,tough]], shield:[[slug,slug],[dog]],
  emperor:[[tough,slug],[tough,slug]],
};

function prepare(p) {
  const strategy=p.gd.band(p.bandId).invasionStrategy;
  const key=p.bandId.slice(5);
  const deployed=[];
  p.funds=7;
  const note={};
  if (key==='evolve') {
    let gold;
    for(const hp of [3,5,0]) gold=p.acquireChess(id(slug),{invasionTraining:{hp}});
    assert.ok(p.gd.isGolden(gold.id));
    assert.equal(gold.invasionTraining.hp,11);
    note.merged=gold.invasionTraining.hp;
    assert.ok(p.m.handle(p.playerId,{t:'g.move',uid:gold.uid,to:{area:'board',row:16,col:8},dir:'RIGHT'}).ok);
  } else {
    for (const [gate,list] of (formations[key] || [[tough,slug],[tough,slug]]).entries()) {
      for (const [i,k] of list.entries()) {
        const unit=p.newPiece('chess',id(k));
        p.board.set([16-3*gate,8+i].join(','),unit);
        deployed.push(unit.uid);
      }
    }
  }
  p.recompute();
  if (key==='price') {
    assert.ok(p.m.handle(p.playerId,{t:'g.refresh'}).ok);
    note.duplicate=p.shop.slots[0].id;
    assert.equal(note.duplicate,id(slug));
    assert.equal(p.funds,7);
  }
  if (strategy.active) {
    const c=p.privateView().invasionCommand;
    const target=key==='amiya'?{gate:'upper'}:key==='jenga'?{uid:deployed[0],otherUid:deployed[2]}:{uid:deployed[0]};
    assert.equal(c.reason,null,strategy.title);
    assert.ok(p.m.handle(p.playerId,{t:'g.command',effectId:c.effectId,target}).ok);
    assert.equal(p.funds,7-strategy.cost);
    assert.equal(p.privateView().invasionCommand.reason,'used');
    note.spent=strategy.cost;
  }
  const preview=p.privateView().gates;
  if (key==='emperor'||key==='jenga') {
    // Compare against the identical board without a leader. No alterations
    // to either participant's actual lineup after preparation.
    const m=p.m;
    const raw=m._baseMonsterSpawns(m._monsterLineup(p.seat));
    const plain=applyInvasionOrders({players:new Map(),gd:m.gd,round:N},raw);
    const check=key==='jenga'?[deployed[2]]:deployed;
    const factor=key==='jenga'?1.15:1.1;
    for(const uid of check) {
      const s=plain.find(u=>u.uid===uid).stats;
      assert.equal(preview.cards[uid].stats.atk,s.atk*factor);
      if(key==='emperor') assert.equal(preview.cards[uid].stats.aspd,s.aspd+15);
    }
    note.attackMultiplier=factor;
    if(key==='jenga') assert.equal(preview.cards[deployed[0]].next,deployed[2]);
  }
  return {key,strategy,preview,note};
}

function watch(b, title) {
  const log={spawns:[],effects:[]};
  b.on('enemySpawn',({enemy:e})=>{
    const z=e.invasionBonds;
    if(!z||z.offspring) return;
    log.spawns.push({uid:z.sourceUid, time:round(b.time), atk:e.s.atk, aspd:e.s.aspd, hp:e.s.maxHp, id:e.id});
  },{priority:-100});
  b.on('invasionDesignEffect',e=>{
    if(e.effect===title) log.effects.push(e);
  });
  return log;
}

function verifyTrace(check,scale) {
  const {field,preview,trace,key,copy,strategy,p,note}=check;
  assert.equal(field.battle.errorCount+check.replay.errorCount,0);
  assert.deepEqual(trace,copy,strategy.title);
  for(const s of field.spec.spawns){
    const meta=s.invasionBonds;
    const uid=meta.sourceUid;
    assert.equal(meta.seat,p.playerId);
    const card=preview.cards[uid];
    assert.equal(meta.gate,card.gate);
    assert.deepEqual(meta.plan.leader,card.leader);
    assert.deepEqual(meta.plan.incoming,card.incoming);
    assert.deepEqual(s.stats,card.stats);
    const group=trace.spawns.filter(e=>e.uid===uid);
    assert.equal(group.length,card.count,key);
    for(let i=1;i<group.length;i++) {
      assert.ok(Math.abs((group[i].time-group[i-1].time)/scale-.2)<1e-6,key);
    }
    if (key==='emperor'||key==='jenga') {
      assert.equal(group[0].atk,card.stats.atk);
      assert.equal(group[0].aspd,card.stats.aspd);
    }
    if (key==='evolve') assert.equal(meta.trained,11);
  }
  if (key==='smith') {
    note.rewardRound=p.invasionBountyRound ?? null;
  }
  const effects=trace.effects.map(e=>e.stat || (e.shield?'shield':e.damage?'damage':'other'));
  const sample={};
  for (const [i,e] of trace.effects.entries()) sample[effects[i]]=round(e.value??e.shield??e.damage??0);
  return {key,title:strategy.title,groups:preview.rows.length,bodies:trace.spawns.length,
    effects:effects.length,sample,...note};
}

function run(keys) {
  const duel=createDuel({ops:[0,1,2,3],monster:[0,1,2,3]});
  const red=makeMatch({mode:'coop',humans:4,seed:4,data:compileInvasionData(getVersionData(V))});
  const blue=makeDefense({mode:'coop',humans:4,seed:4,clientCombat:true,clients:false,headlessSliceMs:4,data:compileInvasionDefenseData(defenseData(V))});
  const rm=red.m,bm=blue.m;
  try {
    for (const h of [red,blue]) {
      h.m.version=V;
      h.m.opts.duel=duel;
      h.start();
      if(h===red) {
        assert.ok(red.drive(()=>rm.phase==='BAND_DRAFT'));
        for(const k of keys) {
          const ans=rm.handle(rm.draftTurn(),{t:'g.band',bandId:'band_'+k});
          assert.ok(ans.ok,k+' '+JSON.stringify(ans));
        }
      }
      h.toPrep(1,{band:'band_copy'});
      h.setStage('act3autochess_m01');
      for(const p of h.m.order) p.board.clear();
    }
    for(let n=1;n<N;n++) {
      rm.startCombat();
      bm.startCombat();
      blue.runToPhase('SETTLE',n);
      red.runToPhase('SETTLE',n);
      red.toPrep(n+1);
      blue.toPrep(n+1);
    }
    const checks=[];
    for(const {attackerSeat,defenderSeat} of duelPairings(duel,N)){
      const p=rm.order.find(x=>x.seat===attackerSeat);
      const defender=bm.order.find(x=>x.seat===defenderSeat);
      const check={p,defender,...prepare(p)};
      if(check.key!=='smith') for(const [k,r,c] of [['1_14',9,4],['3_27',11,4],['4_07',12,4]]){
        defender.board.set(r+','+c,defender.newPiece('chess','chess_char_'+k+'_a',{dir:'RIGHT'}));
      }
      defender.recompute();
      checks.push(check);
    }
    rm.startCombat();
    bm.startCombat();
    for (const check of checks) {
      const {p,defender,preview,strategy}=check;
      const field=bm.fields.find(f=>f.players.includes(defender.playerId));
      assert.equal(field.mode,'server');
      const sig=readDuel(duel,'round-'+N+'-lineups').rules[p.seat];
      assert.deepEqual(field.spec.flags.invasionRound,{version:sig.invasionVersion,sourceId:duelSource(duel,N,p.seat),digest:sig.invasionDigest});
      assert.equal(field.spec.spawns.length,preview.rows.length);
      const replay=createBattleFromSpec(JSON.parse(JSON.stringify(field.spec)),bm.ds);
      const trace=watch(field.battle,strategy.title), copy=watch(replay,strategy.title);
      Object.assign(check,{field,replay,trace,copy});
      while(!replay.finished) replay.step();
    }
    assert.ok(blue.run(()=>bm.phase==='SETTLE'));
    assert.ok(red.run(()=>rm.phase==='SETTLE'));
    assert.equal(rm.errorCount+bm.errorCount,0);
    return checks.map(c=>verifyTrace(c,bm.gd.combatTimeScale));
  } finally {
    rm.dispose();bm.dispose();removeDuel(duel);
  }
}

const results=[];
for(const keys of requests) {
  const batch=run(keys);
  for(const record of batch) console.log(JSON.stringify(record));
  results.push(...batch);
}
assert.equal(new Set(results.map(r=>r.title)).size,17);
// These are observable combat outcomes. A matching label in a wave alone
// does not satisfy any of the combat assertions.
const expected={
  sarkazb:{stun:1.2,speed:25},qalaisa:{freeze:2},ioleta:{defense:-20,aspd:18},
  transfer:{cover:20},dance:{unblockable:1.5},copy:{aspd:15},jesica:{healing:-50,regen:3},shield:{stealth:6},
};
for(const {key,title,sample,effects,bodies,rewardRound} of results){
  for(const [stat,value] of Object.entries(expected[key]||{})) assert.equal(sample[stat],value,title);
  if (key==='amiya') {assert.equal(effects,4);assert.ok(sample.shield>0);}
  if (key==='copy') assert.ok(sample.shield>0);
  if (key==='takecare') assert.ok(sample.attack>0);
  if (key==='survive') {assert.equal(effects,1);assert.ok(sample.damage>0);}
  if (key==='smith') assert.equal(rewardRound,N);
  if (key==='invasion_pompeii') {assert.equal(bodies,10);assert.ok(sample.damage>0);assert.equal(effects,6);}
}
