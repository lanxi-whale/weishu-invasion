// Native abilities for the invasion roster. Red-gate traits run independently of native attacks.
// Magnitudes come from enemy_database. Blast radii and delays without blackboard fields follow PRTS.
import { T, areaAllies, watchDeaths, elem, auraBuff, setForm, castSlot, hurt, areaAlliesInTiles } from './helpers.js';
import { ep } from './archetypes.js';

function drifter(ab) {
  return [ep('neural', T(ab, '0.attack@ep_damage_ratio') ?? 0), {
    spawn(b, e) {
      e.profile.targetPriority = u => Number(b.grid.tile(u.tileR, u.tileC).height === 'HIGH');
    },
  }];
}

export function delayedBlast(scale, radius, cold = 0) {
  return [{
    sil: true,
    death({ reason }, b, e) {
      if (reason !== 'killed') return;
      const { x, y } = e;
      const amount = e.s.atk * scale;
      b.after(1, () => {
        const r = radius;
        b.fx('explode', { x, y, r, kind: 'deathBoom', id: e.id });
        for (const u of areaAllies(b, e, x, y, r)) {
          if (u.isFlying) continue;
          b.dealDamage({ source: null, credit: e, target: u, amount, type: 'phys', isSkill: true, tags: ['nativeDeathExplosion'] });
          if (cold && u.alive) b.applyStatus(u, 'cold', { duration: cold, source: e });
        }
      }, { holdsBattle: true });
    },
  }];
}

const frostSlug = ab => delayedBlast(T(ab, 'boom.atk_scale'), 1.65, T(ab, 'boom.freeze'));

function snowSoldier(ab) {
  return [{ hitOut({ dmg, target }) {
    if (dmg.isAttack && target.s.flags.freeze) dmg.amount *= T(ab, 'atkup.atk_scale') ?? 1;
  } }];
}

// Children can pass through either gate. A different attacker's lane in a linked battle is independent.
const sameField = (a, b) => a.ownerId === b.ownerId && a.sourcePlayerId === b.sourcePlayerId;
export const heir = u => /^enemy_122[01]_dzom[sg](?:_2)?$/.test(u.defId);

function boiling(ab) {
  return [{
    spawn(b, e) { watchDeaths(b, e); },
    otherDeath({ unit, reason }, b, e) {
      if (reason !== 'killed' || unit.side !== 'enemy' || unit === e || !sameField(e, unit)) return;
      b.addBuff(e, { key: 'ab:boiling', persist: true, refresh: 'stack', stacks: 1, maxStacks: T(ab, 'enhance.max_stack_cnt'),
        mods: { atkPct: T(ab, 'enhance.atk'), aspd: T(ab, 'enhance.attack_speed') } });
    },
  }];
}

function chef(ab) {
  const range = T(ab, 'AuraAttributeUp.range_radius');
  const mods = { aspd: T(ab, 'AuraAttributeUp.attack_speed'), resFlat: T(ab, 'AuraAttributeUp.magic_resistance') };
  function refresh(b, e) {
    for (const u of b.enemiesInRadius(e.x, e.y, range)) {
      if (!u.isFlying && sameField(u, e)) auraBuff(b, u, 'ab:chef:' + e.id, 0.1, mods);
    }
  }
  return [{ spawn: refresh, iv: 0.1, tick: refresh }];
}

function provider(ab) {
  const factor = 1 - T(ab, 'Talent1.damage_resistance');
  return [{ spawn(b, e) {
    b.on('damageApplying', ctx => {
      if (!e.alive || e.mem.carrier || ctx.target.side !== 'enemy' || !sameField(ctx.target, e)) return;
      if (ctx.dmg.type !== 'phys' && ctx.dmg.type !== 'arts') return;
      const dx = e.x - ctx.target.x, dy = e.y - ctx.target.y;
      if (dx * dx + dy * dy <= 1.7 * 1.7) ctx.amount *= factor;
    }, { owner: e });
  } }];
}

// One non-stacking elemental rider. The ATK part counts up to five ordinary and elite wagons together.
const wagon = e => e.alive && !e.mem.carrier && !e.s.flags.silence && /^enemy_1224_dsuply(?:_2)?$/.test(e.defId);
function supply(ab) {
  const prefix = 'aura.enemy_' + ab.key.replace(/^enemy_\d+_/, '') + '_t[attr_buff].';
  const step = T(ab, prefix + 'atk'), cap = T(ab, prefix + 'max_valid_stack_cnt');
  const ratio = T(ab, 'aura.ep_damage_ratio');
  function refresh(b, e) {
    if (!wagon(e)) return;
    const n = b.aliveEnemies().filter(u => wagon(u) && sameField(e, u)).length;
    const mods = { atkPct: Math.min(cap, n) * step };
    for (const u of b.aliveEnemies()) {
      if (heir(u) && sameField(e, u)) auraBuff(b, u, 'ab:heirSupply', 0.1, mods);
    }
  }
  return [{
    iv: 0.1, tick: refresh,
    spawn(b, e) {
      refresh(b, e);
      b.on('enemySpawn', ({ enemy }) => { if (heir(enemy)) refresh(b, e); }, { owner: e });
      b.on('damaged', ({ source, target, dmg }) => {
        if (!dmg?.isAttack || !source || !heir(source) || !wagon(e) || !sameField(source, e) || target.side !== 'ally') return;
        if (b.aliveEnemies().find(u => wagon(u) && sameField(u, e)) !== e) return;
        elem(b, source, target, 'apoptosis', source.s.atk * ratio, { attackId: dmg.attackId });
      }, { owner: e });
    },
  }];
}

// The canister's three damage frames belong to a single four-second attack.
// [ASSUMED] Spread them evenly across the loop. Control, death or redeployment cancels the remaining frames.
function canister(ab) {
  const shots = T(ab, 'Boom.attack@times');
  const duration = T(ab, 'Boom.attack@cooldown');
  const interval = duration + T(ab, 'Boom.attack@attack_cd');
  return [{
    spawn(b, e) { e.profile.deferHit = true; e.profile.fixedAttackInterval = interval; },
    attack({ targets, attackId }, b, e) {
      const target = targets[0];
      if (!target) return;
      const deployment = target.deploySeq;
      const cast = b.addBuff(e, { key: 'ab:jet', duration, flags: { noMove: true } });
      const fire = () => {
        if (!e.canAct || e.s.flags.disarm || e.s.flags.fear || !target.alive || target.deploySeq !== deployment ||
            !target.deployed || e.findBuff('ab:jet') !== cast) return;
        b.fx('beam', { from: e.id, to: target.id, x: e.x, y: e.y, kind: 'jet' });
        b.dealDamage({ source: e, target, type: 'arts', amount: e.s.atk, isAttack: true, attackId });
      };
      fire();
      for (let i = 1; i < shots; i++) b.after(duration * i / shots, fire, { owner: e });
    },
    tick(b, e) {
      if (e.findBuff('ab:jet') && (!e.canAct || e.s.flags.disarm || e.s.flags.fear)) b.removeBuff(e, 'ab:jet');
    },
  }, {
    sil: true,
    death({ reason }, b, e) {
      if (reason !== 'killed') return;
      b.fx('explode', { x: e.x, y: e.y, r: 1.55, kind: 'deathBoom', id: e.id });
      for (const u of areaAllies(b, e, e.x, e.y, 1.55)) {
        hurt(b, e, u, e.s.atk * T(ab, 'Boom.atk_scale'), 'arts');
        if (u.alive) b.applyStatus(u, 'cold', { duration: T(ab, 'Boom.freeze'), source: e });
      }
    },
  }];
}

function wingnt(ab) {
  return [{
    before(c, b, e, a) {
      if (a.thrown || !c.targets[0]) return;
      a.thrown = true;
      e.profile.melee = true;
      setForm(b, e, 'form2');
    },
    hitOut({ target, dmg }, b, e, a) {
      if (!dmg.isAttack || a.used) return;
      a.used = true;
      const scale = T(ab, 'FirstAttack.attack@first_atk_scale');
      dmg.type = 'arts';
      dmg.amount *= scale;
      b.fx('explode', { x: target.x, y: target.y, r: 1, kind: 'snowball', id: e.id });
      for (const u of areaAlliesInTiles(b, e, target.tileR, target.tileC, 'plus', 1)) {
        if (u !== target) hurt(b, e, u, e.s.atk * scale, 'arts', { tags: ['snowball'], attackId: dmg.attackId });
      }
    },
  }];
}

// The base and elite blackboards in this season specify different doses. Overlapping fields
// share one clock per target. Never sum the same neurotoxin from several copies.
function nucleus(ab) {
  const range = T(ab, '1.range_radius');
  const interval = T(ab, '1.interval');
  const shell = 'trap_156_dsshell';
  const enter = (b, e) => {
    if (e.findBuff('ab:combat')) return;
    e.profile.noAttack = false;
    b.addBuff(e, { key: 'ab:combat', persist: true, visible: true, mods: { moveMul: 1 + T(ab, '0.move_speed') } });
  };
  return [{
    spawn(b, e) { e.profile.noAttack = true; e.profile.canTarget = u => !u.isFlying; },
    taken({ amount }, b, e) { if (amount > 0 && e.alive) enter(b, e); },
    tick(b, e, a, dt) {
      const block = e.blockedBy;
      if (block?.defId === shell) enter(b, e);
      if (!e.findBuff('ab:combat')) return;
      if (block?.alive && block.defId === shell) {
        if (b.dealDamage({ source: e, target: e, amount: e.s.maxHp * T(ab, '3.hp_ratio'), type: 'true' }) > 0) b.kill(block, e);
        if (!e.alive) return;
      }
      a.clock = (a.clock ?? 0) + dt;
      if (a.clock + 1e-9 < interval) return;
      a.clock -= interval;
      for (const u of areaAllies(b, e, e.x, e.y, range)) {
        if (b.time - (u.mem.nucleusAt ?? -Infinity) < interval - 1e-6) continue;
        let source = e;
        let dose = e.s.atk * T(ab, '1.ep_damage_ratio');
        for (const o of b.enemiesInRadius(u.x, u.y, range)) {
          if (o === e || !o.findBuff('ab:combat') || !o.defId.startsWith('enemy_1439_')) continue;
          const next = o.s.atk * T(o.mem.ab, '1.ep_damage_ratio');
          if (next > dose) { source = o; dose = next; }
        }
        u.mem.nucleusAt = b.time;
        elem(b, source, u, 'neural', dose);
      }
    },
  }];
}

// Red-side conversion of a Kjerag summon. Operators are fixed to their board tiles:
// the call attracts fire by taunt rather than displacing a deployed operator.
function giant(ab) {
  const reach = T(ab, 'BlockEnemy.attack@ability_range_radius');
  const step = T(ab, 'SwitchMode.interval');
  const radius = ab.sk.PowerAttack.bb.range_radius;
  const trigger = ab.sk.Switch2Snowy.bb.range_radius;
  const power = T(ab, 'FrozenBreak.atk_scale');
  const chant = ab.sk.Attract;
  return [{
    spawn(b, e) {
      e.profile.dmgType = 'arts';
      e.profile.rangeBonus = () => e.findBuff('ab:snow') ? reach - e.base.rangeRadius : 0;
      e.profile.targetPriority = u => Number(!!e.findBuff('ab:snow') && !!u.s.flags.freeze);
      b.addBuff(e, { key: 'ab:awake', persist: true, flags: { unblockable: true } });
    },
    tick(b, e, a, dt) {
      if (!e.canAct) return;
      if (!e.findBuff('ab:snow')) {
        if (!areaAllies(b, e, e.x, e.y, trigger + 0.25).some(u => !u.isFlying && u.ground)) return;
        b.removeBuff(e, 'ab:awake');
        b.addBuff(e, { key: 'ab:snow', persist: true, flags: { noMove: true, selfBound: true }, mods: { moveMul: 0 } });
        a.last = b.time;
        setForm(b, e, 'form2');
      } else if (b.time - a.last > step && !e.swing) {
        b.removeBuff(e, 'ab:snow');
        b.addBuff(e, { key: 'ab:awake', persist: true, flags: { unblockable: true } });
        setForm(b, e, 'base');
        return;
      }
      a.sp = (a.sp ?? 0) + dt;
      if (a.sp >= chant.sp && !e.swing) {
        a.sp = 0;
        castSlot(b, e, chant);
        b.addBuff(e, { key: 'ab:call', duration: 1, flags: { disarm: true }, mods: { taunt: 2 } });
        b.fx('pulse', { x: e.x, y: e.y, r: chant.bb.range_radius, id: e.id });
      }
    },
    before(c, b, e, a) { a.last = b.time; },
    hitOut({ dmg, target }, b, e) {
      if (!dmg.isAttack) return;
      const settled = !!e.findBuff('ab:snow');
      const victims = areaAllies(b, e, target.x, target.y, radius);
      for (const u of victims) {
        if (u === target) continue;
        const crush = settled && u.s.flags.freeze;
        hurt(b, e, u, e.s.atk * (crush ? power : 1), 'arts', { tags: ['splash'], attackId: dmg.attackId });
        if (crush) b.removeStatus(u, 'freeze');
      }
      if (settled && target.s.flags.freeze) dmg.amount *= power;
    },
    dealt({ target }, b, e) {
      if (e.findBuff('ab:snow') && target.s.flags.freeze) b.removeStatus(target, 'freeze');
    },
  }];
}

export const ROSTER_KITS = Object.freeze({
  enemy_1435_dsflys: drifter,
  enemy_1439_dslntf: nucleus,
  enemy_1439_dslntf_2: nucleus,
  enemy_1021_bslime: ab => delayedBlast(T(ab, 'boom.atk_scale'), 1.25),
  enemy_1385_winbom: canister,
  enemy_1385_winbom_2: canister,
  enemy_1388_wingnt: wingnt,
  enemy_1388_wingnt_2: wingnt,
  enemy_9024_acsgnt: giant,
  enemy_1067_snslime: frostSlug,
  enemy_1067_snslime_2: frostSlug,
  enemy_1064_snsbr: snowSoldier,
  enemy_1103_wdkght_2: boiling,
  enemy_10229_agactr_2: chef,
  enemy_10196_ubba: provider,
  enemy_10196_ubba_2: provider,
  enemy_1224_dsuply: supply,
  enemy_1224_dsuply_2: supply,
});
