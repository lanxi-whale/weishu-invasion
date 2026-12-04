import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileInvasionData, invasionDesign } from '../bridge/invasion-design.js';
import { getVersionData } from '../game/server/data.js';
import { getVersionData as allianceData } from '../game_ops/server/data.js';
import { GameData } from '../game/server/match/gamedata.js';
import { GameData as AllianceGameData } from '../game_ops/server/match/gamedata.js';
import { computeBonds } from '../game/server/match/bondsMeta.js';
import { sizeMonsterLineup } from '../game/server/match/monsterUnits.js';
import { MatchCombat } from '../game/server/match/match/combat.js';
import { applyOpsWave } from '../game_ops/server/match/waves.js';

const version = 'act3autochess@V3_1', mode = 'mode_multi_normal';
const gd = new GameData(compileInvasionData(getVersionData(version)), mode);
const alliance = new AllianceGameData(allianceData(version), mode);
const rush = invasionDesign.bonds.mon_v2_rush;
const boar = 'enemy_1309_mhboar_2';

const formation = (members, seat = 'p_a') => members.map((key, i) =>
  ({ uid: i + 1, chessId: 'chess_mon_' + key, sourcePlayerId: seat, r: 16, c: 7 + i }));

test('both charge recruits contribute to 冲阵 and 远眺 contributes to 空中校射', () => {
  assert.equal(rush.kind, 'main');
  assert.deepEqual(rush.thresholds, [3, 5]);
  for (const [id, species] of [
    [rush.id, ['enemy_1072_dlancer', 'enemy_1413_mmstck', 'enemy_10146_nscola']],
    ['mon_v2_airstrike', ['enemy_1407_hummbd', 'enemy_1041_lazerd', 'enemy_1005_yokai']],
  ]) {
    const line = formation(species);
    line[0].chessId = gd.chess(line[0].chessId).goldenId;
    const board = new Map(line.map(p => [p.uid, { kind: 'chess', id: p.chessId }]));
    assert.equal(computeBonds(gd, { board, hand: [] })[id].tier, 1, id);
    assert.ok(sizeMonsterLineup(line, gd).every(p => p.invasionBonds.tiers[id] === 1), id);
  }
});

test('every revised threshold defines the same active tier in prep and on the locked wave', () => {
  for (const bond of Object.values(invasionDesign.bonds)) {
    const id = bond.id;
    for (const threshold of bond.thresholds) for (const count of [threshold - 1, threshold, Math.min(threshold + 1, bond.members.length)]) {
      const line = formation(bond.members.slice(0, count));
      const copy = { ...line[0], uid: 91, chessId: gd.chess(line[0].chessId).goldenId };
      const otherSeat = formation(bond.members.slice(0, 1), 'p_b');
      const deployed = [...line, copy];
      const board = new Map(deployed.map(p => [p.uid, { kind: 'chess', id: p.chessId }]));
      const expected = bond.thresholds.filter(n => n <= count).length;
      assert.equal(computeBonds(gd, { board, hand: [], layers: { [id]: 37 } })[id].tier, expected, id);
      const result = sizeMonsterLineup([...deployed, ...otherSeat], gd);
      for (const p of result.slice(0, -1)) assert.equal(p.invasionBonds.tiers[id] ?? 0, expected, id);
      assert.equal(result.at(-1).invasionBonds.tiers[id] ?? 0, 0, id);
      assert.equal(result[0].invasionBonds.version, invasionDesign.version);
      assert.equal(result[0].invasionBonds.revision, invasionDesign.revision);
      assert.equal(result[0].invasionBonds.species, bond.members[0]);
    }
  }
});

test('the 整合运动 wave counts only its current members and sends removed monsters’ individual traits', () => {
  const id = 'mon_v2_shieldline';
  const line = formation(['enemy_1009_lurker', 'enemy_1019_jshoot',
    'enemy_10124_uashld_2', 'enemy_1402_tgshd_2', 'enemy_1403_gunsho']);
  line[4].chessId = gd.chess(line[4].chessId).goldenId;
  const board = new Map(line.map(p => [p.uid, { kind: 'chess', id: p.chessId }]));
  assert.equal(computeBonds(gd, { board, hand: [] })[id].count, 2);
  const wave = sizeMonsterLineup(line, gd);
  assert.ok(wave.every(p => !(id in p.invasionBonds.tiers)));
  for (const entry of wave.slice(2)) {
    const addon = entry.invasionBonds.species === 'enemy_1403_gunsho' ? 'mon_v2_addon_critic' : 'mon_v2_addon_special';
    assert.deepEqual(entry.invasionBonds.members, [addon]);
    assert.ok(entry.invasionBonds.trait.id);
  }
});

test('the real wave carries one base trait and source UID for a normal or advanced boar', () => {
  for (const advanced of [false, true]) {
    const ids = [boar, ...rush.members.filter(id => id !== boar).slice(0, 4)];
    const line = formation(ids);
    if (advanced) line[0].chessId = gd.chess(line[0].chessId).goldenId;
    line[0].growthPoints = 3;
    const m = Object.assign(Object.create(MatchCombat.prototype), { gd, round: 8, players: new Map(), disabledBonds: [] });
    const payload = m._monsterWavePayload(line);
    const wave = applyOpsWave({ routes: [] }, JSON.parse(JSON.stringify(payload)), alliance);
    const { invasionBonds: meta } = wave.spawns.find(s => s.invasionBonds.sourceUid === 1);
    assert.equal(meta.version, invasionDesign.version);
    assert.equal(meta.species, boar);
    assert.equal(meta.star, advanced ? 2 : 1);
    assert.equal(meta.growthPoints, 3);
    assert.equal(meta.tiers[rush.id], 2);
    assert.equal(meta.values[rush.id].healPct, 12);
    assert.deepEqual(meta.trait.growth.thresholds, [1, 3]);
  }
});


test('two Titus copies count once in both minor bonds and a disabled minor is excluded from prep and the wave', () => {
  const titus = 'enemy_1104_lfkght_3';
  const relief = invasionDesign.bonds.mon_v2_relief, rebirth = invasionDesign.bonds.mon_v2_rebirth;
  const [mirror] = relief.members.filter(key => key !== titus && key.includes('flkght'));
  const partner = mirror ?? relief.members.find(key => key !== titus);
  const members = [titus, partner, 'enemy_1360_dfello', 'enemy_1172_dugago'];
  const line = formation(members);
  line.push({ ...line[0], uid: 29, chessId: gd.chess(line[0].chessId).goldenId });
  function verify(entries, disabledBonds, expected) {
    const m = { disabledBonds };
    const board = new Map(entries.map(p => [p.uid, { kind: 'chess', id: p.chessId }]));
    const prep = computeBonds(gd, { m, board, hand: [] });
    const result = sizeMonsterLineup(entries.map(p => ({ ...p, disabledPoolBonds: disabledBonds })), gd);
    for (const [id, count, tier] of expected) {
      assert.equal(prep[id]?.count ?? 0, count, id);
      assert.equal(prep[id]?.tier ?? 0, tier, id);
      assert.equal(result.find(p => p.uid === 1)?.invasionBonds.tiers[id] ?? 0, tier, id);
    }
  }
  verify(line, [], [[relief.id, 2, 1], [rebirth.id, 3, 1]]);
  verify(line, [relief.id], [[relief.id, 0, 0], [rebirth.id, 3, 1]]);
  verify(line.filter(p => p.uid !== 1 && p.uid !== 29), [], [[relief.id, 1, 0], [rebirth.id, 2, 0]]);
});
