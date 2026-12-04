import { performance } from 'node:perf_hooks';
import { createHash } from 'node:crypto';
import { Battle } from '../game_ops/server/sim/Battle.js';
import { DataSource } from '../game_ops/server/sim/simdata.js';
import { getVersionData } from '../game_ops/server/data.js';
import { chessRec, flatStage } from '../game_ops/test/helpers/battleHarness.js';
import { invasionDesign } from '../bridge/invasion-design.js';
import { installInvasionDesign as indexed } from '../game_ops/server/sim/battle/invasionDesignRuntime.js';

const defender = chessRec({ id: 'bench_defender', stats: { atk: 45, maxHp: 1500000, def: 40, res: 15, blockCnt: 8 }, skill: null });
const data = new DataSource({ chess: { [defender.chessId]: defender } }, new DataSource(getVersionData('act3autochess@V3_1')));
const stage = flatStage();
const rows = [9, 10, 11, 12];
const groups = [
  ['mon_v2_yan', 'mon_v2_slug', 'mon_v2_bloodline'],
  ['mon_v2_seaborn', 'mon_v2_decay', 'mon_v2_souls'],
  ['mon_v2_court', 'mon_v2_rush', 'mon_v2_embers'],
  ['mon_v2_shieldline', 'mon_v2_airstrike', 'mon_v2_ranging'],
];
const list = groups.map(ids => [...new Set(ids.flatMap(id => invasionDesign.bonds[id].members))].slice(0, 18));
const records = list.flatMap((line, seat) => {
  const tiers = Object.fromEntries(groups[seat].map(id => {
    const b = invasionDesign.bonds[id];
    const count = b.members.filter(unit => line.includes(unit)).length;
    return [id, b.thresholds.filter(threshold => count >= threshold).length];
  }));
  return line.flatMap((species, idx) => {
    const trait = invasionDesign.traits[species];
    const row = rows[seat];
    const red = 'red' + seat;
    const metadata = { version: 'invasion-v2', revision: invasionDesign.revision, seat: red, species, gate: idx % 2 ? 'upper' : 'lower', sourceUid: idx + 1,
      growthPoints: trait.growth?.thresholds[0] ?? 0, trait, members: trait.bonds, tiers: Object.fromEntries(trait.bonds.map(id => [id, tiers[id] || 0])) };
    const start = [row, 20], end = [row, 1];
    return [0, 1, 2].map(n => ({ enemyKey: species, start, end, pos: start, route: { start, end, motion: 'WALK', checkpoints: [] },
      time: 0.2 + (idx % 8) * 0.3 + n * 1.25, sourcePlayerId: red, ownerPlayerId: 'blue' + seat, invasionBonds: metadata }));
  });
});
function trial(revised) {
  const b = new Battle({ seed: 1843, data, stage, rect: { r0: 9, r1: 12, c0: 0, c1: 20 }, timeLimit: 60, autoFinish: false,
    players: rows.map((row, i) => ({ playerId: 'blue' + i, coords: 'field', units: [5, 8, 11, 14].map((col, k) => ({
      uid: i * 4 + k + 1, chessId: defender.chessId, row, col,
    })) })), spawns: revised ? records : records.map(spawn => {
      const { species, gate, seat, members } = spawn.invasionBonds;
      const legacy = data.rawEnemy(spawn.enemyKey).acTypes;
      const domains = { yan:'mon_main_yan', slug:'mon_main_slug', bloodline:'mon_sub_reborn', seaborn:'mon_main_seaborn', decay:'mon_main_decay',
        court:'mon_main_court', shieldline:'mon_main_reunion', airstrike:'mon_main_drone', pursuit:'mon_sub_critic', embers:'mon_sub_dot' };
      const original = Object.fromEntries(members.flatMap(id => {
        const key = domains[id.slice(7)];
        return key ? [[key, 1]] : [];
      }));
      for(const type of legacy || []) if(type==='FLY') original.mon_sub_fly=1;
      return { ...spawn, invasionBonds: { species, gate, seat, tiers: original, members: Object.keys(original) } };
    }) });
  if (revised) indexed(b);
  b.start();
  let peak = 0;
  const begin = performance.now();
  for (let i = 0; i < 1000; i++) {
    b.step();
    peak = Math.max(peak, b.enemies.length);
  }
  const elapsed = performance.now() - begin;
  const snapshot = JSON.stringify(b.snapshot());
  const digest = createHash('sha256').update(snapshot).update(JSON.stringify([...(b.invasionGrowthCredits?.values() ?? [])])).digest('hex');
  const hooks = Object.values(b._hooks).reduce((n, x) => n + x.length, 0);
  const after = performance.now();
  b.forceEnd();
  return { elapsed, digest, tick: b.tickCount, snapshotBytes: Buffer.byteLength(snapshot), peak, hooks,
    listeners: b._invasionDesign?.registration?.listenerCount ?? null, traits: b._invasionDesign?.registration?.traits?.length, bonds: b._invasionDesign?.registration?.bonds?.length,
    projectilesAfter: b.projectiles.list.length, schedulesAfter: b._sched.length, activeSchedulesAfter: b._sched.filter(timer => !timer.cancelled).length, endMs: performance.now() - after, errors: b.errorCount };
}
trial(false); trial(true);
const measurements = { legacy: [], revised: [] };
for (let i = 0; i < 5; i++) {
  for (const mode of (i % 2 ? ['revised', 'legacy'] : ['legacy', 'revised'])) {
    globalThis.gc?.();
    measurements[mode].push(trial(mode === 'revised'));
  }
}
const median = timings => timings.slice().sort((a,b)=>a-b)[timings.length >> 1];
for (const [mode, times] of Object.entries(measurements)) {
  const { elapsed, endMs, ...result } = times[0];
  console.log(JSON.stringify({ mode, ...result, spawns: records.length, medianMs: median(times.map(m => m.elapsed)), timings: times.map(m => Math.round(m.elapsed * 10) / 10) }));
}
