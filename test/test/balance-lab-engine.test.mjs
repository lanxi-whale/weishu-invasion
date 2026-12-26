import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createBalanceStore } from '../bridge/balance-store.js';
import { createRoundScalingStore } from '../bridge/round-scaling.js';
import { createBalanceLab } from '../bridge/balance-lab.js';
import { gateEntryTime } from '../game/server/match/monsterWave.js';
import { getVersionData } from '../game_ops/server/data.js';
import { DIY_TIERS, diyPool, diyRecord, diySlotIds } from '../game_ops/shared/diy.js';
import { LOBBY_DEFAULT_VERSION } from '../game_ops/shared/versions.js';
import { KITTED_CHARS } from '../game_ops/server/sim/content/kits/index.js';

const mapId = 'act3autochess_m01';
const operator = { id: 'chess_char_1_01_a', row: 9, col: 3, dir: 'RIGHT' };
const monster = { id: 'chess_mon_enemy_1166_dusbr', row: 9, col: 4 };
const setup = { mapId, round: 1, seed: 7, operators: [operator], monsters: [monster] };

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sp-balance-lab-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const balances = createBalanceStore({ overrideFile: join(dir, 'balance.json') });
  const scaling = createRoundScalingStore({ overrideFile: join(dir, 'round.json') });
  const lab = createBalanceLab({ readBalance: balances.read, readScaling: scaling.read });
  return { lab, balances, scaling };
}

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.000001, `${actual} vs ${expected}`);
function reconciles(unit) {
  for (const [k, value] of Object.entries(unit.final)) {
    const sum = unit.effects.reduce((total, effect) => total + (effect.changes[k] ?? 0), unit.base[k]);
    near(sum, value);
  }
}

test('a custom formation uses current normal stages, real placement rules and both recruitable rosters', t => {
  const { lab } = fixture(t);
  const options = lab.options();
  assert.deepEqual(options.maps.map(s => s.id.slice(-2)), ['01','02','03','04','05','06','09','10','11','12']);
  const first = options.maps[0];
  assert.equal(first.tiles.length, 44);
  assert.equal(first.tiles.find(tile => tile.row === 9 && tile.col === 2).special, 'end');
  assert.equal(first.tiles.find(tile => tile.row === 10 && tile.col === 5).deploy, null);
  assert.ok(options.operators.find(p => p.id === operator.id).portraitUrl.startsWith('/assets/'));
  assert.ok(options.monsters.find(p => p.id === monster.id).advancedId);
  for (const map of options.maps) {
    const s = lab.create({ mapId: map.id, round: 1, operators: [], monsters: [] });
    assert.equal(s.tick, 0);
    assert.equal(s.mapId, map.id);
    lab.close(s);
  }
  for (const bad of [
    { mapId: 'act3autochess_escaped_single' }, { round: 0 },
    { operators: [{ ...operator, row: 8 }] }, { monsters: [{...monster, id: '__proto__'}] },
    { monsters: [{ ...monster, col: 3 }] }, { operators: [{ ...operator, col: 0 }] },
    { operators: [{ ...operator, dir: 'SIDEWAYS' }] }, { monsters: [{ ...monster, advanced: 'false' }] },
  ]) assert.throws(() => lab.create({ ...setup, ...bad }), { code: 'BALANCE_LAB_INVALID' });
});

test('operators equip their own skill and publish native field frames and timed events exactly once per step', t => {
  const { lab } = fixture(t);
  const card = lab.options().operators.find(r => r.id === operator.id);
  assert.deepEqual(card.skills.map(s => s.index), [0, 1]);
  const other = { ...operator, row: 10, col: 4, advanced: true, skillIndex: 1 };
  const initial = lab.create({ ...setup, operators: [{ ...operator, skillIndex: 0 }, other] });
  const { field, snapshot } = initial.presentation;
  assert.equal(snapshot.gt, 0);
  assert.deepEqual(field.units.filter(u => u.kind === 'op').map(u => u.skillIndex), [0, 1]);
  assert.deepEqual(initial.units.filter(u => u.side === 'operator').map(u => u.model.skillIndex), [0, 1]);
  assert.throws(() => lab.create({ ...setup, operators: [{ ...operator, skillIndex: 77 }] }), { code: 'BALANCE_LAB_INVALID' });
  let frame = initial;
  const seen = new Set();
  for (let i = 0; i < 5 && !frame.finished; i++) {
    const step = { sessionId: frame.sessionId, fromTick: frame.tick, ticks: 30 };
    frame = lab.step(step);
    assert.deepEqual(lab.step(step).presentation, frame.presentation);
    for (const { gt, ev } of frame.presentation.events) {
      assert.ok(gt > step.fromTick / 30 && gt <= frame.time + 1e-6);
      for (const [tag] of ev) seen.add(tag);
    }
  }
  assert.ok(seen.has('atk') && seen.has('dmg'), [...seen].join(', '));
});

test('every self-select operator has one bond-filterable card, and deployed picks keep their own skills and bonds', t => {
  const { lab } = fixture(t);
  const options = lab.options(), data = getVersionData(options.version);
  const expected = new Set(DIY_TIERS.flatMap(tier => diyPool(tier, { data, kitted: KITTED_CHARS })));
  const cards = options.operators.filter(card => card.tier == null);
  assert.equal(cards.length, expected.size);
  assert.deepEqual(new Set(cards.map(card => card.charId)), expected);
  for (const card of cards) {
    assert.deepEqual(card.bonds, data.backups.diy.operators[card.charId].bonds.map(id => data.bonds[id].name));
    assert.ok(card.portraitUrl && card.advancedPortraitUrl && card.advancedId);
  }
  const cardOf = name => cards.find(card => card.name === name);
  const chen = cardOf('陈'), blaze = cardOf('煌'), proto = cardOf('郁金香');
  assert.deepEqual(chen.skills.map(s => s.index), [0, 1, 2]);
  assert.deepEqual(proto.advancedSkills.map(s => s.index), [2]);
  const hoshiguma = cardOf('星熊');
  const pieces = [[chen, 9, 3, 0], [blaze, 9, 4, 1], [chen, 10, 4, 1], [proto, 12, 4, 2], [hoshiguma, 11, 3, 2]];
  const operators = pieces.map(([card, row, col, skillIndex], i) => ({
    id: card.id, row, col, skillIndex, advanced: i % 2 === 0, items: i === 0 ? ['chess_item_1_05_e_a'] : [],
  }));
  const initial = lab.create({ mapId, operators, monsters: [{ ...monster, row: 12, col: 8 }] });
  const field = initial.presentation.field.units.filter(u => u.kind === 'op');
  for (const [i, [card, , , skillIndex]] of pieces.entries()) {
    const u = field[i];
    assert.equal(u.diy.charId, card.charId);
    assert.equal(u.diy.skillIndex, skillIndex);
    const official = diyRecord(u.defId, u.diy, { data });
    assert.ok(official);
    assert.equal(u.spine, official.assets.spine);
    assert.equal(initial.units[i].model.skillIndex, skillIndex);
    assert.equal(initial.units[i].base.atk, diyRecord(diySlotIds(data)[0], u.diy, { data }).stats.atk);
  }
  assert.deepEqual(field[0].items, ['chess_item_1_05_e_a']);
  const uniquePicks = [chen, blaze, proto, hoshiguma];
  const bond = chen.bonds.find(b => blaze.bonds.includes(b));
  assert.equal(initial.bonds.operators.find(b => b.name === bond)?.count, uniquePicks.filter(c => c.bonds.includes(bond)).length);
  assert.equal(lab.step({ sessionId: initial.sessionId, ticks: 60 }).simErrors, 0);
  assert.throws(() => lab.create({ mapId, operators: [{ ...operators[3], skillIndex: 0 }] }), { code: 'BALANCE_LAB_INVALID' });
});

test('carried equipment changes the preview and the fight with the selected skill still equipped', t => {
  const { lab } = fixture(t);
  const solvent = 'chess_item_1_05_e_a', shield = 'chess_item_1_02_e_b';
  const create = items => lab.create({ ...setup, operators: [{ ...operator, skillIndex: 1, items }] });
  const plain = create([]), armed = create([solvent, shield]);
  const op = armed.units[0], base = plain.units[0];
  assert.deepEqual(armed.presentation.field.units[0].items, [solvent, shield]);
  assert.deepEqual(op.items, [solvent, shield]);
  assert.equal(op.model.skillIndex, 1);
  assert.deepEqual(op.base, base.base);
  near(op.final.atk, base.final.atk * 1.4);
  near(op.final.def, base.final.def * 1.35);
  assert.ok(op.effects.some(e => e.label === '源石溶剂' && e.changes.atk > 0));
  assert.ok(op.effects.some(e => e.label === '坚守盾牌' && e.changes.def > 0));
  reconciles(op);
  const advance = frame => lab.step({ sessionId: frame.sessionId, fromTick: 0, ticks: 60 });
  const next = advance(armed), control = advance(plain);
  assert.equal(next.simErrors, 0);
  assert.ok(next.units[0].hp < op.hp, 'the solvent drains its wearer during battle');
  assert.ok(next.units.find(u => u.side === 'monster').hp < control.units.find(u => u.side === 'monster').hp,
    'equipment boosts real attack damage');
  reconciles(next.units[0]);
});

test('the equipment catalogue and formation enforce the current operator slots and carry restrictions', t => {
  const { lab } = fixture(t);
  const { equipment, equipPerChess } = lab.options();
  const hammer = 'chess_item_1_01_e_a', eliteHammer = 'chess_item_1_01_e_b', coin = 'chess_item_1_03_e_a';
  assert.equal(equipPerChess, 2);
  assert.ok(equipment.some(i => i.id === hammer && !i.advanced));
  assert.ok(equipment.some(i => i.id === eliteHammer && i.advanced));
  assert.ok(equipment.some(i => i.id === 'chess_item_6_06_e_a'), 'a fused item can be tested directly');
  assert.ok(!equipment.some(i => i.id === coin), 'on-equip consumables cannot stay on a carrier');
  for (const items of [[hammer, eliteHammer, hammer], [coin], ['__proto__'], [null], null, hammer]) {
    assert.throws(() => lab.create({ ...setup, operators: [{ ...operator, items }] }), { code: 'BALANCE_LAB_INVALID' });
  }
  assert.throws(() => lab.create({ ...setup, monsters: [{ ...monster, items: [hammer] }] }), { code: 'BALANCE_LAB_INVALID' });
  const projection = 'chess_item_5_04_e_a';
  assert.deepEqual(lab.create({ ...setup, operators: [{ ...operator, items: [projection] }] }).units[0].items, [projection]);
  assert.throws(() => lab.create({ ...setup, operators: [{ ...operator, advanced: true, items: [projection] }] }),
    { code: 'BALANCE_LAB_INVALID' });
  const fused = lab.create({ ...setup, operators: [{ ...operator, items: ['chess_item_5_05_e_a', 'chess_item_6_01_e_a'] }] });
  assert.deepEqual(fused.units[0].items, ['chess_item_6_12_e_a']);
  assert.deepEqual(fused.presentation.field.units[0].items, fused.units[0].items);
});

test('carried morph pairs count toward formation bonds and the recommendation letter grants its prep-end layers', t => {
  const { lab } = fixture(t);
  const muse = { id: 'chess_char_1_05_a', row: 10, col: 3 };
  const jessica = { id: 'chess_char_4_14_a', row: 10, col: 4, items: ['chess_item_2_08_e_b'] };
  const create = items => lab.create({ ...setup, operatorLayers: { victoriaShip: 5 },
    operators: [{ ...operator, items }, muse, jessica] });
  const hammer = 'chess_item_1_01_e_a', morph = 'chess_item_6_03_e_a';
  assert.ok(!create([hammer]).bonds.operators.some(b => b.id === 'victoriaShip'));
  const active = create([hammer, morph]).bonds.operators.find(b => b.id === 'victoriaShip');
  assert.ok(active, 'morph and hammer add the third Victoria operator');
  assert.equal(active.count, 3);
  assert.equal(active.layers, 7);
});

test('one actual fight pauses at the exact tick, retries safely and reproduces a batched run', t => {
  const { lab } = fixture(t);
  const a = lab.create(setup), b = lab.create(setup);
  assert.equal(a.units.filter(u => u.inputIndex === 0).length, 2);
  let state = a;
  for (let n = 0; n < 5; n++) {
    state = lab.step({ sessionId: a.sessionId, fromTick: state.tick, ticks: 30 });
    const paused = lab.step({ sessionId: a.sessionId, ticks: 0 });
    assert.deepEqual(paused.units, state.units);
    assert.equal(paused.tick, state.tick);
    if (state.finished) break;
  }
  assert.ok(state.tick > 0);
  assert.ok(state.units.some(u => u.inputIndex === 0 && u.hp < u.maxHp), 'nearby units can damage one another');
  assert.deepEqual(lab.step({ sessionId: a.sessionId, fromTick: 0, ticks: 30 }).units, state.units);
  let other = b;
  while (other.tick < state.tick && !other.finished) other = lab.step({ sessionId: b.sessionId, ticks: Math.min(60, state.tick - other.tick) });
  assert.deepEqual(other.units, state.units);
  state.units.forEach(reconciles);
  assert.throws(() => lab.step({ sessionId: a.sessionId, ticks: 99999 }), { code: 'BALANCE_LAB_INVALID' });
  assert.deepEqual(lab.close(a), { closed: true });
  assert.throws(() => lab.step({ sessionId: a.sessionId, ticks: 1 }), { code: 'BALANCE_LAB_NOT_FOUND' });
  assert.throws(() => fixture(t).lab.step({ sessionId: b.sessionId, ticks: 1 }), { code: 'BALANCE_LAB_NOT_FOUND' });
});

test('monster pen deployments queue real copies at both defensive gates, including round 14', t => {
  const { lab } = fixture(t);
  const pen = lab.options().monsterMap;
  assert.equal(pen.tiles.filter(cell => cell.deploy).length, 40);
  assert.deepEqual(pen.tiles.filter(cell => cell.special === 'start').map(cell => [cell.row, cell.col]), [[13, 7], [16, 7]]);
  const drone = 'chess_mon_enemy_1005_yokai';
  const deploy = { ...setup, round: 14, monsterMapId: pen.id, monsters: [
    { id: drone, row: 13, col: 9, advanced: true },
    { id: drone, row: 16, col: 8 },
    { id: drone, row: 13, col: 8 },
  ] };
  for (const [row, col] of [[13, 7], [16, 7], [11, 9], [17, 14], [9, 10]]) {
    assert.throws(() => lab.create({ ...deploy, monsters: [{ id: drone, row, col }] }), { code: 'BALANCE_LAB_INVALID' });
  }
  assert.throws(() => lab.create({ ...deploy, monsters: [deploy.monsters[0], deploy.monsters[0]] }), { code: 'BALANCE_LAB_INVALID' });
  assert.throws(() => lab.create({ ...deploy, monsterMapId: mapId }), { code: 'BALANCE_LAB_INVALID' });
  let s = lab.create(deploy);
  assert.equal(s.units.filter(u => u.side === 'monster').length, 0);
  assert.deepEqual(s.monsterPreviews.map(u => [u.inputIndex, u.row, u.col, u.advanced]), [[0,13,9,true],[1,16,8,false],[2,13,8,false]]);
  const plan = s.spawnPlan;
  assert.deepEqual(plan.map(p => [p.inputIndex, p.gate, p.batch, p.count, p.start]), [
    [2, 'lower', 1, 2, [9, 10]], [1, 'upper', 1, 2, [12, 10]], [0, 'lower', 2, 3, [9, 10]],
  ]);
  assert.equal(plan[0].time, 2.4);
  for (const p of plan) {
    const u = s.monsterPreviews[p.inputIndex];
    assert.equal(p.entryTime, gateEntryTime(Math.abs(u.col - 7), u.final.moveSpeed));
    near(p.time, 2.4 + (p.entryTime - plan[0].entryTime) * 6);
    assert.equal(p.interval, 1.5);
  }
  const end = Math.ceil(Math.max(...plan.map(p => p.time + (p.count - 1) * p.interval)) * 30) + 2;
  while (s.tick < end) s = lab.step({ sessionId: s.sessionId, ticks: Math.min(end - s.tick, 30) });
  const arrived = s.units.filter(u => u.side === 'monster');
  assert.equal(new Set(arrived.map(u => u.id)).size, 7);
  for (const p of plan) {
    const copies = arrived.filter(u => u.inputIndex === p.inputIndex);
    assert.equal(copies.length, p.count);
    for (const u of copies) {
      assert.deepEqual([u.spawnRow, u.spawnCol], p.start);
      assert.equal(u.maxHp, s.monsterPreviews[p.inputIndex].maxHp);
    }
  }
  assert.equal(s.simErrors, 0);
  lab.close(s);
});

test('edited normal stats, true advanced body, selected round and invasion special bond each contribute once', t => {
  const { lab, balances, scaling } = fixture(t);
  const duck = 'chess_mon_enemy_2001_duckmi';
  const balance = balances.read();
  const overrides = { ...balance.overrides, monsters: { [duck]: { maxHp: 10000 } },
    invasionBonds: { mon_minor_special: { threshold1: 1, statMultiplier1: 1.7 } } };
  balances.save(overrides, balance.revision);
  const before = scaling.read();
  scaling.save({ ...before.curve, '4': { maxHp: 2, atk: 0, def: 1 } }, before.revision);
  const s = lab.create({ ...setup, round: 4, monsters: [{ ...monster, id: duck, advanced: true }] });
  const u = s.units.find(v => v.side === 'monster' && v.inputIndex === 0);
  assert.equal(u.base.maxHp, 10000);
  assert.equal(u.advanced, true);
  const upgrade = u.effects.find(e => e.key === 'advanced');
  assert.ok(upgrade.changes.maxHp > 0);
  near(u.effects.find(e => e.key === 'round').changes.maxHp, 10000 + upgrade.changes.maxHp);
  near(u.effects.find(e => e.key === 'mon_minor_special').changes.maxHp, (10000 + upgrade.changes.maxHp) * 2 * .7);
  near(u.maxHp, (10000 + upgrade.changes.maxHp) * 2 * 1.7);
  assert.equal(u.final.atk, 0);
  reconciles(u);
  balances.save(balance.overrides, balances.read().revision);
  assert.equal(lab.step({ sessionId: s.sessionId, ticks: 1 }).units.find(v => v.id === u.id).maxHp, u.maxHp);
  assert.equal(lab.create({ ...setup, round: 4, monsters: [{ ...monster, id: duck }] }).units.find(v => v.side === 'monster').maxHp, 12000);
});

test('saved alliance aura and per-gate invasion shield use native hooks and attribution', t => {
  const { lab, balances } = fixture(t);
  const old = balances.read();
  balances.save({ ...old.overrides,
    operators: { char_193_frostl: { atk: 700 } },
    allianceBonds: { [LOBBY_DEFAULT_VERSION + '/skillfulShip']: { threshold1: 1, 'buff0.base_attack_speed': 37 } },
    invasionBonds: { mon_main_drone: { threshold1: 1, shieldPct1: 49 } },
  }, old.revision);
  const drone = 'chess_mon_enemy_1005_yokai';
  const s = lab.create({ ...setup, operators: [{ ...operator, id: 'chess_char_1_13_a' }],
    monsters: [{ id: drone, row: 12, col: 10 }, { id: drone, row: 9, col: 10 }] });
  const archer = s.units.find(u => u.side === 'operator' && u.inputIndex === 0);
  assert.equal(archer.base.atk, 700);
  const aura = archer.effects.find(e => e.key === 'bond:skillfulShip');
  assert.equal(aura.changes.aspd, 37);
  assert.match(aura.label, /灵巧/);
  for (const u of s.units.filter(u => u.side === 'monster')) {
    const shield = u.effects.find(e => e.key === 'invasionBond:droneShield');
    near(shield.changes.shield, u.maxHp * .49);
    assert.match(shield.label, /无人机/);
    reconciles(u);
  }
  reconciles(archer);
});

test('a flyer at the lower gate follows its official round-one turn up column nine', t => {
  const { lab } = fixture(t);
  let s = lab.create({ ...setup, operators: [], monsters: [{ id: 'chess_mon_enemy_1005_yokai', row: 9, col: 10 }] });
  for (let n = 0; n < 3; n++) s = lab.step({ sessionId: s.sessionId, ticks: 45 });
  const flyer = s.units.find(u => u.inputIndex === 0);
  assert.ok(flyer.row > 9.1);
  near(flyer.col, 9);
});

test('starting bond stacks use active formation tiers for both camps and change actual operator stats', t => {
  const { lab, balances } = fixture(t);
  const before = balances.read();
  balances.save({ ...before.overrides,
    allianceBonds: { [LOBBY_DEFAULT_VERSION + '/yanShip']: { descriptionTemplate: '炎队测试，每层攻击 {buff0.atk_per_stack|pct}%。' } },
    invasionBonds: { mon_main_drone: { threshold1: 1, shieldPct1: 49 } },
  }, before.revision);
  const operators = ['chess_char_1_14_a', 'chess_char_3_27_a', 'chess_char_4_07_a'].map((id, i) => ({ id, row: 9 + i, col: 3 }));
  const formation = { ...setup, operators, monsters: [{ id: 'chess_mon_enemy_1005_yokai', row: 9, col: 10 }] };
  const normal = lab.create(formation);
  const boosted = lab.create({ ...formation, operatorLayers: { yanShip: 10 } });
  const yan = boosted.bonds.operators.find(b => b.id === 'yanShip');
  assert.deepEqual([yan.name, yan.count, yan.tier, yan.layers, yan.layerable], ['炎', 3, 1, 10, true]);
  assert.match(yan.description, /炎队测试，每层攻击 0\.9%/);
  const drone = boosted.bonds.monsters.find(b => b.id === 'mon_main_drone');
  assert.deepEqual([drone.count, drone.tier, drone.layerable], [1, 1, false]);
  assert.match(drone.description, /49%/);
  const atk = (s, index) => s.units.find(u => u.side === 'operator' && u.inputIndex === index).final.atk;
  for (let i = 0; i < operators.length; i++) near(atk(boosted, i) / atk(normal, i), (1.23 + 10 * .009) / 1.23);
  assert.deepEqual(lab.step({ sessionId: boosted.sessionId, ticks: 0 }).bonds, boosted.bonds);
  const inactive = lab.create({ ...formation, operators: [operators[0], { ...operators[0], row: 10, advanced: true }, operators[2]],
    operatorLayers: { yanShip: 100 } });
  assert.ok(!inactive.bonds.operators.some(b => b.id === 'yanShip'));
  for (const operatorLayers of [null, [], { unknown: 1 }, { soloShip: 1 }, { yanShip: -1 }, { yanShip: .5 }, { yanShip: 1000 }]) {
    assert.throws(() => lab.create({ ...formation, operatorLayers }), { code: 'BALANCE_LAB_INVALID' });
  }
});

test('native talent, enemy refraction and an expiring hostile debuff have readable labels and exact deltas', t => {
  const { lab, balances } = fixture(t);
  const old = balances.read();
  balances.save({ ...old.overrides, invasionBonds: { mon_minor_snow: { threshold1: 1 } } }, old.revision);
  const freeze = lab.create({ ...setup, monsters: [{ ...monster, id: 'chess_mon_enemy_1064_snsbr' }] });
  const hit = lab.step({ sessionId: freeze.sessionId, ticks: 35 });
  const victim = hit.units.find(u => u.side === 'operator');
  const effect = victim.effects.find(e => e.key === 'cold');
  assert.equal(effect.source, '雪怪小队');
  assert.match(effect.label, /寒冷/);
  assert.equal(effect.changes.aspd, -30);
  assert.ok(effect.remaining > 0 && effect.remaining < 3);
  assert.deepEqual(lab.step({ sessionId: hit.sessionId, ticks: 0 }).units, hit.units);
  for (let n = 0; n < 2; n++) lab.step({ sessionId: hit.sessionId, ticks: 60 });
  assert.ok(!lab.step({ sessionId: hit.sessionId, ticks: 0 }).units.find(u => u.id === victim.id).effects.some(e => e.key === 'cold'));
  const battle = lab.create({ ...setup, operators: [{ ...operator, id: 'chess_char_1_13_a', advanced: true }] });
  const frostleaf = battle.units.find(u => u.side === 'operator');
  assert.match(frostleaf.effects.find(e => e.key === 'frostl:bat').label, /掩护打击/);
  const refraction = lab.step({ sessionId: battle.sessionId, ticks: 1 }).units.find(u => u.side === 'monster').effects.find(e => e.key === 'ab:refraction');
  assert.match(refraction.label, /折射/);
  assert.equal(refraction.changes.res, 70);
});
