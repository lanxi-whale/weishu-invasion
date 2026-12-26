// A card can own several native bodies, but a skill or training condition belongs
// to one source UID. Only the normal engine's own events can trigger these rules.
export function personalTargets(api, ctx, kind) {
  const e = ctx.enemy, op = ctx.target?.kind === 'op' ? ctx.target : null;
  const source = ctx.source?.kind === 'op' ? ctx.source : ctx.killer;
  const ally = (sameGate, radius) => api.allies(e, { sameGate, radius, filter: u => api.pieceKey(e) !== api.pieceKey(u) });
  const foes = (radius, center = e) => api.foes(e, { radius, center });
  const ranked = (arr, key) => arr.sort((a,b) => key(a) - key(b)).slice(0, 1);
  const one = unit => api.onField(unit) ? [unit] : [];
  switch (kind) {
    case 'target': return one(op);
    case 'caster': case 'killer': return source?.kind === 'op' ? one(source) : [];
    case 'child': return one(ctx.child);
    case 'weak': return ranked(ally(true), u => u.hpRatio);
    case 'frail': return ranked(ally(false), u => u.hp);
    case 'lowDef': return ranked(ally(false), u => u.s.def);
    case 'lowRes': return ranked(ally(false), u => u.s.res);
    case 'self': return one(e);
    case 'ring': return foes(1.6).slice(0, 3);
    case 'splash': return foes(1.4, op ?? e).slice(0, 3);
    case 'cross': return foes(1, op ?? e);
    case 'fan': return foes(3).slice(0, 3);
    case 'chain': return foes(3, op ?? e).slice(0, 3);
    case 'nearest': return foes(3).slice(0, 1);
    case 'line': return !op ? [] : [...one(op), ...api.foes(e, { center: op,
      filter: u => u !== op && u.tileR === op.tileR }).slice(0, 1)];
    case 'secondary': return foes(2, op ?? e).filter(u => u !== op).slice(0, 1);
    case 'far': return ranked(foes(2.5, op ?? e), u => -api.distance(e, u));
    case 'strong': return ranked(foes(), u => -u.s.atk);
    case 'tank': return ranked(foes(), u => -u.s.maxHp);
    case 'frailOp': return ranked(foes(), u => u.hpRatio);
    case 'allies': return ally(true, 2).slice(0, 3);
    case 'sameLaneWard': {
      const used = new Set();
      return ally(true).filter(u => {
        const k = api.pieceKey(u);
        if (used.has(k)) return false;
        used.add(k);
        return true;
      }).slice(0, 2);
    }
    default: return [];
  }
}

// Timed effects are scheduled on the deterministic simulation clock. They are
// independent of whether the source survives. A redeployed defender is a new target.
export function periodic(api, target, ticks, fn) {
  const key = target.deploySeq;
  for (let t = 1; t <= ticks; t++) api.battle.after(t, () => {
    if (api.onField(target) && key === target.deploySeq) fn();
  });
}

function perform(api, ctx, target, action, n, name) {
  const e = ctx.enemy, atk = e.s.atk, pct = n / 100, dmg = atk * pct;
  const change = (mods, seconds=4) => api.buff(e, target, name, seconds, mods);
  const strike = (amount, type='arts') => amount > 0 ? api.extra(e, target, 0, type, name, { amount }) : 0;
  const heal = amount => api.heal(e, target, amount / target.s.maxHp, name);
  const route = api.route(e);
  api.note(e, name, { action, target: target.id });
  switch (action) {
    case 'haste': return change({ moveMul: 1 + pct });
    case 'atk': return change({ atkPct: pct });
    case 'mirror': return strike(Math.min(atk * 2, (ctx.hpRemoved ?? ctx.amount) * pct), 'true');
    case 'slow': return change({ aspd: -n });
    case 'missing': return strike(Math.min(atk * .8, (target.s.maxHp - target.hp) * pct), 'true');
    case 'resDown': return change({ resFlat: -n });
    case 'ward': return api.shield(e, target, name, target.s.maxHp * pct, 6);
    case 'armorStrike': return strike(e.s.def * pct, 'true');
    case 'lostHeal': return heal((target.s.maxHp - target.hp) * pct);
    case 'shred': return change({ defPct: -pct });
    case 'arts': return strike(dmg);
    case 'heal': return api.heal(e, target, pct, name);
    case 'silenceAtk': return change({ atkPct: -pct });
    case 'bleed': return change({ artsTakenMul: 1 + pct });
    case 'dodge': return change({ physTakenMul: 1 - pct });
    case 'burn': return periodic(api, target, 3, () => strike(dmg));
    case 'spore': {
      api.entityState(target).spore = { source:e, until:api.battle.time + 6, pct, name };
      return;
    }
    case 'rope': {
      change({ aspd: -n });
      if (target.blocking?.length >= 2) api.battle.applyStatus(target, 'stun', { source:e, duration:1 });
      return;
    }
    case 'glide': {
      change({ moveMul: 1 + pct });
      return api.battle.applyStatus(e, 'unblockable', { source:e, duration:1.2 });
    }
    case 'reprise': return strike(dmg + Math.min(atk * .5, (target.s.maxHp - target.hp) * .12), 'phys');
    case 'countershot': return strike(dmg + Math.min(atk * .5, (target.s.maxHp - target.hp) * .1), 'true');
    case 'magazine': return strike(Math.max(atk, api.meta(e).plan.magazine || 0) * pct, 'phys');
    case 'disarm': return api.battle.applyStatus(target, 'disarm', { source:e, duration:n / 10 });
    case 'glare': return change({ aspd: -n - (e.findBuff('ab:refraction') ? e.s.res / 2 : 0) });
    case 'ambush': return strike(dmg, api.meta(e).plan.ambush ? 'true' : 'phys');
    case 'spellBlade': return strike(e.s.res * n);
    case 'momentum': return strike(dmg * Math.min(4, route.blockedRun || route.continuous), 'phys');
    case 'residue': {
      const amount = Math.max(0, Math.min(target.s.res, n));
      change({ resFlat: -amount });
      const mate = personalTargets(api, ctx, 'lowRes')[0];
      if (mate && amount) api.buff(e, mate, name, 4, { resFlat: amount });
      return;
    }
    case 'siphon': {
      const stolen = Math.min(target.s.res, n);
      change({ resFlat: -stolen });
      return api.buff(e, e, name, 4, { resFlat: stolen });
    }
    case 'magicRun': return strike(dmg * Math.min(4, route.total));
    case 'heavy': return strike(dmg + target.s.def / 2, 'phys');
    case 'drain': return api.heal(e, e, strike(dmg) / e.s.maxHp, name);
    case 'delay': return periodic(api, target, 1, () => strike(dmg));
    case 'blood': return strike(Math.min(atk * 1.5, (e.s.maxHp - e.hp) * pct));
    case 'stagger': return api.battle.applyStatus(target, 'stun', { source: e, duration: n / 10 });
    case 'arcane': return change({ artsTakenMul: 1 - pct });
    case 'weak': return change({ atkPct: -pct }, 5);
    case 'aspd': return change({ aspd: n }, 5);
    case 'cover': return change({ dmgTakenMul: 1 - pct });
    case 'phys': return strike(dmg, 'phys');
    case 'mend': return periodic(api, target, 3, () => api.heal(e, target, pct, name));
    case 'chill': return change({ batPct: pct }, 5);
    case 'frenzy': return change({ atkPct: pct, aspd: n });
    case 'volley': {
      for (let i=0; i<3 && api.onField(target); i++) strike(dmg, 'phys');
      return;
    }
    case 'harden': return change({ defPct: pct }, 5);
    case 'armorHeal': return heal(e.s.def * pct);
    case 'guard': return change({ physTakenMul: 1 - pct, artsTakenMul: 1 - pct }, 5);
    case 'expose': return change({ physTakenMul: 1 + pct });
    case 'shatter': return strike(dmg, api.hasStatus(target, 'freeze') || api.hasStatus(target, 'cold') ? 'true' : 'phys');
    case 'healCut': return change({ healingTakenMul: 1 - pct }, 5);
    case 'siphonAtk': {
      const transfer = target.s.atk * pct;
      change({ atkPct: -pct });
      return api.buff(e, e, name, 4, { atkFlat: transfer });
    }
    case 'pierce': return strike(target.s.def * pct, 'true');
    case 'distance': return strike(dmg * Math.max(1, Math.min(4, api.distance(e, target))), 'phys');
    case 'adapt': {
      if (ctx.dmg?.type === 'arts') return change({ artsTakenMul: 1 - pct }, 6);
      if (ctx.dmg?.type === 'phys') return change({ physTakenMul: 1 - pct }, 6);
      return;
    }
  }
}

export function personalEvent(api, event, ctx) {
  const e = ctx.enemy, meta = api.meta(e);
  if (!meta?.trait?.lesson || meta.offspring) return;
  const { lesson, skill, name } = meta.trait;
  if (lesson.when === event) api.credit(e);
  if (skill.action === 'adapt' && !['arts','phys'].includes(ctx.dmg?.type)) return;
  if (skill.trigger !== event || api.useCount(e, 'redGate.personal')) return;
  const walking = event === 'walk2' || event === 'walk3';
  const targets = personalTargets(api, ctx, skill.target);
  if (walking && !targets.length) {
    api.entityState(e).awaitingContact = event;
    return;
  }
  if (walking) api.entityState(e).awaitingContact = null;
  if (!api.take(e, 'redGate.personal', { limit: 1 })) return;
  for (const t of targets) perform(api, ctx, t, skill.action, skill.amount, name);
}
