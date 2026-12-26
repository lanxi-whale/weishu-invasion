// Resolve the actual post-command departure order. Stat transfers always read the
// trained, round-scaled snapshot, never a previous transfer. This breaks all cycles.
import { gateConversions } from '../../shared/redGateLinks.js';
const MS = s => Math.round(s * 1000);
const uidOf = s => s.invasionBonds?.sourceUid ?? s.uid ?? s.lineup?.uid;
const clamp = (value, hi) => Math.max(0, Math.min(value, hi));
const own = (c, key) => c?.meta.members.includes('mon_v2_' + key);
const power = (c, key) => c?.meta.values?.['mon_v2_' + key]?.gatePct || 0;
const statKey = { hp: 'maxHp', regen: 'hpRecoveryPerSec' };
const label = { maxHp: '生命上限', atk: '攻击', def: '防御', res: '法抗', aspd: '攻速', hpRecoveryPerSec: '每秒回复' };
const value = n => Math.round(n * 10) / 10;
const giftText = {
  crit: '首击追伤N%攻击·真实', melt: '首击降法抗N点4秒', cover: '入场减伤N%·5秒',
  rangeShot: '首击每格追伤N%攻击·至多3格', surge: '走2格回复N%生命', shell: '入场盾N%·6秒',
  rage: '半血攻击+N%·6秒', run: '起步加速N%·6秒', bounty: '首击收割N%已损生命',
  venom: '首击余毒N%攻击×3', charge: '首击攻速+N·6秒', reunion: '合流盾N点·8秒',
  air: '空袭追射N%攻击', hunt: '追迹移速+N%·至多3格', deposit: '四成血回复N%生命',
  firework: '烟花降攻N%', ammo: '圣弹追击N%攻击', bridge: '渡桥物理减伤及回复N%',
  wing: '掠翼盾N%·5秒', duel: '比武真伤N点',
};

export function gateTimeline(wave) {
  const rows = [], simultaneous = new Map(), copies = new Map(), ranks = new Map();
  for (const s of wave) {
    const gate = s.preview?.gate ?? s.gate;
    const uid = uidOf(s);
    for (let i = 0; i < s.count; i++) {
      const ms = MS(s.time + i * (s.interval || 0));
      rows.push({ uid, gate, ms });
      if (!simultaneous.has(ms)) simultaneous.set(ms, new Set());
      simultaneous.get(ms).add(uid);
    }
  }
  // Stable ties follow the spawn array, just like the battle queue. Copies are
  // individually visible, even when an order splits one card into several rows.
  rows.sort((a, b) => a.ms - b.ms);
  return rows.map(row => {
    const { uid, gate, ms } = row;
    const copy = 1 + (copies.get(uid) ?? 0), rank = 1 + (ranks.get(gate) ?? 0);
    copies.set(uid, copy);
    ranks.set(gate, rank);
    return { ...row, rank, copy, first: copy === 1, sync: simultaneous.get(ms).size > 1 };
  });
}

function cardOf(s) {
  const meta = s.invasionBonds, { lesson } = meta.trait;
  const stats = { ...(s.stats || {}) };
  const n = meta.trained || 0, key = statKey[lesson.stat] ?? lesson.stat;
  const gain = lesson.unit === '%' ? (stats[key] || 0) * n / 100 : n;
  if (gain) stats[key] = (stats[key] || 0) + gain;
  const plan = {
    incoming: [], outgoing: [], gifts: {},
    rate: Math.min(Math.max(0, lesson.cap - n), meta.active.length ? lesson.linked : lesson.base),
  };
  return { uid: uidOf(s), ms: MS(s.time), gate: meta.gate, meta, plan, stats, result: { ...stats },
    fly: !!s.preview?.fly, ranged: s.attackType === 'RANGED' || s.attackType === 'ALL',
    grants: new Map(), canAttack: s.attackType !== 'NONE' && stats.atk > 0, hpGain: key === 'maxHp' ? gain : 0 };
}

function describe(from, to, name, text) {
  const incoming = { uid: from.uid, name, text };
  const outgoing = { uid: to.uid, name, text };
  to.plan.incoming.push(incoming);
  if (from !== to) from.plan.outgoing.push(outgoing);
  return [incoming, outgoing];
}

function add(from, to, name, key, n) {
  if (!to || !(n > 0)) return false;
  if (key === 'res') n = Math.min(n, 100 - (to.result.res || 0));
  if (n <= 0) return false;
  to.result[key] = (to.result[key] || 0) + n;
  describe(from, to, name, label[key] + '+' + value(n));
  return true;
}

function gift(from, to, name, kind, amount) {
  if (!to || !(amount > 0)) return false;
  if (!to.canAttack && ['crit','melt','charge','rage','bounty','venom','air','rangeShot','ammo'].includes(kind)) return false;
  const links = describe(from, to, name, giftText[kind].replace('N', value(amount)));
  const higher = amount > (to.plan.gifts[kind] || 0);
  const superseded = higher ? to.grants.get(kind) : links;
  if (superseded) for (const row of superseded) row.replaced = true;
  if (higher) {
    to.plan.gifts[kind] = amount;
    to.grants.set(kind, links);
  }
  // The handoff still succeeded if the card also has a stronger gift.
  // Formation order must not change its eligibility for training or conversion.
  return true;
}

// A direct personal transfer from an active main to a minor (or back) can
// branch through one active addon on either end. No recursive relay or stacking.
function link(from, to) {
  const family = (c, type) => c.meta.active.find(b => b.type === type);
  const a = family(from, 'main') && family(to, 'minor') ? family(from, 'main') : family(from, 'minor');
  const b = a && family(to, a.type === 'main' ? 'minor' : 'main');
  const third = family(from, 'addon') ?? family(to, 'addon');
  if (!a || !b || !third) return;
  const [kind, amount] = gateConversions[third.id];
  gift(from, to, a.name + '×' + b.name + '×' + third.name, kind, amount);
}

function relay(c, lane, other, all, i) {
  const { name, relay: { to, effect, amount } } = c.meta.trait;
  const before = lane.slice(0, i), after = lane.slice(i + 1);
  const selected = {
    prev: [lane[i - 1]], next: [lane[i + 1]], next2: [lane[i + 2]], both: [lane[i - 1], lane[i + 1]],
    first: [lane[0]], last: [lane.at(-1)], mirror: [other[i]], backPair: after.slice(0, 2),
    otherFirst: [other[0]], otherLast: [other.at(-1)], otherNext: [other[i + 1]], otherPair: other.slice(0, 2),
    groundNext: [after.find(u => !u.fly)], groundPrev: [before.findLast(u => !u.fly)],
    rangedNext: [after.find(u => u.ranged)], same: all.filter(u => u.ms === c.ms), absorb: [lane[i - 1]],
  }[to];
  for (const receiver of selected) {
    if (!receiver || receiver === c) continue;
    const [from, into] = to === 'absorb' ? [receiver, c] : [c, receiver];
    const stat = statKey[effect] ?? effect;
    let applied;
    if (effect === 'pulse') {
      applied = add(from, into, name, 'hpRecoveryPerSec', Math.min(80, from.stats.maxHp * amount / 1000));
    } else if (effect === 'shadow') {
      applied = add(from, into, name, 'atk', from.stats.def * amount / 100);
      if (from.meta.species === 'enemy_1174_duholy') into.plan.ambush = true;
    } else if (to === 'absorb') {
      applied = add(from, into, name, stat, (from.stats[stat] || 0) * amount / 100);
    } else if (effect === 'plate' || effect === 'blade') {
      const key = effect === 'plate' ? 'def' : 'atk';
      applied = add(c, into, name, key, c.stats[key] * amount / 100);
    } else if (label[stat]) {
      applied = add(c, into, name, stat, stat === 'maxHp' || stat === 'atk' ? into.stats[stat] * amount / 100 : amount);
    } else {
      applied = gift(c, into, name, effect, amount);
    }
    if (applied) {
      c.plan.relayed = true;
      link(from, into);
    }
  }
}

function bondLayout(c, lane, other, all, i) {
  const { plan, stats: s } = c, head = lane[0], tail = lane.at(-1);
  const next = lane[i + 1], prev = lane[i - 1], mirror = other[i], after = lane.slice(i + 1);
  const pct = key => power(c, key);
  const first = key => lane.find(u => power(u, key)) === c;
  plan.index = i + 1;
  if (prev) plan.prev = prev.uid;
  if (next) plan.next = next.uid;
  if (mirror) plan.mirror = mirror.uid;
  if (c.meta.trait.skill.action === 'magazine') {
    const donor = other.find(u => u.canAttack);
    if (donor) {
      plan.magazine = donor.stats.atk;
      describe(donor, c, c.meta.trait.name, '追射可借用攻击' + value(plan.magazine));
    }
  }
  if (pct('yan') && next) {
    const seal = s.def * pct('yan') / 100 + s.res;
    add(c, next, '炎', 'def', seal);
    if (own(next, 'yan')) add(c, next, '炎', 'atk', seal);
  }
  if (pct('seaborn') && mirror) {
    const gap = mirror.stats.maxHp - s.maxHp;
    if (gap > 0) add(mirror, c, '海嗣', 'maxHp', Math.min(gap * pct('seaborn') / 100, s.maxHp / 4));
    else add(c, mirror, '海嗣', 'hpRecoveryPerSec', 12 + (s.hpRecoveryPerSec || 0) * pct('seaborn') / 100);
  }
  if (pct('court') && own(prev, 'rush')) {
    plan.mercenary = prev.stats.atk / 10;
    describe(prev, c, '萨卡兹×冲阵', '首击额外法伤+' + value(plan.mercenary));
  }
  if (pct('shieldline') && first('shieldline') && head !== tail) {
    gift(tail, head, '整合运动', 'reunion', tail.stats.maxHp * pct('shieldline') / 100);
  }
  if (pct('simulant') && mirror) {
    const key = mirror.stats.atk - s.atk >= mirror.stats.def - s.def ? 'atk' : 'def';
    const diff = (mirror.stats[key] - s[key]) * pct('simulant') / 100;
    add(mirror, c, '假想敌', key, clamp(diff, key === 'atk' ? s.atk * .3 : 300));
  }
  if (pct('dublinn') && next && own(next, 'addon_reflection')) plan.refract = true;
  if (pct('slug') && first('slug')) {
    gift(c, next, '源石虫', 'run', pct('slug'));
    gift(c, lane[i + 2], '源石虫', 'run', pct('slug') / 2);
  }
  if (pct('souls') && own(prev, 'souls')) plan.soul = true;
  if (pct('airstrike')) gift(c, after.find(u => !u.fly && u.canAttack), '无人机', 'air', pct('airstrike'));
  if (pct('ensemble') && own(mirror, 'ensemble')) {
    const v = pct('ensemble') / (c.ms === mirror.ms ? 200 : 100);
    if (c.ms <= mirror.ms) add(mirror, c, '巫王余响', 'aspd', v * s.aspd);
    if (c.ms >= mirror.ms) add(mirror, c, '巫王余响', 'atk', v * s.atk);
  }
  if (pct('hounds')) gift(c, prev ? c : next, '猎犬', 'hunt', pct('hounds') / (prev ? 1 : 2));
  if (pct('convoy') && c === lane.findLast(u => power(u, 'convoy'))) gift(c, tail, '鸭爵金币', 'deposit', pct('convoy'));
  if (pct('carnival')) {
    for (const u of all) if (u !== c && u.ms === c.ms) gift(c, u, '狂欢节', 'firework', pct('carnival'));
  }
  if (pct('sankta')) gift(c, other.find(u => u.canAttack), '萨科塔', 'ammo', pct('sankta'));
  if (pct('theater') && own(next, 'theater')) plan.shot = next.uid;
  if (pct('jailbreak') && first('jailbreak')) plan.unlock = lane.filter(u => u !== c && own(u, 'jailbreak')).map(u => u.uid);
  if (pct('relief') && first('relief')) {
    const opponent = other.find(u => power(u, 'relief'));
    if (opponent) gift(opponent, c, '骑士团', 'duel', opponent.stats.atk * pct('relief') / 100);
  }
  if (pct('delegation') && prev && next) {
    add(c, prev, '访问团', 'def', s.def * pct('delegation') / 100);
    add(c, next, '访问团', 'res', Math.max(2, s.res * pct('delegation') / 100));
  }
  if (pct('rhine') && first('rhine')) {
    const u = lane.filter(t => t !== c).sort((a,b) => a.stats.def - b.stats.def)[0];
    add(c, u, '哥伦比亚', 'def', Math.min(260, s.def * pct('rhine') / 100));
    if (own(u, 'addon_special')) add(c, u, '哥伦比亚×特异', 'res', 4);
  }
  if (pct('navigation')) gift(c, other[i+1], '引航', 'bridge', pct('navigation'));
  if (pct('pathfinder') && first('pathfinder')) {
    const u = all.findLast(t => t !== c && t.ranged);
    add(c, u || c, '寻路者', 'atk', (u || c).stats.atk * pct('pathfinder') / (u ? 100 : 200));
  }
  if (pct('addon_special')) {
    if (c.hpGain) add(c, c, '特异', 'def', Math.min(220, c.hpGain * pct('addon_special') / 100));
    else add(c, c, '特异', 'aspd', Math.min(24, (s.res + s.def / 20) * pct('addon_special') / 100));
  }
  if (pct('addon_fly')) gift(c, lane.slice(0, i).findLast(u => !u.fly), '飞行', 'wing', pct('addon_fly'));
}

export function planRedGates(spawns) {
  const seats = new Map(), bySpawn = new Map();
  for (const s of spawns.slice().sort((a,b) => MS(a.time) - MS(b.time))) {
    const meta = s.invasionBonds;
    if (meta?.ruleset !== 'red-gates' || !meta.trait?.lesson || meta.plan || uidOf(s) == null) continue;
    if (!seats.has(meta.seat)) seats.set(meta.seat, new Map());
    const cards = seats.get(meta.seat);
    if (!cards.has(uidOf(s))) cards.set(uidOf(s), cardOf(s));
    bySpawn.set(s, cards.get(uidOf(s)));
  }
  if (!bySpawn.size) return spawns;
  for (const cards of seats.values()) {
    const all = [...cards.values()];
    for (const gate of ['upper','lower']) {
      const lane = all.filter(c => c.gate === gate), other = all.filter(c => c.gate !== gate);
      lane.forEach((c,i) => {
        relay(c, lane, other, all, i);
        bondLayout(c, lane, other, all, i);
      });
    }
  }
  return spawns.map(s => {
    const card = bySpawn.get(s);
    if (!card) return s;
    return { ...s, stats: { ...card.result }, invasionBonds: { ...s.invasionBonds, plan: card.plan } };
  });
}
