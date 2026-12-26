import { Battle } from '../game_ops/server/sim/Battle.js';
import { GEO } from '../game_ops/shared/constants.js';
import { animOf, flagsOf, shieldView } from '../game_ops/server/sim/snapshot.js';
import { WEAKNESS_KEY, weaknessStacks } from '../game_ops/server/sim/battle/invasionWeakness.js';
import { runtimePortrait } from './balance-lab-data.js';

export const statLabels = Object.freeze({
  maxHp: '生命上限', atk: '攻击力', def: '防御力', res: '法术抗性', aspd: '攻击速度', bat: '基础攻击间隔（秒）',
  interval: '实际攻击间隔（秒）', blockCnt: '阻挡数／所需阻挡数', moveSpeed: '移动速度', massLevel: '重量等级',
  hpRegen: '每秒生命回复', spRecovery: '每秒技力回复', taunt: '嘲讽等级', cost: '部署费用', respawnTime: '再部署时间（秒）',
  rangeRadius: '攻击半径（格）', epResistance: '损伤抵抗', epDamageResistance: '元素抗性', shield: '屏障值', shieldHits: '剩余护盾次数',
  rangeExtend: '攻击范围延伸', blockRadiusScale: '阻挡半径增幅', maxTargets: '额外攻击目标',
  dodgePhys: '物理闪避率', dodgeArts: '法术闪避率', defIgnoreFlat: '无视防御', defIgnorePct: '无视防御比例',
  resIgnoreFlat: '无视法抗', resIgnorePct: '无视法抗比例', dmgDealtMul: '造成伤害倍率', physDealtMul: '物理输出倍率',
  artsDealtMul: '法术输出倍率', dmgTakenMul: '受到伤害倍率', physTakenMul: '承受物理伤害倍率',
  artsTakenMul: '承受法术伤害倍率', trueTakenMul: '承受真实伤害倍率', elemTakenMul: '承受元素损伤倍率',
  elementalTakenMul: '承受元素伤害倍率', healingDealtMul: '治疗量倍率', healingTakenMul: '受治疗量倍率',
  artsAttackAddition: '额外法术攻击', atkScaleMul: '攻击倍率修正', spCostFlat: '技能消耗增减',
  redeployMul: '再部署时间倍率', costMul: '部署费用倍率',
});
const statusNames = {
  stun: '眩晕', freeze: '冻结', cold: '寒冷', slow: '减速', sluggish: '停顿', sleep: '沉睡', disarm: '缴械',
  bind: '束缚', silence: '沉默', fear: '恐惧', tremble: '战栗', levitate: '浮空', groundbind: '缚地',
  attract: '诱导', palsy: '麻痹', fragile: '脆弱', artsFragile: '法术脆弱', physFragile: '物理脆弱',
  elemFragile: '元素脆弱', aspdDown: '攻速降低', defDown: '防御降低', resDown: '法抗降低', weaken: '虚弱',
  unblockable: '无法被阻挡', invulnerable: '无敌', noBlock: '无法阻挡', noHeal: '禁疗', stealth: '隐匿',
  camou: '迷彩', reveal: '反隐', noMove: '无法移动', noSp: '停止回复技力', hitCount: '按受击次数结算',
  hitCountArts: '按法术受击次数结算', untargetable: '不可选中', liftoff: '起飞', float: '近地悬浮',
  resist: '抵抗', taunt: '嘲讽', blockFly: '可阻挡空中敌人', healFree: '禁疗',
  hidden: '隐藏', isolated: '孤立', selfBound: '自缚', stealthOff: '隐匿失效', noDisplace: '位移免疫',
  burnBurst: '灼燃爆发', neuralBurst: '神经损伤爆发', necrosisBurst: '凋亡爆发', apoptosisBurst: '凋亡爆发', erosionBurst: '侵蚀爆发',
};
const invasionNames = {
  'invasionBond:droneShield': '无人机 · 入场屏障', 'invasionBond:witchkingVariation': '巫王乐团 · 变奏',
  'invasionBond:yanArtifact': '炎 · 器物加速', 'invasionBond:yanDamage': '炎 · 友军增伤',
  'invasionBond:reunion': '整合运动 · 近战与远程配对',
  'invasionBond:abyss': '深池 · 防御提升', 'invasion:subFly': '飞行 · 加速', 'invasion:visitorIce': '访问团 · 封冻区',
  'invasion:sanktaRally': '萨科塔 · 集结', 'invasion:carnivalCheer': '狂欢 · 鼓舞', 'invasion:rhineAdaptation': '莱茵生命 · 适应',
  'invasion:knightResolve': '骑士团 · 斗志', 'invasion:waterHaste': '水 · 加速', 'reg:refslow': '折射 · 攻速降低',
};
const nativeNames = {
  'ab:refraction': '折射', 'ab:hitCount': '频次生命', 'ab:barrel': '携带咸鳞汁桶', 'ab:barrelZone': '咸鳞汁区域',
  'ab:confined': '禁锢', 'ab:blade': '携带断刃', 'ab:hitShield': '次数护盾', 'ab:m0barrier': '初始形态屏障',
  'ab:m0': '初始形态', 'boss:eternal': '永久无敌', 'boss:aspd': '攻速修正', 'protect': '庇护',
};
const tileNames = { speedup: '加速地块', infection: '源石地块', smog: '烟雾地块', mire: '泥沼', deepsea: '深水区', airflow: '气流' };
// Keys used by native kits whose application does not include a skill/talent tag. Read the display name
// from the selected body's official record so promotions and modules use the proper name.
const talentSlots = {
  'frostl:bat': 0, 'swllow:wind': 0, 'cammou:sync': 0, 'ctrail:ground': 0, 'bison:self': 0, 'bison:behind': 0,
  'jaksel:talentDodge': 0, 'talent:archet_shield': 1,
};
const moduleKeys = new Set(['frncat:open', 'meteo:pierce', 'jaksel:moduleDodge']);
const previous = Symbol('inspector');
const defaultKeys = ['maxHp', 'atk', 'def', 'res', 'aspd', 'bat', 'interval', 'blockCnt', 'massLevel', 'hpRegen', 'taunt'];
const enemyKeys = ['moveSpeed', 'rangeRadius', 'epResistance', 'epDamageResistance'];
const allyKeys = ['spRecovery', 'cost', 'respawnTime'];

// Skills, talents, native enemy abilities and board effects sometimes write directly to the base body instead
// of adding a buff. Observe those writes only on laboratory units. Kill/retreat/redeployment use the same unit.
function callbackOrigin(battle) {
  for (let i = battle._emitDepth - 1; i >= 0; i--) {
    const owner = battle._frameOwner[i];
    if (owner?.def) return { owner, callback: battle._frameName[i] };
  }
  return {};
}

function observeBase(battle, unit) {
  if (unit[previous]) return;
  const tracking = { initial: { ...unit.base }, direct: new Map(), sources: new WeakMap() };
  unit[previous] = tracking;
  unit.base = new Proxy(unit.base, {
    set(base, key, value) {
      const old = base[key];
      base[key] = value;
      if (Object.is(value, old) || !Number.isFinite(old) || !Number.isFinite(value)) return true;
      const { owner, callback } = callbackOrigin(battle);
      const who = owner ?? unit;
      const skill = callback?.startsWith('skill.') ? who.def.skill?.name : null;
      const label = skill || (who.side === 'enemy' ? '敌人原生能力' : '原生能力');
      const group = 'native:' + who.id + ':' + (skill ?? 'body');
      let row = tracking.direct.get(group);
      if (!row) tracking.direct.set(group, row = { key: group, label, source: who.name, delta: {} });
      row.delta[key] = (row.delta[key] ?? 0) + value - old;
      return true;
    },
  });
}

export class LabBattle extends Battle {
  _makeAlly(...args) {
    const unit = super._makeAlly(...args);
    observeBase(this, unit);
    return unit;
  }

  addBuff(unit, descriptor, observeStealth) {
    const buff = super.addBuff(unit, descriptor, observeStealth);
    if (buff && unit[previous]) {
      const origin = callbackOrigin(this);
      if (origin.owner) unit[previous].sources.set(buff, origin);
    }
    return buff;
  }

  observeEnemies() {
    this.on('deploy', ({ unit }) => { if (unit.side === 'enemy') observeBase(this, unit); }, { priority: 100000 });
  }
}

function effectInfo(unit, buff, data) {
  const { owner, callback } = unit[previous]?.sources.get(buff) ?? {};
  const [family, id, part] = buff.key.split(':');
  const ownKey = unit.def.charId?.endsWith('_' + family);
  const caster = buff.source?.def ? buff.source : owner ??
    (ownKey || ['ab', 'boss', 'trait', 'talent', 'skill'].includes(family) ? unit : null);
  let label = invasionNames[buff.key] ?? null;
  let source = label ? '侵略羁绊' : null;
  if (family === 'bond' || family.startsWith('mon_')) {
    const bond = data.alliance.bonds[id] ?? data.alliance.bonds[id + 'Ship'] ?? data.invasion.bonds[family];
    if (bond) { label = bond.name + (part && statusNames[part] ? ' · ' + statusNames[part] : ''); source = '羁绊'; }
  } else if (family === 'gar') {
    const trait = data.alliance.garrisons[id];
    label = trait?.name ?? trait?.desc ?? '驻防特质';
    source = '驻防特质';
  } else if (family === 'tile' || family === 'terrain') {
    label = tileNames[id] ?? '地形效果';
    source = '地形';
  } else if (family === 'item') {
    // The battle adds #copy or @lend to the concrete record id for stacked or lent grants.
    label = data.equipmentIds.get(id.split(/[#@]/)[0])?.name;
    source = '装备';
  }
  label ??= statusNames[buff.status] ?? statusNames[buff.key] ?? nativeNames[buff.key];
  if (!label && family === 'ab') label = statusNames[id];
  if (!label && (family === 'skill' || buff.tags.includes('skill') || callback?.startsWith('skill.'))) label = caster?.def?.skill?.name;
  if (!label && callback === 'talent.install' && owner?.def?.talents?.length === 1) label = owner.def.talents[0].name;
  if (!label && (buff.key in talentSlots)) label = caster?.def?.talents?.[talentSlots[buff.key]]?.name;
  if (!label && (moduleKeys.has(buff.key) || /module/i.test(buff.key))) label = caster?.def?.raw?.module?.name;
  if (!label && family === 'trait') label = (caster?.def?.raw?.subProfessionName ?? '') + '职业特性';
  if (!label && (family === 'talent' || buff.tags.includes('talent'))) {
    label = caster?.def?.talents?.length === 1 ? caster.def.talents[0].name : '天赋效果';
  }
  // Keep the exact kit key on unnamed effects so two effects from the same source remain distinguishable.
  label ||= (caster?.name ? caster.name + ' · ' : '战斗效果 · ') + buff.key;
  source = caster?.name || source || (buff.source?.name ?? null);
  const flags = Object.entries(buff.flags ?? {}).filter(([, on]) => on).map(([k]) => statusNames[k] ?? k);
  return { key: buff.key, label, source: source ?? '', stacks: buff.stacks, remaining: Number.isFinite(buff.timeLeft) ? buff.timeLeft : null,
    flags, ...(buff.shieldHits ? { shieldHits: buff.shieldHits } : {}) };
}

function numericStats(unit, raw, buffs, cultivation, floor = 0) {
  const stats = unit.calculateStats(buffs, raw, cultivation, floor);
  const extra = unit.side === 'enemy' ? {
    blockCnt: raw.blockWeight ?? unit.blockWeight ?? 1, rangeRadius: raw.rangeRadius ?? 0,
    epResistance: raw.epResistance ?? unit.def.epResistance ?? 0,
    epDamageResistance: raw.epDamageResistance ?? unit.def.epDamageResistance ?? 0,
  } : { cost: Math.max(0, raw.cost * stats.costMul), respawnTime: Math.max(0, raw.respawnTime * stats.redeployMul * (raw.redeployFactor ?? 1)) };
  const shieldHits = buffs.reduce((total, buff) => total + (buff.shieldHits || 0), 0);
  return Object.fromEntries(Object.entries({ ...stats, ...extra, shieldHits }).filter(([key, value]) => key in statLabels && Number.isFinite(value)));
}

const changesBetween = (before, after) => Object.fromEntries(Object.entries(after)
  .filter(([key, value]) => value !== before[key] && Number.isFinite(before[key])).map(([key, value]) => [key, value - before[key]]));

function attackRange(unit, battle) {
  if (unit.side === 'ally') return { grid: unit.liveRangeGrid || unit.rangeGrid || [],
    tiles: (unit.rangeKeys || []).map(k => [Math.floor(k / GEO.COLS), k % GEO.COLS]) };
  const damage = unit.profile?.dmgType ?? unit.def?.dmgType;
  if (unit.profile?.noAttack || damage === 'none') return { mode: 'none' };
  if (damage !== 'heal' && (unit.profile?.melee ?? unit.def?.applyWay === 'MELEE')) return { mode: 'blocker' };
  return { mode: 'radius', radius: Math.max(0, unit.base.rangeRadius + (unit.profile?.rangeBonus?.(battle, unit) || 0)) };
}

export function inspectUnit(unit, meta, data, battle) {
  const tracked = unit[previous];
  let body = { ...(tracked?.initial ?? unit.base), ...meta?.steps[0]?.stats };
  const base = numericStats(unit, body, [], null);
  let last = base;
  const effects = [];
  const observe = (info, after, keep = false) => {
    const changes = changesBetween(last, after);
    if (keep || Object.keys(changes).length) effects.push({ ...info, changes });
    last = after;
  };
  for (const step of meta?.steps.slice(1) ?? []) {
    const { stats, ...info } = step;
    body = { ...body, ...stats };
    observe(info, numericStats(unit, body, [], null));
  }
  const initial = tracked?.initial ?? unit.base;
  body = { ...body, ...initial };
  observe({ key: 'spawn', label: '入场身板', source: unit.name }, numericStats(unit, body, [], null));
  for (const { delta, ...info } of tracked?.direct.values() ?? []) {
    for (const [key, value] of Object.entries(delta)) body[key] = (body[key] ?? 0) + value;
    observe(info, numericStats(unit, body, [], null));
  }
  body = { ...body, ...unit.base, blockWeight: unit.blockWeight, redeployFactor: unit.persist?.redeployMul ?? 1 };
  observe({ key: 'form', label: '当前形态', source: unit.name }, numericStats(unit, body, [], null));
  observe({ key: 'cultivation', label: '练度加成', source: unit.name }, numericStats(unit, body, [], unit.cultMul));
  const active = [];
  const weakness = weaknessStacks(unit, battle.time);
  for (const buff of unit.buffs) {
    if (buff.key === WEAKNESS_KEY) {
      const remaining = buff.data.expiresAt - battle.time;
      if (weakness && remaining > 1e-8) {
        observe({ key: WEAKNESS_KEY, label: '破绽', source: buff.source?.name, remaining }, last, true);
      }
      continue;
    }
    active.push(buff);
    const info = effectInfo(unit, buff, data);
    observe(info, numericStats(unit, body, active, unit.cultMul), !!(buff.visible || buff.status || info.flags.length || buff.shieldHits));
  }
  if (unit.mem.moveSpeedFloor) {
    observe({ key: 'moveFloor', label: '移动速度下限', source: unit.name }, numericStats(unit, body, active, unit.cultMul, unit.mem.moveSpeedFloor));
  }
  const keys = new Set([...defaultKeys, ...(unit.side === 'enemy' ? enemyKeys : allyKeys), ...effects.flatMap(e => Object.keys(e.changes))]);
  const filtered = values => Object.fromEntries([...keys].filter(k => Number.isFinite(values[k])).map(k => [k, values[k]]));
  const name = meta?.record?.name ?? unit.name;
  const oldMax = unit._s?.maxHp ?? unit.base.maxHp;
  // Reading the native lazy getter can rescale HP mid-tick. Project the same pending ratio without changing the battle.
  const ratioPending = unit._dirty && unit.alive && oldMax > 0 && Math.abs(last.maxHp - oldMax) > 1e-9;
  const hp = ratioPending ? Math.max(0, Math.min(last.maxHp, unit.hp * last.maxHp / oldMax)) : unit.hp;
  // Presentation queries must not trigger the sim's lazy HP/maximum-HP reconciliation.
  const sample = Object.create(unit, { s: { value: unit.calculateStats() } });
  const flags = sample.s.flags;
  const target = unit.swingTargets?.[0] ?? unit.blockedBy;
  const statuses = [...new Set(Object.entries(flags).filter(([, on]) => on).map(([k]) => statusNames[k] ?? k))];
  const status = unit.alive ? (unit.hidden ? '隐藏' : unit.blockedBy || unit.blocking?.length ? '阻挡中' : '在场')
    : unit.removeReason === 'leak' ? '已进入目标点' : unit.side === 'ally' && !unit.removed && Number.isFinite(unit.respawnAt) ? '再部署中' : '已退场';
  return {
    id: unit.id, side: unit.side === 'enemy' ? 'monster' : 'operator', kind: unit.kind, name, chessId: meta?.record?.id ?? unit.defId,
    defId: unit.defId, advanced: meta?.advanced ?? !!unit.def?.golden, inputIndex: meta?.inputIndex ?? null,
    spawnRow: meta?.row ?? unit.homeR, spawnCol: meta?.col ?? unit.homeC, dir: unit.dir,
    ...(unit.side === 'enemy' && { nativeAbility: unit.def.raw?.desc ?? '' }),
    ...(unit.invasionBonds?.version && { invasion: {
      uid: unit.invasionBonds.sourceUid, species: unit.invasionBonds.species, gate: unit.invasionBonds.gate,
      tiers: unit.invasionBonds.tiers, growthPoints: unit.invasionBonds.growthPoints,
      ...(unit.invasionBonds.ruleset && { trained: unit.invasionBonds.trained, plan: unit.invasionBonds.plan }),
      trait: meta?.record?.trait || unit.invasionBonds.trait,
    } }),
    ...(unit.kind === 'op' && { items: [...(unit.items || [])] }),
    attackRange: attackRange(unit, battle),
    portraitUrl: (meta?.advanced ? meta.record.advancedPortraitUrl : meta?.record?.portraitUrl) ?? runtimePortrait(unit, data.manifest),
    row: unit.y, col: unit.x, hp, maxHp: last.maxHp, alive: unit.alive, deployed: unit.deployed, status,
    model: { spine: unit.def.spine ?? unit.def.charId ?? unit.defId, avatar: unit.def.avatar,
      anim: animOf(sample, battle.time), flags: flagsOf(sample), shield: shieldView(sample), weaknessStacks: weakness,
      attackAt: Number.isFinite(unit.lastAttackAt) ? unit.lastAttackAt : null,
      form: unit.form ?? null, target: target && { x: target.x, y: target.y },
      face: unit.mem.publishFacing ? unit.facing : null, skillIndex: unit.def.skill?.index,
      motion: unit.motion, sp: unit.skill?.sp ?? 0, spMax: unit.skill?.spCost ?? 0 },
    base: filtered(base), final: filtered(last), effects, statuses, ...(unit.skill?.active ? { activeSkill: unit.def.skill?.name } : {}),
    ...(unit.side === 'ally' && !unit.alive && Number.isFinite(unit.respawnAt) ? { redeployLeft: Math.max(0, unit.respawnAt - battle.time) } : {}),
  };
}
