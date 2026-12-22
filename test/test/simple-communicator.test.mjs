import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { dropIntent, placementContext } from '../game_ops/public/js/ui/gameLogic/placement.js';
import { getVersionData, resetData, setData } from '../game_ops/server/data.js';
import { resetDefaultRegistry } from '../game_ops/server/match/effectsMeta.js';
import { setGameData } from '../game_ops/server/sim/content/support/index.js';
import { makeMatch } from '../game_ops/test/match/harness.js';

const data = getVersionData('act3autochess@V3_1');
const TIN = 'chess_char_5_22_a'; // “暴躁铁皮”, a hidden tier-5 operator with 协防干员.
const PRAMANIX = 'chess_char_3_09_a'; // 初雪, tier 3, 谢拉格 / 协防干员.
const WARFARIN = 'chess_char_4_26_a'; // 华法琳, tier 4, 灵巧 / 聚合.
const RADIO = 'chess_item_2_06_e_a';
const GOLDEN_RADIO = 'chess_item_2_06_e_b';
const previousOps = process.env.OPS_MODE;

before(() => {
  process.env.OPS_MODE = '1';
  setData(data);
  setGameData(data);
  resetDefaultRegistry();
});
after(() => {
  if (previousOps === undefined) delete process.env.OPS_MODE;
  else process.env.OPS_MODE = previousOps;
  resetDefaultRegistry();
  setGameData(null);
  resetData();
});

function prep(t, seed, level) {
  const h = makeMatch({ data, mode: 'coop', modeId: 'mode_multi_funny', difficulty: 'FUNNY', seed });
  t.after(() => h.m.dispose());
  h.start().toPrep(1, { band: 'band_amiya' });
  const ps = h.ps('p_0');
  ps.shop.level = level;
  return { m: h.m, ps };
}

function equip(m, ps, carrier, itemId = RADIO) {
  const item = ps.acquireItem(itemId);
  const before = new Set(ps.allChess().map(p => p.uid));
  const ctx = placementContext({ priv: ps.privateView(), stage: m.stage, config: data.config, editable: true,
    getChess: id => ps.gd.chess(id), getItem: id => ps.gd.item(id) });
  const intent = dropIntent(ctx, item.uid, { area: 'hand', idx: ps.find(carrier.uid).idx });
  assert.equal(intent?.t, 'g.equip');
  assert.deepEqual(m.handle(ps.playerId, { t: intent.t, ...intent.fields }), { ok: true });
  assert.equal(ps.find(item.uid), null, 'consumed from the equipment row');
  return ps.privateView().hand.filter(p => p && !before.has(p.uid)).map(p => p.id).sort();
}

for (const [name, seed, level, pramanixInPool, expected] of [
  ['level 2 gives the carrier even with Pramanix enabled', 5, 2, true, TIN],
  ['level 3 recruits the available Pramanix', 5, 3, true, PRAMANIX],
  ['level 3 gives the carrier when Pramanix is banned', 1, 3, false, TIN],
]) {
  test(`简易通讯机 on 暴躁铁皮: ${name}`, t => {
    const { m, ps } = prep(t, seed, level);
    assert.equal(m.pool.has(PRAMANIX), pramanixInPool);
    const carrier = ps.acquireChess(TIN);
    assert.deepEqual(equip(m, ps, carrier), [expected]);
  });
}

test('简易通讯机 uses only the first carrier bond and can return an out-of-stock carrier', t => {
  const { m, ps } = prep(t, 5, 2);
  const carrier = ps.acquireChess(WARFARIN);
  m.pool.take(WARFARIN, m.pool.left(WARFARIN));
  assert.deepEqual(equip(m, ps, carrier), [WARFARIN]);
});

test('the golden communicator recruits the last Pramanix then gives a normal copy of the elite carrier', t => {
  const { m, ps } = prep(t, 5, 3);
  const carrier = ps.acquireChess('chess_char_5_22_b');
  m.pool.take(PRAMANIX, m.pool.left(PRAMANIX) - 1);
  assert.deepEqual(equip(m, ps, carrier, GOLDEN_RADIO), [PRAMANIX, TIN]);
  assert.equal(m.pool.left(PRAMANIX), 0);
});
