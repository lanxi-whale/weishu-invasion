import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { getVersionData, resetData, setData } from '../game_ops/server/data.js';
import { resetDefaultRegistry } from '../game_ops/server/match/effectsMeta.js';
import { setGameData } from '../game_ops/server/sim/content/support/index.js';
import { makeMatch } from '../game_ops/test/match/harness.js';

const data = getVersionData('act3autochess@V3_1');
const previousMode = process.env.OPS_MODE;
before(() => {
  process.env.OPS_MODE = '1';
  setData(data);
  setGameData(data);
  resetDefaultRegistry();
});
after(() => {
  if (previousMode === undefined) delete process.env.OPS_MODE; else process.env.OPS_MODE = previousMode;
  resetDefaultRegistry();
  setGameData(null);
  resetData();
});

const CATHY = 'chess_char_3_22_a';
const ETHAN = 'chess_char_3_18_a';
const HAMMER = '维式重锤';
const SPECIAL = ['灼燃维式重锤', '坚固维式重锤', '加速维式重锤', '战栗维式重锤', '电流维式重锤'];
const ULTIMATE = '终极维式重锤';

function prep(t, level) {
  // This draw opens Victoria and the operators used in both late-round lineups.
  const h = makeMatch({ data, mode: 'coop', modeId: 'mode_multi_funny', difficulty: 'FUNNY', seed: 2 });
  t.after(() => h.m.dispose());
  h.start().toPrep(1, { band: 'band_amiya' });
  const ps = h.ps('p_0');
  ps.shop.level = level;
  return { m: h.m, ps };
}

function place(ps, name, golden = false) {
  const rec = Object.values(data.chess).find(c => c.name === name && c.isGolden === golden);
  assert.ok(rec, name);
  const p = ps.acquireChess(rec.chessId, { silent: true });
  assert.ok(p, name);
  ps._detach(ps.find(p.uid));
  ps.board.set(`10,${3 + ps.board.size}`, p);
  ps.recompute();
  return p;
}

function sale(m, ps, ethan) {
  const owned = new Set(ps.allChess().map(p => p.uid));
  assert.deepEqual(m.handle(ps.playerId, { t: 'g.sell', uid: ethan.uid }), { ok: true });
  return ps.allChess().filter(p => !owned.has(p.uid)).map(p => data.chess[p.id]);
}

for (const [form, fraction, allowed] of [
  ['normal', 0, [HAMMER]], ['normal', 0.999, SPECIAL],
  ['elite', 0, SPECIAL], ['elite', 0.999, [ULTIMATE]],
]) {
  test(`凯瑟琳 ${form} purchase grants the correct hammer at draw ${fraction}`, t => {
    const { m, ps } = prep(t, 3);
    if (form === 'elite') {
      ps.acquireChess(CATHY, { silent: true });
      ps.acquireChess(CATHY, { silent: true });
    }
    ps.funds = 20;
    ps.shop.slots[0] = { kind: 'chess', id: CATHY, basePrice: 3 };
    m.rngMeta = Object.assign(() => fraction, m.rngMeta);
    assert.deepEqual(m.handle(ps.playerId, { t: 'g.buy', slot: 0 }), { ok: true });
    const items = [...ps.hand, ...ps.temp].filter(p => p?.kind === 'item').map(p => data.items[p.id].name);
    assert.equal(items.length, 1, `purchase yielded ${JSON.stringify(items)}`);
    assert.ok(allowed.includes(items[0]), `got ${items[0]}, expected ${allowed.join(' / ')}`);
  });
}

test('round 12: selling Ethan gives Victoria with four Foresight operators in hand', t => {
  const { m, ps } = prep(t, 3);
  m.round = 12;
  for (const name of ['慕斯', 'Miss.Christine', '哈洛德']) place(ps, name);
  for (const id of ['chess_char_2_17_a', 'chess_char_3_16_a', 'chess_char_3_21_a', 'chess_char_4_27_a']) {
    assert.ok(ps.acquireChess(id, { silent: true }));
  }
  const ethan = ps.acquireChess(ETHAN);
  assert.equal(ps.bonds.victoriaShip.count, 3);
  assert.equal(ps.bonds.visiShip.count, 4);
  // Leave 空弦 as the only recruitable Foresight card to pinpoint an incorrect bond draw.
  for (const [id] of m.pool.entries) if (data.chess[id].bonds.includes('visiShip') && data.chess[id].name !== '空弦') {
    m.pool.take(id, m.pool.left(id));
  }
  const recruits = sale(m, ps, ethan);
  assert.equal(recruits.length, 1);
  assert.ok(recruits[0].bonds.includes('victoriaShip'), `got ${recruits[0].name}`);
  assert.ok(recruits[0].tier <= ps.shop.level);
});

test('round 14: an elite-heavy board gives an operator when 绝技 has the highest activation count', t => {
  const { m, ps } = prep(t, 5);
  m.round = 14;
  for (const name of ['慕斯', 'Miss.Christine', '哈洛德', '伊桑', '空弦']) place(ps, name, true);
  const ethan = ps.acquireChess(ETHAN);
  assert.equal(ps.bonds.suntShip.count, 5);
  assert.equal(ps.bonds.victoriaShip.count, 3);
  const recruits = sale(m, ps, ethan);
  assert.equal(recruits.length, 1);
  assert.ok(recruits[0].bonds.includes('victoriaShip'), `got ${recruits[0].name}`);
});

test('selling a deployed elite Ethan counts the remaining board, with normal and elite copies counted once', t => {
  const { m, ps } = prep(t, 1);
  for (const name of ['慕斯', '哈洛德', '卡达']) place(ps, name);
  place(ps, '卡达', true);
  const ethan = place(ps, '伊桑', true);
  assert.equal(ps.bonds.arcaneShip.count, 2);
  assert.equal(ps.bonds.victoriaShip.count, 2);
  // Make the stale pre-sale tie select Arcane if it ever reappears.
  m.rngMeta.shuffle = ids => ids.includes('arcaneShip') ? ['arcaneShip', ...ids.filter(id => id !== 'arcaneShip')] : ids;
  const recruits = sale(m, ps, ethan);
  assert.deepEqual(recruits.map(c => c.name), ['慕斯']);
});

test('an add-on bond can be the largest, and Ethan cannot recruit himself when stock is scarce', t => {
  const { m, ps } = prep(t, 3);
  for (const name of ['卡达', 'Miss.Christine']) place(ps, name);
  const ethan = ps.acquireChess(ETHAN);
  // Only 卡达 and 伊桑 are available from the largest bond, 奥术.
  for (const [id] of m.pool.entries) {
    if (data.chess[id].bonds.includes('arcaneShip') && !['卡达', '伊桑'].includes(data.chess[id].name)) {
      m.pool.take(id, m.pool.left(id));
    }
  }
  const recruits = sale(m, ps, ethan);
  assert.deepEqual(recruits.map(c => c.name), ['卡达']);
});

test('both Cathy pools contain the five special hammers and keep old-season Rockrock equipment separate', () => {
  const pools = data.choices.pools;
  const names = id => pools[id]?.weighted.map(([item]) => data.items[item].name).sort();
  assert.deepEqual(names('pool_equip_kathe_0'), [HAMMER, ...SPECIAL].sort());
  assert.deepEqual(names('pool_equip_rockr'), [...SPECIAL, ULTIMATE].sort());
  const previous = getVersionData('act2autochess@V2_1');
  assert.equal(previous.choices.pools.pool_equip_kathe_0, undefined);
  assert.ok(previous.choices.pools.pool_equip_rockr.weighted.some(([id]) => previous.items[id].name === '有限加速器'));
});
