// Official status tags follow the combat status catalogue. Plain invasion vocabulary is scoped
// to the revised trait/bond descriptions because names such as 鼓舞 also occur in operator kits.
import { N_ } from '../../../shared/i18n.js';

const definitions = {
  gateEmber: N_('你的另一个单位命中带火种的干员时，火种爆炸，伤到附近的干员。'),
  adjacent: N_('按同一扇门的单位编号找。比如 A02 的上一个是 A01，下一个是 A03。同组怪只占一个号。'),
  opposite: N_('找另一扇门排在同一号的单位。比如 A02 对应 B02，进门时间可以不同。'),
  relay: N_('出发前定好谁帮谁。一个单位里的怪共享加成，同名临时效果只取最强的一个。'),
  together: N_('两组的第一只怪同时进门，才算同时进门。'),
  resist: N_('缩短眩晕、寒冷、冻结等异常状态的持续时间，默认缩短一半。'),
  tremble: N_('被阻挡后无法进行普通攻击。'),
  element: N_('累积对应类型的元素损伤，达到阈值时触发该类型的爆发效果。'),
  protect: N_('受到的物理和法术伤害按效果标明的比例降低。'),
  mark: N_('每层破绽持续 4 秒，各层独立到期。同时达到 8 层时，目标立即被强制击倒。'),
  camera: N_('以目标格为中心的摄影区域。区域内的单位可触发与摄影有关的原生机制和羁绊。'),
  pollution: N_('受源石污染的地块。枯朽前锋在其中改用法术攻击，部分特质和羁绊会在进入该区域时触发。'),
  encourage: N_('怪物暂时提高攻击力。默认提高 12%，持续 4 秒，同名鼓舞不累加。'),
  inspire: N_('获得额外的基础属性加成。同一属性有多个鼓舞时取最高值。'),
  calibration: N_('标记一个地块。相关怪物命中该格或格上的目标时，可触发自身特质或羁绊的追加效果。'),
  ember: N_('覆盖一格的火区，每秒对格内干员造成造火者攻击力一定比例的法术伤害。同席同格只保留一处。'),
  tide: N_('被潮水覆盖的地块。部分海怪进入潮格或在潮格附近攻击时，可触发治疗等效果。'),
  sac: N_('留在地块上的气囊。可由同路的其他原生怪物引爆，对附近干员造成法术伤害，每个气囊只引爆一次。'),
  stun: N_('无法移动、阻挡、攻击或使用技能。'),
  cold: N_('攻击速度降低 30。寒冷期间再次受到寒冷时可转为冻结。'),
  frozen: N_('无法移动、攻击或使用技能。被冻结的怪物法术抗性降低 15。'),
  invisible: N_('未与对手形成阻挡时，无法被对方选为攻击目标。'),
  bind: N_('无法移动，仍可在攻击范围内攻击。'),
  slow: N_('移动速度降低 80%。'),
  sleep: N_('无法行动或阻挡，只有能攻击沉睡目标的效果可以命中。'),
  barrier: N_('先于生命吸收伤害，吸收量耗尽时消失。'),
  fragile: N_('受到的物理和法术伤害按效果标明的比例提高。'),
  shield: N_('每层抵消一次可被护盾阻挡的伤害。'),
};

const official = {
  'ba.buffres': 'resist', 'ba.tremble': 'tremble', 'ba.protect': 'protect',
  'ba.dt.element': 'element', 'ba.dt.apoptosis': 'element', 'ba.dt.apoptosis2': 'element',
  'ba.dt.erosion': 'element', 'ba.dt.erosion2': 'element', 'ba.dt.burning': 'element',
  'ba.dt.burning2': 'element', 'ba.dt.neural': 'element', 'ba.dt.neural2': 'element',
  'ba.inspire': 'inspire', 'ba.stun': 'stun', 'ba.cold': 'cold', 'ba.frozen': 'frozen',
  'ba.invisible': 'invisible', 'ba.root': 'bind', 'ba.sluggish': 'slow', 'ba.sleep': 'sleep',
  'ba.barrier': 'barrier', 'ba.fragile': 'fragile', 'ba.shield': 'shield',
};
const common = { 摄影区域: 'camera', 摄影区: 'camera', 源石污染区: 'pollution', 神经损伤: 'element',
  侵蚀损伤: 'element', 凋亡损伤: 'element', 灼燃损伤: 'element', 元素损伤: 'element' };
const invasion = { ...common, 污染区: 'pollution', 破绽: 'mark', 鼓舞: 'encourage', 校准格: 'calibration',
  校准: 'calibration', 余火: 'ember', 潮痕: 'tide', 潮格: 'tide', 潮水: 'tide', 气囊: 'sac',
  护盾: 'barrier', 寒冷: 'cold', 冻结: 'frozen', 隐匿: 'invisible', 眩晕: 'stun', 晕眩: 'stun' };
// All labels are literal Chinese terms. Prefer the full name over any shorter alias.
const pattern = entries => new RegExp(Object.keys(entries).sort((a, b) => b.length - a.length).join('|'), 'gu');
const redGates = { ...common, 余火: 'gateEmber', 火种: 'gateEmber', 前位: 'adjacent', 后位: 'adjacent',
  上一个单位: 'adjacent', 下一个单位: 'adjacent', 对门同号: 'opposite', 同时进门: 'together',
  对门同位: 'opposite', 接力: 'relay', 同刻: 'together', 护盾: 'barrier', 寒冷: 'cold', 冻结: 'frozen',
  隐匿: 'invisible', 眩晕: 'stun', 晕眩: 'stun' };
const gatePattern = pattern(redGates);
const commonPattern = pattern(common), invasionPattern = pattern(invasion);

export function descriptionSegments(segments, invasionText = false) {
  const names = invasionText === 'red-gates' ? redGates : invasionText ? invasion : common;
  const matcher = invasionText === 'red-gates' ? gatePattern : invasionText ? invasionPattern : commonPattern;
  return segments.flatMap(segment => {
    if (segment.br) return segment;
    if (segment.term) {
      const id = segment.cls.map(tag => official[tag]).find(Boolean);
      return id ? { ...segment, definition: definitions[id] } : segment;
    }
    const parts = [];
    let start = 0;
    for (const match of segment.text.matchAll(matcher)) {
      if (match.index > start) parts.push({ ...segment, text: segment.text.slice(start, match.index) });
      parts.push({ ...segment, text: match[0], definition: definitions[names[match[0]]] });
      start = match.index + match[0].length;
    }
    if (!parts.length) return segment;
    if (start < segment.text.length) parts.push({ ...segment, text: segment.text.slice(start) });
    return parts;
  });
}
