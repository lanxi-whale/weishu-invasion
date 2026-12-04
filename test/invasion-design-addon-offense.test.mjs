import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Battle as InvasionBattle } from '../game/server/sim/Battle.js';
import { Battle as DefenseBattle } from '../game_ops/server/sim/Battle.js';
import { DataSource } from '../game_ops/server/sim/simdata.js';
import { getVersionData } from '../game_ops/server/data.js';
import { flatStage, chessRec, enemyRec } from '../game_ops/test/helpers/battleHarness.js';

const ELEMENT = 'mon_v2_addon_element';
const DOT = 'mon_v2_addon_dot';
const CRITIC = 'mon_v2_addon_critic';
const INVISIBLE = 'mon_v2_addon_invisible';
const dummy = 'test_addon_offense_enemy';
const op = chessRec({ id: 'test_addon_offense_op', stats: { atk: 0, maxHp: 100000, def: 0, res: 0, blockCnt: 5 }, skill: null });
const data = new DataSource({ chess: { [op.chessId]: op } }, new DataSource(getVersionData('act3autochess@V3_1')));
const rect = { r0: 9, r1: 12, c0: 0, c1: 20 };

function field(Battle, { flags = {}, kind, positions = [[10, 10], [10, 12]] } = {}) {
  const b = new Battle({ data, stage: flatStage(), rect, timeLimit: 60, autoFinish: false, kind, flags,
    players: [{ playerId: 'blue', coords: 'field', units: positions.map(([row, col], i) => ({ uid: i + 1, chessId: op.chessId, row, col })) }] });
  b.start();
  return { b, target: b.allyUnits.find(unit => unit.uid === 1), other: b.allyUnits.find(unit => unit.uid === 2) };
}

function spawn(b, id, { key = dummy, uid = 1, tier = 1, seat = 'red', gate = 'upper', start = [10, 18], values = {}, offspring = false, revised = true } = {}) {
  const tiers = { [id]: tier };
  return b.spawnEnemy(key, {
    ...(key === dummy ? { def: enemyRec({ key, atk: 100, hp: 1000, speed: 0 }) } : {}),
    pos: start, sourcePlayerId: seat, ownerPlayerId: 'blue',
    route: { start, end: [10, 0], motion: 'WALK', checkpoints: [{ t: 'wait', s: 100 }] },
    invasionBonds: { ...(revised ? { version: 'invasion-v2' } : {}), species: key, sourceUid: uid, seat, gate, members: [id], tiers, values, offspring },
  });
}

function swing(b, source, target, attackId = ++b._attackSeq, extra = {}) {
  b.dealDamage({ source, target, amount: 10, type: 'phys', isAttack: true, attackId, ...extra });
  return attackId;
}

function gauge(b, source, target, attackId, amount = 100, element = 'neural', extra = {}) {
  return b.dealElementDamage({ source, target, attackId, amount, element, ...extra });
}

function advance(b, seconds) {
  for (let i = 0; i < Math.round(seconds / b.dt); i++) b.step();
}

function marks(b, target) {
  return b.snapshot().weaknessStacks?.find(([id]) => id === target.id)?.[1] ?? 0;
}

for (const [camp, Battle] of [['侵略', InvasionBattle], ['防守', DefenseBattle]]) {
  test(camp + ' 元素按席位和受击干员统计，攻击分段和多类元素只计一次', () => {
    const { b, target, other } = field(Battle);
    const first = spawn(b, ELEMENT);
    const rival = spawn(b, ELEMENT, { seat: 'other' });
    const teammate = spawn(b, ELEMENT, { uid: 2, gate: 'lower' });
    const a1 = swing(b, first, target);
    assert.equal(gauge(b, first, target, a1), 100);
    swing(b, first, target, a1);
    assert.equal(gauge(b, first, target, a1, 100, 'erosion'), 100);
    assert.equal(gauge(b, first, target, 0, 100), 100, '周期蓄积照常结算');
    assert.equal(gauge(b, rival, target, swing(b, rival, target)), 100);
    assert.equal(gauge(b, teammate, other, swing(b, teammate, other)), 100);
    const a2 = swing(b, first, target);
    assert.equal(gauge(b, first, target, a2), 120);
    assert.equal(gauge(b, first, target, a2, 100, 'erosion'), 120);
    assert.equal(gauge(b, teammate, target, swing(b, teammate, target)), 120, '同席跨红门使用该干员的本回合计数');
    assert.equal(gauge(b, first, target, a1), 100, '延迟返回的首击成分保持首击系数');
    assert.equal(b.errorCount, 0);
  });

  test(camp + ' 元素二档的爆发鼓舞只归于有计数的攻击，纯元素攻击可独立命中', () => {
    const { b, target, other } = field(Battle);
    const enemy = spawn(b, ELEMENT, { tier: 2 });
    const refused = ++b._attackSeq;
    b.addBuff(target, { key: 'test:immune', flags: { invulnerable: true } });
    assert.equal(gauge(b, enemy, target, refused, 900), 0);
    b.removeBuff(target, 'test:immune');
    assert.equal(gauge(b, enemy, target, ++b._attackSeq, 900), 900);
    assert.equal(gauge(b, enemy, other, 0, 1000), 1000, '纯光环引发的爆发不属于攻击');
    assert.ok(!enemy.findBuff('invasion-v2:鼓舞'));
    assert.equal(gauge(b, enemy, target, ++b._attackSeq), 135);
    assert.equal(enemy.findBuff('invasion-v2:鼓舞')?.timeLeft, 4);
    assert.equal(target.elem.neural, target.gaugeMax);
    assert.equal(b.errorCount, 0);
  });

  test(camp + ' 持续提升原生地块和特质的持续伤害，直伤及元素损伤照原倍率', () => {
    const { b, target, other } = field(Battle);
    const enemy = spawn(b, DOT, { tier: 2 });
    const hp = target.hp;
    assert.equal(b.dealDamage({ source: enemy, target, amount: 100, type: 'true', tags: ['dot'] }), 140);
    assert.equal(b.dealDamage({ source: enemy, target, amount: 100, type: 'true', tags: ['invasionDesignExtra', 'dot'] }), 140);
    assert.equal(b.dealDamage({ source: enemy, target, amount: 100, type: 'true', tags: ['invasionDesignExtra'] }), 100);
    assert.equal(gauge(b, enemy, target, 0, 100, 'neural', { tags: ['dot'] }), 100);
    assert.equal(target.hp, hp - 380);
    const polluted = spawn(b, DOT, { key: 'enemy_1267_nhpbr', uid: 9, start: [10, 10] });
    const events = [];
    b.on('damageApplied', ctx => {
      if (ctx.source === polluted && ctx.dmg.tags.includes('pollution')) events.push([ctx.target.uid, ctx.amount]);
    });
    b.kill(polluted, target, { force: true });
    advance(b, 1.2);
    assert.deepEqual(events.sort((a, b) => a[0] - b[0]), [[target.uid, 62.5], [other.uid, 62.5]]);
    assert.equal(b.errorCount, 0);
  });

  test(camp + ' 原生普攻的神经附伤引用原攻击，护盾吸收后仍计为同一次命中', () => {
    const { b, target } = field(Battle);
    const enemy = spawn(b, ELEMENT, { key: 'enemy_1148_dssbr', start: [10, 10] });
    let nativeHits = 0;
    const settled = [];
    b.on('elementApplied', ({ source, dmg, amount }) => { if (source === enemy) settled.push([dmg.attackId, amount]); });
    b.on('invasionShieldAbsorbed', ({ source }) => { if (source === enemy) nativeHits++; });
    b.addBuff(target, { key: 'test:shield', shieldHits: 1 });
    const expected = enemy.s.atk * .15;
    for (let tick = 0; tick < 480 && settled.length < 2; tick++) b.step();
    assert.equal(nativeHits, 1);
    assert.equal(settled.length, 2);
    assert.ok(settled.every(([id]) => id > 0));
    assert.notEqual(settled[0][0], settled[1][0]);
    assert.equal(settled[0][1], expected);
    assert.equal(settled[1][1], expected * 1.2);
    assert.equal(b.errorCount, 0);
  });

  test(camp + ' 假想敌蚀裂失去来源的毒雾由周期创建者吃到持续加成', () => {
    const { b, target } = field(Battle);
    const enemy = spawn(b, DOT, { key: 'enemy_9006_actoxi', start: [10, 10], tier: 2 });
    const events = [];
    b.on('damageApplied', ({ source, credit, dmg, amount }) => { if (dmg.tags.includes('poison')) events.push({ source, credit, amount }); });
    const expected = enemy.s.atk * .15 * 1.4;
    b.kill(enemy, target, { force: true });
    advance(b, 1.5);
    assert.deepEqual(events, [{ source: null, credit: null, amount: expected }]);
    assert.equal(b.errorCount, 0);
  });

  test(camp + ' 致命要求本路不同棋子在四秒内参与，冷却由本席对该干员共享', () => {
    const { b, target } = field(Battle);
    const source = spawn(b, CRITIC, { tier: 3 });
    const same = spawn(b, CRITIC, { tier: 3 });
    const next = spawn(b, CRITIC, { uid: 2, tier: 3 });
    const wrong = spawn(b, CRITIC, { gate: 'lower', uid: 3, tier: 3 });
    const wrongPartner = spawn(b, CRITIC, { gate: 'lower', uid: 4, tier: 3 });
    const rival = spawn(b, CRITIC, { seat: 'other', uid: 3, tier: 3 });
    swing(b, source, target);
    swing(b, same, target);
    swing(b, wrong, target);
    swing(b, rival, target);
    swing(b, next, target, undefined, { tags: ['dot'] });
    swing(b, next, target, undefined, { tags: ['invasionDesignExtra'] });
    assert.equal(marks(b, target), 0);
    advance(b, 4.05);
    swing(b, next, target);
    assert.equal(marks(b, target), 0);
    swing(b, source, target);
    assert.equal(marks(b, target), 3);
    swing(b, wrong, target);
    swing(b, wrongPartner, target);
    assert.equal(marks(b, target), 3);
    advance(b, 4);
    swing(b, next, target);
    advance(b, 2.05);
    swing(b, source, target);
    assert.equal(marks(b, target), 3);
    assert.equal(b.errorCount, 0);
  });

  test(camp + ' 致命承认完整护盾吸收，取消的闪避不作为直接命中', () => {
    const { b, target } = field(Battle);
    const first = spawn(b, CRITIC), second = spawn(b, CRITIC, { uid: 2 });
    b.addBuff(target, { key: 'test:shield', shieldHits: 2 });
    const before = target.hp;
    swing(b, first, target);
    assert.equal(marks(b, target), 0);
    swing(b, second, target);
    assert.equal(marks(b, target), 1);
    assert.equal(target.hp, before);
    advance(b, 6.1);
    b.addBuff(target, { key: 'test:dodge', mods: { dodgePhys: 1 } });
    swing(b, first, target);
    b.removeBuff(target, 'test:dodge');
    swing(b, second, target);
    assert.equal(marks(b, target), 0);
  });

  test(camp + ' 隐匿入场及实际切换时只伤害八个相邻格上的干员', () => {
    const neighbors = [[9, 9], [9, 10], [9, 11], [10, 9], [10, 11], [11, 9], [11, 10], [11, 11]];
    const { b } = field(Battle, { positions: [...neighbors, [10, 10], [10, 12]] });
    const affected = b.allyUnits.filter(u => u.uid <= 8), protectedOps = b.allyUnits.filter(u => u.uid > 8);
    const summon = affected[0];
    summon.kind = 'token';
    const areaEffect = new Set();
    b.on('damageApplied', event => { if (event.dmg.tags.includes('invasionDesignExtra')) areaEffect.add(event.target); });
    const enemy = spawn(b, INVISIBLE, { key: 'enemy_1009_lurker', start: [10, 10], tier: 2 });
    assert.equal(areaEffect.size, 7);
    assert.ok(affected.every(u => u.hp === u.s.maxHp - (u === summon ? 0 : enemy.s.atk * 0.8)));
    assert.ok(protectedOps.every(u => u.hp === u.s.maxHp));
    const old = affected[1].hp;
    b.addBuff(enemy, { key: 'test:stealth', flags: { stealth: true } });
    assert.equal(affected[1].hp, old, '已有隐匿时增加重复来源不触发');
    b.addBuff(enemy, { key: 'test:reveal', flags: { reveal: true } });
    b.removeBuff(enemy, 'test:reveal');
    assert.equal(affected[1].hp, old - enemy.s.atk * 1.6);
    assert.ok(affected.every(u => marks(b, u) === 0));
    assert.equal(b.errorCount, 0);
  });
}

test('元素命中次数与致命冷却随联防保留，场内重新部署会重置致命搭档', () => {
  const normal = field(DefenseBattle);
  const native = spawn(normal.b, ELEMENT);
  assert.equal(gauge(normal.b, native, normal.target, swing(normal.b, native, normal.target)), 100);
  const first = spawn(normal.b, CRITIC), second = spawn(normal.b, CRITIC, { uid: 2 });
  swing(normal.b, first, normal.target);
  const deployment = normal.target.deploySeq;
  normal.b.kill(normal.target, first, { force: true });
  assert.ok(normal.b.redeploy(normal.target));
  assert.notEqual(normal.target.deploySeq, deployment);
  swing(normal.b, second, normal.target);
  assert.equal(marks(normal.b, normal.target), 0);
  swing(normal.b, first, normal.target);
  assert.equal(marks(normal.b, normal.target), 1);

  const carry = normal.b._invasionDesign.roundUsage();
  const unite = field(DefenseBattle, { kind: 'unite', flags: { invasionDesignUsage: carry } });
  const again = spawn(unite.b, ELEMENT);
  assert.equal(gauge(unite.b, again, unite.target, swing(unite.b, again, unite.target)), 120);
  swing(unite.b, spawn(unite.b, CRITIC), unite.target);
  swing(unite.b, spawn(unite.b, CRITIC, { uid: 2 }), unite.target);
  assert.equal(marks(unite.b, unite.target), 0);
});
