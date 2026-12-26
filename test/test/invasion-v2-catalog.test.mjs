import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync } from 'node:fs';
import { getVersionData } from '../game/server/data.js';
import { getVersionData as allianceData } from '../game_ops/server/data.js';
import { buildDeployMap, positionClass } from '../game/server/match/board.js';
import { GameData } from '../game/server/match/gamedata.js';
import { MatchInfra } from '../game/server/match/match/infra.js';
import { bannedChessForBonds, drawDisabledBonds, SharedPool } from '../game/server/match/pool.js';
import { createRng } from '../game/server/sim/rng.js';
import { VERSIONS } from '../game/shared/versions.js';
import { invasionReportOf } from '../bridge/invasion-report.js';
import { makeMatch } from '../game/test/match/harness.js';

const overlayUrl = new URL('../bridge/invasion-design.js', import.meta.url);
const regulation = 'act3autochess@V3_1';
const mode = 'mode_multi_normal';
const retired = ['enemy_9025_aclts', 'enemy_9026_acltm'];
const leftHand = 'chess_mon_enemy_1104_lfkght_3';
const mainIds = ['yan', 'seaborn', 'court', 'bloodline', 'shieldline', 'simulant', 'dublinn', 'rush'].map(key => 'mon_v2_' + key);
const formerReunion = ['enemy_10124_uashld_2', 'enemy_1402_tgshd_2', 'enemy_1403_gunsho'];

test('revised add-ons preserve the exact legacy recruit list and stay outside the core draw', async () => {
  const { compileInvasionData, invasionDesign } = await overlay();
  const raw = getVersionData(regulation);
  const revised = compileInvasionData(raw);
  const gd = new GameData(revised, mode);
  const minors = Object.values(invasionDesign.bonds).filter(b => b.kind === 'minor');
  const report = invasionReportOf(revised);
  assert.deepEqual(report.filter(b => b.kind === 'main').map(b => b.bondId), mainIds);
  assert.deepEqual(report.filter(b => b.kind === 'minor').map(b => b.bondId), minors.map(b => b.id));
  assert.equal(report.filter(b => b.kind === 'sub').length, 9);
  const addons = Object.values(invasionDesign.bonds).filter(b => b.kind === 'addon');
  assert.equal(addons.length, 9);
  const clients = await Promise.all(['game', 'game_ops'].map(async (camp) => ({
    icons: await import('../' + camp + '/public/js/ui/assetUrls.js'),
    info: await import('../' + camp + '/public/js/ui/matchInfo.js'),
  })));
  for (const { info } of clients) {
    const groups = info.matchInfoModel({}, { bonds: gd.bondIds.map(id => gd.bond(id)) });
    assert.deepEqual(new Set(groups.addon.map(b => b.bondId)), new Set(addons.map(b => b.id)));
    assert.deepEqual(groups.core.map(b => b.bondId), mainIds);
    assert.deepEqual(groups.minor.map(b => b.bondId), minors.map(b => b.id));
  }
  for (const bond of minors) {
    const record = gd.bond(bond.id);
    assert.ok(record.weight > 0);
    assert.equal(record.isCore, false);
    assert.equal(record.monTier, 'minor');
    assert.deepEqual(record.thresholds, bond.thresholds);
  }
  for (const bond of addons) {
    const oldId = bond.id.replace('mon_v2_addon_', 'mon_sub_');
    const expected = Object.values(raw.chess).filter(card => card.visible && !card.isGolden && card.bonds?.includes(oldId)
      && !retired.includes(card.chessId.replace('chess_mon_', ''))).map(card => card.chessId);
    const record = gd.bond(bond.id);
    assert.equal(bond.name, raw.bonds[oldId].name);
    assert.deepEqual(new Set(record.members), new Set(expected), bond.name);
    assert.equal(record.weight, 0);
    assert.equal(record.isCore, false);
    assert.equal(record.monTier, 'sub');
    assert.equal(record.kind, 'addon');
    assert.equal(record.iconSource, oldId);
    assert.equal(record.iconId, raw.bonds[oldId].iconId);
    for (const { icons } of clients) {
      assert.match(icons.bondIconUrl({ bonds: { [oldId]: '/icon.svg' } }, bond.id),
        /\/icons\/invasion-bonds\/mon_v2_addon_.*\.png$/);
    }
  }
  for (const id of ['mon_v2_vanguard', 'mon_v2_mutual', 'mon_v2_smoke']) {
    assert.equal(gd.bond(id), null);
    assert.ok(gd.visibleChess.every(card => !gd.chess(card).bonds.includes(id)));
  }
  const disabled = new Set(gd.bondIds);
  const banned = bannedChessForBonds(gd, [...disabled], [], createRng(1));
  for (const enemy of formerReunion) {
    const id = 'chess_mon_' + enemy;
    assert.equal(gd.bondsExclude(gd.chess(id), disabled), true);
    assert.ok(banned.includes(id));
  }
});

async function overlay() {
  assert.ok(existsSync(overlayUrl), 'the versioned invasion design overlay exists');
  return import(overlayUrl);
}

test('bestiary filters by revised add-ons, displays all stages and ignores archived local labels', {
  skip: !(process.env.SP_E2E === '1' && existsSync(process.env.CHROME_PATH || '')), timeout: 30000,
}, async t => {
  const { default: puppeteer } = await import('../game_ops/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js');
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: ['--no-first-run'] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(() => {
    const id = 'enemy_1402_tgshd_2';
    localStorage.setItem('sp_bestiary_edits_invasion-v2', JSON.stringify({
      custom: ['先声', '烟幕掩进', '虫群', '王庭', '换防', '竞技骑士', '莱茵生命', '攻坚测距'],
      members: { [id]: ['互保', '猎隙', '追猎'], enemy_1329_cbshld: ['换防'], enemy_1328_cbjedi: ['换防'],
        enemy_1104_lfkght: ['换防'], enemy_1103_wdkght_2: ['竞技骑士'], enemy_1104_lfkght_3: ['竞技骑士', '遗泽'],
        enemy_1249_lysdb_2: ['莱茵生命'], enemy_1406_chghmr: ['攻坚测距'] }, minorMembers: { [id]: ['烟幕掩进'] },
    }));
  });
  await page.goto(new URL('../怪物图鉴/index.html', import.meta.url).href);
  const { redGateDesign } = await import('../bridge/red-gate-design.js');
  const invasionDesign = redGateDesign((await overlay()).invasionDesign);
  const bonds = Object.values(invasionDesign.bonds);
  const names = kind => bonds.filter(b => b.kind === kind).map(b => b.name);
  assert.deepEqual(await page.$$eval('#facList [data-fac]', rows => rows.map(r => r.dataset.fac)), ['ALL', ...names('main'), '无阵营']);
  assert.deepEqual(await page.$$eval('#smallList [data-fac]', rows => rows.map(r => r.dataset.fac)), names('minor'));
  const addonNames = names('addon');
  await page.click('#smallList [data-fac="源石虫"]');
  const slug = bonds.find(b => b.name === '源石虫');
  assert.deepEqual(await page.$$eval('#list [data-id]', rows => rows.map(r => r.dataset.id).sort()), [...slug.members].sort());
  await page.click('#list .row[data-id]');
  assert.match(await page.$eval('#detail', detail => detail.textContent), /小羁绊.*源石虫/s);
  assert.deepEqual(await page.$$eval('#minorList [data-fac]', rows => rows.map(r => r.dataset.fac)), addonNames);
  for (const old of ['先声', '互保', '烟幕掩进', '竞技骑士', '换防']) assert.equal(await page.$('[data-fac="' + old + '"]'), null);
  const card = '.row[data-id="enemy_1402_tgshd_2"]';
  await page.click('#minorList [data-fac="特异"]');
  await page.click(card);
  assert.deepEqual(await page.$$eval(card + ' .tag.minor', tags => tags.map(t => t.textContent)), ['特异']);
  assert.match(await page.$eval('#detail', detail => detail.textContent), /7 种.*25%.*主小接力/s);
  await page.click('#minorList [data-fac="致命"]');
  assert.equal(await page.$(card), null);
  assert.ok(await page.$('.row[data-id="enemy_1403_gunsho"]'));
  await page.click('#facList [data-fac="冲阵"]');
  const rushMembers = await page.$$eval('#list [data-id]', rows => rows.map(row => row.dataset.id));
  assert.ok(rushMembers.includes('enemy_1072_dlancer') && rushMembers.includes('enemy_1413_mmstck'));
  await page.click('#list [data-id="enemy_1072_dlancer"]');
  assert.match(await page.$eval('#detail', e => e.textContent), /主 羁 绊.*冲阵.*3 种/s);
  assert.match(await page.$eval('#detail [role="term"]', e => e.title), /入门顺序|同一毫秒|卡序|成长|回合/);
  await page.click('#smallList [data-fac="无人机"]');
  assert.ok(await page.$('#list [data-id="enemy_1407_hummbd"]'));
  for (const name of ['蓝卡坞', '追猎', '骑士团', '哥伦比亚', '校射', '寻路者', '盾援']) {
    await page.click(`#smallList [data-fac="${name}"]`);
    const members = bonds.find(b => b.name === name).members;
    assert.deepEqual(await page.$$eval('#list [data-id]', rows => rows.map(r => r.dataset.id).sort()), [...members].sort(), name);
  }
  await page.click('#smallList [data-fac="余火"]');
  await page.click('#list [data-id]');
  assert.match(await page.$eval('#detail', e=>e.textContent), /火种.*法术伤害/s);
  await page.click('#facList [data-fac="ALL"]');
  for (const role of ['输出','辅助','防护','控制','削弱','续航','突进']) {
    await page.click('#roleFilters [data-role="' + role + '"]');
    const members = Object.entries(invasionDesign.traits).filter(([,t])=>t.role===role).map(([id])=>id).sort();
    assert.deepEqual(await page.$$eval('#list [data-id]', rows=>rows.map(r=>r.dataset.id).sort()), members);
  }
});

test('the official enemy IDs cover the 187 revised monster traits, 40 bonds and 80 stages', async () => {
  const { compileInvasionData, compileInvasionDefenseData, invasionDesign } = await overlay();
  assert.equal(invasionDesign.version, 'invasion-v2');
  assert.match(invasionDesign.revision, /^[a-f0-9]{64}$/);
  assert.equal(Object.keys(invasionDesign.traits).length, 187);
  assert.equal(new Set(Object.values(invasionDesign.traits).map(t => t.id)).size, 187);
  assert.equal(Object.values(invasionDesign.traits).filter(t => t.growth).length, 8);
  const records = Object.values(invasionDesign.bonds);
  const mains = records.filter(b => b.kind === 'main');
  const minors = records.filter(b => b.kind === 'minor');
  assert.deepEqual(mains.map(b => b.id), mainIds);
  assert.ok(mains.every(b => b.stages.length === (b.id === 'mon_v2_rush' ? 2 : 3)));
  assert.equal(minors.length, 23);
  assert.ok(minors.every(b => b.stages.length === 1 || b.stages.length === 2));
  assert.equal(records.filter(b => b.kind === 'addon').length, 9);
  assert.equal(records.filter(b => b.thresholds.length > 1).length, 29);
  assert.equal(records.flatMap(b => b.stages).length, 80);
  assert.deepEqual(invasionDesign.bonds.mon_v2_shieldline.thresholds, [3, 6, 9]);
  for (const b of records) {
    assert.deepEqual(b.stages.map(stage => stage.threshold), b.thresholds);
    assert.equal(new Set(b.members).size, b.members.length, b.name);
    assert.ok(b.thresholds.every((n, i) => Number.isInteger(n) && n > (b.thresholds[i - 1] ?? 0) && n <= b.members.length));
    assert.ok(b.stages.every(stage => stage.name.length && stage.desc.length));
  }

  const alliance = allianceData(regulation);
  assert.equal(compileInvasionData(alliance), alliance);
  for (const version of VERSIONS) {
    const raw = getVersionData(version.id);
    const next = compileInvasionData(raw);
    assert.equal(compileInvasionData(next), next, version.id);
    const defense = compileInvasionDefenseData(allianceData(version.id));
    for (const key of Object.keys(invasionDesign.traits)) {
      assert.ok(next.enemies[key], version.id + ' ' + key);
      assert.ok(defense.enemies[key], version.id + ' ' + key);
    }
    for (const [key, source] of Object.entries(raw.enemies)) assert.equal(next.enemies[key], source);
    assert.equal(next.config.invasionRulesVersion, 'invasion-v2');
    assert.equal(next.invasionDesign, invasionDesign);
    const gd = new GameData(next, mode);
    assert.equal(gd.visibleChess.length, 187, version.id);
    assert.equal(gd.bondIds.length, 40, version.id);
    assert.deepEqual(new Set(gd.chess(leftHand).bonds), new Set(['mon_v2_relief', 'mon_v2_rebirth', 'mon_v2_addon_reborn']));
    for (const id of gd.visibleChess) {
      const form = gd.chess(id), base = id.replace('chess_mon_', '');
      const trait = invasionDesign.traits[base];
      assert.equal(trait.tier, form.tier, id);
      assert.ok(gd.chess('chess_mon_' + trait.partner), id);
      assert.equal(form.invasionTrait, trait.id, id);
      assert.equal(gd.chess(form.goldenId).invasionTrait, trait.id, id);
      assert.deepEqual(gd.chess(form.goldenId).bonds, form.bonds, id);
      assert.deepEqual(form.trait, raw.chess[id].trait, id);
      assert.deepEqual(form.bonds, Object.keys(invasionDesign.bonds).filter(b => invasionDesign.bonds[b].members.includes(base)), id);
    }
    for (const key of retired) {
      assert.ok(raw.chess['chess_mon_' + key], key);
      assert.ok(gd.enemy(key), key);
      assert.ok(defense.enemies[key], key);
      assert.equal(gd.chess('chess_mon_' + key), null, key);
      assert.equal(gd.chess('chess_mon_' + key + '_b'), null, key);
    }
  }
});

test('整合运动 omits the three former members while their cards and traits stay available', async () => {
  const { compileInvasionData } = await overlay();
  const gd = new GameData(compileInvasionData(getVersionData(regulation)), mode);
  const bondId = 'mon_v2_shieldline';
  const groups = gd.bondIds.filter(id => gd.bond(id).isCore);
  const disabled = bannedChessForBonds(gd, groups, [], createRng(1));
  const pool = new SharedPool(gd, { banned: disabled });
  for (const id of formerReunion) {
    const chessId = 'chess_mon_' + id;
    const card = gd.chess(chessId);
    const minor = id === 'enemy_10124_uashld_2' ? 'mon_v2_escort' : 'mon_v2_pursuit';
    assert.deepEqual(card.bonds, [minor, id === 'enemy_1403_gunsho' ? 'mon_v2_addon_critic' : 'mon_v2_addon_special'], id);
    assert.deepEqual(gd.chess(card.goldenId).bonds, card.bonds, id);
    assert.ok(card.invasionTraitView.name, id);
    assert.ok(pool.has(chessId), id);
    assert.ok(!gd.bond(bondId).members.includes(chessId), id);
  }
  assert.equal(gd.bond(bondId).name, '整合运动');
  assert.equal(gd.bond(bondId).members.length, 14);
});

test('solo choices and multiplayer seeds retain five mains, a round-one shop and reachable main thresholds', async t => {
  const { compileInvasionData } = await overlay();
  const raw = compileInvasionData(getVersionData(regulation));
  const map = buildDeployMap(raw.stages.act3autochess_m01);
  const deployable = [...map.values()];
  const groundTiles = deployable.filter(c => c === 'melee').length;
  const highTiles = deployable.filter(c => c === 'ranged').length;
  const all = new Set(), minorsReached = new Set(), addonsReached = new Map();
  let candidatePools = 0;
  for (const modeId of [mode, 'mode_single_6']) {
    const gd = new GameData(raw, modeId);
    const ultimateLevel = gd.maxShopLevel;
    for (let seed = 1; seed <= 250; seed++) {
      const draw = drawDisabledBonds(gd, createRng(seed));
      if (modeId === 'mode_single_6') {
        assert.deepEqual(draw.choice?.groups.map(group => group.length), [3, 3]);
        assert.equal(new Set(draw.choice.groups.flat()).size, 6);
        assert.ok(draw.choice.groups.flat().every(id => gd.bond(id).isCore));
      }
      assert.equal(draw.drawn.filter(id => gd.bond(id).monTier === 'minor').length, 11);
      for (const choice of draw.choice ? [0, 1] : [null]) {
        candidatePools++;
        const drawn = [...draw.drawn, ...(choice === null ? [] : draw.choice.groups[1 - choice])];
        const banned = choice === null
          ? draw.banned
          : bannedChessForBonds(gd, drawn, draw.staticOff, createRng(seed * 10 + choice));
        const disabled = new Set([...drawn, ...draw.staticOff]);
        const pool = new SharedPool(gd, { banned });
        const entries = [...pool.entries.keys()];
        const open = entries.filter(id => gd.shopCanRollChess(id, 1, 1));
        assert.ok(open.length > 0, `${modeId} seed ${seed} choice ${choice}: empty opening shop`);
        assert.equal(gd.bondIds.filter(id => gd.bond(id).isCore && !disabled.has(id)).length, 5);
        for (const id of gd.visibleChess) {
          const record = gd.chess(id);
          const poolBonds = record.bonds.filter(b => gd.bond(b).monTier !== 'sub');
          const excluded = gd.bondsExclude(record, disabled);
          if (excluded) assert.ok(!pool.has(id), id);
          if (!poolBonds.some(b => gd.bond(b).isCore)) assert.equal(pool.has(id), !excluded, id);
        }

        for (const id of gd.bondIds.filter(id => !disabled.has(id))) {
          const bond = gd.bond(id);
          const members = entries.filter(chessId => gd.chess(chessId).bonds.includes(id) && gd.shopCanRollChess(chessId, ultimateLevel, 5));
          const positions = members.map(chessId => positionClass(gd.chess(chessId)));
          const legalCount = Math.min(deployable.length, positions.length
            - Math.max(0, positions.filter(pos => pos === 'melee').length - groundTiles)
            - Math.max(0, positions.filter(pos => pos === 'high').length - highTiles));
          if (bond.isCore) {
            assert.ok(members.length <= 10);
            assert.ok(legalCount >= bond.thresholds.at(-1), `${bond.name} seed ${seed} choice ${choice}: cap ${legalCount}`);
            all.add(id);
          } else if (bond.monTier === 'minor') {
            assert.ok(legalCount >= bond.thresholds.at(-1), bond.name);
            minorsReached.add(id);
          } else {
            const reached = addonsReached.get(id) ?? Array(bond.thresholds.length).fill(0);
            bond.thresholds.forEach((threshold, i) => { if (legalCount >= threshold) reached[i]++; });
            addonsReached.set(id, reached);
          }
        }
      }
    }
  }
  assert.equal(all.size, 8, 'the seed sample visits all mains');
  assert.equal(minorsReached.size, 23);
  for (const [id, reached] of addonsReached) {
    assert.ok(reached.every(count => count > 0), id);
    t.diagnostic(`${raw.bonds[id].name} legal pools by threshold (${candidatePools} total): ${reached.join(', ')}`);
  }
  assert.equal(addonsReached.size, 9);
});

test('the capped active pool also excludes named grants for v2 rooms', async () => {
  const { compileInvasionData } = await overlay();
  const gd = new GameData(compileInvasionData(getVersionData(regulation)), mode);
  const drawn = gd.bondIds.filter(id => gd.bond(id).isCore && id !== 'mon_v2_shieldline');
  const banned = bannedChessForBonds(gd, drawn, [], createRng(1));
  const pool = new SharedPool(gd, { banned });
  const record = gd.chess(banned.find(id => gd.chess(id).bonds.includes('mon_v2_shieldline')));
  assert.ok(record, 'the oversized main has members excluded by the ten-monster cap');
  const match = { gd, pool, disabledBonds: drawn, staticInactiveBonds: [] };
  assert.equal(MatchInfra.prototype.chessExcluded.call(match, record), true);
  assert.equal(MatchInfra.prototype.chessExcluded.call(match, gd.chess([...pool.entries.keys()][0])), false);
});


test('both actual regulation solo choices leave five mains and roll the opening shop', async () => {
  const { compileInvasionData } = await overlay();
  const { matchInfoModel } = await import('../game/public/js/ui/matchInfo.js');
  for (const idx of [0, 1]) {
    const data = compileInvasionData(getVersionData(regulation));
    const h = makeMatch({ mode: 'solo', modeId: 'mode_single_6', data, seed: 18 });
    try {
      h.start();
      const m = h.m;
      assert.deepEqual(m.bondChoice?.groups.map(group => group.length), [3, 3]);
      const shared = mainIds.filter(id => !m.bondChoice.groups.flat().includes(id));
      assert.equal(shared.length, 2);
      const bonds = m.gd.bondIds.map(id => m.gd.bond(id));
      const before = matchInfoModel(m.publicView(), { bonds });
      assert.equal(before.core.length, 8);
      assert.equal(before.minor.length, 23);
      assert.equal(m.pickBondGroup(m.order[0], idx, m.setupRevision).ok, true);
      const pub = m.publicView();
      const after = matchInfoModel(pub, { bonds });
      assert.equal(after.core.length, 8);
      assert.equal(after.minor.length, 23);
      assert.equal(pub.inactiveBonds.length, 14);
      assert.deepEqual(after.core.filter(b => after.stateOf(b.bondId) === 'off').map(b => b.bondId).sort(), m.bondChoice.groups[1 - idx].slice().sort());
      assert.equal(after.minor.filter(b => after.stateOf(b.bondId) === 'off').length, 11);
      assert.deepEqual(mainIds.filter(id => !m.disabledBonds.includes(id)).sort(), [...shared, ...m.bondChoice.groups[idx]].sort());
      assert.ok([...m.pool.entries.keys()].some(id => m.gd.shopCanRollChess(id, 1, 1)));
    } finally { h.m.dispose(); }
  }
});
