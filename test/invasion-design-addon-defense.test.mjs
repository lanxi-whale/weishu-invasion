import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Battle as InvasionBattle } from '../game/server/sim/Battle.js';
import { Battle as DefenseBattle } from '../game_ops/server/sim/Battle.js';
import { DataSource } from '../game_ops/server/sim/simdata.js';
import { getVersionData } from '../game_ops/server/data.js';
import { flatStage, chessRec, enemyRec } from '../game_ops/test/helpers/battleHarness.js';

const SPECIAL = 'mon_v2_addon_special';
const REFLECTION = 'mon_v2_addon_reflection';
const specialShield = unit => unit.findBuff('invasion-v2:shield:特异');
const mirrorShield = unit => unit.findBuff('invasion-v2:shield:折射');
const hound = 'enemy_1165_duhond';
const soldier = 'test_addon_soldier';
const op = chessRec({ id: 'test_addon_caster', stats: { atk: 0, res: 30 }, skill: null });
const data = new DataSource({ chess: { [op.chessId]: op } }, new DataSource(getVersionData('act3autochess@V3_1')));
const rect = { r0: 9, r1: 12, c0: 0, c1: 20 };

function field(Battle) {
  const b = new Battle({ data, stage: flatStage(), rect, timeLimit: 60, autoFinish: false, players: [
    { playerId: 'blue', coords: 'field', units: [{ uid: 1, chessId: op.chessId, row: 9, col: 1 }] },
  ] });
  b.start();
  return { b, caster: b.allyUnits[0] };
}

function spawn(b, uid, x, { species = soldier, tiers = {}, values = {}, gate = 'upper', seat = 'red', hp = 1000 } = {}) {
  return b.spawnEnemy(species, {
    route: { start: [9, x], end: [9, 1], motion: 'WALK', checkpoints: [{ t: 'wait', s: 100 }] },
    pos: [9, x], sourcePlayerId: seat,
    invasionBonds: { version: 'invasion-v2', species, sourceUid: uid, seat, gate, members: Object.keys(tiers), tiers, values },
    ...(species === soldier ? { def: enemyRec({ key: species, hp, speed: 0 }) } : {}),
  });
}

function hit(b, source, target, opts = {}) {
  return b.dealDamage({ source, target, amount: 10, type: 'arts', isAttack: true, calculation: 'resolved', ...opts });
}

for (const [camp, Battle] of [['侵略', InvasionBattle], ['防守', DefenseBattle]]) {
  test(camp + ' 特异在最后一个同种控制结束时按同路生命比例发盾，每枚棋子每回合一次', () => {
    const { b, caster } = field(Battle);
    const config = { tiers: { [SPECIAL]: 1 } };
    const giver = spawn(b, 1, 11, config);
    const duplicate = spawn(b, 1, 11, config);
    const near = spawn(b, 2, 12);
    const weakest = spawn(b, 3, 13, { hp: 2000 });
    const wrongGate = spawn(b, 4, 11, { gate: 'lower' });
    const far = spawn(b, 5, 14);
    near.hp = 300;
    weakest.hp = 400;
    wrongGate.hp = far.hp = 1;
    b.applyStatus(giver, 'bind', { duration: 2, source: caster });
    b.applyStatus(giver, 'bind', { duration: 4, source: caster, refresh: 'independent' });
    assert.equal(weakest.s.shield, 0, 'replacing a control with the same status is not a release');
    const overlap = b.addBuff(giver, { key: 'test:second-bind', status: 'bind', flags: { bind: true }, duration: 4 });
    b.removeStatus(giver, 'bind');
    assert.equal(weakest.s.shield, 0);
    b.removeBuff(giver, overlap);
    assert.equal(specialShield(weakest)?.shield, 160);
    assert.equal(specialShield(weakest).timeLeft, 4);
    assert.equal(near.s.shield + far.s.shield + wrongGate.s.shield, 0);
    hit(b, caster, weakest, { type: 'phys', amount: 160 });
    b.applyStatus(duplicate, 'freeze', { duration: 1, source: caster });
    b.removeStatus(duplicate, 'freeze');
    assert.equal(weakest.s.shield, 0);
    assert.equal(b.errorCount, 0);
  });

  test(camp + ' 特异自然到期可自保，击倒清理和与三种控制无关的状态不触发', () => {
    const { b, caster } = field(Battle);
    const config = { tiers: { [SPECIAL]: 2 } };
    const fallen = spawn(b, 1, 11, config);
    const survivor = spawn(b, 2, 11, config);
    b.applyStatus(fallen, 'stun', { duration: 1, source: caster });
    b.kill(fallen, caster);
    b.removeStatus(fallen, 'stun');
    b.applyStatus(survivor, 'cold', { duration: 0.1, source: caster });
    b._tickBuffs(0.1);
    assert.equal(survivor.s.shield, 0);
    b.applyStatus(survivor, 'freeze', { duration: 0.2, source: caster });
    b._tickBuffs(0.1);
    assert.equal(survivor.s.shield, 0);
    b._tickBuffs(0.1);
    assert.equal(specialShield(survivor)?.shield, 120);
    b._tickBuffs(4);
    assert.equal(survivor.s.shield, 0);
    assert.equal(b.errorCount, 0);
  });

  test(camp + ' 特异三档仅在持盾期间缩短下次实际施加的控制，拒绝施加保留次数', () => {
    const { b, caster } = field(Battle);
    const giver = spawn(b, 1, 11, { tiers: { [SPECIAL]: 3 }, values: { [SPECIAL]: { shieldPct: 18, shieldSeconds: 5 } } });
    const friend = spawn(b, 2, 12);
    b.applyStatus(giver, 'stun', { duration: 1, source: caster });
    b.removeStatus(giver, 'stun');
    assert.equal(specialShield(friend)?.shield, 180);
    assert.equal(specialShield(friend).timeLeft, 5);
    b.on('beforeStatus', ctx => { if (ctx.status === 'freeze') ctx.cancel = true; });
    assert.equal(b.applyStatus(friend, 'freeze', { duration: 10, source: caster }), false);
    b.applyStatus(friend, 'cold', { duration: 10, source: caster });
    assert.equal(friend.findBuff('cold').timeLeft, 10);
    b.applyStatus(friend, 'bind', { duration: 10, source: caster });
    assert.equal(friend.findBuff('bind').timeLeft, 7);
    b.applyStatus(friend, 'stun', { duration: 10, source: caster });
    assert.equal(friend.findBuff('stun').timeLeft, 10);

    const another = spawn(b, 3, 13, { tiers: { [SPECIAL]: 3 } });
    b.applyStatus(another, 'bind', { duration: 1, source: caster });
    b.removeStatus(another, 'bind');
    hit(b, caster, friend, { amount: 500 });
    b.removeStatus(friend, 'bind');
    b.applyStatus(friend, 'bind', { duration: 10, source: caster });
    assert.equal(friend.findBuff('bind').timeLeft, 10);
    assert.equal(b.errorCount, 0);
  });

  test(camp + ' 折射要求原生折射与干员直接法术命中，选最近同路成员，护盾只吸收法术', () => {
    const { b, caster } = field(Battle);
    const cfg = { species: hound, tiers: { [REFLECTION]: 2 } };
    const giver = spawn(b, 1, 11, cfg);
    const sameTile = spawn(b, 2, 11);
    const otherGate = spawn(b, 3, 11, { ...cfg, gate: 'lower' });
    const near = spawn(b, 4, 12, cfg);
    const far = spawn(b, 5, 13, cfg);
    b.step();
    assert.ok(giver.findBuff('ab:refraction'), 'native refraction active');
    const r = caster.s.res;
    hit(b, caster, giver, { type: 'phys' });
    hit(b, caster, giver, { tags: ['periodic'], isAttack: false, attackType: 'BUFF' });
    hit(b, sameTile, giver);
    b.applyStatus(giver, 'silence', { duration: 1, source: caster });
    hit(b, caster, giver);
    b.removeStatus(giver, 'silence');
    assert.equal(near.s.shield, 0);
    const hp = giver.hp;
    hit(b, caster, giver);
    assert.ok(giver.hp < hp);
    const shield = mirrorShield(near);
    assert.equal(shield?.shield, near.s.maxHp * 0.10);
    assert.equal(shield.timeLeft, 4);
    assert.equal(shield.shieldType, 'arts');
    assert.equal(far.s.shield + sameTile.s.shield + otherGate.s.shield + giver.s.shield, 0);
    const before = near.hp;
    hit(b, caster, near, { type: 'phys', amount: 20 });
    assert.equal(near.hp, before - 20);
    assert.equal(shield.shield, near.s.maxHp * 0.10);
    hit(b, caster, near, { amount: 20, isAttack: false, attackType: 'BUFF' });
    assert.equal(near.hp, before - 20);
    assert.equal(shield.shield, near.s.maxHp * 0.1 - 20);
    assert.equal(caster.s.res, r);
    hit(b, caster, near, { amount: shield.shield, isAttack: false, attackType: 'BUFF' });
    assert.equal(caster.s.res, r - 8);
    b._tickBuffs(3);
    assert.equal(caster.s.res, r);
    assert.ok(giver.findBuff('ab:refraction'));
    assert.equal(b.errorCount, 0);
  });

  test(camp + ' 折射忽略无敌、闪避和零伤害，一击同时扣血和耗盾只发一次', () => {
    const { b, caster } = field(Battle);
    const cfg = { species: hound, tiers: { [REFLECTION]: 1 }, values: { [REFLECTION]: { cooldown: 0 } } };
    const giver = spawn(b, 1, 11, cfg);
    const friend = spawn(b, 2, 12, cfg);
    b.step();
    let awards = 0;
    b.on('invasionDesignEffect', event => { if (event.effect === '折射' && event.shield > 0) awards++; });
    b.addBuff(giver, { key: 'test:immune', flags: { invulnerable: true } });
    hit(b, caster, giver);
    b.removeBuff(giver, 'test:immune');
    b.addBuff(giver, { key: 'test:dodge', mods: { dodgeArts: 1 } });
    hit(b, caster, giver, { dodgeMode: 'normal' });
    b.removeBuff(giver, 'test:dodge');
    hit(b, caster, giver, { amount: 0 });
    b.addBuff(giver, { key: 'test:reduction', damageReduction: { arts: 1000 } });
    hit(b, caster, giver);
    b.removeBuff(giver, 'test:reduction');
    assert.equal(awards, 0);
    assert.equal(friend.s.shield, 0);
    b.addBuff(giver, { key: 'test:small-shield', shield: 5 });
    assert.equal(hit(b, caster, giver), 5);
    assert.equal(awards, 1);
    assert.equal(mirrorShield(friend)?.shield, friend.s.maxHp * 0.06);
    assert.equal(b.errorCount, 0);
  });

  test(camp + ' 折射独处时给自己发盾，完全挡住的命中可触发，同一棋子多实体共享冷却', () => {
    const { b, caster } = field(Battle);
    const cfg = { species: hound, tiers: { [REFLECTION]: 1 } };
    const giver = spawn(b, 1, 11, cfg);
    const duplicate = spawn(b, 1, 16, cfg);
    b.step();
    const now = b.time;
    const baseRes = caster.s.res;
    b.addBuff(giver, { key: 'existing', shield: 10, duration: 4 });
    assert.equal(hit(b, caster, giver), 0);
    assert.equal(mirrorShield(giver)?.shield, giver.s.maxHp * 0.06);
    b.time = now + 7.99;
    hit(b, caster, duplicate);
    assert.equal(duplicate.s.shield, 0);
    b.time = now + 8;
    hit(b, caster, duplicate);
    assert.equal(mirrorShield(duplicate)?.shield, duplicate.s.maxHp * 0.06);
    hit(b, caster, duplicate, { amount: duplicate.s.shield });
    assert.equal(caster.s.res, baseRes);
    assert.equal(b.errorCount, 0);
  });
}
