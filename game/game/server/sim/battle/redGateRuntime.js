import { installLeaderEffects } from './redGateLeaders.js';
import { installSoulCarriers } from './invasionDesignBloodline.js';
import { personalEvent, periodic } from './redGateTraits.js';

// Formation bonuses locked before battle are on each body. A card's one-shot
// combat reactions use piece scope so a second copy or 联防 cannot pay them twice.
export function installRedGateRuntime(api) {
  const { battle } = api;
  installSoulCarriers(api, true);
  const info = e => api.meta(e);
  const eligible = e => api.native(e) && info(e).ruleset === 'red-gates' && info(e).plan;
  const power = (e, key) => api.value(e, 'mon_v2_' + key, 'gatePct', 0) / 100;
  const has = (e, key) => info(e).members?.includes('mon_v2_' + key);
  const take = (e, key) => api.take(e, 'redGate.' + key, { limit: 1 });
  const oncePerBody = (e, key) => api.take(e, 'redGate.' + key, { scope: 'entity', limit: 1 });
  const crossCard = e => u => api.pieceKey(e) !== api.pieceKey(u);
  const damage = (e, t, amount, type, name) => amount > 0 ? api.extra(e, t, 0, type, name, { amount }) : 0;
  const gifts = e => info(e).plan.gifts;
  // IDs are unique inside the attacking player's board. A leader can pass
  // a benefit to the other lane, but never to another seat or defender.
  const gateKey = (e, uid, gate = info(e).gate) => JSON.stringify([api.seat(e), e.ownerId ?? null, gate, uid]);
  const waiting = new Map(), arrived = new Map(), sparks = new WeakMap();

  // A relay names a unit, never a body. Pay every live member now, then the
  // rest as they enter, even if the first member has already left the field.
  function deliver(e, uid, fn, { includeSelf = false, opposite = false } = {}) {
    if (uid == null || (!includeSelf && uid === info(e).sourceUid)) return;
    const from = info(e).gate;
    const gate = opposite ? (from === 'upper' ? 'lower' : 'upper') : from;
    const key = gateKey(e, uid, gate);
    const bodies = api.allies(e, { includeSelf, sameGate: !opposite,
      filter: u => info(u).gate === gate && info(u).sourceUid === uid });
    for (const unit of bodies) fn(unit);
    if (arrived.get(key) === 0) return;
    if (!waiting.has(key)) waiting.set(key, []);
    waiting.get(key).push(fn);
  }
  function stopHunt(e) {
    if (gifts(e).hunt && e.findBuff('invasion-v2:猎犬')) battle.removeBuff(e, 'invasion-v2:猎犬');
  }
  battle._invasionDesignSpecialists = {
    inCamera: u => !!u?.findBuff('invasion-v2:正反打'),
  };
  api.on('spawn', ctx => {
    const e = ctx.enemy;
    if (!eligible(e)) return;
    const g = gifts(e), plan = info(e).plan;
    const key = gateKey(e, info(e).sourceUid);
    const left = Math.max(0, (arrived.get(key) ?? plan.count ?? 1) - 1);
    arrived.set(key,left);
    for (const apply of waiting.get(key) || []) apply(e);
    if (!left) waiting.delete(key);
    if (plan.relayed) personalEvent(api, 'relay', ctx);
    if (g.shell) api.shield(e, e, '入场护盾', e.s.maxHp * g.shell / 100, 6);
    if (g.wing) api.shield(e, e, '飞行', e.s.maxHp * g.wing / 100, 5);
    if (g.reunion) api.shield(e, e, '整合运动', g.reunion, 8);
    if (g.cover) api.buff(e, e, '入场掩护', 5, { dmgTakenMul: 1 - g.cover / 100 });
    if (g.run) api.moveSpeed(e, e, g.run / 100, 6, '起步加速');
    if (g.hunt) api.moveSpeed(e, e, g.hunt / 100, 120, '猎犬');
    if (g.bridge) api.buff(e, e, '引航', 4, { physTakenMul: 1 - g.bridge / 100 });
    if (power(e, 'dublinn') && plan.next != null) api.entityState(e).coverUntil = battle.time + 8;
  });

  installLeaderEffects(api, deliver);

  api.on('move', ctx => {
    const { enemy: e, travel } = ctx;
    if (!eligible(e)) return;
    const g = gifts(e);
    if (travel.total >= 1 - 1e-8 && g.firework && take(e, 'firework')) {
      for (const t of api.foes(e, { radius: 2 })) api.buff(e, t, '狂欢节', 4, { atkPct: -g.firework / 100 });
    }
    const state = api.entityState(e);
    if (state.awaitingContact) personalEvent(api, state.awaitingContact, ctx);
    if (travel.total >= 2 - 1e-8 && !state.walk2) {
      state.walk2 = true;
      personalEvent(api, 'walk2', ctx);
      if (g.surge) api.heal(e, e, g.surge / 100, '越线回复');
      if (g.bridge) api.heal(e, e, g.bridge / 100, '引航');
    }
    if (travel.total >= 3 - 1e-8 && !state.walk3) {
      state.walk3 = true;
      stopHunt(e);
      personalEvent(api, 'walk3', ctx);
    }
  });

  api.on('damageApplying', ctx => {
    const e = ctx.enemy;
    if (!eligible(e) || ctx.dmg?.type !== 'arts' || !(ctx.amount > 0)) return;
    const state = api.entityState(e);
    if (!(state.coverUntil > battle.time)) return;
    const prevented = ctx.amount * power(e, 'dublinn');
    ctx.amount -= prevented;
    const plan = info(e).plan;
    if (plan.refract && take(e, 'refract')) {
      deliver(e, plan.next, u => api.shield(e, u, '深池折光', prevented, 6));
    }
  });

  function contact(e, t, distance) {
    if (t?.kind !== 'op') return;
    if (power(e, 'rush') && distance > 0 && take(e, 'rush')) {
      api.extra(e, t, Math.min(4, distance) * power(e, 'rush'), 'phys', '冲阵');
    }
    if (power(e, 'addon_invisible') && take(e, 'ambush')) {
      api.buff(e, t, '隐匿', 5, { defPct: -power(e, 'addon_invisible') });
    }
  }
  api.on('blocked', ctx => {
    const { enemy: e, blocker: t, travel } = ctx;
    if (!eligible(e) || t?.kind !== 'op') return;
    const plan = info(e).plan;
    stopHunt(e);
    personalEvent(api, 'blocked', ctx);
    contact(e, t, travel.blockedRun);
    if (gifts(e).duel && take(e, 'duel')) damage(e, t, gifts(e).duel, 'true', '骑士团');
    if (plan.shot != null && take(e, 'shot')) {
      deliver(e, plan.shot, u => api.buff(e, u, '正反打', 6, { atkPct: power(e, 'theater') }));
    }
    const shackles = api.entityState(e).unlocked;
    if (shackles && oncePerBody(e, 'release')) {
      battle.removeBuff(e, 'invasion-v2:越狱暗号');
      api.buff(e, e, '越狱破门', 5, { atkPct: shackles });
    }
  });

  api.on('hp', ctx => {
    const e = ctx.enemy;
    if (!eligible(e) || !(ctx.delta < 0) || e.hp <= 0) return;
    const g = gifts(e);
    if (e.hpRatio <= .5 && oncePerBody(e, 'half')) {
      personalEvent(api, 'low', ctx);
      if (g.rage) api.buff(e, e, '背水反击', 6, { atkPct: g.rage / 100 });
    }
    if (e.hpRatio <= .4 && g.deposit && take(e, 'deposit')) api.heal(e, e, g.deposit / 100, '鸭爵金币');
  });
  api.on('hurt', ctx => {
    const { enemy: e, source, dmg, hpRemoved } = ctx;
    if (!eligible(e)) return;
    const plan = info(e).plan;
    personalEvent(api, 'hurt', ctx);
    if (plan.unlock?.length && take(e, 'unlock')) {
      const fraction = power(e, 'jailbreak');
      for (const uid of plan.unlock) deliver(e, uid, u => {
        api.entityState(u).unlocked = fraction;
        if (u.blockedBy) {
          oncePerBody(u, 'release');
          api.buff(e, u, '越狱破门', 5, { atkPct: fraction });
        } else api.moveSpeed(e, u, fraction, 120, '越狱暗号');
      });
    }
    if (power(e, 'escort') && plan.prev != null && take(e, 'escort')) {
      const amount = e.s.maxHp * power(e, 'escort');
      deliver(e, plan.prev, u => api.shield(e, u, '盾援', amount, 6));
    }
    if (source?.kind !== 'op') return;
    if (plan.soul && take(e, 'soul')) {
      const targets = [source, ...api.foes(e, { center: source, filter: t => t !== source }).slice(0, 1)];
      for (const t of targets) damage(e, t, e.s.atk * power(e, 'souls') + e.s.maxHp / 100, 'arts', '死魂灵');
    }
    if (power(e, 'tundra') && take(e, 'tundra')) {
      for (const t of api.foes(e, { center: source, radius: 1 })) {
        api.buff(e, t, '冻原', 5, { aspd: -(t.base.aspd || 100) * power(e, 'tundra') });
      }
    }
    if (power(e, 'addon_reflection') && dmg.type === 'arts' && hpRemoved > 0 && take(e, 'reflection')) {
      damage(e, source, Math.min(hpRemoved * power(e, 'addon_reflection'), e.s.res * 20), 'true', '折射');
    }
  });

  api.on('hit', ctx => {
    const { enemy: e, target: t } = ctx;
    if (!eligible(e)) return;
    const plan = info(e).plan, g = gifts(e);
    const healthy = t.hp + (ctx.hpRemoved || 0) >= t.s.maxHp * .8;
    personalEvent(api, 'hit', ctx);
    contact(e, t, api.route(e).continuous);
    const fire = sparks.get(t);
    if (fire && fire.expires >= battle.time && api.seat(fire.source) === api.seat(e) &&
        api.pieceKey(fire.source) !== api.pieceKey(e)) {
      sparks.delete(t);
      for (const u of api.foes(e, { center: t, radius: 1.3 }).slice(0, 3)) api.extra(e, u, fire.pct, 'arts', '余火');
    }
    if (power(e, 'embers') && take(e, 'embers')) {
      sparks.set(t, { source: e, expires: battle.time + 4, pct: power(e, 'embers') });
    }
    if (power(e, 'pursuit') && t.hpRatio <= (has(e, 'addon_invisible') ? .7 : .5) && take(e, 'pursuit')) {
      api.extra(e, t, power(e, 'pursuit'), 'true', '追猎');
    }
    if (!take(e, 'firstHit')) return;
    if (power(e, 'court')) damage(e, t, e.s.res * 4 + e.s.atk * power(e, 'court') + (plan.mercenary || 0), 'arts', '萨卡兹');
    const distance = api.distance(e, t);
    if (power(e, 'ranging') && plan.mirror != null) api.extra(e, t, Math.min(4, distance) * power(e, 'ranging'), 'phys', '校射');
    if (power(e, 'addon_critic')) damage(e, t, t.s.def * power(e, 'addon_critic') * (healthy ? 2 : 1), 'true', '致命');
    if (g.air) api.extra(e, t, g.air / 100, 'phys', '无人机');
    if (g.ammo) api.extra(e, t, g.ammo / 100, 'phys', '萨科塔');
    if (g.crit) api.extra(e, t, g.crit / 100, 'true', '接力追击');
    if (g.melt) api.buff(e, t, '接力蚀法', 4, { resFlat: -g.melt });
    if (g.charge) {
      // The first hit is one shared trigger. Every member of this receiving unit
      // gets the speed, with no new trigger when its siblings hit.
      deliver(e, info(e).sourceUid, u => api.buff(e, u, '接力急袭', 6, { aspd: g.charge }), { includeSelf: true });
    }
    if (g.rangeShot) api.extra(e, t, Math.min(3, distance) * g.rangeShot / 100, 'phys', '接力远射');
    if (g.bounty) damage(e, t, Math.min(e.s.atk * .8, (t.s.maxHp - t.hp) * g.bounty / 100), 'arts', '接力悬赏');
    const atk = e.s.atk;
    if (g.venom) periodic(api, t, 3, () => damage(e, t, atk * g.venom / 100, 'arts', '接力余毒'));
    const dot = power(e, 'addon_dot');
    if (dot) periodic(api, t, 3, () => damage(e, t, atk * dot, 'arts', '持续'));
  });

  api.on('element', ({ enemy: e, target, amount }) => {
    if (!eligible(e) || !power(e, 'addon_element') || !(amount > 0) || !take(e, 'element')) return;
    const n = amount * power(e, 'addon_element');
    damage(e, target, n, 'true', '元素');
    api.heal(e, e, n / e.s.maxHp, '元素');
  });

  function born(e, target) {
    const times = power(e, 'addon_times');
    if (times && take(e, 'times')) api.buff(e, target, '频次', 6, { moveMul: 1 + times, atkPct: times });
    if (power(e, 'addon_reborn') && take(e, 'reborn')) {
      api.shield(e, target, '复苏', e.s.maxHp * power(e, 'addon_reborn'), 8);
    }
  }
  api.on('spawnChild', ctx => {
    const { enemy: e, child } = ctx;
    if (!eligible(e)) return;
    personalEvent(api, 'child', ctx);
    if (power(e, 'budding')) api.shield(e, child, '变异生物', Math.min(child.s.maxHp * .6, e.s.maxHp * power(e, 'budding')), 6);
    born(e, child);
  });
  api.on('form', ({ enemy }) => { if (eligible(enemy)) born(enemy, enemy); });
  api.on('death', ctx => {
    const e = ctx.enemy;
    const spore = api.entityState(e).spore;
    if (spore && ctx.reason === 'killed' && spore.until >= battle.time) {
      for (const u of api.foes(e, { radius: 1.6 })) api.buff(spore.source, u, spore.name, 5, { artsTakenMul: 1 + spore.pct });
    }
    if (!eligible(e) || !['killed','soulPickup'].includes(ctx.reason)) return;
    personalEvent(api, 'depart', ctx);
    if (ctx.reason !== 'killed') return;
    personalEvent(api, 'death', ctx);
    if (!take(e, 'death')) return;
    const plan = info(e).plan;
    if (power(e, 'bloodline')) {
      const allies = api.allies(e, { filter: crossCard(e) }).sort((a,b) => a.hpRatio - b.hpRatio).slice(0, 2);
      for (const u of allies) api.heal(e, u, e.s.maxHp * power(e, 'bloodline') / (u.s.maxHp * allies.length), '鲜血王庭');
    }
    if (power(e, 'decay')) {
      for (const u of api.foes(e, { radius: has(e, 'addon_dot') ? 2.4 : 1.6 })) {
        api.buff(e, u, '枯朽', 6, { healingTakenMul: 1 - power(e, 'decay') });
      }
    }
    if (power(e, 'rebirth')) {
      const amount = e.s.atk * power(e, 'rebirth');
      deliver(e, plan.next, u => api.buff(e, u, '遗泽', 8, { atkFlat: amount }));
    }
    if (power(e, 'addon_reborn')) {
      // Native death summons run on the same tick. Let them claim the bequest first.
      battle.after(0, () => {
        const friend = api.allies(e, { filter: crossCard(e) })[0];
        if (friend && take(e, 'reborn')) api.shield(e, friend, '复苏', e.s.maxHp * power(e, 'addon_reborn') * .5, 8);
      });
    }
  });
}
