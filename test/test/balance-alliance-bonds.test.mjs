import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { getVersionData } from '../game_ops/server/data.js';
import { getVersionData as getMonsterVersion } from '../game/server/data.js';
import { makeMatch as makeMonsterMatch } from '../game/test/match/harness.js';
import { popupView as monsterPopup } from '../game/public/js/ui/watchBonds.js';
import { versionById, versionSlug } from '../game_ops/shared/versions.js';
import { makeMatch, legalTileFor } from '../game_ops/test/match/harness.js';
import { createBattleFromSpec } from '../game_ops/server/sim/spec.js';
import { allianceBondBalanceCatalog } from '../bridge/balance-alliance-bonds.js';
import { renderBalanceDescription } from '../game_ops/shared/balanceDescription.js';
import { createInvasionReportHandler } from '../bridge/invasion-report.js';
import { popupView } from '../game_ops/public/js/ui/watchBonds.js';
import { setGameData } from '../game_ops/server/sim/content/support/index.js';

const season = 'act3autochess@V3_1';
const data = getVersionData(season);

function sandbox(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sp-alliance-bonds-'));
  const file = join(dir, 'balance.json');
  const old = process.env.SP_BALANCE_OVERRIDE;
  const mode = process.env.OPS_MODE;
  process.env.SP_BALANCE_OVERRIDE = file;
  process.env.OPS_MODE = '1';
  setGameData(data);
  t.after(() => {
    if (old === undefined) delete process.env.SP_BALANCE_OVERRIDE;
    else process.env.SP_BALANCE_OVERRIDE = old;
    if (mode === undefined) delete process.env.OPS_MODE;
    else process.env.OPS_MODE = mode;
    setGameData(null);
    rmSync(dir, { recursive: true, force: true });
  });
  return (entries) => writeFileSync(file, JSON.stringify({ overrides: { allianceBonds: entries } }));
}

function match(t) {
  const h = makeMatch({ data, mode: 'coop', modeId: 'mode_multi_funny', difficulty: 'FUNNY', seed: 2 });
  t.after(() => h.m.dispose());
  h.start().toPrep(1, { band: h.m.gd.bandIds()[0] });
  return { m: h.m, ps: h.ps('p_0') };
}

function deployMember(m, ps, bondId) {
  const id = m.gd.visibleChess.find(key => m.pool.has(key) && m.gd.chess(key).bonds.includes(bondId));
  assert.ok(id);
  const piece = ps.acquireChess(id, { silent: true });
  const [row, col] = legalTileFor(m, ps, id);
  assert.deepEqual(m.handle(ps.playerId, { t: 'g.move', uid: piece.uid, to: { area: 'board', row, col } }), { ok: true });
  return piece.uid;
}

function aura(battle, uid) {
  battle.start();
  const op = battle.allyUnits.find(u => u.uid === uid);
  return op.findBuff('bond:skillfulShip')?.mods.aspd;
}

test('one deployed operator can activate a tuned aura and its saved battle replays after a reset', t => {
  const save = sandbox(t);
  save({ [season + '/skillfulShip']: { threshold1: 1, 'buff0.base_attack_speed': 37, 'buff0.attack_speed_per_stack': 3 } });
  const { m, ps } = match(t);
  const uid = deployMember(m, ps, 'skillfulShip');
  ps.layers.skillfulShip = 2;
  ps.recompute();
  assert.equal(ps.bonds.skillfulShip.active, true);
  assert.deepEqual(ps.privateView().bonds.find(b => b.bondId === 'skillfulShip').thresholds, [1]);
  const field = m._ccField({ fieldId: 'tuned', kind: 'normal', players: [ps.playerId], opts: m._normalOpts(ps) });
  const captured = JSON.parse(JSON.stringify(field.spec));
  assert.equal(aura(m._normalBattle(ps), uid), 43);
  assert.equal(aura(createBattleFromSpec(captured, data), uid), 43);

  save({});
  m.gd.refreshAllianceBondBalance();
  ps.recompute();
  assert.equal(ps.bonds.skillfulShip.active, false);
  assert.equal(aura(m._normalBattle(ps), uid), undefined);
  assert.equal(aura(createBattleFromSpec(captured, data), uid), 43);
  assert.equal(data.bonds.skillfulShip.buffs[0].bb.base_attack_speed, 10);
});

test('upper thresholds, harmony member bonuses and both investor reward bands use the edited values', t => {
  const save = sandbox(t);
  save({
    [season + '/ursusShip']: { threshold2: 4 },
    [season + '/maniShip']: { 'buff0.count': 3 },
    [season + '/investShip']: { 'buff0.count': 4, 'buff1.layer': 9, 'buff1.count': 7 },
  });
  const { m, ps } = match(t);
  assert.deepEqual(m.gd.bond('ursusShip').thresholds, [3, 4]);
  assert.equal(m.gd.bond('ursusShip').buffs[0].bb.power_bond_char_cnt, 4);
  const core = m.gd.visibleChess.map(key => m.gd.chess(key)).find(c => m.pool.has(c.chessId) && c.bonds.some(id => m.gd.bond(id)?.isCore));
  const coreId = core.bonds.find(id => m.gd.bond(id)?.isCore);
  ps.bondCountBonus.maniShip = 1;
  deployMember(m, ps, coreId);
  assert.equal(ps.bonds[coreId].harmony, 3);
  ps.bonds.investShip = { active: true, layers: 8 };
  assert.equal(m.dispatcher.investRepeat(ps), 4);
  ps.bonds.investShip.layers = 9;
  assert.equal(m.dispatcher.investRepeat(ps), 7);
});

test('edits saved during combat reach the next round shop and prep hooks', t => {
  const save = sandbox(t);
  save({});
  const { m, ps } = match(t);
  deployMember(m, ps, 'skillfulShip');
  assert.equal(ps.bonds.skillfulShip.active, false);
  save({ [season + '/skillfulShip']: { threshold1: 1 } });
  m._startRoundAfterOffers(2);
  assert.equal(ps.bonds.skillfulShip.active, true);
});

test('regulation alternate strategies, effect durations and stack limits use the same captured values', t => {
  const save = sandbox(t);
  save({
    [season + '/sargonShip']: { threshold1: 1, 'buff0.base_time': 3, 'buff0.time_per_stack': 0, 'buff0.max_buff_stack_cnt': 2, 'buff0.base_attack_speed': 27 },
    [season + '/yanShip']: { threshold2: 5, 'alternate.bondeffect_yan.buff0.base_atk': 0.7 },
  });
  const { m, ps } = match(t);
  const uid = deployMember(m, ps, 'sargonShip');
  assert.equal(ps.bonds.sargonShip.active, true);
  const battle = m._normalBattle(ps);
  battle.start();
  const member = battle.allyUnits.find(u => u.uid === uid);
  for (let i = 0; i < 4; i++) battle.emit('skillStart', { unit: member, skill: member.skill });
  const stacks = member.buffs.filter(b => b.key === 'bond:sargon');
  assert.equal(stacks.length, 2);
  assert.equal(stacks[0].timeLeft, 3);
  assert.equal(stacks[0].mods.aspd, 27);

  const yan = m.gd.bond('yanShip');
  const alt = m.gd.effect('bondeffect_yan').buffs;
  assert.equal(alt[0].bb.base_atk, 0.7);
  assert.equal(alt[1].bb.power_bond_char_cnt, 5);
  assert.equal(yan.buffs[0].bb.atk_base, 0.23);
  const piece = data.bonds.yanShip.visibleMembers.find(id => data.chess[id]?.bonds?.includes('yanShip'));
  const opts = m._normalOpts(ps);
  opts.players[0].units = [{ uid: 'yan', kind: 'chess', chessId: piece, row: 10, col: 4 }];
  opts.players[0].bonds = { yanShip: { active: true, count: 3, tier: 1, layers: 0 } };
  opts.players[0].bondEffectOverrides = { [yan.effectId]: 'bondeffect_yan' };
  const swapped = m.newBattle(opts);
  swapped.start();
  assert.equal(swapped.allyUnits.find(u => u.uid === 'yan').findBuff('bond:yan').mods.atkPct, 0.7);
});

test('the catalog follows each official build and exposes a single control for each shared threshold or reward', () => {
  const all = allianceBondBalanceCatalog();
  const current = all.filter(e => e.id.startsWith(season + '/'));
  assert.deepEqual(current.map(e => e.name).sort(), Object.values(data.bonds).map(b => b.name).sort());
  const pick = (entries, id, key) => entries.find(e => e.id.endsWith('/' + id))?.fields.find(f => f.key === key);
  assert.equal(pick(current, 'egirShip', 'threshold2').value, 6);
  assert.equal(pick(all.filter(e => e.id.startsWith('act2autochess/')), 'egirShip', 'threshold2').value, 5);
  assert.equal(pick(current, 'victoriaShip', 'alternate.bondeffect_victoria_2.buff0.count'), undefined);
  assert.equal(pick(current, 'visiShip', 'buff1.layer_list.1').value, 150);
  assert.equal(pick(current, 'iberiaShip', 'dotStackLimit')?.value, 10);
  assert.equal(pick(current, 'iberiaShip', 'powerDotMultiplier')?.value, 2);
  for (const entry of all) {
    assert.equal(new Set(entry.fields.map(f => f.key)).size, entry.fields.length, entry.id);
    for (const f of entry.fields) assert.ok(Number.isFinite(f.value) && /[\u3400-\u9fff]/u.test(f.label), entry.id + '/' + f.key);
  }
});

test('every editable alliance field updates its own version’s description, including alternate strategies', () => {
  const entries = allianceBondBalanceCatalog();
  for (const entry of entries) {
    assert.ok(entry.descriptionTemplate, entry.id);
    const keys = [...entry.descriptionTemplate.matchAll(/\{([^{}|]+)(?:\|(?:pct|gain))?\}/g)].map(m => m[1]);
    assert.deepEqual(new Set(keys), new Set(entry.fields.map(f => f.key)), entry.id);
    assert.doesNotMatch(renderBalanceDescription(entry), /…|undefined|\{/, entry.id);
  }
  const pick = id => entries.find(e => e.id === id);
  const iberia = renderBalanceDescription(pick(season + '/iberiaShip'), { dotStackLimit: 19, powerDotMultiplier: 3 });
  assert.match(iberia, /19\s*(?:层|次)/);
  assert.match(iberia, /3\s*倍/);
  const early = renderBalanceDescription(pick('act1autochess/skillfulShip'), { 'buff1.price': 7, 'buff1.layer': 28 });
  assert.match(early, /28\s*层/);
  assert.match(early, /7\s*(?:资金|金币)/);
  const yan = renderBalanceDescription(pick(season + '/yanShip'), { 'alternate.bondeffect_yan.yanyouShare': 0.47 });
  assert.match(yan, /望/);
  assert.match(yan, /47%/);
});

test('an edited alliance description is visible to the room before anyone deploys a member', t => {
  const save = sandbox(t);
  save({ [season + '/skillfulShip']: { threshold1: 1, 'buff0.power_bond_stack_cnt': 28 } });
  const { m } = match(t);
  const info = m.publicView().allianceBondView?.skillfulShip;
  assert.ok(info?.description);
  assert.match(info.description, /28\s*层/);
  assert.doesNotMatch(info.description, /40\s*层/);
  assert.deepEqual(info.thresholds, [1]);
  const popup = popupView({ open: { id: 'skillfulShip' }, pub: m.publicView(), myId: 'p_0' });
  assert.match(popup.entry.description, /28\s*层/);
  save({});
  m.gd.refreshAllianceBondBalance();
  assert.equal(m.publicView().allianceBondView?.skillfulShip, undefined);
});

test('both lobbies can read and refresh the public, version-specific alliance description', async t => {
  const save = sandbox(t);
  const versions = { ids: [season, 'act1autochess'], entry: versionById, data: getVersionData };
  const handler = createInvasionReportHandler(versions, versions);
  const server = createServer((req, res) => { if (!handler(req, res)) res.writeHead(404).end(); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = id => 'http://127.0.0.1:' + server.address().port + '/data/alliance-report-' + versionSlug(versionById(id)) + '.json';
  const report = async id => {
    const response = await fetch(url(id));
    assert.equal(response.status, 200);
    return response.json();
  };
  save({ [season + '/skillfulShip']: { threshold1: 1, 'buff0.power_bond_stack_cnt': 28 } });
  const current = await report(season);
  assert.deepEqual(Object.keys(current), ['skillfulShip']);
  assert.deepEqual(Object.keys(current.skillfulShip).sort(), ['activeCount', 'descRaw', 'thresholds']);
  assert.match(current.skillfulShip.descRaw, /28\s*层/);
  assert.deepEqual(current.skillfulShip.thresholds, [1]);
  assert.equal(current.skillfulShip.activeCount, 1);
  assert.deepEqual(await report('act1autochess'), {});
  save({ [season + '/skillfulShip']: { descriptionTemplate: '灵巧在 {buff0.power_bond_stack_cnt} 层扩大范围。' } });
  assert.equal((await report(season)).skillfulShip.descRaw, '灵巧在 40 层扩大范围。');
  save({});
  assert.deepEqual(await report(season), {});
});

test('text-only alliance edits reach both camps and stay outside the battle snapshot', t => {
  const save = sandbox(t);
  const desc = '灵巧在 {buff0.power_bond_stack_cnt} 层扩大范围。';
  save({ [season + '/skillfulShip']: { descriptionTemplate: desc } });
  const { m, ps } = match(t);
  assert.equal(m.publicView().allianceBondView?.skillfulShip.description, '灵巧在 40 层扩大范围。');
  assert.equal(m.gd.allianceBondBalance, null);
  const opponent = makeMonsterMatch({ data: getMonsterVersion(season), mode: 'coop', modeId: 'mode_multi_normal', seed: 2 });
  t.after(() => opponent.m.dispose());
  opponent.start().toPrep(1, { band: 'band_smith' });
  const viewed = () => monsterPopup({ open: { id: 'skillfulShip', ownerId: 'opponent' }, pub: opponent.m.publicView(), myId: 'p_0' });
  assert.equal(viewed().entry?.description, '灵巧在 40 层扩大范围。');

  save({ [season + '/skillfulShip']: { descriptionTemplate: desc, 'buff0.power_bond_stack_cnt': 28 } });
  assert.equal(m.gd.refreshAllianceBondBalance(), true);
  assert.deepEqual(m.gd.allianceBondBalance.skillfulShip.edits, { 'buff0.power_bond_stack_cnt': 28 });
  assert.equal(m.publicView().allianceBondView.skillfulShip.description, '灵巧在 28 层扩大范围。');
  const before = m._normalOpts(ps).players[0].allianceBondBalance;
  save({ [season + '/skillfulShip']: { descriptionTemplate: '强化层数为 {buff0.power_bond_stack_cnt}。', 'buff0.power_bond_stack_cnt': 28 } });
  assert.equal(m.gd.refreshAllianceBondBalance(), false, 'changed wording needs no bond recomputation');
  assert.deepEqual(m._normalOpts(ps).players[0].allianceBondBalance, before);
  assert.equal(m.publicView().allianceBondView.skillfulShip.description, '强化层数为 28。');
});

test('Iberia applies its edited damage-over-time stack cap on successive real hits', t => {
  const save = sandbox(t);
  save({ [season + '/iberiaShip']: { dotStackLimit: 1, powerDotMultiplier: 3 } });
  const { m, ps } = match(t);
  const opts = m._normalOpts(ps);
  const member = data.bonds.iberiaShip.visibleMembers[0];
  opts.players[0].units = [{ uid: 'ib', kind: 'chess', chessId: member, row: 10, col: 4 }];
  opts.players[0].bonds = { iberiaShip: { count: 6, active: true, tier: 2, layers: 0 } };
  const battle = m.newBattle(opts);
  battle.start();
  const op = battle.allyUnits.find(u => u.uid === 'ib');
  const enemy = battle.spawnEnemy('test-iberia', { pos: [9, 8], def: { stats: { maxHp: 1000000, def: 0, res: 0, moveSpeed: 0 } } });
  for (let i = 0; i < 3; i++) {
    battle.dealDamage({ source: op, target: enemy, amount: 1, type: 'true' });
    for (let j = 0; j < 7; j++) battle.step();
  }
  assert.equal(enemy.mem.iberia.stacks, 1);
  const hp = enemy.hp;
  for (let i = 0; i < 10; i++) battle.step();
  assert.ok(Math.abs(hp - enemy.hp - 0.11 * 3 * op.s.atk) < 0.01);
});
