// Real battle-lab exercises, opt-in because they run hundreds of full battles.
// node test/red-gate-scenarios.mjs [--roster | --maps] [--json]
import assert from 'node:assert/strict';
import '../bridge/invasion-default.js';
import { createBalanceLab } from '../bridge/balance-lab.js';
import { invasionDesign } from '../bridge/invasion-design.js';

const lab = createBalanceLab({ revised: true });
const opts = lab.options();
const board = { mapId: 'act3autochess_m01', monsterMapId: 'invasion-pen' };
const operator = (key, row, col, advanced) => ({ id: 'chess_char_' + key + '_a', row, col, dir: 'RIGHT', advanced });
const monster = (key, [row, col], advanced = false) => ({ id: 'chess_mon_enemy_' + key, row, col, advanced });

function fight(settings, read) {
  const start = lab.create({ ...board, ...settings });
  let s = start;
  try {
    for (let i = 0; i < 120 && !s.finished; i++) s = lab.step({ sessionId: s.sessionId, ticks: 60 });
    assert.ok(s.finished && !s.simErrors, 'unfinished battle or simulation error on ' + s.sessionId);
    return read(s, start);
  } finally {
    lab.close(s);
  }
}

// Keep the same three defenders. If an anchor is blocked on another board,
// prefer the same row, then the closest playable road and stable coordinates.
function defenseTiles(map) {
  const used = new Set();
  return [9, 11, 12].map(row => {
    const cost = t => Math.abs(row - t.row) * 16 + Math.abs(t.col - 4);
    const tile = map.tiles.filter(t => t.ground && t.deploy === 'melee' && !used.has(t))
      .sort((a, b) => cost(a) - cost(b) || a.row - b.row || a.col - b.col)[0];
    assert.ok(tile, map.id);
    used.add(tile);
    return [tile.row, tile.col];
  });
}

function compare(map) {
  const defense = defenseTiles(map);
  const keys = ['1195_sfyin', '1199_sfjin', '1197_sfshu', '1007_slime', '1021_bslime', '1305_mhslim'];
  const names = keys.map(k => opts.monsters.find(m => m.id === 'chess_mon_enemy_' + k).name);
  const positions = [[16,8], [16,13], [13,8], [16,10], [13,11], [13,12]];
  function swap(i, j) {
    const out = positions.slice();
    [out[i], out[j]] = [out[j], out[i]];
    return out;
  }
  const layouts = [positions, swap(2, 3), swap(0, 1), swap(0, 3)];
  const rows = [];
  for (const round of [1, 3, 6, 10, 14]) for (const advanced of [false, true]) for (const seed of [1, 7, 24]) {
    const operators = ['1_14', '3_27', '4_07'].map((k, i) => operator(k, ...defense[i], advanced));
    for (const [name, layout] of layouts.entries()) {
      const monsters = keys.map((k, i) => monster(k, layout[i]));
      rows.push(fight({ mapId: map.id, round, seed, operators, monsters }, (s, start) => ({
        map: map.id, defense, name, seed, round, advanced, killed: s.killed, leaked: s.leaked, growth: s.growthCredits.length,
        order: ['upper', 'lower'].map(gate => start.spawnPlan.filter(p => p.gate === gate).map(p => names[p.inputIndex])),
        links: start.spawnPlan.flatMap(p => p.rules.plan.incoming.filter(r => r.name.includes('×') && !r.replaced)).length,
        health: s.units.filter(u => u.side === 'operator').map(u => Math.round(u.hp)),
      })));
    }
  }
  return rows;
}

function exerciseRoster() {
  const standard = ['1_14', '3_27', '4_07', '2_24', '3_06', '4_23'];
  const front = ['2_24', '1_13', '3_06', '4_23', '3_27', '1_14'];
  const ranged = ['5_23', '6_08', '6_10', '6_18', '5_12', '5_18'];
  return opts.monsters.map(m => {
    const key = m.id.slice('chess_mon_enemy_'.length);
    const trait = invasionDesign.traits['enemy_' + key];
    const trials = [4, 1, 8, 3, 1, 1].map((round, i) => {
      const origin = [[13,8], [16,8], [13,10], [16,9], [13,8], [16,9]][i];
      const row = origin[0], other = row === 13 ? 16 : 13;
      // Keep the original five formations. The sixth provides a fast companion
      // for the bird and a simultaneous, attacking partner for the mud unit.
      const keys = i === 5 ? [key, '1007_slime', '1309_mhboar_2'] : i === 4 ? [key, '1041_lazerd', key, '1007_slime', '1005_yokai', '1019_jshoot']
        : [key, '1071_dftman', '1168_dumage', '1021_bslime', '1007_slime', '1195_sfyin'];
      const tiles = i === 5 ? [origin,[13,11],[16,8]] : i === 4 ? [origin, [13,9], [16,8], [16,9], [13,10], [16,10]]
        : i === 3 ? [origin, [16,8], [13,8], [13,9], [16,10], [13,10]]
        : [origin, [row,9], [row,11], [other,8], [other,10], [row,13]];
      const monsters = keys.map((k, n) => monster(k, tiles[n], !n && i === 2));
      const operators = i < 3 ? standard.map((k, n) => operator(k, [9,11,12,10,11,12][n], [4,4,4,3,3,7][n], i === 1))
        : (i === 3 ? front : ranged).map((k, n) => operator(k, [12,11,10,9,11,12][n], [6,7,7,8,8,8][n], true));
      return fight({ operators, monsters, seed: 997, round }, (s, start) => {
        const info = start.spawnPlan.find(p => p.inputIndex === 0);
        const uid = info.rules.sourceUid;
        const events = s.invasionEffects.filter(e => e.uid === uid && e.effect === trait.name);
        return { round, relay: !!info.rules.plan.relayed, action: events.some(e => e.action),
          growth: s.growthCredits.some(e => e.uid === uid), damage: events.reduce((v, e) => v + (e.damage || 0), 0) };
      });
    });
    return { name: m.name, id: m.id, role: trait.role, trials };
  });
}

const roster = process.argv.includes('--roster');
const maps = process.argv.includes('--maps') ? opts.maps : opts.maps.filter(m => m.id === board.mapId);
const rows = roster ? exerciseRoster() : maps.flatMap(compare);
if (process.argv.includes('--json')) {
  process.stdout.write(JSON.stringify(rows));
} else if (roster) {
  console.log(rows.length, '张卡，', rows.flatMap(r => r.trials).length, '场');
  for (const key of ['relay', 'action', 'growth']) {
    const missing = rows.filter(r => !r.trials.some(t => t[key]));
    console.log(key, '未触发', missing.length, missing.map(r => r.name).join('、'));
    if (missing.length) process.exitCode = 1;
  }
} else {
  for (const map of maps) for (const index of [0, 1, 2, 3]) {
    const runs = rows.filter(r => r.name === index && r.map === map.id);
    const mean = key => (runs.reduce((v, r) => v + r[key], 0) / runs.length).toFixed(2);
    console.log(map.id, index, runs[0].order.map(r => r.join('→')).join(' / '), '平均漏怪', mean('leaked'), '平均成长卡数', mean('growth'));
  }
}
