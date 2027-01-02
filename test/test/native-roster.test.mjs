import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Blue, Red, field, deploy } from './native-roster-fixture.mjs';
import { advance, hit } from './red-gate-fixture.mjs';
import { chessRec, flatStage } from '../game_ops/test/helpers/battleHarness.js';
import { DataSource } from '../game_ops/server/sim/simdata.js';

const close = (a, b) => assert.ok(Math.abs(a-b)<1e-5, a+' != '+b);
function platformField(Battle) {
  const stats = { maxHp:50000, blockCnt:0, atk:0, def:0, res:0 };
  const floor=chessRec({id:'floor',stats,skill:null});
  const platform=chessRec({id:'platform',profession:'SNIPER',stats,skill:null});
  const data=new DataSource({chess:{floor,platform}},field(Battle).b.data);
  const row=[...flatStage().rows[9]]; row[11]='h';
  const stage=flatStage({rows:{9:row.join('')}});
  const b=new Battle({data,stage,rect:{r0:9,r1:12,c0:0,c1:20},timeLimit:40,autoFinish:false,
    players:[{playerId:'ops',coords:'field',units:[
      {uid:1,chessId:'floor',row:9,col:12},{uid:2,chessId:'platform',row:9,col:11},
    ]}]});
  b.start();
  return b;
}

for (const [side, Battle] of [['盟约',Blue], ['侵略',Red]]) {
  for (const gold of [false,true]) {
    const grade = gold ? '金' : '普通';
    test(side+grade+' 纤核漂游者优先高台，每次普攻附加15%神经，额外法伤不重复触发',()=>{
      const b=platformField(Battle);
      const e=deploy(b,'1435_dsflys',gold,[9,13]);
      const [low,high]=b.allyUnits;
      const shots=[];
      b.on('damaged',c=>{if(c.source===e&&c.dmg.isAttack)shots.push(c.target.tileC);});
      advance(b,5);
      assert.deepEqual(shots,[11,11]);
      close(high.elem.neural,e.s.atk*.30);
      close(high.elem.erosion,0);
      close(low.elem.neural,0);
      close(high.s.maxHp-high.hp,2.48*e.s.atk);
      b.addBuff(high,{key:'hide',flags:{stealth:true},duration:5});
      advance(b,3.6);
      assert.equal(shots.at(-1),12);
      close(low.elem.neural,e.s.atk*.15);
    });
    test(side+grade+' 冰爆源石虫死亡延时爆炸，沉默时不爆',()=>{
      for(const muted of [false,true]){
        const {b,target}=field(Battle);
        const e=deploy(b,'1067_snslime',gold);
        if(muted)b.applyStatus(e,'silence',{duration:3});
        const hp=target.hp;
        b.kill(e,target);
        advance(b,.8);
        assert.equal(target.hp,hp);
        advance(b,.4);
        close(hp-target.hp,muted?0:e.s.atk*2);
        assert.equal(!!target.findBuff('cold'),!muted);
      }
    });
  }
  test(side+' 雪怪小队只对冻结目标增伤，不强化单层寒冷',()=>{
    const {b,target}=field(Battle);
    const e=deploy(b,'1064_snsbr');
    for(const expected of [100,100,150]){
      const hp=target.hp;
      hit(b,e,target,100,'phys');
      close(hp-target.hp,expected);
      b.applyStatus(target,'cold',{duration:5,source:e});
    }
  });
  test(side+' 骨海漂流体仍附加20%侵蚀，底海滑动者仍附加15%神经',()=>{
    const {b,target}=field(Battle);
    const fish=deploy(b,'2021_syfish'),slider=deploy(b,'1148_dssbr');
    hit(b,fish,target);hit(b,slider,target);
    close(target.elem.neural,slider.s.atk*.15);
    close(target.elem.erosion,fish.s.atk*.2);
  });
}

for (const [side,Battle] of [['盟约',Blue],['侵略',Red]]) {
  test(side+' 骸骨卫士长受到伤害后削弱来源5秒，同一目标不刷新',()=>{
    const {b,target}=field(Battle);
    const e=deploy(b,'1363_spnshd_2');
    const base=target.s.aspd;
    hit(b,target,e);
    assert.equal(target.s.aspd,base-40-24); // 原生削速和首击触发的骨墙残响各一次
    advance(b,3);hit(b,target,e);
    advance(b,2.1);assert.equal(target.s.aspd,base);
  });
  test(side+' 沸血骑士精锐每次友军阵亡获得10%攻击、5攻速，最多十层',()=>{
    const {b,target}=field(Battle);
    const e=deploy(b,'1103_wdkght_2');
    const {atk,aspd}=e.s;
    for(let i=1;i<=11;i++){
      b.kill(deploy(b,'1007_slime'),target);
      close(e.s.atk,atk*(1+Math.min(i,10)*.1));
      close(e.s.aspd,aspd+Math.min(i,10)*5);
    }
  });
  test(side+' 两种锋盔骑士选未削弱的最高攻干员，最终攻击减半',()=>{
    const {b,target,other}=field(Battle);
    for(const [op,n] of [[target,500],[other,400]])b.addBuff(op,{key:'probe',mods:{atkFlat:n,atkPct:.5},persist:true});
    for(const k of ['1104_lfkght_3','1104_lfkght'])deploy(b,k,false,[9,13]);
    advance(b,10.2);
    close(target.s.atk,375);close(other.s.atk,600);
    advance(b,15);
    close(target.s.atk,375);close(other.s.atk,300);
  });
  test(side+' 锋盔学徒重生一次，五秒后回满',()=>{
    const {b,target}=field(Battle);
    const e=deploy(b,'1104_lfkght');
    hit(b,target,e,e.s.maxHp*5);
    assert.ok(e.alive&&e.s.flags.invulnerable);
    advance(b,5.2);
    close(e.hp,e.s.maxHp);
    hit(b,target,e,e.s.maxHp*5);
    assert.ok(!e.alive);
  });
  test(side+' 炫目刀技厨师只给附近地面敌人提供法抗和攻速，离开或死亡后撤销',()=>{
    const {b,target}=field(Battle);
    const friend=deploy(b,'1007_slime'),air=deploy(b,'1435_dsflys');
    const far=deploy(b,'1007_slime',false,[9,18]);
    const initial=[friend,air,far].map(e=>[e.s.aspd,e.s.res]);
    const cook=deploy(b,'10229_agactr_2');
    advance(b,.25);
    assert.deepEqual([friend.s.aspd,friend.s.res],[initial[0][0]+50,initial[0][1]+25]);
    assert.deepEqual([air.s.aspd,air.s.res],initial[1]);
    assert.deepEqual([far.s.aspd,far.s.res],initial[2]);
    b.kill(cook,target);
    advance(b,.3);
    assert.deepEqual([friend.s.aspd,friend.s.res],initial[0]);
  });
  test(side+' 搏命两形态光环只减免物理和法术伤害，可叠加',()=>{
    const {b,target}=field(Battle);
    const e=deploy(b,'1007_slime',false,[9,12],{maxHp:50000,def:0,res:0});
    const a=deploy(b,'10196_ubba');
    const check=(type,n)=>{
      const hp=e.hp;
      hit(b,target,e,1000,type);
      close(hp-e.hp,n);
    };
    check('phys',750);check('arts',750);check('true',1000);
    deploy(b,'10196_ubba',true);
    check('phys',562.5);b.kill(a,target);
    check('arts',750);
  });
  test(side+' 所有四种重生造物受到补给车影响，集恨者共计四只，补给失效后恢复',()=>{
    const {b,target}=field(Battle);
    const lord=deploy(b,'1226_dklord');
    const atk=lord.s.atk;
    const kids=['1220_dzoms','1220_dzoms_2','1221_dzomg','1221_dzomg_2'].map(k=>
      b.spawnEnemy('enemy_'+k,{sourcePlayerId:'red',pos:[9,12],route:{start:[9,12],end:[9,2],motion:'WALK',checkpoints:[]}}));
    const base=kids.map(x=>x.s.atk);
    const a=deploy(b,'1224_dsuply'),d=deploy(b,'1224_dsuply',true);
    advance(b,.25);
    close(lord.s.atk,atk*1.6);
    const gauge=target.elem.apoptosis;
    kids.forEach((e,i)=>{close(e.s.atk,base[i]*1.2);hit(b,e,target);});
    close(target.elem.apoptosis-gauge,base.reduce((s,v)=>s+v,0)*1.2*.1);
    b.kill(a,target);b.applyStatus(d,'silence',{duration:2});
    advance(b,.35);
    kids.forEach((e,i)=>close(e.s.atk,base[i]));
    const now=target.elem.apoptosis;
    hit(b,kids[0],target);
    close(target.elem.apoptosis,now);
  });
  test(side+' 弧光镜卫从第二次受伤才降低抗性',()=>{
    const {b,target}=field(Battle);
    const e=deploy(b,'1329_cbshld');
    const {def,res}=e.s;
    hit(b,target,e);close(e.s.def,def);close(e.s.res,res);
    hit(b,target,e);close(e.s.def,def-100);close(e.s.res,res-4);
  });
  test(side+' 量变之械被沉默时首击不翻倍，也消耗本次机会',()=>{
    const {b,target}=field(Battle);
    const e=deploy(b,'9028_acfncb');
    b.applyStatus(e,'silence',{duration:3});
    const damage=[];
    b.on('damaged',({dmg,amount})=>{if (dmg.isAttack)damage.push(amount);});
    hit(b,e,target,100,'phys');
    assert.deepEqual(damage,[100]);
    b.removeStatus(e,'silence');
    hit(b,e,target,100,'phys');
    assert.deepEqual(damage,[100,100]);
    const second=deploy(b,'9028_acfncb');
    hit(b,second,target,100,'phys');
    assert.deepEqual(damage,[100,100,200]);
  });
}

for (const [side,Battle] of [['盟约',Blue],['侵略',Red]]) {
  test(side+' 源石虫系列延时爆炸可被沉默，污染使枯朽前锋普攻转法术',()=>{
    for(const [id,scale] of [['1021_bslime',4],['1424_lrboom',3.5]]){
      const {b,target}=field(Battle);
      const e=deploy(b,id);
      const damage=[];
      b.on('damaged',c=>{if(c.target===target&&c.dmg.type==='phys')damage.push(c.amount);});
      b.kill(e,target);
      advance(b,.75);
      assert.equal(damage.length,0);
      advance(b,.4);
      assert.deepEqual(damage,[e.s.atk*scale]);
      const v=deploy(b,'1422_lrsldr');
      const school=[];
      b.on('damaged',c=>{if(c.source===v&&c.dmg.isAttack)school.push(c.dmg.type);});
      hit(b,v,target,100,'phys');
      assert.deepEqual(school,[id==='1424_lrboom'?'arts':'phys']);
    }
  });
  test(side+' 法骸手中没有涡流时不凭空放法球，拾取后才消耗一个',()=>{
    const {b}=field(Battle);
    const e=deploy(b,'1431_lrmzrd',false,[12,17]);
    advance(b,.3);
    assert.equal(e.mem.regFrags?.length??0,0);
    const vortex=deploy(b,'1428_lrsoul',false,[e.y,e.x]);
    advance(b,.4);
    assert.equal(vortex.removeReason,'soulPickup');
    assert.equal(e.mem.regFrags?.length,1);
    assert.equal(b._invasionDesign.entityState(e).soulCount,0);
  });
  test(side+' 孽生者未受伤前不攻击，受伤后加速、触发神经毒素，重叠取最高',()=>{
    const {b,target}=field(Battle);
    const e=deploy(b,'1439_dslntf');
    const speed=e.s.moveSpeed;
    advance(b,2);
    assert.equal(e.stats.attacks,0);
    const elite=deploy(b,'1439_dslntf',true);
    hit(b,target,e);hit(b,target,elite);
    close(e.s.moveSpeed,speed*5);
    const before=target.elem.neural;
    advance(b,1.05);
    close(target.elem.neural-before,elite.s.atk*.10);
  });
  test(side+' 烹泉爆炸削速受抵抗影响',()=>{
    const {b,target,other}=field(Battle);
    b.applyStatus(target,'resist',{duration:20,value:.5});
    const e=deploy(b,'1203_sfhu');
    b.kill(e,target);
    advance(b,.2);
    close(target.findBuff('ab:teaBoom:'+e.id).timeLeft,7.3);
    assert.equal(target.s.aspd,38); // 碎瓷沸汤 -22 与爆炸 -40 同时生效
    advance(b,4);
    assert.equal(target.s.aspd,60);
    advance(b,4);
    assert.equal(target.s.aspd,100);
    assert.equal(other.s.aspd,60);
  });
  for(const gold of [false,true]){
    const grade=gold?'金':'普通';
    test(side+grade+' 喷射罐四秒内三段法伤，三秒冷却，击倒附加寒冷',()=>{
      const {b,target}=field(Battle);
      const e=deploy(b,'1385_winbom',gold);
      const blasts=[];
      b.on('damaged',c=>{if(c.source===e&&c.dmg.type==='arts'&&c.target===target)blasts.push(c.amount);});
      advance(b,4.2);
      assert.deepEqual(blasts,Array(3).fill(e.s.atk));
      advance(b,2.5);
      assert.equal(blasts.length,3);
      b.kill(e,target);
      assert.equal(blasts.length,4);
      assert.ok(target.findBuff('cold'));
    });
    test(side+grade+' 冰原卫法者延时炸到双方，只上一次寒冷',()=>{
      const {b,target}=field(Battle);
      const e=deploy(b,'1191_krgrg',gold);
      const other=deploy(b,'1007_slime',false,[9,12],{maxHp:50000,res:0});
      const hp=other.hp;
      other.profile.noAttack=true;
      b.kill(e,target);
      advance(b,1);
      assert.equal(target.hp,target.s.maxHp);
      advance(b,.3);
      close(hp-other.hp,e.s.atk*(gold?1.5:1.3));
      assert.ok(target.findBuff('cold')&&other.findBuff('cold'));
      assert.ok(!target.s.flags.freeze);
    });
    test(side+grade+' 投石机首发150%法术十字溅射，之后转物理近战',()=>{
      const {b,target}=field(Battle);
      const e=deploy(b,'1388_wingnt',gold,[9,12]);
      const shots=[];
      b.on('damaged',c=>{if(c.source===e&&!c.dmg.tags.includes('invasionDesignExtra'))shots.push([c.target.id,c.dmg.type,c.amount]);});
      advance(b,2);
      assert.deepEqual(shots.sort(),b.allyUnits.map(a=>[a.id,'arts',e.s.atk*1.5]).sort());
      advance(b,4);
      assert.deepEqual(shots.at(-1),[target.id,'phys',e.s.atk]);
    });
  }
  test(side+' 不眠雪山对周围目标造成法术溅射，坐定后击碎冻结',()=>{
    const {b,target,other}=field(Battle);
    const e=deploy(b,'9024_acsgnt');
    b.applyStatus(target,'freeze',{duration:15});
    advance(b,2.5);
    close(target.s.maxHp-target.hp,e.s.atk*3.5);
    close(other.s.maxHp-other.hp,e.s.atk);
    assert.ok(!target.s.flags.freeze);
    assert.equal(e.s.moveSpeed,0);
  });
}

for (const [side,Battle] of [['盟约',Blue],['侵略',Red]]) {
  test(side+' 灵幛在污染区能直接选到另一块污染区内的干员，不波及区外干员',()=>{
    const {b,target}=field(Battle);
    for (const col of [12,17]) b.kill(deploy(b,'1424_lrboom',false,[9,col]),target);
    const shroud=deploy(b,'1427_lrnazg',false,[9,17],{moveSpeed:0});
    const victims=[];
    b.on('damaged',c=>{if(c.source===shroud&&c.dmg.isAttack)victims.push(c.target.id);});
    advance(b,3.5);
    assert.ok(victims.length>0);
    assert.deepEqual([...new Set(victims)],[target.id]);
  });
  test(side+' 奇美拉受污染后让身旁前锋转法伤，死亡后光环消失',()=>{
    const {b,target}=field(Battle);
    b.kill(deploy(b,'1424_lrboom',false,[9,12]),target);
    const chimera=deploy(b,'1425_lrcmra');
    const v=deploy(b,'1422_lrsldr',false,[9,11]);
    advance(b,.3);
    const hits=[];
    b.on('damaged',c=>{if(c.source===v&&c.dmg.isAttack)hits.push(c.dmg.type);});
    hit(b,v,target,100,'phys');
    b.kill(chimera,target);
    hit(b,v,target,100,'phys');
    assert.deepEqual(hits,['arts','phys']);
  });
  test(side+' 宿主士兵和重装士兵按图鉴数值每秒自愈',()=>{
    for (const [key,rate] of [['1043_zomsbr',80],['1061_zomshd',200]]){
      const {b,target}=field(Battle);
      const e=deploy(b,key);
      hit(b,target,e,1100);
      const hp=e.hp;
      advance(b,1);
      close(e.hp-hp,rate);
    }
  });
}

for (const [side,Battle] of [['盟约',Blue],['侵略',Red]]) {
  test(side+' 纤核漂游者能打满神经条，触发真实伤害与晕眩',()=>{
    const {b,target}=field(Battle);
    const e=deploy(b,'1435_dsflys');
    const hp=target.hp;
    for(let i=0;i<14;i++)hit(b,e,target,10,'phys');
    close(target.elem.neural,945);
    assert.ok(!target.s.flags.stun);
    hit(b,e,target,10,'phys');
    assert.equal(target.s.flags.stun,true);
    close(hp-target.hp,1150);
    close(target.findBuff('stun').timeLeft,10);
  });
  test(side+' 弦从本路召唤余音，断弦之奏能打出凋亡损伤',()=>{
    const {b,target}=field(Battle);
    const string=deploy(b,'9022_acdumm',false,[9,12],{moveSpeed:0});
    const bursts=[];
    b.on('damaged',c=>{if(c.source===string&&c.target===target&&c.dmg.type==='element')bursts.push(c.dmg.element);});
    advance(b,39);
    assert.ok(string.s.flags.invulnerable);
    assert.equal(b.enemies.length,1);
    advance(b,2);
    const echo=b.enemies.find(u=>u.defId==='enemy_9023_acdums');
    assert.ok(echo);
    assert.deepEqual(bursts,['apoptosis']);
    assert.equal(echo.sourcePlayerId,string.sourcePlayerId);
    assert.equal(echo.ownerId,string.ownerId);
    assert.equal(echo.invasionBonds.gate,string.invasionBonds.gate);
    assert.ok(echo.invasionBonds.offspring);
  });
  test(side+' 集团军中坚盾卫实际有嘲讽，御4为附近地面单位加防',()=>{
    const {b}=field(Battle);
    const guard=deploy(b,'10124_uashld_2');
    assert.ok(guard.s.taunt>0);
    const def=guard.s.def;
    const drone=deploy(b,'1017_defdrn');
    advance(b,.5);
    assert.ok(guard.s.def>def);
    b.kill(drone,guard);
    advance(b,1);
    assert.equal(guard.s.def,def);
  });
}

import { VERSIONS } from '../game/shared/versions.js';
import { rosterFixture } from './native-roster-fixture.mjs';

test('六个赛季都保留原数值，缺失的集恨、眩晕、灼燃参数在两端补齐',()=>{
  for(const {id} of VERSIONS) {
    const kit=rosterFixture(id);
    for(const Battle of [Blue,Red]) {
      for (const gold of [false,true]) {
        const {b,target}=kit.field(Battle);
        const lord=kit.deploy(b,'1226_dklord',gold);
        const atk=lord.s.atk;
        b.spawnEnemy('enemy_1220_dzoms',{sourcePlayerId:'red',pos:[9,12],route:{start:[9,12],end:[9,2],motion:'WALK',checkpoints:[]}});
        advance(b,.2);
        close(lord.s.atk,atk*(gold?1.25:1.15));
        const f=kit.deploy(b,'10067_ftsjc',gold);
        hit(b,f,target,100,'arts');
        close(target.elem.burn,f.s.atk*.25);
        const punisher=kit.deploy(b,'1362_dfat',gold);
        assert.equal(punisher.mem.ab.sk.StunAttack.bb.stun,4);
        const n=kit.deploy(b,'1439_dslntf');
        close(n.mem.ab.t['1.ep_damage_ratio'],id.startsWith('act1') ? .1 : .05);
      }
    }
  }
});
