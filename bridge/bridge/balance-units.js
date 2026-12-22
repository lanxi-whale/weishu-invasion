import { existsSync, readFileSync } from 'node:fs';
import { LOBBY_DEFAULT_VERSION, VERSIONS } from '../game_ops/shared/versions.js';
import { readBalanceOverrides } from './balance-store.js';
import { enemyKeyOfChess } from './monster-identity.js';
import { normalizeEnemy } from '../game/server/sim/simdata.js';

const commonFields = [
  { key: 'maxHp', label: '生命上限', min: 1, step: 1 },
  { key: 'atk', label: '攻击力', min: 0, step: 1 },
  { key: 'def', label: '防御力', min: 0, step: 1 },
  { key: 'res', label: '法术抗性', min: 0, max: 100, step: 0.1 },
  { key: 'aspd', label: '攻击速度', min: 20, max: 600, step: 0.1 },
  { key: 'bat', label: '基础攻击间隔', min: 0.05, step: 0.01, unit: '秒' },
  { key: 'hpRecoveryPerSec', label: '每秒生命回复', min: 0, step: 0.1 },
];
// These fields belong to the actual enemy (including a native elite), not its preparation chess body.
const enemyFields = [
  { key: 'rangeRadius', label: '攻击半径', min: 0, step: 0.01, unit: '格' },
  { key: 'massLevel', label: '重量等级', min: 0, step: 1 },
  { key: 'blockCnt', label: '所需阻挡数', min: 1, step: 1 },
  { key: 'tauntLevel', label: '嘲讽等级', step: 1 },
  { key: 'epResistance', label: '损伤抵抗', min: 0, max: 100, step: 0.1, unit: '%' },
  { key: 'epDamageResistance', label: '元素抗性', min: 0, max: 100, step: 0.1, unit: '%' },
];
const monsterChessFields = [...commonFields, { key: 'moveSpeed', label: '移动速度', min: 0, step: 0.01 }];
const fields = {
  monsters: [...monsterChessFields, ...enemyFields],
  operators: [...commonFields,
    { key: 'blockCnt', label: '阻挡数', min: 0, step: 1 },
    { key: 'cost', label: '部署费用', min: 0, step: 1 },
    { key: 'respawnTime', label: '再部署时间', min: 0, step: 0.1, unit: '秒' },
    { key: 'spRecovery', label: '每秒技力回复', min: 0, step: 0.01 },
    { key: 'tauntLevel', label: '嘲讽等级', step: 1 },
    { key: 'massLevel', label: '重量等级', min: 0, step: 1 }],
};
const baseStats = record => record.statsBase ?? record.stats;
// The simulation treats a zero native ASPD as the default 100.
const statValue = (stats, key) => key === 'aspd' && stats[key] === 0 ? 100 : stats[key];
const monsterId = id => id?.startsWith('chess_mon_');

function nativeEnemyStats(record, chess, enemies) {
  const id = enemyKeyOfChess(record.chessId, { chess: key => chess[key], enemy: key => enemies?.[key] });
  const enemy = enemies?.[id];
  if (!enemy) return {};
  const normalized = normalizeEnemy(id, enemy);
  return Object.fromEntries(enemyFields.map(({ key }) => [key, normalized[key]]));
}

function* unitBases(chess, backups, enemies) {
  const presets = new Set();
  for (const record of Object.values(chess ?? {})) {
    if (record.isGolden || record.isDiy || !record.stats) continue;
    const monster = monsterId(record.chessId);
    const id = monster ? record.chessId : record.charId;
    if (!id || presets.has(id)) continue;
    presets.add(id);
    yield { id, record, name: record.name, group: `${record.tier}阶 · ${record.subProfessionName || (monster ? '怪物' : '干员')}`,
      section: monster ? 'monsters' : 'operators', stats: baseStats(record),
      ...(monster ? { enemyStats: nativeEnemyStats(record, chess, enemies) } : {}) };
  }
  // A custom pick or a stand-in has multiple bodies. Use the earliest available training form as its base.
  for (const [id, unit] of Object.entries(backups?.units ?? {})) {
    if (presets.has(id)) continue;
    const [first] = Object.values(unit.forms ?? {}).sort((a, b) =>
      a.status.phase - b.status.phase || a.status.level - b.status.level || a.status.equipLevel - b.status.equipLevel);
    if (first?.stats) yield { id, record: unit, name: unit.name, group: unit.standsIn?.length ? '补位干员' : '自选干员', section: 'operators', stats: first.stats };
  }
}

const professionNames = { PIONEER: '先锋', WARRIOR: '近卫', TANK: '重装', SNIPER: '狙击', CASTER: '术师', MEDIC: '医疗', SUPPORT: '辅助', SPECIAL: '特种' };
function unitDetails(record, section, assets) {
  const monster = section === 'monsters';
  const avatar = record.assets?.avatar;
  const portrait = monster ? assets.enemies?.[avatar]?.icon : assets.chars?.[record.charId]?.avatar;
  return {
    slots: [],
    role: monster ? record.subProfessionName : professionNames[record.profession] || record.subProfessionName,
    portrait: portrait || (avatar ? (monster ? '/assets/enemy/icon/' : '/assets/char/avatar/') + encodeURIComponent(avatar) + '.png' : ''),
  };
}

// The same character can occupy a different shop slot in another season or stand in for several slots.
function addCatalogSlot(entry, slot, bonds, season) {
  if (!entry || !Number.isInteger(slot?.tier)) return;
  const names = (slot.bonds || []).map(id => bonds[id]?.name).filter(Boolean);
  const group = slot.tier + '阶 · ' + (slot.subProfessionName || entry.role);
  if (entry.slots.some(s => s.group === group && s.bonds.length === names.length && names.every(name => s.bonds.includes(name)))) return;
  entry.slots.push({ tier: slot.tier, bonds: names, group, season });
}

let catalog;
export function unitBalanceCatalog() {
  if (catalog) return catalog;
  const entries = { operators: new Map(), monsters: new Map() };
  const versions = [VERSIONS.find(v => v.id === LOBBY_DEFAULT_VERSION), ...VERSIONS.filter(v => v.id !== LOBBY_DEFAULT_VERSION)];
  const assets = JSON.parse(readFileSync(new URL('../game_ops/data/assets.json', import.meta.url), 'utf8'));
  for (const version of versions) {
    for (const [camp, wanted] of [['game_ops', 'operators'], ['game', 'monsters']]) {
      const directory = new URL(`../${camp}/data/${version.dir}`, import.meta.url);
      const chessFile = new URL('chess.json', directory);
      if (!existsSync(chessFile)) continue;
      const chess = JSON.parse(readFileSync(chessFile, 'utf8'));
      const backups = wanted === 'operators' ? JSON.parse(readFileSync(new URL('backups.json', directory), 'utf8')) : null;
      const enemies = wanted === 'monsters' ? JSON.parse(readFileSync(new URL('enemies.json', directory), 'utf8')) : null;
      const bonds = JSON.parse(readFileSync(new URL('bonds.json', directory), 'utf8'));
      for (const { id, record, name, group, section, stats, enemyStats } of unitBases(chess, backups, enemies)) {
        if (section !== wanted || entries[section].has(id)) continue;
        const source = enemyStats ? { ...stats, ...enemyStats } : stats;
        entries[section].set(id, { id, name, group, ...unitDetails(record, section, assets), fields: fields[section].filter(f => Number.isFinite(source[f.key]))
          .map(f => ({ ...f, value: statValue(source, f.key) })) });
      }
      for (const slot of Object.values(chess)) {
        if (slot.isGolden || slot.isDiy) continue;
        const id = wanted === 'monsters' ? slot.chessId : slot.charId;
        addCatalogSlot(entries[wanted].get(id), slot, bonds, version.label);
      }
      for (const [id, unit] of Object.entries(backups?.units || {})) {
        for (const slotId of unit.standsIn || []) addCatalogSlot(entries[wanted].get(id), chess[slotId], bonds, version.label);
      }
    }
  }
  catalog = { operators: [...entries.operators.values()], monsters: [...entries.monsters.values()] };
  for (const entry of [...catalog.operators, ...catalog.monsters]) {
    entry.tiers = [...new Set(entry.slots.map(slot => slot.tier))].sort((a, b) => a - b);
    entry.bonds = [...new Set(entry.slots.flatMap(slot => slot.bonds))];
  }
  return catalog;
}

export function balanceForMatch(match) {
  const locked = match._lockedBalance;
  return locked && locked.round === match.round ? locked.settings : readBalanceOverrides();
}

export function lockBattleBalance(match) {
  const settings = balanceForMatch(match);
  match._lockedBalance = { round: match.round, settings };
  return settings;
}

// Compute only edited stat deltas against this version's own normal and elite bodies. Module additions and
// lower-potential deductions stay flat. A stat with a zero base retains the native form's absolute difference.
const adjustedForm = (base, native, value) => base === 0 ? native + value : native === base ? value : native * (value / base);

function statDeltas(record, reference, changes, schema) {
  const stats = baseStats(record);
  const out = {};
  for (const { key } of schema) {
    const value = changes[key];
    const base = statValue(reference, key);
    const native = statValue(stats, key);
    if (!Number.isFinite(value) || !Number.isFinite(base) || !Number.isFinite(native) || value === base) continue;
    const adjusted = adjustedForm(base, native, value);
    // raw stat 0 on a native ASPD record is normalized to 100, but the patch is applied to the original raw leaf.
    out[key] = adjusted - stats[key];
  }
  return Object.keys(out).length ? out : null;
}

export function unitBalanceForMatch(match, settings = balanceForMatch(match)) {
  // The alliance bond overlay may replace gd.raw while leaving the underlying unit tables unchanged.
  const { chess, backups, enemies } = match.gd.raw;
  const previous = match._unitBalance;
  if (previous && previous.revision === settings.revision && previous.chess === chess && previous.backups === backups && previous.enemies === enemies) return previous.value;
  const { operators, monsters } = settings.overrides;
  let value = null;
  if (Object.keys(operators).length || Object.keys(monsters).length) {
    const references = new Map([...unitBases(chess, backups, enemies)].map(entry => [entry.id, entry]));
    const records = {}, forms = {}, enemyForms = {};
    for (const record of Object.values(chess ?? {})) {
      const id = monsterId(record.chessId) ? record.baseId : record.charId;
      const entry = references.get(id);
      const edit = entry && settings.overrides[entry.section][id];
      if (!edit || !record.stats) continue;
      const changed = statDeltas(record, entry.stats, edit, entry.section === 'monsters' ? monsterChessFields : fields.operators);
      if (changed) records[record.chessId] = changed;
      if (!entry.enemyStats) continue;
      const native = nativeEnemyStats(record, chess, enemies);
      for (const { key, min = -Infinity, max = Infinity, step } of enemyFields) {
        if (!Number.isFinite(edit[key]) || !Number.isFinite(native[key]) || !Number.isFinite(entry.enemyStats[key])) continue;
        const scaled = adjustedForm(entry.enemyStats[key], native[key], edit[key]);
        const adjusted = Math.max(min, Math.min(max, step === 1 ? Math.round(scaled) : scaled));
        if (adjusted !== native[key]) (enemyForms[record.chessId] ??= {})[key] = adjusted;
      }
    }
    for (const [id, changes] of Object.entries(operators)) {
      const entry = references.get(id);
      if (!entry) continue;
      for (const [key, form] of Object.entries(backups?.units?.[id]?.forms ?? {})) {
        const changed = statDeltas(form, entry.stats, changes, fields.operators);
        if (changed) (forms[id] ??= {})[key] = changed;
      }
    }
    if (Object.keys(records).length || Object.keys(forms).length || Object.keys(enemyForms).length) {
      value = { records, forms, ...(Object.keys(enemyForms).length ? { enemyForms } : {}) };
    }
  }
  match._unitBalance = { revision: settings.revision, chess, backups, enemies, value };
  return value;
}
