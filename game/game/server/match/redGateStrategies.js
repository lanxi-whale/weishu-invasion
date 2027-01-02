// One invocation per attacking seat. Resolve the layout before bonds and
// traits. A change to a card's position or size can change BOTH lanes' links.
import { planRedGates } from './gateFormation.js';
import { MONSTER_GATES } from './monsterWave.js';

const ground = s => !s.preview.fly;
const ranged = s => s.attackType === 'RANGED' || s.attackType === 'ALL';
const byTime = (a,b) => a.time - b.time;
const isSlug = s => s.invasionBonds.members.includes('mon_v2_slug');

function reposition(rows, kind, target) {
  if (!target) return rows;
  if (kind === 'gateSwap') {
    return rows.map(s => {
      if (s.uid !== target.uid) return s;
      const gate = s.preview.gate === 'upper' ? 'lower' : 'upper';
      return { ...s, preview: { ...s.preview, gate, start: [...MONSTER_GATES[gate === 'upper' ? 0 : 1]] },
        invasionBonds: { ...s.invasionBonds, gate } };
    });
  }
  if (kind === 'batchAdvance') {
    const idx = rows.findIndex(s => s.uid === target.uid);
    const later = rows.findIndex(s => s.uid === target.otherUid);
    if (idx < 0 || later <= idx || rows[idx].preview.gate !== rows[later].preview.gate) return rows;
    const moved = rows.splice(later,1)[0];
    rows.splice(idx+1,0,{ ...moved, time: rows[idx].time, batch: rows[idx].batch });
  }
  return rows;
}

// Only fresh, unplanned unit waves enter here. Nothing is written to the
// source board, shared leader definitions, or pre-command spawn records.
export function planLeaderUnits(units, strategy, target, round, gd) {
  const { kind, title } = strategy;
  let rows = reposition(units.slice().sort(byTime), kind, target);
  const reinforced = new Set();
  if (kind === 'pompeii') {
    const gates = new Set();
    rows = rows.map(s => {
      if (!isSlug(s) || gates.has(s.preview.gate)) return s;
      gates.add(s.preview.gate);
      reinforced.add(s.uid);
      return { ...s, count: s.count + 1 };
    });
  }
  rows = planRedGates(rows).sort(byTime);
  const groups = new Map();
  for (const s of rows) {
    if (!groups.has(s.uid)) groups.set(s.uid, s);
  }
  const slots = [...groups.values()];
  const plan = s => s.invasionBonds.plan;
  const mark = (s, text, extra = {}) => {
    if (s) plan(s).leader = { kind, title, text, ...extra };
  };
  // Record both endpoints in the existing jump list, even when the benefit
  // will only be paid by a hit, death, or other in-battle event.
  function link(from, to, text) {
    if (!from || !to || from.uid === to.uid) return;
    const name = title;
    plan(from).outgoing.push({ uid: to.uid, name, text, leader: true });
    plan(to).incoming.push({ uid: from.uid, name, text, leader: true });
  }
  const lanes = ['upper','lower'].map(gate => slots.filter(s => s.preview.gate === gate));
  for (const [i,lane] of lanes.entries()) {
    if (!lane.length) continue;
    const other = lanes[1-i], gate = lane[0].preview.gate;
    const front = lane.find(ground), last = lane.at(-1);
    const next = s => s && groups.get(plan(s).next);
    const mirror = s => s && groups.get(plan(s).mirror);
    const chosen = target && lane.find(s => s.uid === target.uid);
    switch (kind) {
      case 'heavyCover': {
        if (!front || target?.gate !== gate) break;
        mark(front,'进场获得生命上限20%的护盾，持续8秒。',{ shield:20 });
        mark(next(front),'跟在重盾后面。进场获得生命上限10%的护盾，持续8秒。',{ shield:10 });
        break;
      }
      case 'ram': {
        if (!front) break;
        mark(front,'首次被挡，撞晕阻挡者1.2秒。');
        link(front,next(front),'首次被挡后，下一组移速提高25%，持续5秒。');
        break;
      }
      case 'doubleGate': {
        for (const s of lane.slice(0,2)) {
          const mate = mirror(s);
          if (!mate) continue;
          const sync = s.time === mate.time;
          const text = sync ? '同号同时进门。攻击力提高10%，攻速加15点。' : '与对门同号。攻击力提高10%。';
          mark(s,text,{sync});
          link(s,mate,text);
          s.stats.atk *= 1.1;
          if (sync) s.stats.aspd += 15;
        }
        break;
      }
      case 'coldTide': {
        const troops = lane.filter(ground);
        if (troops.length >= 2) for (const s of troops) {
          mark(s,'同门有两组地面怪被挡过，就冻结第二个阻挡者和上下左右的干员2秒。');
        }
        break;
      }
      case 'armorPiercing': {
        const shooter = lane.find(s => ranged(s) && s.stats.atk > 0);
        if (!shooter) break;
        mark(shooter,'首次命中让干员防御降低20%，持续5秒。');
        link(shooter,mirror(shooter),'首次命中后，对门同号的怪加18点攻速，持续6秒。');
        break;
      }
      case 'highGround':
        if (chosen && ranged(chosen) && chosen.stats.atk > 0) {
          mark(chosen,'首次命中时，向离目标最近的高台干员补一枪，造成攻击力160%的物理伤害。没有就打原目标。');
        }
        break;
      case 'gateSwap':
        if (chosen) {
          const head = chosen === lane[0];
          mark(chosen,head ? '换门后排第1，进场后6秒内受到的伤害减少20%。' : '已换门。排到第1才有减伤。',{cover:head ? 20 : 0});
        }
        break;
      case 'slipstream':
        if (chosen && ground(chosen) && round >= strategy.unlockRound) mark(chosen,'首次被挡，整组脱身并在1.5秒内不会被挡。');
        break;
      case 'cocoon':
        for (const s of lane) {
          if (!gd.enemy(s.enemyKey)?.summons?.length) continue;
          mark(s,'召出或分裂的小怪获得生命上限35%的护盾，持续8秒。');
          link(s,next(s),'首次召出小怪后，下一组加15点攻速，持续6秒。');
        }
        break;
      case 'batchAdvance': {
        const pulled = chosen && next(chosen);
        if (!pulled || pulled.uid !== target.otherUid) break;
        const relayed = !!plan(pulled).relayed;
        mark(chosen,'带着下一组提前出场。');
        mark(pulled,relayed ? '被拉到前面并成功接力，攻击力提高15%。' : '已提前出场。送出接力才会加攻击力。',{relayed});
        link(chosen,pulled,'紧跟领队出场。');
        if (relayed) pulled.stats.atk *= 1.15;
        break;
      }
      case 'saltErosion': {
        const melee = lane.find(s => s.attackType === 'MELEE' && s.stats.atk > 0);
        if (!melee) break;
        mark(melee,'首次命中后，目标受到的治疗减半，持续6秒。');
        link(melee,mirror(melee),'首次命中后，对门同号的怪每秒回复3%生命，持续6秒。');
        break;
      }
      case 'vineRelay':
        for (const s of lane.slice(0,2)) {
          if (!next(s)) continue;
          mark(s,'本组第一只倒下时，传出它20%的攻击力。');
          link(s,next(s),'前一组有怪倒下时，获得它20%的攻击力，持续8秒。');
        }
        break;
      case 'shadowRaid':
        if (other.length && lane.length <= other.length) {
          const stealth = lane.length === other.length ? 3 : 6;
          mark(last,'隐匿' + stealth + '秒，被挡就现身。',{stealth});
        }
        break;
      case 'bounty':
        if (other.length && round >= strategy.fromRound) {
          mark(last,'整组有一只进入蓝门，下回合多得2资金。两门合计只领一次。');
          last.invasion = { kind, gate };
        }
        break;
      case 'pompeii': {
        const swarm = lane.find(s => reinforced.has(s.uid));
        if (!swarm) break;
        mark(swarm,'本门第一组源石虫，多带1只。');
        const behind = next(swarm);
        const text = '首次打中干员时点燃3秒，每秒造成攻击力20%的法术伤害。';
        mark(behind,text,{ burn:20 });
        link(swarm,behind,text);
        break;
      }
    }
  }
  return rows;
}
