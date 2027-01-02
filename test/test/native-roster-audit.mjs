// node test/native-roster-audit.mjs <output.json>
// Each arm uses server-produced spawns and the shipped data source. Inspect combat, not just the text.
import { writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { Blue, Red, rosterFixture } from './native-roster-fixture.mjs';
import { design, advance, hit } from './red-gate-fixture.mjs';

// Direct elemental events expected in this encounter. Conditional effects such as a supply
// wagon's support need a different encounter and are asserted in native-roster.test.mjs.
const expectedElement = new Map(Object.entries({
  neural:'1148_dssbr 1435_dsflys 1234_dsubrl 1439_dslntf 10094_crstf 2009_csaudc 10097_crshd 10098_crhro 10099_crvln',
  erosion:'2021_syfish 2025_syufo 1161_tidmag 1162_magmot 1183_mlasrt',
  apoptosis:'1229_darmy 1275_dwlock_2 1225_dkmage',
  burn:'10054_cjhot 1305_mhslim 10034_cnvsax 10067_ftsjc',
}).flatMap(([element,ids])=>ids.split(' ').map(id=>[id,element])));
const round = n=>Math.round(n*1e4)/1e4;
const {field,deploy,red:attackData,blue:defenseData}=rosterFixture(process.argv[3]);
const rows=[];
function measure(Battle,id,gold){
  const {b,target}=field(Battle);
  const hits=[], deaths=[], children=[], debuffs=new Set(), buffs=new Set(), effects=new Set();
  const e=deploy(b,id,gold,[9,13]);
  assert.ok(e);
  assert.equal(e.invasionBonds?.ruleset,'red-gates');
  const record=attackData.enemies[e.defId];
  const opposite=defenseData.enemies[e.defId];
  assert.ok(record && opposite,e.defId);
  for (const key of ['talents','skills','abilities','stats','applyWay']) assert.deepEqual(record[key],opposite[key],e.defId+' '+key);
  const abilityCount=e.mem.ab?.list?.length||0;
  if (record.abilities.some(a=>a.text==='飞行单位')) assert.ok(e.isFlying,e.defId);
  const start=[e.s.atk,e.s.def,e.s.res,e.s.aspd,e.s.maxHp];
  b.on('damaged',({dmg,source,amount,target:u})=>{
    if(source===e||dmg.credit===e||u.side==='ally'){
      hits.push([round(b.time),u.id,dmg.isAttack?'basic':dmg.tags.join('/'),dmg.element||dmg.type,round(amount)]);
    }
    assert.ok(Number.isFinite(amount),id);
  });
  b.on('enemySpawn',({enemy})=>children.push(enemy.defId));
  b.on('death',({unit,reason})=>deaths.push([unit.defId,reason]));
  b.on('invasionDesignEffect',({name})=>effects.add(name));
  const observe=()=>{
    for(const u of [e,...b.allyUnits]){
      for(const f of u.buffs){
        (u===e?buffs:debuffs).add(f.key);
        for (const [k,v] of Object.entries(f.mods||{})) if(typeof v==='number')assert.ok(Number.isFinite(v),id+' '+f.key+' '+k);
      }
      for(const n of [u.hp,u.s.atk,u.s.def,u.s.res,u.s.aspd,u.s.maxHp])assert.ok(Number.isFinite(n),id+' '+u.defId);
    }
  };
  observe();
  advance(b,1);observe();
  if(e.alive)hit(b,target,e,e.s.maxHp*.56);
  advance(b,1);observe();
  advance(b,5);observe();
  advance(b,6);observe();
  if(e.alive)hit(b,target,e,e.s.maxHp*5);
  advance(b,1.5);observe();
  advance(b,5.5);observe();
  const expected=expectedElement.get(id);
  if(expected) assert.ok(hits.some(h=>h[3]===expected && h[4]>0),e.defId+' missing '+expected);
  return {key:e.defId,abilityCount,start,hits,buffs:[...buffs],debuffs:[...debuffs],children,deaths,effects:[...effects],attacks:e.stats.attacks,alive:e.alive};
}
for(const key of Object.keys(design.traits))for(const gold of [false,true]){
  const id=key.slice(6);
  const blue=measure(Blue,id,gold);
  const red=measure(Red,id,gold);
  assert.deepEqual(blue,red,key+' '+gold);
  rows.push({gold,...blue,base:key});
}
assert.equal(rows.length,374);
assert.equal(new Set(rows.map(x=>x.base)).size,187);
assert.equal(new Set(rows.map(x=>x.key)).size,253);
writeFileSync(process.argv[2],JSON.stringify(rows));
console.log('verified',rows.length,'cards on both engines',new Set(rows.map(r=>r.key)).size,'definitions');
