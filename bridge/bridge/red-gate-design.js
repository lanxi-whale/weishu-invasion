import { createHash } from 'node:crypto';
import { gateConversions, relayEffectText } from '../game/shared/redGateLinks.js';
import { gateBonds } from './red-gate-bonds.js';
import { traitRows } from './red-gate-traits.js';

const conditions = {
  depart: '倒下或被同门的死魂灵带走', child: '召出小怪', relay: '成功接力并进场', hurt: '受到伤害', death: '倒下', hit: '命中干员',
  walk2: '走满2格', walk3: '走满3格', blocked: '被挡住', low: '生命降到一半或更低且没倒下',
};
const training = {
  hp: ['生命上限', '%', 3, 5, 32], atk: ['攻击', '%', 3, 5, 30], def: ['防御', '', 20, 34, 210],
  res: ['法抗', '', 1, 2, 12], aspd: ['攻速', '', 2, 4, 23],
};
const receivers = {
  next: '同门下一个单位', next2: '同门往后数第2个单位', backPair: '同门紧跟着的两个单位',
  prev: '同门上一个单位', both: '同门前后各一个单位', same: '与自己同时进门的另一组',
  last: '同门最后一个单位', first: '同门第一个单位', mirror: '对门同号的单位',
  otherFirst: '对门第一个单位', otherLast: '对门最后一个单位', otherNext: '对门比自己大一号的单位',
  otherPair: '对门前两个单位', groundNext: '同门排在自己后面的第一个地面单位',
  groundPrev: '同门排在自己前面最近的地面单位', rangedNext: '同门排在自己后面的第一个远程单位',
  absorb: '同门上一个单位',
};
function relayWords(to, effect, n) {
  if (to === 'absorb') {
    const prev = receivers.prev;
    if (effect === 'pulse') return '自己每秒回血，回复量为' + prev + '生命上限的' + Number(n)/10 + '%，最多80点';
    if (effect === 'shadow') return '自己增加攻击力，数值等于' + prev + '防御的' + n + '%';
    const stat = { def:'防御', atk:'攻击力', hp:'生命上限', res:'法抗' }[effect];
    if (stat) return '自己增加' + stat + '，数值等于' + prev + stat + '的' + n + '%';
    return null;
  }
  const effectText = relayEffectText(effect,n);
  if (effectText) return receivers[to] + ' · ' + effectText;
  return null;
}

const targets = {
  child: '第一只小怪', weak: '同门其他单位里血条最短的一只', caster: '打伤它的干员',
  ring: '周围1.6格内最多3名干员', target: '命中的干员', frail: '两门其他单位里剩余生命最少的一只',
  line: '目标和同一行离目标最近的另一名干员', self: '自己', far: '目标周围2.5格内离这只怪最远的干员',
  splash: '目标周围1.4格内最多3名干员', cross: '周围1格内的干员', sameLaneWard: '同门最近的两个其他单位各有一只怪',
  chain: '目标周围3格内最多3名干员', nearest: '3格内最近的干员', secondary: '目标周围2格内最近的另一名干员',
  allies: '周围2格内同门其他单位的怪（最多3只）', killer: '击倒它的干员', fan: '3格内最近的3名干员',
  lowRes: '两门其他单位里法抗最低的一只', strong: '攻击力最高的干员',
  frailOp: '血量百分比最低的干员', lowDef: '两门其他单位里防御最低的一只', tank: '生命上限最高的干员',
};
const actions = {
  haste: '移速提高N%，持续4秒', atk: '攻击力提高N%，持续4秒',
  mirror: '受到真实伤害，数值等于这只怪本次掉血的N%，最多为这只怪攻击力的2倍',
  slow: '攻速降低N点，持续4秒',
  missing: '受到真实伤害，数值为自己已损失生命的N%，最多为这只怪攻击力的80%',
  resDown: '法抗降低N点，持续4秒', ward: '获得护盾，能挡住自身生命上限N%的伤害，持续6秒',
  armorStrike: '受到这只怪防御力N%的真实伤害', lostHeal: '回复已损失生命的N%',
  shred: '防御降低N%，持续4秒', arts: '受到这只怪攻击力N%的法术伤害',
  heal: '回复生命上限的N%', silenceAtk: '攻击力降低N%，持续4秒', bleed: '受到的法术伤害增加N%，持续4秒',
  dodge: '受到的物理伤害减少N%，持续4秒', burn: '连续3秒，每秒受到这只怪攻击力N%的法术伤害',
  spellBlade: '受到法术伤害，数值等于这只怪法抗的N倍',
  momentum: '受到物理伤害。这只怪连续走过的每格造成其攻击力N%的伤害，最多算4格',
  siphon: '被这只怪偷走最多N点法抗，持续4秒',
  magicRun: '受到法术伤害。这只怪走过的每格造成其攻击力N%的伤害，最多算4格',
  heavy: '受到物理伤害，伤害为这只怪攻击力的N%加上该干员防御的一半',
  drain: '受到这只怪攻击力N%的法术伤害。干员掉多少血，这只怪就回多少血',
  delay: '在1秒后受到这只怪攻击力N%的法术伤害',
  blood: '受到法术伤害，数值为这只怪已损失生命的N%，最多为这只怪攻击力的1.5倍',
  stagger: '眩晕N秒', arcane: '受到的法术伤害减少N%，持续4秒', weak: '攻击力降低N%，持续5秒',
  aspd: '攻速提高N点，持续5秒', cover: '受到的伤害减少N%，持续4秒', phys: '受到这只怪攻击力N%的物理伤害',
  mend: '连续3秒，每秒回复生命上限的N%', chill: '攻击间隔延长N%，持续5秒',
  frenzy: '攻击力提高N%，攻速提高N点，持续4秒', volley: '连续受到3次物理伤害，每次为这只怪攻击力的N%',
  harden: '防御提高N%，持续5秒', armorHeal: '回复生命，回复量为这只怪防御的N%',
  guard: '受到的物理和法术伤害都减少N%，持续5秒',
  expose: '受到的物理伤害增加N%，持续4秒', shatter: '受到这只怪攻击力N%的物理伤害。干员处于寒冷或冻结时，改成真实伤害',
  healCut: '受到的治疗减少N%，持续5秒', siphonAtk: '被这只怪偷走N%的攻击力，持续4秒',
  pierce: '受到自身防御N%的真实伤害', distance: '受到物理伤害。和这只怪相距每格，伤害增加其攻击力的N%，最少算1格，最多算4格',
  residue: '失去最多N点法抗，转给两门其他单位里法抗最低的一只怪，持续4秒',
  reprise: '受到这只怪攻击力N%的物理伤害，再加上自己已损失生命的12%。后者最多为这只怪攻击力的一半',
  countershot: '受到这只怪攻击力N%的真实伤害，再加上自己已损失生命的10%。后者最多为这只怪攻击力的一半',
  spore: '如果在6秒内倒下，周围1.6格内的干员受到的法术伤害提高N%，持续5秒',
  rope: '攻速降低N点，持续4秒。如果正挡住至少两只怪，还会眩晕1秒',
  magazine: '额外受到一次物理伤害。取这只怪与对门第一个能攻击的单位中较高的攻击力，乘以N%',
  glide: '移速提高N%，持续4秒。前1.2秒不会被挡住',
  disarm: '在N秒内不能普通攻击，也不能普通治疗',
  glare: '攻速降低N点，持续4秒。如果镜眼还有折射，再降低相当于镜眼法抗一半的攻速',
  ambush: '受到这只怪攻击力N%的物理伤害。同门上一个单位是深池伙友卫队时，改成真实伤害',
  adapt: '接下来6秒受到的同类伤害减少N%',
};

function parseTrait(old, row, families) {
  const [, name, role, trainingKey, support, combat] = row;
  const [when, stat] = trainingKey.split('.');
  const [label, unit, base, linked, cap] = training[stat];
  const lesson = { when, stat, label, unit, base, linked, cap, condition: conditions[when] };
  const [to, effect, amt] = support.split('.');
  const [trigger, target, action, magnitude] = combat.split('.');
  if (![conditions[when], receivers[to], conditions[trigger], targets[target], actions[action]].every(Boolean)) {
    throw new Error('Unrecognized gate action: ' + name);
  }
  const relay = { to, effect, amount: Number(amt) };
  const skill = { trigger, target, action, amount: Number(magnitude) };
  const supportText = relayWords(to,effect,amt);
  if (!supportText) throw Error('Missing relay description: '+name);
  const cast = actions[action].replaceAll('N', String(['stagger','disarm'].includes(action) ? magnitude / 10 : magnitude));
  const active = old.bonds.map(id => families[id].name).join('」或「');
  const recipient = target === 'target' && trigger === 'blocked' ? '挡住它的干员'
    : target === 'cross' && ['blocked','hit'].includes(trigger) ? '目标和周围1格内的其他干员' : targets[target];
  const waiting = trigger.startsWith('walk') && target !== 'self';
    const start = waiting ? conditions[trigger] + '后，移动中一找到目标就触发'
    : trigger === 'low' ? '生命第一次降到一半或更低且没倒下时'
    : '第一次' + (action === 'adapt' ? '受到物理或法术伤害' : conditions[trigger]) + '时';
  const skillText = trigger === 'child' && target === 'child'
    ? '本组召出的第一只小怪' + cast
    : start + '，' + recipient + cast;
  const growthText = conditions[when] + '后，下回合起' + label + '+' + base + unit + '。激活「' + active
    + '」时改为+' + linked + unit + '。本局上限+' + cap + unit;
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
    const words = extra ? effect + '\n【主小接力】收到加成的单位 · ' + extra[2] + '。' : effect;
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
