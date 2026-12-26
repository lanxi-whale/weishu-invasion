import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../bridge/invasion-default.js';
import { compileInvasionData, invasionDesign as design } from '../bridge/invasion-design.js';
import { getVersionData } from '../game/server/data.js';
import { GameData } from '../game/server/match/gamedata.js';
import { invasionBondBalanceCatalog, balancedInvasionBond, invasionEffectSnapshot } from '../bridge/balance-invasion-bonds.js';
import { invasionReportOf } from '../bridge/invasion-report.js';

const traits = Object.values(design.traits), bonds = Object.values(design.bonds);

test('all 187 species have their own observable mechanic, job, growth condition and bond', () => {
  assert.equal(design.ruleset, 'red-gates');
  assert.equal(traits.length, 187);
  for (const key of ['name', 'id', 'desc']) assert.equal(new Set(traits.map(t => t[key])).size, 187);
  assert.equal(new Set(traits.map(t => t.role)).size, 7);
  // A bigger number alone must not distinguish two handoffs.
  const routes = traits.map(t => [t.relay.to, t.relay.effect].join('.'));
  assert.equal(new Set(routes).size, traits.length, 'duplicate relay target and effect');
  for (const key of ['supportText', 'skillText', 'growthText']) {
    assert.equal(new Set(traits.map(t => t[key])).size, traits.length, key);
  }
  // Different percentages or labels on a shared action do not make a new mechanic.
  const shapes = new Map(), actions = new Map();
  for (const [species, t] of Object.entries(design.traits)) {
    const { lesson, relay, skill } = t;
    assert.ok(lesson.cap > lesson.base && lesson.linked > lesson.base && lesson.when, species);
    assert.ok(t.bonds.length && t.bonds.every(id => design.bonds[id].members.includes(species)), species);
    assert.ok(t.desc.includes(design.bonds[t.bonds[0]].name) && t.desc.includes('上限'), species);
    assert.doesNotMatch(t.desc, /叠层|成长点|破绽|undefined|NaN|\{\w+\}/);
    assert.equal(t.growth, undefined, species);
    const signature = JSON.stringify([relay, skill], (_, v) => typeof v === 'number' ? 0 : v);
    assert.ok(relay || skill, species);
    assert.ok(!shapes.has(signature), species + ' repeats ' + shapes.get(signature) + ' ' + signature);
    shapes.set(signature, species);
    const response = [skill.trigger, skill.target, skill.action].join('.');
    assert.ok(!actions.has(response), species + ' repeats the combat action of ' + actions.get(response));
    actions.set(response, species);
  }
});

test('40 families use the same tier words in the editor, popovers, and server values', () => {
  const data = compileInvasionData(getVersionData('act3autochess@V3_1_1'));
  assert.equal(compileInvasionData(data), data);
  assert.deepEqual(['main','minor','addon'].map(k => bonds.filter(b => b.kind === k).length), [8,23,9]);
  const gd = new GameData(data, 'mode_multi_normal');
  const editor = invasionBondBalanceCatalog({ revised: true });
  assert.equal(editor.length, 40);
  assert.equal(invasionReportOf(data).length, 40);
  for (const b of bonds) {
    const entry = editor.find(e => e.id === b.id);
    const rec = gd.bond(b.id);
    assert.ok(rec.noStack && b.stages.length === b.thresholds.length && b.members.length >= b.thresholds.at(-1), b.id);
    assert.ok(entry.fields.every(f => f.label && f.value >= f.min && f.value <= f.max), b.id);
    b.stages.forEach(({ desc }, i) => {
      assert.doesNotMatch(desc, /叠层|破绽|undefined|NaN|\{\w+\}/);
      const key = 'gatePct' + (b.thresholds.length > 1 ? i + 1 : '');
      const changed = balancedInvasionBond(rec, { [key]: 37 });
      assert.ok(changed.stages[i].desc.includes('37%'), b.id);
      assert.equal(invasionEffectSnapshot(b.id, i+1, { [key]: 37 }).gatePct, 37);
    });
  }
  for (const [key,t] of Object.entries(design.traits)) {
    const normal = gd.chess('chess_mon_' + key), gold = gd.chess(normal.goldenId);
    assert.equal(normal.invasionTraitView.role, t.role);
    assert.deepEqual(gold.invasionTraitView, normal.invasionTraitView);
    assert.ok(Object.isFrozen(t));
  }
});

test('balance lab edits an actual stat, clamps bad input and previews the same formation as live waves',async()=>{
  const {createBalanceLab}=await import('../bridge/balance-lab.js');
  const lab=createBalanceLab({revised:true}), options=lab.options();
  const tile=options.monsterMap.tiles.find(t=>t.deploy==='melee');
  const id='chess_mon_enemy_1071_dftman';
  const piece={id,row:tile.row,col:tile.col,trainingValue:7};
  const setup={mapId:options.maps[0].id,monsterMapId:options.monsterMap.id,seed:93, round:3,monsters:[piece],operators:[]};
  const s=lab.create(setup);
  assert.equal(s.spawnPlan[0].rules.trained,7);
  assert.equal(s.spawnPlan[0].rules.plan.index,1);
  assert.equal(s.monsterPreviews[0].invasion.trained,7);
  assert.ok(s.monsterPreviews[0].effects.some(e=>e.key==='redGate' && e.changes.res===7));
  lab.close(s);
  assert.throws(()=>lab.create({...setup,monsters:[{...piece,trainingValue:13}]}));
});
