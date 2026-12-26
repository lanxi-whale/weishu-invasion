// Paired engine checks, run with node test/red-gate-measurements.mjs > evidence.json.
// Record outcomes on the units (no invasionDesignEffect markers, tooltips or UI).
import assert from 'node:assert/strict';
import { Blue, Red, gd, design, field, entries, spawn, hit, advance } from './red-gate-fixture.mjs';
import { MatchCombat } from '../game/server/match/match/combat.js';
import { planRedGates } from '../game/server/match/gateFormation.js';
import { gateConversions } from '../game/shared/redGateLinks.js';

const original = '1071_dftman';
const rows = [], failures = [];
const round6 = n => Math.round(n * 1e6) / 1e6;
const move = (b, e, distance = 3.2) => b.emit('invasionRouteMove', { enemy: e, fromX: e.x + distance, fromY: e.y, distance });
const block = (b, e, blocker) => b.emit('blocked', { enemy: e, blocker });
const clone = x => JSON.parse(JSON.stringify(x));

function line(keys, gold = false, round = 4) {
  const m = Object.assign(Object.create(MatchCombat.prototype), { gd, round, players: new Map(), disabledBonds: [] });
  const a = keys.map((k, i) => {
    const card = gd.chess('chess_mon_enemy_' + k);
    return { uid: i + 1, chessId: gold ? card.goldenId : card.chessId, sourcePlayerId: 'red',
      r: i < 4 ? 16 : 13, c: 8 + i % 4 };
  });
  const base = m._baseMonsterSpawns(a);
  return a.map((card, i) => ({ ...base.find(s => s.uid === card.uid), time: (i % 4 + 1) * .3 }));
}

function silent(s) {
  const meta = s.invasionBonds;
  return { ...s, invasionBonds: { ...meta, active: [], values: {}, tiers: {},
    trait: { ...meta.trait, skill: { ...meta.trait.skill, trigger: 'disabled' },
      relay: { ...meta.trait.relay, amount: 0 } } } };
}

function baseUnit(s, i) {
  const unit = silent(s);
  unit.stats = { ...s.stats, maxHp: 10000, atk: 600, def: 200, res: 20, aspd: 100, bat: 1.8, moveSpeed: 1, hpRecoveryPerSec: 0 };
  unit.preview = { ...s.preview, fly: false };
  unit.attackType = i === 2 ? 'RANGED' : 'MELEE';
  return unit;
}

// Fixed allied receivers, source card in the middle, counterpart at the same time.
// Both arms start from the same wire-serialized combat input except the rule under test.
function middle(key, gold = false) {
  const raw = line([original, key, '1168_dumage', '1174_duholy', original, '1168_dumage', '1174_duholy', original], gold);
  return raw.map((s, i) => i === 1 ? silent(s) : baseUnit(s, i));
}

function probe(Battle) {
  const result = field(Battle);
  const { b } = result;
  for (const op of b.allyUnits) {
    b.addBuff(op, { key: 'probe-stats', duration: 65, mods: { atkFlat: 300, defFlat: 200, resFlat: 20 } });
    op.hp -= 1200;
  }
  return result;
}
function check(b) {
  assert.equal(b.errorCount, 0, JSON.stringify(b.errors.map(e => e.message)));
}
function stats(unit) {
  const s = unit.s;
  return { hp: unit.hp, maxHp: s.maxHp, atk: s.atk, def: s.def, res: s.res, aspd: s.aspd, interval: s.interval,
    move: s.moveSpeed, regen: s.hpRegen, shield: s.shield, taken: s.dmgTakenMul, phys: s.physTakenMul, arts: s.artsTakenMul,
    healing: s.healingTakenMul, stun: +!!s.flags.stun, disarm: +!!s.flags.disarm, unblockable: +!!s.flags.unblockable };
}
function diff(before, after) {
  const changes = [];
  for (const [name, unit] of Object.entries(before)) for (const [key, val] of Object.entries(unit)) {
    const other = after[name][key];
    assert.ok(Number.isFinite(val) && Number.isFinite(other), name + ' ' + key);
    if (Math.abs(other - val) > 1e-6) changes.push({ entity: name, stat: key, before: round6(val), after: round6(other) });
  }
  return changes;
}

function record(context, before, after, expected) {
  const changes = diff(before, after);
  const pass = changes.length > 0 && (!expected || expected(changes));
  const r = { ...context, changes, pass };
  if (!pass) failures.push(r);
  rows.push(r);
}

function skillTest(Battle, key, gold, active) {
  const { b, target } = probe(Battle);
  const line = middle(key, gold);
  const s = line[1], meta = s.invasionBonds, t = design.traits[meta.species];
  if (active) meta.trait.skill = t.skill;
  const plan = clone(planRedGates(line));
  const ally = spawn(b, plan[0], [9,13]);
  ally.hp -= 2000;
  const e = spawn(b, plan[1], [9,13]);
  const ally2 = spawn(b, plan[3], [9,14]);
  ally2.hp -= 600;
  const { trigger, action } = t.skill;
  const targets = { monster: e, ally, ally2, op:target, op2:b.allyUnits[1], op3:b.allyUnits[2] };
  if (trigger !== 'low') e.hp -= .15 * e.s.maxHp;
  if (['walk2', 'walk3', 'hit', 'blocked'].includes(trigger)) move(b,e);
  if (trigger === 'blocked') block(b,e,target);
  if (trigger === 'hit') hit(b,e,target,100);
  if (trigger === 'hurt') hit(b,target,e,100,'arts');
  if (trigger === 'low') hit(b,target,e,e.s.maxHp * .65);
  if (trigger === 'depart' || trigger === 'death') b.kill(e,target);
  if (trigger === 'child') {
    const child = spawn(b, { ...plan[1], invasionBonds: { ...plan[1].invasionBonds, offspring: true } }, [9,13]);
    b.emit('enemySpawn', { enemy:child, parent:e, offspringKind:'summon' });
    if (action === 'spore') b.kill(child, target);
    targets.child = child;
  }
  if (['burn','delay','mend'].includes(action)) advance(b, 3.1);
  check(b);
  return Object.fromEntries(Object.entries(targets).map(([k,v])=>[k,stats(v)]));
}

function verifyAction(action, changes) {
  const has = (key, sign=1, enemy=false) => changes.some(c=>c.stat===key && (c.after-c.before)*sign>0 &&
    c.entity.startsWith('op')===enemy);
  const hurt = () => has('hp',-1,true);
  switch (action) {
    case 'haste': return has('move');
    case 'glide': return has('move') && has('unblockable');
    case 'slow': case 'rope': case 'glare': return has('aspd',-1,true) && has('interval',1,true);
    case 'chill': return has('interval',1,true);
    case 'frenzy': return has('atk') && has('aspd') && has('interval',-1);
    case 'aspd': return has('aspd') && has('interval',-1);
    case 'atk': return has('atk');
    case 'resDown': return has('res',-1,true);
    case 'ward': return has('shield');
    case 'shred': return has('def',-1,true);
    case 'lostHeal': case 'heal': case 'mend': case 'armorHeal': return has('hp');
    case 'silenceAtk': case 'weak': return has('atk',-1,true);
    case 'bleed': case 'spore': return has('arts',1,true);
    case 'cover': return has('taken',-1);
    case 'dodge': return has('phys',-1);
    case 'arcane': case 'adapt': return has('arts',-1);
    case 'guard': return has('arts',-1) && has('phys',-1);
    case 'siphon': case 'residue': return has('res',-1,true) && has('res');
    case 'drain': return hurt() && has('hp');
    case 'stagger': return has('stun',1,true);
    case 'harden': return has('def');
    case 'expose': return has('phys',1,true);
    case 'healCut': return has('healing',-1,true);
    case 'siphonAtk': return has('atk',-1,true) && has('atk');
    case 'disarm': return has('disarm',1,true);
    default: return hurt();
  }
}

function runSkills(Battle, camp) {
  for (const [id,t] of Object.entries(design.traits)) for (const gold of [false, true]) {
    const attempt = active => skillTest(Battle, id.slice(6), gold, active);
    record({camp, type:'特质', id, name:t.unitName, gold, label:t.name, effect:t.skill.action}, attempt(false), attempt(true),
      changes=>verifyAction(t.skill.action,changes));
  }
}

// Each recipient is measured in a fresh battle. This also rules out transferring
// a correct buff to an unintended neighbor or a second gate by accident.
function receive(Battle, spec, effect) {
  const { b, target } = probe(Battle);
  const e = spawn(b, clone(spec), [9,13]);
  let state;
  if (['surge','regen','pulse','rage','bounty','deposit','bridge'].includes(effect)) {
    hit(b, target, e, e.s.maxHp * .65);
    if (effect === 'surge' || effect === 'bridge') move(b, e);
    if (effect === 'regen' || effect === 'pulse') advance(b,1.05);
  }
  if (effect === 'firework') move(b,e,1.1);
  if (effect === 'duel') block(b,e,target);
  if (['crit','melt','rangeShot','bounty','venom','charge','air','ammo'].includes(effect)) {
    hit(b,e,target,100);
    if (effect === 'venom') advance(b,3.1);
  }
  if (['cover','shell','wing','reunion','bridge'].includes(effect)) {
    const shield = e.s.shield, before = e.hp;
    hit(b, target, e, 3200, 'phys');
    state = { shield, loss: before-e.hp };
  } else if (['crit','rangeShot','bounty','venom','air','ammo','duel','firework','melt'].includes(effect)) {
    state = { targetHp:target.hp, targetAtk:target.s.atk, targetRes:target.s.res };
  } else {
    state = stats(e);
  }
  check(b);
  return state;
}

const routes = {
  prev:[0], next:[2], next2:[3], both:[0,2], first:[0], last:[3], mirror:[5], backPair:[2,3],
  otherFirst:[4], otherLast:[7], otherNext:[6], otherPair:[4,5], groundNext:[2], groundPrev:[0],
  rangedNext:[2], same:[5], absorb:[1],
};

function expectedRelay(t, value, src, dest) {
  const { to, effect, amount:n } = t.relay, p = n / 100;
  const check = (key, expected) => value.some(c => c.stat === key && Math.abs(c.after - c.before - expected) < .0001);
  switch (effect) {
    case 'def': case 'res': case 'aspd': return check(effect, to==='absorb' ?  p*src[effect] : n);
    case 'hp': return check('maxHp', p * (to==='absorb' ? src : dest).maxHp);
    case 'atk': return check('atk', p * (to==='absorb' ? src : dest).atk);
    case 'blade': return check('atk', p*src.atk);
    case 'plate': return check('def', p*src.def);
    case 'shadow': return check('atk', p*src.def);
    case 'regen': return check('regen', n) && value.some(c=>c.stat==='hp' && c.after>c.before);
    case 'pulse': return check('regen', Math.min(80,src.maxHp*n/1000)) && value.some(c=>c.stat==='hp' && c.after>c.before);
    case 'crit': return check('targetHp',-p*dest.atk);
    case 'melt': return check('targetRes',-n);
    case 'cover': return check('loss', -(3200-dest.def)*p);
    case 'rangeShot': return check('targetHp', -Math.max(p*dest.atk-200,p*dest.atk*.05));
    case 'surge': return check('hp', dest.maxHp*p);
    case 'shell': return check('shield', dest.maxHp*p) && check('loss',-dest.maxHp*p);
    case 'rage': return check('atk', dest.atk*p);
    case 'run': return check('move', dest.moveSpeed*p);
    case 'bounty': return check('targetHp', -Math.min((1200+100)*p, dest.atk*.8)*.8);
    case 'venom': return check('targetHp', -3*p*dest.atk*.8);
    case 'charge': return check('aspd', n) && value.some(c=>c.stat==='interval' && c.after<c.before);
    default: throw Error(effect);
  }
}

function runRelays(Battle, camp) {
  for (const [id,t] of Object.entries(design.traits)) for (const gold of [false,true]) {
    const raw = middle(id.slice(6),gold);
    const off = planRedGates(raw);
    const active = clone(raw);
    active[1].invasionBonds.trait.relay = t.relay;
    const on = planRedGates(active);
    const { to,effect } = t.relay;
    const before = {}, after = {}, targets = routes[to];
    for (const i of raw.keys()) {
      const pos = ['A1','A2','A3','A4','B1','B2','B3','B4'][i];
      if (!targets.includes(i)) {
        assert.deepEqual(on[i].stats, off[i].stats, t.name+' wrong stat recipient '+pos);
        assert.deepEqual(on[i].invasionBonds.plan.gifts, off[i].invasionBonds.plan.gifts, t.name+' wrong gift recipient '+pos);
        continue;
      }
      before[pos] = receive(Battle, off[i], effect);
      after[pos] = receive(Battle, on[i], effect);
    }
    record({camp, type:'接力', id, name:t.unitName, gold, label:t.supportText, effect}, before, after, changes =>
      targets.every((i,j) => expectedRelay(t, changes.filter(c=>c.entity===Object.keys(before)[j]),
        raw[to==='absorb'?0:1].stats, raw[i].stats)));
  }
}

function runTraining(Battle, camp) {
  for (const [id,t] of Object.entries(design.traits)) for (const gold of [false,true]) {
    const { stat, unit, base, linked, cap } = t.lesson;
    const key = stat === 'hp' ? 'maxHp' : stat;
    const [raw] = line([id.slice(6)], gold);
    const attempt = trained => {
      const input = clone(raw);
      input.invasionBonds.trained = trained;
      const s = planRedGates([input])[0];
      const {b} = field(Battle);
      const e = spawn(b,clone(s),[9,17],true);
      const value = { base:e.base[key], actual:e.s[key] };
      if (stat==='aspd') value.interval=e.s.interval;
      check(b);
      return value;
    };
    const origin=attempt(0), before={}, after={};
    for (const n of [base,linked,cap]){
      before[n] = origin;
      after[n] = attempt(n);
    }
    record({camp,type:'成长',id,name:t.unitName,gold,label:t.growthText,effect:key},before,after,changes=>
      [base,linked,cap].every(n=>changes.some(c=>c.entity===String(n)&&c.stat==='base'&&
        Math.abs(c.after-c.before-n*(unit==='%'?raw.stats[key]/100:1))<1e-5)) &&
      [base,linked,cap].every(n=>changes.some(c=>c.entity===String(n)&&c.stat==='actual'&&c.after>c.before)));
  }
}

// Unlock a tier with a real set of distinct species, then apply its production
// coefficient to a stable lane for a one-variable A/B comparison.
function bondPair(key, tier, active) {
  const id = 'mon_v2_'+key, bond = design.bonds[id];
  const cohort = bond.members.slice(0, bond.thresholds[tier - 1]).map(k=>k.slice(6));
  const meta = line(cohort)[0].invasionBonds;
  assert.equal(meta.tiers[id], tier, bond.name);
  const value = meta.values[id];
  const units = line(Array(8).fill(original)).map(baseUnit);
  for (const [i, s] of units.entries()) {
    const x = s.invasionBonds;
    const enabled = i === 1 || (i === 5 && ['ensemble','relief'].includes(key));
    const follower = (i === 2 && ['jailbreak','theater'].includes(key)) || (i === 0 && key === 'souls');
    s.stats.maxHp = i === 5 ? 15000 : 10000;
    s.stats.atk = i === 5 ? 1000 : 600;
    s.stats.def = i === 0 ? 50 : 400;
    s.preview.fly = i === 1 && ['addon_fly','airstrike'].includes(key);
    s.attackType = i === 6 ? 'RANGED' : 'MELEE';
    x.members = enabled || follower ? [id] : [];
    if (enabled && active) {
      x.tiers = { [id]: tier };
      x.values = { [id]: value };
      x.active = [{ id:key, type:bond.kind, name:bond.name }];
    }
  }
  return clone(planRedGates(units));
}

function battleBond(Battle, key, tier, active) {
  const line = bondPair(key, tier, active);
  const { b, target } = field(Battle);
  b.addBuff(target, { key:'opProbe', duration:45, mods:{ atkFlat:300 } });
  if (['addon_critic', 'addon_invisible'].includes(key)) b.addBuff(target,{ key:'opArmor', duration:45, mods:{defFlat:200} });
  const cards = line.map(s=>spawn(b,s,[9,13]));
  const [a,e,c,d,f,g,h] = cards;
  let result;
  switch (key) {
    case 'yan': case 'rhine': case 'delegation': {
      const u = key==='yan' ? c : a;
      const start=u.hp;
      hit(b,target,u,1500,'phys');
      result={receiver:{def:u.s.def,loss:start-u.hp},other:{res:c.s.res}};
      break;
    }
    case 'seaborn': result = { receiver:{ hp:e.hp,maxHp:e.s.maxHp } }; break;
    case 'simulant': case 'ensemble': case 'pathfinder': {
      const u=key==='pathfinder'?h:e;
      const start=target.hp;
      hit(b,u,target,u.s.atk,'phys');
      result={receiver:{atk:u.s.atk,interval:u.s.interval},op:{loss:start-target.hp}};
      break;
    }
    case 'shieldline': case 'addon_fly': {
      const before=a.hp, shield=a.s.shield;
      hit(b,target,a,4200,'phys');
      result={receiver:{shield,loss:before-a.hp}};
      break;
    }
    case 'slug': result={receiver:{move:c.s.moveSpeed},other:{move:d.s.moveSpeed}};break;
    case 'hounds': {
      const start=e.s.moveSpeed; move(b,e,3.1);
      result={receiver:{move:start,expired:e.s.moveSpeed}};
      assert.equal(e.s.moveSpeed,1);
      break;
    }
    case 'airstrike': case 'sankta': case 'relief': {
      const start=target.hp;
      if (key==='relief') block(b,e,target);
      else hit(b,key==='airstrike'?c:f,target,100);
      result={op:{loss:start-target.hp}};
      break;
    }
    case 'convoy': hit(b,target,d,6500);result={receiver:{hp:d.hp}};break;
    case 'carnival': move(b,g,1.1);result={op:{atk:target.s.atk}};break;
    case 'navigation': {
      hit(b,target,h,4400,'phys');
      const hp=h.hp;move(b,h,2.1);
      result={receiver:{loss:10000-hp,heal:h.hp-hp}};
      break;
    }
    case 'addon_special': result={receiver:{aspd:e.s.aspd,interval:e.s.interval}};break;
    case 'rush': {
      move(b,e);
      const start=target.hp;
      block(b,e,target);
      result={op:{loss:start-target.hp}};
      break;
    }
    case 'court': case 'ranging': case 'addon_dot': case 'addon_critic':
    case 'pursuit': case 'embers': case 'addon_invisible': {
      if(key==='pursuit')hit(b,c,target,target.hp*.6);
      const start=target.hp;
      hit(b,e,target);
      if (key==='embers') hit(b,c,target);
      if (key==='addon_dot') advance(b,3.2);
      result={op:{loss:start-target.hp,def:target.s.def}};
      break;
    }
    case 'souls': case 'tundra': case 'dublinn': case 'addon_reflection': case 'escort': {
      const start=target.hp, hp=e.hp;
      hit(b,target,e,1000,'arts');
      result={op:{loss:start-target.hp,aspd:target.s.aspd},monster:{loss:hp-e.hp},ally:{shield:a.s.shield}};
      break;
    }
    case 'theater': case 'jailbreak': {
      if(key==='theater') block(b,e,target);else hit(b,target,e);
      const move=c.s.moveSpeed;
      block(b,c,target);
      result={ally:{move,atk:c.s.atk}};
      if (key==='jailbreak') assert.equal(c.s.moveSpeed,1);
      break;
    }
    case 'bloodline': case 'rebirth': case 'decay': {
      a.hp=2900;c.hp=3700;target.hp-=2000;
      b.kill(e,target);
      const hp=target.hp;
      b.heal({source:target,target,amount:1000});
      result={ally:{hp:a.hp},other:{hp:c.hp,atk:c.s.atk},op:{heal:target.hp-hp}};
      break;
    }
    case 'budding': case 'addon_reborn': case 'addon_times': {
      const child=spawn(b,{...line[1],invasionBonds:{...line[1].invasionBonds,offspring:true}});
      b.emit('enemySpawn',{parent:e,enemy:child,offspringKind:'summon'});
      const shield=child.s.shield, hp=child.hp;
      hit(b,target,child,8000,'phys');
      result={child:{shield,loss:hp-child.hp,atk:child.s.atk,move:child.s.moveSpeed}};
      break;
    }
    case 'addon_element': {
      e.hp-=1200;
      const hp=target.hp;
      b.dealElementDamage({source:e,target,amount:100,element:'burn'});
      result={monster:{hp:e.hp},op:{loss:hp-target.hp}};
      break;
    }
    default: throw Error(key);
  }
  check(b);
  return result;
}
function runBonds(Battle,camp) {
  for (const [id,bond] of Object.entries(design.bonds)) for (const [i,stage] of bond.stages.entries()) {
    const key = id.slice('mon_v2_'.length);
    const attempt = active=>battleBond(Battle,key,i+1,active);
    const n = bond.parameters.gatePct[i];
    const delta = {
      yan:{'receiver.def':4*n+20,'receiver.loss':-4*n-20}, seaborn:{'receiver.hp':50*n},
      court:{'op.loss':80+6*n}, bloodline:{'ally.hp':50*n,'other.hp':50*n},
      shieldline:{'receiver.shield':100*n,'receiver.loss':-100*n}, simulant:{'receiver.atk':4*n,'op.loss':4*n},
      dublinn:{'monster.loss':-8*n}, rush:{'op.loss':3.2*6*n}, slug:{'receiver.move':n/100,'other.move':n/200},
      decay:{'op.heal':-10*n}, souls:{'op.loss':6*n+100}, airstrike:{'op.loss':6*n},
      ensemble:{'receiver.atk':3*n,'op.loss':3*n}, budding:{'child.shield':100*n,'child.loss':-100*n},
      hounds:{'receiver.move':n/100}, convoy:{'receiver.hp':100*n}, carnival:{'op.atk':-3*n},
      sankta:{'op.loss':6*n}, theater:{'ally.atk':6*n}, jailbreak:{'ally.move':n/100,'ally.atk':6*n},
      relief:{'op.loss':10*n}, delegation:{'receiver.def':4*n,'other.res':n/5}, rhine:{'receiver.def':4*n},
      navigation:{'receiver.loss':-40*n,'receiver.heal':100*n}, pathfinder:{'receiver.atk':6*n,'op.loss':6*n},
      embers:{'op.loss':6*n}, pursuit:{'op.loss':6*n}, escort:{'ally.shield':100*n}, tundra:{'op.aspd':-n},
      rebirth:{'other.atk':6*n}, ranging:{'op.loss':6*n}, addon_special:{'receiver.aspd':n*.4},
      addon_fly:{'receiver.shield':100*n,'receiver.loss':-100*n}, addon_times:{'child.atk':6*n,'child.move':n/100},
      addon_element:{'op.loss':n,'monster.hp':n}, addon_dot:{'op.loss':18*n}, addon_invisible:{'op.def':-2*n},
      addon_reflection:{'op.loss':8*n}, addon_critic:{'op.loss':4*n}, addon_reborn:{'child.shield':100*n,'child.loss':-100*n},
    }[key];
    record({camp,type:'羁绊',id,name:bond.name,label:stage.name,level:i+1,effect:key,n},attempt(false),attempt(true),
      changes=>Object.entries(delta).every(([name,expected])=>changes.some(c=>c.entity+'.'+c.stat===name&&Math.abs(c.after-c.before-expected)<.0001)));
  }
}

// Build each three-way connection using only real IDs, legal pen cells and
// computed departure times. Retain all other effects in the control battle.
const allies = {
  special: ['1071_dftman','1072_dlancer','1010_demon'],
  fly: ['1435_dsflys','1148_dssbr','2021_syfish','1005_yokai','1041_lazerd'],
  times: ['1199_sfjin','1195_sfyin','1197_sfshu'],
  element: ['1148_dssbr','2021_syfish','1439_dslntf'],
  dot: ['1433_dsbasi','1148_dssbr','1234_dsubrl'],
  invisible: ['9034_acblk','9008_acbunn','9010_acpupp'],
  reflection: ['1174_duholy','1165_duhond','1166_dusbr'],
  critic: ['1309_mhboar_2','10112_ymgds','10163_mnctur_2','1064_snsbr'],
  reborn: ['1437_dsfull','1436_dsdivi','1433_dsbasi'],
};
function linkedWave(k) {
  const [source,...friends] = allies[k];
  const ids=[source,'1007_slime','1021_bslime','1305_mhslim',...friends];
  let cells=[[16,8],[16,12],[13,8],[13,9],[13,10],[13,11],[13,12],[13,13]];
  if (k==='fly' || k==='dot') cells=[[16,8],[13,8],[16,9],[16,10],[16,11],[16,12],[16,13],[17,13]];
  if (k==='times') cells=[[16,13],[16,8],[13,9],[13,10],[13,12],[13,13]];
  return entries(ids.map((id,i)=>[id,cells[i][1],cells[i][0]]));
}

function runLinks(Battle,camp) {
  for (const [k, anchor] of Object.entries(allies)) {
    const key = 'addon_'+k, [effect,n] = gateConversions[key], bond=design.bonds['mon_v2_'+key];
    const wire=clone(linkedWave(k));
    const s=wire[1], donation=s.invasionBonds.plan;
    const claim=donation.incoming.find(p=>p.uid===1&&p.name.endsWith('×'+bond.name)&&!p.replaced);
    if (!claim || donation.gifts[effect]!==n) {
      throw Error('missing '+k+' '+JSON.stringify([wire[0].invasionBonds.active,donation.incoming,donation.gifts]));
    }
    const attempt=active=>{
      const input=clone(s);
      if(!active) delete input.invasionBonds.plan.gifts[effect];
      const {b,target}=field(Battle);
      const e=spawn(b,input,[9,13],true);
      const hp = e.s.maxHp;
      let result;
      if(effect==='cover' || effect==='shell'){
        const shield=e.s.shield;
        const start=e.hp;
        hit(b,target,e,500,'phys');
        result={monster:{loss:start-e.hp,shield}};
      } else if(effect==='run'){
        result={monster:{move:e.s.moveSpeed}};
      } else if(effect==='surge'){
        hit(b,target,e,hp*.6);
        const before=e.hp;
        move(b,e);
        result={monster:{heal:e.hp-before}};
      } else {
        b.addBuff(target,{key:'gate-probe',duration:8,mods:{resFlat:20}});
        target.hp-=1200;
        const start=target.hp, original=e.s.aspd;
        hit(b,e,target);
        const aspd=e.s.aspd, interval=e.s.interval, res=target.s.res;
        // In the boar lineup a cross-gate hot slug applies -6 RES before
        // the capped arts finisher. Both arms must retain that debuff.
        if (effect==='bounty') {
          assert.equal(donation.gifts.melt,6);
          assert.equal(res,14);
        }
        if(effect==='venom') advance(b,3.1);
        if(effect==='charge'){
          hit(b,e,target);
          assert.equal(e.s.aspd,aspd);
          advance(b,6.2);
          assert.equal(e.s.aspd,original);
        }
        result={monster:{aspd,interval},op:{res,loss:start-target.hp}};
      }
      check(b);
      return result;
    };
    const atk = s.stats.atk;
    const expected = {cover:['loss',-(500-s.stats.def)*.08], shell:['shield',s.stats.maxHp*.08], run:['move',s.stats.moveSpeed*.12],
      surge:['heal',s.stats.maxHp*.1],crit:['loss',atk*.15],melt:['res',-6],venom:['loss',3*atk*.12*.8],
      charge:['aspd',12],bounty:['loss',Math.min(atk*.8,1300*.15)*.86]}[effect];
    record({camp,type:'三类联动',id:key,name:claim.name,label:design.traits['enemy_'+anchor[0]].unitName+'→源石虫',effect,n},
      attempt(false),attempt(true),changes=>changes.some(c=>c.stat===expected[0]&&Math.abs(c.after-c.before-expected[1])<1e-4));
  }
}
for (const [Battle,camp] of [[Blue, '盟约'],[Red, '侵略']]) {
  runSkills(Battle, camp);
  runLinks(Battle,camp);
  runBonds(Battle,camp);
  runRelays(Battle, camp);
  runTraining(Battle, camp);
}
console.error(rows.length, 'pairs,', failures.length, 'failures');
for (const row of failures.filter(x => !x.gold && x.camp === '盟约').slice(0,24)) console.error(row.type, row.name, row.label, row.effect, row.changes.length);
assert.equal(rows.length,2422);
const half=rows.length/2;
for (let i=0;i<half;i++) {
  const {camp:a,...left}=rows[i],{camp:b,...right}=rows[half+i];
  assert.equal(a,'盟约');
  assert.equal(b,'侵略');
  assert.deepEqual(left,right,'cross-camp mismatch: '+left.name+' / '+left.type);
}
process.stdout.write(JSON.stringify({ revision:design.revision,rows }));
if (failures.length) process.exitCode=1;
