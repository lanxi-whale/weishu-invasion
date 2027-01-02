// Original invasion rules. All references to a group are to a placed card UID,
// never a count of individual bodies. Older replays use monsterLeaders' legacy rows.
const cards = {
  heavyCover: {
    title: '重盾开路', role: '护盾', targetType: 'gate', cost: 1,
    desc: '选一道红门。第一组地面怪每只获得自身生命上限20%的护盾，紧跟它的下一组每只获得10%。护盾持续8秒。',
    tip: '把血厚的怪排在前面，让需要保护的怪紧跟它。',
  },
  ram: {
    title: '撞开缺口', role: '突进',
    desc: '每道门的第一组地面怪首次被挡时，撞晕阻挡者1.2秒。同门下一组移速提高25%，持续5秒。',
    tip: '把跑得快的怪排在撞阵的怪后面，趁机冲过去。',
  },
  doubleGate: {
    title: '双线合击', role: '输出',
    desc: '两门的1号互相配对，2号也一样。配成对的两组攻击力提高10%。两组同时进门，再各加15点攻速。',
    tip: '先给两道门各放一组，再把同号的进门时间调成金色。',
  },
  coldTide: {
    title: '封路寒潮', role: '控制',
    desc: '同一道门有两组地面怪被挡过，就冻结挡住第二组的干员和他上下左右的干员2秒。每门一次。',
    tip: '把两组地面怪放在同一道门。单组怪再多也只算一组。',
  },
  armorPiercing: {
    title: '破甲信号', role: '辅助',
    desc: '每门第一组远程怪首次打中干员时，让他防御降低20%，持续5秒。对门同号的怪同时加18点攻速，持续6秒。',
    tip: '远程怪排在上门2号时，把主力放在下门2号。',
  },
  highGround: {
    title: '高台补枪', role: '狙击', targetType: 'piece', unitType: 'ranged', cost: 1,
    desc: '选一组远程怪。全组第一次打中干员时，向离目标最近的高台干员补一枪，造成攻击力160%的物理伤害。没有高台干员就打原目标。',
    tip: '选攻击力高的远程怪。补枪整组只打一次。',
  },
  supply: {
    title: '同型补给', role: '招募',
    desc: '偶数回合第一次手动刷新免费。商店第1格优先刷出场上还没升金的同名怪。没有可买的同名怪，就优先刷当前最高阶。',
    tip: '先把想升金的怪放上场，再点刷新。免费次数当回合有效。',
  },
  gateSwap: {
    title: '换道突袭', role: '调度', targetType: 'piece', cost: 0,
    desc: '选一组怪，改走另一道门。如果换门后排在第1，整组进场后6秒内受到的伤害减少20%。',
    tip: '本回合按新顺序重新分配接力。换门不会移动棋盘上的怪。',
  },
  slipstream: {
    title: '潜流脱身', role: '突围', targetType: 'piece', unitType: 'ground', cost: 2, unlockRound: 3,
    desc: '选一组地面怪。全组第一次被挡时，整组立即脱身，1.5秒内不会再被挡。每组只触发一次。',
    tip: '让一组怪一起穿过堵路的重装干员。',
  },
  cocoon: {
    title: '破茧接力', role: '召唤',
    desc: '直接召出或分裂的小怪获得自身生命上限35%的护盾，持续8秒。每组第一次召出小怪时，同门下一组加15点攻速，持续6秒。',
    tip: '会分裂的怪放前面，主力紧跟在它后面。',
  },
  batchAdvance: {
    title: '牵丝并进', role: '调度', targetType: 'pair', cost: 1,
    desc: '按出场顺序选同门两组怪。后一组提前到紧跟前一组出场。排好后，若被拉过来的这组能送出接力，它的攻击力提高15%。',
    tip: '先选领队，再选要拉过来的怪。被拉的怪能给别人加成就能增伤。',
  },
  upgrade: {
    title: '回收改装', role: '成长',
    desc: '合成金卡时，把材料卡的个人成长加在一起，再送一次基础成长。保留到卖出为止，不会超过这张卡的成长上限。',
    tip: '让两张同名卡都上场练一练，再把它们合成金卡。',
  },
  saltErosion: {
    title: '盐潮汲取', role: '续航',
    desc: '每门第一组近战怪首次打中干员时，他受到的治疗减半。对门同号的怪每秒回复自身生命上限的3%。两项都持续6秒。',
    tip: '把需要回血的怪放在近战怪的对门，排在相同的编号。',
  },
  vineRelay: {
    title: '接枝再战', role: '传承',
    desc: '每道门的前两组，第一次有怪倒下时，把这只怪攻击力的20%送给同门下一组，持续8秒。每组只送一次。',
    tip: '同门连放三组，1号能帮2号，2号还能帮3号。',
  },
  shadowRaid: {
    title: '压轴潜行', role: '隐匿',
    desc: '两门都有怪时，组数少的那道门，最后一组隐匿6秒。组数相同就让两门的最后一组各隐匿3秒。被挡就现身。',
    tip: '一门放三组，另一门只放一组，让独自出发的怪隐匿更久。',
  },
  bounty: {
    title: '破城军饷', role: '经济', fromRound: 3,
    desc: '第3回合起，两门都派怪时，只要有一道门的最后一组冲进蓝门，下回合就多得2资金。每回合只领一次。',
    tip: '看单独作战的结果。最后一组只要有一只冲进去就算。',
  },
  pompeii: {
    title: '熔岩传火', role: '增援',
    desc: '每道门的第一组源石虫多带1只。紧跟它的下一组第一次打中干员时，点燃目标3秒，每秒造成攻击力20%的法术伤害。',
    tip: '源石虫后面放攻击力高的怪，火焰伤害会更高。',
  },
};

for (const [kind, row] of Object.entries(cards)) {
  row.kind = kind;
  row.unitOrder = true;
  row.active = !!row.targetType;
  if (row.active) row.unlockRound ??= 1;
  Object.freeze(row);
}
export const unitStrategies = Object.freeze(cards);

export function strategyTerms(s) {
  if (!s.active) return '被动';
  const price = s.cost ? s.cost + '资金' : '免费';
  return (s.unlockRound > 1 ? '第' + s.unlockRound + '回合起 · ' : '') + '备战每回合1次 · ' + price;
}
