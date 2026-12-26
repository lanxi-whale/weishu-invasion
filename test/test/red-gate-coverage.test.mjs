import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Blue, Red, gd, design, field, spawn, hit, advance, entries } from './red-gate-fixture.mjs';
import { MatchCombat } from '../game/server/match/match/combat.js';
import { planRedGates } from '../game/server/match/gateFormation.js';

const raw = (ids, gold = false) => {
  const m = Object.assign(Object.create(MatchCombat.prototype), { gd, round: 4, players: new Map(), disabledBonds: [] });
  const line = ids.map((key, i) => {
    const card = gd.chess('chess_mon_enemy_' + key);
    return { uid: i+1, chessId: gold ? card.goldenId : card.chessId, sourcePlayerId: 'red', r: i<4 ? 16 : 13, c: 7+i%4 };
  });
  const base = m._baseMonsterSpawns(line);
  return line.map((card,i) => ({ ...base.find(s=>s.uid===card.uid), time: (i%4+1)*.3 }));
};
const move = (b, e, distance=3.2) => b.emit('invasionRouteMove', { enemy:e, fromX:e.x+distance, fromY:e.y, distance });
const block = (b, e, target) => b.emit('blocked', { enemy:e, blocker:target });
const lineFor = (id,gold) => planRedGates(raw(['1071_dftman', id,'1168_dumage','1174_duholy',
  '1071_dftman','1168_dumage','1174_duholy','1071_dftman'],gold));

test('each of the 187 cards can actually send or receive its named relay and trigger its action and growth', () => {
  const errors = [];
  for (const [species,trait] of Object.entries(design.traits)) {
    const id = species.slice(6);
    const [first, s] = lineFor(id,false);
    const {b,events,target} = field();
    const friend = spawn(b,first,[9,13]);
    hit(b,target,friend,friend.s.maxHp*.55);
    const e = spawn(b,s,[9,13]);
    const info = s.invasionBonds;
    if (!info.plan.relayed) errors.push(trait.name + ' no relay');
    // Controlled, native event payloads separate trigger/recipient wiring from AI decisions.
    move(b,e);
    block(b,e,target);
    hit(b,target,e,e.s.maxHp*.6,'phys');
    if (e.hpRatio > .5) hit(b,target,e,e.hp-e.s.maxHp*.3);
    hit(b,e,target);
    hit(b,e,target);
    if (trait.skill.trigger==='child' || trait.lesson.when==='child') {
      const child = spawn(b,{...s,invasionBonds:{...info,offspring:true}});
      b.emit('enemySpawn',{enemy:child,parent:e,offspringKind:'summon'});
    }
    b.kill(e,target);
    advance(b,3.1);
    const performed = events.filter(a=>a.uid===2 && a.effect===trait.name && a.action);
    if (!performed.length || !performed.every(a=>a.action===trait.skill.action)) errors.push(trait.name + ' missing action');
    if (new Set(performed.map(a=>a.target)).size !== performed.length) errors.push(trait.name + ' repeated target');
    const gains = [...b.invasionGrowthCredits.values()].filter(c=>c.uid===2);
    if (gains.length !== 1 || gains[0].traitId !== trait.id) errors.push(trait.name + ' growth');
  }
  assert.deepEqual(errors,[]);
});

test('187 ordinary and 187 promoted cards start with valid native stats on the two simulation sides', () => {
  const errors = [];
  for (const [species,trait] of Object.entries(design.traits)) {
    for (const gold of [false,true]) {
      const [,s] = lineFor(species.slice(6),gold);
      const {b,target,events} = field(gold ? Red : Blue);
      const e = spawn(b,s,[9,18],true);
      assert.equal(e.invasionBonds.star,gold?2:1);
      advance(b,.3);
      const {skill,lesson} = trait;
      const stat = e.s;
      if (!Object.values(s.stats).every(Number.isFinite) || !(stat.maxHp>0 && stat.aspd>0)) errors.push(species+' invalid stats');
      if (skill.action==='spellBlade' && !stat.res) errors.push(species+' no native resistance');
      if ([skill.trigger,lesson.when].includes('hit') && s.attackType==='NONE') errors.push(species+' no attacks');
      if (s.preview.fly && [skill.trigger,lesson.when].includes('blocked')) errors.push(species+' flying and blocked');
      if (trait.bonds.includes('mon_v2_addon_reflection') && !e.findBuff('ab:refraction')) errors.push(species+' missing refraction');
      if (e.alive) hit(b,target,e,stat.maxHp*.45);
      if (e.alive) hit(b,e,target);
      // BornBugs is a ten-second native summon. Killing the caster earlier should not spawn it.
      advance(b,species==='enemy_1321_wdarft'?10:.3);
      if (e.alive) b.kill(e,target);
      advance(b,.6);
      if (skill.trigger==='child' && !events.some(a=>a.effect===trait.name && a.action)) errors.push(species+' no native offspring action');
      if (lesson.when==='child' && !events.some(a=>a.effect===trait.name && a.growth)) errors.push(species+' no native offspring growth');
    }
  }
  assert.deepEqual([...new Set(errors)],[]);
});

test('a berserker can borrow recovery from a normal previous monster even if its passive regeneration is zero',()=>{
  const [first, s]=entries([['1071_dftman'],['1062_rager_2',8]]);
  assert.equal(first.stats.hpRecoveryPerSec,0);
  assert.ok(s.stats.hpRecoveryPerSec > 0 && s.stats.hpRecoveryPerSec<=80);
  assert.ok(s.invasionBonds.plan.relayed);
});

test('souls can still fuel native abilities and be credited for collection without a kill',()=>{
  const [soul,carrier]=entries([['1428_lrsoul'],['1429_lrwzrd',8]]);
  const {b,events}=field();
  const u=spawn(b,soul,[9,15],true), t=spawn(b,carrier,[9,15],true);
  move(b,u,.01);
  assert.equal(u.removeReason,'soulPickup');
  assert.equal(b._invasionDesign.entityState(t).soulCount,1);
  assert.equal(b.invasionGrowthCredits.size,1);
  assert.ok(events.some(e=>e.effect==='乱流牵魂' && e.target===t.id && e.action==='aspd'));
  assert.equal(b._invasionDesign.takeSoulFragments(t),1);
  assert.equal(b._invasionDesign.takeSoulFragments(t),0);
  assert.equal(b.errorCount,0);
});
test('an adjacent Guard converts the Shadowblade ambush into true damage and lends armor as attack',()=>{
  const [guard,shadow]=entries([['1174_duholy'],['1175_dushdo_2',8]]);
  assert.equal(shadow.invasionBonds.plan.ambush,true);
  assert.ok(shadow.invasionBonds.members.includes('mon_v2_addon_invisible'));
  assert.ok(!shadow.invasionBonds.members.includes('mon_v2_addon_reflection'));
  assert.ok(shadow.invasionBonds.plan.incoming.some(e=>e.name==='影刃借光' && e.text.includes(String(Math.round(guard.stats.def*.12*10)/10))));
  const {b,events,target}=field();
  const e=spawn(b,shadow);
  b.addBuff(target,{key:'armor',mods:{defFlat:5000},duration:4});
  hit(b,e,target);
  assert.ok(events.find(a=>a.effect==='影刃借光' && a.damage)?.damage > e.s.atk*.51);
});

test('all 80 live thresholds count distinct species only and deliver the corresponding coefficient', () => {
  let checked=0;
  for (const family of Object.values(design.bonds)) {
    for (const [tier,n] of family.thresholds.entries()) {
      const keys=family.members.slice(0,n).map(id=>id.slice(6));
      const below=raw([...keys.slice(0,-1),keys[0]]);
      assert.equal(below[0].invasionBonds.tiers[family.id]??0,tier,family.name);
      const unlocked=planRedGates(raw(keys));
      for (const {invasionBonds:meta,stats} of unlocked) {
        assert.equal(meta.tiers[family.id],tier+1,family.name);
        assert.equal(meta.values[family.id].gatePct,family.parameters.gatePct[tier]);
        assert.ok(Object.values(stats).every(Number.isFinite));
        assert.ok(meta.active.some(a=>a.name===family.name && a.type===family.kind));
        assert.equal(meta.plan.rate,meta.trait.lesson.linked);
      }
      checked++;
    }
  }
  assert.equal(checked,80);
});

// Give the middle card its real tier snapshot but remove independent personal
// reactions and transfers. This isolates all 40 effects without mock battle APIs.
function examples(key, tier=1) {
  const id='mon_v2_'+key, family=design.bonds[id];
  const keys=family.members.slice(0,family.thresholds[tier-1]).map(s=>s.slice(6));
  const faction=raw(keys)[0].invasionBonds, value=faction.values[id];
  const line=raw(['1071_dftman','1071_dftman','1071_dftman','1071_dftman','1071_dftman','1071_dftman','1071_dftman']);
  const pair=['ensemble','relief'].includes(key), follower=['jailbreak','theater'].includes(key);
  for(const [i,s] of line.entries()) {
    const m=s.invasionBonds;
    const enabled=i===1 || (pair && i===5);
    s.preview.fly=i===1 && ['addon_fly','airstrike'].includes(key);
    s.attackType=i===6?'RANGED':'MELEE';
    s.stats={...s.stats,maxHp:i===5?15000:10000,atk:i===5?1000:600,def:i===0?50:400,res:20,aspd:100};
    m.members=enabled || (follower && i===2) || (i===0 && key==='souls')?[id]:[];
    m.tiers=enabled?{[id]:tier}:{};
    m.values=enabled?{[id]:value}:{};
    m.active=enabled?[{id:key,type:family.kind,name:family.name}]:[];
    m.trait={...m.trait, relay:{to:'next',effect:'res',amount:0},skill:{...m.trait.skill,trigger:'disabled'}};
  }
  if(key==='relief') for(const i of [0,4]) line[i].invasionBonds.members=[];
  return {line:planRedGates(line),n:value.gatePct};
}
test('each formation bond is visible on the intended card, with the correct tier and direction',()=>{
  const checks={
    yan: (u,n)=>u[2].stats.def===400+4*n+20,
    seaborn:(u,n)=>u[1].stats.maxHp===10000+50*n,
    shieldline:(u,n)=>u[0].invasionBonds.plan.gifts.reunion===100*n,
    simulant:(u,n)=>u[1].stats.atk===600+4*n,
    slug:(u,n)=>u[2].invasionBonds.plan.gifts.run===n && u[3].invasionBonds.plan.gifts.run===n/2,
    airstrike:(u,n)=>u[2].invasionBonds.plan.gifts.air===n,
    ensemble:(u,n)=>u[1].stats.aspd===100+n/2 && u[1].stats.atk===600+3*n,
    hounds:(u,n)=>u[1].invasionBonds.plan.gifts.hunt===n,
    convoy:(u,n)=>u[3].invasionBonds.plan.gifts.deposit===n,
    carnival:(u,n)=>u[5].invasionBonds.plan.gifts.firework===n && !u[0].invasionBonds.plan.gifts.firework,
    sankta:(u,n)=>u[4].invasionBonds.plan.gifts.ammo===n,
    relief:(u,n)=>u[1].invasionBonds.plan.gifts.duel===10*n && u[5].invasionBonds.plan.gifts.duel===6*n,
    delegation:(u,n)=>u[0].stats.def===50+4*n && u[2].stats.res===20+n/5,
    rhine:(u,n)=>u[0].stats.def===50+4*n,
    navigation:(u,n)=>u[6].invasionBonds.plan.gifts.bridge===n,
    pathfinder:(u,n)=>u[6].stats.atk===600+6*n,
    addon_special:(u,n)=>u[1].stats.aspd===100+.4*n,
    addon_fly:(u,n)=>u[0].invasionBonds.plan.gifts.wing===n,
  };
  for(const [key,verify] of Object.entries(checks)){
    for(const [i] of design.bonds['mon_v2_'+key].thresholds.entries()){
      const {line,n}=examples(key,i+1);
      assert.ok(verify(line,n),key+' tier '+(i+1));
    }
  }
  assert.equal(Object.keys(checks).length,18);
});

test('all remaining combat bonds affect actual damage, shields, health or modifiers at every tier',()=>{
  const checks={
    court:({damage,n})=>damage('萨卡兹')===80+6*n,
    bloodline:({heal,n})=>Math.abs(heal('鲜血王庭')-100*n)<1e-6,
    decay:({target,n})=>Math.abs(target.s.healingTakenMul-1+n/100)<1e-6,
    souls:({damage,n})=>damage('死魂灵')===2*(6*n+100),
    budding:({shield,n})=>shield('变异生物')===100*n,
    dublinn:({hpLost,n})=>Math.abs(hpLost-800*(1-n/100))<1e-6,
    rush:({damage,n})=>Math.abs(damage('冲阵')-3.2*6*n)<1e-5,
    theater:({next,n})=>Math.abs(next.s.atk-600-6*n)<1e-6,
    jailbreak:({next,n})=>Math.abs(next.s.atk-600-6*n)<1e-6,
    embers:({damage,n})=>damage('余火')===3*6*n,
    pursuit:({damage,n})=>damage('追猎')===6*n,
    escort:({shield,n})=>shield('盾援')===100*n,
    tundra:({target,n})=>target.s.aspd===100-n,
    rebirth:({next,n})=>next.s.atk===600+6*n,
    ranging:({damage,n})=>damage('校射')===6*n,
    addon_times:({child,n})=>Math.abs(child.s.atk-600-6*n)<1e-6,
    addon_element:({damage,n})=>damage('元素')===n,
    addon_dot:({damage,n})=>damage('持续')===3*6*n,
    addon_invisible:({target,n})=>Math.abs(target.s.def-200+2*n)<1e-5,
    addon_reflection:({damage,n})=>damage('折射')===8*n,
    addon_critic:({damage,n})=>damage('致命')===4*n,
    addon_reborn:({shield,n})=>Math.abs(shield('复苏')-100*n)<1e-6,
  };
  const fail=[];
  for(const [key,verify] of Object.entries(checks)){
    for(const [i] of design.bonds['mon_v2_'+key].thresholds.entries()){
      const {line,n}=examples(key,i+1);
      const {b,target,events}=field();
      const [prev,e,next]=line.slice(0,3).map(s=>spawn(b,s,[9,13]));
      if (key==='addon_critic' || key==='addon_invisible') b.addBuff(target,{key:'def',mods:{defFlat:200},duration:5});
      if (key==='pursuit') hit(b,next,target,target.s.maxHp*.6);
      hit(b,target,prev,6000);
      hit(b,target,next,6000);
      move(b,e); block(b,e,target);
      const before=e.hp;
      hit(b,target,e,1000,'arts');
      const hpLost=before-e.hp;
      block(b,next,target);
      hit(b,e,target);
      hit(b,next,target);
      if(key==='addon_element') b.dealElementDamage({source:e,target,amount:100,element:'burn'});
      let child;
      if (['addon_reborn','budding','addon_times'].includes(key)) {
        child=spawn(b,{...line[1],invasionBonds:{...line[1].invasionBonds,offspring:true}});
        b.emit('enemySpawn',{enemy:child,parent:e,offspringKind:'summon'});
      }
      if (['bloodline','decay','rebirth'].includes(key)) b.kill(e,target);
      if (key==='addon_dot') advance(b,3.2);
      const sum=what=>name=>events.filter(a=>a.effect===name).reduce((n,a)=>n+(a[what]??0),0);
      if(!verify({n,e,prev,next,child,target,hpLost,shield:sum('shield'),damage:sum('damage'),heal:sum('healing')})){
        fail.push(key+' tier '+(i+1)+' '+events.map(a=>[a.effect,a.damage??a.healing??a.shield??a.growth]).join(' '));
      }
      assert.equal(b.errorCount,0,key);
    }
  }
  assert.equal(Object.keys(checks).length,22);
  assert.deepEqual(fail,[]);
});
