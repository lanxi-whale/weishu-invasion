import { readFileSync } from 'node:fs';
import { invasionEffectParameters } from '../game/server/sim/battle/invasionBondValues.js';
import { invasionDesign } from './invasion-design.js';

import { invasionDescriptionTemplate } from './invasion-descriptions.js';
import { renderBalanceDescription } from '../game_ops/shared/balanceDescription.js';

const readData = name => JSON.parse(readFileSync(new URL('../data/' + name, import.meta.url), 'utf8'));
const { bonds } = readData('bonds.json');
export const monsterUnitRules = readData('monster_bond_effects.json');
const groups = { MAIN: '核心羁绊', MINOR: '小羁绊', SUB: '附加羁绊' };
const tierNames = ['一档', '二档', '三档'];

function tierFields(key, label, levels, format, alwaysNumber = false) {
  return levels.map((value, index) => {
    const numbered = alwaysNumber || levels.length > 1;
    return {
      key: numbered ? key + (index + 1) : key,
      label: numbered ? tierNames[index] + ' · ' + label : label,
      value, ...format,
    };
  });
}

const catalog = bonds.map(bond => {
  const id = 'mon_' + bond.id;
  const fields = tierFields('threshold', '激活所需不同怪物', bond.thresholds,
    { unit: '种', min: 1, max: 99, step: 1 }, true);
  for (const [key, { label, levels, ...format }] of Object.entries(invasionEffectParameters[id] ?? {})) {
    fields.push(...tierFields(key, label, levels, format));
  }
  if (monsterUnitRules.bonds[id]) {
    fields.push(...tierFields('extraPerUnit', '每个单位增加怪物', monsterUnitRules.bonds[id].map(row => row.extraPerUnit),
      { unit: '只', min: 0, max: 32, step: 1 }));
  }
  if (id === 'mon_minor_special') {
    fields.push(...tierFields('statMultiplier', '回合结算后的全属性倍率', monsterUnitRules.special.statMultipliers,
      { unit: '倍', min: 0.01, max: 100, step: 0.01 }));
    for (const [tier, value] of Object.entries(monsterUnitRules.special.coinsByTier)) {
      fields.push({ key: 'coins' + tier, label: tier + '阶怪物被击倒时奖励资金', value, unit: '点', min: 0, max: 100, step: 1 });
    }
  }
  return { id, name: bond.name, group: groups[bond.kind], descriptionTemplate: invasionDescriptionTemplate(id), fields };
});
// Each entry declares the exact numerical defaults carried by a revised wave.
// A one-element array is a shared parameter, with subsequent arrays indexed by stage.
const revisedParameters = {
  rush: { approachTiles: [2], healPct: [8, 12], cooldown: [8] },
  embers: { encourageRange: [2], encourageCount: [1, 2], cooldown: [6], emberSeconds: [4], emberDamagePct: [12], bonusDamagePct: [0, 20] },
  yan: { shieldPct: [12, 16, 16], shieldSeconds: [5], artifactSpeedPct: [20], artifactSeconds: [4], healPct: [0, 0, 6] },
  seaborn: { tideSeconds: [4, 6, 6], cooldown: [6], healPct: [6], speedPct: [0, 10, 10], speedSeconds: [3] },
  slug: { damagePct: [40, 55], shieldPct: [0, 8], duration: [4], cooldown: [5] },
  court: { damagePct: [30, 42, 48], ignoreDefPct: [0, 15, 15], markSeconds: [4], radius: [2], cooldown: [4] },
  bloodline: { shieldPct: [10, 14, 16], shieldSeconds: [5], radius: [2], healPct: [0, 6, 8], cooldown: [5] },
  decay: { shieldPct: [8, 12], shieldSeconds: [4, 5], duration: [5], cooldown: [6] },
  souls: { shieldPct: [10], shieldSeconds: [4], radius: [2], cooldown: [6] },
  shieldline: { healPct: [8, 11, 12], shieldPct: [0, 6, 8], shieldSeconds: [4], radius: [2], cooldown: [6] },
  airstrike: { damagePct: [25, 35], duration: [5], cooldown: [3], attackIntervalPct: [0, 15] },
  ensemble: { healPct: [5, 8], cooldown: [4] },
  simulant: { shieldPct: [10, 14, 16], shieldSeconds: [4], duration: [5], radius: [2] },
  budding: { shieldPct: [8], shieldSeconds: [4], cooldown: [4] },
  dublinn: { cooldown: [5, 4, 4], emberSeconds: [4, 5, 5], sideEmberSeconds: [0, 0, 3] },
  hounds: { speedPct: [20], duration: [3], moveTiles: [2], cooldown: [5] },
  convoy: { shieldPct: [8], shieldSeconds: [4], moveTiles: [2], cooldown: [6] },
  carnival: { radius: [2] },
  sankta: { healPct: [6], radius: [2], cooldown: [8] },
  theater: { duration: [5, 6], cooldown: [6] },
  jailbreak: { duration: [6] },
  relief: { healPct: [5, 8], shieldPct: [0, 8], shieldSeconds: [3], radius: [2], cooldown: [6] },
  delegation: { duration: [4], damageReductionPct: [15], maxAreas: [2] },
  rhine: { duration: [4], damagePct: [18], radius: [1] },
  navigation: { duration: [5, 6], moveTiles: [3], speedPct: [20], speedSeconds: [3], healPct: [0, 8], maxAreas: [2] },
  pathfinder: { cooldown: [8], ammo: [1] },
  pursuit: { damagePct: [35, 48], markSeconds: [4], cooldown: [6] },
  escort: { shieldPct: [40, 55], shieldSeconds: [4], radius: [2], cooldown: [6], healPct: [0, 5] },
  tundra: { attackIntervalPct: [20, 28], duration: [3], healPct: [6], cooldown: [8], shieldPct: [0, 8], shieldSeconds: [4] },
  rebirth: { shieldPct: [8], shieldSeconds: [5], radius: [2] },
  ranging: { damagePct: [30, 40], duration: [4], cooldown: [6], shieldPct: [0, 10], shieldSeconds: [4] },
};

const parameterLabels = {
  gatePct: '红门效果系数',
  approachRadius: '接近干员距离', controlReductionPct: '控制时长缩减', attackSpeedReduction: '降低攻速',
  slowSeconds: '攻速降低时长', hitCount: '器物有效受击次数', attackCount: '开始增幅的攻击次数',
  elementPct: '元素损伤加成', encourageSeconds: '鼓舞时长', resReduction: '降低法抗', resSeconds: '法抗降低时长',
  windowSeconds: '两次直接命中间隔上限', weaknessLayers: '施加破绽层数',
  approachTiles: '接敌前行进距离', markSeconds: '追击有效时间', healPct: '回复生命', cooldown: '冷却',
  encourageRange: '鼓舞范围', encourageCount: '鼓舞目标数', emberSeconds: '余火时长',
  emberDamagePct: '余火伤害', bonusDamagePct: '附加伤害', speedPct: '移速加成', duration: '效果时长',
  speedSeconds: '加速时长', shieldPct: '护盾比例', shieldSeconds: '护盾时长',
  artifactSpeedPct: '器物移速加成', artifactSeconds: '器物加速时长', tideSeconds: '潮水时长',
  damagePct: '伤害系数', ignoreDefPct: '无视防御', radius: '作用范围', attackIntervalPct: '攻击间隔延长',
  sideEmberSeconds: '副余火时长', moveTiles: '触发行进距离', damageReductionPct: '伤害减免', maxAreas: '地块上限', ammo: '回复弹药',
};

function parameterFormat(key) {
  if (key === 'attackSpeedReduction' || key === 'resReduction') return { unit: '点', min: 0, max: 100, step: 1 };
  if (key.endsWith('Pct')) return { unit: '%', min: 0, max: key === 'damageReductionPct' ? 95 : 100, step: 1 };
  if (key === 'cooldown' || key === 'duration' || key.endsWith('Seconds')) return { unit: '秒', min: 0, max: 60, step: 0.1 };
  if (/radius|tiles|range/i.test(key)) return { unit: '格', min: 0, max: 12, step: 0.25 };
  return { min: 1, max: 10, step: 1 };
}

const stageParameters = {
  yan: ['- shieldPct shieldSeconds artifactSeconds artifactSpeedPct', '- shieldPct shieldSeconds artifactSeconds artifactSpeedPct', '- shieldPct shieldSeconds artifactSeconds artifactSpeedPct - healPct'],
  seaborn: ['tideSeconds cooldown healPct cooldown', 'tideSeconds cooldown healPct cooldown speedPct speedSeconds', 'tideSeconds cooldown healPct cooldown - - speedPct speedSeconds'],
  slug: ['duration - damagePct cooldown', 'duration - damagePct cooldown shieldPct duration'],
  court: ['radius damagePct markSeconds cooldown', 'radius damagePct markSeconds cooldown ignoreDefPct', 'radius damagePct markSeconds cooldown ignoreDefPct'],
  bloodline: ['radius shieldPct shieldSeconds cooldown', 'radius shieldPct shieldSeconds cooldown healPct', 'radius shieldPct shieldSeconds cooldown healPct radius'],
  decay: ['duration shieldPct shieldSeconds cooldown'],
  souls: ['radius shieldPct shieldSeconds cooldown'],
  shieldline: ['cooldown healPct', 'cooldown healPct shieldPct shieldSeconds', 'cooldown healPct radius shieldPct shieldSeconds cooldown'],
  airstrike: ['duration damagePct cooldown', 'duration damagePct cooldown attackIntervalPct -'],
  ensemble: ['cooldown healPct cooldown'],
  simulant: ['duration shieldPct shieldSeconds', 'duration shieldPct shieldSeconds', 'duration shieldPct shieldSeconds radius'],
  budding: ['shieldPct shieldSeconds cooldown'],
  dublinn: ['cooldown', 'cooldown emberSeconds', 'cooldown emberSeconds sideEmberSeconds'],
  hounds: ['moveTiles speedPct duration cooldown'],
  convoy: ['moveTiles shieldPct shieldSeconds cooldown'],
  carnival: ['radius'],
  sankta: ['- radius healPct cooldown'],
  theater: ['duration', 'duration cooldown'],
  jailbreak: ['duration'],
  relief: ['radius healPct cooldown', 'radius healPct cooldown shieldPct shieldSeconds'],
  delegation: ['duration damageReductionPct maxAreas'],
  rhine: ['duration radius damagePct'],
  navigation: ['moveTiles duration maxAreas speedPct speedSeconds', 'moveTiles duration maxAreas speedPct speedSeconds healPct'],
  pathfinder: ['ammo cooldown'],
  rush: ['approachTiles - healPct cooldown'],
  embers: ['encourageRange emberSeconds emberDamagePct cooldown', 'encourageRange emberSeconds emberDamagePct cooldown bonusDamagePct'],
  pursuit: ['markSeconds damagePct cooldown'],
  escort: ['shieldPct radius shieldSeconds cooldown', 'shieldPct radius shieldSeconds cooldown healPct'],
  tundra: ['attackIntervalPct duration healPct cooldown', 'attackIntervalPct duration healPct cooldown shieldPct shieldSeconds cooldown'],
  rebirth: ['radius shieldPct shieldSeconds'],
  ranging: ['duration damagePct cooldown', 'duration damagePct cooldown shieldPct shieldSeconds'],
};

const revisedGroups = { main: '主羁绊', minor: '小羁绊', addon: '附加羁绊' };
const fieldAt = (params, key, i) => key + (params[key].length > 1 ? i + 1 : '');
const revisedCatalog = Object.values(invasionDesign.bonds).map(bond => {
  const slug = bond.id.slice('mon_v2_'.length);
  const params = bond.parameters ?? revisedParameters[slug];
  const fields = tierFields('threshold', '激活所需不同怪物', bond.thresholds,
    { unit: '种', min: 2, max: Math.min(bond.members.length, bond.kind === 'main' ? 10 : 18), step: 1 }, true);
  for (const [key, levels] of Object.entries(params)) {
    if (levels.length !== 1 && levels.length !== bond.thresholds.length) throw new Error(bond.id + ' has incomplete stage settings');
    fields.push(...tierFields(key, parameterLabels[key], levels, parameterFormat(key))
      .filter(field => field.value > 0));
  }
  const template = bond.stages.map((stage, i) => {
    if (bond.stageTemplates) {
      const desc = bond.stageTemplates[i].replace(/\{(\w+)\}/g, (_, key) => '{' + fieldAt(params, key, i) + '}');
      return '【{threshold' + (i + 1) + '} 种】' + desc;
    }
    const order = stageParameters[slug][i] ?? stageParameters[slug][0];
    const keys = order.split(' ');
    let index = 0;
    const desc = stage.desc.replace(/\d+(?:\.\d+)?/g, value => {
      const key = keys[index++];
      if (!key || key === '-') return value;
      const field = fieldAt(params, key, i);
      const numeric = fields.find(entry => entry.key === field)?.value;
      if (numeric !== Number(value)) throw new Error('Stage description mismatch for ' + bond.id + ' ' + field);
      return '{' + field + '}';
    });
    if (keys.length !== index) throw new Error(bond.id + ' stage ' + (i + 1) + ' has unmatched description values');
    const implicit = Object.keys(params).filter(key => !keys.includes(key))
      .map(key => fields.find(field => field.key === fieldAt(params, key, i))).filter(Boolean);
    const detail = implicit.map(field => field.label + ' {' + field.key + '}' + (field.unit ?? '')).join('　');
    return '【{threshold' + (i + 1) + '} 种】' + desc + (detail ? '\n' + detail : '');
  }).join('\n');
  return { id: bond.id, name: bond.name, group: revisedGroups[bond.kind],
    descriptionTemplate: template, fields };
});
const entriesByBond = new Map([...catalog, ...revisedCatalog].map(entry => [entry.id, entry]));

// The worker can also read an externally edited file. Apply the same field bounds as the editor to numeric inputs.
export function invasionBondSetting(id, key, patch) {
  const n = patch?.[key];
  if (!Number.isFinite(n)) return undefined;
  const field = entriesByBond.get(id)?.fields.find(f => f.key === key);
  if (!field || n < field.min || n > field.max || (field.step === 1 && !Number.isInteger(n))) return undefined;
  return n;
}

export function invasionBondBalanceCatalog({ revised = false } = {}) {
  return revised ? revisedCatalog : catalog;
}

export function balancedInvasionBond(record, patch) {
  if (!record || !patch) return record;
  const entry = entriesByBond.get(record.bondId);
  if (!entry) return record;
  const changed = entry.fields.filter(f => invasionBondSetting(record.bondId, f.key, patch) != null && patch[f.key] !== f.value);
  const text = typeof patch.descriptionTemplate === 'string' ? patch.descriptionTemplate : null;
  if (!changed.length && !text) return record;
  const proposedThresholds = record.thresholds.map((n, i) => invasionBondSetting(record.bondId, 'threshold' + (i + 1), patch) ?? n);
  const thresholds = proposedThresholds.every((n, i) => i === 0 || n > proposedThresholds[i - 1])
    ? proposedThresholds : record.thresholds;
  const valid = Object.fromEntries(changed.map(field => [field.key, patch[field.key]]));
  const desc = renderBalanceDescription(entry, { ...valid, descriptionTemplate: text });
  const descriptionsByStage = desc.split(/(?=【\d+ 种】)/).filter(Boolean);
  const stages = record.stages?.map((stage, i) => ({
    ...stage, threshold: thresholds[i], desc: descriptionsByStage.length === thresholds.length
      ? descriptionsByStage[i].replace(/^【\d+ 种】/, '').trim() : (thresholds.length === 1 ? desc : stage.desc),
  }));
  return { ...record, activeCount: thresholds[0], thresholds, desc, descRaw: desc, ...(stages && { stages }) };
}

// Keep the wire record sparse. No editor fields or inactive tiers travel to the defender.
export function invasionEffectSnapshot(id, tier, patch) {
  const revised = id.startsWith('mon_v2_')
    ? invasionDesign.bonds[id]?.parameters ?? revisedParameters[id.slice('mon_v2_'.length)] : null;
  if (revised && tier > 0) {
    const values = Object.fromEntries(Object.entries(revised).map(([key, levels]) => {
      const field = levels.length > 1 ? key + tier : key;
      return [key, invasionBondSetting(id, field, patch) ?? levels[levels.length > 1 ? tier - 1 : 0]];
    }));
    if (id === 'mon_v2_rush' && !invasionDesign.ruleset) values.encourageFollower = Number(tier > 1);
    return values;
  }
  if (!tier || !patch) return null;
  let values = null;
  for (const [key, { levels }] of Object.entries(invasionEffectParameters[id] ?? {})) {
    const field = levels.length > 1 ? key + tier : key;
    const n = invasionBondSetting(id, field, patch);
    if (n != null) (values ??= {})[key] = n;
  }
  return values;
}
