import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Battle } from '../game_ops/server/sim/Battle.js';
import { inInvasionCamera } from '../game_ops/server/sim/battle/invasionBondsMinor.js';
import { DataSource } from '../game_ops/server/sim/simdata.js';
import { getVersionData } from '../game_ops/server/data.js';
import { invasionDesign } from '../bridge/invasion-design.js';
import { chessRec, flatStage } from '../game_ops/test/helpers/battleHarness.js';

const defender = chessRec({ id: 'test_invasion_specialist', stats: { atk: 0, maxHp: 100000, def: 100, res: 0, blockCnt: 4 }, skill: null });
const data = new DataSource({ chess: { [defender.chessId]: defender } }, new DataSource(getVersionData('act3autochess@V3_1')));

function field(adjacent = false) {
  const units = [{ uid: 1, chessId: defender.chessId, row: 9, col: 10 }];
  if (adjacent) units.push({ uid: 2, chessId: defender.chessId, row: 10, col: 10 });
  const b = new Battle({ data, stage: flatStage(), kind: 'training', rect: { r0: 9, r1: 12, c0: 0, c1: 20 },
    timeLimit: 60, autoFinish: false, players: [{ playerId: 'blue', coords: 'field', units }] });
  b.start();
  const [target, other] = b.allyUnits;
  return { b, target, other };
}

function spawn(b, species, uid, { growthPoints = 0, x = 11.25, tiers = {}, values = {}, gate = 'upper', seat = 'red' } = {}) {
  const trait = invasionDesign.traits[species];
  return b.spawnEnemy(species, {
    route: { start: [9, 16], end: [9, 1], motion: 'WALK', checkpoints: [] },
    pos: [9, x], sourcePlayerId: seat, invasionBonds: {
      version: 'invasion-v2', seat, species, gate, sourceUid: uid,
      growthPoints, trait, members: Object.keys(tiers), tiers, values,
    },
  });
}

function damage(b, source, target, amount, attackId) {
  return b.dealDamage({ source, target, amount, type: 'phys', isAttack: true, attackId });
}

function move(b, enemy, x) {
  const fromX = enemy.x;
  enemy.x = x;
  b.emit('invasionRouteMove', { enemy, fromX, fromY: enemy.y, distance: Math.abs(x - fromX) });
}

function closeTo(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-6, String(actual) + ' differs from ' + String(expected));
}

function credits(b) {
  return [...b.invasionGrowthCredits.values()].map(c => c.uid);
}

test('高普尼克成长要求受盾单位实际吸收干员伤害，并且满级回授自己的盾', () => {
  const { b, target } = field();
  const bear = spawn(b, 'enemy_2002_bearmi', 7);
  const escort = spawn(b, 'enemy_2001_duckmi', 8, { x: 12 });
  b.emit('blocked', { enemy: bear, blocker: target });
  const shield = escort.findBuff('invasion-v2:shield:压阵保镖');
  closeTo(shield.shield, escort.s.maxHp * 0.12);
  assert.deepEqual(credits(b), []);
  damage(b, target, escort, 500);
  damage(b, target, escort, 500);
  assert.deepEqual(credits(b), [7]);

  const grown = spawn(b, 'enemy_2002_bearmi', 9, { growthPoints: 2, x: 13 });
  const behind = spawn(b, 'enemy_2001_duckmi', 10, { x: 14 });
  b.emit('blocked', { enemy: grown, blocker: target });
  closeTo(behind.findBuff('invasion-v2:shield:压阵保镖').shield, behind.s.maxHp * 0.15);
  damage(b, target, behind, behind.s.maxHp * 0.3);
  closeTo(grown.findBuff('invasion-v2:shield:压阵保镖回授').shield, grown.s.maxHp * 0.07);
  assert.deepEqual(credits(b), [7]);
  assert.equal(b.errorCount, 0);
});

test('锋盔成长由披甲归来的实际吸收结算，同一张棋两实体最多一点', () => {
  const { b, target } = field();
  const knight = spawn(b, 'enemy_1104_lfkght', 17, { growthPoints: 2 });
  const own = knight.findBuff('invasion-v2:shield:披甲归来');
  closeTo(own.shield, knight.s.maxHp * 0.15);
  assert.deepEqual(credits(b), []);
  damage(b, target, knight, 600);
  spawn(b, 'enemy_1104_lfkght', 17, { growthPoints: 2 });
  damage(b, target, knight, 600);
  assert.deepEqual(credits(b), [17]);
  assert.equal(b.errorCount, 0);
});

test('潜水员穿甲机会在发射时消耗，原生攻击命中后才获得成长', () => {
  const { b, target } = field();
  const diver = spawn(b, 'enemy_1158_divman', 11, { x: 15 });
  move(b, diver, 13);
  b.emit('enemyAttackCommitted', { enemy: diver, attackId: 1000, targets: [target] });
  assert.deepEqual(credits(b), []);
  const plain = damage(b, diver, target, 500, 1001);
  const piercing = damage(b, diver, target, 500, 1000);
  closeTo(piercing - plain, 20);
  assert.deepEqual(credits(b), [11]);
  assert.equal(damage(b, diver, target, 500, 1002), plain);
  assert.equal(b.errorCount, 0);
});


function until(b, condition, seconds) {
  const deadline = b.time + seconds;
  while (!condition() && b.time < deadline && !b.finished) b.step();
  assert.equal(b.errorCount, 0);
  assert.ok(condition());
}

test('鸭爵金币 only shields a fellow member on its own gate and uses configured distance, percentage and duration', () => {
  const { b } = field();
  const bond = 'mon_v2_convoy';
  const tiers = { [bond]: 1 };
  const values = { [bond]: { moveTiles: 3, shieldPct: 19, shieldSeconds: 6 } };
  const mover = spawn(b, 'enemy_2001_duckmi', 1, { tiers, values, x: 17 });
  const matching = spawn(b, 'enemy_2002_bearmi', 2, { tiers, x: 12 });
  const acrossGate = spawn(b, 'enemy_2002_bearmi', 3, { tiers, x: 14, gate: 'lower' });
  const acrossSeat = spawn(b, 'enemy_2002_bearmi', 4, { tiers, x: 14, seat: 'other' });
  move(b, mover, 15);
  assert.equal(matching.findBuff('invasion-v2:shield:鸭爵金币'), null);
  move(b, mover, 14);
  const shield = matching.findBuff('invasion-v2:shield:鸭爵金币');
  closeTo(shield.shield, matching.s.maxHp * 0.19);
  assert.equal(shield.timeLeft, 6);
  assert.equal(acrossGate.s.shield + acrossSeat.s.shield, 0);
});

test('曼斯菲尔德 uses the native temporary form and does not emit another first liberation on the same body', () => {
  const { b, target } = field();
  const tiers = { mon_v2_jailbreak: 1 };
  const prisoner = spawn(b, 'enemy_1116_liprr', 1, { tiers, x: 12 });
  const follower = spawn(b, 'enemy_1118_lidbox_2', 2, { tiers, x: 13 });
  let liberated = 0;
  b.on('prisonerLiberated', ({ enemy }) => { if (enemy === prisoner) liberated++; });
  b.addBuff(prisoner, { key: 'hold', flags: { stun: true, noMove: true }, duration: 15 });
  b.emit('blocked', { enemy: prisoner, blocker: target });
  assert.equal(prisoner.form, 'liberty');
  assert.ok(prisoner.findBuff('ab:liberty'));
  closeTo(follower.s.shield, follower.s.maxHp * 0.10);
  until(b, () => !prisoner.findBuff('ab:liberty'), 6.2);
  assert.ok(prisoner.findBuff('ab:confined'));
  b.emit('blocked', { enemy: prisoner, blocker: target });
  assert.equal(prisoner.findBuff('ab:liberty'), null);
  assert.equal(liberated, 1);
});

test('蓝卡坞 uses the substitute camera in native range and respects the revised stage time', () => {
  const { b, target } = field();
  const tiers = { mon_v2_theater: 2 };
  const values = { mon_v2_theater: { duration: 8 } };
  const director = spawn(b, 'enemy_10097_crshd', 1, { tiers, values, x: 12 });
  const actor = spawn(b, 'enemy_10098_crhro', 2, { tiers, values, x: 11, gate: 'lower' });
  const other = spawn(b, 'enemy_10098_crhro', 3, { tiers, values, x: 11.25 });
  assert.equal(inInvasionCamera(b, director), false);
  assert.equal(inInvasionCamera(b, other), true);
  assert.equal(inInvasionCamera(b, actor), true);
  assert.ok(other.profile.rangeBonus(b, other) >= 0.5);
  move(b, actor, 12);
  assert.equal(inInvasionCamera(b, actor), false);
  director.x = 10;
  b.emit('blocked', { enemy: director, blocker: target });
  assert.equal(inInvasionCamera(b, director), true);
  const visuals = b.drainEvents().filter(event => event[0] === 'fx' && event[4].kind === 'invasionCamera');
  assert.ok(visuals.length > 0);
  assert.ok(visuals.every(event => event[4].dur === 8 && typeof event[4].key === 'string'));
  assert.equal(b.errorCount, 0);
});

test('战线推进者 marks independently of 寻路者 and never grants its reloading bonus', () => {
  const { b, target } = field();
  const front = spawn(b, 'enemy_1406_chghmr', 1, { tiers: { mon_v2_ranging: 1 } });
  const sniper = spawn(b, 'enemy_1213_mtrsnp', 2, { tiers: { mon_v2_pathfinder: 1 } });
  b.emit('blocked', { enemy: front, blocker: target });
  assert.equal(front.findBuff('invasion-v2:shield:标定阵地'), null);
  assert.ok(b._invasionDesign.markedBy(front, target, '标定阵地'));
  assert.equal(b._invasionDesign.markedBy(sniper, target, '寻路者'), false);
  b.emit('enemyAttackCommitted', { enemy: sniper, attackId: 703, targets: [target] });
  damage(b, sniper, target, 400, 703);
  assert.equal(sniper.profile.invasionMagazine.left, 0);
  assert.equal(b.errorCount, 0);
});

test('寻路者 links a blocker to a real last shot and reloads at most the native capacity', () => {
  const { b, target } = field();
  const tiers = { mon_v2_pathfinder: 1 };
  const front = spawn(b, 'enemy_1219_mtrbty', 1, { tiers, x: 12 });
  const sniper = spawn(b, 'enemy_1213_mtrsnp', 2, { tiers, x: 11 });
  const far = spawn(b, 'enemy_1213_mtrsnp', 3, { tiers, x: 11, gate: 'lower' });
  b.addBuff(front, { key: 'hold', flags: { stun: true, noMove: true }, duration: 15 });
  b.emit('blocked', { enemy: front, blocker: target });
  b.emit('enemyAttackCommitted', { enemy: far, attackId: 700, targets: [target] });
  damage(b, far, target, 400, 700);
  assert.equal(far.profile.invasionMagazine.left, 0);
  b.emit('enemyAttackCommitted', { enemy: sniper, attackId: 701, targets: [target] });
  damage(b, sniper, target, 400, 701);
  assert.equal(sniper.profile.invasionMagazine.left, sniper.profile.invasionMagazine.capacity);
  b.emit('enemyAttackCommitted', { enemy: sniper, attackId: 702, targets: [target] });
  damage(b, sniper, target, 400, 702);
  assert.equal(sniper.profile.invasionMagazine.left, 0);
  assert.equal(b.errorCount, 0);
});

test('访问团 cold extends without freezing again and reduces physical damage on the marked lane', () => {
  const { b, target } = field();
  const tiers = { mon_v2_delegation: 1 };
  const values = { mon_v2_delegation: { damageReductionPct: 32 } };
  const pikeman = spawn(b, 'enemy_1381_winman', 1, { tiers, values, x: 11 });
  const mirrored = spawn(b, 'enemy_1381_winman', 2, { tiers, values, x: 11, gate: 'lower' });
  b.applyStatus(target, 'cold', { duration: 2, source: null });
  b.emit('blocked', { enemy: pikeman, blocker: target });
  assert.equal(target.findBuff('cold').timeLeft, 4);
  assert.equal(target.findBuff('freeze'), null);
  const unprotected = damage(b, target, mirrored, 500);
  closeTo(damage(b, target, pikeman, 500), unprotected * 0.68);
  assert.equal(b.errorCount, 0);
});


function placeBlock(b, enemy, blocker) {
  enemy.blockedBy = blocker;
  b.emit('blocked', { enemy, blocker });
}

const kv = (unit, name) => unit.findBuff('invasion-v2:' + name);

test('鸭爵金币的脱身、急件和保单各在规定阶段生效', () => {
  const { b, target } = field();
  const thief = spawn(b, 'enemy_2034_sythef', 1, { x: 12 });
  const duck = spawn(b, 'enemy_2001_duckmi', 2, { x: 13 });
  b.applyStatus(target, 'stun', { source: thief, duration: 1 });
  assert.equal(kv(thief, '惊险脱身'), null);
  b.removeBuff(target, 'stun');
  damage(b, thief, target, 350);
  assert.ok(kv(thief, '惊险脱身'));
  assert.ok(kv(duck, '惊险脱身'));

  thief.hp *= 0.5;
  const initial = thief.hp;
  move(b, duck, 12.75);
  assert.equal(thief.hp, initial);
  damage(b, target, duck, 500);
  move(b, duck, 11.75);
  closeTo(thief.hp - initial, thief.s.maxHp * 0.06);
  move(b, duck, 10.75);
  closeTo(thief.hp - initial, thief.s.maxHp * 0.06);

  const policy = spawn(b, 'enemy_2085_skzjxd', 3, { x: 12.25 });
  assert.ok(kv(policy, 'shield:随车保单'));
  const nearest = b._invasionDesign.allies(policy)[0];
  assert.equal(kv(nearest, '随车保单'), null);
  b.dealDamage({ source: target, target: policy, amount: policy.s.maxHp * 0.2, type: 'true' });
  assert.ok(kv(nearest, '随车保单'));
  assert.equal(b.errorCount, 0);
});

test('节日狂欢连携先由真阵亡开启，不能由漏怪开启', () => {
  const { b, target, other } = field(true);
  const tiers = { mon_v2_carnival: 1 };
  const jazz = spawn(b, 'enemy_10034_cnvsax', 1, { x: 11.1, tiers });
  const amateur = spawn(b, 'enemy_10031_cnvsld', 2, { x: 12, tiers });
  const balloon = spawn(b, 'enemy_10040_cnvbln', 3, { x: 12.25, tiers });
  const leaked = spawn(b, 'enemy_10040_cnvbln', 4, { x: 12.25, tiers });
  b.leak(leaked);
  assert.equal(kv(jazz, '鼓舞'), null);
  const baseline = other.hp;
  b.kill(balloon, target);
  assert.ok(kv(jazz, '鼓舞'));
  assert.ok(kv(amateur, 'shield:压轴烟花') || kv(jazz, 'shield:压轴烟花'));
  assert.ok(other.hp < baseline, 'jazz splash reaches the orthogonal neighbour');
  assert.equal(kv(target, '揭幕刺击'), null);
  placeBlock(b, amateur, target);
  assert.ok(kv(target, '揭幕刺击'));
  const shield = kv(amateur, 'shield:压轴烟花') ?? kv(jazz, 'shield:压轴烟花');
  assert.equal(shield.duration, 5);
  assert.equal(b.errorCount, 0);
});

test('萨科塔携带真实盾、半血反应、祷词与原生弹药上限', () => {
  const { b, target } = field();
  const tiers = { mon_v2_sankta: 1 };
  const wing = spawn(b, 'enemy_10083_hlbird', 1, { tiers, x: 11 });
  const eye = spawn(b, 'enemy_10084_hlegle', 2, { tiers, x: 12 });
  const sword = spawn(b, 'enemy_10087_hlchgr', 3, { tiers, x: 12.25 });
  const leader = spawn(b, 'enemy_10085_hllevi_2', 4, { tiers, x: 13 });
  eye.hp = eye.s.maxHp * 0.40;
  damage(b, target, wing, 50);
  assert.equal(kv(wing, 'shield:护翼合拢'), null);
  const aboveHalf = wing.hp;
  b.dealDamage({ source: target, target: wing, amount: wing.s.maxHp * 0.52, type: 'true', isAttack: true });
  closeTo(wing.hp, aboveHalf - wing.s.maxHp * (0.52 - 0.06));
  assert.ok(wing.findBuff('fear'), 'the native half-health fear still takes effect');
  assert.ok(kv(eye, 'shield:护翼合拢'));
  damage(b, eye, target, 500);
  assert.equal(kv(target, '俯视点名').mods.aspd, -12);
  const hold = e => b.addBuff(e, { key: 'hold', duration: 20, flags: { noMove: true, disarm: true } });
  for (const e of [wing, eye, sword, leader]) hold(e);
  until(b, () => sword.profile.invasionMagazine.left < 5, 6.5);
  placeBlock(b, sword, target);
  damage(b, sword, target, 500);
  assert.equal(sword.profile.invasionMagazine.left, 5);
  const healthBefore = eye.hp;
  assert.equal(b.applyStatus(leader, 'fear', { source: target, duration: 1, force: true }), true);
  closeTo(eye.hp - healthBefore, eye.s.maxHp * 0.08);
  assert.equal(b.applyStatus(eye, 'fear', { source: target, duration: 1, force: true }), false);
  assert.equal(b.errorCount, 0);
});

test('蓝卡坞收音、看客倒彩和反派抢镜均只使用指定攻击时机', () => {
  const { b, target, other } = field(true);
  const mike = spawn(b, 'enemy_10094_crstf', 1, { x: 11 });
  const observer = spawn(b, 'enemy_2009_csaudc', 2, { x: 11 });
  const villain = spawn(b, 'enemy_10099_crvln', 3, { x: 11 });
  const before = other.hp;
  b.dealDamage({ source: mike, target, amount: 100, type: 'phys', isSkill: true });
  assert.equal(other.hp, before);
  damage(b, mike, target, 500);
  closeTo(before - other.hp, mike.s.atk * 0.45);
  assert.equal(b._invasionDesign.hasMark(observer, target), false);
  placeBlock(b, observer, target);
  assert.equal(b._invasionDesign.hasMark(observer, target), true);
  const oldNeural = target.elem.neural;
  damage(b, observer, target, 500);
  assert.ok(target.elem.neural > oldNeural);
  damage(b, villain, target, 500);
  assert.ok(kv(target, '抢镜'));
  const actual = damage(b, target, villain, 500, 80);
  assert.equal(kv(target, '抢镜'), null);
  const plain = damage(b, target, villain, 500, 81);
  closeTo(actual, plain * 0.8);
  assert.equal(b.errorCount, 0);
});

test('曼斯菲尔德的破防、减伤和通缉依赖本体的解放与受击状态', () => {
  const { b, target } = field();
  const tiers = { mon_v2_jailbreak: 1 };
  const fist = spawn(b, 'enemy_1118_lidbox_2', 1, { tiers, x: 11 });
  const strong = spawn(b, 'enemy_1119_vofsd', 2, { tiers, x: 11 });
  const boss = spawn(b, 'enemy_1121_lifbos', 3, { tiers, x: 12 });
  damage(b, fist, target, 500);
  assert.equal(kv(target, '冲开铁门'), null);
  placeBlock(b, fist, target);
  damage(b, fist, target, 500);
  assert.ok(kv(target, '冲开铁门'));
  fist.hp *= 0.5;
  const before = fist.hp;
  assert.equal(kv(strong, '挡下警棍'), null);
  placeBlock(b, strong, target);
  damage(b, target, strong, 500);
  assert.ok(kv(strong, '挡下警棍'));
  closeTo(fist.hp - before, fist.s.maxHp * 0.08);
  placeBlock(b, boss, target);
  assert.ok(kv(target, '头号通缉'));
  assert.ok(kv(fist, '鼓舞'));
  assert.equal(b.errorCount, 0);
});

test('骑士团 only returns a shield at three knights and the returned shield cannot relay', () => {
  for (const tier of [1, 2]) {
    const { b, target } = field();
    const tiers = { mon_v2_relief: tier };
    const learner = spawn(b, 'enemy_1104_lfkght', 1, { tiers, x: 11 });
    const duel = spawn(b, 'enemy_1103_wdkght_2', 2, { tiers, x: 12 });
    if (tier === 2) spawn(b, 'enemy_1104_lfkght_3', 3, { tiers, x: 12 });
    assert.ok(kv(learner, 'shield:披甲归来'));
    duel.hp = duel.s.maxHp / 2;
    duel.blockedBy = target;
    const before = target.hp;
    b.dealDamage({ source: target, target: learner, amount: learner.s.maxHp * 0.13, type: 'true' });
    assert.ok(kv(duel, '鼓舞'));
    closeTo(duel.hp, duel.s.maxHp * (tier === 1 ? 0.55 : 0.58));
    assert.ok(target.hp < before);
    const returned = kv(learner, 'shield:轮换护卫');
    if (tier === 1) assert.equal(returned, null);
    else {
      closeTo(returned.shield, learner.s.maxHp * 0.08);
      const healed = duel.hp;
      b.dealDamage({ source: target, target: learner, amount: learner.s.maxHp * 0.09, type: 'true' });
      closeTo(duel.hp, healed);
      assert.equal(kv(learner, 'shield:轮换护卫'), null);
    }
    assert.equal(b.errorCount, 0);
  }
});

test('哥伦比亚 arc guards keep their native traits and a broken mirror generates a field without knight healing', () => {
  const { b, target } = field();
  const tiers = { mon_v2_rhine: 1 };
  const mirror = spawn(b, 'enemy_1329_cbshld', 1, { tiers, x: 11 });
  const front = spawn(b, 'enemy_1328_cbjedi', 2, { tiers, x: 12 });
  placeBlock(b, front, target);
  damage(b, front, target, 600);
  assert.equal(kv(target, '隔盾刺击').mods.resFlat, -10);
  front.hp = front.s.maxHp / 2;
  b.dealDamage({ source: target, target: mirror, amount: mirror.s.maxHp * 0.26, type: 'true' });
  assert.ok(kv(mirror, 'shield:裂镜'));
  b.dealDamage({ source: target, target: mirror, amount: mirror.s.maxHp * 0.09, type: 'true' });
  assert.equal(kv(front, '鼓舞'), null);
  closeTo(front.hp, front.s.maxHp / 2);
  assert.equal(kv(mirror, 'shield:轮换护卫'), null);
  const before = target.hp;
  for (const e of [front, mirror]) b.addBuff(e, { key: 'hold', duration: 5, flags: { noMove: true, disarm: true } });
  until(b, () => target.hp < before, 1.2);
  closeTo(before - target.hp, mirror.s.atk * 0.18);
  assert.equal(b.errorCount, 0);
});

test('访问团 champion, canister and shield connect with the original cold status', () => {
  const { b, target } = field();
  const champ = spawn(b, 'enemy_1389_winbab_2', 1, { x: 11 });
  const bomb = spawn(b, 'enemy_1385_winbom', 2, { x: 11 });
  const shield = spawn(b, 'enemy_1387_winshd', 3, { x: 11 });
  assert.equal(target.findBuff('cold'), null);
  assert.equal(bomb.s.shield, 0);
  damage(b, champ, target, 500);
  assert.ok(target.findBuff('cold'));
  placeBlock(b, shield, target);
  closeTo(shield.s.shield, shield.s.maxHp * 0.18);
  const before = target.hp;
  b.dealDamage({ source: target, target: bomb, amount: bomb.s.maxHp * 0.52, type: 'true' });
  assert.ok(target.hp < before);
  assert.ok(target.findBuff('freeze'));
  const after = target.hp;
  b.dealDamage({ source: target, target: bomb, amount: 100, type: 'true' });
  assert.equal(target.hp, after);
  assert.equal(b.errorCount, 0);
});

test('哥伦比亚 mirror grants armour its fourth shield interaction and breaks it into one electric field', () => {
  const { b, target } = field();
  const tiers = { mon_v2_rhine: 1 };
  const source = spawn(b, 'enemy_1251_lysyta', 1, { tiers, x: 12 });
  const wall = spawn(b, 'enemy_1249_lysdb_2', 2, { tiers, x: 12 });
  const copy = spawn(b, 'enemy_1252_lysytb_2', 3, { tiers, x: 12 });
  const armour = spawn(b, 'enemy_1254_lypa_2', 4, { tiers, x: 11 });
  assert.ok(kv(wall, 'shield:隔离栅'));
  const starting = armour.s.shield;
  armour.hp *= 0.9;
  damage(b, copy, target, 500);
  assert.ok(kv(armour, 'shield:镜像屏障'));
  assert.ok(armour.s.shield > starting);
  const before = target.hp;
  b.dealDamage({ source: target, target: armour, amount: armour.s.maxHp * 0.20, type: 'true' });
  closeTo(before - target.hp, armour.s.atk * 0.60);
  const afterOverload = target.hp;
  const hold = e => b.addBuff(e, { key: 'hold', duration: 20, flags: { noMove: true, disarm: true } });
  for (const e of [source, wall, copy, armour]) hold(e);
  until(b, () => target.hp < afterOverload, 1.2);
  closeTo(afterOverload - target.hp, armour.s.atk * 0.18);
  assert.equal(kv(source, 'shield:应急放电'), null);
  placeBlock(b, source, target);
  assert.ok(kv(wall, 'shield:应急放电') || kv(copy, 'shield:应急放电'));
  assert.equal(b.errorCount, 0);
});

test('引航 uses the stage thresholds and supports a sailor crossing an allied survey buoy', () => {
  const { b, target, other } = field(true);
  const tiers = { mon_v2_navigation: 2 };
  const surveyor = spawn(b, 'enemy_10042_prtrop', 1, { tiers, x: 15 });
  const scout = spawn(b, 'enemy_10043_sailor', 2, { tiers, x: 13.6 });
  const heavy = spawn(b, 'enemy_1160_hvyslr', 3, { tiers, x: 14 });
  const cast = spawn(b, 'enemy_1161_tidmag', 4, { tiers, x: 12 });
  const vendor = spawn(b, 'enemy_10044_wintun', 5, { tiers, x: 12 });
  const boat = spawn(b, 'enemy_1162_magmot', 6, { tiers, x: 12 });
  assert.equal(kv(scout, 'shield:逐标竞渡'), null);
  move(b, surveyor, 13);
  move(b, scout, 13);
  move(b, heavy, 13);
  assert.ok(kv(scout, 'shield:逐标竞渡'));
  assert.ok(kv(heavy, '引航浮标'));
  assert.equal(target.findBuff('stun'), null);
  placeBlock(b, heavy, target);
  damage(b, heavy, target, 500);
  assert.ok(target.findBuff('stun'));
  const before = other.hp;
  damage(b, cast, target, 500);
  closeTo(before - other.hp, cast.s.atk * 0.35);
  vendor.hp *= 0.5;
  const vendorBefore = vendor.hp;
  damage(b, vendor, target, 500);
  closeTo(vendor.hp - vendorBefore, vendor.s.maxHp * 0.06);
  const keys = () => b.drainEvents().filter(event => event[0] === 'fx' && event[4].kind === 'invasionBuoy').map(v => v[4].key);
  assert.ok(keys().length > 0);
  damage(b, target, boat, 500);
  assert.equal(keys().length, 1);
  damage(b, target, boat, 500);
  assert.equal(keys().length, 0);
  b.kill(boat);
  assert.equal(keys().length, 1);
  assert.equal(b.errorCount, 0);
});

test('寻路者 discards a teammate’s mark when the marked operator redeploys', () => {
  const { b, target } = field();
  const tiers = { mon_v2_pathfinder: 1 };
  const front = spawn(b, 'enemy_1219_mtrbty', 1, { tiers });
  const raider = spawn(b, 'enemy_1216_cansld', 2, { tiers });
  const scout = spawn(b, 'enemy_1026_aghost', 3);
  const api = b._invasionDesign;
  b.emit('blocked', { enemy: front, blocker: target });
  assert.ok(api.markedBy(raider, target, '寻路者'));
  b.retreat(target, { reason: 'raid' });
  assert.ok(b.redeploy(target));
  api.mark(scout, target, '幽灵组长');
  assert.equal(api.markedBy(raider, target, '寻路者'), false);
  b.emit('enemyAttackCommitted', { enemy: raider, attackId: 900, targets: [target] });
  const remaining = raider.profile.invasionMagazine.left;
  assert.equal(remaining, 1);
  damage(b, raider, target, 500, 900);
  assert.equal(raider.profile.invasionMagazine.left, remaining);
});

test('寻路者 first empty native cartridge relays to a teammate even if the projectile never lands', () => {
  const { b, target } = field();
  const raider = spawn(b, 'enemy_1216_cansld', 1, { x: 11 });
  const messenger = spawn(b, 'enemy_1219_mtrbty', 2, { x: 11 });
  const stock = s => s.profile.invasionMagazine.left;
  b.emit('enemyAttackCommitted', { enemy: raider, attackId: 800, targets: [target] });
  assert.equal(stock(raider), 1);
  damage(b, raider, target, 500, 800);
  assert.ok(kv(target, '破障爆破'));
  b.emit('enemyAttackCommitted', { enemy: messenger, attackId: 801, targets: [target] });
  assert.equal(stock(raider), 2);
  assert.equal(stock(messenger), 0);
  assert.equal(b._invasionDesign.hasMark(messenger, target), false);
  assert.equal(b.errorCount, 0);
});
