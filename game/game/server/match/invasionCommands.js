import { ERR, PHASE } from '../../shared/constants.js';
import { fail, OK } from './match/common.js';

const gates = ['upper', 'lower'];

export function currentInvasionOrder(player) {
  const order = player?.invasionOrder;
  return order?.round === player?.m?.round ? order : null;
}

function commandOptions(strategy, spawns) {
  if (strategy.targetType === 'gate') return { gateOptions: gates.filter(gate =>
    spawns.some(s => s.preview.gate === gate && !s.preview.fly)) };
  if (strategy.targetType === 'pair') {
    const eligiblePairs = [];
    if (strategy.unitOrder) {
      const rows = spawns.slice().sort((a,b) => a.time - b.time);
      for (const [i,first] of rows.entries()) {
        for (const later of rows.slice(i+1)) if (first.preview.gate === later.preview.gate && first.uid !== later.uid) {
          eligiblePairs.push({ uid:first.uid, otherUid:later.uid });
        }
      }
      return { eligiblePairs };
    }
    for (const first of spawns) {
      for (const later of spawns) {
        if (first.preview.gate === later.preview.gate && first.batch < later.batch && first.time < later.time) {
          eligiblePairs.push({ uid: first.uid, otherUid: later.uid });
        }
      }
    }
    return { eligiblePairs };
  }
  const eligibleUids = spawns.filter(s => (strategy.unitType !== 'ground' || !s.preview.fly)
    && (strategy.unitType !== 'ranged' || (strategy.unitOrder
      ? (s.attackType === 'RANGED' || s.attackType === 'ALL') && s.stats.atk > 0
      : s.attackType === 'RANGED'))).map(s => s.uid);
  return { eligibleUids };
}

export function invasionCommandView(player, spawns) {
  const band = player.gd.band(player.bandId);
  const strategy = band?.invasionStrategy;
  if (!strategy?.active) return null;
  const { kind, targetType } = strategy;
  const unlockRound = strategy.unlockRound ?? 1;
  const order = currentInvasionOrder(player);
  const options = commandOptions(strategy, spawns);
  // An order binds to the board. If its target was sold or the pair was
  // separated, offer a replacement for the same payment, never a second buff.
  const reselect = !!(strategy.unitOrder && order?.kind === kind && !selectedTarget(options, order.target));
  const cost = reselect ? 0 : strategy.cost;
  const usesLeft = (!order || reselect) && player.m.round >= unlockRound ? 1 : 0;
  const reason = player.m.round < unlockRound ? 'locked'
    : order && !reselect ? 'used'
      : player.ready || !player.alive || player.m.phase !== PHASE.PREP ? 'phase'
        : player.funds < cost ? 'funds'
          : Object.values(options)[0].length === 0 ? 'targets' : null;
  return { effectId: band.effectId, kind, targetType, cost, unlockRound, usesLeft, reason,
    title: strategy.title, desc: strategy.desc, ...options, ...(strategy.unitOrder && { reselect, unitOrder:true }),
    target: reselect ? null : order?.target ?? null };
}

function selectedTarget(options, target) {
  if (!target || typeof target !== 'object' || Array.isArray(target)) return null;
  const list = options.gateOptions?.map(gate => ({ gate }))
    ?? options.eligibleUids?.map(uid => ({ uid })) ?? options.eligiblePairs;
  return list.find(option => Object.keys(option).length === Object.keys(target).length
    && Object.entries(option).every(([key, value]) => target[key] === value));
}

export function useInvasionCommand(player, effectId, target) {
  const gate = player._gate();
  if (gate) return gate;
  const spawns = player.m._baseMonsterSpawns(player.m._monsterLineup(player.seat));
  const command = invasionCommandView(player, spawns);
  if (!command || command.effectId !== effectId || !target || typeof target !== 'object') return fail(ERR.BAD_TARGET);
  if (command.reason) return fail(command.reason === 'funds' ? ERR.NO_FUNDS : ERR.BAD_TARGET);
  const selection = selectedTarget(command, target);
  if (!selection) return fail(ERR.BAD_TARGET);
  const { round } = player.m;
  if (!command.reselect) player.spend(command.cost);
  player.invasionOrder = { round, kind: command.kind, target: selection };
  if (!command.reselect) player._afterSpend(command.cost, 'command');
  player.m._publishMonsterLineup(true);
  return OK;
}

// Keep recruiting and upgrading ahead of a combat order. Only reserve spare
// funds that would otherwise be spent on last-minute shop rerolls.
export function invasionReserve(player) {
  if (player.gd?.config?.invasionRuleset !== 'red-gates' || currentInvasionOrder(player)) return 0;
  const skill = player.gd.band(player.bandId)?.invasionStrategy;
  if (!skill?.active || !skill.cost || player.m.round < skill.unlockRound) return 0;
  return skill.cost;
}

// Score the final board, using the same legal targets, costs and round lock
// as the human controls. Ties follow the deterministic spawn order.
export function botInvasionOrder(player) {
  if (player.gd?.config?.invasionRuleset !== 'red-gates') return false;
  if (!player.gd.band(player.bandId)?.invasionStrategy?.active) return false;
  const m = player.m;
  const rows = m._baseMonsterSpawns(m._monsterLineup(player.seat)).sort((a,b) => a.time-b.time);
  const c = invasionCommandView(player,rows);
  if (!c || c.reason) return false;
  const group = uid => rows.find(r => r.uid === uid);
  const lane = gate => rows.filter(r => r.preview.gate === gate);
  const hp = s => s ? s.count * s.stats.maxHp : 0;
  const best = (list, score) => list.reduce((a,b) => score(b) > score(a) ? b : a);
  let target;
  if (c.kind === 'heavyCover') {
    const gate = best(c.gateOptions, key => {
      const team = lane(key), i = team.findIndex(r => !r.preview.fly);
      return hp(team[i]) * 2 + hp(team[i+1]);
    });
    target = { gate };
  } else if (c.kind === 'batchAdvance') {
    target = best(c.eligiblePairs, p => group(p.otherUid).time - group(p.uid).time);
  } else if (c.kind === 'gateSwap') {
    // Avoid pulling the only group away from its door or paying for a move
    // which grants no protection on the destination lane.
    const lead = rows.find(r => {
      const same = lane(r.preview.gate);
      const other = rows.find(s => s.preview.gate !== r.preview.gate);
      return same.length > 1 && (!other || r.time < other.time);
    });
    if (!lead) return false;
    target = { uid:lead.uid };
  } else {
    const uid = best(c.eligibleUids, id => c.kind === 'highGround' ? group(id).stats.atk : hp(group(id)));
    target = { uid };
  }
  return useInvasionCommand(player,c.effectId,target).ok;
}
