import { readFileSync } from 'node:fs';
import { VERSIONS, LOBBY_DEFAULT_VERSION, versionOfData } from '../game_ops/shared/versions.js';
import { BOND_LAYER_CAP } from '../game_ops/shared/constants.js';
import { thresholdKey, buffKey, controlKey, alternatePrefix, IBERIA_DOT } from '../game_ops/shared/allianceBondBalance.js';
import { getData } from '../game_ops/server/data.js';
import { bbCap, officialBoundsReady } from '../game_ops/shared/plugins/officialBounds.js';
import { renderBalanceDescription } from '../game_ops/shared/balanceDescription.js';
import { activationDescription, effectDescription } from './balance-alliance-descriptions.js';

const labels = {
  base_atk: '基础攻击力加成', atk_base: '基础攻击力加成', atk_per_stack: '每层攻击力加成',
  base_def: '基础防御力加成', def_per_stack: '每层防御力加成',
  base_max_hp: '基础生命值加成', hp_base: '基础生命值加成', hp_per_stack: '每层生命值加成',
  max_hp_per_stack: '每层生命值加成', max_hp: '生命值加成', atk: '攻击力加成',
  base_attack_speed: '基础攻击速度加成', attack_speed_per_stack: '每层攻击速度加成', power_attack_speed: '强化攻击速度加成',
  power_atk: '强化攻击力加成', damage_resistance: '减伤比例', respawn_time: '再部署时间变化比例',
  normal_sp: '成员恢复技力', power_sp: '强化恢复技力', sp: '恢复技力', sp_ratio: '技力消耗倍率',
  power_cost_scale: '强化部署费用倍率', power_respawn_time: '强化再部署时间倍率',
  power_def_penetrate: '无视防御比例', power_magic_resist_penetrate: '无视法术抗性比例',
  base_time: '基础持续时间', time_per_stack: '每层增加持续时间', max_buff_stack_cnt: '增益叠加上限',
  base_duration: '基础持续时间', duration_per_stack: '每层增加持续时间', end_duration: '隐匿结束后的有效时间',
  base_power_time: '装备共享基础时长', power_time_per_stack: '每层增加共享时长', filter_item_level: '可共享装备等级上限',
  base_damage_scale: '基础伤害倍率', damage_scale_per_stack: '每层增加伤害倍率',
  base_ex_damage_scale: '对寒冷冻结目标的基础伤害倍率', ex_damage_scale_per_stack: '每层增加对寒冷冻结目标的伤害倍率',
  atk_normal_equip: '每件装备攻击力加成', atk_golden_equip: '进阶装备额外攻击力加成',
  base_ammo_percent: '基础弹药加成', ammo_percent_per_stack: '每层弹药加成', atk_per_consume: '每消耗一发弹药的攻击力加成',
  max_atk_for_consume: '弹药消耗攻击力加成上限', damage_value: '吞噬造成的生命流失', max_free_respawn_cnt: '免费再部署次数',
  prob: '触发概率', prob_base: '基础触发概率', base_prob: '基础触发概率', baseprob: '基础免费刷新概率',
  prob_per_stack: '每层增加触发概率', base_damage: '基础真实伤害', damage_per_stack: '每层增加真实伤害',
  fear: '恐惧时长', atk_when_born: '每次部署的攻击力加成', base_max_atk_when_born: '部署攻击力加成的基础上限',
  max_atk_when_born_per_stack: '每层增加部署攻击力上限', damage_interval: '伤害触发间隔',
  damage_atk_scale: '范围伤害攻击力倍率', stun: '晕眩时长', range_radius: '作用半径', pure_atk_scale: '追加真实伤害攻击力倍率',
  weak_duration: '法术脆弱时长', power_weak_scale: '低生命目标的法术脆弱倍率', hp_ratio: '低生命目标判定比例',
  cd_duration: '反击冷却时间', 'weak[limit]': '脆弱时长', damage_scale: '脆弱目标受到的伤害倍率',
  base_damage_value: '基础反击伤害', damage_value_per_stack: '每层增加伤害',
  power_bond_stack_cnt: '解锁强化效果所需层数', no_attack_duration: '未攻击触发跃迁的等待时间',
  damage_scale_normal: '普通成员伤害倍率', damage_scale_extra: '精英成员伤害倍率',
  layer: '触发所需层数', layer1: '成员折扣解锁层数', layer2: '全体折扣解锁层数',
  count: '每次发放数量', more_layer: '强化后增加层数', discount: '购买价格减免', price: '装备新价格',
  ex_atk_scale_base: '追加伤害基础攻击力倍率', ex_atk_scale_per_stack: '每层增加追加攻击力倍率',
  ex_atk_scale_max: '追加攻击力倍率上限', ep_break_recover_speed_base: '元素爆发恢复速度基础加成',
  ep_break_recover_speed_per_stack: '每层元素爆发恢复速度加成', ep_break_recover_speed_max: '元素爆发恢复速度加成上限',
  slow_base: '基础减速比例', slow_per_stack: '每层减速比例', slow_max: '减速比例上限',
  unmovable_duration: '束缚时长', magic_damage_base: '基础法术伤害', magic_damage_per_stack: '每层增加法术伤害',
  magic_damage_max: '法术伤害上限', interval: '触发间隔', first_trigger_interval: '首次触发等待时间',
  ab_buff_duration_base: '异常状态基础时长', ab_buff_duration_per_stack: '每层增加异常状态时长',
  ab_buff_duration_max: '异常状态时长上限', abnormal_buff_count_limit: '触发追加伤害所需异常状态数',
  damage_value_base: '基础追加伤害', ex_damage_duration: '部署后追加伤害时长',
  share_equip_duration_base: '装备共享基础时长', share_equip_duration_per_stack: '每层增加共享时长', share_equip_duration_max: '共享时长上限',
  switch_cnt_max: '替补入场次数上限', temp_bond_stack_cnt: '每次获得临时层数', 'temp_bond_stack_cnt[power]': '强化后每次获得临时层数',
  atk_scale_base: '流血基础攻击力倍率', atk_scale_per_stack: '每层增加流血攻击力倍率',
  damage_one_minus_base: '基础伤害减免', damage_one_minus_per_stack: '每层增加伤害减免', damage_one_minus_max: '伤害减免上限',
  bleed_duration: '流血持续时间', dot_duration: '持续伤害时长', dot_atk_scale_base: '持续伤害基础攻击力倍率',
  dot_atk_scale_per_stack: '每层增加持续伤害攻击力倍率', speed_duration: '减速持续时间', move_speed: '每次移动速度变化比例',
  max_stack_cnt: '减速叠加上限', atk_scale: '范围追加伤害攻击力倍率',
  summon_cnt_max_1: '召唤物数量上限', summon_cnt_max_2: '强化后召唤物数量上限',
  summon_prob_base: '基础召唤概率', summon_prob_per_stack: '每层增加召唤概率', summon_prob_max: '召唤概率上限',
  big_prob_base: '基础大型召唤物概率', big_prob_per_stack: '每层增加大型召唤物概率', big_prob_max: '大型召唤物概率上限',
  heal_base: '基础治疗比例', heal_per_stack: '每层增加治疗比例', ep_heal_base: '基础元素损伤治疗比例', ep_heal_per_stack: '每层增加元素损伤治疗比例',
  damage_res_base: '基础减伤比例', damage_res_per_stack: '每层增加减伤比例', silence: '沉默时长',
  magic_res_add: '每次命中改变的法术抗性', magic_res_max_base: '法术抗性变化的基础下限',
  magic_res_max_per_stack: '每层改变法术抗性下限', magic_res_max_min: '法术抗性变化的最终下限',
  ex_bond_char_cnt: '追加效果所需成员数', power_bond_char_cnt: '强化效果所需成员数',
};

const rewardLabels = {
  bond_layer_added_reward_equip: { layer: '每次奖励所需层数', count: '每次奖励装备数' },
  bond_layer_gain_coin: { layer: '每次奖励所需层数', count: '每次奖励资金' },
  bond_layer_char_goods_price_bond_discount: { layer: '成员折扣解锁层数', discount: '成员购买价格减免' },
  bond_layer_char_goods_price_discount: { layer: '全体折扣解锁层数', discount: '全体购买价格减免' },
  bond_refresh_shop_next_free: { prob: '每层增加免费刷新概率' },
  bond_activated_add_layer: { layer: '备战结束增加层数' },
  bond_layer_shop_same_tier: { layer: '刷新同等级干员所需层数' },
  bond_layer_refresh_shop_award_equip: { layer: '装备折扣解锁层数', count: '折扣装备数' },
  other_bond_add_trigger_cnt: { count: '每个已上场核心羁绊增加成员数' },
};

const ratios = new Set(('base_atk atk_base atk_per_stack base_def def_per_stack base_max_hp hp_base hp_per_stack max_hp_per_stack max_hp atk power_atk damage_resistance respawn_time power_def_penetrate power_magic_resist_penetrate atk_normal_equip atk_golden_equip base_ammo_percent ammo_percent_per_stack atk_per_consume max_atk_for_consume atk_when_born base_max_atk_when_born max_atk_when_born_per_stack hp_ratio slow_base slow_per_stack slow_max damage_one_minus_base damage_one_minus_per_stack damage_one_minus_max move_speed heal_base heal_per_stack ep_heal_base ep_heal_per_stack damage_res_base damage_res_per_stack ep_break_recover_speed_base ep_break_recover_speed_per_stack ep_break_recover_speed_max').split(' '));
const integers = new Set(('layer layer1 layer2 more_layer count price discount max_buff_stack_cnt filter_item_level max_free_respawn_cnt power_bond_stack_cnt abnormal_buff_count_limit switch_cnt_max temp_bond_stack_cnt temp_bond_stack_cnt[power] max_stack_cnt summon_cnt_max_1 summon_cnt_max_2 power_bond_char_cnt ex_bond_char_cnt bleed_duration').split(' '));
const seconds = new Set(('base_time time_per_stack base_duration duration_per_stack end_duration base_power_time power_time_per_stack fear damage_interval stun weak_duration cd_duration weak[limit] no_attack_duration unmovable_duration interval first_trigger_interval ab_buff_duration_base ab_buff_duration_per_stack ab_buff_duration_max ex_damage_duration share_equip_duration_base share_equip_duration_per_stack share_equip_duration_max bleed_duration dot_duration speed_duration silence').split(' '));
const nonGameplay = new Set(['probk', 'base_damage_scale_show', 'base_damage_scale_show_ex', 'damage_scale_per_stack_show_ex']);

function describe(bond, buff, index, key) {
  const short = key.split('.').at(-1);
  if (nonGameplay.has(short) || (bond.bondId === 'indomShip' && short === 'power_bond_stack_cnt')) return null;
  if (buff.bbStr?.key === 'act3autochess_bond_eff_lethania[enemy]') return null;
  let label = rewardLabels[buff.key]?.[short] ?? labels[short];
  if (buff.key === 'bond_layer_char_garrison_bonus') {
    label = (index ? '强化档' : '基础档') + (short === 'count' ? '获得特质触发次数' : '解锁层数');
  }
  if (short === 'atk' && bond.bondId === 'yanShip') label = '炎佑攻击力倍率';
  if (!label) return null;
  if (key.includes('[mag_damage_2]')) label = '技能触发 · ' + label;
  else if (key.includes('[mag_damage]')) label = '周期触发 · ' + label;
  if (buff.bbStr?.valid_in_band === 'band_narant') label = '娜仁图亚 · ' + label;
  const unit = seconds.has(short) ? '秒' : short === 'range_radius' ? '格'
    : label.includes('概率') ? '概率（1＝100%）' : label.includes('倍率') ? '倍' : ratios.has(short) ? '比例（1＝100%）' : '';
  return { label, unit, short };
}

function numericField(key, label, value, short, unit) {
  const integer = integers.has(short);
  const probability = unit.startsWith('概率');
  const field = { key, label, value, min: value < 0 ? -1000000 : 0, step: integer ? 1 : 0.00001 };
  if (probability) field.max = 1;
  if (integer && !seconds.has(short)) field.max = short.includes('layer') || short === 'power_bond_stack_cnt' ? BOND_LAYER_CAP : 999;
  if (short === 'max_buff_stack_cnt' || short === 'bleed_duration') field.min = 1;
  if (unit) field.unit = unit;
  return field;
}

function fieldsOf(bond, record, prefix = '', strategy = '') {
  const fields = [];
  const includes = new Set();
  for (const [index, buff] of (record.buffs || []).entries()) {
    for (const [key, value] of Object.entries(buff.bb || {})) {
      const control = controlKey(bond, buff, index, key, value, prefix);
      if (!Number.isFinite(value) || /^threshold\d+$/.test(control) || !control.startsWith(prefix) || includes.has(control)) continue;
      const spec = describe(bond, buff, index, key);
      if (!spec) continue;
      // First-period 灵巧's threshold belongs to its shop reward; its aura always covers the eight surrounding tiles.
      if (shortIsFirstPeriodAura(bond, key)) continue;
      const field = numericField(control, strategy + spec.label, value, spec.short, spec.unit);
      if (key === 'layer' && ['bond_layer_added_reward_equip', 'bond_layer_gain_coin'].includes(buff.key)) field.min = 1;
      if (key === 'count' && buff.key === 'bond_layer_added_reward_equip') {
        if (!officialBoundsReady()) getData();
        field.max = bbCap('count');
      }
      if (key === 'count' && buff.key === 'bond_layer_char_garrison_bonus') field.min = 1;
      fields.push(field);
      includes.add(control);
    }
    if (typeof buff.bbStr?.layer_list === 'string') {
      for (const [i, value] of buff.bbStr.layer_list.split(',').map(Number).entries()) {
        if (Number.isFinite(value)) fields.push(numericField(prefix + buffKey(index, 'layer_list.' + i), strategy + '第' + (i + 1) + '档折扣解锁层数', value, 'layer', '层'));
      }
    }
  }
  const legacyYan = record.buffs?.some(b => b.bbStr?.key === 'act1autochess_bond_eff_yan');
  if (legacyYan) {
    const percent = String(record.effectDesc || record.desc || '').match(/总和的\s*(\d+(?:\.\d+)?)\s*%/);
    fields.push({ key: prefix + 'yanyouShare', label: strategy + '炎佑继承攻击与生命比例', value: percent ? Number(percent[1]) / 100 : 0.3, min: 0, max: 10, step: 0.00001, unit: '比例（1＝100%）' });
  }
  if (!prefix && bond.bondId === 'iberiaShip') {
    fields.push({ key: 'dotStackLimit', label: '持续法术伤害叠加上限', value: IBERIA_DOT.dotStackLimit, min: 1, max: 999, step: 1, unit: '层' });
    fields.push({ key: 'powerDotMultiplier', label: '强化档持续伤害倍率', value: IBERIA_DOT.powerDotMultiplier, min: 0, step: 0.00001, unit: '倍' });
  }
  return fields;
}

function shortIsFirstPeriodAura(bond, key) {
  return bond.bondId === 'skillfulShip' && key === 'power_bond_stack_cnt' && bond.buffs.some(b => b.key === 'bond_layer_refresh_shop_award_equip');
}

function strategyReplacements(bands) {
  const map = new Map();
  for (const band of Object.values(bands || {})) {
    for (const buff of band.buffs || []) {
      if (buff.key !== 'auto_chess_effect_replace') continue;
      for (const [from, to] of Object.entries(buff.bbStr || {})) {
        if (!map.has(from)) map.set(from, new Map());
        map.get(from).set(to, band.name);
      }
    }
  }
  return map;
}

let catalog;
export function allianceBondBalanceCatalog() {
  if (catalog) return catalog;
  const entries = [];
  const versions = [...VERSIONS].sort((a, b) => Number(b.id === LOBBY_DEFAULT_VERSION) - Number(a.id === LOBBY_DEFAULT_VERSION));
  for (const version of versions) {
    const read = name => JSON.parse(readFileSync(new URL('../game_ops/data/' + version.dir + name + '.json', import.meta.url), 'utf8'));
    const effects = read('effects');
    const swaps = strategyReplacements(read('bands'));
    for (const [id, bond] of Object.entries(read('bonds'))) {
      const fields = (bond.thresholds || []).map((value, i) => ({
        key: thresholdKey(i), label: '第' + (i + 1) + '档激活人数', value, min: 1, max: 64, step: 1, unit: '人',
      }));
      if (Number.isInteger(bond.maxCount)) fields.push({ key: 'maxCount', label: '可保持激活的最多人数', value: bond.maxCount, min: 1, max: 64, step: 1, unit: '人' });
      const mainFields = fieldsOf(bond, bond);
      fields.push(...mainFields);
      const descriptions = [activationDescription(bond), effectDescription(bond, mainFields)];
      for (const [effectId, name] of swaps.get(bond.effectId) || []) {
        const effect = effects[effectId];
        if (!effect) continue;
        const prefix = alternatePrefix(effectId);
        const alternateFields = fieldsOf(bond, effect, prefix, name + '指令 · ');
        fields.push(...alternateFields);
        const sharedReward = effect.buffs?.some(buff => buff.key === 'bond_layer_added_reward_equip' && bond.buffs.some(b => b.key === buff.key));
        descriptions.push('选择' + name + '的指令时，' + effectDescription(bond, alternateFields, prefix)
          + (sharedReward ? '装备奖励仍按上述层数发放。' : ''));
      }
      entries.push({ id: version.id + '/' + id, name: bond.name, group: version.label + ' · ' + (bond.isCore ? '核心盟约' : '附加盟约'),
        fields, descriptionTemplate: descriptions.join('\n') });
    }
  }
  catalog = entries;
  return catalog;
}

function* editsForVersion(data, overrides) {
  const prefix = versionOfData(data) + '/';
  for (const [key, edits] of Object.entries(overrides || {})) {
    if (!key.startsWith(prefix) || !edits || !Object.keys(edits).length) continue;
    const id = key.slice(prefix.length);
    if (data.bonds && Object.hasOwn(data.bonds, id)) yield { key, id, edits };
  }
}

/** Only numeric rules enter a battle, replay, or seed-dependent recomputation. */
export function allianceBondBalanceSnapshot(data, overrides) {
  let snapshot = null, swaps = null;
  for (const { id, edits } of editsForVersion(data, overrides)) {
    const values = Object.entries(edits).filter(([, value]) => Number.isFinite(value));
    if (!values.length) continue;
    swaps ??= strategyReplacements(data.bands);
    const alternates = swaps.get(data.bonds[id].effectId);
    snapshot ??= {};
    snapshot[id] = { edits: Object.fromEntries(values), ...(alternates ? { alternates: [...alternates.keys()] } : {}) };
  }
  return snapshot;
}

/** Human-readable values for the in-match popup, kept out of simulation inputs. */
export function allianceBondView(data, overrides) {
  let result = null;
  for (const { key, id, edits } of editsForVersion(data, overrides)) {
    const entry = allianceBondBalanceCatalog().find(row => row.id === key);
    if (!entry) continue;
    const tunedFields = entry.fields.filter(f => Object.hasOwn(edits, f.key)).map(f => {
      const value = edits[f.key];
      const display = f.unit?.includes('1＝100%') ? Number((value * 100).toFixed(6)) + '%' : String(value) + (f.unit || '');
      return { label: f.label, display };
    });
    const native = data.bonds[id];
    (result ??= {})[id] = { description: renderBalanceDescription(entry, edits), tunedFields,
      thresholds: native.thresholds.map((n, i) => edits[thresholdKey(i)] ?? n),
      ...(native.maxCount != null ? { maxCount: edits.maxCount ?? native.maxCount } : {}) };
  }
  return result;
}
