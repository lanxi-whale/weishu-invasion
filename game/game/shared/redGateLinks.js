// Shared by the catalogue and the authoritative match planner. A conversion
// is a separate, temporary gift. Never re-enter the handoff from that gift.

// Both the combat preview and the full trait use these same player-facing effects.
// "自己" refers to the recipient of the effect.
const relayEffects = {
  def: '防御+N点', aspd: '攻速+N点', res: '法抗+N点', hp: '生命上限+N%', atk: '攻击力+N%',
  crit: '首次命中时，多打一次真实伤害，伤害为攻击力的N%',
  melt: '首次命中时，让目标的法抗降低N点，持续4秒',
  cover: '进场后的5秒内，受到的伤害减少N%',
  blade: '增加攻击力，数值等于送出方攻击力的N%',
  regen: '每秒回复N点生命',
  rangeShot: '首次命中时，每隔1格多打出攻击力N%的物理伤害，最多算3格',
  surge: '走满2格后，回复生命上限的N%',
  shell: '进场时获得护盾，能挡住生命上限N%的伤害，持续6秒',
  rage: '生命降到一半或更低时，攻击力提高N%，持续6秒',
  run: '进场后的6秒内，移速提高N%',
  bounty: '首次命中时，额外造成法术伤害。目标每损失100点生命，就多打N点，最多打出攻击力的80%',
  plate: '增加防御，数值等于送出方防御的N%',
  venom: '首次命中时，让目标连续3秒每秒受到攻击力N%的法术伤害',
  charge: '首次命中后，整组攻速提高N点，持续6秒',
  reunion: '进场时获得N点护盾，持续8秒',
  air: '首次命中时，额外造成攻击力N%的物理伤害',
  hunt: '进场时移速提高N%，被挡住或走满3格后结束',
  deposit: '生命第一次降到40%或更低且没倒下时，回复生命上限的N%',
  firework: '走满1格后，让周围2格内的干员攻击力降低N%，持续4秒',
  ammo: '首次命中时，额外造成攻击力N%的物理伤害',
  bridge: '进场后的4秒内，受到的物理伤害减少N%。走满2格后，回复生命上限的N%',
  wing: '进场时获得护盾，能挡住生命上限N%的伤害，持续5秒',
  duel: '第一次被挡住时，对挡路的干员造成N点真实伤害',
};

export function relayEffectText(kind, n) {
  return relayEffects[kind]?.replaceAll('N', String(n));
}

const link = (kind, n) => [kind, n, relayEffectText(kind,n)];
export const gateConversions = {
  addon_special: link('cover',8),
  addon_fly: link('run',12),
  addon_times: link('charge',12),
  addon_element: link('melt',6),
  addon_dot: link('venom',12),
  addon_invisible: link('crit',15),
  addon_reflection: link('shell',8),
  addon_critic: link('bounty',15),
  addon_reborn: link('surge',10),
};
