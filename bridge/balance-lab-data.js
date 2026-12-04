import { existsSync, readFileSync } from 'node:fs';
import { getVersionData as invasionData } from '../game/server/data.js';
import { GameData as InvasionGameData } from '../game/server/match/gamedata.js';
import { getVersionData as allianceData } from '../game_ops/server/data.js';
import { GameData as AllianceGameData } from '../game_ops/server/match/gamedata.js';
import { buildDeployMap, positionClass } from '../game_ops/server/match/board.js';
import { buildDeployMap as invasionDeployMap } from '../game/server/match/board.js';
import { GEO as invasionGeo } from '../game/shared/constants.js';
import { DataSource, normalizeEnemy } from '../game_ops/server/sim/simdata.js';
import { KITTED_CHARS } from '../game_ops/server/sim/content/kits/index.js';
import { diyPool, diyRecord, diySlot, diySlotIds } from '../game_ops/shared/diy.js';
import { attackRangeGrid, loadoutRecord, resolveRecordLoadout } from '../game_ops/shared/loadoutRecord.js';
import { loadoutOptions } from '../game_ops/shared/protocol.js';
import { Grid } from '../game_ops/server/sim/grid.js';
import { GEO } from '../game_ops/shared/constants.js';
import { OFFICIAL_SLOT_POLICY } from '../game_ops/shared/plugins/rules.js';
import { LOBBY_DEFAULT_VERSION } from '../game_ops/shared/versions.js';
import { chessAvatarUrl, enemyIconUrl, tokenAvatarUrl } from '../game_ops/public/js/ui/assetUrls.js';
import { defaultPick } from '../game_ops/public/js/ui/diyModel.js';
import { enemyKeyOfChess } from './monster-identity.js';
import { compileInvasionData } from './invasion-design.js';

export const MODE = 'mode_multi_normal';
export const VERSION = LOBBY_DEFAULT_VERSION;
const terrainNames = {
  tile_forbidden: '场外', tile_road: '道路', tile_floor: '地板', tile_wall: '高台',
  tile_start: '入口', tile_end: '目标点', tile_telin: '传送入口', tile_telout: '传送出口',
  tile_speedup: '加速地块', tile_infection: '源石地块', tile_deepsea: '深水区',
  tile_duel_grassland: '草地', tile_mire: '泥沼', tile_smog: '烟雾地块',
};
const catalogs = new Map();

function field(stage, ds, rect = GEO.NORMAL_RECT, deployMap = buildDeployMap(stage)) {
  const normalized = ds.getStage(stage.id);
  const grid = new Grid(normalized, rect);
  const devices = new Map(normalized.devices.filter(d => d.raw.active ?? !d.hidden).map(d => [`${d.row},${d.col}`, d]));
  const tiles = [];
  for (let row = rect.r0; row <= rect.r1; row++) {
    for (let col = rect.c0; col <= rect.c1; col++) {
      const key = `${row},${col}`, tile = grid.tile(row, col), device = devices.get(key);
      tiles.push({
        row, col, terrainKey: tile.key, terrain: terrainNames[tile.key] ?? (tile.height === 'HIGH' ? '高台' : '地面'),
        height: tile.height, special: tile.special ?? null, device: device?.name ?? null,
        deploy: device?.role === 'turret' ? null : deployMap.get(key) ?? null,
        ground: grid.walkable(row, col) && !['crate', 'mound', 'platform', 'turret'].includes(device?.role),
        air: grid.flyPassable(row, col) && tile.key !== 'tile_forbidden',
      });
    }
  }
  return { id: stage.id, name: stage.name, rect: { ...rect }, tiles };
}

function rosterCard(gd, manifest, rec, advanced, monster) {
  const enemyKey = monster && enemyKeyOfChess(rec.chessId, gd);
  const getPortrait = r => monster ? enemyIconUrl(manifest, enemyKeyOfChess(r.chessId, gd)) : chessAvatarUrl(manifest, r);
  const getRange = r => {
    if (!monster) return { grid: attackRangeGrid(r) || [] };
    const id = enemyKeyOfChess(r.chessId, gd);
    const def = normalizeEnemy(id, gd.enemy(id) || {});
    if (def.dmgType === 'none') return { mode: 'none' };
    return def.applyWay === 'MELEE' ? { mode: 'blocker' } : { mode: 'radius', radius: def.rangeRadius };
  };
  const loadout = !monster && loadoutOptions(rec, advanced);
  const skillsFor = form => (rec.diyProto ? [loadout.defaultSkill] : loadout.skills).map(index => {
    const selected = loadoutRecord(form, resolveRecordLoadout(form, { skillIndex: index }));
    return { index, name: selected.skill.name, description: selected.skill.descRaw || selected.skill.desc || '',
      isDefault: index === loadout.defaultSkill, range: getRange(selected) };
  });
  return {
    id: rec.chessId, name: rec.name, tier: rec.tier, advancedId: advanced?.chessId ?? null,
    modelId: monster ? enemyKey : rec.chessId, advancedModelId: advanced && (monster ? enemyKeyOfChess(advanced.chessId, gd) : advanced.chessId),
    placement: positionClass(rec), flying: monster && gd.enemy(enemyKey)?.stats?.motion === 'FLY',
    bonds: (rec.bonds ?? []).map(b => gd.bond(b)?.name ?? b),
    ...(!monster && { charId: rec.charId, skills: skillsFor(rec), advancedSkills: advanced ? skillsFor(advanced) : [] }),
    ...(monster && { nativeAbility: rec.trait?.descRaw || rec.trait?.desc || gd.enemy(enemyKey)?.descRaw || gd.enemy(enemyKey)?.desc || '',
      advancedNativeAbility: advanced?.trait?.descRaw || advanced?.trait?.desc || gd.enemy(enemyKeyOfChess(advanced?.chessId, gd))?.desc || '',
      ...(rec.invasionTraitView && { trait: rec.invasionTraitView }),
    }),
    avatar: rec.assets?.avatar ?? rec.charId ?? enemyKey, portraitUrl: getPortrait(rec),
    advancedPortraitUrl: advanced ? getPortrait(advanced) : null,
    range: getRange(rec), advancedRange: advanced ? getRange(advanced) : null,
  };
}

function roster(gd, manifest, monster) {
  return gd.visibleChess.filter(id => id.startsWith('chess_mon_') === monster).map(id => {
    const rec = gd.chess(id);
    return rosterCard(gd, manifest, rec, gd.chess(rec.goldenId), monster);
  });
}

function selfSelectRoster(gd, manifest) {
  const data = gd.raw, cards = [], records = new Map();
  const tiers = new Set();
  for (const slotId of diySlotIds(data)) {
    const { tier } = diySlot(slotId, data);
    if (tiers.has(tier)) continue;
    tiers.add(tier);
    for (const charId of diyPool(tier, { data, kitted: KITTED_CHARS })) {
      if (records.has(charId)) continue;
      // Use the picker’s first eligible slot and its default skill/module for each distinct operator.
      const pick = defaultPick(charId, slotId, data);
      const normal = diyRecord(slotId, pick, { data }), elite = diyRecord(slotId, pick, { data, elite: true });
      const advancedId = charId + '_b';
      // Count bond members by operator. The original chessId on each record remains the native battle slot.
      records.set(charId, { ...normal, baseId: charId });
      records.set(advancedId, { ...elite, baseId: charId });
      cards.push({ ...rosterCard(gd, manifest, normal, elite, false), id: charId, advancedId, tier: null,
        modelId: normal.assets.spine, advancedModelId: elite.assets.spine });
    }
  }
  return { cards, records };
}

export function labData({ revised = false } = {}) {
  if (catalogs.has(revised)) return catalogs.get(revised);
  const alliance = allianceData(VERSION);
  const invasion = revised ? compileInvasionData(invasionData(VERSION)) : invasionData(VERSION);
  const manifestFile = new URL('../game_ops/data/assets.json', import.meta.url);
  const manifest = existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, 'utf8')) : {};
  const op = new AllianceGameData(alliance, MODE), inv = new InvasionGameData(invasion, MODE);
  const ds = new DataSource(alliance, null);
  const maps = Object.values(alliance.stages).filter(s => s.active && s.modes?.includes(MODE)).map(s => field(s, ds));
  const stage = invasion.stages.act3autochess_m01;
  const monsterMap = { ...field(stage, new DataSource(invasion, null), invasionGeo.NORMAL_RECT, invasionDeployMap(stage)),
    id: 'invasion-pen', camp: 'monster', stageId: stage.id, name: '怪物备战区', stage };
  const selfSelect = selfSelectRoster(op, manifest);
  const operators = [...roster(op, manifest, false), ...selfSelect.cards], monsters = roster(inv, manifest, true);
  const equipment = Object.values(alliance.items).flatMap(item => {
    if (item.itemType !== 'EQUIP') return [];
    // Normal Doctor's Projection stays on a normal carrier for this fight, until the next round starts.
    const normalCarrierOnly = item.buffs?.some(buff => buff.key === 'equip_round_start_upgrade_char');
    if (item.kind?.startsWith('consume_on_equip') && !normalCarrierOnly) return [];
    return [{ id: item.id, name: item.name, advanced: item.isGolden, normalCarrierOnly }];
  });
  const indexed = (entries) => new Map(entries.map(r => [r.id, r]));
  const catalog = { alliance, invasion, manifest, maps, monsterMap, operators, monsters, equipment,
    equipPerChess: OFFICIAL_SLOT_POLICY.slotCap(op.equipPerChess), equipmentIds: indexed(equipment), fields: indexed(maps),
    operatorIds: indexed(operators), monsterIds: indexed(monsters), diyRecords: selfSelect.records };
  catalogs.set(revised, catalog);
  return catalog;
}

export function runtimePortrait(unit, manifest) {
  if (unit.side === 'enemy') return enemyIconUrl(manifest, unit.def?.avatar ?? unit.defId);
  if (unit.kind === 'token') return tokenAvatarUrl(manifest, unit.defId);
  return chessAvatarUrl(manifest, unit.def?.raw);
}
