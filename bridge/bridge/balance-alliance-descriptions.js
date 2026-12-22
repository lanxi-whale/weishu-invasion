// The same bond ID can select different mechanics across seasons and strategies. Select the wording
// by the parameters of the actual effect, then bind each reference to that effect's editable field.
function mechanics(id, has, bond) {
  switch (id) {
    case 'yanShip': {
      if (has('ex_atk_scale_base')) return '【炎】干员攻击力提高 {atk_base|pct}%，每层再提高 {atk_per_stack|pct} 个百分点。达到第二档后，每次攻击附加随机元素损伤，基础比例为攻击力的 {ex_atk_scale_base|pct}%，每层增加 {ex_atk_scale_per_stack|pct} 个百分点，上限为 {ex_atk_scale_max|pct}%。全场敌人的元素损伤恢复速度提高 {ep_break_recover_speed_base|pct}%，每层增加 {ep_break_recover_speed_per_stack|pct} 个百分点，上限为 {ep_break_recover_speed_max|pct}%。';
      let text = '【炎】干员攻击力提高 {base_atk|pct}%，每层再提高 {atk_per_stack|pct} 个百分点。达到第二档后，开战时召唤可自行移动的“炎佑”，分别继承【炎】干员总攻击力和总生命值的 {yanyouShare|pct}%。炎佑使用“祛恶之焰”，攻击附带灼燃损伤，并使周围敌人获得元素脆弱。';
      if (has('damage_resistance')) text += (has('ex_bond_char_cnt') ? '达到 {ex_bond_char_cnt} 名成员时' : '达到第三档后') + '，改为召唤两只炎佑，攻击力变为 {atk} 倍，受到的伤害减少 {damage_resistance|pct}%。';
      return text;
    }
    case 'sargonShip': {
      let text = '【萨尔贡】干员开启技能时，全体【萨尔贡】干员攻击速度提高 {buff0.base_attack_speed}，每次持续 {buff0.base_time} 秒，每层盟约延长 {buff0.time_per_stack} 秒。增益最多叠加 {buff0.max_buff_stack_cnt} 次，各次独立计时。';
      if (has('slow_base')) return text + '达到第二档后，开启技能会在攻击范围内生成流沙。流沙使敌人减速 {slow_base|pct}%，每层加深 {slow_per_stack|pct} 个百分点，最多减速 {slow_max|pct}%。首次等待 {first_trigger_interval} 秒，此后每 {interval} 秒造成 {sargon_power[tile_buff][mag_damage].magic_damage_base} 点法术伤害，每层增加 {sargon_power[tile_buff][mag_damage].magic_damage_per_stack} 点，上限 {sargon_power[tile_buff][mag_damage].magic_damage_max} 点，并束缚 {unmovable_duration} 秒。成员技能期间，范围内流沙的减速效果翻倍，每秒造成 {sargon_power[tile_buff][mag_damage_2].magic_damage_base} 点法术伤害，每层增加 {sargon_power[tile_buff][mag_damage_2].magic_damage_per_stack} 点，上限 {sargon_power[tile_buff][mag_damage_2].magic_damage_max} 点。';
      text += '达到第二档后，每次触发还使攻击力提高 {base_atk|pct}%，与攻速增益同时结束。';
      if (has('filter_item_level')) text += '\n选择娜仁图亚时，开启技能改为提高 {buff1.base_attack_speed} 攻击速度，持续 {buff1.base_time} 秒，每层延长 {buff1.time_per_stack} 秒，最多叠加 {buff1.max_buff_stack_cnt} 次。达到第二档后，施放者向周围八格的干员共享等级不高于 {filter_item_level} 的装备效果，持续 {base_power_time} 秒，每层延长 {power_time_per_stack} 秒。';
      return text;
    }
    case 'victoriaShip': {
      let text = '携带装备的【维多利亚】干员造成 {base_damage_scale|pct}% 的伤害，每层增加 {damage_scale_per_stack|pct} 个百分点。';
      if (has('layer')) text += '每叠加 {layer} 层，获得 {count} 件带随机效果的维式重锤。';
      if (has('share_equip_duration_base')) return text + '达到第二档后，成员开启技能时向周围八格友军共享装备效果，持续 {share_equip_duration_base} 秒，每层延长 {share_equip_duration_per_stack} 秒，上限为 {share_equip_duration_max} 秒。';
      return text + (has('power_atk') ? '达到第二档后，携带装备的成员攻击力提高 {power_atk|pct}%。' : '达到第二档后，成员每携带一件装备，攻击力提高 {atk_normal_equip|pct}%。每件进阶装备再额外提高 {atk_golden_equip|pct}%。');
    }
    case 'kjeragShip': {
      let text = '【谢拉格】干员造成 {base_damage_scale|pct}% 的伤害，对寒冷或冻结目标按 {base_ex_damage_scale|pct}% 计算，每层增加 {ex_damage_scale_per_stack|pct} 个百分点。';
      if (has('layer')) text += '每叠加 {layer} 层，获得 {count} 件谢拉格不融冰。';
      if (has('interval')) return text + '达到第二档后，每 {interval} 秒吹过一阵寒风，使场上敌人寒冷 {base_time} 秒，每层延长 {time_per_stack} 秒。';
      return text + '达到第二档后，开战时召唤雪山巨人，攻击力和生命值随层数提升。雪山形态可以阻挡并造成溅射，攻击冻结目标会造成法术伤害并解除冻结。巨人形态可以移动并进行远程溅射攻击。';
    }
    case 'lateranoShip':
      return '【拉特兰】干员开技能获得的弹药量增加 {base_ammo_percent|pct}%，每层再增加 {ammo_percent_per_stack|pct} 个百分点。达到第二档后，每消耗一发弹药，所有【拉特兰】干员攻击力提高 {atk_per_consume|pct}%，最多提高 {max_atk_for_consume|pct}%。';
    case 'egirShip': {
      let text = '【阿戈尔】干员生命值提高 {base_max_hp|pct}%，每层再提高 {max_hp_per_stack|pct} 个百分点。开战时依次吞噬身前一格的干员，使其失去 {damage_value} 点生命，获得其基础攻击力、阻挡数及等于其阶级的盟约层数。';
      const priority = (bond.desc || '').match(/更靠(左和靠上|下和靠左)/u)?.[1];
      if (priority) text += '成员间先吞噬更靠' + priority + '的干员。';
      return text + (has('switch_cnt_max') ? '达到第二档后，成员首次倒下时可召唤整备区最右侧能部署至该格的【阿戈尔】干员，最多替补 {switch_cnt_max} 名。' : '达到第二档后，前 {max_free_respawn_cnt} 名【阿戈尔】干员首次被击倒时立即复活。');
    }
    case 'siracusaShip': {
      const start = '【叙拉古】干员部署后，攻击速度提高 {base_attack_speed}，每层再提高 {attack_speed_per_stack}。效果持续 {base_duration} 秒，每层延长 {duration_per_stack} 秒。';
      if (has('abnormal_buff_count_limit')) return start + '达到第二档后，每次攻击有 {prob|pct}% 概率附加随机异常状态，持续 {ab_buff_duration_base} 秒，每层延长 {ab_buff_duration_per_stack} 秒，上限 {ab_buff_duration_max} 秒。敌人身上有至少 {abnormal_buff_count_limit} 种异常状态时，每秒对自身及周围造成 {damage_value_base} 点真实伤害，每层增加 {damage_value_per_stack} 点。';
      return start + '达到第二档后，部署时还获得等时长的隐匿。处于隐匿或脱离隐匿后的 {end_duration} 秒内，攻击有 {prob|pct}% 概率造成 {base_damage} 点真实伤害，每层增加 {damage_per_stack} 点，并恐惧目标 {fear} 秒。';
    }
    case 'kazimierzShip': {
      const start = '每部署一名干员，所有【卡西米尔】干员攻击力提高 {atk_when_born|pct}%，持续至战斗结束。加成上限为 {base_max_atk_when_born|pct}%，每层提高上限 {max_atk_when_born_per_stack|pct} 个百分点。';
      if (has('ex_damage_duration')) return start + '达到第二档后，成员开启技能或部署后的 {ex_damage_duration} 秒内，攻击附带攻击力 {ex_atk_scale_base|pct}% 的真实伤害，每层增加 {ex_atk_scale_per_stack|pct} 个百分点，上限为 {ex_atk_scale_max|pct}%。地面成员被击倒时由整备区最右侧的【卡西米尔】干员替补，保留既有盟约激活状态。';
      return start + '达到第二档后，阻挡期间每 {damage_interval} 秒对半径 {range_radius} 格内的敌人造成攻击力 {damage_atk_scale|pct}% 的真实伤害，并晕眩 {stun} 秒。未阻挡时，攻击附带攻击力 {pure_atk_scale|pct}% 的真实伤害。';
    }
    case 'ursusShip':
      return '【乌萨斯】干员攻击力提高 {atk_base|pct}%，每层再提高 {atk_per_stack|pct} 个百分点。生命值提高 {hp_base|pct}%，每层再提高 {hp_per_stack|pct} 个百分点。击倒单位时获得 {temp_bond_stack_cnt} 层临时盟约。达到第二档后，改为获得 {temp_bond_stack_cnt[power]} 层。所受伤害的 {damage_one_minus_base|pct}% 转为持续 {bleed_duration} 秒的生命流失，每层增加 {damage_one_minus_per_stack|pct} 个百分点，比例上限为 {damage_one_minus_max|pct}%。伤害来源倒下时停止流失，被阻挡的敌人每秒受到攻击力 {atk_scale_base|pct}% 的法术伤害，每层增加 {atk_scale_per_stack|pct} 个百分点。';
    case 'iberiaShip':
      return '【伊比利亚】干员或炼金单元造成伤害时，目标每秒受到攻击力 {dot_atk_scale_base|pct}% 的法术伤害，每层盟约增加 {dot_atk_scale_per_stack|pct} 个百分点。持续 {dot_duration} 秒，最多叠加 {dotStackLimit} 次。达到第二档后，这段持续伤害变为 {powerDotMultiplier} 倍，每次命中使移动速度变化 {move_speed|pct}%，持续 {speed_duration} 秒，最多叠加 {max_stack_cnt} 次。命中有 {prob_base|pct}% 概率向半径 {range_radius} 格内的敌人弹射，造成攻击力 {atk_scale|pct}% 的法术伤害，每层盟约增加 {prob_per_stack|pct} 个百分点的弹射概率。';
    case 'lethaniaShip':
      return '【莱塔尼亚】干员和召唤物攻击力提高 {atk_base|pct}%，每层再提高 {atk_per_stack|pct} 个百分点。敌人被击倒时有 {summon_prob_base|pct}% 概率在附近召唤“一个小节”，每层增加 {summon_prob_per_stack|pct} 个百分点，概率上限 {summon_prob_max|pct}%，在场上限 {summon_cnt_max_1} 个。达到第二档后，召唤时有 {big_prob_base|pct}% 概率改为“一个乐部”，每层增加 {big_prob_per_stack|pct} 个百分点，概率上限 {big_prob_max|pct}%。乐部在场时提升成员攻速，召唤物上限提高至 {summon_cnt_max_2} 个。我方干员被击倒时额外召唤“一个小节”。';
    case 'preciShip': {
      const targets = has('silence') ? '高台干员' : '【精准】干员';
      return targets + '攻击力提高 {base_atk|pct}%，每层再提高 {atk_per_stack|pct} 个百分点。达到第二档后，' + (has('silence') ? '高台干员' : '【精准】及所有远程干员') + '的攻击无视 {power_def_penetrate|pct}% 防御力和 {power_magic_resist_penetrate|pct}% 法术抗性。' + (has('silence') ? '攻击还会使目标失去特殊能力 {silence} 秒。' : '');
    }
    case 'swiftShip':
      return '【迅捷】干员技能结束时有 {base_prob|pct}% 概率立即回复 {normal_sp} 点技力。每层增加 {prob_per_stack|pct} 个百分点。达到 {power_bond_stack_cnt} 层后，所有干员技能结束时都有同等概率额外回复 {power_sp} 点技力。';
    case 'skillfulShip':
      return has('price') ? '【灵巧】成员及周围八格的干员攻击速度提高 {base_attack_speed}，每层再提高 {attack_speed_per_stack}。达到 {layer} 层后，每个休整期首次主动刷新，最多 {count} 件装备的单价降至 {price} 资金。' : '【灵巧】成员及周围四格的干员攻击速度提高 {base_attack_speed}，每层再提高 {attack_speed_per_stack}。达到 {power_bond_stack_cnt} 层后，生效范围扩大到周围八格。';
    case 'steadShip':
      return '所有干员生命值提高 {base_max_hp|pct}%，每层再提高 {max_hp_per_stack|pct} 个百分点。达到第二档后，非【坚守】干员所受伤害的 {damage_resistance|pct}% 由场上【坚守】成员平均承担。' + (has('cd_duration') ? '【坚守】成员受到伤害时，向伤害来源返还 {base_damage_value} 点法术伤害，每层增加 {damage_value_per_stack} 点，每 {cd_duration} 秒最多触发一次。目标受到的伤害变为 {damage_scale|pct}%，持续 {weak[limit]} 秒。' : '');
    case 'deputShip':
      return '所有干员防御力提高 {base_def|pct}%，每层再提高 {def_per_stack|pct} 个百分点，再部署时间变化 {respawn_time|pct}%。休整期结束时，所有已激活的盟约增加 {layer} 层。达到第二档后改为增加 {more_layer} 层。';
    case 'visiShip': {
      const reward = '每叠加 {buff0.layer} 层，获得 {buff0.count} 资金。';
      if (has('layer_list.0')) return reward + '首次达到 {layer_list.0} 层和 {layer_list.1} 层时，【远见】干员的购买价格分别再降低 {discount} 资金。';
      if (has('layer1')) return reward + '首次达到 {layer1} 层时，【远见】干员的购买价格降低 {discount} 资金。达到 {layer2} 层后，此折扣扩展至所有干员。';
      if (has('buff2.discount')) return reward + '达到 {buff1.layer} 层时，【远见】干员的购买价格降低 {buff1.discount} 资金。达到 {buff2.layer} 层时，所有干员的购买价格降低 {buff2.discount} 资金。';
      return reward + '首次达到 {buff1.layer} 层后，所有干员的购买价格永久降低 {buff1.discount} 资金。';
    }
    case 'miraShip':
      return '主动刷新调度中心时，有 {baseprob|pct}% 概率使下次刷新免费，每层再增加 {prob|pct} 个百分点。' + (has('count') ? '每叠加 {layer} 层，获得 {count} 资金。' : '达到 {layer} 层后，每次主动刷新时，首个未售出的干员位优先提供与商店等级相同的干员。');
    case 'investShip':
      return '达到 {buff0.layer} 层后，干员的“获得时”特质每次触发 {buff0.count} 次。达到 {buff1.layer} 层后，改为每次触发 {buff1.count} 次。';
    case 'raidShip':
      return (has('no_attack_duration') ? '【突袭】成员技能就绪或 {no_attack_duration} 秒未攻击时，' : '【突袭】成员技能就绪时，') + '若范围内无敌人，立即再部署至地面敌人附近。跃迁期间攻击力提高 {base_atk|pct}%，生命值提高 {base_max_hp|pct}%，攻击速度提高 {base_attack_speed}。每层分别增加 {atk_per_stack|pct} 个百分点攻击、{max_hp_per_stack|pct} 个百分点生命和 {attack_speed_per_stack} 攻速。达到 {power_bond_stack_cnt} 层后，' + (has('power_attack_speed') ? '所有干员攻击速度提高 {power_attack_speed}。' : '所有干员的部署费用变为原来的 {power_cost_scale|pct}%，再部署时间变为原来的 {power_respawn_time|pct}%。');
    case 'indomShip':
      return '地面干员被击倒时，有 {base_prob|pct}% 概率立即重新部署，每层增加 {prob_per_stack|pct} 个百分点。达到第二档后，任一地面干员被击倒都会使场上所有干员回复 {sp} 点技力。';
    case 'maniShip':
      return '场上已有成员的各核心盟约激活人数增加 {count} 名。【调和】干员也享受已激活核心盟约的效果。';
    case 'emptyShip':
      return '所有干员受到的物理和法术伤害减少 {damage_resistance|pct}%。' + (has('damage_scale_normal') ? '【协防】干员造成 {damage_scale_normal|pct}% 的伤害，精锐【协防】干员造成 {damage_scale_extra|pct}% 的伤害。' : '');
    case 'soloShip':
      return '【独行】干员攻击力提高 {atk|pct}%，生命值提高 {max_hp|pct}%，初始技力增加 {sp} 点。';
    case 'suntShip':
      return '精锐干员攻击力提高 {power_atk|pct}%。达到第二档后，精锐干员施放技能所需技力变为原来的 {sp_ratio|pct}%。';
    case 'docShip':
      return '【聚合】成员范围内的友方单位每秒恢复相当于其攻击力 {heal_base|pct}% 的生命及 {ep_heal_base|pct}% 的元素损伤。每层分别提高 {heal_per_stack|pct} 和 {ep_heal_per_stack|pct} 个百分点。达到第二档后，范围内干员获得 {damage_res_base|pct}% 庇护，每层再增加 {damage_res_per_stack|pct} 个百分点。';
    case 'arcaneShip':
      return has('magic_res_add') ? '【奥术】成员造成伤害时，追加攻击力 {atk_base|pct}% 的法术伤害，每层增加 {atk_per_stack|pct} 个百分点。达到第二档后，场上敌人每次受击法术抗性变化 {magic_res_add}。累计变化下限为 {magic_res_max_base}，每层再变化 {magic_res_max_per_stack}，最低 {magic_res_max_min}。成员攻击范围内的敌人失去隐匿。' : '【奥术】成员造成法术伤害时，使目标受到的法术伤害变为 {base_damage_scale|pct}%，每层增加 {damage_scale_per_stack|pct} 个百分点，持续 {weak_duration} 秒。达到第二档后，对生命低于 {hp_ratio|pct}% 的敌人施加的伤害倍率再乘以 {power_weak_scale}。';
    default:
      throw new Error('Missing alliance bond description for ' + id);
  }
}

export function activationDescription(bond) {
  const name = '【' + bond.name + '】';
  if (bond.maxCount != null) return '场上有 {threshold1} 至 {maxCount} 名不同的' + name + '干员时生效。';
  const who = bond.countMode === 'BOARD_ALL_CHESS' ? '场上的精锐干员' : (bond.countMode === 'BOARD_AND_DECK' ? '场上和整备区' : '场上') + '不同的' + name + '干员';
  const gates = bond.thresholds.map((_, index) => '{threshold' + (index + 1) + '}').join('、');
  return who + '达到 ' + gates + ' 名时' + (bond.thresholds.length > 1 ? '依次解锁各档效果。' : '激活盟约。');
}

export function effectDescription(bond, fields, prefix = '') {
  const byName = new Map();
  for (const field of fields) {
    const key = field.key.slice(prefix.length);
    byName.set(key, field);
    // Source names are qualified with their buff index. Nested blackboards also carry the game effect name.
    // A shared leaf is only used unqualified when its first occurrence is the intended one.
    for (const suffix of [key.split('.').at(-1), key.slice(key.indexOf('.') + 1), key.split('eff_').at(-1)]) {
      if (!byName.has(suffix)) byName.set(suffix, field);
    }
  }
  const template = mechanics(bond.bondId, name => byName.has(name), bond);
  return template.replace(/\{([^{}|]+)(\|(?:pct|gain))?\}/g, (_, name, format = '') => {
    const field = byName.get(name);
    if (!field) throw new Error('Unknown alliance description field ' + bond.bondId + '/' + prefix + name);
    return '{' + field.key + format + '}';
  });
}
