import { readFileSync } from 'node:fs';
import { deepFreeze, getVersionData } from '../game/server/data.js';

import { redGateDesign } from './red-gate-design.js';

const prior = deepFreeze(JSON.parse(readFileSync(
  new URL('../data/invasion-design-v2.json', import.meta.url), 'utf8',
)));

export const invasionDesign = process.env.SP_INVASION_RULES === 'red-gates' ? deepFreeze(redGateDesign(prior)) : prior;

const chessPrefix = 'chess_mon_';
const legacyIcons = {
  yan: 'mon_main_yan', seaborn: 'mon_main_seaborn', slug: 'mon_main_slug', court: 'mon_main_court',
  bloodline: 'mon_sub_reborn', decay: 'mon_main_decay', souls: 'mon_sub_times',
  shieldline: 'mon_main_reunion', airstrike: 'mon_main_drone', ensemble: 'mon_main_witchking',
  simulant: 'mon_main_phantasm', budding: 'mon_main_infection', dublinn: 'mon_main_abyss',
  hounds: 'mon_sub_fly', convoy: 'mon_main_infection', carnival: 'mon_minor_carnival',
  sankta: 'mon_minor_sankta', theater: 'mon_minor_theater', jailbreak: 'mon_minor_prisoner',
  relief: 'mon_minor_knight', delegation: 'mon_minor_visitor', rhine: 'mon_minor_rhine',
  navigation: 'mon_minor_water', pathfinder: 'mon_minor_pathfinder', rush: 'mon_sub_critic',
  embers: 'mon_sub_dot', pursuit: 'mon_sub_invisible', escort: 'mon_sub_reflection',
  tundra: 'mon_minor_snow', rebirth: 'mon_sub_reborn', ranging: 'mon_minor_arc',
};
const legacyIconIds = {
  yan: 'icon_main_yan', seaborn: 'icon_main_seaborn', slug: 'icon_main_slug', court: 'icon_main_court',
  bloodline: 'icon_main_decay', decay: 'icon_main_decay', shieldline: 'icon_main_reunion',
  airstrike: 'icon_main_drone', ensemble: 'icon_main_witchking', simulant: 'icon_main_phantasm',
  budding: 'icon_main_infection', dublinn: 'icon_main_abyss', carnival: 'icon_minor_carnival',
  sankta: 'icon_minor_sankta', theater: 'icon_minor_theater', jailbreak: 'icon_minor_prisoner',
  relief: 'icon_minor_knight', delegation: 'icon_minor_visitor', rhine: 'icon_minor_rhine',
  navigation: 'icon_minor_water', pathfinder: 'icon_minor_pathfinder',
};
const rewritten = new WeakMap();
const defense = new WeakMap();

// Some earlier season snapshots have the card text but an empty blackboard.
// Fill only verified holes for the live invasion roster. Preserve season-specific tuning, including zeroes.
const missingNativeData = new Set([
  'enemy_1226_dklord', 'enemy_1226_dklord_2', 'enemy_1362_dfat', 'enemy_1362_dfat_2',
  'enemy_1409_bdguad_2', 'enemy_10067_ftsjc',
]);
function restoreNativeData(record, reference) {
  if (!reference || record === reference) return record;
  const { bb, bbStr } = record.talents;
  const source = reference.talents;
  const skills = reference.skills.filter(s => s.prefabKey === 'StunAttack' && !record.skills.some(a => a.prefabKey === s.prefabKey));
  if (!skills.length && Object.keys(source.bb).every(k => k in bb) && Object.keys(source.bbStr).every(k => k in bbStr)) return record;
  return { ...record, talents: { ...record.talents, bb: { ...source.bb, ...bb }, bbStr: { ...source.bbStr, ...bbStr } },
    skills: [...record.skills, ...skills] };
}

function revisedEnemies(raw) {
  const current = raw.enemies ?? {};
  const official = getVersionData('act3autochess@V3_1').enemies;
  const latest = invasionDesign.ruleset === 'red-gates' && getVersionData('act3autochess@V3_1_1').enemies;
  const pending = [...Object.keys(invasionDesign.traits), ...invasionDesign.summonOnly];
  const seen = new Set();
  const added = {};
  while (pending.length) {
    const key = pending.pop();
    if (seen.has(key)) continue;
    seen.add(key);
    const record = current[key] ?? official[key];
    if (!record) continue;
    const resolved = latest && missingNativeData.has(key) ? restoreNativeData(record, latest[key]) : record;
    if (current[key] !== resolved) added[key] = resolved;
    pending.push(...(Array.isArray(record.summons) ? record.summons : []));
    for (const suffix of ['_2', '_3']) if (official[key + suffix]) pending.push(key + suffix);
    if (typeof record.effectRef === 'string') pending.push(record.effectRef);
  }
  return Object.keys(added).length ? { ...current, ...added } : raw.enemies;
}

/** Older seasons keep their native tables and add missing bodies used by revised invasion waves. */
export function compileInvasionDefenseData(raw) {
  if (defense.has(raw)) return defense.get(raw);
  const enemies = revisedEnemies(raw);
  const result = enemies === raw.enemies ? raw : deepFreeze({ ...raw, enemies });
  defense.set(raw, result);
  return result;
}

function bondRecord(bond, index) {
  const identifier = 900 + index;
  const key = bond.id.slice('mon_v2_'.length);
  const addon = bond.kind === 'addon' && key.slice('addon_'.length);
  const desc = bond.stages.map(stage => `【${stage.threshold} 种】${stage.desc}`).join('\n');
  return {
    bondId: bond.id, name: bond.name, identifier, bondOrder: identifier,
    kind: bond.kind, isCore: bond.kind === 'main', monTier: addon ? 'sub' : bond.kind, bondType: 'SEASON',
    iconId: addon ? 'icon_sub_' + addon : legacyIconIds[key] ?? null,
    iconSource: addon ? 'mon_sub_' + addon : legacyIcons[key] ?? null,
    powerIdList: [bond.id], weight: addon ? 0 : 10,
    activeCount: bond.thresholds[0], thresholds: bond.thresholds, maxCount: null,
    thresholdTemplate: 'count_threshold_upward', countMode: 'BOARD', countsHand: false, countsGoldenOnly: false,
    activeType: 'BATTLE', isActiveInDeck: false, noStack: true, maxInactiveBondCount: -1, layerMilestones: [],
    members: bond.members.map(id => chessPrefix + id), desc, descRaw: desc, stages: bond.stages,
  };
}

/** Apply the revised invasion rules to a complete invasion dataset. Existing legacy snapshots retain the old objects. */
export function compileInvasionData(raw) {
  if (raw?.config?.monsterOnly !== true || raw.invasionDesign?.revision === invasionDesign.revision) return raw;
  if (rewritten.has(raw)) return rewritten.get(raw);

  const config = { ...raw.config, invasionRulesVersion: invasionDesign.version, ...(invasionDesign.ruleset && { invasionRuleset: invasionDesign.ruleset }) };
  const chess = Object.fromEntries(Object.entries(raw.chess).filter(([id]) => !id.startsWith(chessPrefix)));
  for (const [enemyKey, design] of Object.entries(invasionDesign.traits)) {
    const id = chessPrefix + enemyKey;
    const card = raw.chess[id];
    const golden = raw.chess[card?.goldenId];
    if (!card || !golden || card.tier !== design.tier || golden.tier !== design.tier) {
      throw new Error(`Invasion design ${invasionDesign.version}: missing or mismatched card ${id}`);
    }
    for (const record of [card, golden]) {
      chess[record.chessId] = {
        ...record,
        bonds: design.bonds,
        invasionTrait: design.id,
        invasionTraitView: { name: design.name, desc: design.desc, ...(design.growth && { growth: design.growth }),
          ...(design.lesson && { role: design.role, lesson: design.lesson, relay: design.supportText,
            action: design.skillText, training: design.growthText }) },
      };
    }
  }

  const bonds = Object.fromEntries(Object.entries(raw.bonds).filter(([id]) => !id.startsWith('mon_')));
  Object.values(invasionDesign.bonds).forEach((bond, i) => { bonds[bond.id] = bondRecord(bond, i); });
  const data = deepFreeze({ ...raw, config, chess, bonds, enemies: revisedEnemies(raw), invasionDesign });
  rewritten.set(raw, data);
  return data;
}

