import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Battle } from '../game_ops/server/sim/Battle.js';
import { invasionEffectSnapshot } from '../bridge/balance-invasion-bonds.js';
import { getVersionData } from '../game_ops/server/data.js';
import { DataSource } from '../game_ops/server/sim/simdata.js';
import { chessRec, enemyRec, flatStage } from '../game_ops/test/helpers/battleHarness.js';
import { installInvasionFormations } from '../game_ops/server/sim/battle/invasionDesignFormations.js';

const fighter = chessRec({ id: 'test_formations_fighter', stats: { atk: 0, maxHp: 10000, def: 0, res: 0, blockCnt: 8 }, skill: null });
const data = new DataSource({ chess: { [fighter.chessId]: fighter } }, new DataSource(getVersionData('act3autochess@V3_1')));

function field(BattleClass = Battle) {
  const b = new BattleClass({ data, stage: flatStage(), rect: { r0: 9, r1: 12, c0: 0, c1: 20 }, timeLimit: 60, autoFinish: false,
    players: [{ playerId: 'blue', coords: 'field', units: [12, 13].map((col, i) => ({ uid: i + 1, chessId: fighter.chessId, row: 9, col })) }] });
  b.start();
  const [target, other] = b.allyUnits;
  const spawn = (species, { uid = 7, bond, tier = 1, gate = 'upper', col = 11, row = 9, flying = false, blocked, native = false, offspringKind, parent, legacyMode = false, form = species } = {}) => {
    const tiers = bond ? { ['mon_v2_' + bond]: tier } : {};
    const pos = [row, col];
    const enemy = b.spawnEnemy(form, {
      ownerPlayerId: 'blue', sourcePlayerId: 'red', pos,
      route: { start: pos, end: [9, 2], motion: flying ? 'FLY' : 'WALK', checkpoints: [{ t: 'wait', s: 100 }] },
      ...(native ? {} : { def: enemyRec({ key: species, atk: 100, hp: 1000, speed: 0, applyWay: 'MELEE', motion: flying ? 'FLY' : 'WALK' }) }),
      parent, offspringKind,
      invasionBonds: legacyMode ? null : { version: 'invasion-v2', seat: 'red', gate, species, sourceUid: uid, tiers, members: Object.keys(tiers), trait: { id: 'trait:' + species }, offspring: !!offspringKind, offspringKind },
    });
    if (b._invasionDesign) installInvasionFormations(b._invasionDesign);
    if (blocked) enemy.blockedBy = blocked;
    return enemy;
  };
  const hit = (source, victim, tags = []) => b.dealDamage({ source, target: victim, amount: 50, type: 'phys', isAttack: true, tags });
  return { b, spawn, target, other, hit };
}

test('整合运动 tier 3 protects two blocked units and shares its seat cooldown', () => {
  const { b, spawn, target, hit } = field();
  const blocker = spawn('test_blocked_first', { bond: 'shieldline', tier: 3 });
  const weak = spawn('test_blocked_second', { uid: 8, bond: 'shieldline', tier: 3, col: 10 });
  const striker = spawn('test_striker', { uid: 9, bond: 'shieldline', tier: 3 });
  const wrongLane = spawn('test_wrong_lane', { uid: 10, bond: 'shieldline', tier: 3, gate: 'lower' });
  blocker.hp = 600;
  weak.hp = 400;
  blocker.blockedBy = weak.blockedBy = target;
  b.emit('blocked', { enemy: blocker, blocker: target });
  hit(wrongLane, target);
  hit(blocker, target);
  hit(striker, target, ['invasionDesignExtra']);
  assert.equal(blocker.hp, 600);
  hit(striker, target);
  hit(striker, target);
  assert.equal(blocker.hp, 720);
  assert.equal(blocker.s.shield, 80);
  assert.equal(weak.s.shield, 80);
  assert.equal(b.errorCount, 0);
});

test('校准格 uses lane and position, supports extension and expires', () => {
  const { b, spawn, target, other } = field();
  const source = spawn('test_source');
  const friend = spawn('test_friend', { uid: 8 });
  const wrongLane = spawn('test_wrong_lane', { uid: 9, gate: 'lower' });
  const api = b._invasionDesign;
  const events = [];
  api.on('calibrate', ctx => events.push(ctx));
  api.calibrate(source, target, 5);
  api.calibrate(source, target, 6, { extendBy: 2 });
  assert.equal(api.calibration(friend, target)?.until, b.time + 7);
  assert.equal(api.calibration(friend, other), null);
  assert.equal(api.calibration(wrongLane, target), null);
  assert.equal(events.at(-1).target, target);
  b.time += 7;
  assert.equal(api.calibration(friend, target), null);
  assert.equal(b.errorCount, 0);
});



const apart = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, 'expected ' + expected + ', got ' + actual);
const status = (unit, name) => unit.buffs.some(buff => buff.status === name);
const traitBuff = (unit, name) => unit.findBuff('invasion-v2:' + name);

function stepUntil(battle, condition, deadline) {
  while (battle.time < deadline && !battle.finished && !condition()) battle.step();
  assert.equal(battle.errorCount, 0);
  assert.ok(condition(), 'condition unreachable by ' + deadline);
}

function checkTrait(species, name, verify) {
  test(species + ' ' + name, () => {
    const env = field();
    env.spawn('test_init', { row: 12, col: 19 });
    env.b.kill(env.b.enemies.at(-1));
    verify(env, env.b._invasionDesign);
    assert.equal(env.b.errorCount, 0);
  });
}

checkTrait('enemy_1009_lurker', '潜行引路 uses a real lost stealth transition and shares one activation per source piece', ({ b, spawn, target }, api) => {
  const lurker = spawn('enemy_1009_lurker', { native: true });
  const ally = spawn('test_friend', { uid: 8 });
  assert.equal(traitBuff(ally, '潜行引路'), null);
  b.addBuff(lurker, { key: 'test:revealed', duration: 1, flags: { reveal: true } });
  assert.equal(traitBuff(ally, '潜行引路')?.mods.moveMul, 1.25);
  const duplicate = spawn('enemy_1009_lurker', { native: true });
  b.removeBuff(ally, 'invasion-v2:潜行引路');
  b.addBuff(duplicate, { key: 'test:revealed', duration: 1, flags: { reveal: true } });
  assert.equal(traitBuff(ally, '潜行引路'), null);
  assert.equal(api.hasMark(lurker, target), false);
});

checkTrait('enemy_1019_jshoot', '掩体冷箭 shields the partner after a marked native hit', ({ spawn, target, hit }, api) => {
  const shield = spawn('enemy_1006_shield', { uid: 10, blocked: target });
  const bow = spawn('enemy_1019_jshoot', { col: 9 });
  hit(bow, target);
  assert.equal(shield.s.shield, 0);
  api.emit('blocked', { enemy: shield, blocker: target });
  hit(bow, target, ['invasionDesignExtra']);
  assert.equal(shield.s.shield, 0);
  hit(bow, target);
  assert.equal(shield.s.shield, 70);
});

checkTrait('enemy_1043_zomsbr', '血肉屏障 only reacts to native regeneration', ({ b, spawn }) => {
  const host = spawn('enemy_1043_zomsbr', { native: true });
  const friend = spawn('test_friend', { uid: 8 });
  host.hp -= 500;
  friend.hp = 500;
  b.heal({ source: host, target: host, amount: 10 });
  assert.equal(friend.hp, 500);
  stepUntil(b, () => friend.hp > 500, 2);
  assert.equal(friend.hp, 560);
});

checkTrait('enemy_1064_snsbr', '雪线伏击 freezes an already cold blocker once', ({ spawn, target, other }, api) => {
  const scout = spawn('enemy_1064_snsbr');
  api.battle.applyStatus(target, 'cold', { duration: 3, source: scout });
  api.emit('blocked', { enemy: scout, blocker: target });
  assert.ok(status(target, 'freeze'));
  api.emit('blocked', { enemy: scout, blocker: other });
  assert.equal(status(other, 'cold'), false);
});

checkTrait('enemy_1023_jmage', '暗处穿甲 adds its own weakness while retaining the original scout stack', ({ spawn, target }, api) => {
  const scout = spawn('enemy_1402_tgshd_2', { uid: 8 });
  const mage = spawn('enemy_1023_jmage');
  api.mark(scout, target, '反向侦察');
  api.emit('attack', { enemy: mage, target, targets: [target] });
  assert.equal(api.markSource(mage, target), mage);
  assert.equal(api.markedBy(mage, target, '反向侦察'), true);
  assert.equal(api.markedBy(mage, target, '暗处穿甲'), true);
  assert.equal(traitBuff(target, '暗处穿甲')?.mods.resFlat, -8);
  api.emit('attack', { enemy: mage, target, targets: [target] });
  assert.deepEqual(target.buffs.filter(buff => buff.key.startsWith('invasion-v2:mark:')).map(buff => buff.source),
    [scout, mage]);
});

checkTrait('enemy_1025_reveng', '替阵迎刃 marks its blocker only after crossing half health', ({ spawn, target, b }, api) => {
  const avenger = spawn('enemy_1025_reveng', { blocked: target });
  const lose = amount => b.dealHPLose({ source: null, target: avenger, amount });
  lose(500);
  assert.equal(api.hasMark(avenger, target), false);
  lose(1);
  assert.equal(api.markSource(avenger, target), avenger);
  assert.equal(traitBuff(avenger, '替阵迎刃'), null);
});

checkTrait('enemy_1403_gunsho', '交叉箭阵 is fed by the first physical bolt of a native three-shot volley', ({ b, spawn, target, other }, api) => {
  const bow = spawn('enemy_1403_gunsho', { native: true, col: 9 });
  const ally = spawn('test_partner', { uid: 12 });
  b.on('damageApplied', ({ source, dmg }) => {
    if (source === bow && dmg.tags.includes('nativeQuickCrossbowFirst')) assert.ok(dmg.tags.includes('enemyAbility'));
  });
  const effects = [];
  b.on('invasionDesignEffect', e => effects.push(e));
  b.dealDamage({ source: bow, target, amount: 10, type: 'phys', isAttack: true });
  assert.equal(effects.filter(e => e.effect === '交叉箭阵').length, 0);
  b.after(2, () => api.mark(ally, target));
  stepUntil(b, () => effects.some(e => e.effect === '交叉箭阵'), 6);
  assert.equal(effects.find(e => e.effect === '交叉箭阵').target, other.id);
  const finishAt = b.time + 1;
  stepUntil(b, () => b.time + 1e-8 >= finishAt, finishAt + 0.01);
  assert.equal(effects.filter(e => e.effect === '交叉箭阵').length, 1);
});

checkTrait('enemy_1006_shield', '盾沿牵制 reduces exactly one normal attack from its blocker', ({ b, spawn, target, other, hit }, api) => {
  const shield = spawn('enemy_1006_shield', { blocked: target });
  api.emit('blocked', { enemy: shield, blocker: target });
  assert.ok(api.hasMark(shield, target));
  assert.equal(hit(other, shield), 50);
  assert.equal(b.dealDamage({ source: target, target: shield, type: 'phys', isAttack: true, isSkill: true, amount: 50 }), 50);
  assert.equal(hit(target, shield), 37.5);
  assert.equal(hit(target, shield), 50);
});

checkTrait('enemy_1061_zomshd', '应急输血 gives a nearby low-life ally health and charges the donor only once', ({ spawn, target }, api) => {
  const donor = spawn('enemy_1061_zomshd', { blocked: target });
  const friend = spawn('test_patient', { uid: 8 });
  friend.hp = 400;
  api.emit('blocked', { enemy: donor, blocker: target });
  api.emit('tick', {});
  assert.equal(friend.hp, 400);
  friend.hp = 399;
  api.emit('tick', {});
  assert.equal(donor.hp, 920);
  assert.equal(friend.hp, 539);
  friend.hp = 300;
  api.emit('tick', {});
  assert.equal(friend.hp, 300);
});

checkTrait('enemy_1045_hammer', '落锤开道 reacts to actual stun and encourages the paired marksman', ({ b, spawn, target }, api) => {
  const hammer = spawn('enemy_1045_hammer');
  const friend = spawn('enemy_1403_gunsho', { uid: 8 });
  b.applyStatus(target, 'cold', { duration: 2, source: hammer });
  assert.equal(api.hasMark(hammer, target), false);
  b.applyStatus(target, 'stun', { duration: 2, source: hammer });
  assert.equal(api.markSource(hammer, target), hammer);
  apart(friend.s.atk, 112);
});

checkTrait('enemy_1081_sotisd', '举盾吸火 accepts a ranged normal attack and selects the weakest other ally', ({ b, spawn, target, hit }, api) => {
  const shield = spawn('enemy_1081_sotisd');
  const other = spawn('test_healthy', { uid: 8 });
  const weak = spawn('test_weak', { uid: 9, col: 10 });
  weak.hp = 500;
  hit(target, shield);
  assert.equal(api.hasMark(shield, target), false);
  b.dealDamage({ source: target, target: shield, amount: 50, type: 'phys', isAttack: true, isProjectile: true });
  assert.ok(api.hasMark(shield, target));
  assert.equal(weak.s.shield, 80);
  assert.equal(other.s.shield, 0);
});

checkTrait('enemy_1402_tgshd_2', '反向侦察 adds a second weakness stack under a shield when native exposure lands', ({ b, spawn, target, other, hit }, api) => {
  const scout = spawn('enemy_1402_tgshd_2', { native: true });
  assert.ok(!api.hasMark(scout, target));
  api.shield(scout, scout, '测试护盾', 100000, 4);
  b.dealDamage({ source: target, target: scout, amount: 123, type: 'phys', isAttack: true, tags: ['invasionDesignExtra'] });
  assert.ok(!api.hasMark(scout, target));
  // A completely absorbed attack should still reveal whether the native scout applies exposure.
  hit(other, scout);
  assert.ok(other.findBuff('ab:exposed'));
  assert.deepEqual(b.snapshot().weaknessStacks, [[other.id, 2]]);
});

checkTrait('enemy_1062_rager_2', '濒危破阵 follows the next hit after crossing 40% health within five seconds', ({ b, spawn, target, hit }, api) => {
  const rager = spawn('enemy_1062_rager_2');
  b.dealHPLose({ target: rager, amount: 601 });
  const before = target.hp;
  hit(rager, target, ['invasionDesignExtra']);
  assert.ok(!api.hasMark(rager, target));
  hit(rager, target);
  hit(rager, target);
  assert.equal(before - target.hp, 195);
  assert.ok(api.hasMark(rager, target));
});

checkTrait('enemy_1069_icebrk_2', '碎冰号令 joins a snow squad cold application and encourages its partner', ({ spawn, target, hit }, api) => {
  const snow = spawn('enemy_1064_snsbr', { uid: 8, bond: 'shieldline', tier: 0 });
  const breaker = spawn('enemy_1069_icebrk_2');
  api.emit('blocked', { enemy: snow, blocker: target });
  hit(breaker, target, ['invasionDesignExtra']);
  assert.ok(!status(target, 'freeze'));
  hit(breaker, target);
  assert.ok(status(target, 'freeze'));
  apart(snow.s.atk, 112);
});

checkTrait('enemy_10124_uashld_2', '侧翼盾墙 only extends the ranged partner’s next normal attack', ({ spawn, target }, api) => {
  const shield = spawn('enemy_10124_uashld_2');
  const bow = spawn('enemy_1403_gunsho', { native: true, uid: 8 });
  assert.equal(bow.profile.rangeBonus, undefined);
  api.emit('blocked', { enemy: shield, blocker: target });
  assert.equal(bow.s.shield, bow.s.maxHp * 0.12);
  assert.equal(bow.profile.rangeBonus(api.battle, bow), 0.5);
  api.emit('attack', { enemy: bow, targets: [target], isSkill: true });
  assert.equal(bow.profile.rangeBonus(api.battle, bow), 0.5);
  api.emit('attack', { enemy: bow, targets: [target], isSkill: false });
  assert.equal(bow.profile.rangeBonus(api.battle, bow), 0);
});



checkTrait('enemy_1005_yokai', '无声测绘 gives A1 a calibration to extend, only after coming within one tile', ({ spawn, target, other }, api) => {
  const scout = spawn('enemy_1005_yokai', { flying: true, col: 10 });
  const source = spawn('enemy_1041_lazerd', { uid: 8 });
  api.calibrate(source, target, 5);
  api.emit('move', { enemy: scout, distance: 1, from: { x: scout.x - 1, y: scout.y } });
  assert.equal(api.calibration(source, target).until, 5);
  scout.x = 11;
  api.emit('move', { enemy: scout, distance: 1, from: { x: scout.x - 1, y: scout.y } });
  assert.equal(api.calibration(source, target).until, 7);
  assert.equal(api.calibration(source, other), null);
});

checkTrait('enemy_1041_lazerd', '沿线电弧 hits one adjacent operator after an allied calibration', ({ spawn, target, other, hit }, api) => {
  const scout = spawn('enemy_1005_yokai', { flying: true, uid: 10 });
  const laser = spawn('enemy_1041_lazerd', { flying: true });
  const before = other.hp;
  hit(laser, target);
  assert.equal(other.hp, before);
  api.calibrate(scout, target, 5);
  hit(laser, target);
  hit(laser, target);
  assert.equal(other.hp, before - 35);
});

checkTrait('enemy_1042_frostd', '空降冷区 protects only the closest other aircraft while in range of the calibration', ({ spawn, target, hit }, api) => {
  const frost = spawn('enemy_1042_frostd', { flying: true, col: 10 });
  const bomb = spawn('enemy_1040_bombd', { flying: true, uid: 8 });
  const far = spawn('test_far_aircraft', { flying: true, uid: 9, col: 8 });
  assert.equal(api.calibration(frost, target)?.source, frost);
  assert.equal(hit(target, far), 50);
  assert.equal(hit(target, bomb), 44);
  frost.x = 6;
  assert.equal(hit(target, bomb), 50);
});

checkTrait('enemy_1017_defdrn', '护航编队 returns a shield after an escorted aircraft hits a calibrated tile', ({ spawn, target, hit }, api) => {
  const escort = spawn('enemy_1017_defdrn', { flying: true, col: 9 });
  const friend = spawn('enemy_1112_emppnt', { flying: true, uid: 8 });
  const ground = spawn('test_ground', { uid: 9 });
  api.emit('tick', {});
  assert.equal(friend.s.shield, 100);
  assert.equal(ground.s.shield, 0);
  hit(friend, target);
  assert.equal(escort.s.shield, 0);
  api.calibrate(escort, target, 5);
  api.emit('native', { enemy: friend, kind: 'shellHit', target });
  assert.equal(escort.s.shield, 100);
});

checkTrait('enemy_1040_bombd', '航弹报点 calibrates the native bomb landing and only slows its first victim', ({ b, spawn, target, other }, api) => {
  const bomber = spawn('enemy_1040_bombd', { native: true, flying: true, col: 11 });
  assert.equal(api.calibration(bomber, target), null);
  stepUntil(b, () => api.calibration(bomber, target), 14);
  assert.equal(traitBuff(target, '航弹报点')?.mods.aspd, -12);
  assert.equal(traitBuff(other, '航弹报点'), null);
});

checkTrait('enemy_1112_emppnt', '引导弹幕 waits for a native impact and its delayed one-tile follow-up', ({ b, spawn, target, hit }, api) => {
  const bomber = spawn('test_bomber', { flying: true, uid: 8 });
  const shell = spawn('enemy_1112_emppnt', { native: true, flying: true, col: 11 });
  const notes = [];
  b.on('invasionDesignEffect', e => notes.push(e));
  api.calibrate(bomber, target, 20);
  hit(shell, target);
  assert.equal(notes.filter(e => e.effect === '引导弹幕').length, 0);
  let landedAt;
  api.on('native', event => { if (event.kind === 'shellHit' && event.target === target) landedAt ??= b.time; });
  stepUntil(b, () => notes.some(e => e.effect === '引导弹幕'), 18);
  const events = notes.filter(e => e.effect === '引导弹幕');
  assert.ok(events.every(e => e.at + 1e-8 >= landedAt + 1));
  assert.ok(events.some(e => e.target === target.id));
});

test('无人机 tier 2 uses edited percentages and cannot use its own calibration or the other gate', () => {
  const { b, spawn, hit, target } = field();
  const scout = spawn('test_airscout', { bond: 'airstrike', tier: 2, flying: true });
  const wrongLane = spawn('test_airscout_wrong_gate', { bond: 'airstrike', tier: 2, flying: true, gate: 'lower', uid: 9 });
  const gun = spawn('test_airgun', { bond: 'airstrike', tier: 2, flying: true, uid: 8 });
  gun.invasionBonds.values = { mon_v2_airstrike: { params: { damagePct: 44, attackIntervalPct: 21 } } };
  const before = target.hp;
  hit(scout, target);
  hit(wrongLane, target);
  hit(gun, target);
  hit(gun, target);
  assert.equal(before - target.hp, 244);
  assert.equal(traitBuff(target, '无人机')?.mods.batPct, 0.21);
  assert.equal(b.errorCount, 0);
});

checkTrait('enemy_1373_ltnhor', '弱拍起奏 heals an already encouraged partner only on its first attack', ({ spawn, target }, api) => {
  const horn = spawn('enemy_1373_ltnhor');
  const partner = spawn('enemy_1375_ltnclr_2', { uid: 8 });
  const wrong = spawn('enemy_1375_ltnclr_2', { uid: 9, gate: 'lower' });
  partner.hp = wrong.hp = 500;
  api.encourage(wrong, wrong, '测试');
  api.encourage(horn, partner, '测试');
  api.emit('attack', { enemy: horn, target, targets: [target] });
  api.emit('attack', { enemy: horn, target, targets: [target] });
  assert.equal(partner.hp, 560);
  assert.equal(wrong.hp, 500);
});

checkTrait('enemy_1373_ltnhor_2', '双声应答 marks both targets after the native double-target attack with the drummer’s encouragement', ({ b, spawn, target, other }, api) => {
  const horn = spawn('enemy_1373_ltnhor_2', { native: true, col: 12, row: 10 });
  b.addBuff(horn, { key: 'test:hold-position', persist: true, flags: { noMove: true } });
  const drum = spawn('enemy_1376_ltndru', { uid: 8, col: 11 });
  const shots = [];
  b.on('damageApplied', ({ source, target, dmg }) => {
    if (source === horn && dmg.isAttack) shots.push([dmg.attackId, target]);
  });
  assert.equal(api.hasMark(horn, target), false);
  stepUntil(b, () => horn.stats.attacks === 1, 3);
  assert.equal(api.hasMark(horn, target), false);
  b.every(3, () => api.encourage(drum, horn, '近路响鼓'));
  stepUntil(b, () => api.hasMark(horn, target) && api.hasMark(horn, other), 20);
  assert.ok(shots.some(([id, victim]) => victim === target && shots.some(([same, v]) => same === id && v === other)));
});

checkTrait('enemy_1376_ltndru', '近路响鼓 gives a ranged partner one 15% damage bonus', ({ spawn, target, hit }, api) => {
  const drum = spawn('enemy_1376_ltndru', { col: 8 });
  const horn = spawn('enemy_1373_ltnhor_2', { uid: 8, native: true });
  api.emit('tick', {});
  assert.equal(traitBuff(horn, '鼓舞'), null);
  drum.x = 9;
  api.emit('tick', {});
  assert.equal(traitBuff(horn, '鼓舞')?.mods.atkPct, 0.12);
  assert.equal(hit(horn, target), 57.5);
  assert.equal(hit(horn, target), 50);
});

checkTrait('enemy_1375_ltnclr', '延音回护 requires three full seconds of unblocked time', ({ b, spawn, target }, api) => {
  const clarinet = spawn('enemy_1375_ltnclr');
  const drum = spawn('enemy_1376_ltndru', { uid: 8 });
  const attack = () => api.emit('attack', { enemy: clarinet, target, targets: [target] });
  b.time = 2.9;
  attack();
  assert.equal(drum.s.shield, 0);
  b.time = 3;
  attack();
  assert.equal(drum.s.shield, 80);
});

checkTrait('enemy_1375_ltnclr_2', '重音休止 slows a target when encouraged and only adds damage when marked', ({ spawn, target, other, hit }, api) => {
  const clarinet = spawn('enemy_1375_ltnclr_2');
  const horn = spawn('enemy_1373_ltnhor_2', { uid: 8 });
  hit(clarinet, target);
  assert.equal(traitBuff(target, '重音休止'), null);
  api.mark(horn, target, '双声应答');
  api.encourage(horn, clarinet, '双声应答');
  const before = target.hp;
  hit(clarinet, target);
  assert.equal(before - target.hp, 78);
  assert.equal(traitBuff(target, '重音休止')?.mods.aspd, -20);
  hit(clarinet, other);
  assert.equal(traitBuff(other, '重音休止'), null);
});

checkTrait('enemy_1376_ltndru_2', '余音不绝 only rewards two distinct native attack targets in the same volley', ({ b, spawn, target, other }, api) => {
  const drum = spawn('enemy_1376_ltndru_2');
  const clarinet = spawn('enemy_1375_ltnclr', { uid: 8 });
  clarinet.hp = 500;
  const hit = (target, attackId) => b.dealDamage({ source: drum, target, attackId, amount: 20, type: 'arts', isAttack: true, isSplash: true });
  hit(target, 50);
  hit(other, 51);
  hit(other, 51);
  assert.equal(clarinet.hp, 500);
  api.encourage(clarinet, drum, '测试');
  hit(target, 51);
  assert.equal(clarinet.hp, 580);
  assert.equal(traitBuff(clarinet, '余音不绝')?.mods.moveMul, 1.2);
});

test('巫王余响 gives the injured partner a return beat which only increases attack', () => {
  const { b, spawn, target } = field();
  const first = spawn('test_first_musician', { bond: 'ensemble', tier: 2, uid: 8 });
  const second = spawn('test_second_musician', { bond: 'ensemble', tier: 2, uid: 9 });
  const api = b._invasionDesign;
  first.hp = second.hp = 500;
  api.emit('blocked', { enemy: first, blocker: target });
  const attack = enemy => api.emit('attack', { enemy, targets: [target], target, isSkill: false });
  attack(second);
  assert.equal(first.hp, 580);
  apart(first.s.atk, 112);
  // Allow the seat cooldown to recover while leaving the distinct return beat active.
  b.time = 4;
  api.encourage(second, first, '巫王余响·返拍');
  attack(first);
  assert.equal(second.hp, 500);
  assert.equal(b.errorCount, 0);
});



checkTrait('enemy_9006_actoxi', '裂口试剂 ties a native death to the first periodic damage on its calibration', ({ b, spawn, target, other }, api) => {
  const toxin = spawn('enemy_9006_actoxi');
  const parasite = spawn('enemy_9007_acelem', { uid: 8 });
  b.kill(toxin, target);
  assert.ok(api.calibration(parasite, target));
  b.dealDamage({ source: parasite, target, amount: 10, type: 'arts', isAttack: true });
  b.dealDamage({ source: parasite, target: other, amount: 10, type: 'arts', tags: ['dot'] });
  assert.equal(traitBuff(target, '裂口试剂'), null);
  assert.equal(traitBuff(other, '裂口试剂'), null);
  b.dealDamage({ source: parasite, target, amount: 10, type: 'arts', tags: ['dot'] });
  assert.equal(target.s.healingTakenMul, 0.7);
  b.removeBuff(target, 'invasion-v2:裂口试剂');
  b.dealDamage({ source: parasite, target, amount: 10, type: 'arts', tags: ['dot'] });
  assert.equal(traitBuff(target, '裂口试剂'), null);
});

checkTrait('enemy_9008_acbunn', '三点穿测 heals its experiment partner only while stealth is active', ({ b, spawn, target, hit }, api) => {
  const bunny = spawn('enemy_9008_acbunn', { native: true });
  const mirror = spawn('enemy_9011_acrefr', { uid: 8 });
  mirror.hp = 500;
  api.calibrate(mirror, target, 6);
  b.addBuff(bunny, { key: 'test:reveal', duration: 4, flags: { reveal: true } });
  hit(bunny, target);
  assert.equal(mirror.hp, 500);
  b.removeBuff(bunny, 'test:reveal');
  hit(bunny, target);
  assert.equal(mirror.hp, 550);
});

checkTrait('enemy_9010_acpupp', '再生样本 calibrates the real knockout source and heals on native resurrection', ({ b, spawn, target, other }, api) => {
  const puppet = spawn('enemy_9010_acpupp', { native: true });
  const friend = spawn('enemy_9008_acbunn', { uid: 8 });
  friend.hp = 400;
  b.dealDamage({ source: target, target: puppet, amount: 100000, type: 'true', isAttack: true });
  assert.equal(api.calibration(puppet, target), null);
  stepUntil(b, () => api.calibration(puppet, target), 4);
  assert.equal(api.calibration(puppet, other), null);
  assert.equal(friend.hp, 400);
  stepUntil(b, () => friend.hp === 500, 25);
});

checkTrait('enemy_9011_acrefr', '反光记录 protects only the first direct arts damage during refraction', ({ b, spawn, target }, api) => {
  const mirror = spawn('enemy_9011_acrefr', { native: true });
  stepUntil(b, () => mirror.findBuff('ab:refraction'), 1);
  const dmg = tags => b.dealDamage({ source: target, target: mirror, amount: 100, type: 'arts', isAttack: true, tags });
  assert.ok(mirror.findBuff('ab:refraction'));
  dmg(['dot']);
  assert.equal(api.calibration(mirror, target), null);
  const first = dmg([]);
  assert.ok(api.calibration(mirror, target));
  const second = dmg([]);
  apart(first, second * 0.80);
});

checkTrait('enemy_9031_acrefd', '镜面遗赠 supplies its partner’s shield and records the killing operator only once', ({ b, spawn, target, other }, api) => {
  const mirror = spawn('enemy_9031_acrefd');
  const friend = spawn('enemy_9040_accrit', { uid: 8 });
  b.kill(mirror, target);
  assert.equal(friend.s.shield, 120);
  assert.ok(api.calibration(friend, target));
  assert.equal(api.calibration(friend, other), null);
  const duplicate = spawn('enemy_9031_acrefd');
  b.kill(duplicate, other);
  assert.equal(api.calibration(friend, other), null);
});

checkTrait('enemy_9040_accrit', '剪除组织 debuffs the first native hit on a calibration and keeps the original healing block', ({ spawn, target, other, hit }, api) => {
  const tissue = spawn('enemy_9040_accrit', { native: true });
  const mirror = spawn('enemy_9031_acrefd', { uid: 8 });
  api.calibrate(mirror, target, 5);
  hit(tissue, other);
  assert.equal(traitBuff(other, '剪除组织'), null);
  hit(tissue, target);
  assert.equal(traitBuff(target, '剪除组织')?.mods.aspd, -15);
  assert.ok(target.s.healingTakenMul < 1 || target.s.flags.noHeal);
});

checkTrait('enemy_9009_acfort', '空投记录 consumes native ammo and shields the other flyer on a calibrated hit', ({ b, spawn, target, other }, api) => {
  b.retreat(other, { permanent: true });
  const cloud = spawn('enemy_9009_acfort', { native: true, flying: true });
  const friend = spawn('test_escort', { uid: 8, flying: true });
  assert.ok(api.calibration(cloud, target));
  assert.equal(friend.s.shield, 0);
  cloud.mem.ab.ammo = 1;
  // Start with exactly one loaded round and an active native attack-turn skill.
  const skill = cloud.mem.ab.list.find(x => x.sk?.key === 'FireWeapon' || x.sk?.prefabKey === 'FireWeapon' || x.sk?.id === 'FireWeapon')
    ?? cloud.mem.ab.list.filter(x => x.fire).at(-1);
  skill.left = 0;
  stepUntil(b, () => friend.s.shield > 0, 5);
  assert.equal(friend.s.shield, 100);
  assert.equal(cloud.mem.ab.ammo, 0);
});

checkTrait('enemy_9034_acblk', '影缝 calibrates only when the actual stealth drops', ({ b, spawn, target, other }, api) => {
  const shadow = spawn('enemy_9034_acblk', { native: true });
  assert.equal(api.calibration(shadow, target), null);
  shadow.blockedBy = other;
  b._observeEnemyStealth(shadow);
  assert.ok(api.calibration(shadow, other));
  assert.equal(api.calibration(shadow, target), null);
});

checkTrait('enemy_9039_acrefm', '法术回读 suppresses one normal attack from an arts attacker recorded on a calibration', ({ b, spawn, target, hit }, api) => {
  const mirror = spawn('enemy_9039_acrefm');
  const partner = spawn('enemy_9034_acblk', { uid: 8 });
  api.calibrate(partner, target, 5);
  b.dealDamage({ source: target, target: mirror, amount: 50, type: 'phys', isAttack: true });
  assert.equal(hit(target, mirror), 50);
  b.dealDamage({ source: target, target: mirror, amount: 50, type: 'arts', isAttack: true });
  assert.equal(hit(target, partner), 40);
  assert.equal(hit(target, partner), 50);
});

checkTrait('enemy_9007_acelem', '淤痕留样 requires a genuine native attachment and ignores its own poison', ({ b, spawn, target }, api) => {
  const parasite = spawn('enemy_9007_acelem', { native: true });
  const toxin = spawn('enemy_9006_actoxi', { uid: 8 });
  const notes = [];
  b.on('invasionDesignEffect', e => notes.push(e));
  parasite.blockedBy = target;
  stepUntil(b, () => api.calibration(parasite, target), 3);
  const harm = source => b.dealDamage({ source, target, amount: 10, type: 'arts', tags: ['dot'] });
  harm(parasite);
  assert.equal(notes.filter(e => e.effect === '淤痕留样').length, 0);
  harm(toxin);
  harm(toxin);
  assert.equal(notes.filter(e => e.effect === '淤痕留样').length, 1);
  assert.ok(notes.find(e => e.effect === '淤痕留样').damage > 0);
});

checkTrait('enemy_9022_acdumm', '读谱瞄准 uses the mirror’s calibration for native normal damage and adjacent healing', ({ spawn, target, hit }, api) => {
  const bow = spawn('enemy_9022_acdumm');
  const mirror = spawn('enemy_9011_acrefr', { uid: 8 });
  mirror.hp = 500;
  api.calibrate(mirror, target, 5);
  hit(bow, target, ['invasionDesignExtra']);
  assert.equal(mirror.hp, 500);
  const before = target.hp;
  hit(bow, target);
  assert.equal(target.hp, before - 80);
  assert.equal(mirror.hp, 540);
});

test('假想敌 tier 3 shield applies only on another member’s calibrated original hit and encourages after real break', () => {
  const { b, spawn, target, hit } = field();
  const source = spawn('test_first_sample', { bond: 'simulant', tier: 3 });
  const follow = spawn('test_follower', { bond: 'simulant', tier: 3, uid: 8 });
  const ally = spawn('test_local', { bond: 'simulant', tier: 3, uid: 9 });
  const wrong = spawn('test_other_gate', { bond: 'simulant', tier: 3, uid: 10, gate: 'lower' });
  hit(target, source);
  hit(source, target);
  hit(wrong, target);
  assert.equal(source.s.shield + wrong.s.shield, 0);
  hit(follow, target);
  hit(ally, target);
  assert.equal(follow.s.shield, 160);
  assert.equal(ally.s.shield, 0);
  for (let i = 0; i < 4; i++) hit(target, follow);
  assert.equal(follow.s.shield, 0);
  assert.ok(traitBuff(source, '鼓舞'));
  assert.ok(traitBuff(follow, '鼓舞'));
  assert.equal(traitBuff(wrong, '鼓舞'), null);
  assert.equal(b.errorCount, 0);
});

checkTrait('enemy_1131_sbeast', '雏群护母 responds to original death splitting but not another type of summon', ({ b, spawn, target }, api) => {
  const mother = spawn('enemy_1131_sbeast', { native: true });
  const friend = spawn('enemy_10127_rkmbst_2', { uid: 8 });
  friend.hp = 500;
  api.emit('spawnChild', { enemy: mother, child: friend, offspringKind: 'summon' });
  assert.equal(friend.hp, 500);
  b.kill(mother, target);
  stepUntil(b, () => friend.hp > 500, 3);
  assert.equal(friend.hp, 570);
});

checkTrait('enemy_1132_sarchn', '蛛壳育床 heals a genuine other original when it reaches the death tile', ({ b, spawn, target }, api) => {
  const spider = spawn('enemy_1132_sarchn');
  const friend = spawn('enemy_1133_harchn', { uid: 8 });
  const child = spawn('test_splinter', { offspringKind: 'split', parent: spider });
  friend.hp = child.hp = 500;
  b.kill(spider, target);
  api.emit('enterCell', { enemy: child, to: api.cell(spider) });
  assert.equal(child.hp, 500);
  api.emit('enterCell', { enemy: friend, to: api.cell(spider) });
  assert.equal(friend.hp, 600);
});

checkTrait('enemy_1133_harchn', '活体巢卫 distinguishes the actual timed split from a death summon', ({ b, spawn }, api) => {
  const brood = spawn('enemy_1133_harchn', { native: true });
  const friend = spawn('enemy_10127_rkmbst_2', { uid: 8 });
  friend.hp = 600;
  api.emit('spawnChild', { enemy: brood, child: friend, offspringKind: 'death' });
  assert.equal(friend.s.shield, 0);
  stepUntil(b, () => friend.s.shield > 0, 10);
  assert.equal(friend.s.shield, 80);
});

checkTrait('enemy_10127_rkmbst_2', '幼体庇护 targets a true nearby original split after an incoming direct hit', ({ spawn, target, hit, b }, api) => {
  const guardian = spawn('enemy_10127_rkmbst_2');
  const brood = spawn('enemy_1133_harchn', { uid: 8 });
  const summon = spawn('test_summon', { offspringKind: 'summon', parent: brood, uid: 8 });
  const split = spawn('test_split', { offspringKind: 'split', parent: brood, uid: 8 });
  const wrong = spawn('test_far_split', { offspringKind: 'split', parent: brood, uid: 8, col: 7 });
  summon.hp = wrong.hp = 200;
  split.hp = 500;
  b.dealDamage({ source: target, target: guardian, amount: 20, type: 'arts', tags: ['dot'] });
  assert.equal(split.s.shield, 0);
  hit(target, guardian);
  assert.equal(split.s.shield, 200);
  assert.equal(summon.s.shield + wrong.s.shield, 0);
});

test('变异生物 shields after a native split, with one cooldown per seat and no trait recursion', () => {
  const { b, spawn, target } = field();
  const parent = spawn('enemy_1131_sbeast', { native: true, bond: 'budding' });
  const friend = spawn('enemy_10127_rkmbst_2', { bond: 'budding', uid: 8 });
  const notes = [];
  b.on('invasionDesignEffect', e => notes.push(e));
  b.kill(parent, target);
  stepUntil(b, () => friend.s.shield > 0, 3);
  assert.equal(friend.s.shield, 80);
  assert.equal(notes.filter(e => e.effect === '变异生物').length, 1);
});



checkTrait('enemy_1165_duhond', '焦痕引线 waits for two travelled tiles at block and repeats no fire in the wave', ({ spawn, target, other }, api) => {
  const dog = spawn('enemy_1165_duhond');
  api.emit('blocked', { enemy: dog, blocker: target, travel: { total: 1.9 } });
  assert.equal(api.emberAt(dog, api.cell(target)), null);
  api.emit('blocked', { enemy: dog, blocker: target, travel: { total: 2 } });
  assert.ok(api.emberAt(dog, api.cell(target)));
  api.emit('blocked', { enemy: dog, blocker: other, travel: { total: 3 } });
  assert.equal(api.emberAt(dog, api.cell(other)), null);
});

checkTrait('enemy_1166_dusbr', '潜伏测位 leaves a mark after two continuous tiles and shields the scout near allied fire', ({ spawn, target }, api) => {
  const scout = spawn('enemy_1166_dusbr');
  const partner = spawn('enemy_1168_dumage', { uid: 8 });
  api.ember(partner, target);
  const move = continuous => api.emit('move', { enemy: scout, distance: 1, from: { x: 10, y: 9 }, travel: { run: 1, continuous } });
  move(1.99);
  assert.equal(scout.s.shield, 0);
  assert.equal(api.hasMark(scout, target), false);
  move(2);
  assert.equal(scout.s.shield, 80);
  assert.ok(api.hasMark(scout, target));
});

checkTrait('enemy_1288_duskls', '借火攻垒 uses the scout’s fire and adds a native husk fire at the warrior', ({ b, spawn, target, hit }, api) => {
  const scout = spawn('enemy_1165_duhond', { uid: 8 });
  const warrior = spawn('enemy_1288_duskls', { native: true });
  const notes = [];
  b.on('invasionDesignEffect', event => notes.push(event));
  hit(warrior, target);
  assert.equal(notes.filter(e => e.effect === '借火攻垒').length, 0);
  api.ember(scout, target);
  hit(warrior, target);
  hit(warrior, target);
  assert.equal(notes.filter(e => e.effect === '借火攻垒').length, 1);
  b.kill(warrior, target);
  assert.equal(api.emberAt(warrior, api.cell(warrior))?.source, warrior);
});

checkTrait('enemy_1168_dumage', '折光弹 ignites a marked cell and lowers RES on a later already-burning marked cell', ({ b, spawn, target, other, hit }, api) => {
  const mage = spawn('enemy_1168_dumage');
  const scout = spawn('enemy_1166_dusbr', { uid: 8 });
  hit(mage, target);
  assert.equal(api.emberAt(mage, api.cell(target)), null);
  api.mark(scout, target);
  hit(mage, target);
  assert.ok(api.emberAt(mage, api.cell(target)));
  assert.equal(traitBuff(target, '折光弹'), null);
  b.time = 6;
  api.mark(scout, other);
  api.ember(scout, other);
  hit(mage, other);
  assert.equal(traitBuff(other, '折光弹')?.mods.resFlat, -8);
});

checkTrait('enemy_1169_duphlx', '结阵向前 shields the weakest newly joined neighbor, amplified by adjacent fire', ({ spawn, target, b }, api) => {
  const warrior = spawn('enemy_1169_duphlx', { col: 11 });
  const vanguard = spawn('enemy_1170_dushld', { uid: 9, col: 9 });
  const weak = spawn('test_weak', { uid: 8, col: 13 });
  vanguard.hp = 600;
  weak.hp = 400;
  api.ember(warrior, target);
  api.emit('tick', {});
  assert.equal(vanguard.s.shield + weak.s.shield, 0);
  weak.x = 12;
  vanguard.x = 10;
  api.emit('tick', {});
  assert.equal(weak.s.shield, 130);
  assert.equal(vanguard.s.shield, 0);
  b.time = 12;
  b.removeBuff(weak, 'invasion-v2:shield:结阵向前');
  api.emit('tick', {});
  assert.equal(weak.s.shield, 0);
});

checkTrait('enemy_1170_dushld', '迎法盾击 spends the first arts counter and receives its bonus after shield absorption', ({ b, spawn, target, hit }, api) => {
  const guard = spawn('enemy_1170_dushld');
  const friend = spawn('enemy_1169_duphlx', { uid: 8 });
  hit(target, guard);
  hit(guard, target);
  assert.equal(api.hasMark(guard, target), false);
  api.shield(friend, guard, '测试盾', 15, 4);
  b.dealDamage({ source: target, target: guard, type: 'arts', isAttack: true, amount: 50 });
  const before = target.hp;
  hit(guard, target);
  hit(guard, target);
  assert.equal(before - target.hp, 135);
  assert.equal(api.markSource(guard, target), guard);
});

checkTrait('enemy_1292_duskld', '火后重整 heals by the adjacent fire and shares one chance across health and revival', ({ b, spawn, target }, api) => {
  const guard = spawn('enemy_1292_duskld');
  const partner = spawn('enemy_1288_duskls', { uid: 8 });
  api.ember(partner, target);
  b.dealHPLose({ target: guard, amount: 600 });
  assert.equal(partner.s.shield, 0);
  b.dealHPLose({ target: guard, amount: 1 });
  assert.equal(guard.hp, 479);
  assert.equal(partner.s.shield, 120);
  b.removeBuff(partner, 'invasion-v2:shield:火后重整');
  api.emit('revive', { enemy: guard });
  assert.equal(partner.s.shield, 0);
});

checkTrait('enemy_1174_duholy', '卫队传讯 marks the attacker and shields the nearest genuinely stealthed ally', ({ b, spawn, target, hit }, api) => {
  const holy = spawn('enemy_1174_duholy');
  const blade = spawn('enemy_1175_dushdo_2', { uid: 8, native: true });
  b.addBuff(blade, { key: 'test:reveal', duration: 4, flags: { reveal: true } });
  hit(target, holy);
  assert.equal(api.hasMark(holy, target), false);
  b.removeBuff(blade, 'test:reveal');
  hit(target, holy);
  assert.equal(blade.s.shield, blade.s.maxHp * 0.1);
  assert.ok(api.hasMark(holy, target));
});

checkTrait('enemy_1175_dushdo_2', '烟中剔刃 burns the blocker’s tile and charges only the first hit when the guard is nearby', ({ b, spawn, target, hit }, api) => {
  const blade = spawn('enemy_1175_dushdo_2', { native: true });
  spawn('enemy_1174_duholy', { uid: 8 });
  const logs = [];
  b.on('invasionDesignEffect', e => logs.push(e));
  hit(blade, target);
  assert.equal(logs.filter(e => e.effect === '烟中剔刃').length, 0);
  blade.blockedBy = target;
  b._observeEnemyStealth(blade);
  assert.equal(api.emberAt(blade, api.cell(target))?.source, blade);
  hit(blade, target);
  hit(blade, target);
  assert.equal(logs.filter(e => e.effect === '烟中剔刃').length, 1);
});

test('深池 tier 3 ignites its allied marked target and only the weakest adjacent operator as the second tile', () => {
  const { b, spawn, target, other, hit } = field();
  const source = spawn('test_flamer', { bond: 'dublinn', tier: 3 });
  const friend = spawn('test_follower', { bond: 'dublinn', tier: 3, uid: 8 });
  const api = b._invasionDesign;
  const damage = (source, target) => b.dealDamage({ source, target, type: 'arts', amount: 25, isAttack: true });
  damage(target, source);
  hit(source, target);
  assert.equal(api.emberAt(friend, api.cell(target)), null);
  hit(friend, target);
  assert.equal(api.emberAt(friend, api.cell(target))?.until, 5);
  assert.equal(api.emberAt(friend, api.cell(other))?.until, 3);
  assert.equal(api.emberAt(friend, api.cell(other))?.secondary, true);
  assert.equal(b.errorCount, 0);
});

checkTrait('enemy_1000_gopro_2', '探路短吠 finds an operator ahead on a never visited cell and speeds the other hound', ({ spawn, target }, api) => {
  const lead = spawn('enemy_1000_gopro_2', { col: 9 });
  const partner = spawn('enemy_1325_cbgpro', { uid: 8, col: 8 });
  const veteran = spawn('test_already_here', { uid: 9, col: 10 });
  const enter = (enemy, x) => {
    const from = api.cell(enemy);
    enemy.x = x;
    api.emit('enterCell', { enemy, from, to: api.cell(enemy) });
  };
  enter(lead, 10);
  assert.equal(api.hasMark(lead, target), false);
  enter(lead, 11);
  assert.equal(api.hasMark(lead, target), true);
  assert.equal(traitBuff(partner, '探路短吠')?.mods.moveMul, 1.15);
  assert.equal(traitBuff(veteran, '探路短吠'), null);
});

checkTrait('enemy_1325_cbgpro', '循声压阵 uses just one boost and heals the other hound after striking its mark', ({ b, spawn, target, hit }, api) => {
  const dog = spawn('enemy_1325_cbgpro');
  const partner = spawn('enemy_1000_gopro_2', { uid: 8 });
  partner.hp = 500;
  const notes = [];
  b.on('invasionDesignEffect', e => notes.push(e));
  api.mark(partner, target, '探路短吠');
  api.moveSpeed(dog, dog, 0.2, 3, '自身');
  hit(dog, target);
  assert.equal(notes.filter(e => e.effect === '循声压阵').length, 0);
  api.moveSpeed(partner, dog, 0.2, 3, '猎犬');
  hit(dog, target);
  hit(dog, target);
  assert.equal(notes.filter(e => e.effect === '循声压阵' && e.damage).length, 1);
  assert.equal(partner.hp, 560);
});

test('猎犬 sends its edited speed and duration after the configured continuous distance', () => {
  const { b, spawn } = field();
  const scout = spawn('test_scout', { bond: 'hounds' });
  const group = spawn('test_partner', { bond: 'hounds', uid: 8 });
  const wrong = spawn('test_other_gate', { bond: 'hounds', uid: 9, gate: 'lower' });
  const api = b._invasionDesign;
  scout.invasionBonds.values = { mon_v2_hounds: { params: { moveTiles: 3, speedPct: 31, duration: 4 } } };
  const move = continuous => api.emit('move', { enemy: scout, from: { x: 11, y: 9 }, distance: 1, travel: { run: 0, continuous } });
  move(2);
  assert.equal(traitBuff(group, '猎犬'), null);
  move(3);
  assert.equal(traitBuff(group, '猎犬')?.mods.moveMul, 1.31);
  assert.equal(traitBuff(group, '猎犬')?.duration, 4);
  assert.equal(traitBuff(wrong, '猎犬'), null);
  assert.equal(b.errorCount, 0);
});



test('edited formation parameters reach settlement in both simulators', async () => {
  const { Battle: InvasionBattle } = await import('../game/server/sim/Battle.js');
  for (const BattleClass of [Battle, InvasionBattle]) {
    const { b, spawn, target, other, hit } = field(BattleClass);
    const api = () => b._invasionDesign;
    const snapshot = (unit, bond, patch) => {
      const id = 'mon_v2_' + bond;
      unit.invasionBonds.values = { [id]: invasionEffectSnapshot(id, unit.invasionBonds.tiers[id], patch) };
    };
    const shield = spawn('test_edited_shield', { bond: 'shieldline', tier: 3, uid: 21, blocked: target });
    const striker = spawn('test_edited_striker', { bond: 'shieldline', tier: 3, uid: 22 });
    const tooFar = spawn('test_edited_far', { bond: 'shieldline', tier: 3, uid: 23, col: 10, blocked: target });
    snapshot(striker, 'shieldline', { healPct3: 93, shieldPct3: 9, shieldSeconds: 1, radius: 0, cooldown: 10 });
    shield.hp = 500;
    api().emit('blocked', { enemy: shield, blocker: target });
    hit(striker, target);
    assert.equal(shield.hp, 1000);
    assert.equal(shield.s.shield, 90);
    assert.equal(shield.findBuff('invasion-v2:shield:整合运动').timeLeft, 1);
    assert.equal(tooFar.s.shield, 0);
    shield.hp = 500;
    b.time = 3;
    hit(striker, target);
    assert.equal(shield.hp, 500);

    const clar = spawn('test_edited_ensemble', { bond: 'ensemble', tier: 2, uid: 24 });
    const drum = spawn('test_edited_second_ensemble', { bond: 'ensemble', tier: 2, uid: 25 });
    snapshot(drum, 'ensemble', { healPct2: 13, cooldown: 10 });
    clar.hp = 550;
    api().encourage(clar, drum, '测试');
    const attack = () => api().emit('attack', { enemy: drum, targets: [target], target, isSkill: false });
    attack();
    assert.equal(clar.hp, 680);
    b.time += 5;
    api().encourage(clar, drum, '测试');
    attack();
    assert.equal(clar.hp, 680);

    const first = spawn('test_edited_sample', { bond: 'simulant', tier: 3, uid: 26, gate: 'lower' });
    const second = spawn('test_edited_followup', { bond: 'simulant', tier: 3, uid: 27, gate: 'lower' });
    const rec = spawn('test_edited_recorder', { bond: 'simulant', tier: 3, uid: 28, col: 10, gate: 'lower' });
    snapshot(first, 'simulant', { duration: 3 });
    snapshot(second, 'simulant', { shieldPct3: 17, shieldSeconds: 2, radius: 0 });
    hit(target, first);
    assert.equal(api().calibration(first, target).until, b.time + 3);
    hit(second, target);
    assert.equal(second.s.shield, 170);
    assert.equal(second.findBuff('invasion-v2:shield:假想敌').timeLeft, 2);
    for (let i = 0; i < 4; i++) hit(target, second);
    assert.equal(second.s.shield, 0);
    assert.ok(traitBuff(second, '鼓舞'));
    assert.equal(traitBuff(rec, '鼓舞'), null);

    const mother = spawn('test_edited_budding', { bond: 'budding', uid: 29, col: 15 });
    const heir = spawn('test_edited_heir', { uid: 30, col: 16 });
    snapshot(mother, 'budding', { shieldPct: 21, shieldSeconds: 6, cooldown: 9 });
    const child = () => spawn('test_edited_child', { uid: 29, col: 16, parent: mother, offspringKind: 'death' });
    child();
    assert.equal(heir.s.shield, 210);
    assert.equal(heir.findBuff('invasion-v2:shield:变异生物').timeLeft, 6);
    b.removeBuff(heir, 'invasion-v2:shield:变异生物');
    b.time += 5;
    child();
    assert.equal(heir.s.shield, 0);

    const marker = spawn('test_edited_dub', { bond: 'dublinn', tier: 3, uid: 31 });
    const flamer = spawn('test_edited_fire', { bond: 'dublinn', tier: 3, uid: 32 });
    snapshot(flamer, 'dublinn', { emberSeconds3: 7, sideEmberSeconds3: 2, cooldown3: 11 });
    api().mark(marker, target);
    hit(flamer, target);
    assert.equal(api().emberAt(flamer, api().cell(target)).until, b.time + 7);
    assert.equal(api().emberAt(flamer, api().cell(other)).until, b.time + 2);
    b.time += 6;
    api().mark(marker, other);
    hit(flamer, other);
    assert.equal(api().emberAt(flamer, api().cell(other)), null);
    assert.equal(b.errorCount, 0);
  }
});

test('the advanced light crossbow honours cover and resumes a valid native volley from exposure', () => {
  const { b, spawn, target, other } = field();
  b.retreat(other, { permanent: true });
  const bow = spawn('enemy_1403_gunsho', { native: true, col: 9, form: 'enemy_1403_gunsho_2' });
  const partner = spawn('test_shield_cover', { uid: 8 });
  const hitNames = [];
  b.on('damageApplied', ({ source, dmg }) => { if (source === bow) hitNames.push(dmg.tags); });
  b.grid.setObstacle(9, 10, true, 'crate');
  const waitUntil = t => stepUntil(b, () => b.time + 1e-8 >= t, t + 0.01);
  waitUntil(3);
  assert.equal(hitNames.length, 0);
  b.addBuff(target, { key: 'ab:exposed', duration: 4 });
  b._invasionDesign.mark(partner, target);
  stepUntil(b, () => hitNames.length === 3, 6);
  assert.equal(hitNames.filter(tags => tags.includes('nativeQuickCrossbowFirst')).length, 1);
});

test('a completely absorbed arts hit arms 迎法盾击', () => {
  const { b, spawn, target, hit } = field();
  const guard = spawn('enemy_1170_dushld');
  const friend = spawn('enemy_1169_duphlx', { uid: 9 });
  const api = b._invasionDesign;
  api.shield(friend, guard, '奠基', 25, 4);
  assert.equal(b.dealDamage({ source: target, target: guard, type: 'arts', isAttack: true, amount: 20 }), 0);
  const before = target.hp;
  hit(guard, target);
  assert.equal(before - target.hp, 85);
  assert.equal(b.errorCount, 0);
});

