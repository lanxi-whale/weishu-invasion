import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Battle as DefenseBattle } from '../game_ops/server/sim/Battle.js';
import { Battle as InvasionBattle } from '../game/server/sim/Battle.js';
import { DataSource } from '../game_ops/server/sim/simdata.js';
import { getVersionData } from '../game_ops/server/data.js';
import { chessRec, flatStage } from '../game_ops/test/helpers/battleHarness.js';
import { SnapshotBuffer } from '../game_ops/public/js/render/interp.js';
import { BattleTileFx } from '../game_ops/public/js/render/fx/battleTiles.js';
import { createBalanceLab } from '../bridge/balance-lab.js';

const rect = { r0: 9, r1: 12, c0: 2, c1: 19 };
const op = chessRec({ id: 'test_areas', stats: { atk: 0, maxHp: 100000 }, skill: null });
const data = new DataSource({ chess: { [op.chessId]: op } }, new DataSource(getVersionData('act3autochess@V3_1')));
const theaterId = 'mon_v2_theater';
const theaterEnemy = 'enemy_10099_crvln';

function setup(Battle, revised = true) {
  const b = new Battle({ data, stage: flatStage(), rect, autoFinish: false, flags: { invasionRound: true }, timeLimit: 60,
    players: [{ playerId: 'defense', coords: 'field', units: [{ uid: 1, chessId: op.chessId, row: 10, col: 11 }] }] });
  b.start();
  const spawn = (enemyKey, uid, pos = [10, 14], tier = 0) => {
    const id = revised ? theaterId : 'mon_minor_theater';
    return b.spawnEnemy(enemyKey, { pos, route: { start: pos, end: [10, 3], checkpoints: [], motion: 'WALK' },
      sourcePlayerId: 'invasion', ownerPlayerId: 'defense', invasionBonds: {
        ...(revised ? { version: 'invasion-v2', trait: { id: 'trait:' + enemyKey }, sourceUid: uid } : {}),
        seat: 'invasion', gate: 'upper', species: enemyKey, members: tier ? [id] : [], tiers: tier ? { [id]: tier } : {},
      } });
  };
  return { b, spawn, defender: b.allyUnits[0] };
}

for (const Battle of [DefenseBattle, InvasionBattle]) {
  test(`real camera, pollution and ember snapshots survive a field entry in ${Battle === DefenseBattle ? 'defense' : 'invasion'}`, () => {
    const { b, spawn, defender } = setup(Battle);
    const actor = spawn(theaterEnemy, 1, undefined, 2);
    const soil = spawn('enemy_1267_nhpbr', 2);
    const api = b._invasionDesign;
    api.mark(actor, defender, 'test');
    api.pollution(soil, { x: 11, y: 10 }, 5);
    api.ember(actor, defender, { duration: 2 });
    const first = b.snapshot();
    assert.deepEqual(first.tileFx.map(([, kind]) => kind), ['invasionCamera', 'originiumPollution', 'burning']);
    assert.deepEqual(first.tileFx[0].slice(2, 5), [11, 10, 1]);
    const consumed = b.drainEvents().filter(e => e[0] === 'fx' && e[4].tileFx === true);
    assert.equal(consumed.length, 7);
    const second = b.snapshot();
    assert.deepEqual(second.tileFx, first.tileFx, 'replay did not need its first FX events');
    const player = new SnapshotBuffer();
    player.push(second, 0);
    assert.deepEqual(player.tileFxAt(0), first.tileFx);
    api.ember(soil, defender, { duration: 1 });
    const overwritten = b.snapshot();
    assert.equal(overwritten.tileFx.length, 3);
    assert.equal(overwritten.tileFx[2][0], first.tileFx[2][0]);
    assert.equal(overwritten.tileFx[2][6], 1);
    b.forceEnd();
    assert.equal(b.snapshot().tileFx, undefined);
  });
}

test('legacy theater also publishes the five exact tiles as one cross', () => {
  const { b, spawn, defender } = setup(DefenseBattle, false);
  const actor = spawn(theaterEnemy, 3, undefined, 2);
  b.dealDamage({ source: actor, target: defender, type: 'phys', amount: 20, isAttack: true });
  assert.deepEqual(b.snapshot().tileFx.map(([, kind, x, y, radius]) => [kind, x, y, radius]), [
    ['invasionCamera', 11, 10, 1],
  ]);
});

test('the shared snapshot buffer uses the present battle time even if a field frame jumps ahead', () => {
  const p = new SnapshotBuffer();
  const first = [21, 'invasionCamera', 11, 10, 1, 3, 5];
  const second = [21, 'invasionCamera', 15, 10, 1, 5, 8];
  p.push({ t: 3, units: [], tileFx: [first] }, 0);
  p.push({ t: 5, units: [], tileFx: [second] }, 1);
  assert.deepEqual(p.tileFxAt(4.99), [first]);
  assert.deepEqual(p.tileFxAt(5), [second]);
  assert.deepEqual(p.tileFxAt(8), []);
});

test('the balance lab waves use the actual camera and pollution and keep them stable when paused', () => {
  const lab = createBalanceLab({ revised: true });
  const operators = [8, 4].map(col => ({ id: 'chess_char_1_01_a', row: 9, col, dir: 'RIGHT', advanced: true }));
  const monsters = ['chess_mon_enemy_10097_crshd', 'chess_mon_enemy_1267_nhpbr', 'chess_mon_enemy_10098_crhro', 'chess_mon_enemy_10099_crvln']
    .map((id, i) => ({ id, row: i < 3 ? 13 : 12, col: i < 3 ? 8 + i : 8 }));
  let frame = lab.create({ mapId: 'act3autochess_m01', monsterMapId: lab.options().monsterMap.id, round: 1, seed: 7, operators, monsters });
  try {
    while (frame.tick < 270 && !frame.finished) frame = lab.step({ sessionId: frame.sessionId, fromTick: frame.tick, ticks: 15 });
    const { snapshot } = frame.presentation;
    assert.deepEqual(snapshot.tileFx.map(([, kind, x, y, radius]) => [kind, x, y, radius]), [
      ['invasionCamera', 8, 9, 1], ['originiumPollution', 9, 9, 0],
    ]);
    const paused = lab.step({ sessionId: frame.sessionId, fromTick: frame.tick, ticks: 0 });
    assert.deepEqual(paused.presentation.snapshot.tileFx, snapshot.tileFx);
    const buffer = new SnapshotBuffer();
    buffer.push(paused.presentation.snapshot, 0);
    assert.deepEqual(buffer.tileFxAt(snapshot.gt), snapshot.tileFx);
  } finally { lab.close(frame); }
});

function drawing() {
  class Graphics {
    polygons = [];
    clear() { this.polygons.length = 0; }
    lineStyle() {}
    moveTo() {}
    lineTo() {}
    beginFill(color, alpha) { this.fill = [color, alpha]; }
    drawPolygon(points) { this.polygons.push({ points, fill: this.fill }); }
    endFill() {}
    destroy() { this.destroyed = true; }
  }
  const ground = [], raised = [], spawns = [];
  const fx = {
    P: { Graphics, BLEND_MODES: { ADD: 1 } },
    ctx: {
      cam: () => ({ project: (x, y, z, out) => Object.assign(out, { x: 40 * x, y: -25 * (y + z), s: 40 }) }),
      heightAt: (r, c) => r === 11 && c === 11 ? .5 : 0,
      fieldRect: () => rect,
    },
    _onGround(graphic, _row, z) { if (!graphic.parent) (z > .12 ? raised : ground).push(graphic); graphic.parent = true; },
  };
  const official = { active: true, spawn(key, place) {
    const h = { key, place, alive: true, kill() { this.alive = false; } };
    spawns.push(h);
    return h;
  } };
  return { fx: new BattleTileFx(fx, official), official, ground, raised, spawns };
}

test('camera lights full tiles and puts fading vertical light at their seams', () => {
  const { fx, ground, raised } = drawing();
  const area = [1, 'invasionCamera', 11, 10, 1, 0, 6];
  fx.sync([area], 1);
  assert.ok(ground.length && raised.length, 'the raised tile has a local surface layer');
  const strips = ground.flatMap(g => g.polygons).filter(q => q.fill?.[0] === 0xffb5db && q.fill[1] > 0);
  assert.ok(strips.length > 4);
  assert.ok(strips[0].fill[1] > strips[1].fill[1], 'the wall fades away from its lit seam');
  const shape = JSON.stringify(ground.map(g => g.polygons));
  fx.sync([area], 1);
  assert.equal(JSON.stringify(ground.map(g => g.polygons)), shape, 'a paused simulation does not animate the seam');
  fx.sync([[1, 'invasionCamera', 17, 10, 1, 1, 5]], 1.1);
  assert.ok(raised.every(g => g.destroyed), 'replacement moves the raised cross away immediately');
  fx.sync([], 5);
  assert.ok(ground.every(g => g.destroyed), 'removed zones do not leave the old seams');
});

test('pollution uses the native asset once per tile and keeps other effects on the same tile intact', () => {
  const { fx, ground, spawns } = drawing();
  const soil = [1, 'originiumPollution', 11, 10, 0, 0, 7];
  const soilOther = [2, 'originiumPollution', 11, 10, 0, 0, 9];
  const fire = [3, 'burning', 11, 10, 0, 0, 8];
  fx.sync([soil, soilOther, fire], 2);
  assert.equal(spawns.length, 1);
  assert.equal(spawns[0].key, 'enemy_nhpbr_attack_range');
  assert.deepEqual(spawns[0].place.pos, [1, 1, -0]);
  assert.equal(spawns[0].place.scale, 0.25);
  spawns[0].effect = {};
  fx.sync([soilOther, fire], 7);
  assert.ok(spawns[0].alive);
  assert.ok(ground.some(g => g.polygons.length > 0));
  fx.sync([soilOther], 8.1);
  assert.ok(ground.every(g => g.destroyed));
  fx.clear();
  assert.equal(spawns[0].alive, false);
});
