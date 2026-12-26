import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createBalanceAdmin } from '../bridge/balance-admin.js';
import { createBalanceStore } from '../bridge/balance-store.js';
import { getVersionData as monsterData } from '../game/server/data.js';
import { getVersionData as operatorData } from '../game_ops/server/data.js';
import { makeMatch as monsterMatch } from '../game/test/match/harness.js';
import { makeMatch as operatorMatch } from '../game_ops/test/match/harness.js';
import { aiDigest as monsterDigest } from '../game/server/match/aiDigest.js';
import { aiDigest as operatorDigest } from '../game_ops/server/match/aiDigest.js';
import { buyLoopSteps as monsterBuyLoop } from '../game/server/match/bot.js';
import { buyLoopSteps as operatorBuyLoop } from '../game_ops/server/match/bot.js';
import { knowledgePack as operatorKnowledge } from '../game_ops/server/ai/knowledge.js';
import { ExternalAI, aiObservation } from '../game_ops/server/match/externalAI.js';
import { makeCtx as operatorCtx } from '../game_ops/server/match/effectsMeta.js';
import { makeCtx as monsterCtx } from '../game/server/match/effectsMeta.js';

const version = 'act3autochess@V3_1';
const camps = [
  { section: 'operatorEconomy', data: operatorData, match: operatorMatch, digest: operatorDigest, buyLoop: operatorBuyLoop, band: 'band_sarkazb' },
  { section: 'monsterEconomy', data: monsterData, match: monsterMatch, digest: monsterDigest, buyLoop: monsterBuyLoop, band: 'band_smith' },
];

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sp-balance-economy-'));
  const file = join(dir, 'balance.json');
  const previous = process.env.SP_BALANCE_OVERRIDE;
  const opsMode = process.env.OPS_MODE;
  process.env.SP_BALANCE_OVERRIDE = file;
  process.env.OPS_MODE = '1';
  t.after(() => {
    if (previous === undefined) delete process.env.SP_BALANCE_OVERRIDE;
    else process.env.SP_BALANCE_OVERRIDE = previous;
    if (opsMode === undefined) delete process.env.OPS_MODE;
    else process.env.OPS_MODE = opsMode;
    rmSync(dir, { recursive: true, force: true });
  });
  // A file written by the previous editor has no economy sections.
  writeFileSync(file, JSON.stringify({ overrides: { operators: {}, monsters: {}, allianceBonds: {}, invasionBonds: {} } }));
  const store = createBalanceStore({ overrideFile: file });
  const admin = createBalanceAdmin(store);
  const save = (section, id, changes) => admin.save({ revision: store.read().revision, section, id, changes });
  return { save, admin, file };
}

function prep(t, camp, opts = {}) {
  const h = camp.match({ data: camp.data(version), mode: 'coop', modeId: 'mode_multi_normal', seed: 6, ...opts });
  t.after(() => h.m.dispose());
  h.start().toPrep(1, { band: camp.band });
  return { m: h.m, p: h.ps('p_0') };
}

test('the editor lists each camp’s native recruitment tiers, upgrade steps and every invasion round', t => {
  const { admin, save } = fixture(t);
  const { catalog, overrides } = admin.read();
  for (const { section } of camps) {
    assert.ok(Array.isArray(catalog[section]), section);
    const values = id => catalog[section].find(entry => entry.id === id).fields.map(f => f.value);
    assert.deepEqual(values('upgrade'), [5, 8, 11, 12, 13]);
    assert.deepEqual(values('recruit'), section === 'monsterEconomy' ? [2, 2, 3, 3, 4, 4] : [2, 3, 3, 3, 4, 4]);
    // The editor follows V3_1_1 (round eight cap). The older V3_1 live fixtures below retain their own economy.
    assert.deepEqual(values('income'), section === 'operatorEconomy'
      ? [6, 7, 8, 9, 10, 11, 12, 13, 13, 13, 13, 13, 13, 13]
      : [4, 5, 6, 7, 8, 9, 10, 11, 11, 11, 11, 11, 11, 11]);
    assert.deepEqual(overrides[section], {});
    for (const value of [-1, 1.5, 0.00000001]) assert.throws(() => save(section, 'income', { round1: value }), { code: 'BALANCE_INVALID' });
  }
});

test('two live camps charge their own shop prices and upgrades and grant separate base income', t => {
  const { save } = fixture(t);
  const [operator, monster] = camps.map(c => prep(t, c));
  const settings = [
    { match: operator, camp: camps[0], recruit: 0, upgrade: 6, income: 0 },
    { match: monster, camp: camps[1], recruit: 7, upgrade: 0, income: 17 },
  ];
  for (const { camp, recruit, upgrade, income } of settings) {
    save(camp.section, 'recruit', { tier1: recruit });
    save(camp.section, 'upgrade', { level1: upgrade });
    save(camp.section, 'income', { round2: income });
  }
  for (const { match: { m, p }, camp, recruit, upgrade, income } of settings) {
    const id = p.shop.slots[0].id;
    const shop = p.privateView().shop;
    assert.equal(shop.slots[0].id, id, 'a live price edit must keep the offered card');
    assert.equal(shop.slots[0].basePrice, recruit);
    assert.equal(shop.slots[0].price, recruit);
    assert.equal(shop.upgradePrice, upgrade);
    const digest = camp.digest(m, p, 'prep', m.publicView(), p.privateView());
    assert.equal(digest.shop[0].price, recruit);
    p.funds = recruit + upgrade;
    assert.deepEqual(m.handle(p.playerId, { t: 'g.buy', slot: 0 }), { ok: true });
    assert.equal(p.funds, upgrade);
    assert.ok(p.allChess().some(c => c.id === id));
    assert.deepEqual(m.handle(p.playerId, { t: 'g.levelUp' }), { ok: true });
    assert.equal(p.funds, 0);
    assert.equal(p.shop.level, 2);
    p.pendingFunds = 3;
    m.startRound(2);
    assert.equal(p.funds, income + 3, 'pending rewards are added to the exact configured income');
    assert.equal(p.pendingFunds, 0);
    assert.equal(p.privateView().shop.upgradePrice, 7, 'round-start discount after the level-up');
  }
});

test('old operator income settings retain their payout after reopening, editing and resetting', t => {
  const { admin, file, save } = fixture(t);
  writeFileSync(file, JSON.stringify({ overrides: {
    operatorEconomy: { income: { round1: 0, round2: 12 } },
    monsterEconomy: { income: { round1: 3 } },
  } }));
  assert.deepEqual(admin.read().overrides.operatorEconomy.income, { round1: 2, round2: 14 });
  assert.equal(prep(t, camps[0]).p.funds, 2);
  assert.equal(prep(t, camps[1]).p.funds, 3);
  save('operatorEconomy', 'income', { round1: 0 });
  assert.deepEqual(createBalanceStore({ overrideFile: file }).read().overrides.operatorEconomy.income, { round1: 0, round2: 14 });
  assert.equal(prep(t, camps[0]).p.funds, 0);
  save('operatorEconomy', 'income', { round1: null });
  assert.equal(prep(t, camps[0]).p.funds, 6);
  assert.equal(prep(t, camps[1]).p.funds, 3);
});

test('both built-in bots can spend their final coin rerolling for a free recruit', t => {
  const { save } = fixture(t);
  for (const camp of camps) {
    const { m, p } = prep(t, camp);
    p.shop.slots.fill(null);
    p.funds = 1;
    save(camp.section, 'recruit', { tier1: 0 });
    for (const step of camp.buyLoop(m, p, { maxRefreshes: 1 })) void step;
    assert.equal(p.round.refreshes, 1, camp.section);
    assert.equal(p.funds, 0);
    assert.ok(p.round.buys > 0, camp.section);
  }
});

test('repricing recruitment preserves an effect-priced card, equipment, promotion rewards and resale', t => {
  const { save } = fixture(t);
  for (const camp of camps) {
    const { m, p } = prep(t, camp);
    const ctx = (camp === camps[0] ? operatorCtx : monsterCtx)(m, p, { key: 'test' }, 'onRefresh');
    const id = p.shop.slots[0].id;
    assert.equal(ctx.setShopSlot(1, { kind: 'chess', id, price: 0 }), true);
    const item = p.privateView().shop.slots.find(s => s?.kind === 'item');
    p.pushRewardOffer('merge', { ids: [id] });
    save(camp.section, 'recruit', { tier1: 7 });
    const adjusted = p.privateView().shop;
    assert.equal(adjusted.slots[0].price, 7);
    assert.equal(adjusted.slots[1].price, 0);
    if (item) assert.equal(adjusted.slots.find(s => s?.kind === 'item').price, item.price);
    assert.equal(adjusted.rewardOffer.slots[0].price, 0);
    p.funds = 0;
    assert.equal(m.handle(p.playerId, { t: 'g.reward', idx: 0 }).ok, true);
    assert.equal(m.handle(p.playerId, { t: 'g.buy', slot: 1 }).ok, true);
    assert.equal(p.funds, 0);
    const piece = p.allChess().find(c => c.id === id);
    assert.equal(m.handle(p.playerId, { t: 'g.sell', uid: piece.uid }).ok, true);
    assert.equal(p.funds, m.gd.sellPrice(id));
    assert.equal(m.handle(p.playerId, { t: 'g.buy', slot: 0 }).error, 'NO_FUNDS');
  }
});

test('the external AI catalogue refreshes its cached economic data after a live edit', t => {
  const { save } = fixture(t);
  const data = operatorData(version), opts = { modeId: 'mode_multi_normal' };
  const before = operatorKnowledge(data, opts);
  const { m, p } = prep(t, camps[0]);
  m.externalAI = new ExternalAI(m, { knowledge: true }, true);
  const observe = () => aiObservation(m, p, { id: 'shop', kind: 'prep', remaining: 3, deadline: 0 }, []);
  const oldVersion = observe().knowledgeVersion;
  save('operatorEconomy', 'recruit', { tier2: 0 });
  save('operatorEconomy', 'upgrade', { level1: 1 });
  save('operatorEconomy', 'income', { round1: 23 });
  const after = operatorKnowledge(data, opts);
  assert.equal(after.economy.upgradePrices[0], 1);
  assert.equal(after.economy.incomeByRound[0], 23);
  assert.equal(after.operators.find(c => c.tier === 2 && c.poolEligible).cost, 0);
  assert.notEqual(after.version, before.version);
  assert.notEqual(observe().knowledgeVersion, oldVersion);
  assert.equal(m.externalAI.knowledge.economy.incomeByRound[0], 23);
});

test('frozen stock, accumulated discounts and each mode’s native costs survive a live reset', t => {
  const { save } = fixture(t);
  const { m, p } = prep(t, camps[0], { mode: 'solo', modeId: 'mode_single_funny', difficulty: 'FUNNY' });
  assert.equal(p.privateView().shop.upgradePrice, 1);
  assert.ok(m.handle(p.playerId, { t: 'g.freeze' }).ok);
  const id = p.shop.slots[0].id;
  save('operatorEconomy', 'upgrade', { level1: 0 });
  save('operatorEconomy', 'recruit', { tier1: 11 });
  p.funds = 2;
  assert.deepEqual(m.handle(p.playerId, { t: 'g.buy', slot: 0 }), { error: 'NO_FUNDS' });
  assert.equal(p.privateView().shop.slots[0].frozen, true);
  m.startRound(2);
  assert.equal(p.privateView().shop.slots[0].id, id);
  assert.equal(p.privateView().shop.slots[0].price, 11);
  save('operatorEconomy', 'upgrade', { level1: 9 });
  assert.equal(p.privateView().shop.upgradePrice, 8, 'discount earned while the base was zero');
  save('operatorEconomy', 'recruit', { tier1: null });
  save('operatorEconomy', 'upgrade', { level1: null });
  const restored = p.privateView().shop;
  assert.equal(restored.slots[0].price, 2);
  assert.equal(restored.slots[0].frozen, false, 'the retained card thaws after its round-start roll');
  assert.equal(restored.upgradePrice, 0, 'the solo casual base is 1, with one discount earned');
});
