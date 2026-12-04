import { WEAKNESS_SECONDS } from './invasionWeakness.js';

const RUSH = 'mon_v2_rush';
const VANGUARD = 'mon_v2_vanguard';
const BOAR = 'enemy_1309_mhboar_2';
const guardIsOperator = unit => unit?.kind === 'op' && unit.alive && unit.deployed && unit.hp > 0;

export function installInvasionRushTraits(api) {
  const { battle } = api;
  const pending = new WeakMap();
  const setting = (enemy, key, fallback) => api.value(enemy, RUSH, key, fallback);

  function contact(enemy, target) {
    const tier = api.tier(enemy, RUSH);
    if (!tier || !guardIsOperator(target)) return;
    const reach = setting(enemy, 'approachTiles', 2);
    const travel = api.route(enemy);
    const distance = enemy.blockedBy ? travel.blockedRun : travel.continuous;
    if (distance + 1e-8 < reach || !api.take(enemy, RUSH, { cooldown: setting(enemy, 'cooldown', 8) })) return;
    if (!api.mark(enemy, target, '冲阵') || !guardIsOperator(target)) return;
    const marks = pending.get(target) ?? [];
    const valid = marks.filter(x => battle.time < x.until && api.onField(x.enemy) && x.seq === target.deploySeq);
    if (!valid.length) pending.set(target, valid);
    else if (valid !== marks) pending.set(target, valid);
    valid.push({ enemy, heal: setting(enemy, 'healPct', tier === 2 ? 12 : 8) / 100,
      encourage: setting(enemy, 'encourageFollower', tier === 2 ? 1 : 0) > 0,
      seq: target.deploySeq, until: battle.time + WEAKNESS_SECONDS });
  }
  api.onBond(RUSH, {
    blocked({ enemy, blocker }) { contact(enemy, api.foes(enemy)[0] ?? blocker); },
    beforeAttack({ enemy, target }) {
      if (!enemy.blockedBy && battle.time - api.route(enemy).last <= battle.dt + 1e-8) contact(enemy, target);
    },
  });

  api.on('hit', ({ enemy, target, normal, tags }) => {
    if ((!normal && !tags.includes('mateoCrossBomb')) || !api.native(enemy)) return;
    const marks = pending.get(target);
    if (!marks?.length) return;
    for (let i = marks.length - 1; i >= 0; i--) {
      const mark = marks[i];
      if (!(battle.time < mark.until) || !api.onField(mark.enemy) || mark.seq !== target.deploySeq) marks.splice(i, 1);
    }
    for (let i = 0; i < marks.length;) {
      const mark = marks[i];
      if (mark.enemy === enemy || !api.sameLane(mark.enemy, enemy)) { i++; continue; }
      marks.splice(i, 1);
      api.heal(enemy, mark.enemy, mark.heal, '冲阵');
      if (mark.encourage && api.pieceKey(mark.enemy) !== api.pieceKey(enemy)) {
        api.encourage(mark.enemy, enemy, '前后呼应');
      }
    }
  });

  api.onTrait(BOAR, {
    hit({ enemy, target, tags }) {
      if (!tags.includes('rush') || enemy.blockedBy !== target || !guardIsOperator(target)) return;
      const travel = api.route(enemy);
      const state = api.state(enemy);
      if (travel.blockedRun + 1e-8 < 2 || state.boarLast === `${enemy.id}:${travel.run}`) return;
      state.boarLast = `${enemy.id}:${travel.run}`;
      const level = api.growth(enemy);
      // The mark created by this entity's own entry into combat is still its own.
      if (api.hasMark(enemy, target, buff => buff.source !== enemy || buff.data.label !== '冲阵')) {
        api.shield(enemy, enemy, '长坡蓄势', enemy.s.maxHp * (level >= 2 ? 0.14 : 0.10), 4);
      }
      if (api.mark(enemy, target, '长坡蓄势', level > 0 ? 2 : 1)) api.credit(enemy);
    },
  });

  api.onTrait('enemy_10146_nscola', {
    move({ enemy, travel }) {
      const reach = Math.floor((travel.continuous + 1e-8) / 2);
      if (!reach || api.entityState(enemy).sodaAt === `${travel.run}:${reach}`) return;
      const target = api.foes(enemy)[0];
      if (!target || !api.take(enemy, '开瓶冲刺', { limit: 2 })) return;
      api.entityState(enemy).sodaAt = `${travel.run}:${reach}`;
      api.mark(enemy, target, '开瓶冲刺');
      if (enemy.hpRatio < 0.5) api.heal(enemy, enemy, 0.08, '开瓶冲刺');
    },
  });

  api.onTrait('enemy_10045_parrot', {
    hurt({ enemy, source }) {
      if (source?.side !== 'ally' || !api.onField(enemy) || !api.take(enemy, '逆风滑行', { limit: 1 })) return;
      api.mark(enemy, api.foes(enemy, { radius: 2 })[0], '逆风滑行');
      api.moveSpeed(enemy, api.allies(enemy)[0] ?? enemy, 0.20, 3, '逆风滑行');
    },
  });

  api.onTrait('enemy_10112_ymgds', {
    move({ enemy }) {
      if (Number.isFinite(enemy.unbalanceUntil) && enemy.unbalanceUntil <= battle.time) api.entityState(enemy).recovered = true;
    },
    blocked({ enemy, target }) {
      if (!guardIsOperator(target) || !api.take(enemy, '跌撞开道', { limit: 1 })) return;
      api.mark(enemy, target, '跌撞开道');
      if (api.entityState(enemy).recovered) api.buff(enemy, target, '跌撞开道', 3, { batPct: 0.20 });
    },
  });

  api.onTrait('enemy_10163_mnctur_2', {
    charge({ enemy }) {
      if (!api.take(enemy, '开路骑手', { cooldown: 7 })) return;
      api.shield(enemy, enemy, '开路骑手', enemy.s.maxHp * 0.08, 4);
      api.entityState(enemy).paladurisArmed = true;
    },
    hit({ enemy, target, tags }) {
      if (!api.entityState(enemy).paladurisArmed || !tags.includes('paladurisImpact')) return;
      api.entityState(enemy).paladurisArmed = false;
      api.mark(enemy, target, '开路骑手');
    },
  });

  api.onTrait('enemy_1409_bdguad_2', {
    hit({ enemy, target, tags }) {
      if (!tags.includes('mateoCrossBomb')) return;
      if (api.take(enemy, '掩护弹:首次', { limit: 1 })) {
        api.mark(enemy, target, '掩护弹');
        return;
      }
      if (!api.hasMark(enemy, target)) return;
      const ally = api.allies(enemy, { center: target })[0];
      if (ally && api.take(enemy, '掩护弹', { cooldown: 6 })) api.encourage(enemy, ally, '掩护弹');
    },
  });

  function pressLine(enemy) {
    if (!api.take(enemy, '压线', { limit: 1 })) return;
    api.mark(enemy, api.foes(enemy, { radius: 2 })[0], '压线');
    const behind = api.allies(enemy, { filter: ally => api.route(ally).total < api.route(enemy).total })[0];
    api.moveSpeed(enemy, enemy, 0.10, 4, '压线');
    if (behind) api.moveSpeed(enemy, behind, 0.10, 4, '压线');
  }
  api.onTrait('enemy_1302_ymtro_2', {
    move({ enemy, travel }) { if (travel.total + 1e-8 >= 3) pressLine(enemy); },
    blocked({ enemy }) { pressLine(enemy); },
  });

  api.onBond(VANGUARD, {
    mark({ enemy, target }, tier) {
      const value = (key, fallback) => api.value(enemy, VANGUARD, key, fallback);
      const n = value('recipients', tier >= 3 ? 2 : 1);
      const pick = api.allies(enemy, { center: target })[0];
      if (!pick || !api.take(enemy, VANGUARD, { cooldown: value('cooldown', 6), scope: 'seat' })) return;
      const recipients = [pick];
      if (n > 1) {
        const next = api.allies(pick, { filter: ally => api.pieceKey(ally) !== api.pieceKey(pick) })[0];
        if (next) recipients.push(next);
      }
      const duration = value('duration', 3);
      const speed = value('speedPct', [15, 22, 25][tier - 1] ?? 25) / 100;
      for (const ally of recipients) {
        api.moveSpeed(enemy, ally, speed, duration, '先声');
        api.entityState(ally).vanguard = { enemy, until: battle.time + duration, shield: value('shieldPct', tier > 1 ? 6 : 0) / 100, shieldSeconds: value('shieldSeconds', 4) };
      }
    },
  });
  api.on('blocked', ({ enemy }) => {
    const saved = api.entityState(enemy).vanguard;
    if (!saved || !(battle.time < saved.until)) return;
    delete api.entityState(enemy).vanguard;
    if (saved.shield > 0) api.shield(saved.enemy, enemy, '先声', enemy.s.maxHp * saved.shield, saved.shieldSeconds);
  });
}
