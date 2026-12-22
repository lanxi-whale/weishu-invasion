// Numeric effect defaults used by both the 4v4 balance editor and the deterministic battle hooks.
// One value is shared by all active tiers. Two values correspond to the first and second tier.
const parameter = (unit, min, max, step) => (label, ...levels) => ({ label, unit, min, max, step, levels });
const percent = parameter('%', 0, 1000, 0.1);
const limitedPercent = parameter('%', 0, 100, 0.1);
const seconds = parameter('秒', 0.1, 600, 0.1);
const tiles = parameter('格', 0, 30, 0.1);
const tileSteps = parameter('格', 0, 20, 1);
const count = parameter('次', 0, 64, 1);
const creatures = parameter('只', 0, 32, 1);
const points = parameter('点', 0, 1000, 1);

export const invasionEffectParameters = {
  mon_main_yan: {
    artifactLimit: creatures('每席每回合可强化的器物', 6, 10),
    movePct: percent('器物移动速度提升', 30, 45),
    moveSeconds: seconds('器物加速持续时间', 6, 8),
    radius: tiles('友军增伤范围', 2),
    damagePct: percent('附近炎怪造成伤害提升', 15, 25),
    damageSeconds: seconds('友军增伤持续时间', 4, 6),
  },
  mon_main_seaborn: {
    neuralPct: percent('附加神经损伤占自身攻击力', 10),
    burstPct: percent('神经爆发伤害与眩晕时长提升', 20, 50),
    splitCount: parameter('只', 0, 20, 1)('二档每次分裂的子体', 1),
  },
  mon_main_court: {
    markSeconds: seconds('标记持续时间', 5),
    damagePct: percent('对标记目标的物理和法术增伤', 12, 22),
  },
  mon_main_decay: {
    radius: tileSteps('感应大君造物的距离', 1),
    decayPct: percent('附加凋亡损伤占自身攻击力', 12, 22),
  },
  mon_main_reunion: {
    radius: tiles('近战与远程配对距离', 2),
    reductionPct: limitedPercent('近战怪受到伤害降低', 12, 20),
    attackPct: percent('远程怪攻击力提升', 12, 20),
  },
  mon_main_drone: {
    shieldPct: percent('护盾占最大生命', 20, 35),
    shieldSeconds: seconds('护盾持续时间', 6),
    gateLimit: creatures('每席每个红门获盾的无人机', 1),
  },
  mon_main_witchking: {
    firstDelay: seconds('首次变奏前等待', 4),
    repeatDelay: seconds('连续变奏的间隔', 12),
    variationLimit: count('每席每回合变奏上限', 1, 2),
    variationSeconds: seconds('变奏持续时间', 5, 7),
    drumRange: tiles('变奏时鼓手的最低攻击距离', 1.5),
  },
  mon_main_phantasm: {
    damagePct: percent('附加法术伤害占自身攻击力', 25, 45),
    cooldown: seconds('同一干员触发间隔', 6),
  },
  mon_main_infection: {
    duration: seconds('污染持续时间', 4),
    radius: tileSteps('污染从中心延伸的距离', 1),
    damagePct: percent('每秒法术伤害占死者攻击力', 12, 22),
  },
  mon_main_abyss: {
    radius: tiles('友军感应距离', 1),
    speciesLimit: parameter('种', 0, 32, 1)('计入加成的其他物种上限', 2),
    defensePct: percent('每种友军提供的防御力提升', 12, 20),
  },
  mon_minor_snow: {
    coldSeconds: seconds('寒冷持续时间', 3),
  },
  mon_minor_carnival: {
    radius: tiles('友军加速范围', 2),
    attackSpeed: points('友军攻击速度提升', 20),
    duration: seconds('攻速提升持续时间', 4),
    cooldown: seconds('每席触发间隔', 8),
  },
  mon_minor_sankta: {
    movePct: percent('移动速度提升', 15, 25),
    attackSpeed: points('攻击速度提升', 15, 25),
    duration: seconds('加速持续时间', 4),
  },
  mon_minor_theater: {
    radius: tileSteps('摄影区从中心延伸的距离', 1),
    duration: seconds('摄影区持续时间', 5, 8),
    neuralPct: percent('区内目标受到神经损伤提升', 15, 25),
  },
  mon_minor_prisoner: {
    fewerAttacks: count('解放所需攻击次数减少', 1, 2),
    minimumAttacks: parameter('次', 1, 64, 1)('解放所需的最低攻击次数', 1),
    healPct: limitedPercent('二档解放时回复已损失生命', 25),
  },
  mon_minor_arc: {
    guardHits: count('入场后可减伤的受击次数', 3),
    reductionPct: limitedPercent('受到伤害降低', 20),
    shiftReductionPct: limitedPercent('受到推拉距离降低', 25),
  },
  mon_minor_visitor: {
    radius: tileSteps('封冻区从中心延伸的距离', 1),
    duration: seconds('封冻区持续时间', 4, 6),
    defensePct: percent('区内防御力提升', 15, 25),
    resistance: points('区内法术抗性提升', 0, 8),
  },
  mon_minor_rhine: {
    duration: seconds('适应持续时间', 6, 8),
    reductionPct: limitedPercent('对应类型受到伤害降低', 20, 35),
  },
  mon_minor_knight: {
    healPct: limitedPercent('回复量占友军最大生命', 15),
    focusSeconds: seconds('优先攻击高攻击力干员的时长', 4),
  },
  mon_minor_water: {
    erosionPct: percent('附加侵蚀损伤占自身攻击力', 8, 15),
    radius: tiles('二档侵蚀爆发加速范围', 2),
    movePct: percent('二档侵蚀爆发移动速度提升', 20),
    duration: seconds('二档侵蚀爆发加速时长', 4),
  },
  mon_minor_pathfinder: {
    reloadDelay: seconds('弹药耗尽后的补充延迟', 4, 2),
    reloadCount: parameter('发', 0, 64, 1)('一次补充的弹药', 1),
    damagePct: percent('战线推进者首次阻挡攻击增伤', 15, 25),
  },
  mon_sub_special: {
    reductionPct: limitedPercent('首次眩晕、冻结或束缚时长降低', 25, 45),
  },
  mon_sub_fly: {
    delay: seconds('未受击多久后加速', 3),
    movePct: percent('移动速度提升', 15, 25),
  },
  mon_sub_times: {
    extraHits: count('需要额外承受的有效伤害次数', 1, 2),
  },
  mon_sub_element: {
    elementPct: percent('原生元素损伤提升', 15, 25),
  },
  mon_sub_dot: {
    damagePct: percent('原生持续伤害提升', 15, 30),
  },
  mon_sub_invisible: {
    damagePct: percent('隐匿变化时的伤害占自身攻击力', 100, 150),
    radius: tileSteps('周围伤害范围（含对角）', 1),
  },
  mon_sub_reflection: {
    attackSpeed: points('攻击者的攻速降低量', 15, 25),
    duration: seconds('降低攻速持续时间', 3),
    cooldown: seconds('同一干员触发间隔', 6),
  },
  mon_sub_critic: {
    hpPct: limitedPercent('触发增伤的目标生命比例上限', 35),
    damagePct: percent('物理和法术伤害提升', 15, 25),
  },
  mon_sub_reborn: {
    healPct: limitedPercent('每次回复量占最大生命', 4, 7),
    recoveryTicks: count('重生后持续回复次数（每秒一次）', 5),
  },
};

// Spawn payloads contain only overrides for their active tiers. Older replays carry just the tiers.
export function invasionBondValue(unit, id, key) {
  const bonds = unit?.invasionBonds;
  const tier = bonds?.tiers?.[id] ?? 0;
  if (!tier) return 0;
  const custom = bonds.values?.[id]?.[key];
  if (Number.isFinite(custom)) return custom;
  const levels = invasionEffectParameters[id][key].levels;
  return levels[tier - 1] ?? levels[0];
}

export function invasionBondFraction(unit, id, key) {
  return invasionBondValue(unit, id, key) / 100;
}
