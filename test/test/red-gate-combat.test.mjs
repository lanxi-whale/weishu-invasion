import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Blue, Red, design, field, entries, spawn, hit, advance } from './red-gate-fixture.mjs';

for(const Battle of [Blue,Red]) {
  const side=Battle===Blue?'defender':'attacker';
  test(side+' resolves a unique personal action once per source and records real damage, without old weakness',()=>{
    const {b,events,target}=field(Battle);
    const [s]=entries([['1071_dftman']]);
    const first=spawn(b,s),second=spawn(b,s);
    const before = target.hp;
    hit(b,first,target);hit(b,second,target);
    assert.equal(before-target.hp,200+first.s.res*11);
    assert.equal(b.invasionGrowthCredits.size,1);
    assert.equal(events.filter(e=>e.effect==='异铁短刀' && e.damage>0).length,1);
    assert.ok(!target.buffs.some(b=>b.key.includes('weakness')));
    assert.equal(b.errorCount,0);
  });
  test(side+' native seal children trigger the source card only; leaking never counts as death',()=>{
    const {b,events,target}=field(Battle);
    const [s,s2]=entries([['1195_sfyin'],['1021_bslime',8]]);
    const source=spawn(b,s,[9,14],true), escape=spawn(b,s2);
    b.kill(source,target);
    b.leak(escape);
    advance(b,.4);
    assert.ok(events.some(e=>e.effect==='成双落印' && e.action==='haste'));
    assert.deepEqual([...b.invasionGrowthCredits.values()],[{uid:1,seat:'red',traitId:design.traits.enemy_1195_sfyin.id}]);
  });
  test(side+' a live primary/minor/addon handoff activates speed only after the recipient hits',()=>{
    const {b,target}=field(Battle);
    const waves=entries([['1195_sfyin'],['1007_slime',8],['1197_sfshu',8,13],['1199_sfjin',11],['1305_mhslim',10,13],['1021_bslime',9,13]]);
    const u=spawn(b,waves[1]);
    assert.ok(u.invasionBonds.plan.gifts.charge);
    const n=u.s.aspd;
    hit(b,u,target);
    assert.equal(u.s.aspd,n+12);
    hit(b,u,target);
    assert.equal(u.s.aspd,n+12);
    assert.equal(b.errorCount,0);
  });
}
test('a queued legacy boon awaits a later card and cannot jump gates or owners',()=>{
  const {b,target}=field();
  const [s,next,other]=entries([['10156_mncrer'],['1360_dfello',8],['1172_dugago',8,13]]);
  const first=spawn(b,s);b.kill(first,target);
  const after=spawn(b,next),outsider=spawn(b,other);
  assert.equal(after.s.atk,next.stats.atk+s.stats.atk*.16);
  assert.equal(outsider.s.atk,other.stats.atk);
  assert.equal(b.errorCount,0);
});
for (const Battle of [Blue,Red]) for (const already of [0,1,2]) {
  test((Battle===Blue?'defense':'invasion')+' bequest to a whole unit, '+already+' bodies already present',()=>{
    const {b,target}=field(Battle);
    const [s,next,other]=entries([['10156_mncrer'],['1360_dfello',8],['1172_dugago',8,13]]);
    const first=spawn(b,s), sibling=spawn(b,s);
    const bodies=Array.from({length:already},()=>spawn(b,next));
    b.kill(first,target);
    assert.equal(sibling.s.atk,s.stats.atk);
    const outsider=spawn(b,other);
    for(let i=already;i<2;i++) bodies.push(spawn(b,next));
    b.kill(sibling,target);
    assert.ok(bodies.every(u=>u.s.atk===next.stats.atk+s.stats.atk*.16));
    assert.equal(outsider.s.atk,other.stats.atk);
    advance(b,8.15);
    assert.ok(bodies.every(u=>u.s.atk===next.stats.atk));
    assert.equal(b.errorCount,0);
  });
}
for(const Battle of [Blue,Red]) {
  test((Battle===Blue?'defense':'invasion')+' grants attack speed to the whole unit on its FIRST hit',()=>{
    const {b,target}=field(Battle);
    const waves=entries([['1195_sfyin'],['1007_slime',8],['1197_sfshu',8,13],['1199_sfjin',11],['1305_mhslim',10,13],['1021_bslime',9,13]]);
    const s=waves[1];
    const a=spawn(b,s);
    const original=a.s.aspd;
    hit(b,a,target);
    const sibling=spawn(b,s);
    const other=spawn(b,waves[0]);
    assert.equal(sibling.s.aspd,original+12);
    hit(b,sibling,target);
    assert.equal(a.s.aspd,original+12);
    assert.equal(sibling.s.aspd,original+12);
    assert.equal(other.s.aspd,waves[0].stats.aspd);
    advance(b,6.2);
    assert.equal(a.s.aspd,original);
    assert.equal(sibling.s.aspd,original);
    assert.equal(b.errorCount,0);
  });
  test((Battle===Blue?'defense':'invasion')+' backward shield visits both members of the previous unit and no same-unit sibling',()=>{
    const {b,target}=field(Battle);
    const [front,back]=entries([['1071_dftman'],['1046_agent',8]]);
    back.invasionBonds.values={mon_v2_escort:{gatePct:9}};
    back.invasionBonds.tiers={mon_v2_escort:1};
    const first=spawn(b,front),second=spawn(b,front);
    const donor=spawn(b,back),sibling=spawn(b,back);
    hit(b,target,donor);
    hit(b,target,sibling);
    assert.equal(donor.s.shield,0);
    assert.equal(sibling.s.shield,0);
    for (const e of [first,second]) assert.equal(e.s.shield,donor.s.maxHp*.09);
    assert.equal(b.errorCount,0);
  });
}
test('two independent monsters ignite an ember once, extras never trigger other traits',()=>{
  const {b,events,target}=field();
  const [one,two]=entries([['10065_ftzlc'],['10067_ftsjc',8],['1270_nhstlk',9]]);
  const a=spawn(b,one),c=spawn(b,two);
  hit(b,a,target);hit(b,a,target);
  assert.ok(!events.some(e=>e.effect==='余火' && e.damage));
  hit(b,c,target);
  assert.ok(events.some(e=>e.effect==='余火' && e.damage));
  assert.equal(b.errorCount,0);
});

test('a delayed shell only credits its real impact, never the launch or a miss',()=>{
  const [s]=entries([['1112_emppnt']]);
  const {b,target,events}=field();
  const gun=spawn(b,s,[9,14],true);
  advance(b,1);
  assert.equal(b.invasionGrowthCredits.size,0);
  advance(b,7);
  assert.equal(b.invasionGrowthCredits.size,1);
  assert.ok(events.some(a=>a.effect==='炮火坐标'&&a.action==='expose'&&a.target===target.id));
  assert.ok(events.find(a=>a.effect==='炮火坐标').at>=3);
  assert.equal(gun.invasionBonds.sourceUid,1);
});
test('a scout crossing the two-tile threshold in empty space saves its single mark for first contact',()=>{
  const [s]=entries([['1005_yokai']]);
  const {b,events}=field();
  const e=spawn(b,s,[9,17]);
  b.emit('invasionRouteMove',{enemy:e,fromX:e.x+2,fromY:e.y,distance:2});
  assert.equal(events.filter(a=>a.action==='expose').length,0);
  assert.equal(b.invasionGrowthCredits.size,0); // growth requires another tile
  advance(b,14);
  assert.equal(b.invasionGrowthCredits.size,1);
  assert.equal(events.filter(a=>a.action==='expose').length,1);
});
