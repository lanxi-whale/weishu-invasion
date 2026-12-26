// Shared by the catalogue and the authoritative match planner. A conversion
// is a separate, temporary gift. Never re-enter the handoff from that gift.
export const gateConversions = {
  addon_special: ['cover', 8, '入场前5秒受到的伤害降低8%'],
  addon_fly: ['run', 12, '入场前6秒移速提高12%'],
  addon_times: ['charge', 12, '首次命中后攻速提高12点，持续6秒'],
  addon_element: ['melt', 6, '首次命中使目标法抗降低6点，持续4秒'],
  addon_dot: ['venom', 12, '首次命中使目标每秒受到攻击力12%的法术伤害，共3次'],
  addon_invisible: ['crit', 15, '首次命中追加攻击力15%的真实伤害'],
  addon_reflection: ['shell', 8, '入场获得生命上限8%的护盾，持续6秒'],
  addon_critic: ['bounty', 15, '首次命中追加目标已损生命15%的法术伤害，至多为自身攻击力的80%'],
  addon_reborn: ['surge', 10, '累计行进2格后回复生命上限的10%'],
};
