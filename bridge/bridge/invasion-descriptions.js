// Each line is the effect of one activation tier. Names between braces match the editable battle parameters.
const tiers = {
  mon_main_yan: [
    '本回合前 {artifactLimit1} 个由本席炎怪死亡生成的器物移速 +{movePct1}%，持续 {moveSeconds1} 秒。生成时，{radius} 格内本席炎怪造成的伤害 +{damagePct1}%，持续 {damageSeconds1} 秒。重复获得时刷新持续时间。',
    '器物数量提高到 {artifactLimit2} 个，移速 +{movePct2}%，持续 {moveSeconds2} 秒。附近炎怪增伤 +{damagePct2}%，持续 {damageSeconds2} 秒。',
  ],
  mon_main_seaborn: [
    '本席所有海嗣造成伤害时附带攻击力 {neuralPct}% 的神经损伤。海嗣引发神经爆发的真实伤害和眩晕时长各提高 {burstPct1}%。',
    '海嗣被击倒时沿原路线分裂出 {splitCount} 个子体，子体无法再次分裂。神经爆发的真实伤害和眩晕时长各提高 {burstPct2}%，附加神经损伤仍为攻击力的 {neuralPct}%。',
  ],
  mon_main_slug: ['每个在场的源石虫单位增加 {extraPerUnit1} 只怪物。', '每个源石虫单位增加 {extraPerUnit2} 只怪物，取最高档。'],
  mon_main_court: [
    '本席萨卡兹首次命中每名干员时标记其 {markSeconds} 秒。标记期间受到本席萨卡兹的物理和法术伤害 +{damagePct1}%。每名干员每回合触发一次。',
    '标记期间受到的伤害加成提高到 {damagePct2}%。',
  ],
  mon_main_decay: [
    '本席枯朽怪及其重生造物位于源石污染区，或与另一只同席大君之触、大君之赐相距 {radius} 格以内时，普攻附带攻击力 {decayPct1}% 的凋亡损伤。',
    '附加凋亡损伤提高到攻击力的 {decayPct2}%。',
  ],
  mon_main_reunion: [
    '同席整合运动的近战怪与远程怪相距 {radius} 格以内时，近战怪受到的伤害 −{reductionPct1}%，远程怪攻击力 +{attackPct1}%。',
    '近战怪受到的伤害 −{reductionPct2}%，远程怪攻击力 +{attackPct2}%。',
  ],
  mon_main_drone: [
    '本席每个红门每回合最先入场的 {gateLimit} 架无人机获得 {shieldPct1}% 最大生命的护盾，持续 {shieldSeconds} 秒。有护盾时，能选中它的远程干员在无人机中优先攻击它。',
    '护盾提高到最大生命的 {shieldPct2}%。',
  ],
  mon_main_witchking: [
    '本席首只乐团怪入场 {firstDelay} 秒后，圆号手和鼓手进入激昂变奏，管乐家进入沉郁变奏，持续 {variationSeconds1} 秒。每席每回合最多发动 {variationLimit1} 次。鼓手作用半径 {drumRange} 格，同一干员每次变奏最多被眩晕一次。',
    '变奏持续 {variationSeconds2} 秒，每席每回合最多发动 {variationLimit2} 次。同一场战斗的变奏间隔为 {repeatDelay} 秒。',
  ],
  mon_main_phantasm: [
    '干员受本席假想敌的寄生、毒雾、降攻速、减阻挡或禁疗影响时，被另一种本席假想敌命中会额外受到攻击力 {damagePct1}% 的法术伤害。每名干员每 {cooldown} 秒可触发一次。',
    '额外法术伤害提高到攻击力的 {damagePct2}%。',
  ],
  mon_main_infection: [
    '感染怪倒下时，以所在格为中心、沿横纵方向 {radius} 格内留下持续 {duration} 秒的污染。每秒造成死者攻击力 {damagePct1}% 的法术伤害，重叠区域取最高伤害。',
    '每秒伤害提高到死者攻击力的 {damagePct2}%。',
  ],
  mon_main_abyss: ['{radius} 格内每有一种其他同席深池怪，自身防御 +{defensePct1}%，最多计算 {speciesLimit} 种。', '每种提供的防御加成提高到 {defensePct2}%。'],
  mon_minor_snow: ['本席每种雪怪首次命中每名干员时施加 {coldSeconds} 秒寒冷，不同雪怪连续命中可触发冻结。'],
  mon_minor_special: [
    '特殊怪物全属性在回合加成结算后再乘 {statMultiplier1} 倍（提升 {statMultiplier1|gain}%）。被干员方击倒后，三阶、四阶、六阶分别给予击倒者 {coins3}、{coins4}、{coins6} 金币。',
    '全属性倍率为 {statMultiplier2} 倍（提升 {statMultiplier2|gain}%），击倒金币按同一等阶表发放。',
  ],
  mon_minor_carnival: ['狂欢怪首次退出隐匿或节日气球被击倒时，{radius} 格内同席怪物攻速 +{attackSpeed}，持续 {duration} 秒。每席每 {cooldown} 秒触发一次。'],
  mon_minor_sankta: ['首次解除恐惧或首次消耗弹药时，自身移速 +{movePct1}%，攻速 +{attackSpeed1}，持续 {duration} 秒。', '移速 +{movePct2}%，攻速 +{attackSpeed2}。'],
  mon_minor_theater: ['本席首只剧场怪命中干员或被其阻挡时，在目标所在格及横纵方向 {radius} 格内生成摄影区，持续 {duration1} 秒。区内干员受到本席剧场怪的神经损伤 +{neuralPct1}%。', '摄影区持续 {duration2} 秒，神经损伤加成提高到 {neuralPct2}%。'],
  mon_minor_prisoner: ['囚犯解放所需攻击次数 −{fewerAttacks1}，最低 {minimumAttacks} 次。', '所需次数 −{fewerAttacks2}，最低 {minimumAttacks} 次。解放时回复 {healPct}% 已损失生命。'],
  mon_minor_arc: ['入场后前 {guardHits} 次受击的伤害 −{reductionPct}%，这些攻击附带的推拉距离 −{shiftReductionPct}%。'],
  mon_minor_visitor: ['本席首只访问团怪倒下时，在自身所在格及横纵方向 {radius} 格内留下持续 {duration1} 秒的封冻区。区内同席访问团防御 +{defensePct1}%，法抗 +{resistance1}。', '封冻区持续 {duration2} 秒，防御 +{defensePct2}%，法抗 +{resistance2}。'],
  mon_minor_rhine: ['每只莱茵生命怪首次受到物理或法术伤害后，对该类伤害获得 {reductionPct1}% 减伤，持续 {duration1} 秒。', '减伤提高到 {reductionPct2}%，持续 {duration2} 秒。'],
  mon_minor_knight: ['本席首只骑士团怪倒下时，其余在场骑士回复 {healPct}% 最大生命，在 {focusSeconds} 秒内优先攻击可选目标中攻击力最高的干员。'],
  mon_minor_water: ['水羁绊成员普攻附带攻击力 {erosionPct1}% 的侵蚀损伤。', '侵蚀损伤提高到攻击力的 {erosionPct2}%。本席水怪触发侵蚀爆发时，目标附近 {radius} 格内同席水怪移速 +{movePct}%，持续 {duration} 秒。'],
  mon_minor_pathfinder: ['每只寻路者首次耗尽弹药后，经过 {reloadDelay1} 秒补充 {reloadCount} 发。战线推进者首次被阻挡后的首击伤害 +{damagePct1}%。', '弹药等待时间为 {reloadDelay2} 秒，战线推进者首击伤害 +{damagePct2}%。'],
  mon_sub_special: ['首次受到眩晕、冻结或束缚时，控制持续时间 −{reductionPct1}%。', '控制持续时间 −{reductionPct2}%。'],
  mon_sub_fly: ['连续 {delay} 秒未受击时，移速 +{movePct1}%。受击后重新计时。', '移速加成提高到 {movePct2}%。'],
  mon_sub_times: ['自身及原生器物、傀儡按受击次数结算时，需多承受 {extraHits1} 次有效伤害。', '需多承受 {extraHits2} 次有效伤害。'],
  mon_sub_element: ['原生能力施加的元素损伤 +{elementPct1}%。', '元素损伤加成提高到 {elementPct2}%。'],
  mon_sub_dot: ['原生持续伤害每次结算时伤害 +{damagePct1}%。', '持续伤害加成提高到 {damagePct2}%。'],
  mon_sub_invisible: ['每次进入或退出隐匿时，对周围 {radius} 格（含对角）内每个敌方单位造成攻击力 {damagePct1}% 的伤害，伤害类型沿用普攻。入场自带隐匿也会触发。', '每次触发造成攻击力 {damagePct2}% 的伤害。'],
  mon_sub_reflection: ['折射生效期间，首次遭受法术伤害时使攻击者攻速 −{attackSpeed1}，持续 {duration} 秒。同一干员每 {cooldown} 秒最多触发一次，降速取最高值。', '攻速降低幅度提高到 {attackSpeed2}。'],
  mon_sub_critic: ['对生命低于 {hpPct}% 的干员造成的物理和法术伤害 +{damagePct1}%。', '伤害加成提高到 {damagePct2}%。'],
  mon_sub_reborn: ['原生重生单位，以及分裂或死亡召唤产生的子怪，每秒回复 {healPct1}% 最大生命，共回复 {recoveryTicks} 次。', '每秒回复量提高到最大生命的 {healPct2}%。'],
};

export function invasionDescriptionTemplate(id) {
  return tiers[id].map((line, index) => '【{threshold' + (index + 1) + '} 种】' + line).join('\n');
}
