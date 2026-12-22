import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { startServer } from '../game/server/index.js';
import { compileInvasionData, invasionDesign } from '../bridge/invasion-design.js';
import { createBalanceAdmin } from '../bridge/balance-admin.js';
import { balancedInvasionBond, invasionEffectSnapshot } from '../bridge/balance-invasion-bonds.js';
import { renderBalanceDescription, validBalanceTemplate } from '../game_ops/shared/balanceDescription.js';
import { createBalanceLab } from '../bridge/balance-lab.js';
import { Battle as InvasionBattle } from '../game/server/sim/Battle.js';
import { installInvasionDesign as bindInvasion } from '../game/server/sim/battle/invasionDesignRuntime.js';
import { Battle as DefenseBattle } from '../game_ops/server/sim/Battle.js';
import { installInvasionDesign as bindDefense } from '../game_ops/server/sim/battle/invasionDesignRuntime.js';

test('every authored trait and bond registers in each runtime, with no orphan hooks', () => {
  const expectedTraits = Object.keys(invasionDesign.traits).sort();
  const expectedBonds = Object.keys(invasionDesign.bonds).sort();
  for (const [Battle, install] of [[InvasionBattle, bindInvasion], [DefenseBattle, bindDefense]]) {
    const field = new Battle({ players: [], spawns: [], stage: { tiles: [] } });
    const registry = install(field).registration;
    assert.deepEqual([...registry.traits].sort(), expectedTraits);
    assert.deepEqual([...registry.bonds].sort(), expectedBonds);
    assert.ok(Object.isFrozen(registry.traits));
  }
});

test('official server exposes the same hashed invasion catalog it passes into games', async () => {
  const server = await startServer({ port: 0, host: '127.0.0.1', quiet: true, transformData: compileInvasionData });
  const base = 'http://127.0.0.1:' + server.port;
  try {
    for (const id of server.versions.ids) {
      const hash = server.versions.csOf(id);
      const response = await fetch(base + '/cs/' + hash.slice(0, 16) + '/index.json');
      assert.equal(response.status, 200, id);
      const manifest = await response.json();
      const entry = manifest.data.invasionDesign;
      assert.ok(entry, id);
      const data = await fetch(base + entry.url);
      assert.equal(data.status, 200, id);
      const bytes = Buffer.from(await data.arrayBuffer());
      assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.sha256);
      assert.deepEqual(JSON.parse(bytes.toString('utf8')), server.versions.data(id).invasionDesign);
    }
  } finally { await server.close(); }
});

test('the revised arena exposes eight growth inputs and locks a one-piece wave against changed edits', () => {
  const lab = createBalanceLab({ revised: true });
  const options = lab.options();
  assert.equal(options.monsters.length, 187);
  assert.equal(options.monsters.filter(m => m.trait?.growth).length, 8);
  const mapId = options.maps[0].id, monsterMapId = options.monsterMap.id;
  const deploy = options.monsterMap.tiles.find(tile => tile.deploy === 'melee');
  assert.ok(deploy);
  const boar = { id: 'chess_mon_enemy_1309_mhboar_2', row: deploy.row, col: deploy.col, growthPoints: 3 };
  const setup = { mapId, monsterMapId, seed: 91, round: 6, monsters: [boar], operators: [] };
  const session = lab.create(setup);
  const { rules } = session.spawnPlan[0];
  assert.equal(session.invasionVersion, 'invasion-v2');
  assert.match(session.invasionDigest, /^[a-f0-9]{64}$/);
  assert.equal(rules.sourceUid, 1);
  assert.equal(rules.growthPoints, 3);
  assert.deepEqual(rules.trait.growth.thresholds, [1, 3]);
  assert.deepEqual(rules.tiers, {});
  assert.equal(session.monsterPreviews[0].invasion.growthPoints, 3);
  assert.throws(() => lab.create({ ...setup, monsters: [{ ...boar, growthPoints: 4 }] }), { code: 'BALANCE_LAB_INVALID' });
  assert.throws(() => lab.create({ ...setup, monsters: [{ ...boar, id: 'chess_mon_enemy_9025_aclts' }] }), { code: 'BALANCE_LAB_INVALID' });
  const fresh = lab.create({ ...setup, monsters: [{ ...boar, growthPoints: 0 }] });
  assert.notEqual(fresh.invasionDigest, session.invasionDigest);
  assert.equal(lab.step({ sessionId: session.sessionId, fromTick: 0, ticks: 30 }).spawnPlan[0].rules.growthPoints, 3);
  lab.close(session);
  lab.close(fresh);
});

test('a live test arena exposes the same numeric shields and weakness in its render and detail views', () => {
  const lab = createBalanceLab({ revised: true });
  const operators = [{ id: 'chess_char_1_06_a', row: 9, col: 8, dir: 'RIGHT', advanced: true }];
  const monsters = [
    ['enemy_10097_crshd', 13, 8], ['enemy_10098_crhro', 13, 9], ['enemy_2009_csaudc', 13, 10],
    ['enemy_1267_nhpbr', 12, 8], ['enemy_1422_lrsldr', 12, 9], ['enemy_1272_nhtank', 12, 10],
  ].map(([species, row, col]) => ({ id: 'chess_mon_' + species, row, col }));
  let frame = lab.create({ mapId: 'act3autochess_m01', monsterMapId: lab.options().monsterMap.id, round: 1, seed: 7, operators, monsters });
  let sawShield = false, sawWeakness = false;
  try {
    while (frame.tick < 300 && !frame.finished) {
      frame = lab.step({ sessionId: frame.sessionId, fromTick: frame.tick, ticks: 15 });
      const shield = new Map(frame.presentation.snapshot.shield);
      const weakness = new Map(frame.presentation.snapshot.weaknessStacks);
      for (const unit of frame.units.filter(u => u.deployed && u.alive)) {
        const { shield: value, weaknessStacks: layers } = unit.model;
        assert.equal(shield.get(unit.id) ?? 0, Math.round(value * 100) / 100);
        assert.equal(weakness.get(unit.id) ?? 0, layers);
        const breakdown = unit.effects.filter(e => e.label === '破绽');
        assert.equal(breakdown.length, layers);
        for (const layer of breakdown) assert.ok(layer.remaining > 0 && layer.remaining <= 4);
        sawShield ||= value > 0;
        sawWeakness ||= layers > 0;
      }
      if (sawShield && sawWeakness) break;
    }
    assert.equal(frame.simErrors, 0);
    assert.ok(sawShield && sawWeakness);
  } finally { lab.close(frame); }
});

test('the revised balance editor offers exactly the workbook bonds and stage counts', () => {
  const archived = { mon_v2_mutual: { duration: 2 } };
  const defaults = { revision: 'initial', overrides: { invasionBonds: archived } };
  let record = defaults;
  const admin = createBalanceAdmin({
    read: () => record,
    save: overrides => record = { revision: 'saved', overrides },
  }, { revised: true });
  const rows = admin.read().catalog.invasionBonds;
  assert.equal(rows.length, 40);
  assert.equal(rows.filter(row => row.group === '主羁绊').length, 8);
  assert.equal(rows.filter(row => row.group === '小羁绊').length, 23);
  assert.deepEqual(admin.read().archivedInvasionBonds, ['mon_v2_mutual']);
  for (const { id, fields } of rows) {
    const actual = fields.filter(f => /^threshold\d+$/.test(f.key)).map(f => f.value);
    assert.deepEqual(actual, invasionDesign.bonds[id].thresholds);
  }
  assert.throws(() => admin.save({ revision: 'initial', section: 'invasionBonds', id: 'mon_v2_shieldline',
    changes: { threshold3: 6 } }), { code: 'BALANCE_INVALID' });
  admin.save({ revision: 'initial', section: 'invasionBonds', id: 'mon_v2_shieldline', changes: { healPct3: 19 } });
  assert.deepEqual(record.overrides.invasionBonds, { ...archived, mon_v2_shieldline: { healPct3: 19 } });
  const addons = rows.filter(row => row.group === '附加羁绊');
  assert.equal(addons.length, 9);
  for (const entry of addons) {
    const bond = invasionDesign.bonds[entry.id];
    assert.ok(validBalanceTemplate(entry.descriptionTemplate, entry.fields));
    assert.equal(renderBalanceDescription(entry), bond.stages.map(s => '【' + s.threshold + ' 种】' + s.desc).join('\n'));
    for (let i = 0; i < bond.stages.length; i++) {
      const values = Object.fromEntries(Object.entries(bond.parameters).map(([key, levels]) => [key, levels[i] ?? levels[0]]));
      assert.deepEqual(invasionEffectSnapshot(entry.id, i + 1), values);
    }
  }
  const id = 'mon_v2_addon_fly';
  admin.save({ revision: 'saved', section: 'invasionBonds', id, changes: { duration2: 9, attackSpeedReduction3: 20 } });
  const patch = record.overrides.invasionBonds[id];
  const row = balancedInvasionBond({ ...invasionDesign.bonds[id], bondId: id }, patch);
  assert.match(row.stages[1].desc, /校准该干员脚下地块9秒/);
  assert.match(row.stages[2].desc, /攻击速度降低20点/);
  assert.equal(invasionEffectSnapshot(id, 2, patch).duration, 9);
  assert.equal(invasionEffectSnapshot(id, 3, patch).attackSpeedReduction, 20);
});
