import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Battle } from '../game_ops/server/sim/Battle.js';
import { DataSource } from '../game_ops/server/sim/simdata.js';
import { getVersionData } from '../game_ops/server/data.js';
import { chessRec, enemyRec, flatStage } from '../game_ops/test/helpers/battleHarness.js';
import { invasionDesign } from '../bridge/invasion-design.js';
import { invasionEffectSnapshot } from '../bridge/balance-invasion-bonds.js';

const fighter = chessRec({ id: 'v2-tactics-wall', stats: { atk: 0, maxHp: 100000, def: 0, res: 0, blockCnt: 8 }, skill: null });
const data = new DataSource({ chess: { [fighter.chessId]: fighter } }, new DataSource(getVersionData('act3autochess@V3_1')));
const bId = name => 'mon_v2_' + name;
const buff = (unit, key) => unit.findBuff('invasion-v2:' + key);
const approximately = (actual, desired) => assert.ok(Math.abs(actual - desired) < 1e-6, String(actual) + ' vs ' + desired);

function field() {
  const b = new Battle({ data, stage: flatStage(), rect: { r0: 9, r1: 12, c0: 0, c1: 20 }, timeLimit: 60, autoFinish: false,
    players: [{ playerId: 'blue', coords: 'field', units: [12, 13, 14].map((col, i) =>
      ({ uid: i + 1, chessId: fighter.chessId, row: 9, col })) }] });
  b.start();
  let nextUid = 0;
  const spawn = (species, { uid = ++nextUid, gate = 'upper', col = 11, row = 9, tier = {}, points = 0, native = false, stat = {}, seat = 'red' } = {}) => {
    const start = [row, col], trait = invasionDesign.traits[species] ?? { id: species };
    return b.spawnEnemy(species, { pos: start, ownerPlayerId: 'blue', sourcePlayerId: seat,
      route: { start, end: [9, 2], motion: 'WALK', checkpoints: [{ t: 'wait', s: 90 }] },
      ...(native ? {} : { def: enemyRec({ key: species, atk: 100, hp: 1000, speed: 0, ...stat }) }),
      invasionBonds: { version: 'invasion-v2', species, seat, gate, sourceUid: uid, growthPoints: points, trait,
        members: Object.keys(tier), tiers: tier } });
  };
  const [guard, second, third] = b.allyUnits;
  const init = spawn('test-invasion-tactics-bootstrap', { col: 18 });
  b.kill(init);
  const api = b._invasionDesign;
  const hit = (source, target, o = {}) => b.dealDamage({ source, target, amount: 60, type: 'phys', isAttack: true, ...o });
  const travel = (enemy, total) => api.emit('move', { enemy, to: api.cell(enemy), from: api.cell(enemy),
    distance: 0.25, travel: { total, continuous: total, run: 1 } });
  const move = (enemy, distance = 0.5) => travel(enemy, distance);
  const emit = (enemy, key, extra = {}) => api.emit('native', { enemy, key, ...extra });
  const block = (enemy, blocker = guard) => api.emit('blocked', { enemy, target: blocker, blocker, travel: { blockedRun: 3 } });
  return { b, api, spawn, hit, move, emit, block, guard, second, third };
}
function trait(species, name, run) {
  test(species + ' ' + name, () => {
    const env = field();
    run(env);
    assert.equal(env.b.errorCount, 0);
  });
}

trait('enemy_1407_hummbd', '远眺只在首次远射和真正倒下标记', ({ spawn, hit, api, guard, second, b }) => {
  const scout = spawn('enemy_1407_hummbd', { col: 12 });
  hit(scout, guard);
  assert.equal(api.hasMark(scout, guard), false);
  hit(scout, guard, { applyWay: 'RANGED' });
  assert.equal(api.hasMark(scout, guard), true);
  hit(scout, second, { applyWay: 'RANGED' });
  assert.equal(api.hasMark(scout, second), false);
  b.kill(scout);
  assert.equal(buff(guard, '远眺')?.mods.physTakenMul, 1.1);
});

trait('enemy_1026_aghost', '幽灵只在第一次经过一格内施加破绽', ({ spawn, move, api, guard }) => {
  const ghost = spawn('enemy_1026_aghost', { col: 9 });
  move(ghost);
  assert.equal(api.hasMark(ghost, guard), false);
  ghost.x = 11;
  move(ghost);
  assert.equal(buff(guard, '幽灵组长')?.mods.batPct, 0.15);
  api.battle.removeBuff(guard, 'invasion-v2:幽灵组长');
  move(ghost);
  assert.equal(buff(guard, '幽灵组长'), null);
});

trait('enemy_1404_msnip', '竖弩独立标记，已有破绽才溅射身后一格', ({ spawn, hit, api, guard, second }) => {
  const x = spawn('enemy_1404_msnip');
  const arrow = { isSkill: true, tags: ['v2CrossbowBolt'] };
  const hp = second.hp;
  hit(x, guard, arrow);
  assert.equal(api.hasMark(x, guard), true);
  assert.equal(second.hp, hp);
  hit(x, guard, arrow);
  assert.equal(second.hp, hp - 45);
  hit(x, guard, arrow);
  assert.equal(second.hp, hp - 45);
});

trait('enemy_1183_mlasrt', '同一目标第二次普通命中标记，追加伤害不计', ({ spawn, hit, api, guard, second }) => {
  const x = spawn('enemy_1183_mlasrt');
  hit(x, guard);
  hit(x, guard, { tags: ['invasionDesignExtra'] });
  assert.equal(api.hasMark(x, guard), false);
  hit(x, second);
  hit(x, guard);
  assert.equal(api.hasMark(x, guard), false);
  hit(x, guard);
  assert.equal(api.hasMark(x, guard), true);
  const d = { element: 'erosion', amount: 20 };
  api.emit('elementQuery', { enemy: x, target: guard, dmg: d });
  assert.equal(d.amount, 25);
});

trait('enemy_2135_shkrbt', '聆风猎手由原生传送和标记的普攻触发治疗', ({ spawn, hit, api, b, guard, second }) => {
  const hunter = spawn('enemy_2135_shkrbt', { col: 9, native: true });
  hit(guard, hunter, { amount: hunter.s.def + 60 });
  assert.ok(Math.abs(hunter.x - guard.x) <= 1);
  assert.equal(api.hasMark(hunter, guard), true);
  const hp = hunter.hp;
  hit(hunter, guard, { tags: ['invasionDesignExtra'] });
  assert.equal(hunter.hp, hp);
  hit(hunter, guard);
  approximately(hunter.hp, Math.min(hunter.s.maxHp, hp + hunter.s.maxHp * 0.10));
  hunter.hp *= 0.5;
  const reduced = hunter.hp;
  hit(hunter, second);
  assert.equal(hunter.hp, reduced);
  assert.equal(b.errorCount, 0);
});

trait('enemy_10116_ymgtop', '旋转减攻要求原生旋转伤害和破绽', ({ spawn, hit, emit, api, guard, second }) => {
  const x = spawn('enemy_10116_ymgtop', { col: 12 });
  emit(x, 'ninjaStartsSpin');
  assert.equal(api.hasMark(x, guard), true);
  hit(x, guard);
  hit(x, second, { tags: ['v2NinjaSpin'] });
  assert.equal(buff(guard, '水遁忍者'), null);
  assert.equal(buff(second, '水遁忍者'), null);
  hit(x, guard, { tags: ['v2NinjaSpin'] });
  assert.equal(buff(guard, '水遁忍者')?.mods.atkPct, -0.16);
});

trait('enemy_1283_sgkill', '家族灭迹人伏击后才有破甲', ({ spawn, hit, api, guard }) => {
  const x = spawn('enemy_1283_sgkill');
  const miss = { isAttack: true, attackType: 'NORMAL', defIgnorePct: 0 };
  api.emit('beforeHit', { enemy: x, target: guard, dmg: miss });
  assert.equal(miss.defIgnorePct, 0);
  x._lastStealth = true;
  api.emit('beforeAttack', { enemy: x, target: guard });
  hit(x, guard);
  const marked = { ...miss };
  api.emit('beforeHit', { enemy: x, target: guard, dmg: marked });
  assert.equal(marked.defIgnorePct, 0.18);
});

trait('enemy_1046_agent', '步兵首遇阻挡把盾给自己和近处最低血友军', ({ spawn, block }) => {
  const x = spawn('enemy_1046_agent');
  const friend = spawn('test-nearest', { col: 12 });
  const wrong = spawn('test-other-lane', { gate: 'lower' });
  friend.hp = 500;
  assert.equal(friend.s.shield, 0);
  block(x);
  assert.equal(x.s.shield, 80);
  assert.equal(friend.s.shield, 80);
  assert.equal(wrong.s.shield, 0);
});

trait('enemy_10073_mpcar', '修理小助手只按六秒节奏选择带盾友军', ({ spawn, api, b }) => {
  const x = spawn('enemy_10073_mpcar');
  const friend = spawn('test-low', { col: 12 }), unshielded = spawn('test-noshield', { col: 12 });
  assert.equal(x.s.shield, 60);
  friend.hp = 600;
  unshielded.hp = 250;
  api.shield(x, friend, '电池', 30, 8);
  while (b.time < 5.9) b.step();
  assert.equal(friend.hp, 600);
  while (b.time < 6.1) b.step();
  assert.equal(friend.hp, 660);
  assert.equal(unshielded.hp, 250);
});

trait('enemy_10147_nsbomb', '遮天面包机仅凭原生溅射和有盾状态回血', ({ spawn, hit, move, guard }) => {
  const x = spawn('enemy_10147_nsbomb', { col: 12, stat: { motion: 'FLY' } });
  const ally = spawn('test-blocked', { col: 12 });
  ally.blockedBy = guard;
  ally.hp = 600;
  hit(x, guard, { tags: ['v2BreadSplash'] });
  assert.equal(ally.hp, 600);
  move(x);
  assert.equal(x.s.shield, 50);
  hit(x, guard);
  assert.equal(ally.hp, 600);
  hit(x, guard, { tags: ['v2BreadSplash'] });
  assert.equal(ally.hp, 660);
});

trait('enemy_10077_mpbarr', '出餐终端的助手与先受阻共享授盾次数', ({ spawn, api, block }) => {
  const first = spawn('enemy_10077_mpbarr');
  const other = spawn('enemy_10077_mpbarr');
  const helper = spawn('enemy_10073_mpcar');
  const hp = helper.s.shield;
  block(first);
  api.emit('spawnChild', { enemy: first, child: helper });
  assert.equal(helper.s.shield, hp);
  api.emit('spawnChild', { enemy: other, child: helper });
  assert.equal(other.s.shield, 80);
  assert.equal(helper.s.shield, hp + 80);
});

trait('enemy_10159_mntrjn', '木驮兽进场授盾，后续须走四格', ({ spawn, api }) => {
  const first = spawn('test-escort', { col: 11 });
  const x = spawn('enemy_10159_mntrjn', { col: 12 });
  const advance = total => api.emit('move', { enemy: x, from: api.cell(x), to: api.cell(x), distance: 1, travel: { total, run: 1 } });
  assert.equal(first.s.shield, 60);
  api.battle.removeBuff(first, 'invasion-v2:shield:木驮兽');
  advance(3);
  assert.equal(first.s.shield, 0);
  advance(4);
  assert.equal(first.s.shield, 60);
  api.battle.removeBuff(first, 'invasion-v2:shield:木驮兽');
  advance(8);
  assert.equal(first.s.shield, 0);
});

trait('enemy_10229_agactr_2', '刀技厨师近接治疗，只有受治且有盾的单位获得鼓舞', ({ spawn, move, api }) => {
  const x = spawn('enemy_10229_agactr_2', { col: 9 });
  const friend = spawn('test-dinner', { col: 10 });
  x.hp = friend.hp = 600;
  api.shield(x, friend, '锅盖', 30, 5);
  move(x);
  assert.equal(friend.hp, 600);
  x.x = 10;
  move(x);
  assert.equal(friend.hp, 660);
  assert.equal(x.hp, 660);
  assert.ok(buff(friend, '鼓舞'));
  assert.equal(buff(x, '鼓舞'), null);
});

trait('enemy_10196_ubba', '搏命养家者只保护首次跨过半血的同路友军', ({ spawn, hit, guard }) => {
  const x = spawn('enemy_10196_ubba');
  const wrong = spawn('test-isolated', { gate: 'lower' });
  const friend = spawn('test-saved');
  hit(guard, wrong, { amount: 510 });
  assert.equal(wrong.s.shield, 0);
  hit(guard, friend, { amount: 400 });
  assert.equal(friend.s.shield, 0);
  hit(guard, friend, { amount: 110 });
  assert.equal(friend.s.shield, x.s.maxHp * 0.12);
});

trait('enemy_10141_xdpeng_2', '拥霜羽兽的复原必须已经丢蛋且靠近寒冷干员', ({ spawn, move, api, b, guard }) => {
  const x = spawn('enemy_10141_xdpeng_2', { col: 12 });
  x.hp = 600;
  move(x);
  assert.ok(api.hasStatus(guard, 'cold'));
  assert.equal(x.hp, 600);
  b.addBuff(x, { key: 'ab:noEgg', persist: true });
  x.unbalanceUntil = 1;
  move(x);
  assert.equal(x.hp, 600);
  b.time = 1;
  move(x);
  assert.equal(x.hp, 700);
});

trait('enemy_1191_krgrg', '冰原卫法者只在真实倒下伤害已寒冷目标', ({ spawn, api, block, b, guard, second }) => {
  const x = spawn('enemy_1191_krgrg', { col: 12 });
  const hp = guard.hp;
  block(x);
  assert.ok(api.hasStatus(guard, 'cold'));
  api.emit('death', { enemy: x, reason: 'leak' });
  assert.equal(guard.hp, hp);
  const extra = [];
  b.on('damageApplied', c => { if (c.dmg.tags.includes('invasionDesignExtra')) extra.push([c.target.id, c.amount]); });
  b.kill(x);
  assert.deepEqual(extra, [[guard.id, 35]]);
});

trait('enemy_10138_xdsnow', '雪孩子行进不足两格时接敌没有冰盾', ({ spawn, emit, api, guard }) => {
  const x = spawn('enemy_10138_xdsnow', { col: 12 });
  api.emit('blocked', { enemy: x, blocker: guard, travel: { blockedRun: 1.9 } });
  assert.equal(x.s.shield, 0);
  emit(x, 'snowChildWall');
  assert.ok(api.hasStatus(guard, 'cold'));
  assert.equal(x.s.shield, 80);
});

trait('enemy_1388_wingnt', '真正的首发雪球将寒冷转给相邻目标', ({ spawn, hit, b, api, guard, second }) => {
  const x = spawn('enemy_1388_wingnt', { col: 11, native: true });
  b.applyStatus(guard, 'cold', { source: x, duration: 5 });
  const state = { source: x, target: guard, amount: 60, type: 'phys', isAttack: true };
  b.dealDamage({ source: guard, target: x, amount: 20, type: 'phys', isAttack: true });
  assert.equal(api.hasStatus(second, 'cold'), false);
  b.dealDamage(state);
  assert.ok(api.hasStatus(second, 'cold'));
  assert.equal(api.hasStatus(guard, 'freeze'), false);
});

trait('enemy_9024_acsgnt', '不眠雪山入场和形态切换共用七秒冷却', ({ spawn, api, b, guard, second }) => {
  const x = spawn('enemy_9024_acsgnt', { col: 12 });
  assert.ok(api.hasStatus(guard, 'cold'));
  b.removeBuff(guard, 'cold');
  api.emit('form', { enemy: x });
  assert.equal(api.hasStatus(guard, 'cold'), false);
  b.time = 7;
  x.x = 13;
  api.emit('form', { enemy: x });
  assert.ok(api.hasStatus(second, 'cold'));
});

trait('enemy_10156_mncrer', '祭司真实阵亡治疗半血同伴且给鼓舞', ({ spawn, api, b }) => {
  const x = spawn('enemy_10156_mncrer');
  const friend = spawn('test-lost');
  friend.hp = 400;
  api.emit('death', { enemy: x, reason: 'leak' });
  assert.equal(friend.hp, 400);
  b.kill(x);
  assert.equal(friend.hp, 500);
  assert.ok(buff(friend, '鼓舞'));
});

trait('enemy_1360_dfello', '新生血裔有盾时提高吸血并在倒下时治疗同伴', ({ spawn, api, emit, b }) => {
  const x = spawn('enemy_1360_dfello');
  const ally = spawn('test-fellow');
  const healing = { amount: 30 };
  emit(x, 'dfelloLeech', { healing });
  assert.equal(healing.amount, 30);
  api.shield(x, x, '血盾', 100, 5);
  emit(x, 'dfelloLeech', { healing });
  assert.equal(healing.amount, 39);
  ally.hp = 600;
  b.kill(x);
  assert.equal(ally.hp, 680);
});

trait('enemy_1172_dugago', '石像首次静止把盾给同伴，单独时等到起飞', ({ spawn, api }) => {
  const x = spawn('enemy_1172_dugago');
  api.emit('form', { enemy: x, form: 'stone' });
  assert.equal(x.s.shield, 0);
  api.emit('form', { enemy: x, form: 'fly' });
  assert.equal(x.s.shield, 100);
  const ally = spawn('test-statue-other');
  api.emit('form', { enemy: x, form: 'stone' });
  assert.equal(ally.s.shield, 0);
});

trait('enemy_1104_lfkght_3', '真实泰特斯的重生分阶段标记、授盾', ({ spawn, b, api, guard }) => {
  const x = spawn('enemy_1104_lfkght_3', { col: 12, native: true });
  assert.equal(x.s.shield, 0);
  b.kill(x, guard);
  assert.equal(x.form, 'reborn');
  assert.ok(api.hasMark(x, guard));
  assert.equal(x.s.shield, 0);
  while (x.form === 'reborn' && b.time < 15) b.step();
  assert.equal(x.form, 'form2');
  approximately(x.s.shield, x.s.maxHp * 0.12);
});

trait('enemy_10018_sgrobh', '独轮车真实双目标命中取防御较高者', ({ spawn, hit, api, b, guard, second }) => {
  const x = spawn('enemy_10018_sgrobh', { col: 12 });
  b.addBuff(second, { key: 'test:defense', duration: 30, mods: { defFlat: 10 } });
  hit(x, guard, { attackId: 8 });
  hit(x, second, { attackId: 8 });
  assert.equal(api.calibration(x, guard), null);
  b.step();
  assert.equal(api.calibration(x, guard), null);
  assert.ok(api.calibration(x, second)?.until > 3);
});

trait('enemy_9028_acfncb', '量变之械命中才记功，三档强度锁在波次里', ({ spawn, hit, api, b, guard, second }) => {
  const x = spawn('enemy_9028_acfncb', { points: 2 });
  const duplicate = spawn('enemy_9028_acfncb', { uid: x.invasionBonds.sourceUid, points: 2 });
  hit(x, guard, { isSkill: true });
  assert.equal(b.invasionGrowthCredits.size, 0);
  hit(x, guard);
  assert.equal(buff(guard, '量变之械')?.duration, 4);
  assert.equal(api.calibration(x, guard)?.until, 4);
  hit(duplicate, second);
  assert.equal(b.invasionGrowthCredits.size, 1);
  assert.equal(api.calibration(duplicate, second), null);
  const capped = spawn('enemy_9028_acfncb', { points: 4 });
  hit(capped, second);
  assert.equal(api.calibration(capped, second)?.until, 6);
  assert.equal(b.invasionGrowthCredits.size, 1);
});

trait('enemy_10081_mpplai', '转译基底首次受阻或正式转换完成后校准', ({ spawn, block, emit, api, guard }) => {
  const x = spawn('enemy_10081_mpplai', { col: 11 });
  api.emit('form', { enemy: x, form: 'translator_fuchou' });
  assert.equal(x.s.shield, 0);
  block(x);
  assert.equal(x.s.shield, 80);
  assert.ok(api.calibration(x, guard));
  api.battle.removeBuff(x, 'invasion-v2:shield:转译基底');
  emit(x, 'translatorComplete');
  assert.equal(x.s.shield, 0);
});

trait('enemy_1273_stmgun_2', '自行炮首发校准，同轮对已瞄点只穿法抗一次', ({ spawn, emit, api, guard }) => {
  const x = spawn('enemy_1273_stmgun_2');
  const probe = () => {
    const dmg = { tags: ['v2StmgunShell'], resIgnorePct: 0 };
    api.emit('beforeHit', { enemy: x, target: guard, dmg });
    return dmg.resIgnorePct;
  };
  emit(x, 'stmgunShot', { target: guard, volley: 1, shot: 1 });
  assert.equal(probe(), 0);
  assert.ok(api.calibration(x, guard));
  emit(x, 'stmgunShot', { target: guard, volley: 1, shot: 2 });
  assert.equal(probe(), 0.20);
  emit(x, 'stmgunShot', { target: guard, volley: 1, shot: 3 });
  assert.equal(probe(), 0);
});

trait('enemy_10162_mnctpt', '同一次三连击首发校准，只有同格的最后一发溅射', ({ spawn, emit, api, guard, second }) => {
  const x = spawn('enemy_10162_mnctpt');
  const pos = api.cell(guard), hp = second.hp;
  emit(x, 'catapultStone', { target: guard, pos, shot: 0, total: 3 });
  emit(x, 'catapultStone', { target: guard, pos, shot: 1, total: 3 });
  assert.equal(second.hp, hp);
  emit(x, 'catapultStone', { target: guard, pos, shot: 2, total: 3 });
  assert.equal(second.hp, hp - 40);
});

trait('enemy_10123_uareap', '破城者的导弹只对已有校准的地块降防', ({ spawn, hit, block, guard, second }) => {
  const x = spawn('enemy_10123_uareap');
  hit(x, guard, { tags: ['v2UareapMissile'] });
  assert.equal(buff(guard, '破城者'), null);
  block(x);
  hit(x, second, { tags: ['v2UareapMissile'] });
  assert.equal(buff(second, '破城者'), null);
  hit(x, guard, { tags: ['v2UareapMissile'] });
  assert.equal(buff(guard, '破城者')?.mods.defPct, -0.12);
});

test('猎隙 tier 2 heals no one and deals one separate hit through the nearest allied piece', () => {
  const { spawn, hit, api, guard } = field();
  const tier = { [bId('pursuit')]: 2 };
  const source = spawn('enemy_1026_aghost', { tier });
  const ally = spawn('enemy_1404_msnip', { tier });
  const other = spawn('enemy_1407_hummbd', { gate: 'lower', tier });
  api.mark(source, guard);
  const hp = guard.hp;
  hit(other, guard);
  assert.equal(guard.hp, hp - 60);
  hit(ally, guard);
  assert.equal(guard.hp, hp - 120 - 48);
  assert.ok(buff(source, '鼓舞'));
  hit(ally, guard);
  assert.equal(guard.hp, hp - 180 - 48);
});

test('猎隙 can assign a fresh pursuit immediately after a marked operator redeploys', () => {
  const { b, spawn, hit, api, guard } = field();
  const tier = { [bId('pursuit')]: 2 };
  const source = spawn('enemy_1026_aghost', { tier });
  const follower = spawn('enemy_1404_msnip', { tier });
  api.mark(source, guard);
  b.retreat(guard, { reason: 'raid' });
  assert.ok(b.redeploy(guard));
  assert.equal(api.hasMark(source, guard), false);
  api.mark(source, guard);
  const hp = guard.hp;
  hit(follower, guard);
  assert.equal(guard.hp, hp - 60 - 48);
  assert.ok(buff(source, '鼓舞'));
});

test('护运 tier 2 transfers 55 percent once and heals only for damage that consumes the new shield', () => {
  const { spawn, hit, api, guard } = field();
  const carrier = spawn('enemy_1046_agent', { tier: { [bId('escort')]: 2 } });
  const ally = spawn('test-guarded');
  ally.hp = carrier.hp = 600;
  api.shield(carrier, carrier, '本体盾', 200, 4);
  approximately(ally.s.shield, 110);
  hit(guard, ally, { amount: 80 });
  assert.equal(carrier.hp, 600);
  hit(guard, ally, { amount: 80 });
  assert.equal(carrier.hp, 650);
  assert.equal(ally.s.shield, 0);
});

test('冻原 tier 2 cannot copy the first cold caster and rewards a different one only once', () => {
  const { spawn, hit, api, b, guard } = field();
  const tier = { [bId('tundra')]: 2 };
  const cold = spawn('enemy_1191_krgrg', { tier });
  const ally = spawn('enemy_1388_wingnt', { tier });
  ally.hp = 700;
  b.applyStatus(guard, 'cold', { source: cold, duration: 3 });
  hit(cold, guard);
  assert.equal(cold.s.shield, 0);
  hit(ally, guard);
  assert.equal(ally.hp, 760);
  assert.equal(cold.s.shield, 80);
  assert.equal(buff(guard, '冻原')?.mods.batPct, 0.28);
  hit(ally, guard);
  assert.equal(ally.hp, 760);
  assert.ok(api.hasStatus(guard, 'cold'));
});

test('再生 shield encourages the protected ally on absorption, not leak or expiration', () => {
  const { spawn, hit, api, b, guard } = field();
  const carrier = spawn('enemy_10156_mncrer', { tier: { [bId('rebirth')]: 1 } });
  const ally = spawn('test-grown');
  api.emit('death', { enemy: carrier, reason: 'leak' });
  assert.equal(ally.s.shield, 0);
  b.kill(carrier);
  assert.equal(ally.s.shield, 80);
  assert.equal(buff(ally, '鼓舞'), null);
  hit(guard, ally, { amount: 90 });
  assert.ok(buff(ally, '鼓舞'));
});

test('攻坚测距 rewards adjacent damage and retains calibration lane boundaries', () => {
  const { spawn, hit, api, guard, second } = field();
  const tier = { [bId('ranging')]: 2 };
  const source = spawn('enemy_10081_mpplai', { tier });
  const ally = spawn('enemy_10018_sgrobh', { tier });
  const wrong = spawn('enemy_10018_sgrobh', { tier, gate: 'lower' });
  source.blockedBy = guard;
  hit(source, guard);
  assert.ok(api.calibration(source, guard));
  const hp = second.hp;
  hit(wrong, guard);
  assert.equal(second.hp, hp);
  hit(ally, guard);
  assert.equal(second.hp, hp - 40);
  assert.equal(source.s.shield, 100);
  hit(ally, guard);
  assert.equal(second.hp, hp - 40);
});

test('互保 distinguishes transferred and directly given shields and uses one incoming attack', () => {
  const { spawn, hit, api, guard } = field();
  const carrier = spawn('enemy_1046_agent', { tier: { [bId('mutual')]: 2 } });
  const receiver = spawn('test-protected');
  receiver.hp = 600;
  api.shield(carrier, receiver, '转授', 10, 4, { transferred: true });
  assert.equal(hit(guard, carrier, { amount: 100 }), 100);
  api.shield(carrier, receiver, '主动盾', 10, 4);
  assert.equal(hit(guard, carrier, { amount: 100 }), 65);
  assert.equal(receiver.hp, 660);
  assert.equal(hit(guard, carrier, { amount: 100 }), 100);
});

test('烟幕掩进 tier 3 selects at most two different pieces and physical ranged normal hits only', () => {
  const { spawn, hit, api, guard } = field();
  const maker = spawn('enemy_9028_acfncb', { col: 10, tier: { [bId('smoke')]: 3 } });
  const first = spawn('test-first', { uid: 50, col: 12 });
  const copy = spawn('test-copy', { uid: 50, col: 12 });
  const different = spawn('test-second', { col: 13 });
  api.calibrate(maker, guard, 4);
  assert.equal(hit(guard, first, { amount: 100 }), 100);
  const projectile = { amount: 100, applyWay: 'RANGED' };
  assert.equal(hit(guard, first, projectile), 60);
  assert.equal(hit(guard, copy, projectile), 100);
  assert.equal(hit(guard, different, projectile), 60);
  assert.equal(hit(guard, first, projectile), 100);
});

test('整合运动 tier 3 honors a locked 19 percent editor override independently of the default stages', () => {
  const { spawn, hit, block, guard } = field();
  const id = bId('shieldline'), tier = { [id]: 3 };
  const shield = spawn('enemy_1006_shield', { tier, col: 12 });
  const archer = spawn('enemy_1019_jshoot', { tier });
  shield.hp = 500;
  shield.blockedBy = guard;
  archer.invasionBonds.values = { [id]: invasionEffectSnapshot(id, 3, { healPct3: 19 }) };
  assert.equal(invasionEffectSnapshot(id, 2, { healPct3: 19 }).healPct, 11);
  block(shield);
  hit(archer, guard);
  assert.equal(shield.hp, 690);
});
