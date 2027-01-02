// Connect the summon records included in the 4v4 enemy table to the existing enemy hook system.
import { skill } from './archetypes.js';
import { remainingRoute, spawnChildren, stayRoute, T } from './helpers.js';

export function summonAfterDeath(battle, enemy, key, delay, count = 1, countInTotal = false, offspringKind) {
  if (!key || count <= 0 || !battle.data.getEnemy(key)) return;
  const route = remainingRoute(enemy);
  battle.after(Math.max(0, delay), () => {
    spawnChildren(battle, enemy, key, count, { countInTotal, route, offspringKind });
  }, { holdsBattle: true });
}

export function splitOnDeath(ab, budding = false) {
  const key = ab.tS['deathrattle.enemy_key'] ?? ab.tS['Attack.enemy_key'];
  const count = T(ab, 'deathrattle.cnt') ?? 1;
  // [ASSUMED] Replacements with only Attack.delay use that delay.
  const delay = T(ab, 'deathrattle.delay', 'Attack.delay') ?? 1;
  return [{
    death(ctx, battle, enemy) {
      if (ctx.reason !== 'killed') return;
      const kind = budding && battle._invasionDesign?.native(enemy) ? 'split' : undefined;
      summonAfterDeath(battle, enemy, key, delay, count, true, kind);
    },
  }];
}

function stationaryOnDeath(ab) {
  const key = ab.tS['Summon.enemy_key'];
  const count = T(ab, 'Summon.cnt') ?? 0;
  return [{
    death(ctx, battle, enemy) {
      if (ctx.reason !== 'killed' || !key || count <= 0 || !battle.data.getEnemy(key)) return;
      spawnChildren(battle, enemy, key, count, { route: stayRoute(enemy), countInTotal: false });
    },
  }];
}

function periodicSummon(ab) {
  const cast = ab.sk.Spawn;
  const key = cast?.bs.enemy_key;
  if (!key) return [];
  return [skill(cast, (battle, enemy) => {
    if (battle.data.getEnemy(key)) spawnChildren(battle, enemy, key, cast.bb.cnt ?? 1);
  }, { sil: true })];
}

function splitAtLowHp(ab) {
  const cast = ab.sk['0'];
  const key = cast?.bs.enemy_key;
  const ratio = T(ab, '0.hp_ratio');
  if (!key || !(ratio > 0)) return [];
  return [{
    sil: true,
    iv: T(ab, '0.interval') ?? 0,
    tick(battle, enemy) {
      if (enemy.mem.didHealthSplit || !(enemy.hpRatio < ratio) || !battle.data.getEnemy(key)) return;
      const [child] = spawnChildren(battle, enemy, key, 1, { offspringKind: 'split' });
      if (!child) return;
      enemy.mem.didHealthSplit = true;
      child.mem.didHealthSplit = true;
      child.hp = child.s.maxHp * enemy.hpRatio;
    },
  }];
}

export const INVASION_SUMMON_KITS = Object.freeze({
  enemy_1131_sbeast: ab => splitOnDeath(ab, true),
  enemy_1131_sbeast_2: ab => splitOnDeath(ab, true),
  enemy_1132_sarchn: ab => splitOnDeath(ab, true),
  enemy_1132_sarchn_2: ab => splitOnDeath(ab, true),
  enemy_1222_dpvt: ab => splitOnDeath(ab),
  enemy_1222_dpvt_2: ab => splitOnDeath(ab),
  enemy_1223_dmech: ab => splitOnDeath(ab),
  enemy_1223_dmech_2: ab => splitOnDeath(ab),
  enemy_1360_dfello: ab => [...stationaryOnDeath(ab), {
    hitOut({ target, dmg }) {
      if (dmg.isAttack && !dmg.isSplash) dmg.mul *= 1 + Math.max(0, (target.blocking?.length ?? 0) - (T(ab, 'DamageUp.add_on') ?? 0))
        * (T(ab, 'DamageUp.scale_ratio') ?? 0);
    },
    dealt({ dmg, amount }, battle, enemy) {
      if (dmg.isSkill || !enemy.alive || !(amount > 0)) return;
      const healing = { amount: amount * (T(ab, 'vampire.heal_scale') ?? 0) };
      if (battle._invasionDesign) battle.emit('invasionNative', { enemy, key: 'dfelloLeech', healing });
      battle.heal(enemy, enemy, healing.amount);
    },
  }],
  enemy_1363_spnshd_2: ab => [...stationaryOnDeath(ab), {
    taken({ source, amount }, battle, enemy) {
      if (enemy.invasionBonds?.ruleset !== 'red-gates') return;
      if (!(amount > 0) || source?.side !== 'ally' || !source.alive || source.kind === 'device' || source.findBuff('ab:boneGuard')) return;
      battle.addBuff(source, { key: 'ab:boneGuard', duration: T(ab, 'Summon.duration'), source: enemy,
        mods: { aspd: T(ab, 'Summon.attack_speed') } });
    },
  }],
  enemy_1436_dsdivi: splitAtLowHp,
  enemy_1436_dsdivi_2: splitAtLowHp,
  enemy_10077_mpbarr: periodicSummon,
});
