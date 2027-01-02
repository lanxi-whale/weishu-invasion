import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gd, field, hit, advance, Blue, Red } from './red-gate-fixture.mjs';
import { waveFromLockedOrders } from '../game/server/match/monsterWave.js';
import { MatchCombat } from '../game/server/match/match/combat.js';
import { applyInvasionOrders } from '../game/server/match/invasionWave.js';
import { gateTimeline } from '../game/server/match/gateFormation.js';
import { createBotPrepSteps } from '../game/server/match/bot.js';
import { makeMatch } from '../game/test/match/harness.js';
import { createDataStore } from '../game/public/js/data.js';
import { enemyRec } from '../game_ops/test/helpers/battleHarness.js';
import { validateC2S } from '../game/shared/protocol.js';

const slug='1007_slime', dog='1000_gopro_2', drone='1407_hummbd', summoner='1195_sfyin';
const id = key => 'chess_mon_enemy_' + key;
const wire = obj => JSON.parse(JSON.stringify(obj));
const at = (wave, uid) => wave.find(s => s.uid === uid);
const plan = (wave, uid) => at(wave,uid).invasionBonds.plan;
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, actual + ' vs ' + expected);

// A fixed tie, one delayed partner, same-name cards and unequal group sizes.
function waveFor(band, rows, target, round=4) {
  const m=Object.assign(Object.create(MatchCombat.prototype),{gd,round,players:new Map(),disabledBonds:[]});
  const bandId='band_'+band;
  const strategy=gd.band(bandId)?.invasionStrategy;
  const player={m,bandId};
  if (target) player.invasionOrder={round,kind:strategy.kind,target};
  m.players.set('red',player);
  const line=rows.map(([key,gate],i)=>({uid:i+1,chessId:id(key),c:8+i,r:gate==='B'?13:16,sourcePlayerId:'red',strategy:strategy?.kind}));
  const raw=m._baseMonsterSpawns(line);
  for (const s of raw) {
    const [, ,time, count]=rows[s.uid-1];
    s.time=time; if (count) s.count=count;
  }
  const snapshot=wire(raw);
  const wave=applyInvasionOrders(m,raw);
  assert.deepEqual(wire(raw),snapshot,'a preview must leave its input unchanged');
  assert.deepEqual(wire(applyInvasionOrders(m,raw)),wire(wave),'reopening the card cannot change the plan');
  return wire(wave);
}
function prep(t, band, round=1) {
  const h=makeMatch({ mode:'coop',humans:1,seed:4,data:gd.raw });
  t.after(()=>h.m.dispose());
  h.start().toPrep(1,{band:'band_'+band});
  const p=h.ps('p_0');
  assert.equal(p.bandId,'band_'+band);
  p.board.clear();
  if (round>1) { h.m.round=round; p.startRound(round); }
  p.funds=5;
  return {h,p,m:h.m};
}
function deploy(p,keys) {
  const pieces=keys.map(([key,r,c])=>{
    const piece=p.newPiece('chess',id(key));
    p.board.set(r+','+c,piece);
    return piece;
  });
  p.recompute();
  return pieces;
}
function use(p,target) {
  const msg={t:'g.command',effectId:p.privateView().invasionCommand.effectId,target};
  assert.equal(validateC2S(msg),null);
  return p.m.handle(p.playerId,msg);
}
function body(b, entry, pos=[9,12]) {
  return b.spawnEnemy('test_order',{pos,route:{start:pos,end:[9,2],motion:'WALK',checkpoints:[]},
    sourcePlayerId:entry.sourcePlayerId,stats:entry.stats,invasionBonds:entry.invasionBonds,invasion:entry.invasion,
    def:enemyRec({key:'test_order',hp:10000,atk:600,applyWay:'MELEE'})});
}
test('regulation draft and private preview both carry the unit strategy, legacy data stays separate',()=>{
  const store=createDataStore();
  const {bands,enemies,config}=gd.raw;
  store.setContent({id:'unit-draft',values:{bands,enemies,config}});
  const leaders=gd.bandIds().map(k=>gd.band(k));
  assert.equal(leaders.length,17);
  for(const b of leaders) {
    assert.deepEqual(store.lookup('bands',b.bandId),b);
    assert.ok(b.invasionStrategy.role && b.invasionStrategy.tip,b.name);
    assert.equal(b.invasionStrategy.unitOrder,true);
    assert.doesNotMatch(b.desc,/最先出场的\s*\d+\s*只|前\s*\d+\s*只/);
  }
  assert.equal(new Set(leaders.map(b=>b.strategyName)).size,17);
  assert.equal(leaders.filter(b=>b.invasionStrategy.active).length,5);
});

test('cover selects whole units after flyers, charges once, survives reconnect and clears next round',t=>{
  const {h,p,m}=prep(t,'amiya');
  const [fly,front,next,bottom]=deploy(p,[[drone,16,8],[slug,16,9],[dog,16,13],[drone,13,8]]);
  front.invasionExtraMembers=3;
  assert.ok(use(p,{gate:'lower'}).error);
  assert.equal(p.funds,5);
  assert.ok(use(p,{gate:'upper'}).ok);
  assert.ok(use(p,{gate:'upper'}).error);
  assert.equal(p.funds,4);
  const v=p.privateView();
  assert.equal(v.gates.cards[front.uid].leader.shield,20);
  assert.equal(v.gates.cards[next.uid].leader.shield,10);
  assert.equal(v.gates.cards[front.uid].count,5);
  for(const u of [fly,bottom])assert.equal(v.gates.cards[u.uid].leader,undefined);
  const waves=m._monsterWavePayload(m._monsterLineup(p.seat)).spawns;
  assert.equal(waves.length,4);
  for(const w of waves)assert.deepEqual(w.invasionBonds.plan.leader,v.gates.cards[w.uid].leader);
  h.m.onDisconnect(p.playerId);h.m.onReconnect(p.playerId);
  assert.equal(p.privateView().invasionCommand.reason,'used');
  m.round++;
  assert.equal(p.privateView().gates.cards[front.uid].leader,undefined);
});
test('matched lanes pair by number, use the first departure for sync, stop after two pairs',()=>{
  const rows=[[slug,'A',1,5],[slug,'B',1],[slug,'A',1.3],[slug,'B',1.8],[slug,'A',4],[slug,'B',4]];
  const wave=waveFor('emperor',rows), plain=waveFor('none',rows);
  for(const uid of [1,2,3,4])close(at(wave,uid).stats.atk,at(plain,uid).stats.atk*1.1);
  for(const uid of [1,2])close(at(wave,uid).stats.aspd,at(plain,uid).stats.aspd+15);
  for(const uid of [3,4])close(at(wave,uid).stats.aspd,at(plain,uid).stats.aspd);
  for(const uid of [5,6])assert.deepEqual(at(wave,uid).stats,at(plain,uid).stats);
});
test('a gate change recalculates the two neighbors and grants cover only to a new head',()=>{
  const rows=[[slug,'A',1,4],[slug,'A',2],[slug,'B',1.2]];
  const moved=waveFor('transfer',rows,{uid:1});
  assert.equal(plan(moved,1).next,3);
  assert.equal(plan(moved,3).prev,1);
  assert.equal(plan(moved,2).mirror,1);
  assert.equal(plan(moved,1).leader.cover,20);
  assert.equal(plan(waveFor('transfer',rows,{uid:2}),2).leader.cover,0);
  assert.deepEqual(gateTimeline(moved).map(s=>[s.gate,s.ms,s.count]),[['lower',1000,4],['lower',1800,2],['upper',2000,2]]);
});
test('a silk pull accepts two cards in actual queue order, irrespective of distance batch',t=>{
  const {p}=prep(t,'jenga');
  const [slow,fast,other]=deploy(p,[['10156_mncrer',16,8],[dog,16,9],[slug,13,8]]);
  const rows=p.privateView().gates.rows.filter(r=>r.gate==='upper');
  assert.deepEqual(rows.map(x=>x.uid),[fast.uid,slow.uid]);
  assert.ok(use(p,{uid:slow.uid,otherUid:fast.uid}).error);
  assert.ok(use(p,{uid:fast.uid,otherUid:other.uid}).error);
  assert.ok(use(p,{uid:fast.uid,otherUid:slow.uid}).ok);
  const pulled=p.privateView().gates;
  const lane=pulled.rows.filter(r=>r.gate==='upper');
  assert.equal(lane[1].ms,lane[0].ms+lane[0].count*200);
  assert.equal(pulled.cards[fast.uid].next,slow.uid);
  assert.equal(p.funds,4);
});
test('pulling a donor forward gives an attack bonus only if the donor can pass a relay',()=>{
  const rows=[[slug,'A',1],[slug,'A',2],[slug,'A',4,6]];
  const w=waveFor('jenga',rows,{uid:1,otherUid:3}), ref=waveFor('none',rows);
  assert.deepEqual(gateTimeline(w).map(s=>[s.uid,s.ms,s.count]),[[1,1000,2],[3,1400,6],[2,2600,2]]);
  close(at(w,3).stats.atk,at(ref,3).stats.atk*1.15);
  const last=waveFor('jenga',rows,{uid:2,otherUid:3});
  close(at(last,3).stats.atk,at(ref,3).stats.atk);
});
test('Pompeii adds one per gate to the first slug only, before timing and relay resolution',()=>{
  const rows=[[slug,'A',1],[slug,'A',1.1],[slug,'B',1],[dog,'B',1.1]];
  const w=waveFor('invasion_pompeii',rows);
  assert.deepEqual([1,2,3,4].map(uid=>at(w,uid).count),[3,2,3,2]);
  for (const uid of [2,4]) { assert.equal(at(w,uid).time,1.6);assert.equal(plan(w,uid).leader.burn,20); }
  assert.equal(plan(w,1).count,3);
});
test('shadow raid compares groups, not bodies, and never chooses a lone lane',()=>{
  const w=waveFor('shield',[[slug,'A',1,8],[slug,'B',1],[slug,'B',2]]);
  assert.equal(plan(w,1).leader.stealth,6);
  assert.equal(plan(w,3).leader,undefined);
  const tie=waveFor('shield',[[slug,'A',1,1],[slug,'B',1,6]]);
  assert.equal(plan(tie,1).leader.stealth,3);assert.equal(plan(tie,2).leader.stealth,3);
  assert.equal(plan(waveFor('shield',[[slug,'A',1]]),1).leader,undefined);
});

test('the two aimed commands reject illegal targets, and crossing the third-round unlock changes eligibility', t=>{
  const {p,m}=prep(t,'dance',2);
  const [g,f]=deploy(p,[[slug,16,8],[drone,13,8]]);
  assert.equal(p.privateView().invasionCommand.reason,'locked');
  assert.ok(use(p,{uid:g.uid}).error);
  m.round=3;
  assert.ok(use(p,{uid:f.uid}).error);
  assert.ok(use(p,{uid:g.uid}).ok);
  assert.equal(p.funds,3);
  assert.equal(p.privateView().gates.cards[g.uid].leader.kind,'slipstream');
  const shot=prep(t,'survive').p;
  const [r,a]=deploy(shot,[[drone,13,8],[dog,16,8]]);
  assert.ok(use(shot,{uid:a.uid}).error);
  assert.ok(use(shot,{uid:r.uid}).ok);
  assert.equal(shot.privateView().gates.cards[r.uid].leader.kind,'highGround');
  assert.equal(shot.funds,4);
});
test('only engaged lanes get the right leader and a real receiver; first melee ignores drones',()=>{
  const row=[[drone,'A',.5],[slug,'A',1,4],[slug,'A',2],[slug,'B',1]];
  const marked = b=>waveFor(b,row).filter(s=>s.invasionBonds.plan.leader).map(s=>s.uid).sort();
  assert.deepEqual(marked('jesica'),[2,4]);
  assert.deepEqual(marked('sarkazb'),[2,4]);
  assert.deepEqual(marked('ioleta'),[1]);
  assert.deepEqual(marked('qalaisa'),[2,3]); // B has only one ground group and cannot freeze anyone.
  assert.deepEqual(marked('copy'),[]); // Neither slugs nor marksmen can summon a child.
  const hatch=waveFor('copy',[[summoner,'A',1],[slug,'A',2],[slug,'B',1]]);
  assert.equal(plan(hatch,1).leader.kind,'cocoon');
  assert.equal(plan(hatch,2).leader,undefined);
  assert.deepEqual(plan(hatch,2).incoming.filter(x=>x.leader).map(x=>x.uid),[1]);
  assert.deepEqual(marked('takecare'),[1,2]);
  assert.equal(plan(waveFor('ioleta',row),1).mirror,4);
  assert.equal(plan(waveFor('sarkazb',row),2).next,3);
});
test('supply rerolls a fielded normal duplicate first, declines out-of-stock and respects temporary charge expiry',t=>{
  const {p,m}=prep(t,'price');
  m.disabledBonds=[];
  const [base]=deploy(p,[[slug,16,8],[dog+'_b',13,8]]);
  p.shop.level=2;
  function start(n){m.round=n;p.startRound(n);p.funds=0;}
  start(2);
  assert.ok(m.handle(p.playerId,{t:'g.refresh'}).ok);
  assert.equal(p.shop.slots[0].id,base.id);
  assert.equal(p.funds,0);
  assert.ok(m.handle(p.playerId,{t:'g.refresh'}).error);
  start(4);
  m.pool.take(base.id,m.pool.entries.get(base.id).left);
  assert.ok(m.handle(p.playerId,{t:'g.refresh'}).ok);
  assert.notEqual(p.shop.slots[0].id,base.id);
  assert.equal(gd.tierOf(p.shop.slots[0].id),2);
  start(6);start(7);
  assert.equal(p.shop.freeRefreshes,0);
});
test('a workshop merge sums earned growth plus one base lesson, caps the outcome and never adds a body',t=>{
  const {p,m}=prep(t,'evolve');
  m.disabledBonds=[];
  const merge=(key,points)=>{
    const base=id(key);
    const lesson=p.gd.chess(base).invasionTraitView.lesson;
    let gold;
    for(const value of points) gold=p.acquireChess(base,{invasionTraining:{[lesson.stat]:value}});
    assert.ok(gold && p.gd.isGolden(gold.id));
    assert.equal(gold.invasionExtraMembers??0,0);
    return gold.invasionTraining;
  };
  assert.deepEqual(merge(slug,[3,5,0]),{hp:11});
  assert.deepEqual(merge(dog,[20,20,10]),{hp:32});
  assert.deepEqual(merge(summoner,[0,0,0]),{def:20});
});
test('siege marks the last unit on both lanes from round three, accepts a single payment per seat',t=>{
  const {p,m}=prep(t,'smith',3);
  const [,a,b]=deploy(p,[[slug,16,8],[slug,16,10],[slug,13,8]]);
  const sent=()=>m._monsterWavePayload(m._monsterLineup(p.seat)).spawns;
  assert.deepEqual(sent().filter(s=>s.invasion?.kind==='bounty').map(s=>s.uid).sort(),[a.uid,b.uid].sort());
  m._creditInvasionBounties([p.playerId,p.playerId]);
  m._creditInvasionBounties([p.playerId]);
  assert.equal(p.pendingFunds,2);
  m.round=2;
  assert.ok(sent().every(s=>!s.invasion));
  m.round=4;p.board.delete('13,8');
  assert.ok(sent().every(s=>!s.invasion));
});

test('moving or selling a paid target opens a free replacement only while the original has become invalid',t=>{
  const {p}=prep(t,'survive');
  const [one,two]=deploy(p,[[drone,13,8],[drone,16,8]]);
  assert.ok(use(p,{uid:one.uid}).ok);
  assert.ok(use(p,{uid:two.uid}).error);
  p.board.delete('13,8');
  p.funds=0;
  assert.equal(p.privateView().invasionCommand.cost,0);
  assert.ok(use(p,{uid:two.uid}).ok);
  assert.equal(p.funds,0);
  assert.ok(use(p,{uid:two.uid}).error);
  assert.equal(p.privateView().gates.cards[two.uid].leader.kind,'highGround');
});
test('a paid order follows its normal target when the board unit is promoted',t=>{
  const {p,m}=prep(t,'survive');
  const key=[...m.pool.entries].find(([k])=>gd.enemy(k.slice(10))?.applyWay==='RANGED' && p.gd.goldenIdOf(k))[0];
  const [one]=deploy(p,[[key.slice(16),13,8]]);
  assert.equal(one.id,key);
  assert.ok(use(p,{uid:one.uid}).ok);
  p.acquireChess(one.id);
  const promoted=p.acquireChess(one.id);
  assert.equal(promoted.id,gd.goldenIdOf(one.id));
  const v=p.privateView();
  assert.equal(v.invasionCommand.target.uid,promoted.uid);
  assert.equal(v.gates.cards[promoted.uid].leader.kind,'highGround');
});

test('monster spectator locks the same paid order, operator route and 200 ms spacing as the outgoing wave',t=>{
  const {p,m}=prep(t,'transfer');
  const [piece]=deploy(p,[[dog,16,8],[slug,16,9],[slug,13,9]]);
  assert.ok(use(p,{uid:piece.uid}).ok);
  const list=m._monsterLineup(p.seat);
  const wave=m._monsterWavePayload(list), before=wire(wave);
  const base={routes:[],timeLimit:90};
  const watched=waveFromLockedOrders(base,list,wave);
  assert.deepEqual(wire(wave),before);
  assert.equal(base.routes.length,0);
  assert.equal(watched.spawns.length,wave.spawns.length);
  const moved=watched.spawns.find(s=>s.lineup.uid===piece.uid);
  assert.equal(moved.invasionBonds.plan.leader.kind,'gateSwap');
  assert.equal(moved.preview.gate,'lower');
  assert.deepEqual(moved.pos,[9,10]);
  for(const [i,row] of watched.spawns.entries()) {
    const sent=wave.spawns[i];
    assert.deepEqual(watched.routes[row.routeIndex].start,row.pos);
    assert.deepEqual(row.preview.start,row.pos);
    assert.equal(row.time,sent.time);
    assert.equal(row.interval,sent.interval);
    assert.equal(row.count,sent.count);
    assert.deepEqual(row.invasionBonds,sent.invasionBonds);
    assert.deepEqual(row.stats,sent.stats);
  }
});

// prepEnd is the same synchronous scheduler used by bots and delegated seats.
for (const [band, cost] of [['amiya',1], ['dance',2], ['survive',1], ['transfer',0], ['jenga',1]]) {
  test('computer issues a valid '+band+' command after arranging its final board',t=>{
    const {m,p}=prep(t,band,3);
    deploy(p,[[slug,16,8],[dog,16,9],[drone,13,8],[slug,16,10]]);
    const options=p.privateView().invasionCommand;
    for(const _ of createBotPrepSteps().prepEnd(m,p)) void _;
    assert.ok(p.invasionOrder,band);
    assert.equal(p.invasionOrder.kind,options.kind);
    const target=p.invasionOrder.target;
    if (options.gateOptions) assert.equal(target.gate,'upper');
    if (options.eligibleUids) assert.ok(options.eligibleUids.includes(target.uid));
    if (options.eligiblePairs) assert.ok(options.eligiblePairs.some(x => x.uid===target.uid && x.otherUid===target.otherUid));
    assert.equal(p.funds,5-cost);
    assert.ok(p.ready);
  });
}
test('computer preserves an existing human order and cannot spend money on an invalid command',t=>{
  for (const [band,money,existing] of [['dance',5,false],['survive',5,false],['amiya',0,false],['amiya',5,true]]) {
    const {m,p}=prep(t,band);
    deploy(p,[[slug,16,8],[slug,13,8]]);
    p.funds=money;
    if (existing) assert.ok(use(p,{gate:'lower'}).ok);
    const order=p.invasionOrder;
    for(const _ of createBotPrepSteps().prepEnd(m,p)) void _;
    assert.deepEqual(p.invasionOrder,order);
    assert.equal(p.funds,money-Number(existing));
    assert.ok(p.ready);
  }
});

for (const Battle of [Blue,Red]) {
  const side=Battle===Blue?'defender':'attacker';
  const combat=(name,run)=>test(side+' '+name,()=>{
    const scene=field(Battle);
    run(scene);
    assert.equal(scene.b.errorCount,0,JSON.stringify(scene.b.errors));
  });
  const block=(b,enemy,blocker)=>b.emit('blocked',{enemy,blocker});

  combat('shield absorbs damage on all five leaders and on all three followers, including a remote flyer',({b,target})=>{
    const w=waveFor('amiya',[[slug,'A',1,5],[drone,'A',2,3],[slug,'B',1]],{gate:'upper'});
    for (const [uid,n,pct] of [[1,5,.2],[2,3,.1],[3,2,0]]) for(let k=0;k<n;k++){
      const u=body(b,at(w,uid)),before=u.hp,shield=u.s.maxHp*pct;
      close(u.s.shield,shield);
      hit(b,target,u,shield+15);
      close(u.hp,before-15);
    }
  });
  combat('the first blocked group stuns once and passed speed reaches current and future bodies',({b,target,other})=>{
    const w=waveFor('sarkazb',[[slug,'A',1],[dog,'A',2],[dog,'B',1]]);
    const e=body(b,at(w,1)),sibling=body(b,at(w,1));
    const a=body(b,at(w,2)),outside=body(b,at(w,3)),speed=a.s.moveSpeed;
    block(b,e,target);
    block(b,sibling,other);
    assert.equal(target.s.flags.stun,true);
    assert.ok(!other.s.flags.stun);
    const c=body(b,at(w,2));
    close(a.s.moveSpeed,speed*1.25);
    close(c.s.moveSpeed,speed*1.25);
    close(outside.s.moveSpeed,at(w,3).stats.moveSpeed);
  });
  combat('a second distinct ground card on one gate freezes a cross, never two siblings',({b,target,other})=>{
    const w=waveFor('qalaisa',[[slug,'A',1],[slug,'A',2],[dog,'B',1],[dog,'B',2]]);
    block(b,body(b,at(w,1)),target);
    block(b,body(b,at(w,1)),target);
    block(b,body(b,at(w,3)),target);
    assert.ok(!target.s.flags.freeze);
    block(b,body(b,at(w,2)),other);
    assert.equal(other.s.flags.freeze,true);
    assert.equal(target.s.flags.freeze,true);
    assert.ok(!b.allyUnits[2].s.flags.freeze);
    block(b,body(b,at(w,4)),target);
    assert.equal(b.allyUnits[2].s.flags.freeze,true);
  });
  combat('armor piercing reduces real defense and sends speed across gates without leaking to another seat',({b,target,other})=>{
    const w=waveFor('ioleta',[[drone,'A',1],[slug,'B',1],[dog,'B',2]]);
    const one=body(b,at(w,1)),two=body(b,at(w,1));
    const recv=body(b,at(w,2));
    const imposter=wire(at(w,2));
    imposter.invasionBonds.seat=imposter.sourcePlayerId='wrong';
    const outside=body(b,imposter);
    b.addBuff(target,{key:'test-def',duration:20,mods:{defFlat:300}});
    const before=target.s.def;
    hit(b,one,target);
    close(target.s.def,before*.8);
    hit(b,two,other);
    assert.ok(!other.findBuff('invasion-v2:破甲信号'));
    const late=body(b,at(w,2));
    for(const r of [recv,late]) close(r.s.aspd,at(w,2).stats.aspd+18);
    close(outside.s.aspd,at(w,2).stats.aspd);
    close(body(b,at(w,3)).s.aspd,at(w,3).stats.aspd);
  });
  combat('current and late receivers match the commanded gate even on a duplicate foreign UID',({b,target})=>{
    const w=waveFor('ioleta',[[drone,'A',1],[slug,'B',1,2]]);
    const attacker=body(b,at(w,1)),fake=wire(at(w,2));
    fake.invasionBonds.gate='upper';
    const early=body(b,fake);
    const start=early.s.aspd;
    hit(b,attacker,target);
    close(early.s.aspd,start);
    close(body(b,fake).s.aspd,start);
    close(body(b,at(w,2)).s.aspd,start+18);
    close(body(b,at(w,2)).s.aspd,start+18);
  });
  for (const high of [true,false]) combat('high ground bonus shot happens once with high ground = '+high,({b,target,other})=>{
    const w=waveFor('survive',[[drone,'A',1]],{uid:1});
    if(high)b.grid.tiles[b.grid.key(other.tileR,other.tileC)]={...b.grid.tile(other.tileR,other.tileC),height:'HIGH'};
    const first=body(b,at(w,1)),second=body(b,at(w,1));
    const old=target.hp,highHp=other.hp;
    hit(b,first,target);
    hit(b,second,target);
    close(old-target.hp,200+(high?0:first.s.atk*1.6));
    close(highHp-other.hp,high?first.s.atk*1.6:0);
  });
  combat('the new head takes less damage for six seconds and leadership expires',({b,target})=>{
    const w=waveFor('transfer',[[slug,'A',1],[slug,'B',2]],{uid:1});
    const u=body(b,at(w,1),[11,18]);
    const old=u.hp;
    hit(b,target,u);
    close(old-u.hp,80);
    advance(b,6.1);
    close(u.s.dmgTakenMul,1);
  });
  combat('slipstream releases a whole card, with one chance for the entire group',({b,target})=>{
    const w=waveFor('dance',[[slug,'A',1,3],[dog,'A',2]],{uid:1});
    const u=body(b,at(w,1)),v=body(b,at(w,1)),no=body(b,at(w,2));
    block(b,u,target);
    for(const r of [u,v,body(b,at(w,1))])assert.equal(r.s.flags.unblockable,true);
    assert.ok(!no.s.flags.unblockable);
    advance(b,1.6);
    block(b,v,target);
    assert.ok(!v.s.flags.unblockable);
  });
  combat('native death children receive a shield; their source passes speed once to the following group',({b,target})=>{
    const w=waveFor('copy',[[summoner,'A',1],[slug,'A',2]]);
    const s=at(w,1);
    const parent=b.spawnEnemy(s.enemyKey,{pos:[9,14],route:{start:[9,14],end:[9,2],motion:'WALK',checkpoints:[]},
      sourcePlayerId:'red',stats:s.stats,invasionBonds:s.invasionBonds});
    const u=body(b,at(w,2)),original=u.s.aspd;
    b.kill(parent,target);advance(b,.4);
    const children=b.enemies.filter(e=>e.invasionBonds?.offspring);
    assert.ok(children.length);
    for(const c of children)close(c.s.shield,c.s.maxHp*.35);
    close(u.s.aspd,original+15);close(body(b,at(w,2)).s.aspd,original+15);
  });
  combat('healing reduction and regeneration reach opposite sides of the same number',({b,target,other})=>{
    const w=waveFor('jesica',[[slug,'A',1],[slug,'B',1]]);
    const one=body(b,at(w,1)),recv=body(b,at(w,2),[11,18]);
    target.hp-=500;
    hit(b,one,target);
    hit(b,body(b,at(w,1)),other);
    const after=target.hp;
    b.heal({source:other,target,amount:100});
    close(target.hp-after,50);
    close(other.s.healingTakenMul,1);
    const last=body(b,at(w,2),[11,18]);
    for (const ally of [recv,last]) { close(ally.s.hpRegen,ally.s.maxHp*.03);ally.hp-=800; }
    const hp=recv.hp;
    advance(b,1.2);
    assert.ok(recv.hp>hp && last.hp>hp);
    close(one.s.hpRegen,0);
  });
  combat('a vine pays once to the next card even if its first member was already here',({b,target})=>{
    const w=waveFor('takecare',[[slug,'A',1],[slug,'A',2],[slug,'A',3]]);
    const e=body(b,at(w,1)),sib=body(b,at(w,1)),r1=body(b,at(w,2));
    const atk=r1.s.atk,expected=atk+e.s.atk*.2;
    b.kill(e,target);
    const r2=body(b,at(w,2));
    b.kill(sib,target);
    close(r1.s.atk,expected);close(r2.s.atk,expected);
    const r3=body(b,at(w,3)),orig=r3.s.atk;
    b.kill(r1,target);
    close(r3.s.atk,orig+expected*.2);
  });
  combat('stealth is removed from the member that got blocked, without affecting its siblings',({b,target})=>{
    const w=waveFor('shield',[[slug,'A',1],[slug,'B',1],[slug,'B',2]]);
    const u=body(b,at(w,1)),v=body(b,at(w,1));
    assert.equal(u.s.flags.stealth,true);
    block(b,u,target);
    assert.ok(!u.s.flags.stealth);
    assert.equal(v.s.flags.stealth,true);
  });
  combat('Pompeii burn uses one first hit and three real arts ticks, not one burn per creature',({b,target,events})=>{
    const w=waveFor('invasion_pompeii',[[slug,'A',1],[slug,'A',2]]);
    const a=body(b,at(w,2),[11,18]),c=body(b,at(w,2),[11,18]);
    const hp=target.hp;
    hit(b,a,target);
    hit(b,c,target);
    advance(b,3.1);
    close(hp-target.hp,200+a.s.atk*.6);
    assert.equal(events.filter(e=>e.effect==='熔岩传火' && e.damage>0).length,3);
  });
}
