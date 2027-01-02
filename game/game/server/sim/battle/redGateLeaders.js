import { periodic } from './redGateTraits.js';
import { isHighGroundOperator } from './invasionEffects.js';

// Leaders act in the original lane battle. Joint re-entry keeps already
// calculated formation attributes, but cannot pay another leader trigger.
export function installLeaderEffects(api, deliver) {
  const { battle } = api;
  if (battle.kind !== 'normal') return;
  const order = e => api.native(e) && api.meta(e).plan?.leader;
  const first = (e, key) => api.take(e,'leader.' + key,{ limit:1 });
  const stealthKey = 'invasion:curtain';
  const note = (e, leader, to, stat, value) => {
    api.note(e,leader.title,{ leader:leader.kind, target:to.id, stat, value });
  };

  api.on('spawn', ({enemy:e}) => {
    const cmd = order(e);
    if (!cmd) return;
    if (cmd.shield) api.shield(e,e,cmd.title,e.s.maxHp * cmd.shield / 100,8);
    if (cmd.cover) {
      api.buff(e,e,cmd.title,6,{ dmgTakenMul:1 - cmd.cover / 100 });
      note(e,cmd,e,'cover',cmd.cover);
    }
    if (cmd.stealth) {
      battle.addBuff(e,{ key:stealthKey, source:e, duration:cmd.stealth, flags:{ stealth:true }, visible:true });
      note(e,cmd,e,'stealth',cmd.stealth);
    }
  });

  api.on('blocked', ({ enemy:e, blocker:t }) => {
    const cmd = order(e);
    if (!cmd || !t) return;
    const meta = api.meta(e);
    switch (cmd.kind) {
      case 'shadowRaid':
        if (e.findBuff(stealthKey)) battle.removeBuff(e,stealthKey);
        break;
      case 'slipstream':
        if (first(e,cmd.kind)) deliver(e,meta.sourceUid,u => {
          battle.applyStatus(u,'unblockable',{ source:e, duration:1.5 });
          note(e,cmd,u,'unblockable',1.5);
        },{ includeSelf:true });
        break;
      case 'ram':
        if (!first(e,cmd.kind)) return;
        if (battle.applyStatus(t,'stun',{ source:e, duration:1.2 })) note(e,cmd,t,'stun',1.2);
        deliver(e,meta.plan.next,u => {
          api.moveSpeed(e,u,.25,5,cmd.title);
          note(e,cmd,u,'speed',25);
        });
        break;
      case 'coldTide': {
        if (t.kind !== 'op' || !first(e,cmd.kind)) return;
        const key = 'leader.blockedGroups';
        if (!api.take(e,key,{ scope:'lane', limit:2 }) || api.useCount(e,key,{ scope:'lane' }) < 2) return;
        for (const op of api.foes(e,{ center:t, radius:1 })) {
          if (battle.applyStatus(op,'freeze',{ source:e, duration:2 })) note(e,cmd,op,'freeze',2);
        }
        battle.fx('tide',{ x:t.tileC, y:t.tileR, r:1 });
        break;
      }
    }
  });

  api.on('hit', ({ enemy:e, target:t }) => {
    const cmd = order(e);
    if (!cmd || !['armorPiercing','highGround','saltErosion'].includes(cmd.kind) && !cmd.burn) return;
    if (!first(e,cmd.kind)) return;
    const mirror = api.meta(e).plan.mirror;
    if (cmd.kind === 'armorPiercing') {
      if (api.buff(e,t,cmd.title,5,{ defMul:.8 })) note(e,cmd,t,'defense',-20);
      deliver(e,mirror,u => {
        api.buff(e,u,cmd.title,6,{ aspd:18 });
        note(e,cmd,u,'aspd',18);
      },{ opposite:true });
    } else if (cmd.kind === 'saltErosion') {
      if (api.buff(e,t,cmd.title,6,{ healingTakenMul:.5 })) note(e,cmd,t,'healing',-50);
      deliver(e,mirror,u => {
        api.buff(e,u,cmd.title,6,{ hpRegenRatio:.03 });
        note(e,cmd,u,'regen',3);
      },{ opposite:true });
    } else if (cmd.kind === 'highGround') {
      const op = api.foes(e,{ center:t, filter:u => isHighGroundOperator(battle,u) })[0] ?? t;
      api.extra(e,op,1.6,'phys',cmd.title);
    } else if (cmd.burn) {
      const amount = e.s.atk * cmd.burn / 100;
      periodic(api,t,3,() => api.extra(e,t,0,'arts',cmd.title,{ amount }));
    }
  });

  api.on('spawnChild', ({ enemy:e, child }) => {
    const cmd = order(e);
    if (cmd?.kind !== 'cocoon') return;
    api.shield(e,child,cmd.title,child.s.maxHp * .35,8);
    if (first(e,cmd.kind)) deliver(e,api.meta(e).plan.next,u => {
      api.buff(e,u,cmd.title,6,{ aspd:15 });
      note(e,cmd,u,'aspd',15);
    });
  });
  api.on('death', ({ enemy:e, reason }) => {
    const cmd = order(e);
    if (reason !== 'killed' || cmd?.kind !== 'vineRelay' || !first(e,cmd.kind)) return;
    const amount = e.s.atk * .2;
    deliver(e,api.meta(e).plan.next,u => {
      api.buff(e,u,cmd.title,8,{ atkFlat:amount });
      note(e,cmd,u,'attack',amount);
    });
  });
}
