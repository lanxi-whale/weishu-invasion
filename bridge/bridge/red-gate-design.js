import { createHash } from 'node:crypto';
import { gateConversions } from '../game/shared/redGateLinks.js';
import { gateBonds } from './red-gate-bonds.js';
import { traitRows } from './red-gate-traits.js';

const conditions = {
  depart: '倒下或被同门魂灵拾取', child: '产生原生子体', relay: '成功接力并入场', hurt: '受到伤害', death: '倒下', hit: '命中干员',
  walk2: '累计行进2格', walk3: '累计行进3格', blocked: '被阻挡', low: '生命跌至半血且存活',
};
const training = {
  hp: ['生命上限', '%', 3, 5, 32], atk: ['攻击', '%', 3, 5, 30], def: ['防御', '', 20, 34, 210],
  res: ['法抗', '', 1, 2, 12], aspd: ['攻速', '', 2, 4, 23],
};
const receivers = {
  next: '同门后位', next2: '同门后第2位', backPair: '同门后两位', prev: '同门前位', both: '同门前后各一位',
  same: '同刻入门的其他卡', last: '同门末位', first: '同门首位', mirror: '对门同位',
  otherFirst: '对门首位', otherLast: '对门末位', otherNext: '对门比自己晚一位的卡',
  otherPair: '对门前两位', groundNext: '同门身后首张地面卡', groundPrev: '同门身前最近的地面卡',
  rangedNext: '同门身后首张远程卡', absorb: '同门前位',
};
const benefits = {
  pulse: '每秒回复同门前位生命上限的N‰，最多80点', shadow: '将同门前位防御的N%转为自身额外攻击',
  def: '防御+N', aspd: '攻速+N', res: '法抗+N', hp: '生命上限+N%', atk: '攻击+N%',
  crit: '首击追加自身攻击N%的真实伤害', melt: '首击降低目标N法抗4秒', cover: '入场5秒内受到的伤害减少N%',
  blade: '获得传递者攻击的N%作为额外攻击', regen: '每秒回复N生命', rangeShot: '首击每格距离追加攻击N%的物理伤害（至多3格）',
  surge: '行进2格后回复N%生命', shell: '获得自身生命上限N%的入场盾6秒', rage: '半血时攻击提高N%持续6秒',
  run: '前6秒移速提高N%', bounty: '首击追加目标已损生命的N%为法术伤害，至多为自身攻击的80%',
  plate: '获得传递者防御的N%作为额外防御', venom: '首击使目标每秒受到攻击N%的法术伤害，共3次',
  charge: '首击后攻速提高N，持续6秒',
};
const targets = {
  child: '首名子体', weak: '同门生命比例最低的其他卡本体', caster: '伤害来源', ring: '周围1.6格内至多3名干员',
  target: '接触目标', frail: '双门当前生命最低的其他卡本体', line: '目标及与其同行最近的另一干员',
  self: '自身', far: '目标周围2.5格内距自己最远的干员', splash: '目标周围1.4格内至多3名干员',
  cross: '中心及十字相邻干员', sameLaneWard: '同门最近的两张其他卡各一只', chain: '目标附近3格内至多3名干员',
  nearest: '3格内最近的干员', secondary: '目标周围2格内最近的另一干员', allies: '2格内最多3只其他卡本体',
  killer: '击倒者', fan: '自身3格内最近的3名干员', lowRes: '双门法抗最低的其他卡本体', strong: '攻击最高的干员',
  frailOp: '生命比例最低的干员', lowDef: '双门防御最低的其他卡本体', tank: '生命上限最高的干员',
};
const actions = {
  haste: '移速+N%，持续4秒', atk: '攻击+N%，持续4秒', mirror: '承受本次实伤N%的真实反伤（至多为攻击力的2倍）',
  slow: '攻速降低N点，持续4秒', missing: '受到已损生命N%的真实伤害（至多为攻击力的80%）',
  resDown: '法抗降低N，持续4秒', ward: '获得自身生命上限N%的盾，持续6秒', armorStrike: '受到施放者防御N%的真实伤害',
  lostHeal: '回复已损生命的N%', shred: '防御降低N%，持续4秒', arts: '受到攻击力N%的法术伤害',
  heal: '回复生命上限的N%', silenceAtk: '攻击降低N%，持续4秒', bleed: '受到的法术伤害增加N%，持续4秒',
  dodge: '所受物理伤害降低N%，持续4秒', burn: '每秒受到攻击力N%的法术伤害，共3次',
  spellBlade: '受到施放者法抗×N的法术伤害', momentum: '按连续行进距离每格受到攻击力N%的物理伤害（最多4格）',
  siphon: '失去N法抗并转给施放者，持续4秒', magicRun: '按累计行进距离每格受到攻击力N%的法术伤害（最多4格）',
  heavy: '受到攻击力N%加目标防御一半的物理伤害', drain: '受到攻击力N%的法术伤害，实伤等量治疗施放者',
  delay: '1秒后受到攻击力N%的法术伤害', blood: '受到施放者已损生命N%的法术伤害（最高为攻击力的1.5倍）',
  stagger: '晕眩N秒', arcane: '所受法术伤害降低N%，持续4秒', weak: '攻击降低N%，持续5秒',
  aspd: '攻速+N，持续5秒', cover: '受到的伤害降低N%，持续4秒', phys: '受到攻击力N%的物理伤害',
  mend: '每秒回复生命上限的N%，共3次', chill: '攻击间隔延长N%，持续5秒',
  frenzy: '攻击与攻速同时提高N%和N点，持续4秒', volley: '受到3段攻击力N%的物理伤害',
  harden: '防御提高N%，持续5秒', armorHeal: '回复施放者防御N%的生命', guard: '物理和法术所受伤害降低N%，持续5秒',
  expose: '受到的物理伤害增加N%，持续4秒', shatter: '受到攻击力N%的物理伤害，若寒冷或冻结则改为真实伤害',
  healCut: '受治疗量降低N%，持续5秒', siphonAtk: '攻击降低N%并转给施放者，持续4秒',
  pierce: '受到目标防御N%的真实伤害', distance: '每格距离受到攻击力N%的物理伤害（至少1格，最多4格）',
  residue: '失去至多N法抗，转给双门法抗最低的其他卡本体，持续4秒',
  reprise: '受到攻击力N%加目标已损生命12%的物理伤害，后者至多为攻击力的50%',
  countershot: '受到攻击力N%加目标已损生命10%的真实伤害，后者至多为攻击力的50%',
  spore: '随身携带朽种，6秒内倒下时令周围1.6格内干员受到的法术伤害增加N%，持续5秒',
  rope: '攻速降低N点，持续4秒。若目标正在阻挡至少两只怪物，再晕眩1秒',
  magazine: '受到攻击力N%的物理追射。对门有会攻击的卡时，改用两者中较高的攻击力',
  glide: '移速提高N%，持续4秒，并在前1.2秒内无法被阻挡',
  disarm: '无法普通攻击或进行普通治疗，持续N秒',
  glare: '攻速降低N点，若镜眼仍有折射，另降低镜眼法抗一半的攻速，持续4秒',
  ambush: '受到攻击力N%的物理伤害，若同门前位是深池伙友卫队，改为真实伤害',
  adapt: '所受同类物理或法术伤害降低N%，持续6秒',
};

function parseTrait(old, row, families) {
  const [, name, role, trainingKey, support, combat] = row;
  const [when, stat] = trainingKey.split('.');
  const [label, unit, base, linked, cap] = training[stat];
  const lesson = { when, stat, label, unit, base, linked, cap, condition: conditions[when] };
  const [to, effect, amt] = support.split('.');
  const [trigger, target, action, magnitude] = combat.split('.');
  if (![conditions[when], receivers[to], benefits[effect], conditions[trigger], targets[target], actions[action]].every(Boolean)) {
    throw new Error('Unrecognized gate action: ' + name);
  }
  const relay = { to, effect, amount: Number(amt) };
  const skill = { trigger, target, action, amount: Number(magnitude) };
  const gift = benefits[effect].replaceAll('N', amt);
  const supportText = to !== 'absorb' ? receivers[to] + gift
    : ['pulse','shadow'].includes(effect) ? gift
    : '自身额外获得同门前位' + ({ def: '防御', atk: '攻击', hp: '生命上限', res: '法抗' })[effect] + '的' + amt + '%';
  const cast = actions[action].replaceAll('N', String(['stagger','disarm'].includes(action) ? magnitude / 10 : magnitude));
  const active = old.bonds.map(id => families[id].name).join('、');
  const recipient = target === 'target' ? (trigger === 'blocked' ? '阻挡者' : '命中的干员') : targets[target];
  const waiting = trigger.startsWith('walk') && target !== 'self';
  const skillText = (waiting ? conditions[trigger] + '后，在行进中首次找到目标时'
    : '首次' + (action === 'adapt' ? '受到物理或法术伤害' : conditions[trigger]) + '时') + '，' + recipient + cast;
  const growthText = conditions[when] + '后，本卡永久' + label + '+' + base + unit + '，' + active
    + (old.bonds.length > 1 ? '任意' : '') + '激活时改为+' + linked + unit + '，上限+' + cap + unit;
  return { id: old.id, unitName: old.unitName, tier: old.tier, bonds: old.bonds, name, role, lesson, relay, skill,
    supportText, skillText, growthText, desc: '【接力】' + supportText + '。\n【' + role + '】' + skillText + '。\n【成长】' + growthText + '。' };
}

export function redGateDesign(previous) {
  const bonds = {}, traits = {};
  // The native Shadowblade has stealth, unlike its partner the refracting guard.
  // Preserve the old membership for archived v2 rooms only.
  const shadow = 'enemy_1175_dushdo_2';
  const from = 'mon_v2_addon_reflection', to = 'mon_v2_addon_invisible';
  for (const [id, old] of Object.entries(previous.bonds)) {
    const key = id.slice('mon_v2_'.length);
    const [name, gatePct, effect] = gateBonds[key];
    const extra = gateConversions[key];
    const words = extra ? effect + '\n【主小接力】接收者' + extra[2] + '。' : effect;
    if (gatePct.length !== old.thresholds.length) throw new Error('Incomplete gate tiers: ' + id);
    bonds[id] = { id, name: old.name, kind: old.kind, thresholds: old.thresholds,
      members: id === from ? old.members.filter(k => k !== shadow) : id === to ? [...old.members, shadow] : old.members,
      parameters: { gatePct }, stageTemplates: gatePct.map(() => words),
      stages: old.thresholds.map((threshold, i) => ({ threshold, name, desc: words.replaceAll('{gatePct}', gatePct[i]) })),
    };
  }
  for (const row of traitRows) {
    const species = 'enemy_' + row[0];
    if (!previous.traits[species] || traits[species]) throw new Error('Unexpected species ' + species);
    const old = previous.traits[species];
    traits[species] = parseTrait(species === shadow ? { ...old, bonds: old.bonds.map(id => id === from ? to : id) } : old, row, bonds);
  }
  if (Object.keys(traits).length !== Object.keys(previous.traits).length) throw new Error('Incomplete gate roster');
  const data = { version: previous.version, ruleset: 'red-gates', summonOnly: previous.summonOnly, bonds, traits };
  return { ...data, revision: createHash('sha256').update(JSON.stringify(data)).digest('hex') };
}
